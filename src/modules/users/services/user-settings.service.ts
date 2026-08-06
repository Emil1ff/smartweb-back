import { Injectable, NotFoundException } from '@nestjs/common';
import type { UserProfile } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { UpdateNotificationPreferencesDto } from '@/modules/users/dto/update-notification-preferences.dto';
import { UpdateProfileDto } from '@/modules/users/dto/update-profile.dto';
import { UpdateSettingsDto } from '@/modules/users/dto/update-settings.dto';

@Injectable()
export class UserSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
  ) {}

  async profile(lang: string, actor: AuthenticatedUser) {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: actor.id },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.profile.retrieved',
      data: { profile: this.profileView(profile) },
    });
  }

  async updateProfile(
    lang: string,
    actor: AuthenticatedUser,
    dto: UpdateProfileDto,
  ) {
    const data = {
      ...dto,
      birthDate: dto.birthDate ? new Date(dto.birthDate) : undefined,
    };
    const profile = await this.prisma.$transaction(async (tx) => {
      const result = await tx.userProfile.upsert({
        where: { userId: actor.id },
        create: { userId: actor.id, ...data },
        update: data,
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'USER_PROFILE_UPDATED',
          resource: 'User',
          resourceId: actor.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      return result;
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.profile.updated',
      data: { profile: this.profileView(profile) },
    });
  }

  async settings(lang: string, actor: AuthenticatedUser) {
    const settings = await this.prisma.userSetting.findUnique({
      where: { userId: actor.id },
      include: { language: true },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.settings.retrieved',
      data: { settings },
    });
  }

  async updateSettings(
    lang: string,
    actor: AuthenticatedUser,
    dto: UpdateSettingsDto,
  ) {
    const languageRecord = dto.language
      ? await this.prisma.language.findUnique({ where: { code: dto.language } })
      : null;
    if (dto.language && !languageRecord)
      throw new NotFoundException({
        code: 'LANGUAGE_NOT_FOUND',
        message: 'Language was not found.',
      });
    const data = {
      theme: dto.theme,
      timezone: dto.timezone,
      dateFormat: dto.dateFormat,
      timeFormat: dto.timeFormat,
      currency: dto.currency,
      ...(languageRecord ? { languageId: languageRecord.id } : {}),
    };
    const settings = await this.prisma.$transaction(async (tx) => {
      const result = await tx.userSetting.upsert({
        where: { userId: actor.id },
        create: { userId: actor.id, ...data },
        update: data,
        include: { language: true },
      });
      if (languageRecord)
        await tx.user.update({
          where: { id: actor.id },
          data: { defaultLanguageId: languageRecord.id },
        });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'USER_SETTINGS_UPDATED',
          resource: 'User',
          resourceId: actor.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      return result;
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.settings.updated',
      data: { settings },
    });
  }

  async preferences(lang: string, actor: AuthenticatedUser) {
    const preferences = await this.prisma.notificationPreference.findUnique({
      where: { userId: actor.id },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.preferences.retrieved',
      data: { preferences },
    });
  }

  async updatePreferences(
    lang: string,
    actor: AuthenticatedUser,
    dto: UpdateNotificationPreferencesDto,
  ) {
    const preferences = await this.prisma.$transaction(async (tx) => {
      const result = await tx.notificationPreference.upsert({
        where: { userId: actor.id },
        create: { userId: actor.id, ...dto },
        update: dto,
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'USER_NOTIFICATION_PREFERENCES_UPDATED',
          resource: 'User',
          resourceId: actor.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      return result;
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.preferences.updated',
      data: { preferences },
    });
  }

  private profileView(profile: UserProfile | null) {
    if (!profile) return null;
    const { avatarStorageKey, ...view } = profile;
    void avatarStorageKey;
    return view;
  }
}
