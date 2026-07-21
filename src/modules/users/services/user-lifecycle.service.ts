import { ConflictException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { LockUserDto } from '@/modules/users/dto/lock-user.dto';
import { UserPolicyService } from '@/modules/users/services/user-policy.service';
import { UserSessionInvalidationService } from '@/modules/users/services/user-session-invalidation.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';

@Injectable()
export class UserLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: UserPolicyService,
    private readonly invalidation: UserSessionInvalidationService,
    private readonly requestContext: RequestContextService,
    private readonly support: PermissionCatalogSupportService,
  ) {}

  async activate(lang: string, actor: AuthenticatedUser, userId: string) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    await this.mutate(
      actor,
      userId,
      'USER_ACTIVATED',
      { isActive: true },
      false,
    );
    return this.response(lang, 'users.activated', userId);
  }

  async deactivate(lang: string, actor: AuthenticatedUser, userId: string) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    await this.mutate(
      actor,
      userId,
      'USER_DEACTIVATED',
      { isActive: false },
      true,
      undefined,
      true,
    );
    return this.response(lang, 'users.deactivated', userId);
  }

  async lock(
    lang: string,
    actor: AuthenticatedUser,
    userId: string,
    dto: LockUserDto,
  ) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    const lockoutEnd = dto.durationMinutes
      ? new Date(Date.now() + dto.durationMinutes * 60_000)
      : null;
    await this.mutate(
      actor,
      userId,
      'USER_LOCKED',
      { isLocked: true, lockoutEnd },
      true,
      dto.reason,
      true,
    );
    return this.response(lang, 'users.locked', userId);
  }

  async unlock(lang: string, actor: AuthenticatedUser, userId: string) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    await this.mutate(
      actor,
      userId,
      'USER_UNLOCKED',
      { isLocked: false, lockoutEnd: null, failedLoginCount: 0 },
      false,
    );
    return this.response(lang, 'users.unlocked', userId);
  }

  async remove(lang: string, actor: AuthenticatedUser, userId: string) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    const now = new Date();
    await this.prisma.$transaction(
      async (tx) => {
        await this.policy.assertNotLastRootLocked(tx, userId);
        await tx.user.update({
          where: { id: userId },
          data: { deletedAt: now, deletedBy: actor.id, isActive: false },
        });
        await this.invalidation.revoke(tx, userId, 'USER_DELETED', now);
        await this.audit(tx, actor.id, userId, 'USER_DELETED');
        await this.event(tx, 'deleted', actor.id, userId);
      },
      { isolationLevel: 'Serializable' },
    );
    return this.response(lang, 'users.deleted', userId);
  }

  async restore(lang: string, actor: AuthenticatedUser, userId: string) {
    const target = await this.policy.getTarget(userId, true);
    await this.policy.assertCanManage(actor, target);
    if (!target.deletedAt)
      throw new ConflictException({
        code: 'USER_NOT_DELETED',
        message: 'User is not deleted.',
      });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: null,
          deletedBy: null,
          isActive: false,
          updatedBy: actor.id,
        },
      });
      await this.audit(tx, actor.id, userId, 'USER_RESTORED');
      await this.event(tx, 'restored', actor.id, userId);
    });
    return this.response(lang, 'users.restored', userId);
  }

  private async mutate(
    actor: AuthenticatedUser,
    userId: string,
    action: string,
    data: Record<string, unknown>,
    revoke: boolean,
    description?: string,
    protectLastRoot = false,
  ) {
    await this.prisma.$transaction(
      async (tx) => {
        if (protectLastRoot)
          await this.policy.assertNotLastRootLocked(tx, userId);
        await tx.user.update({
          where: { id: userId },
          data: { ...data, updatedBy: actor.id },
        });
        if (revoke) await this.invalidation.revoke(tx, userId, action);
        await this.audit(tx, actor.id, userId, action, description);
        await this.event(
          tx,
          action.replace('USER_', '').toLowerCase(),
          actor.id,
          userId,
          description,
        );
      },
      { isolationLevel: 'Serializable' },
    );
  }

  private audit(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    actorId: string,
    userId: string,
    action: string,
    description?: string,
  ) {
    return tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        resource: 'User',
        resourceId: userId,
        description,
        ipAddress: this.requestContext.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }

  private event(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    action: string,
    actorId: string,
    userId: string,
    reason?: string,
  ) {
    return this.support.outbox(tx, `iam.user.${action}.v1`, 'User', userId, {
      userId,
      actorId,
      reason: reason ?? null,
    });
  }

  private response(lang: string, messageKey: TranslationKey, userId: string) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data: { userId },
    });
  }
}
