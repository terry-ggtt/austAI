import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SECOND_QR_LENGTH, parseSecondClassQr } from '../src/secondQr';
import { secondPortalOrigin } from '../src/secondPortal';

test('recognizes only the official HTTPS origin and discards the scanned destination', () => {
  for (const raw of [secondPortalOrigin, `${secondPortalOrigin}/#/home`, `${secondPortalOrigin}:443/`,
    `  ${secondPortalOrigin}/#/private?opaque=SYNTHETIC  `]) {
    assert.equal(parseSecondClassQr(raw), 'OFFICIAL_URL');
  }
});

test('rejects insecure URLs, third parties, lookalikes, credentials and custom ports', () => {
  for (const raw of ['http://win.9xueqi.com/', 'https://win.9xueqi.com.evil.test/', 'https://evil.test/',
    'https://user:password@win.9xueqi.com/', 'https://@win.9xueqi.com/', 'https://win.9xueqi.com:444/',
    'https://win.9xueqi.com@evil.test/', 'javascript:alert(1)', 'about:blank', 'file:///test', '//win.9xueqi.com/']) {
    assert.equal(parseSecondClassQr(raw), 'UNTRUSTED_URL', raw);
  }
});

test('rejects malformed or oversized QR values without repairing them into URLs', () => {
  for (const raw of ['', '   ', 'https://', 'https:///win.9xueqi.com/', 'https:win.9xueqi.com/',
    'https://[test', 'https://win.9xueqi.com:not-a-port/', 'https://win.9xueqi.com\\@evil.test/',
    `${secondPortalOrigin}/?x=${'a'.repeat(MAX_SECOND_QR_LENGTH)}`]) {
    assert.equal(parseSecondClassQr(raw), 'INVALID_CONTENT', raw.slice(0, 100));
  }
});

test('opaque values return only an unknown classification and carry no sign-in action', () => {
  for (const raw of ['这是一段二维码文本', 'signed-token-v1', '123456', '{"token":"SYNTHETIC","signIn":true}']) {
    assert.equal(parseSecondClassQr(raw), 'UNKNOWN_CONTENT');
  }
});
