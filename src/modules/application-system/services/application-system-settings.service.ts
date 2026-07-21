import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import type { UpdateApplicationSystemSettingsDto } from '@/modules/application-system/dto/application-system.dto';

@Injectable()
export class ApplicationSystemSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationAccessPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async get(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const settings = await this.prisma.applicationSystemSetting.findUnique({
      where: { applicationId },
    });
    return this.response(lang, 'applicationSystem.settings.retrieved', {
      application: {
        id: application.id,
        name: application.name,
        slug: application.slug,
        registrationMode: application.registrationMode,
        accessMode: application.accessMode,
      },
      settings,
    });
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateApplicationSystemSettingsDto,
  ) {
    const application = await this.policy.requireOwner(actor, applicationId);
    const { version, supportEmail, ...fields } = dto;
    const settings = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationSystemSetting.updateMany({
        where: { applicationId, version },
        data: {
          ...fields,
          ...(supportEmail !== undefined
            ? { supportEmail: supportEmail.trim().toLowerCase() }
            : {}),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'APPLICATION_SYSTEM_SETTINGS_VERSION_CONFLICT',
          message: 'Application settings changed before this request.',
        });
      const result = await tx.applicationSystemSetting.findUniqueOrThrow({
        where: { applicationId },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'APPLICATION_SYSTEM_SETTINGS_UPDATED',
        resource: 'ApplicationSystemSetting',
        resourceId: result.id,
        newValue: {
          version: result.version,
          changedFields: Object.keys({ ...fields, supportEmail }),
        },
      });
      await this.mutation.event(
        tx,
        'application.system-settings.updated.v1',
        'ApplicationSystemSetting',
        result.id,
        {
          eventVersion: 1,
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          version: result.version,
        } satisfies Prisma.InputJsonObject,
      );
      return result;
    });
    return this.response(lang, 'applicationSystem.settings.updated', {
      settings,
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
