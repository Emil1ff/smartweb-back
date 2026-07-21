import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationAudience, NotificationType, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { ListNotificationsDto } from '@/modules/notifications/dto/list-notifications.dto';
import { SendNotificationDto } from '@/modules/notifications/dto/send-notification.dto';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    query: ListNotificationsDto,
  ) {
    const now = new Date();
    const where: Prisma.UserNotificationWhereInput = {
      userId: actor.id,
      ...(query.unreadOnly ? { readAt: null } : {}),
      notification: {
        applicationId: null,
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
            applicationId: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        },
      }),
    ]);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.list.success',
      data: {
        notifications: items.map((item) => this.mapRecipient(item)),
        unreadCount,
      },
    });
  }

  async markRead(lang: string, actor: AuthenticatedUser, id: string) {
    const readAt = new Date();
    const result = await this.prisma.userNotification.updateMany({
      where: {
        id,
        userId: actor.id,
        readAt: null,
        notification: { applicationId: null },
      },
      data: { readAt },
    });
    if (!result.count) {
      const exists = await this.prisma.userNotification.findFirst({
        where: { id, userId: actor.id, notification: { applicationId: null } },
      });
      if (!exists)
        throw new NotFoundException({
          code: 'NOTIFICATION_NOT_FOUND',
          message: 'Notification was not found.',
        });
    }
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.read.success',
      data: { notification: { id, readAt } },
    });
  }

  async markAllRead(lang: string, actor: AuthenticatedUser) {
    const result = await this.prisma.userNotification.updateMany({
      where: {
        userId: actor.id,
        readAt: null,
        notification: { applicationId: null },
      },
      data: { readAt: new Date() },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.read_all.success',
      data: { updated: result.count },
    });
  }

  async send(lang: string, actor: AuthenticatedUser, dto: SendNotificationDto) {
    const userWhere: Prisma.UserWhereInput =
      dto.audience === NotificationAudience.ALL
        ? { isActive: true, deletedAt: null }
        : {
            id: { in: [...new Set(dto.userIds ?? [])] },
            isActive: true,
            deletedAt: null,
          };
    const users = await this.prisma.user.findMany({
      where: userWhere,
      select: { id: true },
    });
    if (!users.length)
      throw new NotFoundException({
        code: 'NOTIFICATION_RECIPIENTS_NOT_FOUND',
        message: 'No active recipients were found.',
      });

    const notification = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notification.create({
        data: {
          title: dto.title.trim(),
          message: dto.message.trim(),
          type: dto.type ?? NotificationType.INFO,
          audience: dto.audience,
          actionUrl: dto.actionUrl,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          createdBy: actor.id,
          recipients: {
            createMany: { data: users.map(({ id }) => ({ userId: id })) },
          },
        },
      });
      await tx.outboxEvent.createMany({
        data: users.map(({ id }) => ({
          eventType: 'platform.notification.created.v1',
          aggregateType: 'Notification',
          aggregateId: created.id,
          payload: { eventVersion: 1, userId: id, notificationId: created.id },
        })),
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          action: 'NOTIFICATION_SENT',
          resource: 'Notification',
          resourceId: created.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
          description: `Recipients: ${users.length}; audience: ${dto.audience}`,
        },
      });
      return created;
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.sent.success',
      data: { notification, recipientCount: users.length },
    });
  }

  async sent(lang: string, query: ListNotificationsDto) {
    const notifications = await this.prisma.notification.findMany({
      where: { applicationId: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      include: {
        creator: { select: { id: true, username: true, email: true } },
        _count: { select: { recipients: true } },
      },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.sent_list.success',
      data: { notifications },
    });
  }

  private mapRecipient(
    item: Prisma.UserNotificationGetPayload<{
      include: { notification: true };
    }>,
  ) {
    const { id: notificationId, ...notification } = item.notification;
    return {
      ...notification,
      id: item.id,
      notificationId,
      readAt: item.readAt,
      deliveredAt: item.deliveredAt,
      createdAt: item.createdAt,
    };
  }
}
