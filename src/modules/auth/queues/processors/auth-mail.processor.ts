import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { translateMessage } from '@/common/i18n/translations';
import {
  AUTH_MAIL_QUEUE,
  type AuthMailJob,
} from '@/modules/auth/queues/auth-mail.types';
import { MailDeliveryService } from '@/modules/auth/mail/mail-delivery.service';

@Processor(AUTH_MAIL_QUEUE)
export class AuthMailProcessor extends WorkerHost {
  constructor(private readonly mailDelivery: MailDeliveryService) {
    super();
  }

  async process(job: Job<AuthMailJob>): Promise<void> {
    const { language, to } = job.data;
    if (job.data.type === 'VERIFY_EMAIL') {
      await this.mailDelivery.send({
        to,
        subject: translateMessage('email.verify.subject', language),
        text: `${translateMessage('email.verify.intro', language)} ${job.data.verificationUrl}`,
      });
      return;
    }
    if (job.data.type === 'RESET_PASSWORD') {
      await this.mailDelivery.send({
        to,
        subject: translateMessage('email.password.reset.subject', language),
        text: `${translateMessage('email.password.reset.intro', language)} ${job.data.resetUrl}`,
      });
      return;
    }
    if (job.data.type === 'APPLICATION_INVITATION') {
      await this.mailDelivery.send({
        to,
        subject: `${translateMessage('email.application.invitation.subject', language)} — ${job.data.applicationName}`,
        text: `${translateMessage('email.application.invitation.intro', language)} ${job.data.applicationName}: ${job.data.invitationUrl}\n${translateMessage('email.application.invitation.expires', language)} ${job.data.expiresAt}`,
      });
      return;
    }
    if (job.data.type === 'PLATFORM_NOTIFICATION') {
      const text = job.data.actionUrl
        ? `${job.data.message}\n\n${job.data.actionUrl}`
        : job.data.message;
      const htmlBody = job.data.message
        .split('\n')
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('');
      const htmlAction = job.data.actionUrl
        ? `<p><a href="${escapeHtml(job.data.actionUrl)}">${escapeHtml(job.data.actionUrl)}</a></p>`
        : '';
      await this.mailDelivery.send({
        to,
        subject: job.data.title,
        text,
        html: `<div>${htmlBody}${htmlAction}</div>`,
      });
      return;
    }
    await this.mailDelivery.send({
      to,
      subject: translateMessage('email.password.changed.subject', language),
      text: `${translateMessage('email.password.changed.body', language)} ${job.data.changedAt}`,
    });
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
