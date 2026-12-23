import type { ConfigContext, ExpoConfig } from 'expo/config';
import betaVersion from './beta-version.json';

/** Bind JS endpoints and Android policy to the same validated build setting.
 * @param context Expo base configuration, supplied as the destructured config property.
 * @returns Expo configuration; throws for unsupported profiles or non-private LAN hosts.
 */
export default function configure({ config }: ConfigContext): ExpoConfig {
  const profile = process.env.AUST_ANDROID_PROFILE ?? 'production';
  if (!['local', 'beta', 'production'].includes(profile)) {
    throw new Error('AUST_ANDROID_PROFILE must be local, beta or production.');
  }

  let betaGateway: string | undefined;
  if (profile === 'beta') {
    const url = new URL(process.env.AUST_BETA_GATEWAY ?? '');
    if (url.protocol !== 'https:' || url.href !== url.origin + '/' || url.username || url.password ||
        /^(localhost$|.*\.localhost$|127\.|10\.0\.2\.2$|\[::1\]$)/i.test(url.hostname)) {
      throw new Error('AUST_BETA_GATEWAY must be a device-accessible HTTPS origin.');
    }
    betaGateway = url.origin;
  }
  const lanHost: string | undefined = profile === 'local' ? process.env.AUST_LAN_HOST : undefined;
  if (lanHost) {
    const parts = lanHost.split('.');
    const [a, b] = parts.map(Number);
    if (parts.length !== 4 || !parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
      || !(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) {
      throw new Error('AUST_LAN_HOST must be an RFC1918 IPv4 address.');
    }
  }
  return {
    ...config,
    name: '青途',
    slug: 'aust-ai-android',
    version: profile === 'beta' ? betaVersion.versionName : '2.0.0',
    orientation: 'portrait',
    icon: './assets/icon.png',
    android: {
      package: profile === 'local' ? 'dev.austai.campus.local' : 'dev.austai.campus',
      versionCode: profile === 'beta' ? betaVersion.versionCode : 3,
      softwareKeyboardLayoutMode: 'resize',
      adaptiveIcon: { foregroundImage: './assets/icon-adaptive.png', backgroundColor: '#F6F8F5' },
      blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
    },
    extra: { connectionProfile: profile, betaGateway, ...(lanHost ? { localLanHost: lanHost } : {}),
      ...(profile === 'beta' && 'releaseNotes' in betaVersion ? { releaseNotes: betaVersion.releaseNotes } : {}) },
    plugins: ['./plugins/withAustLaunchTheme.cjs', './plugins/withAustPortalPrivacy.cjs', './plugins/withAustCpdaily.cjs', ['./plugins/withAustNetwork.cjs', { local: profile === 'local', lanHost }],
      ['expo-image-picker', { microphonePermission: false }],
      ['expo-camera', { cameraPermission: '允许青途使用相机扫描第二课堂二维码。', microphonePermission: false, recordAudioAndroid: false }],
      'expo-secure-store',
      ...(betaGateway ? [['./plugins/withAustUpdater.cjs', { origin: betaGateway }] as [string, { origin: string }]] : [])],
  };
}
