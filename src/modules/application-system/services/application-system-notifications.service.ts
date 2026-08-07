import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  NotificationAudience,
  NotificationType,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  ListApplicationSystemItemsDto,
  SendApplicationNotificationDto,
} from '@/modules/application-system/dto/application-system.dto';

@Injectable()
export class ApplicationSystemNotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly ownerPolicy: ApplicationAccessPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: ListApplicationSystemItemsDto,
  ) {
    await this.runtime.resolve(actor, applicationId);
    const now = new Date();
    const where: Prisma.UserNotificationWhereInput = {
      userId: actor.id,
      ...(query.unreadOnly ? { readAt: null } : {}),
      notification: {
        applicationId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    };
    const [items, unreadCount] = await Promise.all([
      this.prisma.userNotification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit,
        include: { notification: true },
      }),
      this.prisma.userNotification.count({
        where: {
          userId: actor.id,
          readAt: null,
          notification: {
            applicationId,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        },
      }),
    ]);
    return this.response(lang, 'applicationSystem.notifications.retrieved', {
      notifications: items.map(({ notification, ...recipient }) => ({
        ...notification,
        recipientId: recipient.id,
        readAt: recipient.readAt,
        deliveredAt: recipient.deliveredAt,
      })),
      unreadCount,
    });
  }

  async markRead(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    recipientId: string,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const readAt = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.userNotification.updateMany({
        where: {
          id: recipientId,
          userId: actor.id,
          notification: { applicationId },
        },
        data: { readAt },
      });
      if (!updated.count) this.missing();
      await this.mutation.event(
        tx,
        'application.notification.read.v1',
        'UserNotification',
        recipientId,
        {
          applicationId,
          workspaceId: scope.application.workspaceId,
          userId: actor.id,
          actorId: actor.id,
          recipientId,
          readAt: readAt.toISOString(),
        },
      );
      return updated.count;
    });
    return this.response(lang, 'applicationSystem.notification.read', {
      recipientId,
      readAt,
      updated: result,
    });
  }

  async markAllRead(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const readAt = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.userNotification.updateMany({
        where: {
          userId: actor.id,
          readAt: null,
          notification: { applicationId },
        },
        data: { readAt },
      });
      if (updated.count > 0) {
        await this.mutation.event(
          tx,
          'application.notification.read_all.v1',
          'Application',
          applicationId,
          {
            applicationId,
            workspaceId: scope.application.workspaceId,
            userId: actor.id,
            actorId: actor.id,
            updated: updated.count,
            readAt: readAt.toISOString(),
          },
        );
      }
      return updated.count;
    });
    return this.response(lang, 'applicationSystem.notifications.readAll', {
      updated: result,
    });
  }

  async send(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: SendApplicationNotificationDto,
  ) {
    const application = await this.ownerPolicy.requireOwner(
      actor,
      applicationId,
    );
    const requestedIds = [...new Set(dto.membershipIds ?? [])];
    const memberships = await this.prisma.applicationMembership.findMany({
      where: {
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        ...(dto.audience === NotificationAudience.SELECTED
          ? { id: { in: requestedIds } }
          : {}),
        OR: [
          { preferences: { is: null } },
          { preferences: { notificationsEnabled: true } },
        ],
      },
      select: { id: true, userId: true },
    });
    if (
      dto.audience === NotificationAudience.SELECTED &&
      memberships.length !== requestedIds.length
    )
      throw new NotFoundException({
        code: 'APPLICATION_NOTIFICATION_RECIPIENT_NOT_FOUND',
        message: 'One or more eligible application recipients were not found.',
      });
    if (!memberships.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOTIFICATION_RECIPIENTS_EMPTY',
        message: 'No eligible application notification recipients were found.',
      });
    const notification = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notification.create({
        data: {
          applicationId,
          title: dto.title.trim(),
          message: dto.message.trim(),
          type: dto.type ?? NotificationType.INFO,
          audience: dto.audience,
          actionUrl: dto.actionUrl,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          createdBy: actor.id,
          recipients: {
            createMany: {
              data: memberships.map(({ userId }) => ({ userId })),
            },
          },
        },
      });
      await tx.outboxEvent.createMany({
        data: memberships.map(({ userId }) => ({
          eventType: 'application.notification.created.v1',
          aggregateType: 'Notification',
          aggregateId: created.id,
          payload: {
            eventVersion: 1,
            applicationId,
            userId,
            notificationId: created.id,
            title: created.title,
            message: created.message,
            type: created.type,
            actionUrl: created.actionUrl,
          },
        })),
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'APPLICATION_NOTIFICATION_SENT',
        resource: 'Notification',
        resourceId: created.id,
        newValue: {
          audience: dto.audience,
          recipientCount: memberships.length,
        },
      });
      return created;
    });
    return this.response(lang, 'applicationSystem.notification.sent', {
      notification,
      recipientCount: memberships.length,
    });
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'APPLICATION_NOTIFICATION_NOT_FOUND',
      message: 'Application notification was not found.',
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
