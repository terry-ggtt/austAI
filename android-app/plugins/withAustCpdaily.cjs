const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('expo/config-plugins');

module.exports = function withAustCpdaily(config) {
  config = withAndroidManifest(config, mod => {
    const permissions = mod.modResults.manifest['uses-permission'] ??= [];
    for (const name of ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION']) {
      if (!permissions.some(item => item.$['android:name'] === name)) permissions.push({ $: { 'android:name': name } });
    }
    const queries = mod.modResults.manifest.queries ??= [{}];
    const appPackage = 'com.wisedu.cpdaily';
    if (!queries.some(query => query.package?.some(item => item.$['android:name'] === appPackage))) {
      const first = queries[0] ?? (queries[0] = {});
      (first.package ??= []).push({ $: { 'android:name': appPackage } });
    }
    return mod;
  });
  config = withMainApplication(config, mod => {
    const anchor = 'PackageList(this).packages.apply {';
    const registration = 'add(dev.austai.cpdaily.AustCpdailyPackage())';
    const source = mod.modResults.contents;
    if (source.includes(registration)) return mod;
    if (!source.includes(anchor)) throw new Error('Unsupported MainApplication template');
    mod.modResults.contents = source.replace(anchor, `${anchor}\n          ${registration}`);
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const folder = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/dev/austai/cpdaily');
    await fs.mkdir(folder, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'android/AustCpdailyPackage.kt'), path.join(folder, 'AustCpdailyPackage.kt'));
    return mod;
  }]);
};
