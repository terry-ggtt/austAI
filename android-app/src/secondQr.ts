import { allowPortalNavigation, secondPortalOrigin } from './secondPortal';

export const MAX_SECOND_QR_LENGTH = 2048;
export type SecondQrResult = 'OFFICIAL_URL' | 'UNKNOWN_CONTENT' | 'UNTRUSTED_URL' | 'INVALID_CONTENT';

/** Classify a scan without retaining or returning its payload. Portal navigation always starts at its existing home page. */
export function parseSecondClassQr(raw: string): SecondQrResult {
  if (raw.length > MAX_SECOND_QR_LENGTH) return 'INVALID_CONTENT';
  const value = raw.trim();
  if (!value || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(raw)) return 'INVALID_CONTENT';
  if (!/^[a-z][a-z\d+.-]*:/i.test(value)) {
    return value.startsWith('//') ? 'UNTRUSTED_URL' : 'UNKNOWN_CONTENT';
  }
  if (!/^https?:/i.test(value)) return 'UNTRUSTED_URL';

  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[\s\\]/.test(value)) return 'INVALID_CONTENT';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== secondPortalOrigin || authority.includes('@') || !allowPortalNavigation(value)) {
      return 'UNTRUSTED_URL';
    }
    return 'OFFICIAL_URL';
  } catch {
    return 'INVALID_CONTENT';
  }
}
