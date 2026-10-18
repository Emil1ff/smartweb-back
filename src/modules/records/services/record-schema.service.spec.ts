import { ApplicationStatus, DataModelStatus } from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  RecordSchemaService,
  type RecordPermissionAction,
} from '@/modules/records/services/record-schema.service';
import { RecordValueService } from '@/modules/data-schema/services/record-value.service';

describe('RecordSchemaService runtime authorization', () => {
  const resolveRuntime = jest.fn();
  const assertMutationAccess = jest.fn();
  const assertPermission = jest.fn();
  const findRelease = jest.fn();
  const findPlan = jest.fn().mockResolvedValue(null);
  const service = new RecordSchemaService(
    {
      publishedVersion: { findUnique: findRelease },
      schemaChangePlan: { findFirst: findPlan },
    } as never,
    {
      resolve: resolveRuntime,
      assertMutationAccess,
      assertPermission,
    } as never,
    new RecordValueService(),
  );
  const actor = { id: 'user-id', isRoot: false } as AuthenticatedUser;

  beforeEach(() => {
    jest.clearAllMocks();
    resolveRuntime.mockResolvedValue({
      application: {
        id: 'application-id',
        workspaceId: 'workspace-id',
        status: ApplicationStatus.ACTIVE,
        publishedVersion: 3,
      },
      membership: undefined,
      isOwner: false,
      recordScopes: {},
    });
    findRelease.mockResolvedValue({
      version: 3,
      schemaSnapshot: {
        formatVersion: 1,
        models: [
          {
            id: 'model-id',
            key: 'Patient',
            version: 1,
            status: DataModelStatus.ACTIVE,
            deletedAt: null,
            fields: [],
          },
        ],
        relations: [],
      },
    });
  });

  it.each<RecordPermissionAction>(['Create', 'Update', 'Delete'])(
    'requires active membership before %s authorization',
    async (action) => {
      await service.resolve(actor, 'application-id', 'Patient', action);

      expect(assertMutationAccess).toHaveBeenCalledTimes(1);
      expect(assertPermission).toHaveBeenCalledWith(
        expect.any(Object),
        `Patient.${action}`,
      );
      expect(assertMutationAccess.mock.invocationCallOrder[0]).toBeLessThan(
        assertPermission.mock.invocationCallOrder[0],
      );
    },
  );

  it.each<RecordPermissionAction>(['View', 'Export'])(
    'preserves public read behavior for %s',
    async (action) => {
      await service.resolve(actor, 'application-id', 'Patient', action);

      expect(assertMutationAccess).not.toHaveBeenCalled();
      expect(assertPermission).toHaveBeenCalledWith(
        expect.any(Object),
        `Patient.${action}`,
      );
    },
  );

  it('resolves model metadata from the active immutable release', async () => {
    const result = await service.resolve(
      actor,
      'application-id',
      'Patient',
      'View',
    );

    expect(findRelease).toHaveBeenCalledWith({
      where: {
        applicationId_version: {
          applicationId: 'application-id',
          version: 3,
        },
      },
      select: { schemaSnapshot: true, version: true },
    });
    expect(result).toMatchObject({
      model: { id: 'model-id', key: 'Patient' },
      releaseVersion: 3,
    });
  });
});
