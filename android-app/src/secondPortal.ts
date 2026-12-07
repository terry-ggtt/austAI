import type { SecondWebSession } from './contracts';

export const secondPortalOrigin = 'https://win.9xueqi.com';
/** Distinct same-origin path so location.replace('/#/home') triggers a full network load instead of a hash jump. */
export const secondPortalBootstrapUrl = secondPortalOrigin + '/__aust_bootstrap__';
/** Initialize the renderer and hint the official connection without loading site scripts or sending credentials. */
export const secondPortalWarmup = {
  html: '<!doctype html><html><head><meta name="referrer" content="no-referrer">'
    + '<link rel="preconnect" href="' + secondPortalOrigin + '"></head><body></body></html>',
  baseUrl: 'about:blank',
};

export function isPortalDocument(url: string) {
  return url !== 'about:blank' && url !== secondPortalBootstrapUrl && allowPortalNavigation(url);
}

/** Restrict top-level session-bearing navigation to the verified official origin.
 * @param value Proposed URL. @returns True for the bootstrap document or exact HTTPS official host.
 */
export function allowPortalNavigation(value: string): boolean {
  if (value === 'about:blank') return true;
  try { const url = new URL(value); return url.origin === secondPortalOrigin && !url.username && !url.password; }
  catch { return false; }
}

/** Build an ephemeral same-origin bootstrap before any remote website code executes.
 * @param session Current owner's verified storage from Java. @returns HTML for WebView loadDataWithBaseURL;
 * clears old account storage, inserts only official allowlisted keys, and redirects without URL credentials.
 */
export function portalBootstrap(session: SecondWebSession): string {
  if (session.url !== secondPortalOrigin + '/#/home' || session.storage.schoolId !== '10361' || !session.storage.Token) {
    throw new Error('Invalid official session');
  }
  const safe = JSON.stringify(session.storage).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return '<!doctype html><html><head><meta name="referrer" content="no-referrer"></head><body><script>'
    + '(function(){localStorage.clear();sessionStorage.clear();const values=' + safe
    + ';Object.keys(values).forEach(function(key){localStorage.setItem(key,values[key]);});'
    + 'location.replace("https://win.9xueqi.com/#/home");})();true;'
    + '</script></body></html>';
}
