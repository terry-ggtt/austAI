import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { AppError } from './network';
import { phonePosition } from './phonePosition';

let reading = false;

/** Ask for a foreground fix only after the user confirms the campus operation. */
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
      const permissions = await PermissionsAndroid.requestMultiple([fine, coarse]);
      if (permissions[fine] !== PermissionsAndroid.RESULTS.GRANTED) {
        throw new AppError('selection', '请在手机设置中允许青途在使用期间获取精确位置。');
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
    const messages: Record<string, string> = {
      LOCATION_DISABLED: '请打开手机定位服务后重试。',
      LOCATION_PERMISSION: '请在手机设置中允许青途获取精确位置。',
      LOCATION_TIMEOUT: '暂未获得精确的实时位置，请移动到开阔处后重试。',
      LOCATION_MOCKED: '手机报告此位置为模拟定位，请使用手机实际位置。',
    };
    throw new AppError('selection', messages[code ?? ''] ?? '暂时无法获取手机位置，请重试。');
  } finally {
    signal?.removeEventListener('abort', cancel);
    reading = false;
  }
}
