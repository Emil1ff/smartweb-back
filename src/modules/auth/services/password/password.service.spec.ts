import * as bcrypt from 'bcryptjs';
import type { JobsOptions } from 'bullmq';
import type { AuthMailJob } from '@/modules/auth/queues/auth-mail.types';
import { PasswordService } from '@/modules/auth/services/password/password.service';

describe('PasswordService mail queue identity', () => {
  it('assigns distinct UUIDs to reset and password-change mail jobs', async () => {
    const passwordHash = await bcrypt.hash('CurrentPass123!', 4);
    const queued: Array<{
      name: string;
      job: AuthMailJob;
      options: JobsOptions;
    }> = [];
    const add = jest.fn(
      (name: string, job: AuthMailJob, options: JobsOptions) => {
        queued.push({ name, job, options });
        return Promise.resolve({});
      },
    );
    const tx = {
      passwordResetToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
      },
      user: { update: jest.fn().mockResolvedValue({}) },
      session: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: '40000000-0000-4000-8000-000000000001',
          email: 'member@example.com',
        }),
        findUnique: jest.fn().mockResolvedValue({
          id: '40000000-0000-4000-8000-000000000001',
          email: 'member@example.com',
          passwordHash,
        }),
      },
      passwordResetToken: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const config = {
      get: jest.fn((key: string, fallback: unknown) => {
        if (key === 'APP_FRONTEND_URL') return 'https://app.example.com';
        return fallback;
      }),
    };
    const service = new PasswordService(
      prisma as never,
      config as never,
      { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
      { add } as never,
      { record: jest.fn().mockResolvedValue({}) },
    );

    await service.forgot('en', { email: ' Member@Example.com ' });
    await service.change(
      'en',
      {
        currentPassword: 'CurrentPass123!',
        newPassword: 'A-Different-Pass456!',
      },
      { id: '40000000-0000-4000-8000-000000000001' } as never,
    );

    expect(add).toHaveBeenCalledTimes(2);
    expect(queued[0]?.name).toBe('reset-password');
    expect(queued[0]?.job.type).toBe('RESET_PASSWORD');
    expect(queued[1]?.name).toBe('password-changed');
    expect(queued[1]?.job.type).toBe('PASSWORD_CHANGED');
    for (const mail of queued) {
      expect(mail.options.jobId).toMatch(UUID_V4);
      expect(mail.options).toEqual({
        jobId: mail.options.jobId,
        attempts: 8,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
        keepLogs: 100,
        stackTraceLimit: 20,
      });
    }
    expect(queued[1]?.options.jobId).not.toBe(queued[0]?.options.jobId);
  });
});

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
