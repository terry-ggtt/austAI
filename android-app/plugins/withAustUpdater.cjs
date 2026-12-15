const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withMainApplication, withStringsXml, withDangerousMod } = require('expo/config-plugins');

/** Add the native update bridge and private APK provider to a clean Beta prebuild. */
module.exports = function withAustUpdater(config, { origin }) {
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] ??= [];
    for (const name of ['REQUEST_INSTALL_PACKAGES', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC']) {
      const permission = 'android.permission.' + name;
      if (!manifest['uses-permission'].some(entry => entry.$['android:name'] === permission)) {
        manifest['uses-permission'].push({ $: { 'android:name': permission } });
      }
    }
    const app = manifest.application[0];
    const service = 'dev.austai.updater.AustUpdateService';
    app.service ??= [];
    if (!app.service.some(entry => entry.$['android:name'] === service)) app.service.push({
      $: { 'android:name': service, 'android:exported': 'false', 'android:foregroundServiceType': 'dataSync' },
    });
    app.provider ??= [];
    const name = 'dev.austai.updater.UpdateFileProvider';
    if (!app.provider.some(entry => entry.$['android:name'] === name)) app.provider.push({
      $: { 'android:name': name, 'android:authorities': '${applicationId}.updates', 'android:exported': 'false', 'android:grantUriPermissions': 'true' },
      'meta-data': [{ $: { 'android:name': 'android.support.FILE_PROVIDER_PATHS', 'android:resource': '@xml/aust_update_paths' } }],
    });
    return mod;
  });
  config = withMainApplication(config, mod => {
    const anchor = 'PackageList(this).packages.apply {';
    const registration = 'add(dev.austai.updater.AustUpdaterPackage())';
    const source = mod.modResults.contents;
    if (!source.includes(registration)) {
      if (!source.includes(anchor)) throw new Error('Unsupported MainApplication template');
      mod.modResults.contents = source.replace(anchor, anchor + '\n          ' + registration);
    }
    return mod;
  });
  config = withStringsXml(config, mod => {
    const strings = mod.modResults.resources.string ?? [];
    mod.modResults.resources.string = [...strings.filter(entry => entry.$.name !== 'aust_update_origin'),
      { $: { name: 'aust_update_origin', translatable: 'false' }, _: origin }];
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const source = path.join(__dirname, 'android/updater');
    const main = path.join(mod.modRequest.platformProjectRoot, 'app/src/main');
    const kt = path.join(main, 'java/dev/austai/updater');
    const xml = path.join(main, 'res/xml');
    await fs.mkdir(kt, { recursive: true });
    await fs.mkdir(xml, { recursive: true });
    await fs.copyFile(path.join(source, 'AustUpdaterPackage.kt'), path.join(kt, 'AustUpdaterPackage.kt'));
    await fs.copyFile(path.join(source, 'res/xml/aust_update_paths.xml'), path.join(xml, 'aust_update_paths.xml'));
    return mod;
  }]);
};
