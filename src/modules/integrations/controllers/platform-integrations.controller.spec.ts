import { Reflector } from '@nestjs/core';
import { validate } from 'class-validator';
import { ROOT_ONLY_KEY } from '@/modules/auth/constants/auth.constants';
import { PlatformIntegrationsController } from '@/modules/integrations/controllers/platform-integrations.controller';
import {
  PlatformIntegrationTestDto,
  UpsertPlatformIntegrationDto,
} from '@/modules/integrations/dto/platform-integration.dto';

describe('PlatformIntegrationsController access boundary', () => {
  it('requires the authenticated platform root in addition to permissions', () => {
    const reflector = new Reflector();

    expect(
      reflector.get<boolean>(ROOT_ONLY_KEY, PlatformIntegrationsController),
    ).toBe(true);
  });

  it('allows an omitted or valid explicit Resend test recipient', async () => {
    const omitted = Object.assign(new PlatformIntegrationTestDto(), {
      version: 1,
    });
    const explicit = Object.assign(new PlatformIntegrationTestDto(), {
      version: 1,
      recipient: 'operator@example.com',
    });

    await expect(validate(omitted)).resolves.toHaveLength(0);
    await expect(validate(explicit)).resolves.toHaveLength(0);
  });

  it('rejects an invalid or header-injected Resend test recipient', async () => {
    const malformed = Object.assign(new PlatformIntegrationTestDto(), {
      version: 1,
      recipient: 'not-an-email',
    });
    const injected = Object.assign(new PlatformIntegrationTestDto(), {
      version: 1,
      recipient: 'victim@example.com\r\nBcc: thief@example.com',
    });

    await expect(validate(malformed)).resolves.not.toHaveLength(0);
    await expect(validate(injected)).resolves.not.toHaveLength(0);
  });

  it('rejects a whitespace-only integration display name', async () => {
    const dto = Object.assign(new UpsertPlatformIntegrationDto(), {
      displayName: '   ',
    });

    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });
});
