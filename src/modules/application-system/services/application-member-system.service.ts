import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  UpdateApplicationPreferencesDto,
  UpdateApplicationProfileDto,
} from '@/modules/application-system/dto/application-system.dto';

@Injectable()
export class ApplicationMemberSystemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async profile(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const profile = scope.membership
      ? await this.prisma.applicationMemberProfile.findUnique({
          where: { membershipId: scope.membership.id },
        })
      : null;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: {
        id: true,
        username: true,
        email: true,
        emailVerified: true,
        profile: { select: { firstName: true, lastName: true, avatar: true } },
      },
    });
    return this.response(lang, 'applicationSystem.profile.retrieved', {
      user,
      applicationProfile: profile,
      membership: scope.membership,
    });
  }

  async updateProfile(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateApplicationProfileDto,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    if (!scope.membership)
      throw new ForbiddenException({
        code: 'APPLICATION_PROFILE_MEMBERSHIP_REQUIRED',
        message: 'Application membership is required to edit a profile.',
      });
    const settings = await this.prisma.applicationSystemSetting.findUnique({
      where: { applicationId },
      select: { allowMemberProfileEditing: true },
    });
    if (!scope.isOwner && settings?.allowMemberProfileEditing === false)
      throw new ForbiddenException({
        code: 'APPLICATION_PROFILE_EDITING_DISABLED',
        message: 'Application member profile editing is disabled.',
      });
    const { version, metadata, ...fields } = dto;
    const data = {
      ...fields,
      ...(metadata !== undefined
        ? { metadata: metadata as Prisma.InputJsonValue }
        : {}),
    };
    const profile = await this.prisma.$transaction(async (tx) => {
      let id: string;
      if (version === 0) {
        try {
          const created = await tx.applicationMemberProfile.create({
            data: { membershipId: scope.membership!.id, ...data },
          });
          id = created.id;
        } catch (error) {
          this.mapConflict(error, 'APPLICATION_PROFILE_VERSION_CONFLICT');
          throw error;
        }
      } else {
        const updated = await tx.applicationMemberProfile.updateMany({
          where: { membershipId: scope.membership!.id, version },
          data: { ...data, version: { increment: 1 } },
        });
        if (!updated.count)
          this.versionConflict('APPLICATION_PROFILE_VERSION_CONFLICT');
        const current = await tx.applicationMemberProfile.findUniqueOrThrow({
          where: { membershipId: scope.membership!.id },
          select: { id: true },
        });
        id = current.id;
      }
      await this.changed(
        tx,
        scope.application.workspaceId,
        applicationId,
        actor.id,
        'APPLICATION_MEMBER_PROFILE_UPDATED',
        id,
      );
      return tx.applicationMemberProfile.findUniqueOrThrow({ where: { id } });
    });
    return this.response(lang, 'applicationSystem.profile.updated', {
      applicationProfile: profile,
    });
  }

  async preferences(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const preferences = scope.membership
      ? await this.prisma.applicationMemberPreference.findUnique({
          where: { membershipId: scope.membership.id },
        })
      : null;
    return this.response(lang, 'applicationSystem.preferences.retrieved', {
      preferences,
    });
  }

  async updatePreferences(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateApplicationPreferencesDto,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    if (!scope.membership)
      throw new ForbiddenException({
        code: 'APPLICATION_PREFERENCES_MEMBERSHIP_REQUIRED',
        message: 'Application membership is required to edit preferences.',
      });
    const { version, ...data } = dto;
    const preferences = await this.prisma.$transaction(async (tx) => {
      let id: string;
      if (version === 0) {
        try {
          const created = await tx.applicationMemberPreference.create({
            data: { membershipId: scope.membership!.id, ...data },
          });
          id = created.id;
        } catch (error) {
          this.mapConflict(error, 'APPLICATION_PREFERENCES_VERSION_CONFLICT');
          throw error;
        }
      } else {
        const updated = await tx.applicationMemberPreference.updateMany({
          where: { membershipId: scope.membership!.id, version },
          data: { ...data, version: { increment: 1 } },
        });
        if (!updated.count)
          this.versionConflict('APPLICATION_PREFERENCES_VERSION_CONFLICT');
        const current = await tx.applicationMemberPreference.findUniqueOrThrow({
          where: { membershipId: scope.membership!.id },
          select: { id: true },
        });
        id = current.id;
      }
      await this.changed(
        tx,
        scope.application.workspaceId,
        applicationId,
        actor.id,
        'APPLICATION_MEMBER_PREFERENCES_UPDATED',
        id,
      );
      return tx.applicationMemberPreference.findUniqueOrThrow({
        where: { id },
      });
    });
    return this.response(lang, 'applicationSystem.preferences.updated', {
      preferences,
    });
  }

  private async changed(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    applicationId: string,
    actorId: string,
    action: string,
    resourceId: string,
  ) {
    await this.mutation.audit(tx, {
      actorId,
      workspaceId,
      applicationId,
      action,
      resource: action.includes('PROFILE')
        ? 'ApplicationMemberProfile'
        : 'ApplicationMemberPreference',
      resourceId,
    });
    await this.mutation.event(
      tx,
      action.includes('PROFILE')
        ? 'application.member.profile.updated.v1'
        : 'application.member.preferences.updated.v1',
      action.includes('PROFILE')
        ? 'ApplicationMemberProfile'
        : 'ApplicationMemberPreference',
      resourceId,
      { eventVersion: 1, applicationId, workspaceId, actorId },
    );
  }

  private mapConflict(error: unknown, code: string): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      this.versionConflict(code);
  }

  private versionConflict(code: string): never {
    throw new ConflictException({
      code,
      message: 'Application member resource changed before this request.',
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
      domain: 'application-system',
    });
  }
}
