import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  maxFailedLoginAttempts: Number(
    process.env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS ?? 5,
  ),
  lockoutMinutes: Number(process.env.AUTH_LOCKOUT_MINUTES ?? 15),
}));
