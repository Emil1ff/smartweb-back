import { NotificationType } from '@prisma/client';
import {
  listNotificationTemplates,
  renderNotificationTemplate,
} from '@/modules/notifications/templates/notification-templates';

describe('notification templates', () => {
  it('publishes every automation template in the Root catalog', () => {
    const keys = listNotificationTemplates().map(({ key }) => key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'BILLING_OVERDUE',
        'EMAIL_VERIFICATION_REMINDER',
        'WORKSPACE_STORAGE_THRESHOLD',
        'OUTBOX_FAILURE',
      ]),
    );
  });

  it('renders storage variables and keeps the result bounded', () => {
    const rendered = renderNotificationTemplate('WORKSPACE_STORAGE_THRESHOLD', {
      workspaceName: 'SmartCare',
      usedMb: '1536',
    });
    expect(rendered.type).toBe(NotificationType.WARNING);
    expect(rendered.title).toContain('SmartCare');
    expect(rendered.message).toContain('1536 MB');
    expect(rendered.title.length).toBeLessThanOrEqual(160);
    expect(rendered.message.length).toBeLessThanOrEqual(2000);
  });

  it('marks dead-letter alerts as security notifications', () => {
    const rendered = renderNotificationTemplate('OUTBOX_FAILURE', {
      failedCount: '7',
    });
    expect(rendered.type).toBe(NotificationType.SECURITY);
    expect(rendered.message).toContain('7 event(s)');
    expect(rendered.marketing).toBe(false);
  });
});
