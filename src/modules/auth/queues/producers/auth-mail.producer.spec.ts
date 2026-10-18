import { AuthMailProducer } from '@/modules/auth/queues/producers/auth-mail.producer';
import type { AuthMailJob } from '@/modules/auth/queues/auth-mail.types';
import type { JobsOptions, Queue } from 'bullmq';

describe('AuthMailProducer', () => {
  it('adds a globally unique job id while retaining queue-wide delivery defaults', async () => {
    const calls: Array<{
      name: string;
      job: AuthMailJob;
      options: JobsOptions | undefined;
    }> = [];
    const add = jest.fn(
      (name: string, queuedJob: AuthMailJob, options?: JobsOptions) => {
        calls.push({ name, job: queuedJob, options });
        return Promise.resolve({ id: 'mail-job-1' });
      },
    );
    const producer = new AuthMailProducer({
      add,
    } as unknown as Queue<AuthMailJob>);
    const job: AuthMailJob = {
      type: 'PLATFORM_NOTIFICATION',
      to: 'member@example.com',
      title: 'Notice',
      message: 'Queued safely',
    };

    await producer.enqueue('platform-notification', job);
    await producer.enqueue('platform-notification', job);

    expect(add).toHaveBeenCalledTimes(2);
    expect(calls.map(({ name }) => name)).toEqual([
      'platform-notification',
      'platform-notification',
    ]);
    expect(calls.every(({ job: queuedJob }) => queuedJob === job)).toBe(true);
    const firstJobId = calls[0]?.options?.jobId;
    const secondJobId = calls[1]?.options?.jobId;
    expect(firstJobId).toMatch(UUID_V4);
    expect(secondJobId).toMatch(UUID_V4);
    expect(calls[0]?.options).toEqual({ jobId: firstJobId });
    expect(calls[1]?.options).toEqual({ jobId: secondJobId });
    expect(secondJobId).not.toBe(firstJobId);
  });

  it('queues a workspace invitation as a one-time payload without rewriting it', async () => {
    const calls: Array<{
      name: string;
      job: AuthMailJob;
      options: JobsOptions | undefined;
    }> = [];
    const add = jest.fn(
      (name: string, queuedJob: AuthMailJob, options?: JobsOptions) => {
        calls.push({ name, job: queuedJob, options });
        return Promise.resolve({ id: 'mail-job-2' });
      },
    );
    const producer = new AuthMailProducer({
      add,
    } as unknown as Queue<AuthMailJob>);
    const job: AuthMailJob = {
      type: 'WORKSPACE_INVITATION',
      to: 'member@example.com',
      language: 'az',
      workspaceName: 'Acme Workspace',
      invitationUrl:
        'https://smartweb.example/auth/workspace-invitation?token=one-time-secret',
      expiresAt: '2026-10-19T12:00:00.000Z',
    };

    await producer.enqueue('workspace-invitation', job);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('workspace-invitation');
    expect(calls[0]?.job).toBe(job);
    expect(calls[0]?.options?.jobId).toMatch(UUID_V4);
  });
});

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
