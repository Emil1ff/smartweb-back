import { Injectable, OnModuleInit } from '@nestjs/common';
import type {
  CapabilityProvider,
  CapabilityProviderContext,
  CapabilityValidationIssue,
} from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

@Injectable()
export class ReportsExportProvider implements CapabilityProvider, OnModuleInit {
  readonly key = 'analytics.reports-export';
  readonly version = 1;

  constructor(private readonly registry: CapabilityRegistryService) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  validateConfig(config: Record<string, unknown>): CapabilityValidationIssue[] {
    const issues: CapabilityValidationIssue[] = [];
    if (
      config.defaultFormat !== undefined &&
      (typeof config.defaultFormat !== 'string' ||
        !['CSV', 'JSON'].includes(config.defaultFormat.toUpperCase()))
    )
      issues.push({
        path: 'config.defaultFormat',
        code: 'CAPABILITY_CONFIG_FORMAT_INVALID',
        message: 'defaultFormat must be CSV or JSON.',
      });
    if (
      config.maxRows !== undefined &&
      (!Number.isInteger(config.maxRows) ||
        Number(config.maxRows) < 1 ||
        Number(config.maxRows) > 100)
    )
      issues.push({
        path: 'config.maxRows',
        code: 'CAPABILITY_CONFIG_MAX_ROWS_INVALID',
        message: 'maxRows must be an integer between 1 and 100.',
      });
    return issues;
  }

  manifest(context: CapabilityProviderContext) {
    return {
      provider: 'smartweb.native.reports-export',
      formats: ['CSV', 'JSON'],
      defaultFormat: this.format(context.config.defaultFormat),
      maxRows: this.maxRows(context.config.maxRows),
      enforcesRecordPermissions: true,
      endpoint: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/export`,
    };
  }

  bootstrap(context: CapabilityProviderContext) {
    return this.manifest(context);
  }

  private format(value: unknown) {
    const format = typeof value === 'string' ? value.toUpperCase() : 'CSV';
    return ['CSV', 'JSON'].includes(format) ? format : 'CSV';
  }

  private maxRows(value: unknown) {
    const rows = Number(value ?? 100);
    return Number.isInteger(rows) && rows >= 1 && rows <= 100 ? rows : 100;
  }
}
