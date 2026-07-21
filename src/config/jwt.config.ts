import { registerAs } from '@nestjs/config';

export const jwtConfig = registerAs('jwt', () => ({
  accessSecret:
    process.env.JWT_ACCESS_SECRET ?? 'development-access-secret-do-not-use',
  refreshSecret:
    process.env.JWT_REFRESH_SECRET ?? 'development-refresh-secret-do-not-use',
  accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  issuer: process.env.JWT_ISSUER ?? 'smart-iam',
  audience: process.env.JWT_AUDIENCE ?? 'smart-web',
}));
