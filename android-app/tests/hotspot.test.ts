import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectionUrls, AppError } from '../src/network';
import configure from '../app.config';
import betaVersion from '../beta-version.json';

/** Validate a deliberately bundled LAN origin while preserving production and USB boundaries. */
test('hotspot allows only the explicitly bundled private host', () => {
  const config = { profile: 'local' as const, isDevice: true, lanHost: '192.168.43.130',
    usbJava: 'http://192.168.43.130:8787', usbAgent: 'http://192.168.43.130:8787' };
  assert.equal(connectionUrls(config).java, config.usbJava);
  assert.throws(() => connectionUrls({ ...config, lanHost: undefined }), AppError);
  assert.throws(() => connectionUrls({ ...config, usbJava: 'http://192.168.43.131:8787' }), AppError);
  for (const lanHost of ['8.8.8.8', '192.168.999.1', '172.32.0.1', '192.168.01.1', 'host.test', '<x>']) {
    assert.throws(() => connectionUrls({ ...config, lanHost }), AppError);
  }
  assert.throws(() => connectionUrls({ ...config, profile: 'production', java: config.usbJava, agent: config.usbAgent }), AppError);
});

/** Ensure the native allowlist and runtime host are derived from the same validated build setting. */
test('hotspot native config rejects unsafe hosts and production ignores LAN settings', () => {
  const previousProfile = process.env.AUST_ANDROID_PROFILE;
  const previousHost = process.env.AUST_LAN_HOST;
  try {
    process.env.AUST_ANDROID_PROFILE = 'local';
    process.env.AUST_LAN_HOST = '192.168.43.130';
    const config = configure({ config: { name: 'Test', slug: 'test' } } as Parameters<typeof configure>[0]);
    assert.equal(config.extra?.localLanHost, '192.168.43.130');
    process.env.AUST_LAN_HOST = '<unsafe>';
    assert.throws(() => configure({ config: { name: 'Test', slug: 'test' } } as Parameters<typeof configure>[0]));
    process.env.AUST_ANDROID_PROFILE = 'production';
    const production = configure({ config: { name: 'Test', slug: 'test' } } as Parameters<typeof configure>[0]);
    assert.equal(production.extra?.localLanHost, undefined);
  } finally {
    if (previousProfile === undefined) delete process.env.AUST_ANDROID_PROFILE; else process.env.AUST_ANDROID_PROFILE = previousProfile;
    if (previousHost === undefined) delete process.env.AUST_LAN_HOST; else process.env.AUST_LAN_HOST = previousHost;
  }
});

/** Exercise the beta-only build contract with isolated configuration values. */
test('beta binds both services to one HTTPS gateway and preserves the filing package', () => {
  const before = { profile: process.env.AUST_ANDROID_PROFILE, gateway: process.env.AUST_BETA_GATEWAY };
  const context = { config: { name: 'test', slug: 'test' } } as Parameters<typeof configure>[0];
  try {
    process.env.AUST_ANDROID_PROFILE = 'beta';
    for (const invalid of ['', 'http://10.77.48.1', 'https://localhost', 'https://user@host.test', 'https://host.test/path']) {
      process.env.AUST_BETA_GATEWAY = invalid;
      assert.throws(() => configure(context));
    }
    process.env.AUST_BETA_GATEWAY = 'https://10.77.48.1';
    const result = configure(context);
    assert.equal(result.extra?.betaGateway, 'https://10.77.48.1');
    assert.equal(result.android?.package, 'dev.austai.campus');
    assert.equal(result.android?.versionCode, betaVersion.versionCode);
    assert.equal(result.version, betaVersion.versionName);
    assert.ok(betaVersion.versionCode >= 6);
    assert.ok(result.plugins?.some(plugin => Array.isArray(plugin) && plugin[0] === './plugins/withAustUpdater.cjs'));
  } finally {
    if (before.profile === undefined) delete process.env.AUST_ANDROID_PROFILE; else process.env.AUST_ANDROID_PROFILE = before.profile;
    if (before.gateway === undefined) delete process.env.AUST_BETA_GATEWAY; else process.env.AUST_BETA_GATEWAY = before.gateway;
  }
});
