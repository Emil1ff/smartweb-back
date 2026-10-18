import {
  AUTH_MAIL_DEFAULT_JOB_OPTIONS,
  parseAuthMailJob,
} from '@/modules/auth/queues/auth-mail.types';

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

describe('parseAuthMailJob workspace invitations', () => {
  const job = {
    type: 'WORKSPACE_INVITATION',
    to: 'member@example.com',
    language: 'en',
    workspaceName: 'Acme Workspace',
    invitationUrl:
      'https://smartweb.example/auth/workspace-invitation?token=one-time-secret',
    expiresAt: '2026-10-19T12:00:00.000Z',
  };

  it('returns a freshly validated workspace invitation payload', () => {
    const parsed = parseAuthMailJob(job);

    expect(parsed).toEqual(job);
    expect(parsed).not.toBe(job);
  });

  it.each([
    ['an extra raw token', { ...job, token: 'one-time-secret' }],
    ['a relative URL', { ...job, invitationUrl: '/auth/invitation' }],
    ['a subject control character', { ...job, workspaceName: 'Acme\r\nBcc' }],
    ['an unsupported language', { ...job, language: 'de' }],
  ])('rejects %s at the worker boundary', (_name, payload) => {
    expect(parseAuthMailJob(payload)).toBeNull();
  });
});
