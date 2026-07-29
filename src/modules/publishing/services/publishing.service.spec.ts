import { BuilderPageStatus, DataModelStatus } from '@prisma/client';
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
    const tx = {
      applicationDraft: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      publishedVersion: {
        create: publishedVersionCreate,
      },
      application: {
        update: jest.fn().mockResolvedValue({ id: 'application-id' }),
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
    } as unknown as PublishingCompilerService;
    const service = new PublishingService(prisma, policy, mutation, compiler);
    const actor = { id: 'actor-id' } as AuthenticatedUser;

    await service.publish('az', actor, 'application-id', {
      expectedRevision: 7,
    });

    const publishCalls = publishedVersionCreate.mock.calls as unknown as Array<
      [{ data: { applicationId: string; snapshot: unknown } }]
    >;
    expect(publishCalls[0][0].data).toMatchObject({
      applicationId: 'application-id',
      snapshot: materialized,
    });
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
  });
});
