import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CapabilityExportFormat,
  ExportCapabilityRecordsDto,
} from '@/modules/capabilities/dto/export-capability-records.dto';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { QueryRecordsDto } from '@/modules/records/dto/record.dto';
import { RecordQueryService } from '@/modules/records/services/record-query.service';

type ExportRecord = Record<string, unknown>;

@Injectable()
export class ReportsExportService {
  private readonly capabilityKey = 'analytics.reports-export';

  constructor(
    private readonly runtime: CapabilityRuntimeService,
    private readonly records: RecordQueryService,
  ) {}

  async export(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ExportCapabilityRecordsDto,
  ) {
    const installation = await this.runtime.requireActive(
      actor,
      applicationId,
      this.capabilityKey,
      { panelId: dto.panelId },
    );
    const config = this.object(installation.config);
    const query = Object.assign(new QueryRecordsDto(), dto.query ?? {});
    query.page = 1;
    query.limit = Math.min(query.limit, this.maxRows(config.maxRows));
    const result = await this.records.query(
      lang,
      actor,
      applicationId,
      dto.modelKey,
      query,
    );
    const records = this.exportRecords(result.data?.records);
    const format = this.format(dto.format, config.defaultFormat);
    const filename = `${dto.modelKey}-${new Date().toISOString().slice(0, 10)}.${format.toLowerCase()}`;
    const exported =
      format === CapabilityExportFormat.JSON
        ? JSON.stringify(records, null, 2)
        : this.csv(records);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'capabilities.runtime.export.completed',
      service: 'reports-export',
      domain: 'application-capabilities',
      data: {
        capabilityKey: this.capabilityKey,
        modelKey: dto.modelKey,
        format,
        filename,
        mimeType:
          format === CapabilityExportFormat.JSON
            ? 'application/json'
            : 'text/csv; charset=utf-8',
        rowCount: records.length,
        content: exported,
      },
    });
  }

  private format(
    requested: CapabilityExportFormat | undefined,
    value: unknown,
  ) {
    if (requested) return requested;
    return typeof value === 'string' && value.toUpperCase() === 'JSON'
      ? CapabilityExportFormat.JSON
      : CapabilityExportFormat.CSV;
  }

  private maxRows(value: unknown) {
    const rows = Number(value ?? 100);
    return Number.isInteger(rows) && rows >= 1 && rows <= 100 ? rows : 100;
  }

  private exportRecords(value: unknown): ExportRecord[] {
    return Array.isArray(value)
      ? value.filter(
          (item): item is ExportRecord =>
            Boolean(item) && typeof item === 'object' && !Array.isArray(item),
        )
      : [];
  }

  private csv(records: ExportRecord[]) {
    if (!records.length) return '\uFEFF';
    const columns = [
      ...new Set(records.flatMap((record) => Object.keys(record))),
    ];
    const lines = [
      columns.map((column) => this.escape(column)).join(','),
      ...records.map((record) =>
        columns.map((column) => this.escape(record[column])).join(','),
      ),
    ];
    return `\uFEFF${lines.join('\r\n')}`;
  }

  private escape(value: unknown) {
    const normalized = this.stringify(value);
    return `"${normalized.replace(/"/g, '""')}"`;
  }

  private stringify(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean')
      return value.toString();
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'symbol') return value.description ?? '';
    if (typeof value === 'function') return value.name;
    return JSON.stringify(value) ?? '';
  }

  private object(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }
}
