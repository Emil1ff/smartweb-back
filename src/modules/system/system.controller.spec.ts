import { ServiceUnavailableException } from '@nestjs/common';
import { SystemController } from '@/modules/system/system.controller';

describe('SystemController', () => {
  it('returns a dependency-free liveness response', () => {
    const controller = new SystemController({} as never);
    expect(controller.liveness()).toEqual(
      expect.objectContaining({ success: true, status: 'alive' }),
    );
  });

  it('returns readiness only when database and Redis are up', async () => {
    const checks = {
      database: { status: 'up' as const, latencyMs: 1 },
      redis: { status: 'up' as const, latencyMs: 2 },
    };
    const controller = new SystemController({
      readiness: jest.fn().mockResolvedValue({ ready: true, checks }),
    } as never);
    await expect(controller.readiness()).resolves.toEqual(
      expect.objectContaining({ success: true, status: 'ready', checks }),
    );
  });

  it('returns 503 semantics when a required dependency is down', async () => {
    const checks = {
      database: { status: 'up' as const, latencyMs: 1 },
      redis: { status: 'down' as const, latencyMs: 2 },
    };
    const controller = new SystemController({
      readiness: jest.fn().mockResolvedValue({ ready: false, checks }),
    } as never);
    await expect(controller.readiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
