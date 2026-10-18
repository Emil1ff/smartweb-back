import { Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import type { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';
import { NotificationEmailChannel } from '@/modules/notifications/channels/notification-email.channel';

describe('NotificationEmailChannel', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('queues eligible recipients and reports the accepted job count', async () => {
    const enqueue = jest.fn().mockResolvedValue({ id: 'mail-job-1' });
    const channel = new NotificationEmailChannel({
      enqueue,
    } as unknown as AuthMailProducer);

    const queued = await channel.deliver({
      title: 'Maintenance',
      message: 'Starts tonight',
      type: NotificationType.INFO,
      actionUrl: 'https://smartweb.example/status',
      recipients: [
        {
          id: 'eligible',
          email: 'eligible@example.com',
          notificationPreferences: null,
        },
        {
          id: 'opted-out',
          email: 'opted-out@example.com',
          notificationPreferences: {
            email: false,
            marketing: false,
            security: true,
          },
        },
        {
          id: 'invalid-email',
          email: 'not-an-email',
          notificationPreferences: null,
        },
      ],
    });

    expect(queued).toBe(1);
    expect(enqueue).toHaveBeenCalledWith('platform-notification', {
      type: 'PLATFORM_NOTIFICATION',
      to: 'eligible@example.com',
      title: 'Maintenance',
      message: 'Starts tonight',
      actionUrl: 'https://smartweb.example/status',
    });
  });

  it('continues queueing recipients after an individual enqueue failure', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const enqueue = jest
      .fn()
      .mockRejectedValueOnce(new Error('Redis unavailable'))
      .mockResolvedValueOnce({ id: 'mail-job-2' });
    const channel = new NotificationEmailChannel({
      enqueue,
    } as unknown as AuthMailProducer);

    const queued = await channel.deliver({
      title: 'Security notice',
      message: 'Review your account',
      type: NotificationType.SECURITY,
      recipients: [
        {
          id: 'first',
          email: 'first@example.com',
          notificationPreferences: null,
        },
        {
          id: 'second',
          email: 'second@example.com',
          notificationPreferences: null,
        },
      ],
    });

    expect(queued).toBe(1);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      JSON.stringify({
        event: 'NOTIFICATION_EMAIL_ENQUEUE_FAILED',
        userId: 'first',
        message: 'Redis unavailable',
      }),
    );
  });
});
