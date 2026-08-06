import { Injectable, Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { MailDeliveryService } from '@/modules/auth/mail/mail-delivery.service';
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
 * Platform notification email channel (auth mail stays on AuthMailProducer).
 * Direct MailDeliveryService send — no separate queue for v1.
 */
@Injectable()
export class NotificationEmailChannel {
  private readonly logger = new Logger(NotificationEmailChannel.name);

  constructor(private readonly mail: MailDeliveryService) {}

  async deliver(input: {
    title: string;
    message: string;
    type: NotificationType;
    actionUrl?: string | null;
    marketing?: boolean;
    recipients: EmailRecipient[];
  }): Promise<number> {
    let sent = 0;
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
        const actionLine = input.actionUrl
          ? `\n\nOpen: ${input.actionUrl}`
          : '';
        await this.mail.send({
          to: recipient.email,
          subject: input.title,
          text: `${input.message}${actionLine}`,
          html: `<p>${escapeHtml(input.message)}</p>${
            input.actionUrl
              ? `<p><a href="${escapeHtml(input.actionUrl)}">${escapeHtml(input.actionUrl)}</a></p>`
              : ''
          }`,
        });
        sent += 1;
      } catch (error) {
        this.logger.warn(
          JSON.stringify({
            event: 'NOTIFICATION_EMAIL_FAILED',
            userId: recipient.id,
            message: error instanceof Error ? error.message : 'unknown',
          }),
        );
      }
    }
    return sent;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
