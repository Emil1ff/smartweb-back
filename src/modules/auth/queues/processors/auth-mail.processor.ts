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
    await this.mailDelivery.send({
      to,
      subject: translateMessage('email.password.changed.subject', language),
      text: `${translateMessage('email.password.changed.body', language)} ${job.data.changedAt}`,
    });
  }
}
