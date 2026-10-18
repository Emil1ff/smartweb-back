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
});

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
