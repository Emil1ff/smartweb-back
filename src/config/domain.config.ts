import { registerAs } from '@nestjs/config';

export const domainConfig = registerAs('domain', () => ({
  platformBaseDomain: process.env.PLATFORM_BASE_DOMAIN ?? 'localhost',
  cnameTarget:
    process.env.DOMAIN_CNAME_TARGET ??
    `domains.${process.env.PLATFORM_BASE_DOMAIN ?? 'localhost'}`,
  verificationCooldownSeconds: Number(
    process.env.DOMAIN_VERIFICATION_COOLDOWN_SECONDS ?? 30,
  ),
}));
