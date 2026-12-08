export type Connection = {
  profile: 'local' | 'production';
  isDevice: boolean;
  lanHost?: string;
  java?: string;
  agent?: string;
  emulatorJava?: string;
  emulatorAgent?: string;
  usbJava?: string;
  usbAgent?: string;
};
export type Endpoints = { java: string; agent: string };

type ErrorKind = 'config' | 'network' | 'timeout' | 'server' | 'missing' | 'response' | 'cancelled'
  | 'authentication' | 'forbidden' | 'rate_limited' | 'binding' | 'expired' | 'selection' | 'chat_interrupted';
const messages: Record<ErrorKind, string> = {
  config: '服务地址未配置或不符合当前连接方式。请检查应用的连接配置。',
  network: '无法连接服务。请检查网络和端口转发后重试。',
  timeout: '服务响应超时，请重试。',
  server: '校园服务暂时不可用，请稍后重试。',
  missing: '这条公告已无法读取。',
  response: '服务返回了无法识别的数据，请稍后重试。',
  cancelled: '',
  chat_interrupted: '连接已中断，暂时无法核对本次结果。如涉及提交，请先到对应页面查看状态。',
  authentication: '访问凭据无效，请核对账号和密码。',
  forbidden: '当前账号或网络无权访问此服务。',
  rate_limited: '请求过于频繁，请稍后重试。',
  binding: '请先在「我的」连接对应的校园平台。',
  expired: '校园平台授权已过期，请在「我的」重新连接。',
  selection: '请先选择学校返回的教学项目和学期。',
};

export class AppError extends Error {
  /** Keep client-safe status text for kind and omit raw upstream error bodies. */
  constructor(public readonly kind: ErrorKind, message = messages[kind], public readonly code?: string) {
    super(message);
    this.name = 'AppError';
  }
}

/** Encode an operator-issued gateway username and password, or reject invalid input. */
export function gatewayAuthorization(username: string, password: string): string {
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(username) || !/^[!-~]{1,128}$/.test(password)) {
    throw new AppError('authentication', '请输入管理员提供的试用账号和密码。');
  }
  return `Basic ${btoa(`${username}:${password}`)}`;
}

/** Validate development or production endpoints.
 * @param config Build/device endpoints and optional explicitly bundled RFC1918 LAN host.
 * @returns Validated origins; throws AppError for malformed or disallowed URLs.
 */
export function connectionUrls(config: Connection): Endpoints {
  const urls = config.profile === 'production'
    ? { java: config.java, agent: config.agent }
    : config.isDevice
      ? { java: config.usbJava, agent: config.usbAgent }
      : { java: config.emulatorJava, agent: config.emulatorAgent };
  const localHosts = config.isDevice ? ['127.0.0.1'] : ['127.0.0.1', '10.0.2.2'];
  if (config.lanHost) {
    const octets = config.lanHost.split('.');
    const valid = octets.length === 4 && octets.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
    const [a, b] = octets.map(Number);
    if (!valid || !(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) throw new AppError('config');
    if (config.profile === 'local') localHosts.push(config.lanHost);
  }

  function validate(value: string | undefined): string {
    if (!value) throw new AppError('config');
    let url: URL;
    try { url = new URL(value); } catch { throw new AppError('config'); }
    if (!url.hostname || url.username || url.password || url.search || url.hash
      || (url.protocol !== 'https:' && !(config.profile === 'local' && url.protocol === 'http:' && localHosts.includes(url.hostname)))) {
      throw new AppError('config');
    }
    return url.toString().replace(/\/+$/, '');
  }

  return { java: validate(urls.java), agent: validate(urls.agent) };
}

/** Validate a browser destination without executing it; official links stay in the university domain. */
export function externalUrl(value: string, official = false): string | null {
  if (Array.from(value).some(char => char <= ' ' || char === '<' || char === '>' || char === '\\' || char === '\u007f')) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password) return null;
    if (official && (url.port || !(url.hostname === 'aust.edu.cn' || url.hostname.endsWith('.aust.edu.cn')))) return null;
    return value;
  } catch {
    return null;
  }
}
