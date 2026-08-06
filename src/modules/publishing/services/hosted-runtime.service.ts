import { Injectable } from '@nestjs/common';
import { ApplicationVisibility } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';
import {
  DomainRoutingService,
  type DomainRedirect,
} from '@/modules/publishing/services/domain-routing.service';
import { LandingRuntimeService } from '@/modules/publishing/services/landing-runtime.service';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

type ResolvedDomain = {
  id: string;
  hostname: string;
  type: string;
  isPrimary: boolean;
  redirectToPrimary: boolean;
  redirect: DomainRedirect | null;
};

@Injectable()
export class HostedRuntimeService {
  constructor(
    private readonly domains: DomainRoutingService,
    private readonly runtime: ApplicationRuntimeService,
    private readonly landingRuntime: LandingRuntimeService,
    private readonly prisma: PrismaService,
  ) {}

  async context(lang: string, host: string | undefined) {
    const domain = await this.domains.resolve(host);
    const application = domain.application;
    const landing = await this.landingContext(
      domain.applicationId,
      application.publishedVersion,
    );
    return {
      success: true,
      message: 'Hosted application context retrieved.',
      language: lang,
      data: {
        application: {
          id: domain.applicationId,
          name: application.name,
          slug: application.slug,
          visibility: application.visibility,
          accessMode: application.accessMode,
          registrationMode: application.registrationMode,
          defaultLanguage: application.defaultLanguage,
          theme: application.theme,
          publishedVersion: application.publishedVersion,
        },
        landing,
        domain: this.domain(domain),
      },
    };
  }

  async bootstrap(
    lang: string,
    actor: AuthenticatedUser | undefined,
    host: string | undefined,
  ) {
    const domain = await this.domains.resolve(host);
    const response = await this.runtime.bootstrap(
      lang,
      actor,
      domain.applicationId,
    );
    return this.withDomain(response, domain);
  }

  async page(
    lang: string,
    actor: AuthenticatedUser | undefined,
    host: string | undefined,
    panelSlug: string,
    pageSlug: string,
  ) {
    const domain = await this.domains.resolve(host);
    const response = await this.runtime.page(
      lang,
      actor,
      domain.applicationId,
      panelSlug,
      pageSlug,
    );
    return this.withDomain(response, domain);
  }

  async landingBootstrap(
    lang: string,
    actor: AuthenticatedUser | undefined,
    host: string | undefined,
  ) {
    const domain = await this.domains.resolve(host);
    const response = await this.landingRuntime.bootstrap(
      lang,
      actor,
      domain.applicationId,
    );
    return this.withDomain(response, domain);
  }

  async landingPage(
    lang: string,
    actor: AuthenticatedUser | undefined,
    host: string | undefined,
    pageSlug: string,
  ) {
    const domain = await this.domains.resolve(host);
    const response = await this.landingRuntime.page(
      lang,
      actor,
      domain.applicationId,
      pageSlug,
    );
    return this.withDomain(response, domain);
  }

  private withDomain<T extends { data?: Record<string, unknown> }>(
    response: T,
    domain: ResolvedDomain,
  ) {
    return {
      ...response,
      data: {
        ...response.data,
        domain: this.domain(domain),
      },
    };
  }

  private async landingContext(applicationId: string, version: number) {
    const published = await this.prisma.publishedVersion.findUnique({
      where: { applicationId_version: { applicationId, version } },
      select: { snapshot: true },
    });
    const snapshot = published?.snapshot as
      PublishingSnapshot | null | undefined;
    const landing = snapshot?.landingSite;
    if (!landing) return null;
    return {
      enabled: landing.enabled,
      visibility: Object.values(ApplicationVisibility).includes(
        landing.visibility,
      )
        ? landing.visibility
        : ApplicationVisibility.PRIVATE,
    };
  }

  private domain(domain: ResolvedDomain) {
    return {
      id: domain.id,
      hostname: domain.hostname,
      type: domain.type,
      isPrimary: domain.isPrimary,
      redirectToPrimary: domain.redirectToPrimary,
      redirect: domain.redirect,
      canonicalHostname: domain.redirect?.hostname ?? domain.hostname,
    };
  }
}
