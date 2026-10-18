import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationMembershipStatus,
  Prisma,
  WorkspaceInvitationStatus,
  WorkspaceMemberRole,
  WorkspaceType,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateWorkspaceInvitationDto,
  RemoveWorkspaceMemberDto,
  TransferWorkspaceOwnershipDto,
  UpdateWorkspaceMemberDto,
} from '@/modules/workspaces/dto/workspace.dto';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';

@Injectable()
export class WorkspaceMembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: WorkspacePolicyService,
    private readonly context: RequestContextService,
    private readonly entitlements: WorkspaceEntitlementService,
    private readonly mailProducer: AuthMailProducer,
    private readonly config: ConfigService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, workspaceId: string) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const members = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, isActive: true },
      select: {
        id: true,
        role: true,
        version: true,
        joinedAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            profile: {
              select: { firstName: true, lastName: true, avatar: true },
            },
          },
        },
      },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
    });
    return this.response(lang, 'workspaces.members.retrieved', { members });
  }

  async invitations(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
  ) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const now = new Date();
    const invitations = await this.prisma.workspaceInvitation.findMany({
      where: { workspaceId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        invitedBy: true,
        expiresAt: true,
        acceptedAt: true,
        acceptedBy: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return this.response(lang, 'workspaces.invitations.retrieved', {
      invitations: invitations.map((invitation) => ({
        ...invitation,
        effectiveStatus:
          invitation.status === WorkspaceInvitationStatus.PENDING &&
          invitation.expiresAt <= now
            ? 'EXPIRED'
            : invitation.status,
      })),
    });
  }

  async invite(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: CreateWorkspaceInvitationDto,
  ) {
    const { workspace, effectiveRole } = await this.policy.require(
      lang,
      actor,
      workspaceId,
      [WorkspaceMemberRole.OWNER, WorkspaceMemberRole.ADMIN],
    );
    if (
      effectiveRole === WorkspaceMemberRole.ADMIN &&
      dto.role !== WorkspaceMemberRole.MEMBER
    )
      this.forbidden(lang);
    const email = dto.email.trim().toLocaleLowerCase('en-US');
    const rawToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(
      Date.now() + dto.expiresInHours * 60 * 60 * 1000,
    );
    const invitation = await this.prisma.$transaction(async (tx) => {
      await this.entitlements.lockBillingAccount(
        tx,
        workspace.billingAccountId,
      );
      await this.lockWorkspace(tx, workspaceId);
      const existing = await tx.workspaceMembership.findFirst({
        where: { workspaceId, isActive: true, user: { email } },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException({
          code: 'WORKSPACE_MEMBER_EXISTS',
          message: this.message(lang, 'workspaces.error.member_exists'),
        });
      await tx.workspaceInvitation.updateMany({
        where: {
          workspaceId,
          email,
          status: WorkspaceInvitationStatus.PENDING,
        },
        data: {
          status: WorkspaceInvitationStatus.REVOKED,
          revokedAt: new Date(),
        },
      });
      if (!actor.isRoot) {
        const now = new Date();
        const [memberCount, pendingInvites] = await Promise.all([
          tx.workspaceMembership.count({
            where: { workspaceId, isActive: true },
          }),
          tx.workspaceInvitation.count({
            where: {
              workspaceId,
              status: WorkspaceInvitationStatus.PENDING,
              expiresAt: { gt: now },
            },
          }),
        ]);
        await this.entitlements.assertWithinLimit(
          workspaceId,
          'team_members.max',
          memberCount + pendingInvites,
          'TEAM_MEMBER_PLAN_LIMIT_REACHED',
          'Plan limitinə çatdınız. Əlavə üzv dəvət etmək üçün planı yüksəldin.',
          tx,
        );
      }
      const created = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          email,
          role: dto.role,
          tokenHash: this.hash(rawToken),
          invitedBy: actor.id,
          expiresAt,
        },
      });
      await this.auditAndEvent(
        tx,
        actor.id,
        workspaceId,
        'WORKSPACE_INVITATION_CREATED',
        'workspace.invitation.created.v1',
        'WorkspaceInvitation',
        created.id,
        {
          email,
          role: dto.role,
          expiresAt: expiresAt.toISOString(),
          quotaBypassed: actor.isRoot,
        },
        true,
      );
      return created;
    });
    const language = resolveLanguage(lang);
    const invitationUrl = this.workspaceInvitationUrl(rawToken);
    await this.mailProducer.enqueue('workspace-invitation', {
      type: 'WORKSPACE_INVITATION',
      to: invitation.email,
      language,
      workspaceName: workspace.name,
      invitationUrl,
      expiresAt: invitation.expiresAt.toISOString(),
    });
    return this.response(lang, 'workspaces.invitation.created', {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        token: rawToken,
      },
    });
  }

  async accept(lang: string, actor: AuthenticatedUser, token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) this.invitationMissing(lang);
    const candidate = await this.prisma.workspaceInvitation.findUnique({
      where: { tokenHash: this.hash(token) },
      select: {
        id: true,
        workspaceId: true,
        workspace: { select: { billingAccountId: true } },
      },
    });
    if (!candidate) this.invitationMissing(lang);
    const membershipId = await this.prisma.$transaction(async (tx) => {
      await this.entitlements.lockBillingAccount(
        tx,
        candidate.workspace.billingAccountId,
      );
      await this.lockInvitationWorkspace(tx, candidate.workspaceId, lang);
      await this.lockInvitation(tx, candidate.id, lang);
      const invitation = await tx.workspaceInvitation.findUnique({
        where: { id: candidate.id },
        include: { workspace: true },
      });
      if (
        !invitation ||
        invitation.status !== WorkspaceInvitationStatus.PENDING
      )
        throw new ConflictException({
          code: 'WORKSPACE_INVITATION_ALREADY_USED',
          message: this.message(lang, 'workspaces.error.invitation_used'),
        });
      if (invitation.expiresAt <= new Date())
        throw new GoneException({
          code: 'WORKSPACE_INVITATION_EXPIRED',
          message: this.message(lang, 'workspaces.error.invitation_expired'),
        });
      if (invitation.workspace.deletedAt) this.invitationMissing(lang);
      if (invitation.email !== actor.email.trim().toLocaleLowerCase('en-US'))
        throw new ForbiddenException({
          code: 'WORKSPACE_INVITATION_EMAIL_MISMATCH',
          message: this.message(lang, 'workspaces.error.invitation_email'),
        });
      const existing = await tx.workspaceMembership.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: invitation.workspaceId,
            userId: actor.id,
          },
        },
      });
      if (existing?.isActive)
        throw new ConflictException({
          code: 'WORKSPACE_MEMBER_EXISTS',
          message: this.message(lang, 'workspaces.error.member_exists'),
        });
      if (!actor.isRoot) {
        const now = new Date();
        const [memberCount, pendingInvitesExcludingCurrent] = await Promise.all(
          [
            tx.workspaceMembership.count({
              where: { workspaceId: invitation.workspaceId, isActive: true },
            }),
            tx.workspaceInvitation.count({
              where: {
                workspaceId: invitation.workspaceId,
                id: { not: invitation.id },
                status: WorkspaceInvitationStatus.PENDING,
                expiresAt: { gt: now },
              },
            }),
          ],
        );
        await this.entitlements.assertWithinLimit(
          invitation.workspaceId,
          'team_members.max',
          memberCount + pendingInvitesExcludingCurrent,
          'TEAM_MEMBER_PLAN_LIMIT_REACHED',
          'Plan limitinə çatdınız. Dəvəti qəbul etmək üçün planı yüksəldin və ya boş yer yaradın.',
          tx,
        );
      }
      const membership = existing
        ? await tx.workspaceMembership.update({
            where: { id: existing.id },
            data: {
              role: invitation.role,
              isActive: true,
              invitedBy: invitation.invitedBy,
              joinedAt: new Date(),
              version: { increment: 1 },
            },
          })
        : await tx.workspaceMembership.create({
            data: {
              workspaceId: invitation.workspaceId,
              userId: actor.id,
              role: invitation.role,
              invitedBy: invitation.invitedBy,
            },
          });
      await tx.workspaceInvitation.update({
        where: { id: invitation.id },
        data: {
          status: WorkspaceInvitationStatus.ACCEPTED,
          acceptedAt: new Date(),
          acceptedBy: actor.id,
        },
      });
      await this.auditAndEvent(
        tx,
        actor.id,
        invitation.workspaceId,
        'WORKSPACE_INVITATION_ACCEPTED',
        'workspace.membership.created.v1',
        'WorkspaceMembership',
        membership.id,
        {
          invitationId: invitation.id,
          userId: actor.id,
          role: invitation.role,
          quotaBypassed: actor.isRoot,
        },
        true,
      );
      return membership.id;
    });
    const membership = await this.member(membershipId);
    return this.response(lang, 'workspaces.invitation.accepted', {
      membership,
    });
  }

  async revoke(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    invitationId: string,
  ) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const result = await tx.workspaceInvitation.updateMany({
        where: {
          id: invitationId,
          workspaceId,
          status: WorkspaceInvitationStatus.PENDING,
        },
        data: {
          status: WorkspaceInvitationStatus.REVOKED,
          revokedAt: new Date(),
        },
      });
      if (result.count !== 1) this.invitationMissing(lang);
      await this.auditAndEvent(
        tx,
        actor.id,
        workspaceId,
        'WORKSPACE_INVITATION_REVOKED',
        'workspace.invitation.revoked.v1',
        'WorkspaceInvitation',
        invitationId,
      );
    });
    return this.response(lang, 'workspaces.invitation.revoked', {
      invitationId,
    });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    membershipId: string,
    dto: UpdateWorkspaceMemberDto,
  ) {
    const { effectiveRole } = await this.policy.require(
      lang,
      actor,
      workspaceId,
      [WorkspaceMemberRole.OWNER, WorkspaceMemberRole.ADMIN],
    );
    const membership = await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const current = await this.lockMember(tx, workspaceId, membershipId);
      if (current.role === WorkspaceMemberRole.OWNER)
        throw new ConflictException({
          code: 'WORKSPACE_OWNER_TRANSFER_REQUIRED',
          message: this.message(
            lang,
            'workspaces.error.owner_transfer_required',
          ),
        });
      if (
        effectiveRole === WorkspaceMemberRole.ADMIN &&
        (current.role !== WorkspaceMemberRole.MEMBER ||
          dto.role !== WorkspaceMemberRole.MEMBER)
      )
        this.forbidden(lang);
      const result = await tx.workspaceMembership.updateMany({
        where: {
          id: membershipId,
          workspaceId,
          isActive: true,
          version: dto.version,
        },
        data: { role: dto.role, version: { increment: 1 } },
      });
      if (result.count !== 1) this.versionConflict(lang);
      await this.auditAndEvent(
        tx,
        actor.id,
        workspaceId,
        'WORKSPACE_MEMBER_UPDATED',
        'workspace.membership.updated.v1',
        'WorkspaceMembership',
        membershipId,
        { role: dto.role },
      );
      return tx.workspaceMembership.findUniqueOrThrow({
        where: { id: membershipId },
      });
    });
    return this.response(lang, 'workspaces.member.updated', { membership });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    membershipId: string,
    dto: RemoveWorkspaceMemberDto,
  ) {
    const { effectiveRole } = await this.policy.require(
      lang,
      actor,
      workspaceId,
    );
    await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const current = await this.lockMember(tx, workspaceId, membershipId);
      if (current.role === WorkspaceMemberRole.OWNER)
        throw new ConflictException({
          code: 'WORKSPACE_LAST_OWNER_PROTECTED',
          message: this.message(lang, 'workspaces.error.last_owner'),
        });
      if (
        effectiveRole === WorkspaceMemberRole.MEMBER &&
        current.userId !== actor.id
      )
        this.forbidden(lang);
      if (
        effectiveRole === WorkspaceMemberRole.ADMIN &&
        current.role !== WorkspaceMemberRole.MEMBER
      )
        this.forbidden(lang);
      const result = await tx.workspaceMembership.updateMany({
        where: {
          id: membershipId,
          workspaceId,
          isActive: true,
          version: dto.version,
        },
        data: { isActive: false, version: { increment: 1 } },
      });
      if (result.count !== 1) this.versionConflict(lang);
      const suspendedApplicationMemberships =
        await this.suspendDescendantApplicationMemberships(
          tx,
          actor.id,
          workspaceId,
          current.userId,
        );
      await this.auditAndEvent(
        tx,
        actor.id,
        workspaceId,
        'WORKSPACE_MEMBER_REMOVED',
        'workspace.membership.removed.v1',
        'WorkspaceMembership',
        membershipId,
        {
          userId: current.userId,
          suspendedApplicationMembershipCount:
            suspendedApplicationMemberships.length,
          suspendedApplicationMembershipIds:
            suspendedApplicationMemberships.map(({ id }) => id),
        },
        true,
      );
    });
    return this.response(lang, 'workspaces.member.removed', { membershipId });
  }

  async transfer(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: TransferWorkspaceOwnershipDto,
  ) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
    ]);
    if (Date.now() - actor.authenticatedAt.getTime() > 10 * 60_000)
      throw new ForbiddenException({
        code: 'RECENT_AUTH_REQUIRED',
        message: this.message(lang, 'workspaces.error.recent_auth'),
      });
    const membership = await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspace(tx, workspaceId);
      const workspace = await tx.workspace.findUnique({
        where: { id: workspaceId },
        select: { type: true },
      });
      if (workspace?.type === WorkspaceType.PERSONAL)
        throw new ConflictException({
          code: 'PERSONAL_WORKSPACE_OWNERSHIP_IMMUTABLE',
          message: this.message(
            lang,
            'workspaces.error.personal_owner_immutable',
          ),
        });
      const owner = await tx.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: actor.id } },
      });
      if (!owner?.isActive || owner.role !== WorkspaceMemberRole.OWNER)
        this.forbidden(lang);
      const target = await this.lockMember(
        tx,
        workspaceId,
        dto.targetMembershipId,
      );
      if (target.id === owner.id)
        throw new ConflictException({ code: 'WORKSPACE_OWNER_ALREADY_TARGET' });
      if (target.version !== dto.targetVersion) this.versionConflict(lang);
      await tx.workspaceMembership.update({
        where: { id: owner.id },
        data: { role: WorkspaceMemberRole.ADMIN, version: { increment: 1 } },
      });
      const updated = await tx.workspaceMembership.update({
        where: { id: target.id },
        data: { role: WorkspaceMemberRole.OWNER, version: { increment: 1 } },
      });
      await this.auditAndEvent(
        tx,
        actor.id,
        workspaceId,
        'WORKSPACE_OWNERSHIP_TRANSFERRED',
        'workspace.ownership.transferred.v1',
        'Workspace',
        workspaceId,
        {
          previousOwnerId: actor.id,
          newOwnerId: target.userId,
        },
      );
      return updated;
    });
    return this.response(lang, 'workspaces.ownership.transferred', {
      membership,
    });
  }

  private async lockWorkspace(
    tx: Prisma.TransactionClient,
    workspaceId: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId}::uuid AND "deletedAt" IS NULL FOR UPDATE`,
    );
    if (!rows.length)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND' });
  }

  private async lockInvitationWorkspace(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    lang: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "Workspace"
      WHERE "id" = ${workspaceId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length) this.invitationMissing(lang);
  }

  private async lockInvitation(
    tx: Prisma.TransactionClient,
    invitationId: string,
    lang: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "WorkspaceInvitation"
      WHERE "id" = ${invitationId}::uuid
      FOR UPDATE
    `;
    if (!rows.length) this.invitationMissing(lang);
  }

  private async lockMember(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    membershipId: string,
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "WorkspaceMembership" WHERE "id" = ${membershipId}::uuid FOR UPDATE`,
    );
    const membership = await tx.workspaceMembership.findFirst({
      where: { id: membershipId, workspaceId, isActive: true },
    });
    if (!membership)
      throw new NotFoundException({ code: 'WORKSPACE_MEMBER_NOT_FOUND' });
    return membership;
  }

  private async suspendDescendantApplicationMemberships(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    userId: string,
  ) {
    const memberships = await tx.$queryRaw<
      Array<{
        id: string;
        applicationId: string;
        status: ApplicationMembershipStatus;
      }>
    >(Prisma.sql`
      SELECT
        membership."id",
        membership."applicationId",
        membership."status"
      FROM "ApplicationMembership" membership
      INNER JOIN "Application" application
        ON application."id" = membership."applicationId"
      WHERE application."workspaceId" = ${workspaceId}::uuid
        AND membership."userId" = ${userId}::uuid
        AND membership."deletedAt" IS NULL
        AND membership."status" IN (
          ${ApplicationMembershipStatus.ACTIVE}::"ApplicationMembershipStatus",
          ${ApplicationMembershipStatus.PENDING_VERIFICATION}::"ApplicationMembershipStatus"
        )
      FOR UPDATE OF membership
    `);
    if (!memberships.length) return memberships;

    const membershipIds = memberships.map(({ id }) => id);
    const suspended = await tx.applicationMembership.updateMany({
      where: {
        id: { in: membershipIds },
        userId,
        deletedAt: null,
        status: {
          in: [
            ApplicationMembershipStatus.ACTIVE,
            ApplicationMembershipStatus.PENDING_VERIFICATION,
          ],
        },
      },
      data: {
        status: ApplicationMembershipStatus.SUSPENDED,
        version: { increment: 1 },
      },
    });
    if (suspended.count !== memberships.length)
      throw new ConflictException({
        code: 'APPLICATION_MEMBERSHIP_CASCADE_CONFLICT',
        message: 'Application access changed during workspace member removal.',
      });

    for (const membership of memberships)
      await this.auditAndEvent(
        tx,
        actorId,
        workspaceId,
        'APPLICATION_MEMBERSHIP_SUSPENDED_BY_WORKSPACE',
        'application.membership.suspended_by_workspace.v1',
        'ApplicationMembership',
        membership.id,
        {
          applicationId: membership.applicationId,
          userId,
          previousStatus: membership.status,
          status: ApplicationMembershipStatus.SUSPENDED,
          reason: 'WORKSPACE_MEMBERSHIP_REMOVED',
        },
        true,
      );

    return memberships;
  }

  private member(id: string) {
    return this.prisma.workspaceMembership.findUniqueOrThrow({
      where: { id },
      include: { user: { select: { id: true, username: true, email: true } } },
    });
  }

  private auditAndEvent(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    action: string,
    eventType: string,
    resource: string,
    resourceId: string,
    payload: Prisma.InputJsonObject = {},
    includePayloadInAudit = false,
  ) {
    return Promise.all([
      tx.auditLog.create({
        data: {
          userId: actorId,
          workspaceId,
          action,
          resource,
          resourceId,
          newValue:
            includePayloadInAudit && Object.keys(payload).length
              ? payload
              : undefined,
          ipAddress: this.context.get()?.ip,
          status: 'SUCCESS',
        },
      }),
      tx.outboxEvent.create({
        data: {
          eventType,
          aggregateType: resource,
          aggregateId: resourceId,
          payload: { workspaceId, actorId, ...payload },
        },
      }),
    ]);
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private workspaceInvitationUrl(token: string) {
    const frontendUrl = this.config.getOrThrow<string>('APP_FRONTEND_URL');
    const invitationUrl = new URL('/auth/workspace-invitation', frontendUrl);
    invitationUrl.searchParams.set('token', token);
    return invitationUrl.toString();
  }

  private invitationMissing(lang: string): never {
    throw new NotFoundException({
      code: 'WORKSPACE_INVITATION_NOT_FOUND',
      message: this.message(lang, 'workspaces.error.invitation_not_found'),
    });
  }

  private versionConflict(lang: string): never {
    throw new ConflictException({
      code: 'WORKSPACE_MEMBERSHIP_VERSION_CONFLICT',
      message: this.message(lang, 'workspaces.error.member_version'),
    });
  }

  private forbidden(lang: string): never {
    throw new ForbiddenException({
      code: 'WORKSPACE_ROLE_HIERARCHY_VIOLATION',
      message: this.message(lang, 'workspaces.error.role_hierarchy'),
    });
  }

  private message(lang: string, key: TranslationKey) {
    return translateMessage(key, resolveLanguage(lang));
  }

  private response(
    lang: string,
    messageKey: TranslationKey,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
    });
  }
}
