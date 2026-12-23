import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AiCharacter } from './AiCharacter';
import { errorMessage, type CampusApi } from './api';
import { c, Chip, Panel, ReadError, sourceTime, StatusBadge } from './campusUi';
import { ACTIVITY_REFRESH, type RetainedRead, useRetainedRead } from './useRetainedRead';
import type { Login } from './contracts';
import { platformStatus } from './sessionRecovery';
import { AppError } from './network';
import { MotionPressable } from './motion';
import { Button, colors, Heading, Icon, StatusBox, styles } from './ui';
import { MemoryPanel } from './MemoryPanel';
import { usePersona } from './personas';
import type { Platform } from './PlatformLogin';
import type { PasswordPlatform } from './campusReauth';

function AutoLoginStatus({ api, platform, checking, reconnect }: {
  api: CampusApi; platform: PasswordPlatform; checking?: boolean; reconnect?: () => void;
}) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (checking) return;
    let visible = true;
    void api.autoLoginEnabled(platform).then(value => { if (visible) setEnabled(value); });
    return () => { visible = false; };
  }, [api, platform, checking]);
  return enabled ? <View style={c.row}>
    {reconnect && !checking ? <Chip text="用本机密码重连" onPress={reconnect} />
      : <Text style={s.authMeta}>本机自动登录已开启</Text>}
    <Chip text="关闭并删除密码" onPress={() => Alert.alert('关闭自动登录？', '将删除此平台保存在本机的密码，当前授权仍可使用。', [
      { text: '取消', style: 'cancel' },
      { text: '关闭', onPress: () => { setEnabled(false); void api.forgetPassword(platform); } },
    ])} />
  </View> : <Text style={s.authMeta}>使用密码重新授权时，可开启本机自动登录</Text>;
}

/** Displays the three independently verified campus connections and links to dedicated credential screens. */
export function AccountScreen({
  api, session, active, authorize, onLogout, scope, binding, onAuthorizationChanged,
  openTimetable, openGrades, openSecond, openAssistant, openExams,
  openLeave, openCheckin, onScrollActivity, checkForUpdate,
}: {
  api: CampusApi; session: Pick<Login, 'user'> | null; active: boolean; authorize: (kind: Platform) => void; onLogout: () => void;
  scope: unknown; binding: RetainedRead<Awaited<ReturnType<CampusApi['integrations']>>>; onAuthorizationChanged: (platform: Platform, disconnected: boolean) => void;
  checkForUpdate?: () => void;
  openTimetable: () => void; openGrades: () => void; openSecond: () => void; openAssistant: () => void; openExams: () => void;
  openLeave?: () => void; openCheckin?: () => void; onScrollActivity?: () => void;
}) {
  const { persona, openPicker } = usePersona();
  const [showMemory, setShowMemory] = useState(false);
  const [settings, setSettings] = useState<'privacy' | 'about'>();
  const [error, setError] = useState('');
  const [reconnectError, setReconnectError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const data = binding.state.type === 'ready' ? binding.state.data : null;
  const connected = !!session && data?.secondClassroom.status === 'ACTIVE';
  const profile = useRetainedRead(active && connected, 'second-profile', api.secondProfile, ACTIVITY_REFRESH, scope);
  const academicBound = !!session && ['CONNECTED', 'UNKNOWN'].includes(data?.academic.status ?? '');
  const cpdailyBound = !!session && ['UNKNOWN', 'CONNECTED'].includes(data?.cpdaily?.status ?? '');
  const academic = useRetainedRead(active && academicBound, 'academic-session', api.academicSessionStatus, ACTIVITY_REFRESH, scope);
  const daily = useRetainedRead(active && cpdailyBound, 'cpdaily-session', api.cpdailySessionStatus, ACTIVITY_REFRESH, scope);
  const refreshing = binding.refreshing || profile.refreshing || academic.refreshing || daily.refreshing;
  const metadata = connected && profile.state.type === 'ready' ? profile.state.data : null;
  function refresh() {
    binding.retry();
    if (connected) profile.retry();
    if (academicBound) academic.retry();
    if (cpdailyBound) daily.retry();
  }

  /** Executes one user-confirmed account operation and refreshes displayed platform statuses. */
  async function accountAction(action: () => Promise<unknown>, platform: Platform | 'LOGOUT' | 'RECONNECT') {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setReconnectError('');
    try {
      const result = await action();
      if (platform === 'LOGOUT') onLogout();
      else if (platform === 'RECONNECT') {
        if (result) onAuthorizationChanged('ACADEMIC', false);
        else setReconnectError('暂时无法使用本机密码重连，请稍后重试或选择重新授权。');
      } else onAuthorizationChanged(platform, true);
    } catch (failure) {
      if (platform === 'LOGOUT' && failure instanceof AppError && failure.kind === 'authentication') onLogout();
      else if (platform === 'RECONNECT') setReconnectError(errorMessage(failure));
      else setError(errorMessage(failure));
    } finally { pending.current = false; setBusy(false); }
  }

  /** Maps the actual connection state to a stable display label. */
  function label(status?: string) {
    if (status === 'UNKNOWN') return '待核验';
    if (status === 'CONNECTED' || status === 'ACTIVE') return '已连接';
    if (status === 'NOT_BOUND' || status === 'AUTH_REQUIRED') return '未连接';
    return status ? '已过期或需要重新授权' : '待核验';
  }

  const latest = binding.refreshError ? null : data;
  const academicStatus = platformStatus(latest?.academic.status, academic);
  const secondStatus = platformStatus(latest?.secondClassroom.status, profile);
  const cpdailyStatus = platformStatus(latest?.cpdaily?.status, daily, daily.state.type === 'ready' && daily.state.data.connected);
  const academicConnected = academicStatus === 'CONNECTED';
  const secondConnected = secondStatus === 'CONNECTED';
  const cpdailyConnected = cpdailyStatus === 'CONNECTED';
  const pendingCheck = [academicStatus, secondStatus, cpdailyStatus].includes('UNKNOWN');

  const serviceRows = [
    { title: '我的课表', icon: 'calendar-outline' as const, onPress: openTimetable },
    { title: '我的成绩', icon: 'stats-chart-outline' as const, onPress: openGrades, testID: 'my-grades' },
    { title: '我的考试', icon: 'clipboard-outline' as const, onPress: openExams },
    { title: '我的二课', icon: 'school-outline' as const, onPress: openSecond },
    ...(openLeave ? [{ title: '请假与销假', icon: 'document-text-outline' as const, onPress: openLeave, testID: 'my-leave' }] : []),
    ...(openCheckin ? [{ title: '查寝与签到', icon: 'location-outline' as const, onPress: openCheckin, testID: 'my-checkin' }] : []),
    { title: '我的 AI 加课记录', icon: 'sparkles-outline' as const, onPress: openAssistant },
  ];

  return <View style={styles.root} testID="account-screen">
    <Heading title="我的" />
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 80 }]} onScrollBeginDrag={onScrollActivity} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
      refreshControl={session ? <RefreshControl refreshing={refreshing} onRefresh={refresh} /> : undefined}>
      {/* Editorial Student Identity Card */}
      <View style={s.profileCard}>
        <View style={s.profileTop}>
          <View style={s.avatarCircle}>
            {session ? <Text style={s.avatarInitial}>{(session.user.displayName || 'A').slice(0, 1)}</Text>
              : <AiCharacter size={48} halo={false} />}
          </View>
          <View style={c.grow}>
            <Text style={s.profileName}>{session?.user.displayName || '访客模式'}</Text>
            <Text style={styles.subtitle}>安徽理工大学{session ? ' · 学号 ••••' + session.user.studentId.slice(-4) : ' · 未登录教务'}</Text>
          </View>
        </View>
        {metadata && (
          <View style={s.metaTags}>
            {[metadata.collegeName, metadata.majorName, metadata.grade != null ? metadata.grade + '级' : null]
              .filter((v): v is string => Boolean(v))
              .map(tag => <Text key={tag} style={s.metaPill}>{tag}</Text>)}
          </View>
        )}
      </View>

      {/* AI Companion Wardrobe Card */}
      <MotionPressable accessibilityRole="button" testID="account-open-persona" onPress={openPicker} style={s.personaCard} scaleTo={0.985}>
        <AiCharacter size={58} mood="idle" />
        <View style={c.grow}>
          <View style={s.personaTitleRow}>
            <Text style={c.label}>AI 学伴 · {persona.name}</Text>
            <View style={[s.personaBadge, { backgroundColor: persona.wash }]}>
              <Text style={[s.personaBadgeText, { color: persona.accent }]}>{persona.badge}</Text>
            </View>
          </View>
          <Text style={s.authMeta}>萌系 · 卡通 · 高级极光 · 学长 · 学姐共 6 款可选</Text>
        </View>
        <View style={s.personaAction}>
          <Text style={[s.personaActionText, { color: persona.accent }]}>更换</Text>
          <Icon name="chevron-forward" size={14} color={persona.accent} />
        </View>
      </MotionPressable>

      <View style={c.row}>
        <Text style={styles.sectionTitle}>平台授权</Text>
        {session && <Button title="刷新" quiet disabled={refreshing} onPress={refresh} />}
      </View>
      {session && data && pendingCheck && <Text style={styles.subtitle}>
        {refreshing ? '正在核验平台授权…' : '部分平台暂时无法核验，已保留授权。'}
      </Text>}
      {session && binding.state.type === 'loading' && <StatusBox title="读取授权状态" busy />}
      {binding.state.type === 'error' && <ReadError error={binding.state.message} retry={binding.retry} />}

      <View style={s.authGrid}>
        <Panel>
          <View style={s.authHeader}>
            <View style={[s.authIcon, { backgroundColor: colors.soft }]}>
              <Icon name="library-outline" size={17} color={colors.forest} />
            </View>
            <View style={c.grow}>
              <Text style={c.label}>教务系统</Text>
              {data?.academic.lastSyncedAt
                ? <Text style={s.authMeta}>同步于 {sourceTime(data.academic.lastSyncedAt)}</Text>
                : <Text style={s.authMeta}>课表、成绩与空教室排课</Text>}
            </View>
            <StatusBadge text={session ? label(academicStatus) : '未连接'} warning={!!session && !academicConnected} />
          </View>
          <View style={c.row}>
            {session && academicStatus === 'UNKNOWN' && !academic.refreshing && !busy && <Chip text="重新核验" onPress={() => {
              setReconnectError('');
              if (!latest || !academicBound) binding.retry();
              if (academicBound) academic.retry();
            }} />}
            <Chip text={session ? '重新授权' : '前往登录'} onPress={() => authorize('ACADEMIC')} />
            {academicBound && <Chip text="退出教务" onPress={() => Alert.alert('退出教务授权', undefined, [
              { text: '取消', style: 'cancel' }, { text: '退出', onPress: () => { void accountAction(api.disconnectAcademic, 'ACADEMIC'); } },
            ])} />}
          </View>
          {active && session && api.supportsAutoLogin && <AutoLoginStatus api={api} platform="ACADEMIC"
            checking={busy || academic.refreshing || binding.refreshing}
            reconnect={!academicConnected ? () => void accountAction(api.reconnectAcademic, 'RECONNECT') : undefined} />}
          {!academicConnected && !!reconnectError && <Text style={styles.subtitle}>{reconnectError}</Text>}
        </Panel>

        <Panel>
          <View style={s.authHeader}>
            <View style={[s.authIcon, { backgroundColor: colors.mint }]}>
              <Icon name="school-outline" size={17} color={colors.teal} />
            </View>
            <View style={c.grow}>
              <Text style={c.label}>第二课堂</Text>
              <Text style={s.authMeta}>活动学时检索、报名核验与网页免登</Text>
            </View>
            <StatusBadge text={session ? label(secondStatus) : '未连接'} warning={!!session && !secondConnected} />
          </View>
          <View style={c.row}>
            {session && secondStatus === 'UNKNOWN' ? <Chip text="重新核验" onPress={refresh} />
              : <Chip text={secondConnected ? '重新授权' : '前往二课登录'} onPress={() => authorize('SECOND_CLASSROOM')} />}
            {connected && <Chip text="退出二课" onPress={() => Alert.alert('退出第二课堂授权', undefined, [
              { text: '取消', style: 'cancel' }, { text: '退出', onPress: () => { void accountAction(api.disconnectSecond, 'SECOND_CLASSROOM'); } },
            ])} />}
          </View>
        </Panel>

        <Panel>
          <View style={s.authHeader}>
            <View style={[s.authIcon, { backgroundColor: colors.amberSoft }]}>
              <Icon name="clipboard-outline" size={17} color={colors.amber} />
            </View>
            <View style={c.grow}>
              <Text style={c.label}>今日校园</Text>
              {cpdailyConnected && data?.cpdaily?.verifiedAt
                ? <Text style={s.authMeta}>已授权于 {sourceTime(data.cpdaily.verifiedAt)}</Text>
                : <Text style={s.authMeta}>请假申请、销假办理与三通道查寝通知</Text>}
            </View>
            <StatusBadge text={session ? label(cpdailyStatus) : '未连接'} warning={!!session && !cpdailyConnected} />
          </View>
          <View style={c.row}>
            {session && cpdailyStatus === 'UNKNOWN' ? <Chip text="重新核验" onPress={refresh} />
              : <Chip text={cpdailyConnected ? '重新授权' : '前往今日校园授权'} onPress={() => authorize('CPDAILY')} />}
            {cpdailyBound && <Chip text="退出今日校园" onPress={() => Alert.alert('退出今日校园授权', undefined, [
              { text: '取消', style: 'cancel' }, { text: '退出', onPress: () => { void accountAction(() => api.cpdailyDisconnect(), 'CPDAILY'); } },
            ])} />}
            {openLeave && <Chip text="进入请假/销假" onPress={openLeave} />}
          </View>
          {active && session && api.supportsAutoLogin && <AutoLoginStatus key={cpdailyStatus} api={api} platform="CPDAILY" />}
        </Panel>
      </View>

      {session && <>
        <Text style={styles.sectionTitle}>我的学习与服务</Text>
        <View style={s.menuCard}>
          {serviceRows.map((row, index) => (
            <MotionPressable key={row.title} accessibilityRole="button" testID={row.testID} onPress={row.onPress}
              style={[s.menuRow, index > 0 && s.menuDivider]} scaleTo={0.985}>
              <View style={s.menuIcon}><Icon name={row.icon} size={17} color={colors.inkSoft} /></View>
              <Text style={s.menuTitle}>{row.title}</Text>
              <Icon name="chevron-forward" size={15} color={colors.muted} />
            </MotionPressable>
          ))}
        </View>
      </>}

      {session && <>
        <Button title={showMemory ? '收起 AI 长期记忆' : '查看 AI 长期记忆'} quiet onPress={() => setShowMemory(value => !value)} />
        {showMemory && <MemoryPanel key={session.user.id} api={api} active={active} />}
      </>}

      <Text style={styles.sectionTitle}>设置与说明</Text>
      <View style={c.row}>
        <Chip text="隐私与安全" selected={settings === 'privacy'} onPress={() => setSettings(settings === 'privacy' ? undefined : 'privacy')} />
        <Chip text="关于青途" selected={settings === 'about'} onPress={() => setSettings(settings === 'about' ? undefined : 'about')} />
        {checkForUpdate && <Chip text="检查更新" onPress={checkForUpdate} />}
      </View>
      {settings && <Panel><Text style={styles.subtitle}>{settings === 'privacy'
        ? '服务端按设备加密保存教务会话，按账号加密保存二课和今日校园授权，不保存密码。仅在开启自动登录后，本机会加密保存对应平台密码，失效时交给青途认证服务核验。关闭或退出授权即删除。本机还加密保存登录会话、近期课表、考试、已读成绩和上次选择的审批人。退出青途会清除会话、密码和学业查询缓存，个人考试提醒与审批人偏好按账号保留。'
        : `青途 ${Constants.expoConfig?.version} · 非学校官方校园智能助手`}</Text>
        {settings === 'about' && !!Constants.expoConfig?.extra?.releaseNotes &&
          <Text style={styles.subtitle}>{Constants.expoConfig.extra.releaseNotes}</Text>}
      </Panel>}
      {error && <StatusBox title="账号操作未完成">{error}</StatusBox>}
      {busy && <StatusBox title="正在更新授权" busy />}
      {session && <Button title="退出应用账号" quiet disabled={busy} onPress={() => Alert.alert('退出青途？', '再次登录后可继续查看本人校园数据。', [
        { text: '取消', style: 'cancel' }, { text: '退出登录', style: 'destructive', onPress: () => { void accountAction(api.logout, 'LOGOUT'); } },
      ])} />}
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  profileCard: {
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: 22, padding: 18, gap: 12,
    boxShadow: '0 3px 12px rgba(24,24,27,0.035)',
  },
  profileTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatarCircle: {
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  avatarInitial: { color: colors.white, fontSize: 20, fontWeight: '800' },
  profileName: { fontSize: 19, lineHeight: 25, fontWeight: '800', color: colors.ink },
  metaTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metaPill: {
    fontSize: 11.5, fontWeight: '600', color: colors.inkSoft,
    backgroundColor: colors.stone, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12,
  },
  personaCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: 20, paddingHorizontal: 14, paddingVertical: 12,
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  personaTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  personaBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  personaBadgeText: { fontSize: 10.5, fontWeight: '700' },
  personaAction: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  personaActionText: { fontSize: 12.5, fontWeight: '700' },
  authGrid: { gap: 10 },
  authHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  authIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  authMeta: { fontSize: 12, color: colors.muted },
  menuCard: {
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: 20, overflow: 'hidden',
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  menuRow: {
    minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 15, paddingVertical: 11,
  },
  menuDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  menuIcon: {
    width: 32, height: 32, borderRadius: 9,
    backgroundColor: colors.stone, alignItems: 'center', justifyContent: 'center',
  },
  menuTitle: { flex: 1, fontSize: 14.5, fontWeight: '600', color: colors.ink },
});
