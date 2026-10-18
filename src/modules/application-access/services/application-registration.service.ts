import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import type { RegisterDto } from '@/modules/auth/dto/credentials/register.dto';
import { AUTH_EVENTS } from '@/modules/auth/constants/auth-events.constants';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import { TokenService } from '@/modules/auth/services/tokens/token.service';
import { UserRegistrationService } from '@/modules/auth/services/user-registration.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import type { UpdateApplicationRegistrationDto } from '@/modules/application-access/dto/application-access.dto';
import { ApplicationRegistrationRoleService } from '@/modules/application-access/services/application-registration-role.service';
import { publishedApplicationUiSnapshot } from '@/modules/publishing/services/published-release';

@Injectable()
export class ApplicationRegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly authOutbox: AuthOutboxService,
    private readonly tokens: TokenService,
    private readonly users: UserRegistrationService,
    private readonly mutation: ApplicationMutationService,
    private readonly policy: ApplicationAccessPolicyService,
    private readonly registrationRoles: ApplicationRegistrationRoleService,
  ) {}

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateApplicationRegistrationDto,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const changed = await this.prisma.$transaction(async (tx) => {
      const registrationRoleId =
        await this.registrationRoles.resolveConfiguration(
          tx,
          application,
          dto.registrationMode,
          dto.audienceRoleId,
        );
      const updated = await tx.application.updateMany({
        where: {
          id: applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: {
          registrationMode: dto.registrationMode,
          registrationRoleId,
          version: { increment: 1 },
        },
      });
      if (!updated.count) return null;
      await tx.applicationDraft.update({
        where: { applicationId },
        data: {
          revision: { increment: 1 },
          updatedBy: actor.id,
          lastValidation: Prisma.JsonNull,
          lastValidatedAt: null,
          lastValidationValid: null,
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_REGISTRATION_MODE_CHANGED',
        resource: 'Application',
        resourceId: applicationId,
        oldValue: {
          registrationMode: application.registrationMode,
          audienceRoleId: application.registrationRoleId,
        },
        newValue: {
          registrationMode: dto.registrationMode,
          audienceRoleId: registrationRoleId,
        },
      });
      await this.mutation.event(
        tx,
        'application.registration-mode.changed.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          previousMode: application.registrationMode,
          registrationMode: dto.registrationMode,
          previousAudienceRoleId: application.registrationRoleId,
          audienceRoleId: registrationRoleId,
        },
      );
      return { registrationRoleId };
    });
    if (!changed)
      throw new ConflictException({
        code: 'APPLICATION_VERSION_CONFLICT',
        message: 'Application was changed by another request.',
      });
    return this.response(lang, 'applicationAccess.registration.updated', {
      applicationId,
      registrationMode: dto.registrationMode,
      audienceRoleId: changed.registrationRoleId,
      version: dto.version + 1,
    });
  }

  async info(lang: string, applicationId: string) {
    const application = await this.publicApplication(applicationId);
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId: application.id,
          version: application.publishedVersion,
        },
      },
      select: { uiSnapshot: true },
    });
    const snapshot = publishedApplicationUiSnapshot(
      release?.uiSnapshot,
      application.id,
    )?.content;
    if (!snapshot) this.unavailable();
    return this.response(lang, 'applicationAccess.registration.retrieved', {
      application: {
        id: application.id,
        name: snapshot.name,
        slug: snapshot.slug,
        defaultLanguage: snapshot.defaultLanguage,
        registrationMode: application.registrationMode,
        audienceRoleId: application.registrationRoleId,
      },
    });
  }

  async register(lang: string, applicationId: string, dto: RegisterDto) {
    const language = resolveLanguage(lang);
    await this.publicApplication(applicationId);
    const prepared = await this.users.prepare(dto);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const application = await this.lockPublicApplication(tx, applicationId);
        const user = await this.users.create(tx, language, prepared);
        const membership = await tx.applicationMembership.create({
          data: {
            applicationId,
            userId: user.id,
            role: ApplicationMemberRole.USER,
            status: ApplicationMembershipStatus.PENDING_VERIFICATION,
          },
        });
        await this.registrationRoles.assign(
          tx,
          application,
          membership.id,
          user.id,
        );
        const issued = await this.tokens.issue(tx, user, language);
        const context = this.requestContext.get();
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: 'AUTH_REGISTERED',
            resource: 'User',
            resourceId: user.id,
            ipAddress: context?.ip,
            device: context?.userAgent,
            status: 'SUCCESS',
          },
        });
        await this.authOutbox.record(tx, {
          type: AUTH_EVENTS.REGISTERED,
          aggregateType: 'User',
          aggregateId: user.id,
          userId: user.id,
          payload: {
            sessionId: issued.tokens.sessionId,
            applicationId,
          },
        });
        await this.registrationAudit(
          tx,
          application.workspaceId,
          applicationId,
          membership.id,
          user.id,
          ApplicationMembershipStatus.PENDING_VERIFICATION,
        );
        return { user, membership, tokens: issued.tokens };
      });

      return this.response(lang, 'applicationAccess.registration.pending', {
        user: this.mapUser(result.user),
        membership: result.membership,
        tokens: result.tokens,
        verificationRequired: true,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'APPLICATION_REGISTRATION_ACCOUNT_EXISTS',
          message: 'Account already exists. Sign in to join this application.',
        });
      throw error;
    }
  }

  async join(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const membershipId = await this.prisma.$transaction(async (tx) => {
      const application = await this.lockPublicApplication(tx, applicationId);
      const user = await tx.user.findFirst({
        where: { id: actor.id, isActive: true, deletedAt: null },
        select: { id: true, emailVerified: true },
      });
      if (!user)
        throw new NotFoundException({
          code: 'AUTH_USER_NOT_FOUND',
          message: 'User was not found.',
        });
      if (!user.emailVerified)
        throw new ForbiddenException({
          code: 'APPLICATION_EMAIL_VERIFICATION_REQUIRED',
          message: 'Verify your email before joining this application.',
        });

      const existing = await tx.applicationMembership.findUnique({
        where: { applicationId_userId: { applicationId, userId: actor.id } },
      });
      if (existing) {
        if (
          !existing.deletedAt &&
          existing.status === ApplicationMembershipStatus.ACTIVE
        )
          throw new ConflictException({
            code: 'APPLICATION_MEMBER_EXISTS',
            message: 'This user is already an application member.',
          });
        if (
          !existing.deletedAt &&
          existing.status === ApplicationMembershipStatus.PENDING_VERIFICATION
        ) {
          const activated = await tx.applicationMembership.update({
            where: { id: existing.id },
            data: {
              status: ApplicationMembershipStatus.ACTIVE,
              joinedAt: new Date(),
              version: { increment: 1 },
            },
          });
          await this.registrationRoles.assign(
            tx,
            application,
            activated.id,
            actor.id,
          );
          await this.registrationAudit(
            tx,
            application.workspaceId,
            applicationId,
            activated.id,
            actor.id,
            ApplicationMembershipStatus.ACTIVE,
          );
          return activated.id;
        }
        throw new ConflictException({
          code: 'APPLICATION_MEMBERSHIP_REACTIVATION_REQUIRED',
          message: 'An application owner must reactivate this membership.',
        });
      }

      const membership = await tx.applicationMembership.create({
        data: {
          applicationId,
          userId: actor.id,
          role: ApplicationMemberRole.USER,
          status: ApplicationMembershipStatus.ACTIVE,
        },
      });
      await this.registrationRoles.assign(
        tx,
        application,
        membership.id,
        actor.id,
      );
      await this.registrationAudit(
        tx,
        application.workspaceId,
        applicationId,
        membership.id,
        actor.id,
        ApplicationMembershipStatus.ACTIVE,
      );
      return membership.id;
    });

    const membership = await this.membership(membershipId);
    return this.response(lang, 'applicationAccess.registration.joined', {
      membership,
    });
  }

  private async publicApplication(applicationId: string) {
    const application = await this.prisma.application.findFirst({
      where: {
        id: applicationId,
        status: ApplicationStatus.ACTIVE,
        registrationMode: ApplicationRegistrationMode.PUBLIC,
        publishedVersion: { gt: 0 },
        deletedAt: null,
        workspace: { deletedAt: null },
      },
      select: {
        id: true,
        publishedVersion: true,
        registrationMode: true,
        registrationRoleId: true,
      },
    });
    if (!application) this.unavailable();
    return application;
  }

  private async lockPublicApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        workspaceId: string;
        accessMode: ApplicationAccessMode;
        panelMode: ApplicationPanelMode;
        publishedVersion: number;
        registrationRoleId: string | null;
      }>
    >`
      SELECT application."id", application."workspaceId",
             application."accessMode", application."panelMode",
             application."publishedVersion", application."registrationRoleId"
      FROM "Application" application
      INNER JOIN "Workspace" workspace
        ON workspace."id" = application."workspaceId"
      WHERE application."id" = ${applicationId}::uuid
        AND application."status" = 'ACTIVE'::"ApplicationStatus"
        AND application."registrationMode" = 'PUBLIC'::"ApplicationRegistrationMode"
        AND application."publishedVersion" > 0
        AND application."deletedAt" IS NULL
        AND workspace."deletedAt" IS NULL
      FOR SHARE OF application, workspace
    `;
    if (!rows.length) this.unavailable();
    return rows[0];
  }

  private async registrationAudit(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    applicationId: string,
    membershipId: string,
    userId: string,
    status: ApplicationMembershipStatus,
  ) {
    await this.mutation.audit(tx, {
      actorId: userId,
      workspaceId,
      action:
        status === ApplicationMembershipStatus.ACTIVE
          ? 'APPLICATION_SELF_REGISTRATION_COMPLETED'
          : 'APPLICATION_SELF_REGISTRATION_PENDING',
      resource: 'ApplicationMembership',
      resourceId: membershipId,
      newValue: { applicationId, userId, status },
    });
    await this.mutation.event(
      tx,
      status === ApplicationMembershipStatus.ACTIVE
        ? 'application.self_registration.completed.v1'
        : 'application.self_registration.pending.v1',
      'ApplicationMembership',
      membershipId,
      { applicationId, workspaceId, userId, status },
    );
  }

  private membership(id: string) {
    return this.prisma.applicationMembership.findUniqueOrThrow({
      where: { id },
      include: {
        roles: {
          include: {
            role: { select: { id: true, name: true, isDefault: true } },
          },
        },
      },
    });
  }

  private mapUser(user: {
    id: string;
    username: string;
    email: string;
    emailVerified: boolean;
  }) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      emailVerified: user.emailVerified,
    };
  }

  private unavailable(): never {
    throw new NotFoundException({
      code: 'APPLICATION_PUBLIC_REGISTRATION_UNAVAILABLE',
      message: 'Public registration is not available for this application.',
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
