import { DataFieldType, DataModelStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  SchemaSqlExportDialect,
  SchemaSqlExportScope,
} from '@/modules/data-schema/dto/schema-sql-export.dto';
import { PostgresqlDdlRendererService } from '@/modules/data-schema/services/postgresql-ddl-renderer.service';
import { SchemaSqlExportService } from '@/modules/data-schema/services/schema-sql-export.service';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';

describe('SchemaSqlExportService', () => {
  const application = {
    findFirst: jest.fn(),
  };
  const supportWrite = jest.fn();
  const mutationAudit = jest.fn(
    (transaction: unknown, audit: unknown): Promise<void> => {
      void transaction;
      void audit;
      return Promise.resolve();
    },
  );
  const mutationTouchDraft = jest.fn();
  const mutationEvent = jest.fn();
  const tx = {};
  const prisma = {
    application,
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  } as unknown as PrismaService;
  const support = {
    write: supportWrite,
    response: jest.fn(
      (_lang: string, _key: string, data: Record<string, unknown>) => ({
        success: true,
        data,
      }),
    ),
    notFound: jest.fn((resource: string) => {
      throw new Error(`${resource} not found`);
    }),
  } as unknown as SchemaSupportService;
  const mutation = {
    audit: mutationAudit,
    touchDraft: mutationTouchDraft,
    event: mutationEvent,
  } as unknown as ApplicationMutationService;
  const service = new SchemaSqlExportService(
    prisma,
    support,
    mutation,
    new PostgresqlDdlRendererService(),
  );
  const actor: AuthenticatedUser = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'owner@example.com',
    username: 'owner',
    isRoot: false,
    sessionId: 'session-id',
    authenticatedAt: new Date('2026-07-29T00:00:00.000Z'),
    roles: [],
    permissions: [],
  };
  const sourceModelId = '00000000-0000-4000-8000-000000000101';
  const targetModelId = '00000000-0000-4000-8000-000000000102';
  const relationId = '00000000-0000-4000-8000-000000000201';

  beforeEach(() => {
    jest.clearAllMocks();
    supportWrite.mockResolvedValue({
      application: { workspaceId: 'workspace-id' },
    });
    application.findFirst.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000010',
      name: 'Hospital',
      slug: 'hospital',
      version: 7,
      draft: { revision: 12 },
      models: [
        {
          id: sourceModelId,
          key: 'hospital',
          name: 'Hospital',
          status: DataModelStatus.ACTIVE,
          fields: [
            {
              id: '00000000-0000-4000-8000-000000000301',
              key: 'id',
              label: 'ID',
              type: DataFieldType.TEXT,
              required: true,
              unique: true,
              indexed: true,
              isSystem: true,
              defaultValue: null,
              validation: null,
            },
          ],
        },
        {
          id: targetModelId,
          key: 'doctor',
          name: 'Doctor',
          status: DataModelStatus.DRAFT,
          fields: [
            {
              id: '00000000-0000-4000-8000-000000000302',
              key: 'id',
              label: 'ID',
              type: DataFieldType.TEXT,
              required: true,
              unique: true,
              indexed: true,
              isSystem: true,
              defaultValue: null,
              validation: null,
            },
          ],
        },
      ],
      relations: [
        {
          id: relationId,
          name: 'Hospital doctors',
          sourceModelId,
          targetModelId,
          sourceKey: 'doctor_list',
          targetKey: 'hospital_id',
          type: 'ONE_TO_MANY',
          onDelete: 'RESTRICT',
          required: false,
        },
      ],
    });
  });

  it('authorizes, generates relation SQL and writes a redacted read audit only', async () => {
    const result = await service.export(
      'az',
      actor,
      '00000000-0000-4000-8000-000000000010',
      {
        scope: SchemaSqlExportScope.RELATION,
        relationId,
        dialect: SchemaSqlExportDialect.POSTGRESQL,
        includeIndexes: true,
      },
    );

    expect(supportWrite).toHaveBeenCalledWith(
      actor,
      '00000000-0000-4000-8000-000000000010',
    );
    expect(result).toMatchObject({
      success: true,
      data: {
        artifact: {
          representation: 'NORMALIZED_DDL',
          safeToExecuteAgainstSmartWebDatabase: false,
          sourceRevision: 12,
          scope: {
            type: SchemaSqlExportScope.RELATION,
            relationId,
          },
        },
      },
    });
    const artifact = (
      result.data as {
        artifact: { content: string; sql: string; checksum: string };
      }
    ).artifact;
    expect(artifact.content).toBe(artifact.sql);
    expect(artifact.content).toContain('FOREIGN KEY ("hospital_id")');
    expect(artifact.content).toContain('-- SELECT');
    expect(artifact.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(mutationAudit).toHaveBeenCalledTimes(1);
    const auditPayload = mutationAudit.mock.calls[0]?.[1] as {
      newValue: Record<string, unknown>;
    };
    expect(JSON.stringify(auditPayload.newValue)).not.toContain('ALTER TABLE');
    expect(mutationTouchDraft).not.toHaveBeenCalled();
    expect(mutationEvent).not.toHaveBeenCalled();
  });

  it('requires a relation id for relation-scoped export', async () => {
    await expect(
      service.export('az', actor, '00000000-0000-4000-8000-000000000010', {
        scope: SchemaSqlExportScope.RELATION,
        dialect: SchemaSqlExportDialect.POSTGRESQL,
        includeIndexes: true,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SQL_EXPORT_RELATION_ID_REQUIRED' },
    });
    expect(application.findFirst).not.toHaveBeenCalled();
    expect(mutationAudit).not.toHaveBeenCalled();
  });

  it('omits deprecated models and their relations from a full export', async () => {
    const snapshot = {
      id: '00000000-0000-4000-8000-000000000010',
      name: 'Hospital',
      slug: 'hospital',
      version: 7,
      draft: { revision: 13 },
      models: [
        {
          id: sourceModelId,
          key: 'hospital',
          name: 'Hospital',
          status: DataModelStatus.ACTIVE,
          fields: [
            {
              id: '00000000-0000-4000-8000-000000000301',
              key: 'id',
              label: 'ID',
              type: DataFieldType.TEXT,
              required: true,
              unique: true,
              indexed: true,
              isSystem: true,
              defaultValue: null,
              validation: null,
            },
          ],
        },
        {
          id: targetModelId,
          key: 'legacy_doctor',
          name: 'Legacy doctor',
          status: DataModelStatus.DEPRECATED,
          fields: [],
        },
      ],
      relations: [
        {
          id: relationId,
          name: 'Legacy relation',
          sourceModelId,
          targetModelId,
          sourceKey: 'legacy_list',
          targetKey: 'hospital_id',
          type: 'ONE_TO_MANY',
          onDelete: 'RESTRICT',
          required: false,
        },
      ],
    };
    application.findFirst.mockResolvedValueOnce(snapshot);

    const result = await service.export(
      'az',
      actor,
      '00000000-0000-4000-8000-000000000010',
      {
        scope: SchemaSqlExportScope.FULL_SCHEMA,
        dialect: SchemaSqlExportDialect.POSTGRESQL,
        includeIndexes: true,
      },
    );
    const artifact = (
      result.data as {
        artifact: {
          content: string;
          warnings: Array<{ code: string }>;
        };
      }
    ).artifact;
    expect(artifact.content).not.toContain('legacy_doctor');
    expect(artifact.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'RELATION_WITH_DEPRECATED_MODEL_SKIPPED',
        }),
      ]),
    );
  });
});
