import { z } from 'zod';
import { AppError } from './network';

const fix = z.object({
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
  accuracyMeters: z.number().positive().max(50),
  timestamp: z.number().int().positive(),
});

/** Serialize a validated Android GPS fix directly for the campus transport. */
export function phonePosition(value: unknown, now = Date.now()) {
  const result = fix.safeParse(value);
  if (!result.success || result.data.timestamp < now - 30_000 || result.data.timestamp > now + 5_000) {
    throw new AppError('selection', '未获得有效的实时定位，请重试。');
  }
  const { longitude, latitude, accuracyMeters, timestamp } = result.data;
  return {
    longitude: longitude.toFixed(7), latitude: latitude.toFixed(7), accuracyMeters,
    capturedAt: new Date(timestamp).toISOString(), coordSystem: 'WGS84' as const,
  };
}

export type PhonePosition = ReturnType<typeof phonePosition>;
