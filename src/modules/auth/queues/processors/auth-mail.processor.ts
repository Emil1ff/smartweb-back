import { Processor, WorkerHost } from '@nestjs/bullmq';
import { UnrecoverableError, type Job } from 'bullmq';
import { translateMessage } from '@/common/i18n/translations';
import {
  AUTH_MAIL_QUEUE,
  type AuthMailJob,
  parseAuthMailJob,
} from '@/modules/auth/queues/auth-mail.types';
import {
  MailDeliveryOperationException,
  MailDeliveryService,
} from '@/modules/auth/mail/mail-delivery.service';

@Processor(AUTH_MAIL_QUEUE)
export class AuthMailProcessor extends WorkerHost {
  constructor(private readonly mailDelivery: MailDeliveryService) {
    super();
  }

  async process(job: Job<AuthMailJob>): Promise<void> {
    if (!isSafeJobId(job.id))
      throw new UnrecoverableError('Email job id is required.');
    const data = parseAuthMailJob(job.data);
    if (!data) throw new UnrecoverableError('Invalid email job payload.');
    const delivery = {
      idempotencyKey: `auth-mail:${job.id}`,
      messageType: data.type,
    };

    try {
      await this.deliver(data, delivery);
    } catch (error) {
      if (error instanceof MailDeliveryOperationException && !error.retryable)
        throw new UnrecoverableError('Permanent email delivery failure.');
      throw error;
    }
  }

  private async deliver(
    data: AuthMailJob,
    delivery: { idempotencyKey: string; messageType: AuthMailJob['type'] },
  ): Promise<void> {
    switch (data.type) {
      case 'PLATFORM_NOTIFICATION': {
        const text = data.actionUrl
          ? `${data.message}\n\n${data.actionUrl}`
          : data.message;
        const htmlBody = data.message
          .split('\n')
          .map((line) => `<p>${escapeHtml(line)}</p>`)
          .join('');
        const htmlAction = data.actionUrl
          ? `<p><a href="${escapeHtml(data.actionUrl)}">${escapeHtml(data.actionUrl)}</a></p>`
          : '';
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: data.title,
          text,
          html: `<div>${htmlBody}${htmlAction}</div>`,
        });
        return;
      }
      case 'VERIFY_EMAIL':
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: translateMessage('email.verify.subject', data.language),
          text: `${translateMessage('email.verify.intro', data.language)} ${data.verificationUrl}`,
        });
        return;
      case 'RESET_PASSWORD':
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: translateMessage(
            'email.password.reset.subject',
            data.language,
          ),
          text: `${translateMessage('email.password.reset.intro', data.language)} ${data.resetUrl}`,
        });
        return;
      case 'APPLICATION_INVITATION':
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: `${translateMessage('email.application.invitation.subject', data.language)} — ${data.applicationName}`,
          text: `${translateMessage('email.application.invitation.intro', data.language)} ${data.applicationName}: ${data.invitationUrl}\n${translateMessage('email.application.invitation.expires', data.language)} ${data.expiresAt}`,
        });
        return;
      case 'WORKSPACE_INVITATION':
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: `${translateMessage('email.workspace.invitation.subject', data.language)} — ${data.workspaceName}`,
          text: `${translateMessage('email.workspace.invitation.intro', data.language)} ${data.workspaceName}: ${data.invitationUrl}\n${translateMessage('email.workspace.invitation.expires', data.language)} ${data.expiresAt}`,
        });
        return;
      case 'PASSWORD_CHANGED':
        await this.mailDelivery.send({
          ...delivery,
          to: data.to,
          subject: translateMessage(
            'email.password.changed.subject',
            data.language,
          ),
          text: `${translateMessage('email.password.changed.body', data.language)} ${data.changedAt}`,
        });
        return;
      default:
        return assertNever(data);
    }
  }
}

function isSafeJobId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    !Array.from(value).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return (
        codePoint <= 31 ||
        (codePoint >= 127 && codePoint <= 159) ||
        codePoint === 0x2028 ||
        codePoint === 0x2029
      );
    })
  );
}

function assertNever(value: never): never {
  void value;
  throw new UnrecoverableError('Unsupported email job type.');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
