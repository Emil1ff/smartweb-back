import { ConflictException } from '@nestjs/common';
import { DataFieldType } from '@prisma/client';
import { FieldsService } from '@/modules/data-schema/services/fields.service';
import { ModelsService } from '@/modules/data-schema/services/models.service';

describe('builder schema mutation fences', () => {
  const blocked = new ConflictException({
    code: 'MODEL_SCHEMA_CHANGE_IN_PROGRESS',
  });

  it('rejects invalid field validation on create and update before mutation', async () => {
    const createTx = jest.fn();
    const createService = new FieldsService(
      { $transaction: createTx } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      {} as never,
      {} as never,
    );
    await expect(
      createService.create(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        {
          key: 'unsafe',
          type: DataFieldType.TEXT,
          validation: { pattern: '[' },
        } as never,
      ),
    ).rejects.toMatchObject({
      response: { code: 'FIELD_VALIDATION_CONFIG_INVALID' },
    });
    expect(createTx).not.toHaveBeenCalled();

    const updateMany = jest.fn();
    const tx = {
      dataModel: { findFirst: jest.fn().mockResolvedValue({ id: 'model-id' }) },
      dataField: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'field-id',
          key: 'unsafe',
          type: DataFieldType.TEXT,
          isSystem: false,
        }),
        updateMany,
      },
    };
    const updateService = new FieldsService(
      {
        $transaction: jest.fn(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
      } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
        notFound: jest.fn(),
      } as never,
      {} as never,
      { assertSchemaMutable: jest.fn() } as never,
    );
    await expect(
      updateService.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        'field-id',
        { version: 1, validation: { pattern: '(a+)+$' } },
      ),
    ).rejects.toMatchObject({
      response: { code: 'FIELD_VALIDATION_CONFIG_INVALID' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects invalid nested field validation before model creation', async () => {
    const transaction = jest.fn();
    const service = new ModelsService(
      { $transaction: transaction } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.create('en', { id: 'actor-id' } as never, 'application-id', {
        fields: [
          {
            key: 'score',
            type: DataFieldType.INTEGER,
            validation: { min: 10, max: 1 },
          },
        ],
      } as never),
    ).rejects.toMatchObject({
      response: { code: 'FIELD_VALIDATION_CONFIG_INVALID' },
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('fences field add, edit, and removal inside their transactions', async () => {
    const tx = {};
    const assertSchemaMutable = jest.fn().mockRejectedValue(blocked);
    const prisma = {
      dataModel: { findFirst: jest.fn().mockResolvedValue({ id: 'model-id' }) },
      dataField: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'field-id',
          isSystem: false,
          required: false,
          unique: false,
          indexed: false,
          searchable: false,
          sortable: false,
          validation: null,
        }),
      },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const support = {
      write: jest.fn().mockResolvedValue({
        application: { workspaceId: 'workspace-id' },
      }),
      notFound: jest.fn(() => {
        throw new Error('not found');
      }),
    };
    const service = new FieldsService(
      prisma as never,
      support as never,
      {} as never,
      { assertSchemaMutable } as never,
    );

    await expect(
      service.create(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        {} as never,
      ),
    ).rejects.toBe(blocked);
    await expect(
      service.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        'field-id',
        { version: 1 },
      ),
    ).rejects.toBe(blocked);
    await expect(
      service.remove(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        'field-id',
        {} as never,
      ),
    ).rejects.toBe(blocked);

    expect(assertSchemaMutable).toHaveBeenCalledTimes(3);
    expect(assertSchemaMutable).toHaveBeenNthCalledWith(
      1,
      tx,
      'application-id',
      ['model-id'],
    );
  });

  it('rechecks the active model and field only after taking the fence', async () => {
    const missing = new Error('model or field was removed');
    const assertSchemaMutable = jest.fn().mockResolvedValue(undefined);
    const createField = jest.fn();
    const tx = {
      dataModel: {
        findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
          id: 'model-id',
        }),
      },
      dataField: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: createField,
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const support = {
      write: jest.fn().mockResolvedValue({
        application: { workspaceId: 'workspace-id' },
      }),
      notFound: jest.fn(() => {
        throw missing;
      }),
    };
    const service = new FieldsService(
      prisma as never,
      support as never,
      {} as never,
      { assertSchemaMutable } as never,
    );

    await expect(
      service.create(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        {} as never,
      ),
    ).rejects.toBe(missing);
    await expect(
      service.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        'field-id',
        { version: 1 },
      ),
    ).rejects.toBe(missing);

    expect(assertSchemaMutable.mock.invocationCallOrder[0]).toBeLessThan(
      tx.dataModel.findFirst.mock.invocationCallOrder[0],
    );
    expect(assertSchemaMutable.mock.invocationCallOrder[1]).toBeLessThan(
      tx.dataModel.findFirst.mock.invocationCallOrder[1],
    );
    expect(tx.dataField.findFirst).toHaveBeenCalledTimes(1);
    expect(createField).not.toHaveBeenCalled();
  });

  it('requires a plan for active-release or populated models, not empty draft-only models', async () => {
    const activeReleaseSchema = jest
      .fn()
      .mockResolvedValueOnce({
        formatVersion: 1,
        models: [{ id: 'other-model' }],
        relations: [],
      })
      .mockResolvedValueOnce({
        formatVersion: 1,
        models: [{ id: 'model-id' }],
        relations: [],
      })
      .mockResolvedValueOnce({
        formatVersion: 1,
        models: [{ id: 'other-model' }],
        relations: [],
      });
    const tx = {
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ publishedVersion: 4 }),
      },
      applicationRecord: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'record-id' }),
      },
    };
    const service = new FieldsService(
      {} as never,
      {} as never,
      {} as never,
      { activeReleaseSchema } as never,
    );
    const internals = service as unknown as {
      requirePlanWhenRecordsExist: (
        client: unknown,
        applicationId: string,
        modelId: string,
        creating: boolean,
      ) => Promise<void>;
    };

    await expect(
      internals.requirePlanWhenRecordsExist(
        tx,
        'application-id',
        'model-id',
        true,
      ),
    ).resolves.toBeUndefined();
    await expect(
      internals.requirePlanWhenRecordsExist(
        tx,
        'application-id',
        'model-id',
        true,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      internals.requirePlanWhenRecordsExist(
        tx,
        'application-id',
        'model-id',
        false,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('fences model edit and removal inside their transactions', async () => {
    const tx = {};
    const assertSchemaMutable = jest.fn().mockRejectedValue(blocked);
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const support = {
      write: jest.fn().mockResolvedValue({
        application: { workspaceId: 'workspace-id' },
      }),
    };
    const service = new ModelsService(
      prisma as never,
      support as never,
      {} as never,
      { assertSchemaMutable } as never,
    );

    await expect(
      service.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        { version: 1 },
      ),
    ).rejects.toBe(blocked);
    await expect(
      service.remove(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'model-id',
        {} as never,
      ),
    ).rejects.toBe(blocked);

    expect(assertSchemaMutable).toHaveBeenCalledTimes(2);
    expect(assertSchemaMutable).toHaveBeenNthCalledWith(
      2,
      tx,
      'application-id',
      ['model-id'],
    );
  });

  it('takes the global schema barrier before creating a model', async () => {
    const tx = {};
    const lockSchemaMutation = jest.fn().mockRejectedValue(blocked);
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const service = new ModelsService(
      prisma as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      {} as never,
      { lockSchemaMutation } as never,
    );

    await expect(
      service.create('en', { id: 'actor-id' } as never, 'application-id', {
        fields: [],
      } as never),
    ).rejects.toBe(blocked);
    expect(lockSchemaMutation).toHaveBeenCalledWith(tx, 'application-id', []);
  });
});
