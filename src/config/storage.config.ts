import { registerAs } from '@nestjs/config';

export const storageConfig = registerAs('storage', () => ({
  root: process.env.FILE_STORAGE_ROOT ?? '.storage/files',
  maxSizeBytes: Number(process.env.FILE_MAX_SIZE_BYTES ?? 10 * 1024 * 1024),
  applicationQuotaBytes: Number(
    process.env.FILE_APPLICATION_QUOTA_BYTES ?? 1024 * 1024 * 1024,
  ),
  signedUrlTtlSeconds: Number(process.env.FILE_SIGNED_URL_TTL_SECONDS ?? 300),
  signingSecret:
    process.env.FILE_SIGNING_SECRET ??
    process.env.JWT_ACCESS_SECRET ??
    'development-file-signing-secret-do-not-use',
}));
