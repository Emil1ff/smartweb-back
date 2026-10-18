import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { WorkspaceMemberRole } from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { resolveLanguage, translateMessage } from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { WorkspaceRepository } from '@/modules/workspaces/repositories/workspace.repository';

@Injectable()
export class WorkspacePolicyService {
  constructor(
    private readonly repository: WorkspaceRepository,
    private readonly context: RequestContextService,
  ) {}

  async require(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    roles?: WorkspaceMemberRole[],
    includeDeleted = false,
  ) {
    const workspace = await this.repository.findAccessible(
      actor.id,
      actor.isRoot,
      id,
      includeDeleted,
    );
    if (!workspace)
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: translateMessage(
          'workspaces.error.not_found',
          resolveLanguage(lang),
        ),
      });
    this.context.setScope({ workspaceId: workspace.id, applicationId: null });
    const effectiveRole = WorkspaceRepository.effectiveRole(
      actor.isRoot,
      workspace.memberships,
    );
    if (
      !actor.isRoot &&
      roles &&
      !roles.includes(effectiveRole as WorkspaceMemberRole)
    )
      throw new ForbiddenException({
        code: 'WORKSPACE_ROLE_REQUIRED',
        message: translateMessage(
          'workspaces.error.owner_required',
          resolveLanguage(lang),
        ),
      });
    return { workspace, effectiveRole };
  }
}
