import { AuthMailProcessor } from '@/modules/auth/queues/processors/auth-mail.processor';
import type { MailDeliveryService } from '@/modules/auth/mail/mail-delivery.service';

describe('AuthMailProcessor', () => {
  it('delivers a localized application invitation with its one-time URL', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const processor = new AuthMailProcessor({
      send,
    } as unknown as MailDeliveryService);

    await processor.process({
      data: {
        type: 'APPLICATION_INVITATION',
        to: 'member@example.com',
        language: 'en',
        applicationName: 'Smart CRM',
        invitationUrl:
          'https://smartweb.example/auth/application-invitation?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    } as never);

    expect(send).toHaveBeenCalledWith({
      to: 'member@example.com',
      subject: 'Application invitation — Smart CRM',
      text: 'Open the invitation link to join this application Smart CRM: https://smartweb.example/auth/application-invitation?token=secret\nThe link expires at: 2026-07-26T12:00:00.000Z',
    });
  });
});
