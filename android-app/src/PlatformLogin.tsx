import { useEffect, useRef, useState } from 'react';
import { Alert, Image, NativeModules, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { CampusApi } from './api';
import { errorMessage } from './api';
import { c, Field, Panel, SegmentedTabs, StatusBadge } from './campusUi';
import type { Login } from './contracts';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';

export type Platform = 'ACADEMIC' | 'SECOND_CLASSROOM' | 'CPDAILY';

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
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qr, setQr] = useState<{ qrId: string; imageBase64: string; status: 'WAITING' | 'SCANNED' | 'EXPIRED' } | null>(null);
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
      const attempt = api.cpdailyLogin(password, controller.signal);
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
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setQrLoading(true);
    setError('');
    try {
      const started = await api.cpdailyStartQr(controller.signal);
      if (!controller.signal.aborted) {
        setQr({ qrId: started.qrId, imageBase64: started.imageBase64, status: 'WAITING' });
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    } finally {
      if (request.current === controller) { request.current = null; setQrLoading(false); }
    }
  }

  useEffect(() => {
    if (mode !== 'qr') return;
    if (!qr) { void startQr(); return; }
    if (qr.status === 'EXPIRED') return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await api.cpdailyPollQr(qr.qrId, controller.signal);
        if (!active || controller.signal.aborted) return;
        if (res.connected || res.status === 'CONNECTED') {
          onConnected();
        } else if (res.status === 'EXPIRED') {
          setQr(prev => prev ? { ...prev, status: 'EXPIRED' } : null);
        } else if (res.status === 'SCANNED' && qr.status !== 'SCANNED') {
          setQr(prev => prev ? { ...prev, status: 'SCANNED' } : null);
        } else {
          setQr(prev => prev ? { ...prev } : null);
        }
      } catch (issue) {
        if (active && !controller.signal.aborted) setError(errorMessage(issue));
      }
    }, 2200);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [mode, qr, api, onConnected]);

  return <Panel>
    <SegmentedTabs
      items={[
        { id: 'password', label: '密码授权' },
        { id: 'qr', label: 'App 扫码免密' },
      ]}
      value={mode}
      onChange={next => { setError(''); setMode(next); }}
    />

    <View style={s.badgeRow}>
      <View style={s.shieldIcon}><Icon name="shield-checkmark-outline" size={16} color={colors.forest} /></View>
      <Text style={s.shieldText}>仅绑定当前青途本人学号，密码经学校公钥加密校验，不落盘存储</Text>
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
      {!!error && <StatusBox title="授权未完成">{error}</StatusBox>}
      <Button title={busy ? '正在连接今日校园…' : '确认授权今日校园'} testID="submit-cpdaily-login"
        busy={busy} disabled={busy || !password} onPress={() => { void submitPassword(); }} />
    </> : <>
      <View style={s.qrBox}>
        {qrLoading ? <StatusBox title="正在获取今日校园官方二维码…" busy />
          : qr ? <>
            <Image source={{ uri: `data:image/png;base64,${qr.imageBase64}` }} style={s.qrImage} accessibilityLabel="今日校园登录二维码" />
            <StatusBadge
              text={qr.status === 'SCANNED' ? '已扫码 · 请在手机今日校园点击确认登录' : qr.status === 'EXPIRED' ? '二维码已过期' : '等待今日校园 App 扫码'}
              warning={qr.status === 'EXPIRED'}
            />
            <Text style={s.hintText}>可使用另一台设备或截图后打开「今日校园 App → 扫一扫」识别授权（必须使用当前本人学号扫码）。</Text>
          </> : <Text style={s.hintText}>点击下方按钮生成扫码凭证</Text>}
      </View>
      {!!error && <StatusBox title="扫码授权提示">{error}</StatusBox>}
      <View style={c.row}>
        <Button title={qr?.status === 'EXPIRED' ? '重新生成二维码' : '刷新二维码'} quiet disabled={qrLoading}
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
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController>(null);
  const second = platform === 'SECOND_CLASSROOM';
  const cpdaily = platform === 'CPDAILY';
  useEffect(() => () => request.current?.abort(), []);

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
        const result = await api.login(student.trim(), password, controller.signal);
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
  const heading = cpdaily ? '连接今日校园' : second ? '连接第二课堂' : '登录青途';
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
            onChangeText={setStudent} editable={!second && !busy} autoCapitalize="none" autoCorrect={false} maxLength={64} />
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
        {!!error && <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text>}
        <Button title={busy ? '正在验证…' : '确认登录'} testID="submit-platform-login" busy={busy} disabled={busy || !student.trim() || !password}
          onPress={() => { void submit(); }} />
        {guest && <Button title="先浏览公开内容" quiet disabled={busy} onPress={guest} />}
      </Panel>
    )}

    <Button title="隐私与使用说明" quiet onPress={() => Alert.alert('隐私与使用说明',
      '请使用本人校园账号。教务、第二课堂与今日校园分别独立授权，设备仅使用安全存储保留应用会话令牌。请勿在 AI 对话框中直接发送密码。')} />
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
  qrImage: { width: 188, height: 188, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
});
