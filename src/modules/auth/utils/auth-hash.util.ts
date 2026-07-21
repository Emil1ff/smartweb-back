import { createHash, timingSafeEqual } from 'crypto';

export const hashAuthToken = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const safeHashEquals = (left: string, right: string) => {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};
