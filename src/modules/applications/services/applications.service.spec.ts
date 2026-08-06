import {
  ApplicationStatus,
  DomainMappingStatus,
  WorkspaceMemberRole,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplicationCatalogService } from '@/modules/applications/services/application-catalog.service';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { ApplicationsService } from '@/modules/applications/services/applications.service';

describe('ApplicationsService deletion security', () => {
  it('archives the application and revokes every active preview token atomically', async () => {
    let archivedAt: Date | undefined;
    const applicationUpdate = jest.fn(
      (args: {
        where: { id: string };
        data: { deletedAt: Date; status: ApplicationStatus };
      }) => {
        archivedAt = args.data.deletedAt;
        return Promise.resolve({ id: args.where.id });
      },
    );
    const domainMappingUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const previewTokenUpdateMany = jest.fn().mockResolvedValue({ count: 3 });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'workspace-id' }]),
      workspace: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 'workspace-id', panelMode: 'SINGLE' }),
      },
      application: {
        update: applicationUpdate,
      },
      domainMapping: {
        updateMany: domainMappingUpdateMany,
      },
      previewToken: {
        updateMany: previewTokenUpdateMany,
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    const requireApplication = jest.fn().mockResolvedValue({
      application: {
        id: 'application-id',
        workspaceId: 'workspace-id',
      },
    });
    const policy = {
      require: requireApplication,
    } as unknown as ApplicationPolicyService;
    const auditMutation = jest.fn();
    const mutation = {
      audit: auditMutation,
      event: jest.fn(),
    } as unknown as ApplicationMutationService;
    const service = new ApplicationsService(
      prisma,
      {} as WorkspacePolicyService,
      policy,
      mutation,
      {} as ApplicationCatalogService,
      {} as ApplicationTemplateMaterializerService,
      {} as ConfigService,
      {} as WorkspaceEntitlementService,
    );
    const actor = { id: 'actor-id' } as AuthenticatedUser;

    await service.remove('az', actor, 'application-id');

    expect(requireApplication).toHaveBeenCalledWith(actor, 'application-id', [
      WorkspaceMemberRole.OWNER,
    ]);
    expect(archivedAt).toBeInstanceOf(Date);
    expect(applicationUpdate).toHaveBeenCalledWith({
      where: { id: 'application-id' },
      data: {
        deletedAt: archivedAt,
        status: ApplicationStatus.ARCHIVED,
      },
    });
    expect(domainMappingUpdateMany).toHaveBeenCalledWith({
      where: { applicationId: 'application-id', deletedAt: null },
      data: { status: DomainMappingStatus.SUSPENDED },
    });
    expect(previewTokenUpdateMany).toHaveBeenCalledWith({
      where: { applicationId: 'application-id', revokedAt: null },
      data: { revokedAt: archivedAt },
    });
    expect(auditMutation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'APPLICATION_DELETED',
        newValue: { revokedPreviewTokenCount: 3 },
      }),
    );
  });
});
