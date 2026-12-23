import { MotionPressable, MotionProvider, MotionSurface } from './src/motion';
import { SecondClassPortal } from './src/SecondClassPortal';
import { SecondClassQrScanner } from './src/SecondClassQrScanner';
import { CpdailyScreen, type CpdailySection } from './src/CpdailyScreen';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { PlatformLogin, type Platform } from './src/PlatformLogin';
import { AssistantCourseHistory } from './src/AssistantCourseHistory';
import { z } from 'zod';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AcademicCache, recentVerification } from './src/academicCache';
import { onReconnect, watchConnectivity } from './src/connectivity';
import { recoveryAfterFailure } from './src/sessionRecovery';
import { useSnapshot } from './src/useSnapshot';
import { examSchedule, semesters } from './src/contracts';
import { Chip, Panel, c } from './src/campusUi';
import { Alert, AppState, BackHandler, ScrollView, Keyboard, KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createApi, errorMessage, type CampusApi } from './src/api';
import { HomeAiAssistant } from './src/HomeAiAssistant';
import { ExamsScreen, useExams } from './src/ExamsScreen';
import { ACTIVITY_REFRESH, DIRECTORY_REFRESH, useRetainedRead } from './src/useRetainedRead';
import { RetainedReadCache } from './src/retainedReadCache';
import { GradeCenter } from './src/GradeCenter';
import { AccountScreen } from './src/AccountScreen';
import { ActivitiesScreen, ActivityDetail } from './src/ActivitiesScreen';
import { ChatScreen, newConversationId } from './src/ChatScreen';
import type { CampusCard, CourseOccurrence, LeaveAction, LeaveDraftAction, LeaveFormSnapshot, Login } from './src/contracts';
import { canEnroll } from './src/activityPresentation';
import { CampusCardDetail, CampusServices, ClassroomBrowser, ClassroomDirectory, TrainingCourse, TrainingPlan } from './src/CampusBrowse';
import { DetailScreen } from './src/DetailScreen';
import { BetaUpdatePrompt } from './src/BetaUpdatePrompt';
import { HomeScreen } from './src/HomeScreen';
import { AppError, connectionUrls } from './src/network';
import { NoticesScreen } from './src/NoticesScreen';
import { PersonaPickerModal } from './src/PersonaPickerModal';
import { PersonaProvider } from './src/personas';
import { CourseDetail, TimetableScreen } from './src/TimetableScreen';
import { TimetableCache } from './src/timetableCache';
import { Button, colors, Heading, Icon, IconButton, radius, spacing, StatusBox, styles } from './src/ui';

const destinations = [
  { id: 'home', label: '首页', icon: 'home-outline', activeIcon: 'home' },
  { id: 'schedule', label: '课表', icon: 'calendar-outline', activeIcon: 'calendar' },
  { id: 'activities', label: '二课', icon: 'school-outline', activeIcon: 'school' },
  { id: 'exams', label: '考试', icon: 'clipboard-outline', activeIcon: 'clipboard' },
  { id: 'grades', label: '成绩', icon: 'stats-chart-outline', activeIcon: 'stats-chart' },
  { id: 'account', label: '我的', icon: 'person-outline', activeIcon: 'person' },
] as const;
type Tab = typeof destinations[number]['id'] | 'chat';
type Overlay = { kind: 'notices' | 'rooms' | 'services' | 'plan' | 'assistant-history' | 'second-portal' | 'second-qr-scanner' } | { kind: 'notice'; id: number }
  | { kind: 'cpdaily'; section: CpdailySection; action?: LeaveAction }
  | { kind: 'course'; id: string; preview?: CourseOccurrence; scope?: unknown } | { kind: 'plan-course'; id: string }
  | { kind: 'activity'; id: string; allowEnrollment?: boolean }
  | { kind: 'campus-card'; card: CampusCard }
  | { kind: 'room-building'; building: { id: string; name: string; campus: string } };

/** Read only explicitly inlined Expo environment fields, using the build profile embedded by prebuild. */
function initialize() {
  try {
    const profile = Constants.expoConfig?.extra?.connectionProfile === 'local' ? 'local' : 'production';
    const endpoints = connectionUrls({
      profile, isDevice: Device.isDevice,
      lanHost: Constants.expoConfig?.extra?.localLanHost,
      java: Constants.expoConfig?.extra?.connectionProfile === 'beta' ? Constants.expoConfig.extra.betaGateway : process.env.EXPO_PUBLIC_JAVA_URL,
      agent: Constants.expoConfig?.extra?.connectionProfile === 'beta' ? Constants.expoConfig.extra.betaGateway : process.env.EXPO_PUBLIC_AGENT_URL,
      emulatorJava: process.env.EXPO_PUBLIC_EMULATOR_JAVA_URL,
      emulatorAgent: process.env.EXPO_PUBLIC_EMULATOR_AGENT_URL,
      usbJava: process.env.EXPO_PUBLIC_USB_JAVA_URL,
      usbAgent: process.env.EXPO_PUBLIC_USB_AGENT_URL,
    });
    return { api: createApi(endpoints, fetch, undefined, undefined, {
      store: SecureStore, notify: message => Alert.alert('校园自动登录', message),
    }) } as const;
  } catch (error) {
    return { message: errorMessage(error) } as const;
  }
}

/** Resolves gateway transport and wraps the campus navigation in keyboard avoidance and safe areas. */
export default function App() {
  const [connection] = useState(initialize);
  const [manualCheck, setManualCheck] = useState(0);
  const beta = Constants.expoConfig?.extra?.connectionProfile === 'beta';
  const currentVersion = Constants.expoConfig?.android?.versionCode;
  const api = connection.api;
  return <SafeAreaProvider>
    <MotionProvider><PersonaProvider>
    <StatusBar style="dark" />
    <KeyboardAvoidingView style={styles.root} behavior="padding">
    <SafeAreaView style={styles.root}>
      {!api ? <>
        <Heading title="AUST AI" subtitle="校园智能助手" />
        <View style={styles.content}><StatusBox title="未连接校园服务">{connection.message}</StatusBox></View>
      </> : <CampusShell api={api} checkForUpdate={beta ? () => setManualCheck(value => value + 1) : undefined} />}
      {beta && api && currentVersion != null &&
        <BetaUpdatePrompt api={api} currentVersion={currentVersion} manualCheck={manualCheck} />}
      <PersonaPickerModal />
    </SafeAreaView>
    </KeyboardAvoidingView>
    </PersonaProvider></MotionProvider>
  </SafeAreaProvider>;
}

const savedSession = z.object({ accessToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  chatId: z.string().regex(/^android-[a-zA-Z0-9.-]{1,120}$/).optional(),
  ownerId: z.string().optional(), verifiedAt: z.number().optional() });
type DeviceSession = Pick<Login, 'accessToken' | 'user'> & { chatId: string; verifiedAt: number };
type LeaveCompletion = { chatId: string; taskId: string; revision: string; error?: string };

/** Owns the six tabs and chat, detail stack and the lifetime of all private on-device views. */
function CampusShell({ api, checkForUpdate }: { api: CampusApi; checkForUpdate?: () => void }) {
  useEffect(watchConnectivity, []);
  const [session, setSession] = useState<DeviceSession | null>(null);
  const [offlineOwner, setOfflineOwner] = useState<string>();
  const [waitingForNetwork, setWaitingForNetwork] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const timetableCache = useMemo(() => new TimetableCache(SecureStore, api.sessionStorageKey + '.timetable'), [api]);
  const ownerId = session?.user.id ?? offlineOwner;
  const academicKey = api.sessionStorageKey + '.academic';
  const cache = useMemo(() => ownerId ? new AcademicCache(SecureStore, academicKey, ownerId) : undefined, [academicKey, ownerId]);
  const [offlineTab, setOfflineTab] = useState<'schedule' | 'grades' | 'exams'>('schedule');
  const restoring = useRef<AbortController | null>(null);
  const exams = useExams(api.sessionStorageKey, ownerId);
  const [restoredChat, setRestoredChat] = useState(false);
  const leaveForm = useRef<{ chatId: string; snapshot: LeaveFormSnapshot } | undefined>(undefined);
  const leaveCompletionRequest = useRef<AbortController | null>(null);
  const [leaveCompletion, setLeaveCompletion] = useState<LeaveCompletion>();
  const [checked, setChecked] = useState(false);
  const [guest, setGuest] = useState(false);
  const [auth, setAuth] = useState<{ platform: Platform; question?: string; owner?: string } | null>(null);
  const [resume, setResume] = useState<{ question: string; sequence: number }>();
  const attempt = useRef(0);
  const [revision, setRevision] = useState(0);
  const [bindingRevision, setBindingRevision] = useState(0);
  const [activityRevision, setActivityRevision] = useState(0);
  const [servicesVisited, setServicesVisited] = useState(false);
  const [lastActivity, setLastActivity] = useState<Extract<Overlay, { kind: 'activity' }>>();
  const [tab, setTab] = useState<Tab>('home');
  const [academicProject, setAcademicProject] = useState<{ access: string; id: string }>();
  const access = session?.accessToken;
  const chatId = session?.chatId;
  const currentCompletion = leaveCompletion?.chatId === chatId ? leaveCompletion : undefined;
  useEffect(() => () => { leaveCompletionRequest.current?.abort(); leaveCompletionRequest.current = null; }, [chatId]);
  const rememberLeaveForm = useCallback((snapshot: LeaveFormSnapshot) => {
    if (chatId) leaveForm.current = { chatId, snapshot };
  }, [chatId]);
  const project = academicProject?.access === access ? academicProject?.id : undefined;
  const chatOrigin = useRef<Exclude<Tab, 'chat'>>('home');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [assistantSuppressed, setAssistantSuppressed] = useState(false);
  const [stack, setStack] = useState<Overlay[]>([]);
  const [visited, setVisited] = useState<Set<Tab>>(new Set(['home']));
  const [myActivitiesRequest, setMyActivitiesRequest] = useState(0);
  const [courseChange, setCourseChange] = useState<{ date?: string; revision: number }>();
  const current = stack.at(-1);
  const noticesInStack = stack.some(route => route.kind === 'notices');
  const credential = auth?.platform ?? (checked && !guest && !session && !waitingForNetwork ? 'ACADEMIC' : null);
  const masked = Boolean(current || credential || !checked);
  const activityVisible = !credential && checked && current?.kind === 'activity';
  const detailRoute = current?.kind === 'activity' ? current : lastActivity;
  const servicesVisible = !credential && checked && current?.kind === 'services';
  const campusScope = useMemo(() => ({ api, access, revision, bindingRevision }), [api, access, revision, bindingRevision]);
  const showExams = !!access && !masked && (tab === 'home' || tab === 'exams');
  const academicPage = showExams || (!!access && !masked && tab === 'grades');
  const loadSemesters = useCallback((signal: AbortSignal) => api.semesters(project, signal), [api, project]);
  const semesterCatalog = useSnapshot(cache, JSON.stringify(['catalog', project]), semesters,
    useRetainedRead(academicPage, project ?? '', loadSemesters, DIRECTORY_REFRESH, campusScope), !!offlineOwner);
  const catalog = semesterCatalog.state.type === 'ready' ? semesterCatalog.state.data : undefined;
  const semester = catalog?.currentSemesterId;
  const loadExams = useCallback((signal: AbortSignal, manual: boolean) =>
    api.examSchedule(semester!, project, manual, signal), [api, project, semester]);
  const officialExams = useSnapshot(cache, semester ? JSON.stringify(['exams', project, semester]) : '', examSchedule,
    useRetainedRead(showExams && !!semester && !semesterCatalog.cached, JSON.stringify([project, semester]),
      loadExams, ACTIVITY_REFRESH, campusScope), !!offlineOwner);
  const examState = officialExams.state;
  const retryCatalog = semesterCatalog.retry;
  useEffect(() => {
    if (examState.type === 'error' && examState.kind === 'selection') retryCatalog();
  }, [examState, retryCatalog]);
  const refreshExams = () => {
    if (!semester || semesterCatalog.cached) retryCatalog();
    else officialExams.retry();
  };
  const activityCache = useMemo(() => new RetainedReadCache<Awaited<ReturnType<CampusApi['browseActivities']>>>(), [campusScope]);
  const [integrationRevision, setIntegrationRevision] = useState(0);
  const integrationScope = useMemo(() => ({ campusScope, integrationRevision }), [campusScope, integrationRevision]);
  const campusBinding = useRetainedRead(!!session && !masked && (tab === 'activities' || tab === 'account'),
    'integrations', api.integrations, ACTIVITY_REFRESH, integrationScope);
  const refreshBindings = campusBinding.retry;
  useEffect(() => api.onPlatformChanged(() => {
    // Keep a failed profile check visible. Resetting its scope here would start the same check again.
    if (!masked && tab === 'account') refreshBindings();
    else setIntegrationRevision(value => value + 1);
  }), [api, masked, tab, refreshBindings]);
  useEffect(() => {
    if (access) return onReconnect(() => setIntegrationRevision(value => value + 1));
  }, [access]);

  /** Restores the app session against Java independently of school authorization. */
  useEffect(() => {
    const controller = new AbortController();
    restoring.current = controller;
    let slow: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const reconnect = () => {
      if (!controller.signal.aborted && AppState.currentState === 'active') setRestoreAttempt(value => value + 1);
    };
    const foreground = AppState.addEventListener('change', state => {
      if (retryTimer && state === 'active') reconnect();
    });
    const unsubscribe = onReconnect(() => { if (retryTimer) reconnect(); });
    async function restore() {
      let cached: z.infer<typeof savedSession> | undefined;
      try {
        const value = await SecureStore.getItemAsync(api.sessionStorageKey);
        if (controller.signal.aborted) return;
        if (!value) { setOfflineOwner(undefined); setWaitingForNetwork(false); return; }
        cached = savedSession.parse(JSON.parse(value));
        api.setSession(cached.accessToken);
        const localOwner = cached.ownerId;
        if (localOwner && recentVerification(cached.verifiedAt)) {
          slow = setTimeout(() => {
            if (controller.signal.aborted) return;
            timetableCache.activate(localOwner);
            setOfflineOwner(localOwner);
            setChecked(true);
          }, 1200);
        }
        const owner = await api.me(controller.signal);
        if (controller.signal.aborted) return;
        if (cached.ownerId && cached.ownerId !== owner.id) throw new AppError('authentication', undefined, 'INVALID_TOKEN');
        api.setSession(cached.accessToken, owner);
        timetableCache.activate(owner.id);
        setWaitingForNetwork(false);
        setOfflineOwner(undefined);
        setRestoredChat(Boolean(cached.chatId));
        setSession({ ...cached, chatId: cached.chatId ?? newConversationId(), user: owner, verifiedAt: Date.now() });
      } catch (error) {
        if (!controller.signal.aborted) {
          clearTimeout(slow);
          api.setSession(null);
          const recovery = recoveryAfterFailure(error, cached);
          setWaitingForNetwork(recovery.kind === 'retry');
          if (recovery.kind === 'revoked') {
            setChecked(false);
            setOfflineOwner(undefined);
            await api.forgetPasswords();
            await SecureStore.deleteItemAsync(academicKey).catch(() => {});
            await timetableCache.clear().catch(() => {});
            await SecureStore.deleteItemAsync(api.sessionStorageKey).catch(() => {});
          } else if (recovery.kind === 'retry') {
            if (recovery.offlineOwner) timetableCache.activate(recovery.offlineOwner);
            setOfflineOwner(recovery.offlineOwner);
            retryTimer = setTimeout(reconnect, Math.min(60_000, 5000 * 2 ** Math.min(restoreAttempt, 4)));
          } else {
            setOfflineOwner(undefined);
          }
        }
      } finally {
        clearTimeout(slow);
        if (!controller.signal.aborted) setChecked(true);
      }
    }
    void restore();
    return () => {
      clearTimeout(slow);
      clearTimeout(retryTimer);
      unsubscribe();
      foreground.remove();
      controller.abort();
    };
  }, [api, academicKey, timetableCache, restoreAttempt]);

  /** Persist the current chat ID alongside its verified application token. */
  useEffect(() => {
    if (!session) return;
    const { accessToken, chatId } = session;
    void SecureStore.setItemAsync(api.sessionStorageKey, JSON.stringify({ accessToken, chatId, ownerId: session.user.id, verifiedAt: session.verifiedAt })).catch(() => {});
  }, [api, session]);

  const push = (route: Overlay) => {
    if (route.kind === 'services') setServicesVisited(true);
    if (route.kind === 'activity') setLastActivity(route);
    setStack(previous => [...previous, route]);
  };
  const back = () => setStack(previous => previous.slice(0, -1));
  const openCourse = useCallback((preview: CourseOccurrence) => setStack(previous =>
    [...previous, { kind: 'course', id: String(preview.id), preview, scope: campusScope }]), [campusScope]);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const changed = (date?: string) => setCourseChange(old => ({ date, revision: (old?.revision ?? 0) + 1 }));
  const rawNavigate = (next: Tab) => {
    Keyboard.dismiss();
    setTab(next);
    setStack(previous => previous.length ? [] : previous);
    setVisited(previous => previous.has(next) ? previous : new Set([...previous, next]));
  };

  /** Opens the required platform and retains only the typed original read and its current owner. */
  function authorize(platform: Platform, question?: string) {
    setAuth({ platform: session ? platform : 'ACADEMIC', question, owner: session?.user.id });
  }

  /** Opens a tab and lets the visible page use its existing authorization snapshot. */
  function navigate(next: Tab) {
    ++attempt.current;
    if (next === 'chat' && tab !== 'chat') chatOrigin.current = tab;
    rawNavigate(next);
    if (next === 'activities' && !session) authorize('ACADEMIC');
  }

  /** Refresh the authenticated identity and safely resume the user-selected read when ownership matches. */
  function finishAuthorization(next?: Login) {
    setBindingRevision(value => value + 1);
    if (next) {
      const sameSession = session?.user.id === next.user.id && session.accessToken === next.accessToken;
      if ((session?.user.id ?? offlineOwner) && (session?.user.id ?? offlineOwner) !== next.user.id) {
        void cache?.clear();
        void timetableCache.clear().catch(() => {});
      }
      timetableCache.activate(next.user.id);
      setOfflineOwner(undefined);
      api.setSession(next.accessToken, next.user);
      setSession({ ...next, chatId: sameSession ? session.chatId : newConversationId(), verifiedAt: Date.now() });
      setGuest(false);
      if (!sameSession) {
        setLastActivity(undefined);
        leaveForm.current = undefined;
        setLeaveCompletion(undefined);
        setStack(previous => previous.filter(route => route.kind !== 'cpdaily' || route.action?.kind !== 'DRAFT'));
        setRestoredChat(false); setCourseChange(undefined); setResume(undefined); setRevision(value => value + 1);
      }
    }
    if (auth?.question && (!auth.owner || auth.owner === (next?.user.id ?? session?.user.id))) {
      setResume({ question: auth.question, sequence: ++attempt.current });
      rawNavigate('chat');
    }
    setAuth(null);
  }

  /** Clears private UI, removes the device token and returns to the academic login gate. */
  function clearSession() {
    restoring.current?.abort();
    void api.forgetPasswords();
    setWaitingForNetwork(false);
    void cache?.clear();
    ++attempt.current; api.setSession(null); setSession(null); setAuth(null); setResume(undefined);
    setOfflineOwner(undefined);
    setOfflineTab('schedule');
    void timetableCache.clear().catch(() => {});
    setLastActivity(undefined);
    leaveForm.current = undefined;
    setLeaveCompletion(undefined);
    setGuest(false); setRestoredChat(false); setCourseChange(undefined); setMyActivitiesRequest(0); rawNavigate('home'); setRevision(value => value + 1);
    void SecureStore.deleteItemAsync(api.sessionStorageKey).catch(() => {});
  }

  /** Start a fresh chat for the current app session and hide the old task shortcut. */
  function startNewChat() {
    setRestoredChat(false);
    setResume(undefined);
    leaveForm.current = undefined;
    setLeaveCompletion(undefined);
    if (session) setSession({ ...session, chatId: newConversationId() });
  }

  async function endLeaveDraft(target: LeaveCompletion) {
    if (target.chatId !== chatId || leaveCompletionRequest.current) return;
    const controller = new AbortController();
    leaveCompletionRequest.current = controller;
    setLeaveCompletion({ ...target, error: undefined });
    try {
      const response = await api.ask(`结束请假草稿 #${target.taskId} #${target.revision}`, target.chatId, controller.signal);
      if (response.outcome === 'ERROR' && response.error_code !== 'STALE_LEAVE_DRAFT') throw new AppError('server', response.answer);
    } catch (error) {
      if (!controller.signal.aborted) setLeaveCompletion({ ...target, error: errorMessage(error) });
    } finally {
      if (leaveCompletionRequest.current === controller) leaveCompletionRequest.current = null;
    }
  }

  function submittedLeave(draft: LeaveDraftAction) {
    leaveForm.current = undefined;
    if (chatId && draft.task_id && draft.task_revision) {
      void endLeaveDraft({ chatId, taskId: draft.task_id, revision: draft.task_revision });
    }
  }

  const account = () => navigate('account');
  const authorizeSecond = () => authorize('SECOND_CLASSROOM');
  const shellBack = useRef<() => boolean>(() => false);
  // Keep one base listener. Visible panels can handle Back first, even after a tab change.
  useEffect(() => {
    shellBack.current = () => {
      if (auth) { setAuth(null); return true; }
      if (current) { back(); return true; }
      if (tab === 'chat') { rawNavigate(chatOrigin.current); return true; }
      if (tab !== 'home') { navigate('home'); return true; }
      return false;
    };
  });
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => shellBack.current());
    return () => sub.remove();
  }, []);

  if (checked && waitingForNetwork && !offlineOwner && !session) return <View style={styles.content}>
    <StatusBox title="等待联网核验登录状态" action={{ title: '重新连接', run: () => setRestoreAttempt(value => value + 1) }}>
      已保留本机登录信息，连接恢复后会自动重试。核验完成前暂不显示个人数据。
    </StatusBox>
    <Button title="退出本机登录" quiet onPress={clearSession} />
  </View>;
  if (checked && offlineOwner && !session) return <View style={styles.root}>
    <View style={{ padding: 12, gap: 8 }}>
      <StatusBox title="正在显示本机缓存" action={{ title: '重新连接', run: () => setRestoreAttempt(value => value + 1) }}>
        网络较慢或暂时不可用，请联网核对最新安排。
      </StatusBox>
      <View style={c.row}>
        {(['schedule', 'exams', 'grades'] as const).map(id => <Chip key={id} selected={offlineTab === id}
          text={{ schedule: '课表', exams: '考试', grades: '成绩' }[id]} onPress={() => setOfflineTab(id)} />)}
        <IconButton name="log-out-outline" label="退出并清除学业缓存" onPress={clearSession} />
      </View>
    </View>
    {offlineTab === 'schedule' ? <TimetableScreen api={api} active signed offline cache={timetableCache} changed={() => {}} owner={offlineOwner}
      exams={exams.rows} authorize={() => {}} open={() => {}} />
      : offlineTab === 'grades' ? <GradeCenter offline api={api} cache={cache} scope={campusScope} currentId={semester} />
      : <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.sectionTitle}>教务考试</Text>
        {examState.type === 'ready' ? examState.data.tasks.length ? examState.data.tasks.map(task =>
          <Panel key={task.examTaskId}><Text style={c.label}>{task.courseName}</Text>
            <Text style={styles.subtitle}>{task.date}　{task.timeStart}–{task.timeEnd}　{task.placeName}</Text></Panel>)
          : <StatusBox title="上次同步时本学期暂无考试" /> : <StatusBox title="暂无可显示的教务考试缓存" />}
        {exams.rows.map(item => <Panel key={item.id}><Text style={c.label}>个人提醒 · {item.name}</Text>
          <Text style={styles.subtitle}>{item.day}　{item.start}–{item.end}　{item.room}</Text></Panel>)}
      </ScrollView>}
  </View>;

  return <>
    <View pointerEvents={checked ? 'auto' : 'none'} style={masked && checked ? s.hidden : styles.root} importantForAccessibility={masked ? 'no-hide-descendants' : 'auto'}>
      <View key={revision} style={styles.root}>
        <MotionSurface active={tab === 'home' && (!checked || !masked)} style={tab === 'home' ? styles.root : s.hidden}>
          <HomeScreen cache={cache} restoring={!checked} cachedExams={officialExams.cached} keyboard={keyboardVisible} api={api} campusScope={campusScope} activityRevision={activityRevision} activityCache={activityCache} refreshVersion={courseChange?.revision} signed={!!session} active={tab === 'home' && (!checked || !masked)}
            ask={() => navigate('chat')} list={() => push({ kind: 'notices' })} open={id => push({ kind: 'notice', id })}
            schedule={() => navigate('schedule')} second={() => navigate('activities')} rooms={() => push({ kind: 'rooms' })}
            services={() => push({ kind: 'services' })} plan={() => push({ kind: 'plan' })}
            leave={() => push({ kind: 'cpdaily', section: 'leave' })} checkin={() => push({ kind: 'cpdaily', section: 'checkin' })}
            account={account} courseDetail={openCourse} activityDetail={id => push({ kind: 'activity', id })}
            officialExams={officialExams.state.type === 'ready' ? officialExams.state.data.tasks : undefined}
            manualExams={exams.rows} openExams={() => navigate('exams')} refreshExams={refreshExams} />
        </MotionSurface>
        {visited.has('schedule') && <MotionSurface active={tab === 'schedule' && !masked} style={tab === 'schedule' ? styles.root : s.hidden}>
          <TimetableScreen key={bindingRevision} api={api} ask={() => navigate('chat')} cache={timetableCache} owner={session?.user.id} exams={exams.rows} onEditorVisibility={setAssistantSuppressed} addedDate={courseChange?.date} refreshVersion={courseChange?.revision} active={tab === 'schedule' && !masked} signed={!!session} authorize={() => authorize('ACADEMIC')} open={openCourse} changed={changed} />
        </MotionSurface>}
        {visited.has('activities') && <MotionSurface active={tab === 'activities' && !masked} style={tab === 'activities' ? styles.root : s.hidden}>
          <ActivitiesScreen myActivitiesRequest={myActivitiesRequest} scope={campusScope} activityRevision={activityRevision} activityCache={activityCache}
            bound={campusBinding} openPortal={() => push({ kind: 'second-portal' })} api={api}
            openScanner={() => push({ kind: 'second-qr-scanner' })}
            active={tab === 'activities' && !masked} signed={!!session} authorize={authorizeSecond}
            open={(id, allowEnrollment) => push({ kind: 'activity', id, allowEnrollment })} />
        </MotionSurface>}
        {visited.has('chat') && <MotionSurface active={tab === 'chat' && !masked} style={tab === 'chat' ? styles.root : s.hidden}>
          <ChatScreen key={chatId ?? 'guest'} close={() => rawNavigate(chatOrigin.current)} openPortal={() => push({ kind: 'second-portal' })} api={api} resume={resume} authorize={authorize} onCourseSaved={changed} viewSchedule={() => navigate('schedule')} open={id => push({ kind: 'notice', id })}
            active={tab === 'chat' && !masked} chatId={session?.chatId} restoredChat={restoredChat} onNewChat={startNewChat}
            leaveCompletion={currentCompletion} retryLeaveCompletion={() => { if (currentCompletion) void endLeaveDraft(currentCompletion); }}
            onLeaveCancelled={() => { leaveForm.current = undefined; }}
            openLeave={action => push({ kind: 'cpdaily', section: action.kind === 'CHECKIN' ? 'checkin' : 'leave', action })}
            openCampus={card => {
              if (card.kind === 'COURSE' || card.kind === 'ACTIVITY') {
                push(card.kind === 'COURSE' ? { kind: 'course', id: card.id } :
                  { kind: 'activity', id: card.id, allowEnrollment: card.activityMode === 'DETAIL' ? undefined : canEnroll(card) });
              } else if (card.kind === 'GRADE' && card.id === 'overview') {
                navigate('grades');
              } else if (card.kind === 'PLAN' && /^[1-9]\d{0,18}$/.test(card.id) && card.title !== '培养方案课程详情') {
                push({ kind: 'plan-course', id: card.id });
              } else {
                push({ kind: 'campus-card', card });
              }
            }} />
        </MotionSurface>}
        {visited.has('exams') && <MotionSurface active={tab === 'exams' && !masked} style={tab === 'exams' ? styles.root : s.hidden}>
          <ExamsScreen key={access ?? 'guest'} api={api} catalog={catalog} catalogState={semesterCatalog.state}
            official={officialExams} refreshOfficial={refreshExams} scope={campusScope} project={project}
            pickProject={id => { if (access) setAcademicProject({ access, id }); }} exams={exams} onEditorVisibility={setAssistantSuppressed} signed={!!session} active={tab === 'exams' && !masked} authorize={() => authorize('ACADEMIC')} />
        </MotionSurface>}
        {visited.has('grades') && <MotionSurface active={tab === 'grades' && !masked} style={tab === 'grades' ? styles.root : s.hidden}>
          {session ? <GradeCenter cache={cache} key={JSON.stringify([project, bindingRevision])} api={api} scope={campusScope} project={project} currentId={catalog?.currentSemesterId} active={tab === 'grades' && !masked} /> : <>
            <Heading title="我的成绩" /><View style={styles.content}><StatusBox title="登录后查看成绩"
              action={{ title: '前往登录', run: () => authorize('ACADEMIC') }} /></View>
          </>}
        </MotionSurface>}
        {visited.has('account') && <MotionSurface active={tab === 'account' && !masked} style={tab === 'account' ? styles.root : s.hidden}>
          <AccountScreen api={api} scope={integrationScope} binding={campusBinding} onAuthorizationChanged={(platform, disconnected) => {
            if (platform === 'ACADEMIC' && disconnected) {
              void cache?.clear();
              void timetableCache.clear();
              if (ownerId) timetableCache.activate(ownerId);
            }
            setBindingRevision(value => value + 1);
          }}
            checkForUpdate={checkForUpdate} session={session} active={tab === 'account' && !masked} authorize={authorize}
            onLogout={clearSession} openGrades={() => navigate('grades')} openExams={() => navigate('exams')} openTimetable={() => navigate('schedule')}
            openSecond={() => { setMyActivitiesRequest(value => value + 1); navigate('activities'); }} openLeave={() => push({ kind: 'cpdaily', section: 'leave' })} openCheckin={() => push({ kind: 'cpdaily', section: 'checkin' })} openAssistant={() => push({ kind: 'assistant-history' })} />
        </MotionSurface>}
        {!masked && !keyboardVisible && !assistantSuppressed && tab !== 'home' && tab !== 'chat' && tab !== 'schedule' && <HomeAiAssistant
          state="DOCKED" open={() => navigate('chat')} />}
      </View>
      {tab !== 'chat' && !keyboardVisible && <View style={s.navigationWrap}>
        <View style={s.navigation}>
          {destinations.map(dest => {
            const active = tab === dest.id;
            return <MotionPressable accessibilityRole="tab" accessibilityState={{ selected: active }} key={dest.id}
              testID={`tab-${dest.id}`} onPress={() => navigate(dest.id)} style={s.tab} scaleTo={0.94}>
              <View style={[s.tabPill, active && s.tabPillActive]}>
                <Icon
                  name={active ? dest.activeIcon : dest.icon}
                  color={active ? colors.forest : colors.muted}
                  size={21}
                />
              </View>
              <Text style={[s.tabTitle, active && s.titleActive]} numberOfLines={1}>{dest.label}</Text>
            </MotionPressable>;
          })}
        </View>
      </View>}
    </View>
    {credential && <PlatformLogin key={credential} api={api} platform={credential} identity={session?.user.studentId}
      academicLogin={finishAuthorization} secondLogin={finishAuthorization} cpdailyLogin={finishAuthorization}
      back={auth ? () => setAuth(null) : undefined} guest={!auth && !session ? () => setGuest(true) : undefined} />}
    {!credential && checked && <>
    {noticesInStack && <View style={current?.kind === 'notices' ? styles.root : s.hidden}>
      <View style={s.overlayHeader}><IconButton label="返回首页" name="arrow-back" onPress={back} testID="notices-back" /></View>
      <NoticesScreen api={api} open={id => push({ kind: 'notice', id })} />
    </View>}
    {current?.kind === 'assistant-history' && <AssistantCourseHistory api={api} back={back} changed={changed} />}
    {current?.kind === 'second-portal' && <SecondClassPortal api={api} back={back} authorize={() => { back(); authorizeSecond(); }} />}
    {current?.kind === 'second-qr-scanner' && <SecondClassQrScanner back={back} openPortal={() => setStack(previous =>
      previous.at(-1)?.kind === 'second-qr-scanner' ? [...previous.slice(0, -1), { kind: 'second-portal' }] : previous)} />}
    {current?.kind === 'cpdaily' && <CpdailyScreen key={current.section + ':' + (session?.user.id ?? 'guest')} owner={session?.user.id} section={current.section} entry={current.action} api={api} signed={!!session} studentId={session?.user.studentId}
      savedForm={leaveForm.current?.chatId === chatId ? leaveForm.current?.snapshot : undefined}
      onDraftFormChange={rememberLeaveForm} onDraftSubmitted={submittedLeave}
      authorize={() => authorize(session ? 'CPDAILY' : 'ACADEMIC')} back={back} />}
    {current?.kind === 'notice' && <DetailScreen key={current.id} id={current.id} api={api} back={back} />}
    {current?.kind === 'course' && <CourseDetail key={revision + ':' + bindingRevision + ':' + current.id} id={current.id} api={api} back={back}
      preview={current.scope === campusScope ? current.preview : undefined} changed={changed} />}
    {current?.kind === 'rooms' && <ClassroomDirectory api={api} signed={!!session} authorize={account} back={back}
      open={building => push({ kind: 'room-building', building })} />}
    {current?.kind === 'room-building' && <ClassroomBrowser api={api} building={current.building} back={back} />}
    {current?.kind === 'plan' && <TrainingPlan api={api} signed={!!session} authorize={account} back={back}
      open={id => push({ kind: 'plan-course', id })} />}
    {current?.kind === 'plan-course' && <TrainingCourse api={api} id={current.id} back={back} />}
    {current?.kind === 'campus-card' && <CampusCardDetail card={current.card} back={back} />}
    </>}
    {detailRoute && <View style={activityVisible ? styles.root : s.hidden}>
      <ActivityDetail key={revision + ':' + detailRoute.id} id={detailRoute.id} api={api} back={back}
        active={activityVisible} scope={campusScope} activityRevision={activityRevision}
        openPortal={() => push({ kind: 'second-portal' })} onParticipationChanged={() => setActivityRevision(value => value + 1)}
        allowEnrollment={detailRoute.allowEnrollment} />
    </View>}
    {servicesVisited && <View style={servicesVisible ? styles.root : s.hidden}>
      <CampusServices api={api} back={back} active={servicesVisible} />
    </View>}
  </>;
}

const s = StyleSheet.create({
  hidden: { display: 'none' },
  navigationWrap: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    backgroundColor: colors.paper,
  },
  navigation: {
    flexDirection: 'row',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.card,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    boxShadow: '0 6px 22px rgba(24,24,27,0.06)',
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 50, gap: 3 },
  tabPill: {
    height: 30,
    width: '86%',
    maxWidth: 48,
    borderRadius: 15,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPillActive: { backgroundColor: colors.soft },
  tabTitle: { color: colors.muted, fontSize: 12, fontWeight: '600', letterSpacing: 0.1 },
  titleActive: { color: colors.forestDeep, fontWeight: '800' },
  overlayHeader: { paddingHorizontal: 20, paddingTop: 8 },
});
