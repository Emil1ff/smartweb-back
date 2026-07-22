import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';
import { DomainRoutingService } from '@/modules/publishing/services/domain-routing.service';

@Injectable()
export class HostedRuntimeService {
  constructor(
    private readonly domains: DomainRoutingService,
    private readonly runtime: ApplicationRuntimeService,
  ) {}

  async context(lang: string, host: string | undefined) {
    const domain = await this.domains.resolve(host);
    const application = domain.application;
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

  private withDomain<T extends { data?: Record<string, unknown> }>(
    response: T,
    domain: {
      id: string;
      hostname: string;
      type: string;
      isPrimary: boolean;
      redirectToPrimary: boolean;
    },
  ) {
    return {
      ...response,
      data: {
        ...response.data,
        domain: this.domain(domain),
      },
    };
  }

  private domain(domain: {
    id: string;
    hostname: string;
    type: string;
    isPrimary: boolean;
    redirectToPrimary: boolean;
  }) {
    return {
      id: domain.id,
      hostname: domain.hostname,
      type: domain.type,
      isPrimary: domain.isPrimary,
      redirectToPrimary: domain.redirectToPrimary,
    };
  }
}
