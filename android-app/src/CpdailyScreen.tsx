import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, Image, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as ImagePicker from 'expo-image-picker';
import { type CampusApi, errorMessage } from './api';
import { prepareUploadImage } from './uploadImage';
import { c, campusDay, Chip, Field, InfoRow, LinkCard, Panel, ReadError, SegmentedTabs, StatusBadge, useCampusRead } from './campusUi';
import type {
  CpdailyChannel,
  CpdailyTask,
  LeaveAction,
  LeaveDraftAction,
  LeaveForm,
  LeaveFormSnapshot,
} from './contracts';
import { restoreLeaveForm } from './contracts';
import { openLink } from './DetailScreen';
import {
  CpdailyCcPickerModal,
  CpdailyTimePickerModal,
  openCpdailyApp,
  openCpdailyCheckinApp,
  openCpdailyLeaveApp,
} from './CpdailyWidgets';
import { AppError } from './network';
import { ccPersonLabel, checkinState, chooseLeaveReason, expandLeaveReason, formatLeaveDuration, leaveApproverId,
  leaveReasonShortcuts, leaveReportRule, leaveStatus, selectLeaveType } from './cpdailyPresentation';
import { checkLeaveLocation, currentCpdailyLocation } from './cpdailyLocation';
import { CpdailyAuthPanel } from './PlatformLogin';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
import type { Remote } from './useRemote';

export type CpdailySection = 'leave' | 'checkin';
type Route =
  | { kind: 'main' }
  | { kind: 'report' }
  | { kind: 'detail'; id: string; fromReport?: boolean; receipt?: Receipt }
  | { kind: 'apply'; intent?: LeaveDraftAction['leave_type'] }
  | { kind: 'task'; channel: CpdailyChannel; task: CpdailyTask };

const channels = {
  sign: { title: '辅导员签到', entry: '签到' },
  attendance: { title: '专用查寝', entry: '查寝' },
  dorm: { title: '宿管查寝', entry: '宿管查寝' },
} satisfies Record<CpdailyChannel, { title: string; entry: string }>;

type Bind = { reconnect: () => void };
type PageProps = { api: CampusApi } & Bind;
type FetchState<T> = { state: Remote<T>; retry: () => void };

function Result<T>({ resource, reconnect, children }: {
  resource: FetchState<T>; reconnect: () => void; children: (value: T) => ReactNode;
}) {
  const { state, retry } = resource;
  if (state.type === 'loading') return <StatusBox title="正在读取今日校园" busy />;
  if (state.type === 'error') return state.kind === 'binding'
    ? <StatusBox title="请授权今日校园" action={{ title: '去授权', run: reconnect }}>{state.message}</StatusBox>
    : <ReadError error={state.message} retry={retry} />;
  return children(state.data);
}

export function CpdailyScreen({ api, section, entry, signed, owner, studentId, authorize, back, savedForm, onDraftFormChange, onDraftSubmitted }: {
  api: CampusApi; section: CpdailySection; entry?: LeaveAction; signed: boolean; owner?: string; studentId?: string;
  authorize: () => void; back: () => void;
  savedForm?: LeaveFormSnapshot;
  onDraftFormChange?: (snapshot: LeaveFormSnapshot) => void;
  onDraftSubmitted?: (draft: LeaveDraftAction) => void;
}) {
  const [route, setRoute] = useState<Route>(() => entry?.kind === 'DRAFT'
    ? { kind: 'apply', intent: entry.leave_type } : { kind: entry?.kind === 'REPORT' ? 'report' : 'main' });
  const [form, setForm] = useState(() => restoreLeaveForm(entry?.kind === 'DRAFT' ? entry : undefined, savedForm));
  const update = (patch: Partial<LeaveForm>) => setForm(value => ({ ...value, ...patch }));
  const [login, setLogin] = useState(false);
  const [revision, setRevision] = useState(0);
  const disconnect = useOperation();
  const home = () => setRoute({ kind: 'main' });
  const reconnect = useCallback(() => setLogin(true), []);
  const goBack = () => {
    if (login) setLogin(false);
    else if (route.kind === 'detail' && route.fromReport) setRoute({ kind: 'report' });
    else if (route.kind !== 'main' && !entry) home();
    else back();
  };
  const title = login ? '连接今日校园' : route.kind === 'apply' ? '我要请假' : route.kind === 'detail' ? '请假详情'
    : route.kind === 'task' ? '查寝任务详情' : route.kind === 'report' ? '办理销假' : section === 'leave' ? '请假' : '查寝与签到';

  const fullForm = signed && !login && route.kind === 'apply';
  const focusedLeave = signed && !login && section === 'leave';
  useEffect(() => {
    if (route.kind === 'apply' && entry?.kind === 'DRAFT' && entry.task_id) onDraftFormChange?.({ source: entry, form });
  }, [entry, form, route.kind, onDraftFormChange]);
  return <View style={styles.root} testID={'cpdaily-' + section}>
    <View style={s.topBar}>
      <IconButton name="arrow-back" label="返回" onPress={goBack} />
      {focusedLeave && route.kind !== 'main' && <IconButton name="close" label="关闭" onPress={back} />}
      <Text accessibilityRole="header" style={[styles.sectionTitle, { flex: 1 }, focusedLeave && { textAlign: 'center' }]}>{title}</Text>
      {focusedLeave ? <Button title="反馈" quiet onPress={() => Alert.alert('今日校园反馈', '请到今日校园的请假页面使用反馈入口。', [
        { text: '取消', style: 'cancel' }, { text: '打开今日校园', onPress: () => void openCpdailyApp() },
      ])} /> : signed && !login && <Chip text="授权管理" onPress={() => setLogin(true)} />}
    </View>
    {fullForm ? <Apply aiDraft={entry?.kind === 'DRAFT'} preferenceKey={owner ? api.sessionStorageKey + '.approver.' + owner : undefined} api={api} reconnect={reconnect} form={form} update={update} intent={route.intent}
      complete={receipt => {
        if (entry?.kind === 'DRAFT') onDraftSubmitted?.(entry);
        setForm(restoreLeaveForm());
        setRoute({ kind: 'detail', id: receipt.id, receipt });
      }} records={home} /> : focusedLeave && route.kind === 'detail'
      ? <LeaveDetail key={route.id} api={api} id={route.id} receipt={route.receipt} reconnect={reconnect} onWithdrawn={home} />
      : <ScrollView key={login ? 'login' : route.kind + revision} contentContainerStyle={[styles.content, { gap: 12, paddingBottom: 36 }]}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {!signed ? <StatusBox title="请先登录青途" action={{ title: '去登录', run: authorize }} />
        : login ? <CpdailyAuthPanel api={api} studentId={studentId} onConnected={() => { setLogin(false); setRevision(v => v + 1); }} />
        : route.kind === 'report' ? <ReportCenter api={api} reconnect={reconnect}
          openDetail={id => setRoute({ kind: 'detail', id, fromReport: true })} backToList={home} />
        : route.kind === 'task' ? <CheckinDetail api={api} channel={route.channel} task={route.task} reconnect={reconnect} />
        : section === 'leave' ? <Leaves api={api} reconnect={reconnect}
          report={() => setRoute({ kind: 'report' })}
          open={id => setRoute({ kind: 'detail', id })} initialPending={entry?.kind === 'RECORDS' && entry.pending_withdraw === true} />
        : <Checkins api={api} reconnect={reconnect} open={(channel, task) => setRoute({ kind: 'task', channel, task })} />}
      {signed && !login && route.kind === 'main' && <>
        {disconnect.problem ? <StatusBox title="解除授权未完成">{disconnect.problem}</StatusBox> : null}
        <Button title="解除今日校园授权" quiet busy={disconnect.busy} disabled={disconnect.busy}
          onPress={() => void disconnect.run(async signal => {
            await api.cpdailyDisconnect(signal);
            if (!signal.aborted) setRevision(value => value + 1);
          })} />
      </>}
    </ScrollView>}
    {focusedLeave && route.kind === 'main' && <View style={s.footer}>
      <Button title="我要请假" onPress={() => { setForm(restoreLeaveForm()); setRoute({ kind: 'apply' }); }} />
    </View>}
  </View>;
}

function useOperation() {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  async function run(action: (signal: AbortSignal) => Promise<void>, onError = errorMessage) {
    if (pending.current) return;
    const operation = new AbortController();
    pending.current = operation;
    setBusy(true);
    setProblem('');
    try { await action(operation.signal); }
    catch (error) { if (!operation.signal.aborted) setProblem(onError(error)); }
    finally {
      if (pending.current === operation) { pending.current = null; setBusy(false); }
    }
  }
  return { busy, problem, setProblem, run };
}

function Leaves({ api, reconnect, report, open, initialPending }: PageProps & {
  report: () => void; open: (id: string) => void; initialPending?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<'all' | 'pending'>(initialPending ? 'pending' : 'all');
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaves(page, signal), [api, page]);
  const resource = useCampusRead(true, load);
  useRefreshOnReturn(resource.retry);
  return <>
    <Button title="打开今日校园 App" icon="open-outline" quiet
      testID="cpdaily-open-official-leave-home" onPress={() => void openCpdailyLeaveApp()} />
    <Result resource={resource} reconnect={reconnect}>{data => {
    const records = data.rows.map(row => ({ row, state: leaveStatus(row) }));
    const rows = filter === 'pending' ? records.filter(record => record.state.pending) : records;
    return <>
      <Panel>
        <View style={c.row}>
          <Button title="办理销假" onPress={report} />
          <Button title="刷新" quiet onPress={resource.retry} />
        </View>
      </Panel>
      <Panel>
        <SegmentedTabs items={[{ id: 'all', label: '全部记录' }, { id: 'pending', label: '待审批' }]}
          value={filter} onChange={value => { setFilter(value); setPage(1); }} />
        {rows.length ? rows.map(({ row, state }) => <View key={row.id} style={s.recordRow}>
          <Pressable accessibilityRole="button" onPress={() => open(row.id)} style={s.recordInfo}>
            <View style={s.rowBetween}>
              <Text style={c.label}>{row.type || '请假申请'}</Text>
              {!!row.submittedAt && <Text style={styles.subtitle}>{row.submittedAt}</Text>}
            </View>
            <Text style={styles.subtitle}>请假时间 {row.start} 至 {row.end}</Text>
            {state.completed && !!row.actualPeriod && <Text style={styles.subtitle}>实际休假时间 {row.actualPeriod}</Text>}
            <Text style={[styles.subtitle, state.overdue && s.overdueText]}>{state.text}</Text>
          </Pressable>
          <View style={c.row}>
            <Button title="查看审批进度" quiet onPress={() => open(row.id)} />
            {state.pending && <Button title="撤回请假" icon="arrow-undo-outline" quiet
              testID={`cpdaily-withdraw-entry-${row.id}`} onPress={() => open(row.id)} />}
          </View>
        </View>) : <Text style={styles.subtitle}>{filter === 'pending'
          ? (data.more || page > 1 ? '本页暂无待审批假条' : '暂无待审批假条') : '暂无请假记录'}</Text>}
      </Panel>
      {(page > 1 || data.more) && <View style={c.row}>
        <Button title="上一页" quiet disabled={page === 1} onPress={() => setPage(value => value - 1)} />
        <Text style={styles.subtitle}>第 {page} 页</Text>
        <Button title="下一页" quiet disabled={!data.more || page >= 500} onPress={() => setPage(value => value + 1)} />
      </View>}
    </>;
  }}</Result></>;
}

function ReportCenter({ api, reconnect, openDetail, backToList }: PageProps & {
  openDetail: (id: string) => void; backToList: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.cpdailyUnreportedLeaves(signal), [api]);
  const resource = useCampusRead(true, load);
  const { busy, problem, run } = useOperation();
  const [needNativeApp, setNeedNativeApp] = useState(false);
  useRefreshOnReturn(resource.retry);

  return <Result resource={resource} reconnect={reconnect}>{data => {
    if (!data.items.length) {
      return <Panel>
        {data.partial ? <StatusBox title="待销假记录尚未核对完整">请刷新或到今日校园核对，尤其注意已逾期的假条。</StatusBox>
          : <StatusBox title="暂未查到待销假的请假单" />}
        <View style={c.row}>
          <Button title="查看全部请假记录" quiet onPress={backToList} />
          <Button title="刷新状态" quiet onPress={resource.retry} />
        </View>
        <Button title="打开今日校园核对" quiet onPress={() => void openCpdailyLeaveApp()} />
      </Panel>;
    }
    return <>
      {data.partial && <StatusBox title="部分记录尚未核实">以下仅显示已核实可销假的假条，请在今日校园核对其余记录。</StatusBox>}
      <Text style={styles.subtitle}>确认后读取手机精确位置，并按学校设置的围栏校验。</Text>
      {data.items.map(item => {
        const overdue = leaveStatus(item.leave).overdue;
        return (
        <Panel key={item.leave.id}>
          <View style={s.rowBetween}>
            <Text style={c.label}>{item.leave.type || '请假单'}</Text>
            <StatusBadge text={overdue ? '销假逾期' : '待销假'} warning={overdue} />
          </View>
          <InfoRow label="请假时间" value={`${item.leave.start} 至 ${item.leave.end}`} />
          <InfoRow label="请假原因" value={item.leave.reason} />
          {item.reportPlaces.length > 0 && <InfoRow label="允许围栏" value={item.reportPlaces.join('、')} />}
          <View style={c.row}>
            <Button
              title="确认销假"
              busy={busy}
              disabled={busy}
              onPress={() => {
                Alert.alert('确认提交销假？', '青途将读取本次手机实时位置并提交销假。', [
                  { text: '取消', style: 'cancel' },
                  {
                    text: '确认销假',
                    onPress: () => void run(async signal => {
                      setNeedNativeApp(false);
                      const position = await currentCpdailyLocation(signal);
                      await api.cpdailyReportLeave(item.leave.id, position, signal);
                      if (!signal.aborted) {
                        Alert.alert('销假已提交', '请以学校回读的状态为准。');
                        resource.retry();
                      }
                    }, err => {
                      if (err instanceof AppError && err.kind === 'binding') reconnect();
                      if (err instanceof AppError && err.kind === 'selection') setNeedNativeApp(true);
                      return errorMessage(err);
                    }),
                  },
                ]);
              }}
            />
            <Button title="查看详情" quiet onPress={() => openDetail(item.leave.id)} />
          </View>
        </Panel>
      ); })}

      {!!problem && <StatusBox title="销假操作提示">{problem}</StatusBox>}
      <Button title="打开今日校园 App 销假" quiet={!needNativeApp}
        onPress={() => void openCpdailyLeaveApp()} testID="cpdaily-open-official-report" />
      <Button title="刷新状态" quiet onPress={resource.retry} />
    </>;
  }}</Result>;
}

function LeaveDetail({ api, id, receipt, reconnect, onWithdrawn }: PageProps & {
  id: string; receipt?: Receipt; onWithdrawn: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaveDetail(id, signal), [api, id]);
  const resource = useCampusRead(true, load);
  const { busy, problem, run } = useOperation();
  const [needNativeApp, setNeedNativeApp] = useState(false);
  useRefreshOnReturn(resource.retry);

  const [tab, setTab] = useState<'info' | 'verification'>('info');
  const live = resource.state.type === 'ready' ? resource.state.data : undefined;
  const shareUrl = live?.shareUrl;
  const current = live ?? (resource.state.type === 'loading' && receipt?.verification === 'VERIFIED' ? receipt.detail : undefined);
  const openOfficial = () => { void openCpdailyLeaveApp(); };
  const requestWithdrawal = () => {
    if (!live) return;
    if (!live.canWithdraw) {
      Alert.alert('当前无法在青途撤回', '学校接口未返回可撤回权限，请在今日校园核对这张假条。', [
        { text: '关闭', style: 'cancel' },
        { text: '打开今日校园', onPress: openOfficial },
      ]);
      return;
    }
    Alert.alert('确认撤回该请假单？', '撤回后该条待审批假条将从今日校园删除。', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认撤回',
        style: 'destructive',
        onPress: () => void run(async signal => {
          await api.cpdailyWithdrawLeave(id, signal);
          if (signal.aborted) return;
          Alert.alert('已撤回请假单');
          onWithdrawn();
        }, err => {
          if (err instanceof AppError && err.kind === 'binding') reconnect();
          return errorMessage(err);
        }),
      },
    ]);
  };
  const content = (data: NonNullable<Receipt['detail']>) => {
    const state = leaveStatus(data.leave);
    return <>
    <SegmentedTabs items={[{ id: 'info', label: '请假信息' }, { id: 'verification', label: '核验二维码' }]}
      value={tab} onChange={setTab} />
    {tab === 'verification' ? <View testID="cpdaily-verification"><Panel>
      <Text style={c.label}>学校暂未提供可用核验入口</Text>
      <Button title="去今日校园 App 核验" quiet onPress={openOfficial} />
    </Panel></View> : <>
    <View style={[s.leaveStatusBanner, (state.pending || state.overdue) && s.leavePendingBanner,
      state.completed && s.leaveCompletedBanner]}>
      <Text style={styles.subtitle}>青途 · 今日校园同步</Text>
      <Text accessibilityRole="header" style={[s.leaveStatusText, state.overdue && s.overdueText]}>{state.text}</Text>
      {receipt && state.pending && <Text style={styles.subtitle}>申请已提交，等待审批</Text>}
      {(state.overdue || state.completed) && <Text style={styles.subtitle}>审批已通过</Text>}
      {data.leave.start && data.leave.end ? <Text style={styles.subtitle}>{data.leave.start} 至 {data.leave.end}</Text> : null}
    </View>
    <Panel>
      <Text accessibilityRole="header" style={c.label}>假条概况</Text>
      <InfoRow label="请假类型" value={data.leave.type || '学校未提供'} />
      <InfoRow label="需要离校" value={data.out ? '是' : '否'} />
      <InfoRow label="销假规则" value={leaveReportRule(data)} />
      <InfoRow label="实际休假时间" value={state.completed && data.leave.actualPeriod || '-'} />
      <InfoRow label="假条编号" value={data.leave.id} />
    </Panel>
    <Panel>
      <Text accessibilityRole="header" style={c.label}>我的请假申请</Text>
      {!!data.leave.submittedAt && <InfoRow label="提交时间" value={data.leave.submittedAt} />}
      <InfoRow label="开始时间" value={data.leave.start || '学校未提供'} />
      <InfoRow label="结束时间" value={data.leave.end || '学校未提供'} />
      {!!data.duration && <InfoRow label="请假时长" value={data.duration} />}
      {!!data.destination && <InfoRow label="目的地" value={data.destination} />}
      <InfoRow label="请假原因" value={data.leave.reason || '学校未提供'} />
      {!!data.applyLocation && <InfoRow label="发起位置" value={data.applyLocation} />}
      {data.ccNames.length > 0 && <InfoRow label="抄送人" value={data.ccNames.join('、')} />}
      {!!data.dormitory && <InfoRow label="宿舍信息" value={data.dormitory} />}
      {!!data.disclaimer && <Text style={styles.subtitle}>{data.disclaimer}</Text>}
    </Panel>
    <Panel>
      <Text accessibilityRole="header" style={c.label}>审批流程记录</Text>
      {data.approvalTimeline.map((step, index) => <View key={index} style={s.timelineStep}>
        <Icon name="ellipse-outline" size={15} color={colors.forest} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={c.label}>{[step.approver, step.node || timelineEvent(step.status)].filter(Boolean).join(' · ')}</Text>
          {!!step.time && <Text style={styles.subtitle}>{step.time}</Text>}
          {!!step.opinion && <InfoRow label="审批意见" value={step.opinion} />}
        </View>
      </View>)}
      {data.approvalTimeline.length === 0 && data.approvalSteps.map((step, index) =>
        <Text key={index} style={styles.subtitle}>{step}</Text>)}
      {data.approvalTimeline.length === 0 && data.approvalSteps.length === 0 &&
        <Text style={styles.subtitle}>学校暂未返回审批记录</Text>}
    </Panel>

    {data.canReport && <>
      {data.reportPlaces.length > 0 && <InfoRow label="学校销假围栏" value={data.reportPlaces.join('、')} />}
      <View style={c.row}>
        <Button
          title="使用手机定位销假"
          busy={busy}
          disabled={busy || !live}
          onPress={() => Alert.alert('确认提交销假？', '青途将读取本次手机实时位置并提交销假。', [
            { text: '取消', style: 'cancel' },
            { text: '确认销假', onPress: () => void run(async signal => {
              setNeedNativeApp(false);
              const position = await currentCpdailyLocation(signal);
              await api.cpdailyReportLeave(id, position, signal);
              if (!signal.aborted) resource.retry();
            }, err => {
              if (err instanceof AppError && err.kind === 'binding') reconnect();
              if (err instanceof AppError && err.kind === 'selection') setNeedNativeApp(true);
              return errorMessage(err);
            }) },
          ])}
        />
        <Button title="打开今日校园 App 销假" quiet={!needNativeApp} onPress={openOfficial} testID="cpdaily-open-official-report" />
      </View>
    </>}

    <Button title="刷新状态" quiet onPress={resource.retry} />
    </>}
  </>;
  };
  return <View style={c.grow}>
    <ScrollView contentContainerStyle={[styles.content, { gap: 12, paddingBottom: 24 }]}>
      {current ? content(current) : <>
        {receipt && resource.state.type === 'loading' && <StatusBox title="假条待核对">
          学校已返回假条编号，正在核对审批状态。
        </StatusBox>}
        <Result resource={resource} reconnect={reconnect}>{content}</Result>
      </>}
    </ScrollView>
    <View style={s.leaveActions}>
      {!!problem && <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{problem}</Text>}
      <View style={s.leaveActionRow}>
        {current && leaveStatus(current.leave).pending && <View style={s.leaveAction}>
          <Button title="撤回请假" icon="arrow-undo-outline" quiet busy={busy} disabled={busy || !live}
            testID="cpdaily-withdraw-leave" onPress={requestWithdrawal} />
        </View>}
        {shareUrl && <View style={s.leaveAction}>
          <Button title="打开官方假条" icon="document-text-outline" onPress={() => void openLink(shareUrl)}
            testID="cpdaily-open-shared-leave" />
        </View>}
        <View style={s.leaveAction}>
          <Button title="打开今日校园 App" icon="open-outline" quiet onPress={openOfficial}
            testID="cpdaily-official-screenshot" />
        </View>
      </View>
    </View>
  </View>;
}


function timelineEvent(status: string) {
  switch (status) {
    case '1': return '发起申请';
    case '2': return '发起催办';
    case '3': return '审批处理';
    case '5': return '销假记录';
    default: return '审批记录';
  }
}

type Receipt = Awaited<ReturnType<CampusApi['cpdailyLeaveConfirm']>>;

const leaveClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function Apply({ aiDraft, preferenceKey, api, reconnect, form, update, intent, complete, records }: PageProps & {
  aiDraft: boolean; preferenceKey?: string;
  form: LeaveForm; update: (patch: Partial<LeaveForm>) => void; intent?: LeaveDraftAction['leave_type'];
  complete: (receipt: Receipt) => void; records: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaveTypes(signal), [api]);
  const resource = useCampusRead(true, load, false);
  const { busy, problem, setProblem, run } = useOperation();
  const [phase, setPhase] = useState<'preview' | 'submit' | 'upload'>('preview');
  const [progress, setProgress] = useState<number | null>(null);
  const retryImage = useRef<ImagePicker.ImagePickerAsset | null>(null);
  const [photoUris, setPhotoUris] = useState<Record<string, string>>({});
  const [typeOpen, setTypeOpen] = useState(false);
  const [ccOpen, setCcOpen] = useState(false);
  const [picker, setPicker] = useState<{ target: 'start' | 'end'; kind: 'date' | 'clock' } | null>(null);
  const [preview, setPreview] = useState<Awaited<ReturnType<CampusApi['cpdailyLeavePreview']>> | null>(null);
  const [approverChoice, setApproverChoice] = useState<{ key: string; id: string }>();
  const [agreed, setAgreed] = useState(false);
  const { includePosition, ...fields } = form;
  const [remembered, setRemembered] = useState('');
  useEffect(() => {
    if (!aiDraft || !preferenceKey) return;
    let active = true;
    void SecureStore.getItemAsync(preferenceKey).then(id => {
      if (active && id) setRemembered(id);
    }).catch(() => {});
    return () => { active = false; };
  }, [aiDraft, preferenceKey]);
  const [unknown, setUnknown] = useState(false);
  const [official, setOfficial] = useState(false);
  const today = campusDay();
  const clock = leaveClock.format(new Date());
  const parts = (value: string) => value.replace('T', ' ').split(' ');
  const duration = formatLeaveDuration(form.start, form.end);
  const reasonLen = Array.from(form.reason.trim()).length;
  const selected = resource.state.type === 'ready' ? selectLeaveType(resource.state.data, form.type, intent) : undefined;
  const selectedCode = selected?.code;
  const minimumReasonLength = Math.max(10, selected?.reasonMin ?? 10);
  const reasonSuggestions = reasonLen < minimumReasonLength
    ? expandLeaveReason(form.reason).filter(reason => {
      const length = Array.from(reason).length;
      return length >= minimumReasonLength && length <= 300;
    }) : [];
  const fillReason = (options: readonly string[]) => {
    const reason = chooseLeaveReason(options, form.reason, minimumReasonLength);
    if (reason) useReason(reason);
  };
  const loadRules = useCallback(async (signal: AbortSignal) => {
    if (selectedCode === undefined) throw new Error('请先选择请假类型。');
    return { type: selectedCode, rules: await api.cpdailyLeaveFormRules(selectedCode, signal) };
  }, [api, selectedCode]);
  const rules = useCampusRead(selectedCode !== undefined, loadRules, false);
  const policy = rules.state.type === 'ready' && rules.state.data.type === selectedCode ? rules.state.data.rules : undefined;
  const start = form.start.trim().replace(' ', 'T');
  const end = form.end.trim().replace(' ', 'T');
  const approvalKey = JSON.stringify([selectedCode, start, end]);
  const loadApprovers = useCallback(async (signal: AbortSignal) => {
    if (selectedCode === undefined) throw new Error('请先选择请假类型。');
    return { key: approvalKey, flow: await api.cpdailyApproveFlow({ type: selectedCode, start, end }, signal) };
  }, [api, approvalKey, selectedCode, start, end]);
  const sendPosition = includePosition || !!policy?.locationRequired;
  const checkPosition = !!policy && !policy.officialReason && sendPosition;
  useEffect(() => {
    if (!checkPosition) return;
    const controller = new AbortController();
    void checkLeaveLocation(controller.signal);
    return () => controller.abort();
  }, [checkPosition]);
  const canLoadApprovers = selectedCode !== undefined && !!duration && !!policy && !policy.officialReason;
  const approvals = useCampusRead(canLoadApprovers, loadApprovers, false);
  const flow = canLoadApprovers && approvals.state.type === 'ready' && approvals.state.data.key === approvalKey
    ? approvals.state.data.flow : undefined;
  const preferredApprover = approverChoice?.key === approvalKey ? approverChoice.id : remembered;
  const chosenFlow = preview ?? flow;
  const approver = chosenFlow ? leaveApproverId(chosenFlow, preferredApprover) : '';
  const chooseApprover = (id: string, manual = false) => {
    setApproverChoice({ key: approvalKey, id });
    if (manual && preferenceKey) {
      setRemembered(id);
      void SecureStore.setItemAsync(preferenceKey, id).catch(() => {});
    }
  };
  const attachments = form.attachments ?? [];
  const maxAttachments = Math.min(selected?.maxAttachments ?? 4, policy?.maxAttachments ?? 4);
  const ccPeople = form.cc ?? [];
  const canAddAttachment = !!policy && !policy.officialReason && attachments.length < maxAttachments;
  const out = form.out || !!selected?.mustOut;
  const destinationValid = !out || /^[^/]+\/[^/]+\/[^/]+\/.+/.test(form.destination.trim());
  function firstProblem() {
    if (!selected) return '请选择请假类型';
    if (!policy) return rules.state.type === 'error' ? '请重试读取学校表单要求' : '正在读取学校表单要求…';
    if (policy.officialReason) return leaveRuleMessage(policy.officialReason);
    if (!duration) return '请填写起止时间，结束时间须晚于开始时间';
    if (!destinationValid) return '请用 / 分隔目的地的省、市、区和详细地址';
    if (out && form.phone.trim() && !/^[+0-9 -]{6,30}$/.test(form.phone.trim())) return '请检查联系电话（6 至 30 位）';
    if (out && policy.chooseAttendance && form.attendance == null) return '请选择晚上是否归寝';
    if (reasonLen < minimumReasonLength) return '请假原因还差 ' + (minimumReasonLength - reasonLen) + ' 字';
    if (reasonLen > 300) return '请将请假原因缩短到 300 字以内';
    if (attachments.length > maxAttachments) return '最多可添加 ' + maxAttachments + ' 个附件';
    if (policy.attachmentRequired && !attachments.length) return '请添加学校要求的附件';
    return '';
  }
  const issue = firstProblem();
  const valid = !issue;
  const hint = (!preview && issue) ? issue : !approver ? '请选择审批人'
    : preview?.disclaimer && !agreed ? '请阅读并确认学校声明' : '';

  function useReason(reason: string) {
    if (!form.reason.trim() || leaveReasonShortcuts.some(item => item.reasons.some(value => value === form.reason))) {
      update({ reason });
      return;
    }
    Alert.alert('替换已填写的原因？', reason, [
      { text: '保留原文', style: 'cancel' }, { text: '替换', onPress: () => update({ reason }) },
    ]);
  }

  function applyPart(value: string) {
    if (!picker) return;
    const { target, kind } = picker;
    const [day, time] = parts(form[target]);
    const date = kind === 'date' ? value : day || (target === 'end' ? parts(form.start)[0] : '') || today;
    const next = date + ' ' + (kind === 'clock' ? value : time ?? '');
    if (target === 'start' && parts(form.end)[0] && parts(form.end)[0] < date) {
      update({ start: next, end: date + ' ' + (parts(form.end)[1] ?? '') });
    } else update({ [target]: next });
  }

  function handleError(error: unknown) {
    if (error instanceof AppError) {
      if (error.kind === 'binding') reconnect();
      if (error.code === 'CPDAILY_LEAVE_LOCATION_REQUIRED') rules.retry();
      if (['CPDAILY_USE_OFFICIAL', 'CPDAILY_APPLY_REJECTED', 'CPDAILY_NATIVE_SIGN_REQUIRED',
        'CPDAILY_LEAVE_QUESTIONS_REQUIRED', 'CPDAILY_LEAVE_REASON_RULE_REQUIRED'].includes(error.code ?? '')) {
        setOfficial(true);
      }
    }
    return errorMessage(error);
  }

  function chooseAttachment() {
    if (busy || !canAddAttachment) return;
    Alert.alert('添加附件', '', [
      { text: '从相册选择', onPress: () => pickAttachment(false) },
      { text: '拍照', onPress: () => pickAttachment(true) },
      { text: '取消', style: 'cancel' },
    ]);
  }

  function pickAttachment(camera?: boolean) {
    if (busy || !canAddAttachment) return;
    setPhase('upload');
    setProgress(null);
    void run(async signal => {
      if (camera !== undefined) {
        retryImage.current = null;
        if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
          throw new AppError('server', '请在系统设置中允许使用相机，或从相册选择图片。');
        }
        if (signal.aborted) return;
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'] };
        const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
        if (result.canceled || !result.assets[0] || signal.aborted) return;
        retryImage.current = result.assets[0];
      }
      if (!retryImage.current) return;
      const image = await prepareUploadImage(retryImage.current);
      if (signal.aborted) return;
      setProgress(0);
      const uploaded = await api.cpdailyUploadAttachment(image.content, 'image/jpeg', 'leave', signal, setProgress);
      if (signal.aborted) return;
      retryImage.current = null;
      setPhotoUris(current => ({ ...current, [uploaded.url]: image.uri }));
      if (!attachments.includes(uploaded.url)) update({ attachments: [...attachments, uploaded.url] });
    }, errorMessage);
  }

  function requestPreview() {
    if (!selected || !valid || !approver || busy || preview) return;
    setPhase('preview');
    setOfficial(false);
    void run(async signal => {
      const position = sendPosition ? await currentCpdailyLocation(signal) : undefined;
      if (signal.aborted) return;
      const response = await api.cpdailyLeavePreview({
        ...fields, type: selected.code, out, start, end, position,
      }, signal);
      if (signal.aborted) return;
      chooseApprover(leaveApproverId(response, approver));
      setAgreed(false);
      setPreview(response);
    }, handleError);
  }

  function confirm() {
    if (!preview || !approver || busy || unknown || (preview.disclaimer && !agreed)) return;
    setPhase('submit');
    void run(async signal => {
      const receipt = await api.cpdailyLeaveConfirm(preview.id, approver, signal, agreed);
      if (!signal.aborted) {
        if (preferenceKey) void SecureStore.setItemAsync(preferenceKey, approver).catch(() => {});
        complete(receipt);
      }
    }, error => {
      if (error instanceof AppError && (['timeout', 'network', 'response'].includes(error.kind)
          || error.code === 'CPDAILY_WRITE_UNKNOWN' || error.kind === 'server' && !error.code)) {
        setUnknown(true);
        return '提交结果待核对。请查看学校记录后再处理。';
      }
      setPreview(null);
      return handleError(error);
    });
  }

  const fallbackDay = picker?.target === 'end' ? parts(form.start)[0] || today : today;
  const uploadTitle = progress == null ? '准备附件…' : progress < 100 ? '上传附件 ' + progress + '%' : '学校正在处理附件…';
  const buttonTitle = busy && phase === 'preview' ? '核对中…' : busy && phase === 'submit' ? '提交中…'
    : unknown ? '查看请假记录' : preview ? '确认提交' : '下一步 · 核对申请';
  const busyLocked = busy || unknown;
  return <View style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={[styles.content, { gap: 10 }]} keyboardShouldPersistTaps="handled">
      {resource.state.type === 'loading' ? <StatusBox title="正在读取请假类型" busy />
        : resource.state.type === 'error' ? <StatusBox title="无法读取学校请假类型"
          action={resource.state.kind === 'binding' ? { title: '去授权', run: reconnect } : { title: '重试', run: resource.retry }}>
          {resource.state.message}
        </StatusBox> : resource.state.data.length === 0 ? <StatusBox title="学校未返回可用请假类型"
          action={{ title: '重试', run: resource.retry }} /> : preview ? <Panel>
        <Text accessibilityRole="header" style={c.label}>核对请假申请</Text>
        <InfoRow label="请假类型" value={selected?.name ?? ''} />
        <InfoRow label="请假时间" value={form.start + ' 至 ' + form.end + '（' + duration + '）'} />
        <InfoRow label="需要离校" value={out ? '是' : '否'} />
        {out && <InfoRow label="目的地" value={form.destination} />}
        {out && policy?.chooseAttendance && <InfoRow label="晚上归寝" value={form.attendance === '1' ? '是' : '否'} />}
        <InfoRow label="请假原因" value={form.reason} />
        {sendPosition && <InfoRow label="定位" value="已采集本次手机实时位置" />}
        {attachments.length > 0 && <InfoRow label="附件" value={attachments.length + ' 张'} />}
        {ccPeople.length > 0 && <InfoRow label="抄送人" value={ccPeople.map(ccPersonLabel).join('、')} />}
        {preview.steps.length > 0 && <InfoRow label="审批流程" value={preview.steps.join("、")} />}
        {preview.approvers.length === 1
          ? <InfoRow label="审批人" value={preview.approvers[0].name} />
          : <><Text style={c.label}>审批人 *</Text>
            {!approver && <Text style={styles.subtitle}>审批名单已更新，请重新选择。</Text>}
            <View style={s.wrapRow}>{preview.approvers.map(person => <Chip key={person.id}
              text={[person.name, person.role].filter(Boolean).join(' · ')}
              selected={approver === person.id} onPress={() => { if (!busyLocked) chooseApprover(person.id, true); }} />)}</View>
          </>}
        {!!preview.disclaimer && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed, disabled: busyLocked }}
          onPress={() => setAgreed(current => !current)} disabled={busyLocked} style={s.agreeRow}>
          <Icon name={agreed ? 'checkbox' : 'square-outline'} size={20} color={colors.forest} />
          <Text style={s.agreeText}>{preview.disclaimer}</Text>
        </Pressable>}
        {!busyLocked && <Button title="返回修改" quiet onPress={() => { setPreview(null); setProblem(''); }} />}
      </Panel> : <Panel>
        <Pressable accessibilityRole="button" accessibilityLabel="请假类型" onPress={() => setTypeOpen(true)} disabled={busy}>
          <View style={s.formRow}>
            <Text style={c.label}>请假类型 *</Text>
            <Text style={styles.subtitle}>{selected?.name ?? '请选择'} ›</Text>
          </View>
        </Pressable>
        {!selected && <Text style={styles.subtitle}>{form.type !== null ? '已选类型当前不可用，请重新选择。'
          : '学校未返回与当前申请匹配的默认类型，请核对后选择。'}</Text>}
        {typeOpen && <Modal visible transparent animationType="slide" onRequestClose={() => setTypeOpen(false)}>
          <View style={s.sheetBackdrop}><View style={{ maxHeight: '88%', padding: 16, backgroundColor: colors.white, borderRadius: 18, gap: 12 }}>
            <Text style={c.label}>请假类型</Text>
            <ScrollView contentContainerStyle={{ gap: 8 }}>{resource.state.data.map(type => <Button key={type.code} title={type.name} quiet onPress={() => {
              update({ type: type.code, attendance: undefined });
              retryImage.current = null;
              setTypeOpen(false);
              setOfficial(false);
              setProblem('');
            }} />)}
            </ScrollView>
            <Button title="取消" quiet onPress={() => setTypeOpen(false)} />
          </View></View>
        </Modal>}
        {(['start', 'end'] as const).map(target => {
          const label = target === 'start' ? '开始时间' : '结束时间';
          const [date, time] = parts(form[target]);
          return <View key={target} style={s.formRow}>
            <Text style={c.label}>{label} *</Text>
            <View style={s.timeFields}>
              <Pressable style={s.timeField} accessibilityRole="button" accessibilityLabel={label + '日期'}
                disabled={busy} onPress={() => setPicker({ target, kind: 'date' })}>
                <Text style={styles.subtitle}>{date || '选择日期'}</Text>
                <Icon name="calendar-outline" size={15} color={colors.forest} />
              </Pressable>
              <Pressable style={s.timeField} accessibilityRole="button" accessibilityLabel={label + '时分'}
                disabled={busy} onPress={() => setPicker({ target, kind: 'clock' })}>
                <Text style={styles.subtitle}>{time || '选择时分'}</Text>
                <Icon name="time-outline" size={15} color={colors.forest} />
              </Pressable>
            </View>
          </View>;
        })}
        {duration ? <Text style={styles.subtitle}>共 {duration} · 北京时间</Text>
          : parts(form.start)[1] && parts(form.end)[1] ? <Text style={{ color: colors.warn }}>结束时间须晚于开始时间</Text> : null}
        <View style={s.formRow}>
          <Text style={c.label}>需要离校</Text>
          <Switch value={out} disabled={busy || !!selected?.mustOut} onValueChange={value => update({ out: value })} />
        </View>
        {out && <>
          <Field accessibilityLabel="离校目的地" placeholder="目的地（省/市/区/详细地址）" value={form.destination}
            editable={!busy} maxLength={300} onChangeText={destination => update({ destination })} />
          <Field accessibilityLabel="紧急联系人电话" placeholder="紧急联系人电话（选填）" keyboardType="phone-pad"
            editable={!busy} maxLength={30} value={form.phone} onChangeText={phone => update({ phone })} />
          {policy?.chooseAttendance && <View style={s.formRow}>
            <Text style={c.label}>晚上是否归寝 *</Text>
            <View style={s.wrapRow}>{(['1', '0'] as const).map(value => <Chip key={value} text={value === '1' ? '是' : '否'}
              selected={form.attendance === value} onPress={() => { if (!busy) update({ attendance: value }); }} />)}</View>
          </View>}
        </>}
        <Text style={c.label}>请假原因 *</Text>
        {!policy?.officialReason && <View style={s.wrapRow}>
          {leaveReasonShortcuts.map(({ label, reasons }) => <Button key={label} title={label} quiet
            disabled={busy || !reasons.some(reason => Array.from(reason).length >= minimumReasonLength)}
            onPress={() => fillReason(reasons)} />)}
          {reasonSuggestions.length > 0 && <Button title="补全理由" quiet disabled={busy}
            onPress={() => fillReason(reasonSuggestions)} />}
        </View>}
        <Field accessibilityLabel="请假原因" placeholder={`请输入请假原因（至少 ${minimumReasonLength} 字）`}
          value={form.reason} editable={!busy} onChangeText={reason => update({ reason })} multiline
          maxLength={300} style={{ minHeight: 78, textAlignVertical: 'top' }} />
        <Text style={[styles.subtitle, { alignSelf: 'flex-end' }]}>{reasonLen}/300</Text>
        {(selected || attachments.length > 0) && <>
          <Text style={c.label}>添加附件{policy?.attachmentRequired ? ' *' : policy ? '（选填）' : ''}</Text>
          <View style={s.wrapRow}>
            {attachments.map((url, index) => <View key={url} style={s.attachThumbWrap}>
              <Image source={{ uri: photoUris[url] ?? url }} style={s.attachThumb} accessibilityLabel={'附件 ' + (index + 1)} />
              <Button title="移除" quiet disabled={busy} onPress={() => update({ attachments: attachments.filter(item => item !== url) })} />
            </View>)}
            {canAddAttachment && <Pressable accessibilityRole="button" accessibilityLabel="添加附件"
              accessibilityState={{ disabled: busy }} style={s.addPhoto} disabled={busy} onPress={chooseAttachment}>
              <Icon name="camera-outline" size={24} color={colors.forest} />
              <Text style={styles.subtitle}>{attachments.length}/{maxAttachments}</Text>
            </Pressable>}
          </View>
          {selected && !policy && (rules.state.type === 'error'
            ? <StatusBox title="无法读取学校表单规则"
              action={rules.state.kind === 'binding' ? { title: '去授权', run: reconnect } : { title: '重试', run: rules.retry }}>
              {rules.state.message}
            </StatusBox> : <StatusBox title="正在读取学校表单规则" busy />)}
          {!!policy?.officialReason && <StatusBox title="学校表单要求"
            action={{ title: '打开今日校园', run: () => void openCpdailyApp() }}>
            {leaveRuleMessage(policy.officialReason)}
          </StatusBox>}
          {policy && !policy.officialReason && !canAddAttachment && <Text style={styles.subtitle}>
            {attachments.length > maxAttachments ? `请移除多余附件，学校最多允许 ${maxAttachments} 张。`
              : maxAttachments === 0 ? '学校规则不允许此类型上传附件。' : `已达到 ${maxAttachments} 张附件上限。`}
          </Text>}
          {phase === 'upload' && busy && <StatusBox title={uploadTitle} busy />}
          {phase === 'upload' && !!problem && <StatusBox title="附件上传未完成"
            action={canAddAttachment ? { title: '重试', run: () => retryImage.current ? pickAttachment() : chooseAttachment() } : undefined}>
            {problem}
          </StatusBox>}
        </>}
        <Text style={c.label}>审批人 *</Text>
        {!canLoadApprovers ? <Text style={styles.subtitle}>{policy?.officialReason
          ? '请在今日校园查看该类型的审批流程。' : '请先选择请假类型并填写有效的起止时间。'}</Text>
          : flow ? <>
            {flow.steps.length > 0 && <InfoRow label="审批流程" value={flow.steps.join(' → ')} />}
            {flow.approvers.length === 1 ? <Text style={styles.subtitle}>
              {[flow.approvers[0].name, flow.approvers[0].role].filter(Boolean).join(' · ')}
            </Text> : flow.approvers.length > 1 ? <View style={s.wrapRow}>
              {flow.approvers.map(person => <Chip key={person.id}
                text={[person.name, person.role].filter(Boolean).join(' · ')}
                selected={approver === person.id} onPress={() => { if (!busyLocked) chooseApprover(person.id, true); }} />)}
            </View> : <StatusBox title="学校未返回审批人" action={{ title: '重新读取', run: approvals.retry }} />}
          </> : approvals.state.type === 'error' ? <StatusBox title="无法读取学校审批人"
            action={approvals.state.kind === 'binding' ? { title: '去授权', run: reconnect } : { title: '重试', run: approvals.retry }}>
            {approvals.state.message}
          </StatusBox> : <StatusBox title="正在读取学校审批流程" busy />}
        <Pressable accessibilityRole="button" accessibilityLabel="抄送人" disabled={busy} onPress={() => setCcOpen(true)}>
          <View style={s.formRow}>
            <Text style={c.label}>抄送人（选填）</Text>
            <Text style={styles.subtitle}>{ccPeople.length ? '已选 ' + ccPeople.length + ' 人' : '未选择'} ›</Text>
          </View>
        </Pressable>
        {ccPeople.length > 0 && <Text style={styles.subtitle}>{ccPeople.map(ccPersonLabel).join('、')}</Text>}
        {policy && !policy.officialReason && <>
          <View style={s.formRow}>
            <Text style={c.label}>{policy.locationRequired ? '手机定位 *' : '手机定位（选填）'}</Text>
            <Switch accessibilityLabel="附上手机实时位置" value={sendPosition}
              disabled={busyLocked || policy.locationRequired} onValueChange={value => update({ includePosition: value })} />
          </View>
          <Text style={styles.subtitle}>{policy.locationRequired ? '学校要求定位。核对申请时会获取手机实时位置。'
            : includePosition ? '核对申请时会获取手机实时位置，可手动关闭。' : '开启后可随请假申请提供手机实时位置。'}</Text>
        </>}
      </Panel>}
      {phase !== 'upload' && !!problem && <StatusBox title={unknown ? '提交待核对' : '请假申请提示'}
        action={official ? { title: '打开今日校园', run: () => void openCpdailyApp() } : undefined}>{problem}</StatusBox>}
    </ScrollView>
    <View style={s.footer}>
      {!busy && !unknown && !!hint && <Text style={[styles.subtitle, { marginBottom: 6, textAlign: 'center' }]}>{hint}</Text>}
      <Button title={buttonTitle} testID="cpdaily-leave-submit" busy={busy && phase !== 'upload'}
        disabled={busy || (!unknown && !!hint)}
        onPress={unknown ? records : preview ? confirm : requestPreview} />
    </View>
    {picker && <CpdailyTimePickerModal kind={picker.kind}
      value={parts(form[picker.target])[picker.kind === 'date' ? 0 : 1] ?? ''}
      fallback={picker.kind === 'date' ? fallbackDay : clock} onClose={() => setPicker(null)} onApply={applyPart} />}
    {ccOpen && <CpdailyCcPickerModal api={api} selected={ccPeople}
      onClose={() => setCcOpen(false)} onApply={cc => update({ cc })} onAuthNeeded={reconnect} />}
  </View>;
}

function leaveRuleMessage(code: string) {
  switch (code) {
    case 'CPDAILY_LEAVE_LOCATION_REQUIRED': return '学校要求在申请时验证发起位置。';
    case 'CPDAILY_LEAVE_REASON_RULE_REQUIRED': return '学校为该类型配置了必选的请假原因。';
    case 'CPDAILY_LEAVE_QUESTIONS_REQUIRED': return '学校为该类型配置了附加问题。';
    default: return '需要在今日校园核对学校返回的申请规则。';
  }
}

function Checkins({ api, reconnect, open }: PageProps & { open: (channel: CpdailyChannel, task: CpdailyTask) => void }) {
  const [tab, setTab] = useState<'today' | 'history'>('today');
  const [channel, setChannel] = useState<CpdailyChannel>('sign');
  const currentMonth = campusDay().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);

  const todayLoad = useCallback((signal: AbortSignal) => api.cpdailyToday(signal), [api]);
  const summaryLoad = useCallback((signal: AbortSignal) => api.cpdailyCheckinSummary(channel, month, signal), [api, channel, month]);
  const today = useCampusRead(tab === 'today', todayLoad);
  const summary = useCampusRead(tab === 'history', summaryLoad);
  useRefreshOnReturn(tab === 'today' ? today.retry : summary.retry);

  const fallbackMonths = useMemo(() => {
    const [y, m] = currentMonth.split('-').map(Number);
    return Array.from({ length: 5 }, (_, idx) => {
      const date = new Date(Date.UTC(y, m - 1 - idx, 1));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    });
  }, [currentMonth]);

  function cards(tasks: CpdailyTask[], source: CpdailyChannel) {
    return tasks.map((task, index) => (
      <LinkCard
        key={[task.id, task.instanceId, task.group, index].join('-')}
        title={task.name || '查寝任务'}
        meta={[checkinState(task).label, task.start && task.end ? `${task.start} ~ ${task.end}` : (task.start || task.end)].filter(Boolean).join(' · ')}
        onPress={() => open(source, task)}
      />
    ));
  }

  return <>
    <SegmentedTabs
      items={[
        { id: 'today', label: '今日查寝任务' },
        { id: 'history', label: '月度出勤与历史' },
      ]}
      value={tab}
      onChange={setTab}
    />
    {tab === 'today' ? (
      <Result resource={today} reconnect={reconnect}>{groups => {
        const unsignedTotal = groups.reduce((acc, g) => acc + g.tasks.filter(t => t.group === 'unSignedTasks').length, 0);
        const signedTotal = groups.reduce((acc, g) => acc + g.tasks.filter(t => t.group === 'signedTasks').length, 0);
        return <>
          <Panel>
            <View style={s.rowBetween}>
              <View>
                <Text style={c.label}>{unsignedTotal > 0 ? `今日有 ${unsignedTotal} 项待签查寝任务` : '今日暂无待签查寝'}</Text>
                <Text style={styles.subtitle}>今日已完成签到 {signedTotal} 项 · 覆盖三套考勤通道</Text>
              </View>
              <Button title="刷新" quiet onPress={today.retry} />
            </View>
          </Panel>
          {groups.map(group => (
            <Panel key={group.channel}>
              <View style={s.rowBetween}>
                <Text style={c.label}>{channels[group.channel].title}</Text>
                <StatusBadge
                  text={!group.available ? '通道暂不可用' : group.tasks.some(t => t.group === 'unSignedTasks') ? '有待签' : '正常'}
                  warning={!group.available || group.tasks.some(t => t.group === 'unSignedTasks')}
                />
              </View>
              {group.available
                ? group.tasks.length ? cards(group.tasks, group.channel) : <Text style={styles.subtitle}>今日暂无任务</Text>
                : <Text style={styles.subtitle}>此通道暂时无法读取，请稍后刷新</Text>}
            </Panel>
          ))}
        </>;
      }}</Result>
    ) : <>
      <Panel>
        <Text style={c.label}>选择考勤通道</Text>
        <View style={s.wrapRow}>
          {(Object.keys(channels) as CpdailyChannel[]).map(id => (
            <Chip key={id} text={channels[id].title} selected={channel === id} onPress={() => setChannel(id)} />
          ))}
        </View>
        <Text style={c.label}>选择查询月份</Text>
        <View style={s.wrapRow}>
          {(summary.state.type === 'ready' && summary.state.data.availableMonths.length
            ? summary.state.data.availableMonths
            : fallbackMonths).slice(0, 6).map(m => (
              <Chip key={m} text={m} selected={month === m} onPress={() => setMonth(m)} />
            ))}
        </View>
      </Panel>
      <Result resource={summary} reconnect={reconnect}>{data => <>
        <Panel>
          <Text style={c.label}>{data.month} · {channels[channel].title}统计</Text>
          <View style={s.statsGrid}>
            <View style={s.statBox}><Text style={s.statNum}>{data.stats.totalCount}</Text><Text style={s.statLabel}>应签总计</Text></View>
            <View style={s.statBox}><Text style={[s.statNum, { color: colors.forest }]}>{data.stats.signedCount}</Text><Text style={s.statLabel}>按时已签</Text></View>
            <View style={s.statBox}><Text style={[s.statNum, data.stats.unsignedCount > 0 && { color: colors.warn }]}>{data.stats.unsignedCount}</Text><Text style={s.statLabel}>未签/缺勤</Text></View>
            <View style={s.statBox}><Text style={s.statNum}>{data.stats.leaveCount}</Text><Text style={s.statLabel}>请假免签</Text></View>
          </View>
        </Panel>
        {data.tasks.length ? cards(data.tasks, channel) : <StatusBox title="该月暂无查寝记录" />}
      </>}</Result>
    </>}
  </>;
}

function CheckinDetail({ api, channel, task, reconnect }: PageProps & { channel: CpdailyChannel; task: CpdailyTask }) {
  const hasIds = [task.id, task.instanceId].every(value => /^[A-Za-z0-9_-]{1,64}$/.test(value));
  const load = useCallback(
    (signal: AbortSignal) => api.cpdailyCheckinDetail(channel, task.id, task.instanceId, signal),
    [api, channel, task.id, task.instanceId],
  );
  const detail = useCampusRead(hasIds, load, false);
  const { busy, problem, setProblem, run } = useOperation();
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [step, setStep] = useState<'ready' | 'reason' | 'official' | 'verify'>('ready');
  const [reason, setReason] = useState('');
  const showReason = step === 'reason' || !!reason;
  const status = detail.state.type === 'ready' ? checkinState(task, detail.state.data.status) : undefined;
  const official = step === 'official' || (detail.state.type === 'ready' && detail.state.data.extra);
  useRefreshOnReturn(detail.retry);

  function submit() {
    void run(async signal => {
      const position = await currentCpdailyLocation(signal);
      await api.cpdailySubmitCheckin(channel, task.id, task.instanceId, {
        ...position, photoUrl, abnormalReason: reason.trim() || undefined,
      }, signal);
      if (signal.aborted) return;
      setStep('verify');
      detail.retry();
    }, err => {
      if (err instanceof AppError) {
        if (err.kind === 'binding') reconnect();
        if (err.code === 'CPDAILY_CHECKIN_REASON_REQUIRED') setStep('reason');
        if (['CPDAILY_CHECKIN_REJECTED', 'CPDAILY_NATIVE_SIGN_REQUIRED', 'CPDAILY_SCHOOL_REJECTED', 'CPDAILY_USE_OFFICIAL'].includes(err.code ?? '')) {
          setStep('official');
          detail.retry();
        }
        if (err.code === 'CPDAILY_WRITE_UNKNOWN' || err.code === 'CPDAILY_CHECKIN_UNAVAILABLE') {
          setStep('verify');
          detail.retry();
        }
      }
      return errorMessage(err);
    });
  }

  async function uploadSelfie() {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      const res = perm.granted
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
      const asset = res.assets?.[0];
      if (res.canceled || !asset) return;
      setUploading(true);
      setProblem('');
      const image = await prepareUploadImage(asset);
      const uploaded = await api.cpdailyUploadAttachment(image.content, 'image/jpeg', channel);
      setPhotoUrl(uploaded.url);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  return <Panel>
    <Text style={c.label}>{task.name || channels[channel].title}</Text>
    {!!task.start && <InfoRow label="开始时间" value={task.start} />}
    {!!task.end && <InfoRow label="截止时间" value={task.end} />}
    {hasIds && <Result resource={detail} reconnect={reconnect}>{data => {
      return <>
        <InfoRow label="当前状态" value={status?.label ?? '状态待核实'} />
        {!!data.sender && <InfoRow label="发布人" value={data.sender} />}
        {!!data.description && <InfoRow label="任务说明" value={data.description} />}
        {data.places.length > 0 && <InfoRow label="签到围栏" value={data.places.join('、')} />}
        {data.photo && <InfoRow label="拍照要求" value={data.photoRequirements.join('；') || '任务要求上传现场照片'} />}
        {data.extra && <InfoRow label="附加问题" value="包含附加问卷题，请在今日校园 App 填写" />}

        {status?.pending && !data.extra && step !== 'verify' && <>
          {data.photo && (
            <View style={c.row}>
              <Button title={uploading ? '正在上传照片…' : photoUrl ? '重新拍照上传' : '拍照/上传查寝图片'}
                quiet busy={uploading} disabled={uploading || busy} onPress={() => { void uploadSelfie(); }} />
              {!!photoUrl && <StatusBadge text="照片已上传" />}
            </View>
          )}
          {showReason && <Field value={reason} onChangeText={setReason} maxLength={240} editable={!busy}
            accessibilityLabel="签到范围外原因" placeholder="如仍在范围外，请填写真实原因" multiline />}
          <Button title={step === 'ready' ? '确认提交查寝签到' : '重新定位并提交签到'}
            quiet={official} busy={busy} disabled={busy || uploading || (data.photo && !photoUrl)}
            onPress={() => Alert.alert('确认提交查寝签到？', reason.trim()
              ? '将重新定位。若仍在签到范围外，将同时提交填写的原因。' : '青途将读取本次手机实时位置并提交签到。', [
              { text: '取消', style: 'cancel' }, { text: '确认签到', onPress: submit },
            ])} />
        </>}
      </>;
    }}</Result>}
    {status?.pending && (problem || step === 'verify') && <StatusBox title="查寝操作提示">
      {problem || '已收到提交回执，学校尚未更新签到状态，请稍后刷新。'}
    </StatusBox>}
    <Button title={'打开今日校园 · ' + channels[channel].entry} quiet={!official || !status?.pending}
      disabled={busy || uploading} onPress={() => void openCpdailyCheckinApp(channel)} />
    {hasIds && <Button title="刷新签到状态" quiet={step !== 'verify'} disabled={busy || uploading} onPress={detail.retry} />}
  </Panel>;
}

function useRefreshOnReturn(refresh: () => void) {
  useEffect(() => {
    let backgrounded = false;
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background') backgrounded = true;
      if (state === 'active' && backgrounded) { backgrounded = false; refresh(); }
    });
    return () => listener.remove();
  }, [refresh]);
}

const s = StyleSheet.create({
  leaveStatusBanner: { padding: 16, gap: 6, borderRadius: 16, backgroundColor: colors.mint },
  leavePendingBanner: { backgroundColor: colors.amberSoft },
  leaveCompletedBanner: { backgroundColor: colors.soft },
  leaveStatusText: { color: colors.ink, fontSize: 23, fontWeight: '700' },
  overdueText: { color: colors.warn, fontWeight: '700' },
  recordRow: { gap: 8, paddingVertical: 14, borderColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  recordInfo: { gap: 5 },
  leaveActions: { gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white,
    borderColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  leaveActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  leaveAction: { flexGrow: 1, flexBasis: 136, minWidth: 0 },
  timelineStep: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
  footer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, backgroundColor: colors.white,
    borderColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  formRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  timeFields: { flexDirection: 'row', justifyContent: 'flex-end', flex: 1, flexWrap: 'wrap', gap: 5 },
  timeField: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 42, paddingHorizontal: 6,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 6 },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', padding: 14, backgroundColor: 'rgba(0,0,0,0.32)' },
  addPhoto: { width: 68, height: 68, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
    borderColor: colors.line, borderRadius: 8, gap: 3 },
  topBar: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  attachThumbWrap: { alignItems: 'center', gap: 4 },
  attachThumb: { width: 64, height: 64, borderRadius: 10, borderWidth: 1, borderColor: colors.line },
  agreeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  agreeText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.inkSoft },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statBox: {
    flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12,
    backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, gap: 2,
  },
  statNum: { fontSize: 18, fontWeight: '800', color: colors.ink },
  statLabel: { fontSize: 11, fontWeight: '600', color: colors.muted },
});
