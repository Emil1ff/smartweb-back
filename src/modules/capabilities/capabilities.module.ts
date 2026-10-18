import { Module } from '@nestjs/common';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationCapabilitiesController } from '@/modules/capabilities/controllers/application-capabilities.controller';
import { CapabilityCatalogController } from '@/modules/capabilities/controllers/capability-catalog.controller';
import { CapabilityRuntimeController } from '@/modules/capabilities/controllers/capability-runtime.controller';
import { PlatformCapabilitiesController } from '@/modules/capabilities/controllers/platform-capabilities.controller';
import { ApplicationCapabilitiesService } from '@/modules/capabilities/services/application-capabilities.service';
import { CapabilityEligibilityService } from '@/modules/capabilities/services/capability-eligibility.service';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { PlatformCapabilitiesService } from '@/modules/capabilities/services/platform-capabilities.service';
import { ReportsExportProvider } from '@/modules/capabilities/providers/reports-export.provider';
import { ReportsExportService } from '@/modules/capabilities/services/reports-export.service';
import { RecordsModule } from '@/modules/records/records.module';
import { ApplicationSearchProvider } from '@/modules/capabilities/providers/application-search.provider';
import { ApplicationSearchService } from '@/modules/capabilities/services/application-search.service';
import { AppointmentsProvider } from '@/modules/capabilities/providers/appointments.provider';
import { AppointmentsService } from '@/modules/capabilities/services/appointments.service';
import { CommercePaymentsProvider } from '@/modules/capabilities/providers/commerce-payments.provider';
import { SmartCareModule } from '@/modules/smart-care/smart-care.module';

@Module({
  imports: [
    ApplicationsModule,
    ApplicationAccessModule,
    RecordsModule,
    SmartCareModule,
  ],
  controllers: [
    CapabilityCatalogController,
    ApplicationCapabilitiesController,
    CapabilityRuntimeController,
    PlatformCapabilitiesController,
  ],
  providers: [
    CapabilityRegistryService,
    CapabilityEligibilityService,
    ApplicationCapabilitiesService,
    CapabilityRuntimeService,
    PlatformCapabilitiesService,
    ReportsExportProvider,
    ReportsExportService,
    ApplicationSearchProvider,
    ApplicationSearchService,
    AppointmentsProvider,
    AppointmentsService,
    CommercePaymentsProvider,
  ],
  exports: [
    CapabilityRegistryService,
    CapabilityEligibilityService,
    CapabilityRuntimeService,
    PlatformCapabilitiesService,
  ],
})
export class CapabilitiesModule {}
