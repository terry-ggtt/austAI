import { z } from 'zod';
import type { PhonePosition } from './phonePosition';
import * as wire from './contracts';
import { AppError, externalUrl, type Endpoints } from './network';
import { isChatStream, readChatEvents, type ChatEvent } from './chatEvents';
import { CampusReauth, type DevicePasswords, type Identity, type PasswordPlatform } from './campusReauth';

export type Filters = { collegeId: number | null; keyword: string; sourceCode?: string; category?: string;
  startDate?: string; endDate?: string };
type Transport = typeof fetch;
type ChatDelivery = { receive: (event: ChatEvent) => void; transport?: Transport };

function cpdailyFailure(status: number, code?: string) {
  const messages: Record<string, string> = {
  CPDAILY_APPLY_REJECTED: '学校拒绝了这次申请。可在今日校园核对该类型的申请要求。',
  CPDAILY_LEAVE_LOCATION_REQUIRED: '学校要求提供手机实时位置。请核对定位要求后重新预览。',
  CPDAILY_LEAVE_REASON_RULE_REQUIRED: '该类型要求从学校配置的原因列表选择，请在今日校园办理。',
  CPDAILY_LEAVE_QUESTIONS_REQUIRED: '该类型有额外的学校表单问题，请在今日校园填写。',
  CPDAILY_LEAVE_ATTACHMENT_REQUIRED: '请先上传本次申请所需的附件，再核对提交。',
  CPDAILY_ATTACHMENT_FORMAT: '请上传可打开、编码与格式一致的 JPEG 或 PNG 图片。',
  CPDAILY_DISCLAIMER_REQUIRED: '请阅读并同意学校的免责声明。',
  CPDAILY_CAPTCHA: '学校要求验证码，请先在今日校园完成验证。青途已暂停为该账号发起登录。',
  CPDAILY_LOGIN_RATE: '登录请求过于频繁，请稍后重试。',
  CPDAILY_LOGIN_REJECTED: '今日校园拒绝登录，请核对校园统一身份认证密码。',
  CPDAILY_LOGIN_UNAVAILABLE: '今日校园登录入口暂不可用，请稍后再试。',
  CPDAILY_ACCOUNT_MISMATCH: '今日校园账号与当前青途身份不一致。',
  CPDAILY_OPEN_LEAVE: '当前有审批中或未结束的假条，请先查看请假记录。',
  CPDAILY_LEAVE_TIME: '所选时间不符合学校请假时间规则。',
  CPDAILY_LEAVE_FIELDS: '请核对请假类型、时间、事由及离校信息。',
  CPDAILY_SCHOOL_REJECTED: '学校平台拒绝本次操作，请到今日校园查看规则。',
  CPDAILY_USE_OFFICIAL: '学校要求完成额外步骤，请在今日校园办理。',
  CPDAILY_UPSTREAM: '暂时无法读取今日校园数据，请稍后刷新。',
  CPDAILY_PREVIEW_EXPIRED: '申请预览已失效，请重新预览。',
  CPDAILY_WRITE_UNKNOWN: '暂时无法确认操作结果，请先核对记录，避免重复提交。',
  CPDAILY_CHECKIN_REJECTED: '今日校园未接受本次签到，请在对应的签到任务中核对并办理。',
  CPDAILY_CHECKIN_REASON_REQUIRED: '本次定位在签到范围外。请填写原因，或回到签到范围内重新定位。',
  CPDAILY_CHECKIN_UNAVAILABLE: '这项任务已不在待签状态，请刷新查看。',
  CPDAILY_RECORD_MISSING: '学校平台未找到这条记录。',
  CPDAILY_NATIVE_SIGN_REQUIRED: '学校平台暂未接受青途提交，可打开今日校园 App 核对后办理。',
  CPDAILY_OUT_OF_RANGE: '手机实时位置不在学校规定的电子围栏范围内，请到校方指定地点后重新定位。',
  CPDAILY_LOCATION_INVALID: '本次手机定位已过期或精度不足，请重新定位。',
  CPDAILY_NOT_REPORTABLE: '该假条当前不在「审批通过待销假」状态，请刷新查看最新状态。',
  CPDAILY_NOT_WITHDRAWABLE: '仅「审批中」且学校允许撤回的假条支持撤回。',
  CPDAILY_ATTACHMENT_LIMIT: '图片数量或大小超出学校限制（单张不超过 3MB，最多 4 张）。',
  CPDAILY_PHOTO_REQUIRED: '该查寝任务要求先上传现场照片后再提交签到。',
  };
  if (code === 'CPDAILY_SESSION_REQUIRED') return new AppError('binding', '请授权今日校园后查看本人数据。', code);
  if (code && Object.hasOwn(messages, code)) return new AppError(code === 'CPDAILY_NATIVE_SIGN_REQUIRED' ? 'selection' : 'server', messages[code], code);
  if (status === 400) return new AppError('server', '请核对输入格式。', 'INVALID_REQUEST');
  if (status === 401) return new AppError('authentication');
  if (status === 429) return new AppError('rate_limited');
}

/** Create an HTTP client whose methods only address the documented Java and Agent routes. */
export function createApi(addresses: Endpoints, transport: Transport = fetch,
  timeouts = { java: 8_000, agent: 25_000 }, authorization?: string, device?: DevicePasswords) {
  if (authorization && (new URL(addresses.java).protocol !== 'https:'
    || new URL(addresses.java).origin !== new URL(addresses.agent).origin)) {
    throw new AppError('config');
  }
  let session: string | null = null;
  let owner: Identity | undefined;
  const sessionStorageKey = 'aust.session.' + addresses.java.replace(/[^A-Za-z0-9._-]/g, '_');
  const java = addresses.java + '/api/v1/';
  const automatic = {
    ACADEMIC: new CampusReauth(addresses.java, sessionStorageKey, 'ACADEMIC', device),
    CPDAILY: new CampusReauth(addresses.java, sessionStorageKey, 'CPDAILY', device),
  };
  function forgetPasswords() { return Promise.all([automatic.ACADEMIC.save(), automatic.CPDAILY.save()]); }
  let platformChanged: (() => void) | undefined;
  /** Apply the same gateway and app identity headers to fetch and native image uploads. */
  function headers(personal: boolean, json: boolean): Record<string, string> {
    return { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(authorization ? { Authorization: authorization } : {}),
      ...(personal && session ? authorization ? { 'X-Aust-Session': session } : { Authorization: 'Bearer ' + session } : {}) };
  }
  /** Upload JSON containing one image, then wait for the server's final JSON response. */
  async function uploadImage<T>(url: string, schema: z.ZodType<T>, body: object, signal?: AbortSignal,
    progress?: (percent: number) => void, responseTimeout = 70_000): Promise<T> {
    if (!session) throw new AppError('authentication');
    if (signal?.aborted) throw new AppError('cancelled');
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const cancel = () => xhr.abort();
      let uploaded = false;
      let timer: ReturnType<typeof setTimeout>;
      function expire() {
        reject(new AppError('timeout', uploaded ? '服务处理图片超时，可以重试。' : '上传图片超时，请检查网络后重试。'));
        xhr.abort();
      }
      xhr.open('POST', url);
      xhr.responseType = 'text';
      for (const [key, value] of Object.entries(headers(true, true))) {
        xhr.setRequestHeader(key, value);
      }
      function uploadComplete() {
        if (uploaded) return;
        uploaded = true;
        clearTimeout(timer);
        timer = setTimeout(expire, responseTimeout);
        progress?.(100);
      }
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) {
          if (event.loaded >= event.total) uploadComplete();
          else progress?.(Math.min(99, Math.floor(event.loaded / event.total * 100)));
        }
      };
      xhr.upload.onload = uploadComplete;
      xhr.onloadend = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      };
      xhr.onabort = () => reject(new AppError('cancelled'));
      xhr.onerror = () => reject(new AppError('network'));
      xhr.onload = () => {
        try {
          if (xhr.status === 413) throw new AppError('server', '图片过大，请裁剪后重试。');
          const raw = JSON.parse(xhr.responseText);
          if (xhr.status < 200 || xhr.status >= 300) {
            const data = wire.chat.safeParse(raw);
            if (data.success) throw new AppError('server', data.data.answer, data.data.error_code ?? undefined);
            throw cpdailyFailure(xhr.status, raw?.code) ?? new AppError('server', '图片服务暂时不可用。');
          }
          resolve(schema.parse(raw));
        } catch (error) {
          if (error instanceof AppError) reject(error);
          else if (xhr.status === 401) reject(new AppError('authentication'));
          else if (xhr.status === 408) reject(new AppError('timeout', '上传图片超时，请检查网络后重试。'));
          else if (xhr.status === 504) reject(new AppError('timeout', '服务处理图片超时，可以重试。'));
          else reject(new AppError('response'));
        }
      };
      signal?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(expire, 45_000);
      xhr.send(JSON.stringify(body));
    });
  }

  async function send<T>(
    url: string, schema: z.ZodType<T>, timeout: number, signal?: AbortSignal, body?: object,
    personal = false, method = body ? 'POST' : 'GET', delivery?: ChatDelivery,
  ): Promise<T> {
    const abort = new AbortController();
    const cancel = () => abort.abort();
    if (signal?.aborted) throw new AppError('cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    let expired = false;
    const timer = setTimeout(() => { expired = true; abort.abort(); }, timeout);
    try {
      const requestHeaders = headers(personal, !!body);
      if (delivery) requestHeaders.Accept = 'text/event-stream, application/json';
      const response = await (delivery?.transport ?? transport)(url, {
        method,
        headers: requestHeaders,
        body: body ? JSON.stringify(body) : undefined,
        signal: abort.signal,
        redirect: 'error',
      });
      if (signal?.aborted) throw new AppError('cancelled');
      if (delivery && response.ok && isChatStream(response.headers.get('Content-Type'))) {
        try { return schema.parse(await readChatEvents(response, delivery.receive)); }
        catch { throw new AppError('chat_interrupted'); }
      }
      if (!response.ok && url.startsWith(addresses.java + '/api/v1/cpdaily/')) {
        const payload = await response.json().catch(() => null);
        throw cpdailyFailure(response.status, payload?.code) ?? new AppError('server', '今日校园服务暂不可用。');
      }
      if (!response.ok && url === java + 'auth/login' && [401, 409].includes(response.status)) {
        const code = (await response.json().catch(() => null))?.code;
        if (code === 'ADDITIONAL_VERIFICATION_REQUIRED') {
          throw new AppError('authentication', '教务系统要求额外验证，请先在学校平台完成验证。', code);
        }
        if (code === 'AUTHORIZATION_CANCELLED') throw new AppError('cancelled');
        if (['AUTHENTICATION_REJECTED', 'IDENTITY_MISMATCH', 'UNSUPPORTED_IDENTITY', 'INVALID_TOKEN', 'SCHOOL_SESSION_REJECTED'].includes(code)) {
          throw new AppError('authentication', code === 'INVALID_TOKEN' ? '请重新登录青途。' : '请核对教务账号和密码。', code);
        }
        throw new AppError('authentication');
      }
      if (!response.ok && !(body && (response.status === 404 || response.status === 422))) {
        if (method === 'GET' && url === java + 'academic/session' &&
          (response.status === 404 || response.status === 405 ||
            (response.status === 403 && response.headers.get('content-type')?.includes('text/html')))) {
          throw new AppError('missing', '当前网关暂不支持直接核验教务会话。', 'ACADEMIC_CHECK_UNAVAILABLE');
        }
        if (url.endsWith('/second-classroom/auth/login')) {
          const payload = await response.json().catch(() => null);
          switch (payload?.code) {
            case 'SECOND_CLASSROOM_ACCOUNT_MISMATCH':
            case 'SECOND_CLASSROOM_SCHOOL_MISMATCH':
              throw new AppError('authentication', '二课账号必须是安徽理工大学当前登录学号。');
            case 'SECOND_CLASSROOM_UNAUTHORIZED':
            case 'SECOND_CLASSROOM_BUSINESS':
              throw new AppError('authentication', '二课平台拒绝了授权。请先在官方二课确认账号可登录，再填写独立的二课密码。');
            case 'SECOND_CLASSROOM_DISABLED':
            case 'SECOND_CLASSROOM_KEY_UNAVAILABLE':
              throw new AppError('server', '当前服务未启用二课授权，请联系管理员。');
            case 'SECOND_CLASSROOM_TIMEOUT':
              throw new AppError('timeout', '二课平台响应超时，请稍后再试。');
            case 'SECOND_CLASSROOM_NETWORK':
            case 'SECOND_CLASSROOM_UPSTREAM':
              throw new AppError('server', '服务器暂时无法连接二课平台，请稍后再试。');
          }
        }
        if (personal && response.status === 409) {
          const payload = await response.json().catch(() => null);
          const enrollmentErrors: Record<string, string> = {
            SECOND_CLASSROOM_DUPLICATE_OPERATION: '这项操作已提交或正在核实，请查看参与状态，不要重复提交。',
            SECOND_CLASSROOM_ALREADY_PARTICIPATING: '平台已有你的参与记录，请查看状态；如需重新报名，请在官方平台核实。',
            SECOND_CLASSROOM_NOT_PARTICIPATING: '未查到你在该活动的有效报名记录，无法提交取消申请。',
            SECOND_CLASSROOM_ENROLLMENT_STATUS_UNVERIFIED: '暂时无法完整核实报名记录，本次没有提交操作。',
            SECOND_CLASSROOM_ENROLLMENT_CLOSED: '活动不在报名时段或已关闭。',
            SECOND_CLASSROOM_INELIGIBLE: '当前账号不符合该活动的报名条件。',
            SECOND_CLASSROOM_QUALIFICATION_UNVERIFIED: '平台暂未确认该活动的报名资格，本次未提交。',
            SECOND_CLASSROOM_ACTIVITY_FULL: '活动名额已满。',
            SECOND_CLASSROOM_MATERIAL_UNVERIFIED: '此活动需要额外材料，请前往官方平台报名。',
          };
          if (enrollmentErrors[payload?.code]) throw new AppError('server', enrollmentErrors[payload.code]);
          if (['SCHOOL_REAUTHENTICATION_REQUIRED', 'SCHOOL_SESSION_REJECTED', 'SECOND_CLASSROOM_UNAUTHORIZED'].includes(payload?.code)) throw new AppError('expired', undefined, payload.code);
          if (payload?.code === 'SECOND_CLASSROOM_NOT_BOUND') throw new AppError('binding');
          if (['SEMESTER_SELECTION_REQUIRED', 'PROJECT_SELECTION_REQUIRED'].includes(payload?.code)) throw new AppError('selection');
          if (payload?.code === 'EXAMS_CURRENT_TERM_ONLY') throw new AppError('selection', '教务只提供本学期考试，请刷新学期信息。');
          if (payload?.code === 'CURRENT_TERM_UNAVAILABLE') throw new AppError('server', '当前学期校历未就绪，请查看同步状态。', payload.code);
          if (payload?.code === 'DRAFT_CONFLICTS_CHANGED') throw new AppError('server', '课表已变化，请重新预览并确认冲突。');
          if (payload?.code === 'DRAFT_CANCELLED') throw new AppError('server', '这份草稿已取消。');
          if (payload?.code === 'DRAFT_NOT_CANCELLABLE') throw new AppError('server', '草稿可能已确认，请查看 AI 加课记录。');
          if (payload?.code === 'COURSE_OPERATION_EXPIRED') throw new AppError('server', '确认清单已过期，请在对话中重新发起操作。');
          if (payload?.code === 'COURSE_OPERATION_CHANGED') throw new AppError('server', '课程已变化，请重新获取清单。');
          if (payload?.code === 'DRAFT_EXPIRED') throw new AppError('server', '草稿已过期，请重新预览。');
          if (payload?.code === 'DATE_OUTSIDE_CURRENT_TERM') throw new AppError('server', '日期不在当前学期内。');
          if (payload?.code === 'DRAFT_TERM_CHANGED') throw new AppError('server', '学期已变化，请核对周次后重新预览。');
          if (payload?.code === 'DUPLICATE_COURSE') throw new AppError('server', '已有相同课程安排，请核对后重新预览。');
          if (payload?.code === 'COURSE_CONFLICT') throw new AppError('server', '课程时间冲突，请先核对。');
        }
        if (response.status === 401) {
          if (url === java + 'auth/me' || url.startsWith(java + 'academic/') || url.startsWith(java + 'classrooms/')) {
            const payload = await response.json().catch(() => null);
            if (payload?.code === 'INVALID_TOKEN') throw new AppError('authentication', undefined, 'INVALID_TOKEN');
            if (payload?.code === 'SCHOOL_SESSION_REJECTED') throw new AppError('expired', undefined, payload.code);
          }
          throw new AppError('authentication');
        }
        if (response.status === 403) throw new AppError('forbidden');
        if (response.status === 429) throw new AppError('rate_limited');
        if (response.status === 404) throw new AppError('missing');
        if (response.status === 503 && url.includes('/manual-courses/batch-drafts/')) {
          const failure = await response.json().catch(() => null);
          if (failure?.code === 'STORAGE_UNAVAILABLE') throw new AppError('server', '课表数据库暂时不可用，草稿已保留。请重试确认。');
        }
        if (personal && response.status === 502 && /\/second-classroom\/activities\/\d+\/(?:enroll|cancel)$/.test(url)) {
          const failure = await response.json().catch(() => null);
          if (failure?.code === 'SECOND_CLASSROOM_BUSINESS') {
            const msg = typeof failure.message === 'string' && !failure.message.startsWith('Second classroom')
              ? failure.message.trim()
              : '';
            throw new AppError('server', msg ? `二课平台拒绝了本次请求：${msg}` : '二课平台拒绝了本次报名或取消申请（可能不在允许操作的时间窗口内）。');
          }
        }
        if (response.status === 504) throw new AppError('timeout');
        throw new AppError('server');
      }
      if (response.status === 204) {
        if (url.endsWith('/cpdaily/session')) platformChanged?.();
        return schema.parse(null);
      }
      let payload: unknown;
      try { payload = await response.json(); } catch { throw new AppError('response'); }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) throw new AppError('response');
      if (method === 'POST' && url.includes('/cpdaily/session') && payload && typeof payload === 'object'
        && 'connected' in payload && payload.connected === true) platformChanged?.();
      return parsed.data;
    } catch (error) {
      if (signal?.aborted) throw new AppError('cancelled');
      if (expired) throw new AppError(delivery ? 'chat_interrupted' : 'timeout');
      if (error instanceof AppError) throw error;
      throw new AppError(delivery ? 'chat_interrupted' : 'network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  function renew(platform: PasswordPlatform, stamp: CampusReauth['stamp']) {
    const current = owner;
    return automatic[platform].renew(current, stamp, async (password, signal) => {
      if (!current || current !== owner || current.accessToken !== session) throw new AppError('cancelled');
      if (platform === 'CPDAILY') {
        await send(java + 'cpdaily/session', wire.cpdailySession, 50_000, signal, { password }, true);
      } else {
        const result = await send(java + 'auth/login', wire.login, 30_000, signal,
          { studentId: current.user.studentId, password }, true);
        if (result.accessToken !== current.accessToken || result.user.id !== current.user.id ||
            result.user.studentId !== current.user.studentId) {
          throw new AppError('authentication', '账号信息发生变化，请重新登录青途。', 'IDENTITY_MISMATCH');
        }
        platformChanged?.();
      }
    });
  }

  /** Refresh once on an explicit school rejection. Only repeat a read, never a submitted operation. */
  async function request<T>(
    url: string, schema: z.ZodType<T>, timeout: number, signal?: AbortSignal, body?: object,
    personal = false, method = body ? 'POST' : 'GET', delivery?: ChatDelivery, progress?: (percent: number) => void,
  ): Promise<T> {
    const platform = !personal ? undefined : url.startsWith(java + 'cpdaily/') ? 'CPDAILY'
      : url.startsWith(java + 'academic/') || url.startsWith(java + 'classrooms/') ? 'ACADEMIC' : undefined;
    const current = owner;
    const stamp = platform && automatic[platform].stamp;
    const perform = () => progress && body ? uploadImage(url, schema, body, signal, progress, timeout)
      : send(url, schema, timeout, signal, body, personal, method, delivery);
    try {
      return await perform();
    } catch (error) {
      if (!(error instanceof AppError) || (error.kind !== 'expired' && error.kind !== 'binding')) throw error;
      if (current !== owner || signal?.aborted) throw new AppError('cancelled');
      const expired = platform === 'CPDAILY' ? error.code === 'CPDAILY_SESSION_REQUIRED'
        : error.code === 'SCHOOL_REAUTHENTICATION_REQUIRED' || error.code === 'SCHOOL_SESSION_REJECTED';
      if (platform && stamp && expired && method !== 'DELETE' && (method === 'GET' || !url.startsWith(java + 'cpdaily/session'))
          && await renew(platform, stamp)) {
        if (signal?.aborted || current !== owner || stamp.version !== automatic[platform].stamp.version) {
          throw new AppError('cancelled');
        }
        if (method === 'GET' || url === java + 'cpdaily/approve-flow') return perform();
        throw new AppError('server', '已恢复授权，未自动重试本次操作。请先核对记录，再重新预览或确认。', error.code);
      }
      platformChanged?.();
      throw error;
    }
  }

  function projects(signal?: AbortSignal) {
    // A rejected project read may require a second school request to validate the token (gateway limit 22s).
    return request(java + 'academic/projects', z.array(z.string()), 23_000, signal, undefined, true);
  }

  async function academicSessionStatus(signal?: AbortSignal) {
    const current = owner;
    try {
      return await request(java + 'academic/session', wire.academicSession, 18_000, signal, undefined, true);
    } catch (error) {
      // A previous gateway only allows DELETE on /academic/session. Keep the existing authenticated read there.
      if (!(error instanceof AppError) || error.code !== 'ACADEMIC_CHECK_UNAVAILABLE') throw error;
      if (current !== owner || signal?.aborted) throw new AppError('cancelled');
      await projects(signal);
      return { connected: true } as const;
    }
  }

  async function cpdailySessionStatus(signal?: AbortSignal) {
    const current = owner;
    const stamp = automatic.CPDAILY.stamp;
    const status = await cpdaily('session', wire.cpdailySessionStatus, signal);
    if (status.connected || !current || signal?.aborted || current !== owner || !await renew('CPDAILY', stamp)) return status;
    if (current !== owner || stamp.version !== automatic.CPDAILY.stamp.version) throw new AppError('cancelled');
    return cpdaily('session', wire.cpdailySessionStatus, signal);
  }

  function cpdaily<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal, body?: object, timeout = 21_000) {
    return request(addresses.java + '/api/v1/cpdaily/' + path, schema, timeout, signal, body, true);
  }

  return {
    onPlatformChanged(listener: () => void) {
      platformChanged = listener;
      return () => { if (platformChanged === listener) platformChanged = undefined; };
    },
    cpdailySessionStatus,
    async cpdailyLogin(password: string, signal?: AbortSignal, remember = false) {
      const current = owner;
      const verify = remember && !!current && automatic.CPDAILY.available;
      const result = await automatic.CPDAILY.manual(() =>
        cpdaily('session', wire.cpdailySession, signal, verify ? { password, verifyPassword: true } : { password }, 50_000));
      if (current !== owner) throw new AppError('cancelled');
      await automatic.CPDAILY.save(current, verify && result.passwordVerified ? password : undefined);
      if (verify && !result.passwordVerified) device?.notify('已连接今日校园，但服务端未确认密码，本次未开启自动登录。');
      return result;
    },
    cpdailyStartQr(signal?: AbortSignal) {
      return cpdaily('session/qrcode', wire.cpdailyQrStart, signal, {}, 25_000);
    },
    async cpdailyPollQr(qrId: string, signal?: AbortSignal) {
      const current = owner;
      const result = await cpdaily('session/qrcode/' + encodeURIComponent(qrId), wire.cpdailyQrStatus, signal, {}, 12_000);
      if (result.connected && current === owner) await automatic.CPDAILY.save();
      return result;
    },
    cpdailyDisconnect(signal?: AbortSignal) {
      void automatic.CPDAILY.save();
      return request(addresses.java + '/api/v1/cpdaily/session', z.null(), timeouts.java, signal, undefined, true, 'DELETE');
    },
    cpdailyLeaves(page: number, signal?: AbortSignal) {
      return cpdaily('leaves?page=' + page, wire.cpdailyLeavePage, signal);
    },
    cpdailyUnreportedLeaves(signal?: AbortSignal) {
      return cpdaily('leaves/unreported', wire.cpdailyUnreported, signal);
    },
    cpdailyLeaveDetail(id: string, signal?: AbortSignal) {
      return cpdaily('leaves/' + encodeURIComponent(id), wire.cpdailyLeaveDetail, signal);
    },
    async cpdailyWithdrawLeave(id: string, signal?: AbortSignal) {
      const receipt = await cpdaily('leaves/' + encodeURIComponent(id) + '/withdraw',
        wire.cpdailyActionReceipt, signal, { confirmed: true });
      if (receipt.id !== id || receipt.status !== 'WITHDRAWN') {
        throw cpdailyFailure(502, 'CPDAILY_WRITE_UNKNOWN');
      }
      return receipt;
    },
    cpdailyReportLeave(id: string, input: PhonePosition, signal?: AbortSignal) {
      return cpdaily('leaves/' + encodeURIComponent(id) + '/report', wire.cpdailyActionReceipt, signal, {
        ...input, location: '手机实时定位', confirmed: true,
      }, 30_000);
    },
    cpdailyLeaveTypes(signal?: AbortSignal) {
      return cpdaily('leave-types', wire.cpdailyLeaveTypes, signal);
    },
    cpdailyLeaveFormRules(type: number, signal?: AbortSignal) {
      return cpdaily('leave-form-rules?type=' + type, wire.cpdailyLeaveFormRules, signal);
    },
    cpdailyApproveFlow(input: { type: number; start: string; end: string }, signal?: AbortSignal) {
      return cpdaily('approve-flow', wire.cpdailyApproveFlow, signal, input, 20_000);
    },
    cpdailyCcCandidates(role: 'teacher' | 'student', keyword = '', signal?: AbortSignal) {
      const q = new URLSearchParams({ role, keyword });
      return cpdaily('cc-candidates?' + q, wire.cpdailyCcList, signal);
    },
    cpdailyUploadAttachment(base64: string, mimeType: 'image/jpeg' | 'image/png', target: 'leave' | wire.CpdailyChannel = 'leave',
      signal?: AbortSignal, progress?: (percent: number) => void) {
      return request(java + 'cpdaily/attachments', wire.cpdailyUploadReceipt, progress ? 45_000 : 40_000,
        signal, { base64, mimeType, target }, true, 'POST', undefined, progress);
    },
    cpdailyLeavePreview(input: wire.CpdailyLeaveInput, signal?: AbortSignal) {
      return cpdaily('leave-preview', wire.cpdailyPreview, signal, input, 38_000);
    },
    cpdailyLeaveConfirm(id: string, approverId: string, signal?: AbortSignal, disclaimerAccepted = false) {
      return cpdaily('leave-confirm', wire.cpdailyReceipt, signal, { id, approverId, confirmed: true, disclaimerAccepted }, 38_000);
    },
    cpdailyToday(signal?: AbortSignal) {
      return cpdaily('checkins', wire.cpdailyToday, signal);
    },
    cpdailyCheckinHistory(channel: wire.CpdailyChannel, month: string, signal?: AbortSignal) {
      return cpdaily('checkins/' + channel + '/history?month=' + encodeURIComponent(month), wire.cpdailyTaskList, signal);
    },
    cpdailyCheckinSummary(channel: wire.CpdailyChannel, month: string, signal?: AbortSignal) {
      return cpdaily('checkins/' + channel + '/summary?month=' + encodeURIComponent(month), wire.cpdailyCheckinSummary, signal);
    },
    cpdailyCheckinDetail(channel: wire.CpdailyChannel, id: string, instance: string, signal?: AbortSignal) {
      return cpdaily('checkins/' + channel + '/' + encodeURIComponent(id) + '/' + encodeURIComponent(instance),
        wire.cpdailyCheckinDetail, signal);
    },
    async cpdailySubmitCheckin(channel: wire.CpdailyChannel, id: string, instance: string,
      input: PhonePosition & { photoUrl?: string; abnormalReason?: string }, signal?: AbortSignal) {
      try {
        const receipt = await cpdaily('checkins/' + channel + '/' + encodeURIComponent(id) + '/' + encodeURIComponent(instance) + '/submit',
          wire.cpdailyActionReceipt, signal, { ...input, position: '手机实时定位', confirmed: true }, 30_000);
        if (receipt.instanceId !== instance || receipt.status !== 'SIGNED') throw new AppError('response');
        return receipt;
      } catch (error) {
        if (error instanceof AppError && (['network', 'timeout', 'response'].includes(error.kind)
          || error.code === 'CPDAILY_WRITE_UNKNOWN' || (error.kind === 'server' && !error.code))) {
          throw new AppError('server', '签到结果暂未确认，请先刷新签到状态，避免重复提交。', 'CPDAILY_WRITE_UNKNOWN');
        }
        throw error;
      }
    },
    /** Read the HTTPS Beta feed without sending the campus session. */
    async latestBetaUpdate(currentVersion: number, signal?: AbortSignal) {
      if (new URL(addresses.java).protocol !== 'https:' || !Number.isSafeInteger(currentVersion) || currentVersion < 1) throw new AppError('config');
      try {
        const metadata = await request(new URL('/updates/beta/latest.json', addresses.java).href,
          wire.betaUpdate, timeouts.java, signal);
        return metadata.versionCode > currentVersion ? metadata : null;
      } catch (error) {
        if (error instanceof AppError && error.kind === 'missing') return null;
        throw error;
      }
    },
    /** Pass only optional gateway authorization to the fixed-origin Android installer. */
    applyBetaUpdate(update: wire.BetaUpdate, install: (code: number, size: number, digest: string,
      header: string) => Promise<'INSTALLER' | 'PERMISSION' | 'READY'>) {
      if (new URL(addresses.java).protocol !== 'https:') throw new AppError('config');
      const metadata = wire.betaUpdate.parse(update);
      return install(metadata.versionCode, metadata.size, metadata.sha256, authorization ?? '');
    },
    /** Device storage scope for the fixed Java origin. */
    sessionStorageKey,
    supportsAutoLogin: automatic.ACADEMIC.available,
    autoLoginEnabled(platform: PasswordPlatform) { return automatic[platform].enabled(owner); },
    forgetPassword(platform: PasswordPlatform) { return automatic[platform].save(); },
    forgetPasswords,
    /** Replaces the in-memory opaque application session, never the gateway or school credentials. */
    setSession(token: string | null, user?: Identity['user']) {
      if (session !== token || owner?.user.id !== user?.id) {
        automatic.ACADEMIC.reset();
        automatic.CPDAILY.reset();
      }
      session = token;
      owner = token && user ? { accessToken: token, user } : undefined;
    },
    /** Sends authorization to the fixed Java login route and returns the application's session. */
    async login(studentId: string, password: string, signal?: AbortSignal, remember = false) {
      const current = session;
      const result = await automatic.ACADEMIC.manual(async () => {
        const verified = await request(java + 'auth/login', wire.login, 30_000, signal, { studentId, password }, true);
        if (signal?.aborted || current !== session) throw new AppError('cancelled');
        if (verified.user.studentId !== studentId || (current && (current !== verified.accessToken || owner && verified.user.id !== owner.user.id))) {
          throw new AppError('authentication', '教务账号与当前青途身份不一致。', 'IDENTITY_MISMATCH');
        }
        return verified;
      });
      await Promise.all([!current && automatic.CPDAILY.save(), automatic.ACADEMIC.save(result, remember ? password : undefined)]);
      return result;
    },
    /** Revokes the app session server-side. The caller clears private UI state locally. */
    logout() {
      void forgetPasswords();
      return request(java + 'auth/logout', z.object({ loggedOut: z.literal(true) }), timeouts.java, undefined, {}, true);
    },
    me(signal?: AbortSignal) { return request(addresses.java + '/api/v1/auth/me', wire.user, timeouts.java, signal, undefined, true); },
    secondProfile(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/second-classroom/me', wire.secondProfile, timeouts.java, signal, undefined, true);
    },
    async integrations(signal?: AbortSignal) {
      const current = owner;
      const academic = automatic.ACADEMIC.stamp, daily = automatic.CPDAILY.stamp;
      const load = () => request(java + 'integrations/status', wire.integrations, timeouts.java, signal, undefined, true);
      const status = await load();
      if (!current || current !== owner || signal?.aborted) return status;
      // Do not let failure of one campus service hide the other two.
      const restored = await Promise.all([
        ['SESSION_EXPIRED', 'AUTH_REQUIRED'].includes(status.academic.status) && renew('ACADEMIC', academic).catch(() => false),
        status.cpdaily?.status === 'NOT_BOUND' && renew('CPDAILY', daily).catch(() => false),
      ]);
      if (current !== owner || signal?.aborted) throw new AppError('cancelled');
      return restored.some(Boolean) ? load() : status;
    },
    projects,
    academicSessionStatus,
    /** Explicit account action only. Reuse the device-bound login without disconnecting the existing session. */
    reconnectAcademic() { return renew('ACADEMIC', automatic.ACADEMIC.stamp); },
    semesters(project?: string, signal?: AbortSignal) {
      const suffix = project ? '?' + new URLSearchParams({ bizTypeId: project }) : '';
      return request(addresses.java + '/api/v1/academic/semesters' + suffix, wire.semesters, timeouts.java, signal, undefined, true);
    },
    /** Retrieve the authenticated student's official cumulative and term summaries. */
    gradeOverview(signal?: AbortSignal, project?: string) {
      const suffix = project ? '?' + new URLSearchParams({ bizTypeId: project }) : '';
      return request(addresses.java + '/api/v1/academic/grades/me/overview' + suffix, wire.gradeOverview, timeouts.java, signal, undefined, true);
    },
    /** Read the official records within this identity's selected school semester. */
    examSchedule(semester: string, project?: string, refresh = false, signal?: AbortSignal) {
      const params = new URLSearchParams({ semesterId: semester });
      if (project) params.set('bizTypeId', project);
      if (refresh) params.set('refresh', 'true');
      return request(addresses.java + '/api/v1/academic/exams/me?' + params, wire.examSchedule,
        timeouts.java, signal, undefined, true).then(result => {
        if (result.semesterId !== semester) throw new AppError('response');
        return result;
      });
    },
    /** Retrieve grades for one authenticated student's selected semester. */
    semesterGrades(semester: string, signal?: AbortSignal, project?: string) {
      const suffix = project ? '?' + new URLSearchParams({ bizTypeId: project }) : '';
      return request(addresses.java + '/api/v1/academic/grades/me/semesters/' + encodeURIComponent(semester) + suffix,
        wire.semesterGrades, timeouts.java, signal, undefined, true);
    },
    /** Confirm once, then independently verify every expected occurrence in the timetable. */
    async confirmBatch(draft: wire.BatchDraft, allowConflict: boolean, signal?: AbortSignal) {
      const receipt = await request(addresses.java + '/api/v1/academic/schedule/manual-courses/batch-drafts/' + draft.id + '/confirm',
        z.object({ id: z.uuid(), semesterId: z.string(), courseIds: z.array(z.uuid()) }), timeouts.java, signal, { allowConflict }, true);
      if (receipt.id !== draft.id || receipt.semesterId !== draft.semesterId || receipt.courseIds.length !== draft.groups.length
        || new Set(receipt.courseIds).size !== receipt.courseIds.length) throw new AppError('response');
      const dates = [...new Set(draft.groups.flatMap(group => group.dates))].sort();
      const windows: { start: string; end: string }[] = [];
      for (const date of dates) {
        const last = windows.at(-1);
        if (last && Date.parse(date) - Date.parse(last.start) <= 30 * 86_400_000) last.end = date;
        else windows.push({ start: date, end: date });
      }
      const schedules = await Promise.all(windows.map(({ start, end }) => this.timetable(start, end, receipt.semesterId, signal)));
      const occurrences = schedules.flatMap(schedule => schedule.courses);
      const verified = draft.groups.every((group, index) => group.dates.every(date => occurrences.some(row =>
        row.manualCourseId === receipt.courseIds[index] && row.course.date === date && row.source === group.source &&
        row.course.courseName === group.course.name && row.course.semesterId === draft.semesterId &&
        row.course.startTime.slice(0, 5) === group.course.startTime.slice(0, 5) &&
        row.course.endTime.slice(0, 5) === group.course.endTime.slice(0, 5))));
      if (!verified) throw new AppError('server', '已收到课表写入回执，暂时无法核实所有课次。可以重试核验。');
      return dates[0];
    },
    /**
     * Submit explicit confirmation for the exact reviewed operation.
     * @param operation The Java preview containing the UUID and expected kind.
     * @returns Its committed receipt or an error if the result cannot be verified.
     */
    async confirmCourseOperation(operation: wire.CourseOperation, ids?: string[]) {
      const id = z.uuid().parse(operation.id);
      const receipt = await request(addresses.java + '/api/v1/academic/schedule/manual-courses/assistant/operations/' + id + (ids ? '/confirm-selection' : '/confirm'),
        wire.courseOperationReceipt, timeouts.java, undefined, ids ? { ids } : {}, true);
      if (receipt.id !== id || receipt.kind !== operation.kind) throw new AppError('response');
      return receipt;
    },
    /** Prepare restoration of exactly the AI courses from a committed removal. */
    async previewRestore(ids: string[]) {
      const preview = await request(addresses.java + '/api/v1/academic/schedule/manual-courses/assistant/operations',
        wire.courseOperation, timeouts.java, undefined, { kind: 'RESTORE', scope: 'SELECTED', ids }, true);
      if (preview.kind !== 'RESTORE' || preview.courses.length !== ids.length || preview.courses.some(row => !ids.includes(row.id))) {
        throw new AppError('response');
      }
      return preview;
    },
    /** Reads the current student's persisted AI course audit history. */
    assistantCourses(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/academic/schedule/manual-courses/assistant?includeRevoked=true',
        z.array(wire.assistantCourse), timeouts.java, signal, undefined, true);
    },
    /** Revokes only an owned AI course, then verifies that all its occurrences disappeared. */
    async revokeAssistant(id: string, dates: string[], signal?: AbortSignal) {
      const uuid = z.uuid().parse(id);
      const result = await request(addresses.java + '/api/v1/academic/schedule/manual-courses/assistant/' + uuid + '/revoke',
        z.object({ id: z.uuid(), semesterId: z.string(), revokedAt: z.string() }), timeouts.java, signal, {}, true);
      const row = (await this.assistantCourses(signal)).find(entry => entry.id === uuid);
      if (result.id !== uuid || !row?.revokedAt || row.dates.length) throw new AppError('server', '撤销回执已收到，暂时无法核实课表结果。');
      return dates[0];
    },
    /** Loads one evaluated upstream page and category labels observed on that page. */
    browseActivities(filters: { page: number; search: string; organization: string; start: string; end: string;
      category: string; categoryId?: string; sortType?: string; status: wire.BrowseStatus }, signal?: AbortSignal) {
      const params = new URLSearchParams({ page: String(filters.page), status: filters.status });
      for (const key of ['search', 'organization', 'start', 'end', 'category'] as const) {
        if (filters[key]) params.set(key, filters[key]);
      }
      if (filters.categoryId) params.set('categoryId', filters.categoryId);
      if (filters.sortType) params.set('sortType', filters.sortType);
      return request(addresses.java + '/api/v1/second-classroom/activities/browse?' + params,
        wire.activityBrowse, 15_000, signal, undefined, true).then(result => {
        if (result.query.queryStatus === 'FAILED') throw new AppError('server', '学校平台暂时无法读取。');
        return result;
      });
    },
    activityChoices(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/second-classroom/activities?section=choices',
        wire.activityChoices, timeouts.java, signal, undefined, true);
    },
    timetable(start: string, end: string, semester?: string, signal?: AbortSignal) {
      const params = new URLSearchParams({ start, end });
      if (semester) params.set('semesterId', semester);
      return request(addresses.java + '/api/v1/academic/timetable?' + params, wire.timetable, timeouts.java, signal, undefined, true);
    },
    course(id: string, signal?: AbortSignal) {
      if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new AppError('missing');
      return request(addresses.java + '/api/v1/academic/timetable/' + id, wire.occurrence, timeouts.java, signal, undefined, true);
    },
    syncState(signal?: AbortSignal) { return request(addresses.java + '/api/v1/academic/schedule/sync-status', wire.syncState, timeouts.java, signal, undefined, true); },
    synchronize(signal?: AbortSignal) { return request(addresses.java + '/api/v1/academic/schedule/current/sync', wire.syncState, timeouts.java, signal, {}, true); },
    draftCourse(course: wire.CourseInput) {
      return request(addresses.java + '/api/v1/academic/schedule/manual-courses/drafts', wire.courseDraft, timeouts.java, undefined, course, true);
    },
    confirmCourse(id: string, allowConflict: boolean) {
      const draft = z.uuid().parse(id);
      return request(addresses.java + `/api/v1/academic/schedule/manual-courses/drafts/${draft}/confirm`, z.object({ id: z.uuid() }),
        timeouts.java, undefined, { allowConflict }, true);
    },
    deleteManualCourse(id: string) {
      const manual = z.uuid().parse(id);
      return request(addresses.java + `/api/v1/academic/schedule/manual-courses/${manual}`, z.null(), timeouts.java, undefined, undefined, true, 'DELETE');
    },
    disconnectAcademic() {
      void automatic.ACADEMIC.save();
      return request(java + 'academic/session', z.null(), timeouts.java, undefined, undefined, true, 'DELETE');
    },
    linkSecond(studentCode: string, password: string, signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/second-classroom/auth/login', z.object({ authenticated: z.literal(true) }), 25_000,
        signal, { studentCode, password }, true);
    },
    /** Request a transient, current-owner browser session after an explicit open action.
     * @param signal Cancellation when the browser closes. @returns Verified official storage; never persists it.
     */
    secondWebSession(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/second-classroom/auth/web-session', wire.secondWebSession,
        12_000, signal, { confirmed: true }, true);
    },
    disconnectSecond() { return request(addresses.java + '/api/v1/second-classroom/auth/session', z.null(), timeouts.java, undefined, undefined, true, 'DELETE'); },
    activities(filters: { keyword?: string; category?: string; date?: string; page: number }, signal?: AbortSignal) {
      const params = new URLSearchParams({ pageNum: String(filters.page), pageSize: '10', search: filters.keyword ?? '' });
      if (filters.category) params.set('classifyId', filters.category);
      if (filters.date) params.set('activityTime', String(Date.parse(`${filters.date}T00:00:00+08:00`)));
      return request(addresses.java + '/api/v1/second-classroom/activities?' + params, wire.activities, timeouts.java, signal, undefined, true);
    },
    myActivities(category: string, page: number, signal?: AbortSignal, pageSize = 10) {
      const params = new URLSearchParams({ category, pageNum: String(page), pageSize: String(pageSize) });
      return request(addresses.java + '/api/v1/second-classroom/my-activities?' + params, wire.myActivities, timeouts.java, signal, undefined, true);
    },
    transcript(signal?: AbortSignal) { return request(addresses.java + '/api/v1/second-classroom/transcript', wire.transcript, timeouts.java, signal, undefined, true); },
    activity(id: string, signal?: AbortSignal) {
      if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new AppError('missing');
      return request(addresses.java + '/api/v1/second-classroom/activities/' + id, wire.activity, timeouts.java, signal, undefined, true);
    },
    async activitySection(id: string, section: 'notices' | 'materials', signal?: AbortSignal) {
      if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new AppError('missing');
      const result = await request(addresses.java + '/api/v1/second-classroom/activities/' + id + '?section=' + section,
        wire.activitySection, timeouts.java, signal, undefined, true);
      if (result.section !== section) throw new AppError('response');
      return result;
    },
    participant(id: string, signal?: AbortSignal) {
      if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new AppError('missing');
      return request(addresses.java + '/api/v1/second-classroom/activities/' + id + '/participant', z.record(z.string(), z.unknown()), timeouts.java, signal, undefined, true);
    },
    /** Check id's current eligibility; signal cancels this read. Returns verified preflight or throws. */
    async enrollmentPreflight(id: string, signal?: AbortSignal) {
      if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new AppError('missing');
      const data = await request(addresses.java + '/api/v1/second-classroom/activities/' + id + '/preflight',
        wire.enrollmentPreflight, timeouts.java, signal, undefined, true);
      if (data.activity.id !== id) throw new AppError('response');
      return data;
    },
    /** Submit id once with requestId after the UI confirmation; returns acknowledgement, never inferred approval. */
    enrollActivity(id: string, requestId: string) {
      if (!/^[1-9][0-9]{0,18}$/.test(id) || !z.uuid().safeParse(requestId).success) throw new AppError('response');
      return request(addresses.java + '/api/v1/second-classroom/activities/' + id + '/enroll',
        wire.enrollmentResult, timeouts.java, undefined, { requestId, confirmed: true, personMaterial: [] }, true);
    },
    /** Submit a cancellation application once with explicit user reason; returns acknowledgement, never audit completion. */
    cancelActivity(id: string, requestId: string, applyInfo: string) {
      const reason = applyInfo.trim();
      if (!/^[1-9][0-9]{0,18}$/.test(id) || !z.uuid().safeParse(requestId).success || !reason || reason.length > 500) {
        throw new AppError('response');
      }
      return request(addresses.java + '/api/v1/second-classroom/activities/' + id + '/cancel',
        wire.enrollmentResult, timeouts.java, undefined, { requestId, confirmed: true, applyInfo: reason }, true);
    },
    /** Read the teaching unit list used by the college filter. */
    memories(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/memories', z.array(wire.memory), timeouts.java, signal, undefined, true);
    },
    /** Save an explicitly edited preference input for the current account; return its durable ID. */
    saveMemory(input: { memoryType: string; memoryKey: string; memoryValue: string[]; expiresAt?: string | null }) {
      return request(addresses.java + '/api/v1/memories', z.object({ memoryId: z.uuid() }), timeouts.java,
        undefined, { ...input, confirmed: true }, true);
    },
    /** Delete the confirmed owned id, or all owned rows when id is null; return the server acknowledgement. */
    deleteMemory(id: string | null) {
      if (id !== null) z.uuid().parse(id);
      return request(addresses.java + '/api/v1/memories' + (id ? '/' + id : ''),
        z.object({ deleted: z.union([z.boolean(), z.number().int().nonnegative()]) }), timeouts.java,
        undefined, { confirmed: true }, true, 'DELETE');
    },
    /** Read the teaching unit list used by the college filter. */
    colleges(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/colleges', z.array(wire.college), timeouts.java, signal);
    },
    /** Load the university's maintained public service directory. */
    services(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/campus/services', wire.campusServices, timeouts.java, signal);
    },
    /** List buildings visible with the current personal academic authorization. */
    campuses(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/classrooms/campuses', wire.campusDirectory, timeouts.java, signal, undefined, true);
    },
    /** Read verified free periods for one selected building and school calendar date. */
    classrooms(buildingId: string, date: string, signal?: AbortSignal) {
      const query = new URLSearchParams({ buildingId, date });
      return request(addresses.java + '/api/v1/classrooms/availability?' + query, wire.classroomAvailability, timeouts.java, signal, undefined, true);
    },
    /** Read the current student's recursive training plan. */
    plan(signal?: AbortSignal) {
      return request(addresses.java + '/api/v1/academic/plan/me', wire.academicPlan, timeouts.java, signal, undefined, true);
    },
    /** Read details for a course whose membership is checked by Java. */
    planDetail(id: string, signal?: AbortSignal) {
      if (!/^[1-9]\d{0,18}$/.test(id)) throw new AppError('missing');
      return request(addresses.java + '/api/v1/academic/plan/courses/' + id + '/detail', wire.planSections, timeouts.java, signal, undefined, true);
    },
    /** Read coverage independently from matching notices so NO_SOURCE is distinguishable. */
    async coverage(collegeId: number | null, signal?: AbortSignal): Promise<wire.Coverage> {
      const search = collegeId === null ? '' : '?collegeId=' + collegeId;
      const result = await request(addresses.java + '/api/v1/notices/coverage' + search, wire.coverage, timeouts.java, signal);
      if ((result.college?.id ?? null) !== collegeId
        || (result.configurationStatus === 'NO_SOURCE') !== (result.sources.length === 0)) throw new AppError('response');
      return result;
    },
    /** Search a single zero-based Java page using the selected literal keyword and teaching unit. */
    async notices(filters: Filters, page: number, size: number, signal?: AbortSignal): Promise<wire.Page> {
      const search = new URLSearchParams({ page: String(page), size: String(size) });
      if (filters.collegeId !== null) search.set('collegeId', String(filters.collegeId));
      if (filters.keyword) search.set('keyword', filters.keyword);
      for (const key of ['sourceCode', 'category', 'startDate', 'endDate'] as const) {
        const value = filters[key];
        if (value) search.set(key, value);
      }
      const result = await request(addresses.java + '/api/v1/notices?' + search, wire.page, timeouts.java, signal);
      if (result.page !== page || result.size !== size || result.items.length > size
        || (filters.collegeId !== null && result.items.some(item => item.collegeId !== filters.collegeId))) {
        throw new AppError('response');
      }
      return result;
    },
    /** Read the authoritative announcement and verify its identifier. */
    async detail(id: number, signal?: AbortSignal): Promise<wire.Detail> {
      if (!Number.isSafeInteger(id) || id < 1) throw new AppError('missing');
      const result = await request(addresses.java + '/api/v1/notices/' + id, wire.detail, timeouts.java, signal);
      if (result.id !== id) throw new AppError('response');
      return result;
    },
    /** Submit a question to the fixed Agent route and preserve semantic clarification statuses. */
    async ask(question: string, sessionId: string, signal?: AbortSignal, image?: string,
      progress?: (percent: number) => void, draftTime?: wire.DraftTimePatch, draftAction?: wire.DraftAction,
      delivery?: ChatDelivery): Promise<wire.Chat> {
      const current = owner;
      const askText = () => request(addresses.agent + '/api/v1/agent/chat', wire.chat, delivery ? 68_000 : timeouts.agent, signal,
          { question, session_id: sessionId, draft_time: draftTime, draft_action: draftAction }, true, 'POST', delivery);
      let result = image ? await uploadImage(addresses.agent + '/api/v1/agent/chat/image', wire.chat,
        { question, session_id: sessionId, image }, signal, progress) : await askText();
      const required = result.authorization_required;
      if (current && current === owner && !signal?.aborted && (required === 'CPDAILY' || required === 'ACADEMIC')
          && await automatic[required].enabled(current)) {
        // A chat suggestion alone cannot trigger a password submission. Verify with Java first.
        if (current !== owner || signal?.aborted) throw new AppError('cancelled');
        const connected = required === 'CPDAILY'
          ? await cpdailySessionStatus(signal).then(status => status.connected, () => false)
          : await academicSessionStatus(signal).then(() => true, () => false);
        if (current !== owner || signal?.aborted) throw new AppError('cancelled');
        if (connected) {
          const readOnly = required === 'CPDAILY'
            ? result.outcome === 'ACTION' && ['RECORDS', 'CHECKIN', 'REPORT'].includes(result.leave_action?.kind ?? '')
            : result.outcome === 'CLARIFY' && result.composition === 'DATA_ONLY' && result.tool_status === 'SESSION_EXPIRED';
          if (readOnly && !image && !draftAction && !draftTime && !result.course_task && !result.course_action
              && !result.course_draft && !result.course_operation && !result.course_changed_on) {
            result = await askText();
          } else {
            result = { ...result, authorization_required: null, answer: '平台授权已恢复。请核对当前记录后重新发起操作，本次没有自动重试。' };
          }
        }
      }
      const citations = new Map(result.citations.map(reference => [reference.notice_id, reference]));
      const ids = new Set(result.notices.map(item => item.id));
      const publicUrls = new Set(result.public_sources.map(source => source.url));
      if (citations.size !== result.citations.length || ids.size !== result.notices.length || ids.size !== citations.size
        || (result.outcome === 'MATCHES') !== (ids.size + result.campus_cards.length + publicUrls.size > 0)
        || publicUrls.size !== result.public_sources.length
        || result.public_sources.some(source => !externalUrl(source.url, source.kind === 'OFFICIAL_WEB'))
        || result.notices.some(item => {
          const citation = citations.get(item.id);
          return !citation || citation.title !== item.title || citation.source_url !== item.source_url
            || !externalUrl(item.source_url, true);
        })) throw new AppError('response');
      return result;
    },
  };
}

export type CampusApi = ReturnType<typeof createApi>;

/** Read the initial page only when Java confirms a configured source. */
export async function initialNotices(api: CampusApi, filters: Filters, size: number, signal: AbortSignal) {
  const coverage = await api.coverage(filters.collegeId, signal);
  const page = coverage.configurationStatus === 'NO_SOURCE' ? null : await api.notices(filters, 0, size, signal);
  return { coverage, page };
}

/** Merge overlapping Java pages without producing duplicate notice cards. */
export function mergeNotices(items: wire.Notice[], incoming: wire.Notice[]): wire.Notice[] {
  const index = new Map(items.map(item => [item.id, item]));
  for (const item of incoming) index.set(item.id, item);
  return [...index.values()];
}

/** Display a safe typed error message with a generic fallback for unexpected errors. */
export function errorMessage(error: unknown) {
  return error instanceof AppError ? error.message : '暂时无法完成操作，请重试。';
}

/** Keep narrative paragraphs while displaying duplicate citation rows as native cards. */
export function answerNarrative(answer: string, ids: ReadonlySet<number>): string {
  return answer.split('\n').filter(line => {
    if (ids.size && /^\s*\|\s*(发布日期|---)/.test(line)) return false;
    const id = /^\s*[-|].*（公告 ID (\d+)）\s*\|?\s*$/.exec(line);
    return !id || !ids.has(Number(id[1]));
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
