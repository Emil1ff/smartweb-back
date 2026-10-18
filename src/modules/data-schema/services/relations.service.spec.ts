import { ConflictException } from '@nestjs/common';
import { RelationsService } from '@/modules/data-schema/services/relations.service';

describe('RelationsService release-safe guards', () => {
  it('fences relation creation and removal for both affected models', async () => {
    const blocked = new ConflictException({
      code: 'MODEL_SCHEMA_CHANGE_IN_PROGRESS',
    });
    const tx = {
      dataRelation: {
        findFirst: jest.fn().mockResolvedValue({
          sourceModelId: 'source-model',
          targetModelId: 'target-model',
        }),
      },
    };
    const transaction = jest.fn(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    const assertSchemaMutable = jest.fn().mockRejectedValue(blocked);
    const service = new RelationsService(
      { $transaction: transaction } as never,
      {
        write: jest.fn().mockResolvedValue({
          application: { workspaceId: 'workspace-id' },
        }),
      } as never,
      {} as never,
      { assertSchemaMutable } as never,
    );

    await expect(
      service.create('en', { id: 'actor-id' } as never, 'application-id', {
        sourceModelId: 'source-model',
        targetModelId: 'target-model',
        onDelete: 'RESTRICT',
        required: false,
        confirmCascade: false,
      } as never),
    ).rejects.toBe(blocked);
    await expect(
      service.remove(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'relation-id',
        {} as never,
      ),
    ).rejects.toBe(blocked);

    expect(assertSchemaMutable).toHaveBeenCalledTimes(2);
    expect(assertSchemaMutable).toHaveBeenNthCalledWith(
      2,
      tx,
      'application-id',
      ['source-model', 'target-model'],
    );
  });

  it('rechecks the published application state after acquiring schema locks', async () => {
    const current = {
      required: false,
      onDelete: 'RESTRICT',
      sourceModelId: 'source-model',
      targetModelId: 'target-model',
    };
    const updateMany = jest.fn();
    const tx = {
      dataRelation: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            sourceModelId: current.sourceModelId,
            targetModelId: current.targetModelId,
          })
          .mockResolvedValueOnce(current),
        updateMany,
      },
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          publishedVersion: 1,
          workspaceId: 'workspace-id',
        }),
      },
    };
    const transaction = jest.fn(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    const support = {
      write: jest.fn().mockResolvedValue({
        application: { publishedVersion: 0, workspaceId: 'workspace-id' },
      }),
      notFound: jest.fn(() => {
        throw new Error('not found');
      }),
    };
    const assertSchemaMutable = jest.fn().mockResolvedValue(undefined);
    const activeReleaseSchema = jest.fn().mockResolvedValue({
      formatVersion: 1,
      models: [{ id: 'source-model' }],
      relations: [],
    });
    const service = new RelationsService(
      { $transaction: transaction } as never,
      support as never,
      {} as never,
      { assertSchemaMutable, activeReleaseSchema } as never,
    );

    let caught: unknown;
    try {
      await service.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'relation-id',
        { version: 1, required: true, confirmCascade: false },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect((caught as ConflictException).getResponse()).toMatchObject({
      code: 'SCHEMA_CHANGE_KIND_UNSUPPORTED',
    });

    expect(assertSchemaMutable).toHaveBeenCalledWith(tx, 'application-id', [
      'source-model',
      'target-model',
    ]);
    expect(assertSchemaMutable.mock.invocationCallOrder[0]).toBeLessThan(
      tx.application.findUniqueOrThrow.mock.invocationCallOrder[0],
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('allows a required relation between empty draft-only models in a published app', async () => {
    const created = { id: 'relation-id' };
    const tx = {
      $executeRaw: jest.fn(),
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          publishedVersion: 4,
          workspaceId: 'workspace-id',
        }),
      },
      dataModel: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'source-model' }, { id: 'target-model' }]),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      applicationRecord: { findFirst: jest.fn().mockResolvedValue(null) },
      dataRelation: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(created),
      },
      dataField: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const support = {
      write: jest.fn().mockResolvedValue({ application: {} }),
      changed: jest.fn().mockResolvedValue(undefined),
      response: jest.fn((_lang: string, _key: string, data: unknown) => data),
    };
    const plans = {
      assertSchemaMutable: jest.fn().mockResolvedValue(undefined),
      activeReleaseSchema: jest.fn().mockResolvedValue({
        formatVersion: 1,
        models: [{ id: 'published-model' }],
        relations: [],
      }),
    };
    const service = new RelationsService(
      {
        $transaction: jest.fn(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
      } as never,
      support as never,
      {} as never,
      plans as never,
    );

    await expect(
      service.create('en', { id: 'actor-id' } as never, 'application-id', {
        sourceModelId: 'source-model',
        targetModelId: 'target-model',
        name: 'Draft link',
        sourceKey: 'targets',
        targetKey: 'source',
        type: 'ONE_TO_MANY',
        onDelete: 'RESTRICT',
        required: true,
        confirmCascade: false,
      } as never),
    ).resolves.toEqual({ relation: created });
    expect(tx.dataRelation.create).toHaveBeenCalledTimes(1);
  });

  it('allows on-delete edits before a draft-only relation is published', async () => {
    const current = {
      required: false,
      onDelete: 'RESTRICT',
      sourceModelId: 'source-model',
      targetModelId: 'target-model',
    };
    const updated = { id: 'relation-id', onDelete: 'CASCADE' };
    const tx = {
      dataRelation: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            sourceModelId: current.sourceModelId,
            targetModelId: current.targetModelId,
          })
          .mockResolvedValueOnce(current),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updated),
      },
      recordRelation: { findFirst: jest.fn().mockResolvedValue(null) },
      application: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          publishedVersion: 4,
          workspaceId: 'workspace-id',
        }),
      },
    };
    const support = {
      write: jest.fn().mockResolvedValue({ application: {} }),
      changed: jest.fn().mockResolvedValue(undefined),
      response: jest.fn((_lang: string, _key: string, data: unknown) => data),
      notFound: jest.fn(() => {
        throw new Error('not found');
      }),
    };
    const service = new RelationsService(
      {
        $transaction: jest.fn(
          (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
        ),
      } as never,
      support as never,
      {} as never,
      {
        assertSchemaMutable: jest.fn().mockResolvedValue(undefined),
        activeReleaseSchema: jest.fn().mockResolvedValue({
          formatVersion: 1,
          models: [{ id: 'source-model' }, { id: 'target-model' }],
          relations: [],
        }),
      } as never,
    );

    await expect(
      service.update(
        'en',
        { id: 'actor-id' } as never,
        'application-id',
        'relation-id',
        {
          version: 1,
          onDelete: 'CASCADE',
          confirmCascade: true,
        } as never,
      ),
    ).resolves.toEqual({ relation: updated });
    expect(tx.dataRelation.updateMany).toHaveBeenCalledTimes(1);
  });
});
