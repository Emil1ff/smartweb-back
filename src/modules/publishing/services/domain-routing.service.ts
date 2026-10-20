import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationStatus,
  DomainMappingStatus,
  DomainMappingType,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

export type DomainRedirect = {
  hostname: string;
  statusCode: 308;
};

/**
 * Host → ACTIVE DomainMapping resolution for published hosted apps.
 *
 * Production edge requirements (not provisioned in this service):
 * - Terminate TLS at the edge/proxy; after DNS verify, mappings stay
 *   `tlsStatus=PENDING` until the edge certificate provisioner activates them.
 * - Forward the visitor Host (or a trusted single-value X-Forwarded-Host) so
 *   this lookup sees the public hostname, not an internal upstream name.
 * - Optionally enforce HTTP 308 to the primary hostname at the edge using the
 *   same rules as `primaryRedirect()`; the API also returns `redirect` so the
 *   hosted SPA can `location.replace` when the edge does not rewrite yet.
 */
@Injectable()
export class DomainRoutingService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(hostHeader: string | undefined) {
    const hostname = this.normalize(hostHeader);
    const mapping = await this.prisma.domainMapping.findFirst({
      where: {
        hostname,
        status: DomainMappingStatus.ACTIVE,
        deletedAt: null,
        OR: [
          { type: DomainMappingType.PLATFORM },
          {
            type: DomainMappingType.CUSTOM,
            verifiedAt: { not: null },
          },
        ],
        application: {
          status: ApplicationStatus.ACTIVE,
          publishedVersion: { gte: 1 },
          deletedAt: null,
          workspace: { deletedAt: null },
        },
      },
      select: {
        id: true,
        hostname: true,
        type: true,
        isPrimary: true,
        redirectToPrimary: true,
        applicationId: true,
        application: {
          select: {
            visibility: true,
            accessMode: true,
            registrationMode: true,
            publishedVersion: true,
          },
        },
      },
    });
    if (!mapping) this.missing();
    const redirect = await this.primaryRedirect(mapping);
    return { ...mapping, redirect };
  }

  /**
   * Canonical primary redirect:
   * - honor `redirectToPrimary` on any secondary ACTIVE mapping
   * - when a primary ACTIVE CUSTOM domain exists, PLATFORM subdomain/default
   *   hosts redirect to that primary even if the flag was never flipped
   */
  private async primaryRedirect(mapping: {
    applicationId: string;
    hostname: string;
    type: DomainMappingType;
    isPrimary: boolean;
    redirectToPrimary: boolean;
  }): Promise<DomainRedirect | null> {
    if (mapping.isPrimary) return null;

    const primary = await this.prisma.domainMapping.findFirst({
      where: {
        applicationId: mapping.applicationId,
        status: DomainMappingStatus.ACTIVE,
        deletedAt: null,
        isPrimary: true,
        OR: [
          { type: DomainMappingType.PLATFORM },
          {
            type: DomainMappingType.CUSTOM,
            verifiedAt: { not: null },
          },
        ],
      },
      select: { hostname: true, type: true },
    });
    if (!primary || primary.hostname === mapping.hostname) return null;

    const enforcePlatformToCustom =
      mapping.type === DomainMappingType.PLATFORM &&
      primary.type === DomainMappingType.CUSTOM;
    if (!mapping.redirectToPrimary && !enforcePlatformToCustom) return null;

    return { hostname: primary.hostname, statusCode: 308 };
  }

  private normalize(value: string | undefined) {
    if (!value || value.includes(',')) this.missing();
    const match = value
      .trim()
      .toLowerCase()
      .replace(/\.$/, '')
      .match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!match || !match[1] || match[1].length > 253) this.missing();
    if (match[2] && Number(match[2]) > 65535) this.missing();
    return match[1];
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'HOSTED_APPLICATION_NOT_FOUND',
      message: 'Hosted application was not found.',
    });
  }
}
