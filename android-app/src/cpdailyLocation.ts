import { Alert, Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { AppError } from './network';
import { phonePosition } from './phonePosition';

let reading = false;

function remindLocation(code: 'LOCATION_DISABLED' | 'LOCATION_PERMISSION') {
  const disabled = code === 'LOCATION_DISABLED';
  const message = disabled ? '请打开手机定位服务，返回青途后重试。'
    : '请在应用权限中允许青途在使用期间获取精确位置，返回后重试。';
  Alert.alert(disabled ? '手机定位服务未开启' : '需要精确位置权限', message, [
    { text: '稍后', style: 'cancel' },
    { text: '去设置', onPress: () => {
      const open = disabled ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS') : Linking.openSettings();
      void open.catch(() => Alert.alert('请手动打开系统设置', message));
    } },
  ]);
  return new AppError('selection', message, code);
}

/** Opening the form checks settings only. A GPS fix is requested at preview time. */
export async function checkLeaveLocation(signal: AbortSignal) {
  const module = NativeModules.AustCpdaily;
  if (Platform.OS !== 'android' || !module?.currentLocation) return;
  const [fine, gps] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION).catch(() => undefined),
    module.isGpsEnabled?.().catch(() => undefined),
  ]);
  if (signal.aborted || reading) return;
  if (gps === false) remindLocation('LOCATION_DISABLED');
  else if (fine === false) remindLocation('LOCATION_PERMISSION');
}

/** Ask for a foreground fix only on explicit preview or confirmation. */
export async function currentCpdailyLocation(signal?: AbortSignal) {
  const module = NativeModules.AustCpdaily;
  if (Platform.OS !== 'android' || typeof module?.currentLocation !== 'function') {
    throw new AppError('selection', '此设备暂不支持青途定位，可打开今日校园 App 办理。');
  }
  if (reading) throw new AppError('selection', '正在获取手机定位，请稍候。');
  if (signal?.aborted) throw new AppError('cancelled');
  reading = true;
  const cancel = () => module.cancelLocation();
  try {
    const fine = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
    const coarse = PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION;
    if (!await PermissionsAndroid.check(fine)) {
      if (signal?.aborted) throw new AppError('cancelled');
      const permissions = await PermissionsAndroid.requestMultiple([fine, coarse]);
      if (signal?.aborted) throw new AppError('cancelled');
      if (permissions[fine] !== PermissionsAndroid.RESULTS.GRANTED) {
        throw remindLocation('LOCATION_PERMISSION');
      }
    }
    if (signal?.aborted) throw new AppError('cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    const raw = await module.currentLocation();
    if (signal?.aborted) throw new AppError('cancelled');
    return phonePosition(raw);
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = (error as { code?: string } | null)?.code;
    if (signal?.aborted || code === 'LOCATION_CANCELLED') throw new AppError('cancelled', '本次定位已取消。');
    if (code === 'LOCATION_DISABLED' || code === 'LOCATION_PERMISSION') throw remindLocation(code);
    const messages: Record<string, string> = {
      LOCATION_TIMEOUT: '暂未获得精确的实时位置，请移动到开阔处后重试。',
      LOCATION_MOCKED: '手机报告此位置为模拟定位，请使用手机实际位置。',
    };
    throw new AppError('selection', messages[code ?? ''] ?? '暂时无法获取手机位置，请重试。');
  } finally {
    signal?.removeEventListener('abort', cancel);
    reading = false;
  }
}
