import { Module } from '@nestjs/common';
import { WorkspacesController } from '@/modules/workspaces/controllers/workspaces.controller';
import { WorkspaceRepository } from '@/modules/workspaces/repositories/workspace.repository';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import { WorkspacesService } from '@/modules/workspaces/services/workspaces.service';

@Module({
  controllers: [WorkspacesController],
  providers: [WorkspaceRepository, WorkspacePolicyService, WorkspacesService],
  exports: [WorkspacePolicyService, WorkspaceRepository],
})
export class WorkspacesModule {}
