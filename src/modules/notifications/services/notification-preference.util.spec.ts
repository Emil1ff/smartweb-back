import { NotificationType } from '@prisma/client';
import {
  allowsEmailNotification,
  allowsInAppNotification,
} from '@/modules/notifications/services/notification-preference.util';

describe('notification preference util', () => {
  it('skips in-app marketing when marketing is disabled', () => {
    expect(
      allowsInAppNotification(
        { email: true, marketing: false, security: true },
        { marketing: true },
      ),
    ).toBe(false);
    expect(
      allowsInAppNotification(
        { email: true, marketing: true, security: true },
        { marketing: true },
      ),
    ).toBe(true);
  });

  it('requires security preference for SECURITY emails', () => {
    expect(
      allowsEmailNotification(
        { email: false, marketing: false, security: true },
        { type: NotificationType.SECURITY, marketing: false },
      ),
    ).toBe(true);
    expect(
      allowsEmailNotification(
        { email: true, marketing: true, security: false },
        { type: NotificationType.SECURITY, marketing: false },
      ),
    ).toBe(false);
  });

  it('requires email preference for standard notifications', () => {
    expect(
      allowsEmailNotification(
        { email: false, marketing: false, security: true },
        { type: NotificationType.INFO, marketing: false },
      ),
    ).toBe(false);
  });
});
