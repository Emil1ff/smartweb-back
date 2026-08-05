import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationDomainsController } from '@/modules/domains/controllers/application-domains.controller';
import { PlatformDomainsController } from '@/modules/domains/controllers/platform-domains.controller';
import { ApplicationDomainsService } from '@/modules/domains/services/application-domains.service';
import { DnsLookupService } from '@/modules/domains/services/dns-lookup.service';
import { DomainNameService } from '@/modules/domains/services/domain-name.service';
import { BillingModule } from '@/modules/billing/billing.module';

@Module({
  imports: [ApplicationsModule, BillingModule],
  controllers: [ApplicationDomainsController, PlatformDomainsController],
  providers: [ApplicationDomainsService, DomainNameService, DnsLookupService],
  exports: [ApplicationDomainsService],
})
export class DomainsModule {}
