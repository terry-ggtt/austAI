import { z } from 'zod';
import type { BetaUpdate } from './contracts';

export const betaUpdateProgressEvent = 'AustUpdateProgress';
const progressEvent = z.object({
  versionCode: z.number().int().positive(),
  downloadedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().positive(),
  phase: z.enum(['downloading', 'verifying']),
});

export function readBetaUpdateProgress(event: unknown, update: Pick<BetaUpdate, 'versionCode' | 'size'>) {
  const parsed = progressEvent.safeParse(event);
  if (!parsed.success) return null;
  const { versionCode, downloadedBytes, totalBytes, phase } = parsed.data;
  if (versionCode !== update.versionCode || totalBytes !== update.size || downloadedBytes > totalBytes) return null;
  if (phase === 'verifying' && downloadedBytes !== totalBytes) return null;
  return { downloadedBytes, totalBytes, phase, percent: Math.floor(downloadedBytes * 100 / totalBytes) };
}

export function updateSize(bytes: number) {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}
