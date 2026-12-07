/** Generate a default-deny Android network policy; local builds may add one validated hotspot host. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

module.exports = function withAustNetwork(config, { local, lanHost }) {
  config = withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application[0].$;
    application['android:networkSecurityConfig'] = '@xml/aust_network_security';
    application['android:usesCleartextTraffic'] = 'false';
    return mod;
  });
  return withDangerousMod(config, ['android', async (mod) => {
    const xmlDir = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
    await fs.mkdir(xmlDir, { recursive: true });
    const domains = [
      `    <domain-config cleartextTrafficPermitted="${local ? 'true' : 'false'}">`,
      '        <domain includeSubdomains="false">10.0.2.2</domain>',
      '        <domain includeSubdomains="false">127.0.0.1</domain>',
      '        <domain includeSubdomains="false">localhost</domain>',
      ...(!local ? ['        <domain includeSubdomains="false">::1</domain>', '        <domain includeSubdomains="false">ip6-localhost</domain>'] : []),
      ...(local && lanHost ? [`        <domain includeSubdomains="false">${lanHost}</domain>`] : []),
      '    </domain-config>',
    ].join('\n') + '\n';
    const policy = '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n'
      + '    <base-config cleartextTrafficPermitted="false" />\n'
      + domains + '</network-security-config>\n';
    await fs.writeFile(path.join(xmlDir, 'aust_network_security.xml'), policy);
    return mod;
  }]);
};
