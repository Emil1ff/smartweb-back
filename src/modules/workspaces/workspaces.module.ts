import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '@/modules/auth/auth.module';
import { BillingModule } from '@/modules/billing/billing.module';
import { WorkspacesController } from '@/modules/workspaces/controllers/workspaces.controller';
import { WorkspaceInvitationsController } from '@/modules/workspaces/controllers/workspace-invitations.controller';
import { WorkspaceRepository } from '@/modules/workspaces/repositories/workspace.repository';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import { WorkspacesService } from '@/modules/workspaces/services/workspaces.service';
import { WorkspaceMembersService } from '@/modules/workspaces/services/workspace-members.service';

@Module({
  imports: [ConfigModule, AuthModule, forwardRef(() => BillingModule)],
  controllers: [WorkspacesController, WorkspaceInvitationsController],
  providers: [
    WorkspaceRepository,
    WorkspacePolicyService,
    WorkspacesService,
    WorkspaceMembersService,
  ],
  exports: [WorkspacePolicyService, WorkspaceRepository],
})
export class WorkspacesModule {}
