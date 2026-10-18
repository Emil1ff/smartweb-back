import { AUTH_MAIL_DEFAULT_JOB_OPTIONS } from '@/modules/auth/queues/auth-mail.types';

describe('auth mail queue defaults', () => {
  it('retries transient failures and keeps terminal failures for bounded replay', () => {
    expect(AUTH_MAIL_DEFAULT_JOB_OPTIONS).toEqual({
      attempts: 8,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
      keepLogs: 100,
      stackTraceLimit: 20,
    });
  });
});
