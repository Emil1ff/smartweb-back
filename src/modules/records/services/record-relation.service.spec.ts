import {
  DataOwnershipMode,
  DataRelationType,
  RelationDeleteBehavior,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { RecordRelationService } from '@/modules/records/services/record-relation.service';

describe('RecordRelationService published schema boundary', () => {
  const assertPermission = jest.fn();
  const scopeRecords = jest.fn().mockReturnValue({});
  const service = new RecordRelationService(
    { assertPermission } as never,
    { scope: scopeRecords } as never,
  );
  const actor = { id: 'actor-id', isRoot: false } as AuthenticatedUser;
  const schema = {
    formatVersion: 1,
    models: [
      {
        id: 'source-model',
        key: 'Source',
        ownershipMode: DataOwnershipMode.SHARED,
        fields: [],
      },
      {
        id: 'target-model',
        key: 'Target',
        ownershipMode: DataOwnershipMode.SHARED,
        fields: [],
      },
    ],
    relations: [
      {
        id: 'published-relation',
        sourceModelId: 'source-model',
        targetModelId: 'target-model',
        sourceKey: 'targets',
        targetKey: 'source',
        type: DataRelationType.ONE_TO_MANY,
        required: false,
        onDelete: RelationDeleteBehavior.CASCADE,
        deletedAt: null,
      },
    ],
  } as never;

  beforeEach(() => jest.clearAllMocks());

  it('validates relation writes from the release schema without querying draft relations', async () => {
    const tx = {
      applicationRecord: {
        findMany: jest.fn().mockResolvedValue([{ id: 'target-record' }]),
      },
      recordRelation: {
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
    };

    await service.replace(tx as never, {
      actor,
      applicationId: 'application-id',
      modelId: 'source-model',
      recordId: 'source-record',
      relations: [{ key: 'targets', recordIds: ['target-record'] }],
      scope: {
        isOwner: false,
        recordScopes: { 'Target.View': [] },
      } as never,
      schema,
    });

    expect(assertPermission).toHaveBeenCalledWith(
      expect.any(Object),
      'Target.View',
    );
    expect(tx.recordRelation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          relationId: 'published-relation',
          sourceRecordId: 'source-record',
          targetRecordId: 'target-record',
        }),
      ],
    });
  });

  it('uses the release delete policy for bounded cascades', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        {
          relationId: 'published-relation',
          targetRecordId: 'target-record',
        },
      ])
      .mockResolvedValueOnce([]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      recordRelation: { findMany, deleteMany: jest.fn() },
      recordIndexValue: { deleteMany: jest.fn() },
      recordUniqueValue: { deleteMany: jest.fn() },
      applicationRecord: { updateMany },
    };

    const deleted = await service.deleteGraph(
      tx as never,
      'application-id',
      'source-record',
      actor.id,
      schema,
      1,
    );

    expect(deleted).toEqual(['source-record', 'target-record']);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.recordIndexValue.deleteMany.mock.invocationCallOrder[0],
    );
  });

  it('does not treat retained edges for an unpublished relation as RESTRICT', async () => {
    const tx = {
      recordRelation: {
        findMany: jest.fn().mockResolvedValue([
          {
            relationId: 'deprecated-relation',
            targetRecordId: 'target-record',
          },
        ]),
        deleteMany: jest.fn(),
      },
      recordIndexValue: { deleteMany: jest.fn() },
      recordUniqueValue: { deleteMany: jest.fn() },
      applicationRecord: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    await expect(
      service.deleteGraph(
        tx as never,
        'application-id',
        'source-record',
        actor.id,
        { formatVersion: 1, models: [], relations: [] } as never,
        2,
      ),
    ).resolves.toEqual(['source-record']);
    expect(tx.recordRelation.deleteMany).toHaveBeenCalled();
  });
});
