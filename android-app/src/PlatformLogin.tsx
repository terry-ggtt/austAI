import { useEffect, useRef, useState } from 'react';
import { watchCpdailyQr } from './cpdailyQr';
import { Alert, AppState, Image, NativeModules, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import type { CampusApi } from './api';
import { errorMessage } from './api';
import { c, Field, Panel, SegmentedTabs, StatusBadge } from './campusUi';
import type { Login } from './contracts';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';

export type Platform = 'ACADEMIC' | 'SECOND_CLASSROOM' | 'CPDAILY';

function AutoLoginChoice({ enabled, onChange, busy }: {
  enabled: boolean; onChange: (value: boolean) => void; busy: boolean;
}) {
  return <View style={s.badgeRow}>
    <View style={c.grow}>
      <Text style={s.fieldLabel}>在本机自动登录</Text>
      <Text style={s.hintText}>开启后在本机加密保存此平台密码，授权失效时自动登录。退出或关闭后删除。</Text>
    </View>
    <Switch value={enabled} disabled={busy} accessibilityLabel="在本机自动登录"
      trackColor={{ true: colors.forest }} onValueChange={onChange} />
  </View>;
}

async function launchOfficialCpdaily() {
  try {
    if (await NativeModules.AustCpdaily?.open()) return;
  } catch {
    // Fall back to user prompt when the official app is not installed.
  }
  Alert.alert('无法打开今日校园 App', '请确认手机已安装今日校园，再从桌面打开「今日校园 → 扫一扫」。');
}

/** Shared Today's Campus authorization card supporting both Cloud IAP password and official App QR scan. */
export function CpdailyAuthPanel({ api, studentId, onConnected }: {
  api: CampusApi; studentId?: string; onConnected: () => void;
}) {
  const [mode, setMode] = useState<'password' | 'qr'>('password');
  const [remember, setRemember] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qr, setQr] = useState<Awaited<ReturnType<CampusApi['cpdailyStartQr']>> | null>(null);
  const [qrStatus, setQrStatus] = useState<'WAITING' | 'SCANNED' | 'EXPIRED' | 'FAILED'>('WAITING');
  const watcher = useRef<ReturnType<typeof watchCpdailyQr> | null>(null);
  const connected = useRef(onConnected);
  useEffect(() => { connected.current = onConnected; }, [onConnected]);
  const [qrLoading, setQrLoading] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => { request.current?.abort(); }, []);

  async function submitPassword() {
    if (request.current || !password) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const attempt = api.cpdailyLogin(password, controller.signal, remember);
      setPassword('');
      await attempt;
      if (!controller.signal.aborted) onConnected();
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  async function startQr() {
    if (request.current) return;
    watcher.current?.dispose();
    setQr(null);
    setQrStatus('WAITING');
    const controller = new AbortController();
    request.current = controller;
    setQrLoading(true);
    setError('');
    try {
      const started = await api.cpdailyStartQr(controller.signal);
      if (!controller.signal.aborted) {
        setQr(started);
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    } finally {
      if (request.current === controller) { request.current = null; setQrLoading(false); }
    }
  }

  useEffect(() => {
    if (mode !== 'qr' || !qr) return;
    const poll = watchCpdailyQr(api, qr.qrId, status => {
      setError('');
      if (status === 'CONNECTED') { connected.current(); return; }
      setQrStatus(previous => previous === 'SCANNED' && status === 'WAITING' ? previous : status);
    }, (issue, retrying) => {
      if (!retrying) setQrStatus('FAILED');
      setError(retrying ? '暂时无法查询，正在自动重试，请勿刷新二维码。' : errorMessage(issue));
    });
    watcher.current = poll;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void poll.check();
      else poll.pause();
    });
    if (!AppState.currentState || AppState.currentState === 'active') void poll.check();
    return () => { subscription.remove(); poll.dispose(); watcher.current = null; };
  }, [mode, qr, api]);

  return <Panel>
    <SegmentedTabs
      items={[
        { id: 'password', label: '密码授权' },
        { id: 'qr', label: 'App 扫码免密' },
      ]}
      value={mode}
      onChange={next => {
        if (next === mode || busy || qrLoading) return;
        setError('');
        setMode(next);
        if (next === 'qr' && !qr) void startQr();
      }}
    />

    <View style={s.badgeRow}>
      <View style={s.shieldIcon}><Icon name="shield-checkmark-outline" size={16} color={colors.forest} /></View>
      <Text style={s.shieldText}>{mode === 'qr' ? '仅绑定本人学号。扫码成功后会关闭本机今日校园密码自动登录。'
        : '仅绑定当前青途本人学号，服务端不保存密码。'}</Text>
    </View>

    {mode === 'password' ? <>
      <View style={s.fieldGroup}>
        <Text style={s.fieldLabel}>绑定学号</Text>
        <Field placeholder="当前登录学号" accessibilityLabel="学号" value={studentId ?? ''} editable={false} />
      </View>
      <View style={s.fieldGroup}>
        <Text style={s.fieldLabel}>今日校园 / 云端统一身份认证密码</Text>
        <View style={s.passwordRow}>
          <Field style={{ flex: 1 }} placeholder="请输入统一身份认证密码" accessibilityLabel="校园统一身份认证密码"
            testID="cpdaily-password" value={password} onChangeText={setPassword} editable={!busy}
            secureTextEntry={!passwordVisible} autoCapitalize="none" autoComplete="off" maxLength={117}
            onSubmitEditing={() => { void submitPassword(); }} />
          <IconButton name={passwordVisible ? 'eye-off-outline' : 'eye-outline'}
            label={passwordVisible ? '隐藏密码' : '显示密码'}
            onPress={() => setPasswordVisible(v => !v)} />
        </View>
        <Text style={s.hintText}>即登录今日校园 App「学工号登录」所使用的安徽理工大学云端认证密码。</Text>
      </View>
      {api.supportsAutoLogin && <AutoLoginChoice enabled={remember} onChange={setRemember} busy={busy} />}
      {!!error && <StatusBox title="授权未完成">{error}</StatusBox>}
      <Button title={busy ? '正在连接今日校园…' : '确认授权今日校园'} testID="submit-cpdaily-login"
        busy={busy} disabled={busy || !password} onPress={() => { void submitPassword(); }} />
    </> : <>
      <View style={s.qrBox}>
        {qrLoading ? <StatusBox title="正在获取今日校园官方二维码…" busy />
          : qr ? <>
            {qrStatus === 'WAITING' && <Image source={{ uri: `data:image/png;base64,${qr.imageBase64}` }}
              resizeMode="contain" style={s.qrImage} accessibilityLabel="今日校园登录二维码" />}
            <StatusBadge
              text={{ WAITING: '等待今日校园 App 扫码', SCANNED: '已扫码 · 请在今日校园确认登录',
                EXPIRED: '二维码已过期，请重新生成', FAILED: '扫码授权未完成' }[qrStatus]}
              warning={qrStatus === 'EXPIRED' || qrStatus === 'FAILED'}
            />
            {qrStatus === 'WAITING' && <Text style={s.hintText}>截图后打开今日校园，用「扫一扫」从相册识别。请用本人账号确认登录，再返回青途，期间请勿刷新二维码。</Text>}
            {(qrStatus === 'WAITING' || qrStatus === 'SCANNED') && <Button title="我已确认，查询结果"
              onPress={() => { void watcher.current?.check(); }} />}
          </> : <Text style={s.hintText}>点击下方按钮生成扫码凭证</Text>}
      </View>
      {!!error && <StatusBox title="扫码授权提示">{error}</StatusBox>}
      <View style={c.row}>
        <Button title={!qr || qrStatus === 'EXPIRED' || qrStatus === 'FAILED' ? '重新生成二维码' : '换一张二维码'} quiet disabled={qrLoading}
          onPress={() => { void startQr(); }} />
        <Button title="打开今日校园 App" quiet onPress={() => { void launchOfficialCpdaily(); }} />
      </View>
    </>}
  </Panel>;
}

/** Submits credentials directly to the selected platform endpoint and returns an acknowledged login. */
export function PlatformLogin({ api, platform, identity, academicLogin, secondLogin, cpdailyLogin, back, guest }: {
  api: CampusApi; platform: Platform; identity?: string;
  academicLogin: (result: Login) => void; secondLogin: () => void; cpdailyLogin?: () => void;
  back?: () => void; guest?: () => void;
}) {
  const [student, setStudent] = useState(identity ?? '');
  const [remember, setRemember] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController>(null);
  const second = platform === 'SECOND_CLASSROOM';
  const cpdaily = platform === 'CPDAILY';
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (platform !== 'ACADEMIC' || !identity || !api.supportsAutoLogin) return;
    let active = true;
    void api.autoLoginEnabled('ACADEMIC').then(enabled => {
      if (active && enabled) setRemember(true);
    });
    return () => { active = false; };
  }, [api, identity, platform]);

  async function submit() {
    if (request.current || !student.trim() || !password) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      if (second) {
        const result = await api.linkSecond(student.trim(), password, controller.signal);
        if (!result.authenticated) throw new Error('第二课堂未确认授权，请重试。');
        if (!controller.signal.aborted) secondLogin();
      } else {
        const result = await api.login(student.trim(), password, controller.signal, remember);
        if (!controller.signal.aborted) academicLogin(result);
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    } finally {
      if (!controller.signal.aborted) { setPassword(''); setBusy(false); }
      request.current = null;
    }
  }

  const screenTestId = cpdaily ? 'cpdaily-login-screen' : second ? 'second-login-screen' : 'academic-login-screen';
  const heading = cpdaily ? '连接今日校园' : second ? '连接第二课堂' : identity ? '重新授权教务系统' : '登录青途';
  const subtitle = cpdaily
    ? '授权后可在 App 与 AI 对话中办理请假、销假与查看查寝通知'
    : second ? '使用独立的二课平台账号密码完成授权' : '连接后同步本学期课表、成绩与空教室排课';

  return <ScrollView style={styles.root} contentContainerStyle={s.container} keyboardShouldPersistTaps="handled"
    testID={screenTestId}>
    {back && <View style={s.topRow}><IconButton name="arrow-back" label="返回" onPress={back} /></View>}

    <View style={s.hero}>
      <Image source={require('../assets/icon.png')} style={s.brand} accessibilityLabel="青途" />
      <Text accessibilityRole="header" style={styles.title}>{heading}</Text>
      <Text style={s.sub}>{subtitle}</Text>
    </View>

    {cpdaily ? (
      <CpdailyAuthPanel api={api} studentId={identity ?? student} onConnected={() => (cpdailyLogin ?? secondLogin)()} />
    ) : (
      <Panel>
        <View style={s.fieldGroup}>
          <Text style={s.fieldLabel}>学号</Text>
          <Field placeholder="请输入本人学号" accessibilityLabel="学号" testID="campus-student" value={student}
            onChangeText={setStudent} editable={!identity && !second && !busy} autoCapitalize="none" autoCorrect={false} maxLength={64} />
        </View>
        <View style={s.fieldGroup}>
          <Text style={s.fieldLabel}>{second ? '二课平台密码' : '教务系统密码'}</Text>
          <View style={s.passwordRow}><Field style={{ flex: 1 }} placeholder={second ? '请输入二课平台密码' : '请输入教务密码'} accessibilityLabel="平台密码"
            testID="campus-password" value={password} onChangeText={setPassword} editable={!busy}
            secureTextEntry={!passwordVisible} autoCapitalize="none" maxLength={512} onSubmitEditing={() => { void submit(); }} />
            <IconButton name={passwordVisible ? 'eye-off-outline' : 'eye-outline'} label={passwordVisible ? '隐藏密码' : '显示密码'}
              onPress={() => setPasswordVisible(visible => !visible)} />
          </View>
        </View>
        {!second && api.supportsAutoLogin && <AutoLoginChoice enabled={remember} onChange={setRemember} busy={busy} />}
        {!!error && <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text>}
        <Button title={busy ? '正在验证…' : '确认登录'} testID="submit-platform-login" busy={busy} disabled={busy || !student.trim() || !password}
          onPress={() => { void submit(); }} />
        {guest && <Button title="先浏览公开内容" quiet disabled={busy} onPress={guest} />}
      </Panel>
    )}

    <Button title="隐私与使用说明" quiet onPress={() => Alert.alert('隐私与使用说明',
      '请使用本人校园账号。教务、第二课堂与今日校园分别独立授权。教务和今日校园可单独开启本机自动登录，密码仅加密保存在此设备，登录时发送给青途认证服务核验。请勿在 AI 对话中发送密码。')} />
  </ScrollView>;
}

const s = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 24, gap: 18 },
  topRow: { flexDirection: 'row', alignItems: 'center' },
  hero: { alignItems: 'center', gap: 6, paddingTop: 8, paddingBottom: 4 },
  brand: { width: 64, height: 64, borderRadius: 16, marginBottom: 6 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sub: { fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: 'center' },
  fieldGroup: { gap: 6 },
  fieldLabel: { fontSize: 12.5, fontWeight: '700', color: colors.inkSoft },
  hintText: { fontSize: 12, lineHeight: 18, color: colors.muted },
  errorText: { fontSize: 13, lineHeight: 19, color: colors.warn, fontWeight: '600' },
  badgeRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.soft, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 8,
  },
  shieldIcon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  shieldText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.forest, fontWeight: '600' },
  qrBox: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  qrImage: { width: 224, height: 224, maxWidth: '100%', backgroundColor: colors.white },
});
