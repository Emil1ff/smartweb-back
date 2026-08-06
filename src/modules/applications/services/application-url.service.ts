import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainMappingStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

@Injectable()
export class ApplicationUrlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Public origin prefers the ACTIVE primary mapping (custom when set). */
  async origin(applicationId: string) {
    const mapping =
      (await this.prisma.domainMapping.findFirst({
        where: {
          applicationId,
          status: DomainMappingStatus.ACTIVE,
          deletedAt: null,
          isPrimary: true,
        },
        select: { hostname: true },
      })) ??
      (await this.prisma.domainMapping.findFirst({
        where: {
          applicationId,
          status: DomainMappingStatus.ACTIVE,
          deletedAt: null,
        },
        orderBy: [{ createdAt: 'asc' }],
        select: { hostname: true },
      }));
    const base = new URL(
      this.config.get<string>('APP_FRONTEND_URL', 'http://localhost:3001'),
    );
    if (mapping) base.hostname = mapping.hostname;
    base.pathname = '/';
    base.search = '';
    base.hash = '';
    return base.toString().replace(/\/$/, '');
  }

  async path(applicationId: string, pathname: string) {
    const origin = await this.origin(applicationId);
    return new URL(pathname.replace(/^\/+/, ''), `${origin}/`).toString();
  }
}
