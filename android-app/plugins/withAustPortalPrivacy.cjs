const fs = require('node:fs/promises');
const path = require('node:path');
const { withMainApplication, withDangerousMod } = require('expo/config-plugins');

/** Install fixed-origin browser cleanup. @param config Expo configuration. @returns Modified config; rejects unknown native templates. */
module.exports = function withAustPortalPrivacy(config) {
  config = withMainApplication(config, mod => {
    let source = mod.modResults.contents;
    if (!source.includes('dev.austai.portal.AustPortalPrivacyPackage()')) {
      if (!source.includes('PackageList(this).packages.apply {')) throw new Error('Unsupported MainApplication template');
      source = source.replace('PackageList(this).packages.apply {', 'PackageList(this).packages.apply {\n          add(dev.austai.portal.AustPortalPrivacyPackage())');
    }
    if (!source.includes('WebStorage.getInstance().deleteOrigin')) {
      source = source.replace('super.onCreate()', 'super.onCreate()\n    android.webkit.WebStorage.getInstance().deleteOrigin("https://win.9xueqi.com")');
    }
    mod.modResults.contents = source;
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const folder = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java/dev/austai/portal');
    await fs.mkdir(folder, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'android/AustPortalPrivacyPackage.kt'), path.join(folder, 'AustPortalPrivacyPackage.kt'));
    return mod;
  }]);
};
