import { registerAs } from '@nestjs/config';

export const domainConfig = registerAs('domain', () => ({
  platformBaseDomain: process.env.PLATFORM_BASE_DOMAIN ?? 'localhost',
}));
