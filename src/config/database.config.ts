import { registerAs } from '@nestjs/config';

export const databaseConfig = registerAs('database', () => ({
  url:
    process.env.DATABASE_URL ??
    'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL ?? '',
}));
