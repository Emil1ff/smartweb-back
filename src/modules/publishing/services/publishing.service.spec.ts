import {
  ApplicationStatus,
  BuilderPageStatus,
  DataModelStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';
import { PublishingService } from '@/modules/publishing/services/publishing.service';

describe('PublishingService status materialization', () => {
  it('stores the materialized snapshot and activates only DRAFT resources', async () => {
    const snapshot = {
      id: 'application-id',
      draft: { revision: 7 },
      pages: [
        { id: 'draft-page', status: BuilderPageStatus.DRAFT },
        { id: 'hidden-page', status: BuilderPageStatus.HIDDEN },
      ],
      models: [
        { id: 'draft-model', status: DataModelStatus.DRAFT },
        { id: 'deprecated-model', status: DataModelStatus.DEPRECATED },
      ],
    };
    const materialized = {
      ...snapshot,
      pages: [
        { id: 'draft-page', status: BuilderPageStatus.ACTIVE },
        { id: 'hidden-page', status: BuilderPageStatus.HIDDEN },
      ],
      models: [
        { id: 'draft-model', status: DataModelStatus.ACTIVE },
        { id: 'deprecated-model', status: DataModelStatus.DEPRECATED },
      ],
    };
    const builderPageUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const dataModelUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const publishedVersionCreate = jest.fn().mockResolvedValue({
      id: 'published-id',
      version: 3,
    });
    const releaseArtifacts = {
      snapshot: materialized,
      uiSnapshot: { formatVersion: 1, content: { id: 'application-id' } },
      schemaSnapshot: {
        formatVersion: 1,
        models: materialized.models,
        relations: [],
      },
      capabilityManifest: { formatVersion: 1, capabilities: [] },
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
      applicationDraft: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      publishedVersion: {
        create: publishedVersionCreate,
      },
      application: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      builderPage: {
        updateMany: builderPageUpdateMany,
      },
      dataModel: {
        updateMany: dataModelUpdateMany,
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    const policy = {
      require: jest.fn().mockResolvedValue({
        application: {
          workspaceId: 'workspace-id',
          publishedVersion: 2,
          version: 5,
          status: ApplicationStatus.DRAFT_ONLY,
          suspendedAt: null,
          suspensionSource: null,
        },
      }),
    } as unknown as ApplicationPolicyService;
    const mutation = {
      audit: jest.fn(),
      event: jest.fn(),
    } as unknown as ApplicationMutationService;
    const compiler = {
      snapshot: jest.fn().mockResolvedValue(snapshot),
      validate: jest.fn().mockReturnValue([]),
      materializeForPublish: jest.fn().mockReturnValue(materialized),
      releaseArtifacts: jest.fn().mockReturnValue(releaseArtifacts),
    } as unknown as PublishingCompilerService;
    const schemaChanges = {
      assertPublishable: jest.fn().mockResolvedValue([]),
      activateForRelease: jest.fn(),
    };
    const service = new PublishingService(
      prisma,
      policy,
      mutation,
      compiler,
      schemaChanges as never,
    );
    const actor = { id: 'actor-id' } as AuthenticatedUser;

    await service.publish('az', actor, 'application-id', {
      expectedRevision: 7,
    });

    const publishCalls = publishedVersionCreate.mock.calls as unknown as Array<
      [
        {
          data: {
            applicationId: string;
            snapshot: unknown;
            uiSnapshot: unknown;
            schemaSnapshot: unknown;
            capabilityManifest: unknown;
          };
        },
      ]
    >;
    expect(publishCalls[0][0].data).toMatchObject({
      applicationId: 'application-id',
      snapshot: materialized,
      uiSnapshot: releaseArtifacts.uiSnapshot,
      schemaSnapshot: releaseArtifacts.schemaSnapshot,
      capabilityManifest: releaseArtifacts.capabilityManifest,
    });
    expect(tx.application.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'application-id',
        version: 5,
        publishedVersion: 2,
        deletedAt: null,
        status: {
          in: [
            ApplicationStatus.DRAFT_ONLY,
            ApplicationStatus.ACTIVE,
            ApplicationStatus.MAINTENANCE,
          ],
        },
        suspendedAt: null,
        suspensionSource: null,
        workspace: { deletedAt: null },
      },
      data: {
        publishedVersion: 3,
        status: 'ACTIVE',
        version: { increment: 1 },
      },
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(builderPageUpdateMany).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        deletedAt: null,
        status: BuilderPageStatus.DRAFT,
      },
      data: { status: BuilderPageStatus.ACTIVE },
    });
    expect(dataModelUpdateMany).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        deletedAt: null,
        status: DataModelStatus.DRAFT,
      },
      data: { status: DataModelStatus.ACTIVE },
    });

    tx.application.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.publish('az', actor, 'application-id', {
        expectedRevision: 7,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PUBLISH_LIFECYCLE_CONFLICT' },
    });
  });
});
