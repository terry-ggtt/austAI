import { SaveFormat, manipulateAsync } from 'expo-image-manipulator';
import type { ImagePickerAsset } from 'expo-image-picker';
import { AppError } from './network';

const MAX_BASE64_LENGTH = 4 * 1024 * 1024;

/** Encode actual JPEG bytes, trying full screenshot detail before reducing dimensions. */
export async function prepareUploadImage(asset: ImagePickerAsset) {
  const longest = Math.max(asset.width, asset.height);
  for (const [limit, compress] of [[3200, 0.94], [2500, 0.88], [1800, 0.8]]) {
    const resize = longest > limit ? (asset.width >= asset.height ? { width: limit } : { height: limit }) : null;
    const result = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], {
      base64: true, compress, format: SaveFormat.JPEG,
    }).catch(() => { throw new AppError('server', '无法转换图片，请选择可打开的 JPEG、PNG 或 WebP 图片。'); });
    if (result.base64?.startsWith('/9j/') && result.base64.length <= MAX_BASE64_LENGTH) {
      return { uri: asset.uri, content: result.base64 };
    }
  }
  throw new AppError('server', '图片压缩后仍超出 3MB，请裁剪需要上传的区域。');
}
