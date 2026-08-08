import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { NotificationAudience, NotificationType, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { NotificationEmailChannel } from '@/modules/notifications/channels/notification-email.channel';
import { ListNotificationsDto } from '@/modules/notifications/dto/list-notifications.dto';
import { SendNotificationDto } from '@/modules/notifications/dto/send-notification.dto';
import { allowsInAppNotification } from '@/modules/notifications/services/notification-preference.util';
import {
  isNotificationTemplateKey,
  listNotificationTemplates,
  renderNotificationTemplate,
} from '@/modules/notifications/templates/notification-templates';

export type CreatePlatformNotificationInput = {
  createdBy: string;
  title: string;
  message: string;
  type?: NotificationType;
  actionUrl?: string | null;
  userIds: string[];
  /** When false, skip email channel (in-app + live still created). Default true. */
  sendEmail?: boolean;
  /** When false, skip recipient rows and live delivery. Default true. */
  sendInApp?: boolean;
  /** Marketing-flagged content is skipped when marketing preference is false. */
  marketing?: boolean;
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly emailChannel: NotificationEmailChannel,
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
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.userNotification.updateMany({
        where: {
          id,
          userId: actor.id,
          readAt: null,
          notification: { applicationId: null },
        },
        data: { readAt },
      });
      if (!updated.count) {
        const exists = await tx.userNotification.findFirst({
          where: {
            id,
            userId: actor.id,
            notification: { applicationId: null },
          },
        });
        if (!exists)
          throw new NotFoundException({
            code: 'NOTIFICATION_NOT_FOUND',
            message: 'Notification was not found.',
          });
        return { id, readAt: exists.readAt ?? readAt, changed: false };
      }
      await tx.outboxEvent.create({
        data: {
          eventType: 'platform.notification.read.v1',
          aggregateType: 'UserNotification',
          aggregateId: id,
          payload: {
            userId: actor.id,
            actorId: actor.id,
            recipientId: id,
            readAt: readAt.toISOString(),
          },
        },
      });
      return { id, readAt, changed: true };
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.read.success',
      data: { notification: { id: result.id, readAt: result.readAt } },
    });
  }

  async markAllRead(lang: string, actor: AuthenticatedUser) {
    const readAt = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.userNotification.updateMany({
        where: {
          userId: actor.id,
          readAt: null,
          notification: { applicationId: null },
        },
        data: { readAt },
      });
      if (updated.count > 0) {
        await tx.outboxEvent.create({
          data: {
            eventType: 'platform.notification.read_all.v1',
            aggregateType: 'User',
            aggregateId: actor.id,
            payload: {
              userId: actor.id,
              actorId: actor.id,
              updated: updated.count,
              readAt: readAt.toISOString(),
            },
          },
        });
      }
      return updated.count;
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.read_all.success',
      data: { updated: result },
    });
  }

  templates(lang: string) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.templates.success',
      data: { templates: listNotificationTemplates() },
    });
  }

  async send(lang: string, actor: AuthenticatedUser, dto: SendNotificationDto) {
    const content = this.resolveSendContent(dto);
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

    const result = await this.createForUsers({
      createdBy: actor.id,
      title: content.title,
      message: content.message,
      type: content.type,
      actionUrl: content.actionUrl ?? dto.actionUrl,
      userIds: users.map((user) => user.id),
      sendEmail: true,
      marketing: content.marketing,
      audience: dto.audience,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      auditActorId: actor.id,
    });

    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'notifications.sent.success',
      data: {
        notification: result.notification,
        recipientCount: result.recipientCount,
        emailSent: result.emailSent,
      },
    });
  }

  /**
   * Internal create used by admin send and billing dunning.
   * In-app respects marketing preference; email respects email/security/marketing prefs.
   * SECURITY emails follow the security preference (default true).
   */
  async createForUsers(
    input: CreatePlatformNotificationInput & {
      audience?: NotificationAudience;
      expiresAt?: Date | null;
      auditActorId?: string;
    },
  ): Promise<{
    notification: { id: string; title: string; type: NotificationType } | null;
    recipientCount: number;
    emailSent: number;
  }> {
    const type = input.type ?? NotificationType.INFO;
    const title = input.title.trim();
    const message = input.message.trim();
    const marketing = input.marketing === true;
    const userIds = [...new Set(input.userIds)];
    if (!userIds.length) {
      throw new NotFoundException({
        code: 'NOTIFICATION_RECIPIENTS_NOT_FOUND',
        message: 'No active recipients were found.',
      });
    }

    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds }, isActive: true, deletedAt: null },
      select: {
        id: true,
        email: true,
        notificationPreferences: true,
      },
    });
    const inAppUsers =
      input.sendInApp === false
        ? []
        : users.filter((user) =>
            allowsInAppNotification(user.notificationPreferences, {
              marketing,
            }),
          );
    if (!inAppUsers.length && input.sendEmail === false) {
      throw new NotFoundException({
        code: 'NOTIFICATION_RECIPIENTS_NOT_FOUND',
        message: 'No eligible recipients for the enabled delivery channels.',
      });
    }

    const { notification } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.notification.create({
        data: {
          title,
          message,
          type,
          audience: input.audience ?? NotificationAudience.SELECTED,
          actionUrl: input.actionUrl ?? null,
          expiresAt: input.expiresAt ?? null,
          createdBy: input.createdBy,
          ...(inAppUsers.length
            ? {
                recipients: {
                  createMany: {
                    data: inAppUsers.map(({ id }) => ({ userId: id })),
                  },
                },
              }
            : {}),
        },
        include: {
          recipients: { select: { id: true, userId: true } },
        },
      });
      await tx.outboxEvent.createMany({
        data: created.recipients.map((recipient) => ({
          eventType: 'platform.notification.created.v1',
          aggregateType: 'Notification',
          aggregateId: created.id,
          payload: {
            eventVersion: 1,
            userId: recipient.userId,
            notificationId: created.id,
            recipientId: recipient.id,
            title,
            message,
            type,
            actionUrl: input.actionUrl ?? null,
          },
        })),
      });
      if (input.auditActorId) {
        await tx.auditLog.create({
          data: {
            userId: input.auditActorId,
            action: 'NOTIFICATION_SENT',
            resource: 'Notification',
            resourceId: created.id,
            ipAddress: this.requestContext.get()?.ip,
            status: 'SUCCESS',
            description: `Recipients: ${inAppUsers.length}; audience: ${input.audience ?? NotificationAudience.SELECTED}`,
          },
        });
      }
      return { notification: created };
    });

    let emailSent = 0;
    if (input.sendEmail !== false) {
      try {
        emailSent = await this.emailChannel.deliver({
          title,
          message,
          type,
          marketing,
          actionUrl: input.actionUrl,
          recipients: users.map((user) => ({
            id: user.id,
            email: user.email,
            notificationPreferences: user.notificationPreferences,
          })),
        });
      } catch (error) {
        this.logger.warn(
          `Notification email channel failed: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      }
    }

    return {
      notification: {
        id: notification.id,
        title: notification.title,
        type: notification.type,
      },
      recipientCount: inAppUsers.length,
      emailSent,
    };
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

  private resolveSendContent(dto: SendNotificationDto): {
    title: string;
    message: string;
    type: NotificationType;
    actionUrl?: string;
    marketing: boolean;
  } {
    if (dto.templateKey) {
      if (!isNotificationTemplateKey(dto.templateKey)) {
        throw new BadRequestException({
          code: 'NOTIFICATION_TEMPLATE_UNKNOWN',
          message: 'Unknown notification template key.',
        });
      }
      const rendered = renderNotificationTemplate(
        dto.templateKey,
        dto.templateVars ?? {},
      );
      return {
        title: (dto.title?.trim() || rendered.title).trim(),
        message: (dto.message?.trim() || rendered.message).trim(),
        type: dto.type ?? rendered.type,
        actionUrl: dto.actionUrl ?? rendered.actionUrl,
        marketing: rendered.marketing,
      };
    }
    const title = dto.title?.trim();
    const message = dto.message?.trim();
    if (!title || !message) {
      throw new BadRequestException({
        code: 'NOTIFICATION_CONTENT_REQUIRED',
        message: 'Title and message are required when no template is selected.',
      });
    }
    return {
      title,
      message,
      type: dto.type ?? NotificationType.INFO,
      actionUrl: dto.actionUrl,
      marketing: false,
    };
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
