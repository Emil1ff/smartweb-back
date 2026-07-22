import { Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationStatus, DomainMappingStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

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
        application: {
          status: ApplicationStatus.ACTIVE,
          publishedVersion: { gte: 1 },
          deletedAt: null,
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
            workspaceId: true,
            name: true,
            slug: true,
            visibility: true,
            accessMode: true,
            registrationMode: true,
            defaultLanguage: true,
            theme: true,
            publishedVersion: true,
          },
        },
      },
    });
    if (!mapping) this.missing();
    return mapping;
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
