import { recentVerification } from './academicCache';
import { AppError } from './network';

export function recoveryAfterFailure(error: unknown, saved?: { ownerId?: string; verifiedAt?: number }) {
  if (error instanceof AppError && error.code === 'INVALID_TOKEN') return { kind: 'revoked' } as const;
  if (saved) return {
    kind: 'retry',
    offlineOwner: error instanceof AppError && ['network', 'timeout', 'server'].includes(error.kind)
      && recentVerification(saved.verifiedAt) ? saved.ownerId : undefined,
  } as const;
  return { kind: 'missing' } as const;
}

export function platformStatus(local: string | undefined, check: {
  state: { type: 'loading' | 'ready' | 'error'; kind?: AppError['kind'] };
  refreshError?: string;
}, connected = true) {
  if (!local) return 'UNKNOWN';
  if (!['ACTIVE', 'CONNECTED', 'UNKNOWN'].includes(local)) return local;
  if (check.state.type === 'error' && ['expired', 'binding'].includes(check.state.kind ?? '')) return 'SESSION_EXPIRED';
  if (check.refreshError || check.state.type !== 'ready') return 'UNKNOWN';
  return connected ? 'CONNECTED' : 'NOT_BOUND';
}
