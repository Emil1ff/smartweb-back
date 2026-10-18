import { Injectable, Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';
import {
  allowsEmailNotification,
  type NotificationChannelPrefs,
} from '@/modules/notifications/services/notification-preference.util';

type EmailRecipient = {
  id: string;
  email: string;
  notificationPreferences: NotificationChannelPrefs | null;
};

/**
 * Platform notification email channel. A successful delivery here means the
 * durable mail queue accepted the job; the worker owns SMTP delivery/retries.
 */
@Injectable()
export class NotificationEmailChannel {
  private readonly logger = new Logger(NotificationEmailChannel.name);

  constructor(private readonly mailProducer: AuthMailProducer) {}

  async deliver(input: {
    title: string;
    message: string;
    type: NotificationType;
    actionUrl?: string | null;
    marketing?: boolean;
    recipients: EmailRecipient[];
  }): Promise<number> {
    let queued = 0;
    for (const recipient of input.recipients) {
      if (
        !allowsEmailNotification(recipient.notificationPreferences, {
          type: input.type,
          marketing: input.marketing === true,
        })
      ) {
        continue;
      }
      if (!recipient.email?.includes('@')) continue;
      try {
        await this.mailProducer.enqueue('platform-notification', {
          type: 'PLATFORM_NOTIFICATION',
          to: recipient.email,
          title: input.title,
          message: input.message,
          ...(input.actionUrl ? { actionUrl: input.actionUrl } : {}),
        });
        queued += 1;
      } catch (error) {
        this.logger.warn(
          JSON.stringify({
            event: 'NOTIFICATION_EMAIL_ENQUEUE_FAILED',
            userId: recipient.id,
            message: error instanceof Error ? error.message : 'unknown',
          }),
        );
      }
    }
    return queued;
  }
}
