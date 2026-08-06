import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UserProfile } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { FileSecurityService } from '@/modules/files/services/file-security.service';
import { LocalObjectStorageService } from '@/modules/files/services/local-object-storage.service';

const IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

@Injectable()
export class UserAvatarService {
  private readonly maxSize: number;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly storage: LocalObjectStorageService,
    private readonly security: FileSecurityService,
    private readonly context: RequestContextService,
  ) {
    this.maxSize = Math.min(
      config.get<number>('storage.maxSizeBytes', 10 * 1024 * 1024),
      5 * 1024 * 1024,
    );
  }

  async upload(
    lang: string,
    actor: AuthenticatedUser,
    file?: Express.Multer.File,
  ) {
    if (!file)
      throw new BadRequestException({
        code: 'PROFILE_AVATAR_REQUIRED',
        message: 'An avatar image is required.',
      });
    if (!IMAGE_MIME_TYPES.has(file.mimetype))
      throw new BadRequestException({
        code: 'PROFILE_AVATAR_IMAGE_REQUIRED',
        message: 'Avatar must be a JPEG, PNG, GIF, or WebP image.',
      });
    this.security.inspect(file, this.maxSize);
    const storageKey = `profiles/${actor.id}/${randomUUID()}`;
    await this.storage.put(storageKey, file.buffer);
    let previousStorageKey: string | null = null;
    try {
      const profile = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id}::uuid FOR UPDATE`;
        previousStorageKey =
          (
            await tx.userProfile.findUnique({
              where: { userId: actor.id },
              select: { avatarStorageKey: true },
            })
          )?.avatarStorageKey ?? null;
        const avatar = `/${resolveLanguage(lang)}/users/${actor.id}/avatar?v=${Date.now()}`;
        const result = await tx.userProfile.upsert({
          where: { userId: actor.id },
          create: {
            userId: actor.id,
            avatar,
            avatarStorageKey: storageKey,
            avatarMimeType: file.mimetype,
            avatarOriginalName: this.safeName(file.originalname),
          },
          update: {
            avatar,
            avatarStorageKey: storageKey,
            avatarMimeType: file.mimetype,
            avatarOriginalName: this.safeName(file.originalname),
          },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'USER_PROFILE_AVATAR_UPDATED',
            resource: 'User',
            resourceId: actor.id,
            ipAddress: this.context.get()?.ip,
            status: 'SUCCESS',
          },
        });
        return result;
      });
      if (previousStorageKey && previousStorageKey !== storageKey)
        await this.storage.delete(previousStorageKey);
      return buildLocalizedResponse(resolveLanguage(lang), {
        success: true,
        messageKey: 'users.profile.updated',
        data: { profile: this.profileView(profile) },
      });
    } catch (error) {
      await this.storage.delete(storageKey);
      throw error;
    }
  }

  async remove(lang: string, actor: AuthenticatedUser) {
    let previousStorageKey: string | null = null;
    const profile = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id}::uuid FOR UPDATE`;
      const existing = await tx.userProfile.findUnique({
        where: { userId: actor.id },
        select: { avatarStorageKey: true },
      });
      previousStorageKey = existing?.avatarStorageKey ?? null;
      const result = await tx.userProfile.upsert({
        where: { userId: actor.id },
        create: { userId: actor.id },
        update: {
          avatar: null,
          avatarStorageKey: null,
          avatarMimeType: null,
          avatarOriginalName: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'USER_PROFILE_AVATAR_REMOVED',
          resource: 'User',
          resourceId: actor.id,
          ipAddress: this.context.get()?.ip,
          status: 'SUCCESS',
        },
      });
      return result;
    });
    if (previousStorageKey) await this.storage.delete(previousStorageKey);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.profile.updated',
      data: { profile: this.profileView(profile) },
    });
  }

  async content(userId: string) {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { avatarStorageKey: true, avatarMimeType: true },
    });
    if (!profile?.avatarStorageKey || !profile.avatarMimeType)
      throw new NotFoundException({
        code: 'PROFILE_AVATAR_NOT_FOUND',
        message: 'Profile avatar was not found.',
      });
    return {
      mimeType: profile.avatarMimeType,
      content: await this.storage.read(profile.avatarStorageKey),
    };
  }

  private safeName(value: string) {
    return (
      value
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}._-]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 180) || 'avatar'
    );
  }

  private profileView(profile: UserProfile) {
    const { avatarStorageKey, ...view } = profile;
    void avatarStorageKey;
    return view;
  }
}
