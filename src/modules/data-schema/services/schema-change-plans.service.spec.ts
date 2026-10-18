/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/require-await */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DataFieldType } from '@prisma/client';
import { RecordValueService } from '@/modules/data-schema/services/record-value.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

describe('SchemaChangePlansService runtime and tenant boundaries', () => {
  const write = jest.fn();
  const response = jest.fn((_lang, _key, data) => data);
  const findMany = jest.fn().mockResolvedValue([]);
  const service = new SchemaChangePlansService(
    { schemaChangePlan: { findMany } } as never,
    { write, response } as never,
    new RecordValueService(),
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    write.mockResolvedValue({ application: { id: 'application-id' } });
    findMany.mockResolvedValue([]);
  });

  it('applies application and optional model scope to list queries', async () => {
    await service.list('en', {} as never, 'application-id', 'model-id');

    expect(write).toHaveBeenCalledWith(expect.anything(), 'application-id');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          applicationId: 'application-id',
          modelId: 'model-id',
        }),
      }),
    );
  });

  it('checks release CAS after acquiring shared barriers', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ publishedVersion: 4 }),
      },
      schemaChangePlan: { findFirst },
    };

    await service.assertRuntimeWritable(
      tx as never,
      'application-id',
      'model-id',
      4,
    );

    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ modelId: 'model-id' }),
      }),
    );
  });

  it('fails stale runtime mutations before they can write', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ publishedVersion: 5 }),
      },
      schemaChangePlan: { findFirst: jest.fn() },
    };

    await expect(
      service.assertRuntimeWritable(
        tx as never,
        'application-id',
        'model-id',
        4,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.schemaChangePlan.findFirst).not.toHaveBeenCalled();
  });

  it('uses an application-wide blocker check for cascade deletes', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ publishedVersion: 4 }),
      },
      schemaChangePlan: { findFirst },
    };

    await service.assertRuntimeWritable(
      tx as never,
      'application-id',
      'model-id',
      4,
      true,
    );

    const call = findFirst.mock.calls[0][0];
    expect(call.where).not.toHaveProperty('modelId');
  });

  it('blocks builder schema mutations while a model plan is unresolved', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      schemaChangePlan: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'plan-id',
          modelId: 'model-id',
          status: 'READY',
        }),
      },
    };

    let caught: unknown;
    try {
      await service.assertSchemaMutable(tx as never, 'application-id', [
        'model-id',
      ]);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      code: 'MODEL_SCHEMA_CHANGE_IN_PROGRESS',
      planId: 'plan-id',
      status: 'READY',
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    expect(tx.schemaChangePlan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          rolledBackAt: null,
          modelId: { in: ['model-id'] },
        }),
      }),
    );
  });

  it('treats a READY target draft revision as minimum provenance', async () => {
    const constraints = {
      required: true,
      unique: false,
      indexed: true,
      searchable: false,
      sortable: false,
      defaultValue: null,
      validation: null,
    };
    const ready = {
      id: 'plan-id',
      sourcePublishedVersion: 4,
      targetDraftRevision: 7,
      targetModelVersion: 3,
      targetFieldVersion: 2,
      targetConstraints: constraints,
      model: { version: 3 },
      field: { version: 2, ...constraints },
    };
    const tx = {
      schemaChangePlan: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([ready]),
      },
    };

    await expect(
      service.assertPublishable(tx as never, 'application-id', 8, 4),
    ).resolves.toEqual([ready]);

    tx.schemaChangePlan.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([ready]);
    await expect(
      service.assertPublishable(tx as never, 'application-id', 6, 4),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('treats the source draft revision as minimum provenance', () => {
    const constraints = {
      required: false,
      unique: false,
      indexed: false,
      searchable: false,
      sortable: false,
      defaultValue: null,
      validation: null,
    };
    const plan = {
      sourcePublishedVersion: 4,
      sourceDraftRevision: 7,
      sourceModelVersion: 3,
      sourceFieldVersion: 2,
      sourceConstraints: constraints,
    };
    const context = {
      app: { publishedVersion: 4 },
      draft: { revision: 8 },
      model: { version: 3 },
      field: { version: 2, ...constraints },
    };
    const stale = (
      service as unknown as {
        stale: (planValue: unknown, contextValue: unknown) => unknown;
      }
    ).stale.bind(service);

    expect(stale(plan, context)).toBeNull();
    expect(stale(plan, { ...context, draft: { revision: 6 } })).toMatchObject({
      code: 'SCHEMA_CHANGE_PLAN_STALE',
    });
  });
});

describe('SchemaChangePlansService lifecycle', () => {
  it.each([
    {
      label: 'system',
      field: { isSystem: true, type: DataFieldType.TEXT },
      code: 'SCHEMA_CHANGE_SYSTEM_FIELD_UNSUPPORTED',
    },
    {
      label: 'relation',
      field: { isSystem: false, type: DataFieldType.RELATION },
      code: 'SCHEMA_CHANGE_RELATION_FIELD_UNSUPPORTED',
    },
    ...[
      DataFieldType.FILE,
      DataFieldType.IMAGE,
      DataFieldType.MULTIPLE_FILES,
    ].map((type) => ({
      label: type.toLowerCase(),
      field: { isSystem: false, type },
      code: 'SCHEMA_CHANGE_ASSET_FIELD_UNSUPPORTED',
    })),
  ])(
    'rejects $label fields at the proposal boundary',
    async ({ field, code }) => {
      const tx = {
        $executeRaw: jest.fn(),
        application: {
          findFirst: jest.fn().mockResolvedValue({ publishedVersion: 1 }),
        },
        applicationDraft: {
          findUnique: jest.fn().mockResolvedValue({ revision: 1 }),
        },
        dataModel: {
          findFirst: jest.fn().mockResolvedValue({ version: 1 }),
        },
        dataField: {
          findFirst: jest.fn().mockResolvedValue({
            version: 1,
            required: false,
            unique: false,
            indexed: false,
            searchable: false,
            sortable: false,
            defaultValue: null,
            validation: null,
            ...field,
          }),
        },
      };
      const lifecycle = new SchemaChangePlansService(
        {
          $transaction: jest.fn(
            (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
          ),
        } as never,
        {
          write: jest.fn().mockResolvedValue({
            application: { workspaceId: 'workspace-id' },
          }),
        } as never,
        new RecordValueService(),
        {} as never,
      );

      let caught: unknown;
      try {
        await lifecycle.propose(
          'en',
          { id: 'actor-id' } as never,
          'application-id',
          'model-id',
          'field-id',
          {
            expectedPublishedVersion: 1,
            expectedDraftRevision: 1,
            expectedModelVersion: 1,
            expectedFieldVersion: 1,
            indexed: true,
          },
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        code,
      });
    },
  );

  it('rejects an unsafe validation pattern before creating an empty-model plan', async () => {
    const create = jest.fn();
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findFirst: jest.fn().mockResolvedValue({ publishedVersion: 1 }),
      },
      applicationDraft: {
        findUnique: jest.fn().mockResolvedValue({ revision: 2 }),
      },
      dataModel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'model-id',
          applicationId: 'application-id',
          version: 3,
          deletedAt: null,
        }),
      },
      dataField: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'field-id',
          modelId: 'model-id',
          key: 'marker',
          type: DataFieldType.TEXT,
          required: false,
          unique: false,
          indexed: false,
          searchable: false,
          sortable: false,
          isSystem: false,
          isDeprecated: false,
          defaultValue: null,
          validation: null,
          version: 4,
        }),
      },
      schemaChangePlan: { create },
    };
    const lifecycle = new SchemaChangePlansService(
      {
        $transaction: jest.fn(async (callback) => callback(tx)),
      } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      new RecordValueService(),
      {} as never,
    );

    await expect(
      lifecycle.propose(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        'field-id',
        {
          expectedPublishedVersion: 1,
          expectedDraftRevision: 2,
          expectedModelVersion: 3,
          expectedFieldVersion: 4,
          validation: { pattern: '(a+)+$' },
          backfillDefaultProvided: false,
        },
      ),
    ).rejects.toMatchObject({
      response: { code: 'FIELD_VALIDATION_CONFIG_INVALID' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a plan for an empty model absent from the active release', async () => {
    const create = jest.fn();
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findFirst: jest.fn().mockResolvedValue({ publishedVersion: 1 }),
      },
      applicationDraft: {
        findUnique: jest.fn().mockResolvedValue({ revision: 2 }),
      },
      dataModel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'draft-model-id',
          applicationId: 'application-id',
          version: 3,
          deletedAt: null,
        }),
      },
      dataField: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'field-id',
          modelId: 'draft-model-id',
          key: 'marker',
          type: DataFieldType.TEXT,
          required: false,
          unique: false,
          indexed: false,
          searchable: false,
          sortable: false,
          isSystem: false,
          isDeprecated: false,
          defaultValue: null,
          validation: null,
          version: 4,
        }),
      },
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue({
          schemaSnapshot: {
            formatVersion: 1,
            models: [{ id: 'published-model-id', fields: [] }],
            relations: [],
          },
        }),
      },
      applicationRecord: { findFirst: jest.fn().mockResolvedValue(null) },
      schemaChangePlan: { create },
    };
    const lifecycle = new SchemaChangePlansService(
      {
        $transaction: jest.fn(async (callback) => callback(tx)),
      } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      new RecordValueService(),
      {} as never,
    );

    await expect(
      lifecycle.propose(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'draft-model-id',
        'field-id',
        {
          expectedPublishedVersion: 1,
          expectedDraftRevision: 2,
          expectedModelVersion: 3,
          expectedFieldVersion: 4,
          indexed: true,
          backfillDefaultProvided: false,
        },
      ),
    ).rejects.toMatchObject({
      response: { code: 'SCHEMA_CHANGE_PLAN_NOT_REQUIRED' },
    });
    expect(tx.publishedVersion.findUnique).toHaveBeenCalled();
    expect(tx.applicationRecord.findFirst).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        modelId: 'draft-model-id',
        deletedAt: null,
      },
      select: { id: true },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not let a stale failed batch overwrite newer plan progress', async () => {
    const update = jest.fn();
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ modelId: 'model-id' })
      .mockResolvedValueOnce(null);
    const tx = {
      $executeRaw: jest.fn(),
      schemaChangePlan: { findFirst, update },
    };
    const prisma = {
      $transaction: jest.fn(async (callback) => callback(tx)),
    };
    const mutation = { audit: jest.fn(), event: jest.fn() };
    const lifecycle = new SchemaChangePlansService(
      prisma as never,
      {} as never,
      new RecordValueService(),
      mutation as never,
    );
    const markFailed = (
      lifecycle as unknown as {
        markFailed: (
          applicationId: string,
          planId: string,
          actorId: string,
          attemptedVersion: number,
          error: unknown,
        ) => Promise<unknown>;
      }
    ).markFailed.bind(lifecycle);
    const originalError = new Error('batch A failed after batch B committed');

    const result = await markFailed(
      'application-id',
      'plan-id',
      'actor-id',
      7,
      originalError,
    );

    expect(result).toBeNull();
    expect(findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ version: 7 }),
      }),
    );
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    expect(update).not.toHaveBeenCalled();
    expect(mutation.audit).not.toHaveBeenCalled();
    expect(mutation.event).not.toHaveBeenCalled();
  });

  it('validates and advances an empty-model plan through READY atomically', async () => {
    let draftRevision = 1;
    let plan = {
      id: 'plan-id',
      applicationId: 'application-id',
      modelId: 'model-id',
      fieldId: 'field-id',
      status: 'PROPOSED',
      sourcePublishedVersion: 1,
      sourceDraftRevision: 1,
      targetDraftRevision: null,
      sourceModelVersion: 1,
      targetModelVersion: null,
      sourceFieldVersion: 1,
      targetFieldVersion: null,
      sourceConstraints: {
        required: false,
        unique: false,
        indexed: false,
        searchable: false,
        sortable: false,
        defaultValue: null,
        validation: null,
      },
      targetConstraints: {
        required: true,
        unique: false,
        indexed: true,
        searchable: false,
        sortable: false,
        defaultValue: null,
        validation: null,
      },
      impact: {},
      backfill: { defaultProvided: true, defaultValue: 'seed' },
      cursorRecordId: null,
      totalRecords: 0,
      processedRecords: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorMetadata: null,
      version: 1,
      createdBy: 'actor-id',
      updatedBy: 'actor-id',
      createdAt: new Date(),
      updatedAt: new Date(),
      validatedAt: null,
      backfillStartedAt: null,
      readyAt: null,
      activatedAt: null,
      failedAt: null,
      rolledBackAt: null,
      rolledBackBy: null,
      activatedVersionId: null,
    };
    const application = {
      id: 'application-id',
      workspaceId: 'workspace-id',
      publishedVersion: 1,
    };
    const model = {
      id: 'model-id',
      applicationId: 'application-id',
      version: 1,
      deletedAt: null,
    };
    const field = {
      id: 'field-id',
      modelId: 'model-id',
      key: 'marker',
      label: 'Marker',
      type: 'TEXT',
      required: false,
      unique: false,
      indexed: false,
      searchable: false,
      sortable: false,
      isSystem: false,
      isDeprecated: false,
      defaultValue: null,
      validation: null,
      presentation: null,
      order: 0,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const applyPlanUpdate = jest.fn(async ({ data }) => {
      plan = {
        ...plan,
        ...data,
        version:
          typeof data.version === 'object'
            ? plan.version + data.version.increment
            : (data.version ?? plan.version),
      };
      return plan;
    });
    const tx = {
      $executeRaw: jest.fn(),
      schemaChangePlan: {
        findFirst: jest.fn(async ({ select }) =>
          select ? { modelId: plan.modelId } : plan,
        ),
        update: applyPlanUpdate,
      },
      application: {
        findUniqueOrThrow: jest.fn(async ({ select }) =>
          select ? { workspaceId: application.workspaceId } : application,
        ),
      },
      applicationDraft: {
        findUniqueOrThrow: jest.fn(async () => ({ revision: draftRevision })),
      },
      dataModel: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(model),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      dataField: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(field),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      applicationRecord: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      recordIndexValue: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      recordUniqueValue: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback) => callback(tx)),
    };
    const mutation = { audit: jest.fn(), event: jest.fn() };
    const support = {
      write: jest.fn().mockResolvedValue({ application }),
      response: jest.fn((_lang, _key, data) => data),
      changed: jest.fn(async () => {
        draftRevision += 1;
        await mutation.audit();
        await mutation.event();
      }),
    };
    const lifecycle = new SchemaChangePlansService(
      prisma as never,
      support as never,
      new RecordValueService(),
      mutation as never,
    );

    const validated = (await lifecycle.validate(
      'en',
      { id: 'actor-id' } as never,
      'application-id',
      'plan-id',
      { expectedVersion: 1 },
    )) as any;
    expect(validated.plan).toMatchObject({ status: 'VALIDATED', version: 2 });

    const ready = (await lifecycle.backfill(
      'en',
      { id: 'actor-id' } as never,
      'application-id',
      'plan-id',
      { expectedVersion: 2, batchSize: 1 },
    )) as any;
    expect(ready.plan).toMatchObject({
      status: 'READY',
      version: 4,
      targetDraftRevision: 2,
      targetModelVersion: 2,
      targetFieldVersion: 2,
    });
    expect(support.changed).toHaveBeenCalledTimes(1);
    expect(tx.dataField.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.dataModel.updateMany).toHaveBeenCalledTimes(1);

    support.changed.mockClear();
    mutation.audit.mockClear();
    mutation.event.mockClear();
    const rolledBack = (await lifecycle.rollback(
      'en',
      { id: 'actor-id' } as never,
      'application-id',
      'plan-id',
      { expectedVersion: 4 },
    )) as any;
    expect(rolledBack.plan).toMatchObject({
      status: 'FAILED',
      version: 5,
      rolledBackBy: 'actor-id',
    });
    expect(support.changed).toHaveBeenCalledTimes(1);
    expect(mutation.audit).toHaveBeenCalledTimes(1);
    expect(mutation.event).toHaveBeenCalledTimes(1);
  });
});
