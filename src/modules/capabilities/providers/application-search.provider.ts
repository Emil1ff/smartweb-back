import { Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  CapabilityProvider,
  CapabilityProviderContext,
  CapabilityValidationIssue,
} from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';
import type { Prisma } from '@prisma/client';

@Injectable()
export class ApplicationSearchProvider
  implements CapabilityProvider, OnModuleInit
{
  readonly key = 'search.application-search';
  readonly version = 1;

  constructor(private readonly registry: CapabilityRegistryService) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  validateConfig(config: Record<string, unknown>): CapabilityValidationIssue[] {
    const issues: CapabilityValidationIssue[] = [];
    const modelKeys = config.modelKeys;
    if (
      !Array.isArray(modelKeys) ||
      modelKeys.length < 1 ||
      modelKeys.length > 20 ||
      modelKeys.some(
        (key) => typeof key !== 'string' || !/^[a-z][a-z0-9_]*$/.test(key),
      ) ||
      new Set(modelKeys).size !== modelKeys.length
    )
      issues.push({
        path: 'config.modelKeys',
        code: 'CAPABILITY_SEARCH_MODELS_INVALID',
        message: 'modelKeys must contain 1 to 20 unique model keys.',
      });
    if (
      config.resultLimit !== undefined &&
      (!Number.isInteger(config.resultLimit) ||
        Number(config.resultLimit) < 1 ||
        Number(config.resultLimit) > 25)
    )
      issues.push({
        path: 'config.resultLimit',
        code: 'CAPABILITY_SEARCH_LIMIT_INVALID',
        message: 'resultLimit must be an integer between 1 and 25.',
      });
    return issues;
  }

  async validateEligibility(
    context: Pick<CapabilityProviderContext, 'applicationId' | 'config'>,
    db: Pick<Prisma.TransactionClient, 'dataModel'>,
  ): Promise<CapabilityValidationIssue[]> {
    const modelKeys = this.modelKeys(context.config.modelKeys);
    if (!modelKeys.length) return [];
    const eligibleModels = await db.dataModel.count({
      where: {
        applicationId: context.applicationId,
        key: { in: modelKeys },
        deletedAt: null,
        fields: { some: { searchable: true, isDeprecated: false } },
      },
    });
    return eligibleModels === modelKeys.length
      ? []
      : [
          {
            path: 'config.modelKeys',
            code: 'CAPABILITY_SEARCH_MODEL_INVALID',
            message:
              'Every configured model must exist in this application and contain at least one searchable field.',
          },
        ];
  }

  manifest(context: CapabilityProviderContext) {
    return {
      provider: 'smartweb.native.application-search',
      modelKeys: this.modelKeys(context.config.modelKeys),
      resultLimit: this.limit(context.config.resultLimit),
      enforcesRecordPermissions: true,
      endpoint: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/search`,
    };
  }

  bootstrap(context: CapabilityProviderContext) {
    return this.manifest(context);
  }

  private modelKeys(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((key): key is string => typeof key === 'string')
      : [];
  }

  private limit(value: unknown): number {
    const limit = Number(value ?? 10);
    return Number.isInteger(limit) && limit >= 1 && limit <= 25 ? limit : 10;
  }
}
