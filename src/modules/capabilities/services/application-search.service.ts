import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { SearchCapabilityRecordsDto } from '@/modules/capabilities/dto/search-capability-records.dto';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { QueryRecordsDto } from '@/modules/records/dto/record.dto';
import { RecordQueryService } from '@/modules/records/services/record-query.service';

type SearchRecord = Record<string, unknown>;

@Injectable()
export class ApplicationSearchService {
  private readonly capabilityKey = 'search.application-search';

  constructor(
    private readonly runtime: CapabilityRuntimeService,
    private readonly records: RecordQueryService,
  ) {}

  async search(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: SearchCapabilityRecordsDto,
  ) {
    const term = dto.query.trim();
    if (term.length < 2)
      throw new BadRequestException({
        code: 'CAPABILITY_SEARCH_QUERY_TOO_SHORT',
        message: 'Search query must contain at least 2 characters.',
      });
    const installation = await this.runtime.requireActive(
      actor,
      applicationId,
      this.capabilityKey,
      { panelId: dto.panelId },
    );
    const config = this.object(installation.config);
    const allowed = this.modelKeys(config.modelKeys);
    const requested = dto.modelKeys?.length ? dto.modelKeys : allowed;
    if (!requested.length || requested.some((key) => !allowed.includes(key)))
      throw new ForbiddenException({
        code: 'CAPABILITY_SEARCH_MODEL_FORBIDDEN',
        message: 'Requested models are not included in the search allow-list.',
      });
    const perModelLimit = Math.min(dto.limit, this.limit(config.resultLimit));
    const groups = await Promise.all(
      requested.map(async (modelKey) => {
        try {
          const query = Object.assign(new QueryRecordsDto(), {
            page: 1,
            limit: perModelLimit,
            search: term,
          });
          const response = await this.records.query(
            lang,
            actor,
            applicationId,
            modelKey,
            query,
          );
          const records = this.recordsFrom(response.data?.records);
          const pagination = this.object(response.data?.pagination);
          return {
            modelKey,
            records,
            total: Number(pagination.total ?? records.length),
          };
        } catch (error) {
          if (
            error instanceof ForbiddenException ||
            error instanceof NotFoundException
          )
            return { modelKey, records: [], total: 0, inaccessible: true };
          throw error;
        }
      }),
    );
    const visibleGroups = groups.filter((group) => !group.inaccessible);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'capabilities.runtime.search.completed',
      service: 'application-search',
      domain: 'application-capabilities',
      data: {
        capabilityKey: this.capabilityKey,
        query: term,
        groups: visibleGroups,
        modelCount: visibleGroups.length,
        resultCount: visibleGroups.reduce(
          (sum, group) => sum + group.records.length,
          0,
        ),
      },
    });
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

  private recordsFrom(value: unknown): SearchRecord[] {
    return Array.isArray(value)
      ? value.filter(
          (record): record is SearchRecord =>
            Boolean(record) &&
            typeof record === 'object' &&
            !Array.isArray(record),
        )
      : [];
  }

  private object(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
