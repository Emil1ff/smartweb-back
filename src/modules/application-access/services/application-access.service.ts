import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationInvitationStatus,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplicationUrlService } from '@/modules/applications/services/application-url.service';
import {
  AcceptApplicationInvitationDto,
  CreateApplicationInvitationDto,
  UpdateApplicationMemberDto,
} from '@/modules/application-access/dto/application-access.dto';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import type { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';

@Injectable()
export class ApplicationAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationAccessPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly applicationUrls: ApplicationUrlService,
    private readonly mailProducer: AuthMailProducer,
  ) {}

  myAccess(
    lang: string,
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
  ) {
    return this.response(lang, 'applicationAccess.myAccess.retrieved', {
      application: scope.application,
      membership: scope.membership,
      roles: scope.roles,
      permissionCodes: scope.permissionCodes,
      recordScopes: scope.recordScopes,
      isOwner: scope.isOwner,
    });
  }

  async members(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.requireOwner(actor, applicationId);
    const memberships = await this.prisma.applicationMembership.findMany({
      where: { applicationId, deletedAt: null },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }, { id: 'asc' }],
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            emailVerified: true,
            isActive: true,
            profile: {
              select: { firstName: true, lastName: true, avatar: true },
            },
          },
        },
        roles: {
          include: {
            role: {
              select: {
                id: true,
                name: true,
                priority: true,
                isSystem: true,
                isOwner: true,
                isDefault: true,
              },
            },
          },
        },
      },
    });
    return this.response(lang, 'applicationAccess.members.retrieved', {
      memberships: memberships.map((membership) => ({
        ...membership,
        roles: membership.roles.map(({ role }) => role),
      })),
    });
  }

  async invitations(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.requireOwner(actor, applicationId);
    const now = new Date();
    const invitations = await this.prisma.applicationInvitation.findMany({
      where: { applicationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        email: true,
        status: true,
        invitedBy: true,
        expiresAt: true,
        acceptedAt: true,
        acceptedBy: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    return this.response(lang, 'applicationAccess.invitations.retrieved', {
      invitations: invitations.map((invitation) => ({
        ...invitation,
        effectiveStatus:
          invitation.status === ApplicationInvitationStatus.PENDING &&
          invitation.expiresAt <= now
            ? 'EXPIRED'
            : invitation.status,
      })),
    });
  }

  async invite(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateApplicationInvitationDto,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const email = dto.email.trim().toLocaleLowerCase('en-US');
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hash(rawToken);
    const expiresAt = new Date(
      Date.now() + dto.expiresInHours * 60 * 60 * 1000,
    );
    const invitation = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      const existingMembership = await tx.applicationMembership.findFirst({
        where: {
          applicationId,
          deletedAt: null,
          user: { email },
        },
      });
      if (existingMembership)
        throw new ConflictException({
          code: 'APPLICATION_MEMBER_EXISTS',
          message: 'This user is already an application member.',
        });
      await tx.applicationInvitation.updateMany({
        where: {
          applicationId,
          email,
          status: ApplicationInvitationStatus.PENDING,
        },
        data: {
          status: ApplicationInvitationStatus.REVOKED,
          revokedAt: new Date(),
        },
      });
      const created = await tx.applicationInvitation.create({
        data: {
          applicationId,
          email,
          tokenHash,
          invitedBy: actor.id,
          expiresAt,
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_INVITATION_CREATED',
        resource: 'ApplicationInvitation',
        resourceId: created.id,
        newValue: { applicationId, email, expiresAt: expiresAt.toISOString() },
      });
      await this.mutation.event(
        tx,
        'application.invitation.created.v1',
        'ApplicationInvitation',
        created.id,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          email,
          expiresAt: expiresAt.toISOString(),
        },
      );
      return created;
    });
    const language = resolveLanguage(lang);
    const invitationUrl = await this.applicationUrls.path(
      applicationId,
      `/auth/application-invitation?token=${encodeURIComponent(rawToken)}`,
    );
    await this.mailProducer.enqueue('application-invitation', {
      type: 'APPLICATION_INVITATION',
      to: invitation.email,
      language,
      applicationName: application.name,
      invitationUrl,
      expiresAt: invitation.expiresAt.toISOString(),
    });
    return this.response(lang, 'applicationAccess.invitation.created', {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        token: rawToken,
        expiresAt: invitation.expiresAt,
        status: invitation.status,
      },
    });
  }

  async accept(
    lang: string,
    actor: AuthenticatedUser,
    dto: AcceptApplicationInvitationDto,
  ) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(dto.token)) this.invitationMissing();
    const tokenHash = this.hash(dto.token);
    const candidate = await this.prisma.applicationInvitation.findFirst({
      where: {
        tokenHash,
        application: {
          deletedAt: null,
          workspace: { deletedAt: null },
        },
      },
      select: { id: true },
    });
    if (!candidate) this.invitationMissing();
    const membershipId = await this.prisma.$transaction(async (tx) => {
      await this.lockInvitation(tx, candidate.id);
      const invitation = await tx.applicationInvitation.findUnique({
        where: { id: candidate.id },
        include: { application: true, roles: true },
      });
      if (
        !invitation ||
        invitation.status !== ApplicationInvitationStatus.PENDING
      )
        throw new ConflictException({
          code: 'APPLICATION_INVITATION_ALREADY_USED',
          message: 'Application invitation is no longer active.',
        });
      if (invitation.expiresAt <= new Date())
        throw new GoneException({
          code: 'APPLICATION_INVITATION_EXPIRED',
          message: 'Application invitation has expired.',
        });
      if (invitation.email !== actor.email.trim().toLocaleLowerCase('en-US'))
        throw new ForbiddenException({
          code: 'APPLICATION_INVITATION_EMAIL_MISMATCH',
          message: 'Invitation belongs to a different account.',
        });
      const existing = await tx.applicationMembership.findUnique({
        where: {
          applicationId_userId: {
            applicationId: invitation.applicationId,
            userId: actor.id,
          },
        },
      });
      if (existing && !existing.deletedAt)
        throw new ConflictException({
          code: 'APPLICATION_MEMBER_EXISTS',
          message: 'This user is already an application member.',
        });
      const membership = existing
        ? await tx.applicationMembership.update({
            where: { id: existing.id },
            data: {
              role: ApplicationMemberRole.USER,
              status: ApplicationMembershipStatus.ACTIVE,
              invitedBy: invitation.invitedBy,
              joinedAt: new Date(),
              deletedAt: null,
              version: { increment: 1 },
            },
          })
        : await tx.applicationMembership.create({
            data: {
              applicationId: invitation.applicationId,
              userId: actor.id,
              role: ApplicationMemberRole.USER,
              invitedBy: invitation.invitedBy,
            },
          });
      if (existing)
        await tx.applicationRoleAssignment.deleteMany({
          where: { membershipId: membership.id },
        });
      const roleIds = new Set(invitation.roles.map(({ roleId }) => roleId));
      if (invitation.application.accessMode === ApplicationAccessMode.RBAC) {
        const defaultRole = await tx.applicationRole.findFirst({
          where: {
            applicationId: invitation.applicationId,
            isDefault: true,
            isActive: true,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (defaultRole) roleIds.add(defaultRole.id);
      }
      if (roleIds.size)
        await tx.applicationRoleAssignment.createMany({
          data: [...roleIds].map((roleId) => ({
            membershipId: membership.id,
            roleId,
            assignedBy: invitation.invitedBy,
          })),
          skipDuplicates: true,
        });
      await tx.applicationInvitation.update({
        where: { id: invitation.id },
        data: {
          status: ApplicationInvitationStatus.ACCEPTED,
          acceptedAt: new Date(),
          acceptedBy: actor.id,
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: invitation.application.workspaceId,
        action: 'APPLICATION_INVITATION_ACCEPTED',
        resource: 'ApplicationMembership',
        resourceId: membership.id,
        newValue: {
          applicationId: invitation.applicationId,
          invitationId: invitation.id,
          role: ApplicationMemberRole.USER,
        },
      });
      await this.mutation.event(
        tx,
        'application.membership.created.v1',
        'ApplicationMembership',
        membership.id,
        {
          applicationId: invitation.applicationId,
          workspaceId: invitation.application.workspaceId,
          userId: actor.id,
          invitationId: invitation.id,
        },
      );
      return membership.id;
    });
    const membership = await this.member(membershipId);
    return this.response(lang, 'applicationAccess.invitation.accepted', {
      membership,
    });
  }

  async updateMember(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    membershipId: string,
    dto: UpdateApplicationMemberDto,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const current = await this.membership(applicationId, membershipId);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      if (
        current.role === ApplicationMemberRole.OWNER &&
        dto.status === ApplicationMembershipStatus.SUSPENDED
      )
        await this.assertAnotherOwner(tx, applicationId, membershipId);
      const result = await tx.applicationMembership.updateMany({
        where: {
          id: membershipId,
          applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: { status: dto.status, version: { increment: 1 } },
      });
      if (!result.count)
        throw new ConflictException({
          code: 'APPLICATION_MEMBERSHIP_VERSION_CONFLICT',
          message: 'Application membership changed before this request.',
        });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_MEMBERSHIP_UPDATED',
        resource: 'ApplicationMembership',
        resourceId: membershipId,
        oldValue: { status: current.status },
        newValue: { status: dto.status },
      });
      await this.mutation.event(
        tx,
        'application.membership.updated.v1',
        'ApplicationMembership',
        membershipId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          userId: current.userId,
          status: dto.status,
        },
      );
      return tx.applicationMembership.findUniqueOrThrow({
        where: { id: membershipId },
      });
    });
    return this.response(lang, 'applicationAccess.member.updated', {
      membership: updated,
    });
  }

  async removeMember(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    membershipId: string,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const current = await this.membership(applicationId, membershipId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      if (current.role === ApplicationMemberRole.OWNER)
        await this.assertAnotherOwner(tx, applicationId, membershipId);
      await tx.applicationMembership.update({
        where: { id: membershipId },
        data: {
          status: ApplicationMembershipStatus.SUSPENDED,
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_MEMBERSHIP_REMOVED',
        resource: 'ApplicationMembership',
        resourceId: membershipId,
        oldValue: {
          applicationId,
          userId: current.userId,
          role: current.role,
          status: current.status,
        },
      });
      await this.mutation.event(
        tx,
        'application.membership.removed.v1',
        'ApplicationMembership',
        membershipId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          userId: current.userId,
        },
      );
    });
    return this.response(lang, 'applicationAccess.member.removed', {
      id: membershipId,
    });
  }

  async revokeInvitation(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    invitationId: string,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.applicationInvitation.updateMany({
        where: {
          id: invitationId,
          applicationId,
          status: ApplicationInvitationStatus.PENDING,
        },
        data: {
          status: ApplicationInvitationStatus.REVOKED,
          revokedAt: new Date(),
        },
      });
      if (!result.count)
        throw new NotFoundException({
          code: 'APPLICATION_INVITATION_NOT_FOUND',
          message: 'Active application invitation was not found.',
        });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_INVITATION_REVOKED',
        resource: 'ApplicationInvitation',
        resourceId: invitationId,
        newValue: { applicationId },
      });
      await this.mutation.event(
        tx,
        'application.invitation.revoked.v1',
        'ApplicationInvitation',
        invitationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.response(lang, 'applicationAccess.invitation.revoked', {
      id: invitationId,
    });
  }

  private async membership(applicationId: string, membershipId: string) {
    const membership = await this.prisma.applicationMembership.findFirst({
      where: { id: membershipId, applicationId, deletedAt: null },
    });
    if (!membership)
      throw new NotFoundException({
        code: 'APPLICATION_MEMBERSHIP_NOT_FOUND',
        message: 'Application membership was not found.',
      });
    return membership;
  }

  private async member(id: string) {
    const membership =
      await this.prisma.applicationMembership.findUniqueOrThrow({
        where: { id },
        include: {
          user: {
            select: { id: true, username: true, email: true },
          },
          roles: {
            include: {
              role: { select: { id: true, name: true, isDefault: true } },
            },
          },
        },
      });
    return {
      ...membership,
      roles: membership.roles.map(({ role }) => role),
    };
  }

  private async assertAnotherOwner(
    tx: Prisma.TransactionClient,
    applicationId: string,
    excludedMembershipId: string,
  ) {
    const count = await tx.applicationMembership.count({
      where: {
        applicationId,
        id: { not: excludedMembershipId },
        role: ApplicationMemberRole.OWNER,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
      },
    });
    if (!count)
      throw new ConflictException({
        code: 'APPLICATION_LAST_OWNER_REQUIRED',
        message: 'The last active application owner cannot be removed.',
      });
  }

  private async lockApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT application."id" FROM "Application" application
      INNER JOIN "Workspace" workspace
        ON workspace."id" = application."workspaceId"
      WHERE application."id" = ${applicationId}::uuid
        AND application."deletedAt" IS NULL
        AND workspace."deletedAt" IS NULL
      FOR UPDATE OF application
      FOR SHARE OF workspace
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
  }

  private async lockInvitation(
    tx: Prisma.TransactionClient,
    invitationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT invitation."id" FROM "ApplicationInvitation" invitation
      INNER JOIN "Application" application
        ON application."id" = invitation."applicationId"
      INNER JOIN "Workspace" workspace
        ON workspace."id" = application."workspaceId"
      WHERE invitation."id" = ${invitationId}::uuid
        AND application."deletedAt" IS NULL
        AND workspace."deletedAt" IS NULL
      FOR UPDATE OF invitation
      FOR SHARE OF application, workspace
    `;
    if (!rows.length) this.invitationMissing();
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private invitationMissing(): never {
    throw new NotFoundException({
      code: 'APPLICATION_INVITATION_NOT_FOUND',
      message: 'Application invitation was not found.',
    });
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'application-access',
    });
  }
}
