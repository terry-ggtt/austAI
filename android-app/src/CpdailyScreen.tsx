import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { type CampusApi, errorMessage } from './api';
import { c, campusDay, Chip, Field, InfoRow, LinkCard, Panel, ReadError, SegmentedTabs, StatusBadge, useCampusRead } from './campusUi';
import type {
  CpdailyApprover,
  CpdailyCcPerson,
  CpdailyChannel,
  CpdailyLeaveInput,
  CpdailyTask,
  LeaveAction,
  LeaveDraftAction,
} from './contracts';
import {
  COMMON_REGIONS,
  completeShortReasonClient,
  COURSE_TIME_SLOTS,
  CpdailyCcPickerModal,
  CpdailyTimePickerModal,
  formatLeaveDuration,
  openCpdailyApp,
  QUICK_LEAVE_REASONS,
  splitDestination,
} from './CpdailyWidgets';
import { AppError } from './network';
import { currentCpdailyLocation } from './cpdailyLocation';
import { CpdailyAuthPanel } from './PlatformLogin';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
import type { Remote } from './useRemote';

export type CpdailySection = 'leave' | 'checkin';
type Route =
  | { kind: 'main' }
  | { kind: 'report' }
  | { kind: 'detail'; id: string; fromReport?: boolean }
  | { kind: 'apply' }
  | { kind: 'task'; channel: CpdailyChannel; task: CpdailyTask };

const channels = {
  sign: { title: '辅导员签到', entry: '签到' },
  attendance: { title: '专用查寝', entry: '查寝' },
  dorm: { title: '宿管查寝', entry: '宿管查寝' },
} satisfies Record<CpdailyChannel, { title: string; entry: string }>;

function initialLeaveForm(draft?: LeaveDraftAction): CpdailyLeaveInput {
  return {
    type: draft?.leave_type === 'OUT_OF_CITY' ? 13 : 14,
    start: draft?.start ?? '',
    end: draft?.end ?? '',
    reason: draft?.reason ?? '',
    out: draft?.out ?? (draft?.leave_type === 'OUT_OF_CITY'),
    destination: draft?.destination ?? '',
    phone: draft?.phone ?? '',
    cc: draft?.cc_people?.map(p => ({
      id: p.id, userId: p.user_id, name: p.name, label: p.label, personType: p.person_type,
    })) ?? [],
    attachments: [],
  };
}

export function leaveStatus(status: string) {
  switch (status) {
    case '1': return '审批中';
    case '2': return '已撤回';
    case '3': return '审批通过 · 待销假';
    case '4': return '已销假';
    case '5': return '审批驳回/流转';
    default: return '状态待核实';
  }
}

function taskStatus(task: CpdailyTask) {
  if (task.group === 'unSignedTasks') return '待签';
  if (task.group === 'codeRcvdTasks') return '扫码任务';
  switch (task.status) {
    case '1': return '已签到';
    case '2': return '未签到';
    case '3': return '请假';
    case '4': return '已登记离校';
    default: return task.group === 'leaveTasks' ? '请假' : '状态待核实';
  }
}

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

export function CpdailyScreen({ api, section, entry, signed, studentId, authorize, back }: {
  api: CampusApi; section: CpdailySection; entry?: LeaveAction; signed: boolean; studentId?: string;
  authorize: () => void; back: () => void;
}) {
  const [route, setRoute] = useState<Route>(() =>
    ({ kind: entry?.kind === 'DRAFT' ? 'apply' : entry?.kind === 'REPORT' ? 'report' : 'main' }));
  const [form, setForm] = useState(() => initialLeaveForm(entry?.kind === 'DRAFT' ? entry : undefined));
  const update = (patch: Partial<CpdailyLeaveInput>) => setForm(value => ({ ...value, ...patch }));
  const [login, setLogin] = useState(false);
  const [revision, setRevision] = useState(0);
  const disconnect = useOperation();
  const home = () => setRoute({ kind: 'main' });
  const reconnect = () => setLogin(true);
  const goBack = () => {
    if (login) setLogin(false);
    else if (route.kind === 'detail' && route.fromReport) setRoute({ kind: 'report' });
    else if (route.kind !== 'main' && !entry) home();
    else back();
  };
  const title = login ? '连接今日校园' : route.kind === 'apply' ? '填写请假单' : route.kind === 'detail' ? '请假详情'
    : route.kind === 'task' ? '查寝任务详情' : route.kind === 'report' ? '办理销假' : section === 'leave' ? '请假与销假' : '查寝与签到';

  return <View style={styles.root} testID={'cpdaily-' + section}>
    <View style={s.topBar}>
      <IconButton name="arrow-back" label="返回" onPress={goBack} />
      <Text accessibilityRole="header" style={[styles.sectionTitle, { flex: 1 }]}>{title}</Text>
      {signed && !login && <Chip text="授权管理" onPress={() => setLogin(true)} />}
    </View>
    <ScrollView key={login ? 'login' : route.kind + revision} contentContainerStyle={[styles.content, { gap: 12, paddingBottom: 36 }]}
      keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {!signed ? <StatusBox title="请先登录青途" action={{ title: '去登录', run: authorize }} />
        : login ? <CpdailyAuthPanel api={api} studentId={studentId} onConnected={() => { setLogin(false); setRevision(v => v + 1); }} />
        : route.kind === 'apply' ? <Apply api={api} reconnect={reconnect} form={form} update={update}
          initialApproverId={entry?.kind === 'DRAFT' ? entry.approver_id ?? '' : ''}
          complete={id => { setForm(initialLeaveForm()); setRoute({ kind: 'detail', id }); }} records={home} />
        : route.kind === 'report' ? <ReportCenter api={api} reconnect={reconnect}
          openDetail={id => setRoute({ kind: 'detail', id, fromReport: true })} backToList={home} />
        : route.kind === 'detail' ? <LeaveDetail api={api} id={route.id} reconnect={reconnect} onWithdrawn={home} />
        : route.kind === 'task' ? <CheckinDetail api={api} channel={route.channel} task={route.task} reconnect={reconnect} />
        : section === 'leave' ? <Leaves api={api} reconnect={reconnect}
          start={() => setRoute({ kind: 'apply' })} report={() => setRoute({ kind: 'report' })}
          open={id => setRoute({ kind: 'detail', id })} />
        : <Checkins api={api} reconnect={reconnect} open={(channel, task) => setRoute({ kind: 'task', channel, task })} />}
      {signed && !login && route.kind === 'main' && <>
        {disconnect.problem ? <StatusBox title="解除授权未完成">{disconnect.problem}</StatusBox> : null}
        <Button title="退出今日校园会话" quiet busy={disconnect.busy} disabled={disconnect.busy}
          onPress={() => void disconnect.run(async signal => {
            await api.cpdailyDisconnect(signal);
            if (!signal.aborted) setRevision(value => value + 1);
          })} />
      </>}
    </ScrollView>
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

function Leaves({ api, reconnect, start, report, open }: PageProps & {
  start: () => void; report: () => void; open: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<'ALL' | '3' | '1' | '4'>('ALL');
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaves(page, signal), [api, page]);
  const resource = useCampusRead(true, load);
  useRefreshOnReturn(resource.retry);
  return <Result resource={resource} reconnect={reconnect}>{data => {
    const rows = filter === 'ALL' ? data.rows : data.rows.filter(row => row.status === filter);
    const activeReportCount = data.rows.filter(r => r.status === '3').length;
    return <>
      <Panel>
        <View style={c.row}>
          <Button title="+ 我要请假" onPress={start} />
          <Button title={activeReportCount > 0 ? `办理销假 (${activeReportCount})` : '办理销假'} quiet={activeReportCount === 0} onPress={report} />
          <Button title="刷新" quiet onPress={resource.retry} />
        </View>
        <View style={s.wrapRow}>
          <Chip text="全部记录" selected={filter === 'ALL'} onPress={() => setFilter('ALL')} />
          <Chip text="待销假" selected={filter === '3'} onPress={() => setFilter('3')} />
          <Chip text="审批中" selected={filter === '1'} onPress={() => setFilter('1')} />
          <Chip text="已销假" selected={filter === '4'} onPress={() => setFilter('4')} />
        </View>
      </Panel>
      {rows.length ? rows.map(row => (
        <LinkCard
          key={row.id}
          title={`${row.type || '请假申请'} · ${leaveStatus(row.status)}`}
          meta={[`${row.start} 至 ${row.end}`, row.reason].filter(Boolean).join('\n')}
          onPress={() => open(row.id)}
        />
      )) : <StatusBox title={filter === '3' ? '当前没有待销假的已批准假条' : '暂无符合筛选条件的请假记录'} />}
      {(page > 1 || data.more) && <View style={c.row}>
        <Button title="上一页" quiet disabled={page === 1} onPress={() => setPage(value => value - 1)} />
        <Text style={styles.subtitle}>第 {page} 页</Text>
        <Button title="下一页" quiet disabled={!data.more || page >= 500} onPress={() => setPage(value => value + 1)} />
      </View>}
    </>;
  }}</Result>;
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
        <StatusBox title="当前没有待销假的请假单">所有已批准假条均已销假，或尚在审批中。</StatusBox>
        <View style={c.row}>
          <Button title="查看全部请假记录" quiet onPress={backToList} />
          <Button title="刷新状态" quiet onPress={resource.retry} />
        </View>
      </Panel>;
    }
    return <>
      <Text style={styles.subtitle}>确认后读取手机精确位置，并按学校设置的围栏校验。</Text>
      {data.items.map(item => (
        <Panel key={item.leave.id}>
          <View style={s.rowBetween}>
            <Text style={c.label}>{item.leave.type || '请假单'}</Text>
            <StatusBadge text={item.autoReport ? '不离校 · 支持到期自动销假' : '需定位销假'} />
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
      ))}

      {!!problem && <StatusBox title="销假操作提示">{problem}</StatusBox>}
      <Button title="打开今日校园 App 销假" quiet={!needNativeApp}
        onPress={() => void openCpdailyApp()} testID="cpdaily-open-official-report" />
      <Button title="刷新状态" quiet onPress={resource.retry} />
    </>;
  }}</Result>;
}

function LeaveDetail({ api, id, reconnect, onWithdrawn }: PageProps & { id: string; onWithdrawn: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaveDetail(id, signal), [api, id]);
  const resource = useCampusRead(true, load);
  const { busy, problem, run } = useOperation();
  const [needNativeApp, setNeedNativeApp] = useState(false);
  useRefreshOnReturn(resource.retry);

  return <Result resource={resource} reconnect={reconnect}>{data => <Panel>
    <View style={s.rowBetween}>
      <Text style={c.label}>{data.leave.type || '请假详情'}</Text>
      <StatusBadge text={leaveStatus(data.leave.status)} warning={data.leave.status === '1'} />
    </View>
    <InfoRow label="开始时间" value={data.leave.start || '学校未提供'} />
    <InfoRow label="结束时间" value={data.leave.end || '学校未提供'} />
    {!!data.duration && <InfoRow label="请假时长" value={data.duration} />}
    <InfoRow label="是否离校" value={data.out ? '需要离校' : '校内请假（不离校）'} />
    {!!data.destination && <InfoRow label="目的地" value={data.destination} />}
    {!!data.phone && <InfoRow label="紧急联系人" value={data.phone} />}
    <InfoRow label="请假原因" value={data.leave.reason || '学校未提供'} />
    {data.ccNames.length > 0 && <InfoRow label="抄录人" value={data.ccNames.join('、')} />}
    {!!data.reportHint && <InfoRow label="销假时间" value={data.reportHint} />}
    {data.approvalSteps.length > 0 && <InfoRow label="审批进度" value={data.approvalSteps.join('\n')} />}

    {data.leave.status === '1' && data.canWithdraw && (
      <Button
        title="撤回并删除请假单"
        quiet
        busy={busy}
        disabled={busy}
        onPress={() => Alert.alert('确认撤回该请假单？', '撤回后该条待审批假条将从今日校园删除。', [
          { text: '取消', style: 'cancel' },
          {
            text: '确认撤回',
            style: 'destructive',
            onPress: () => void run(async signal => {
              await api.cpdailyWithdrawLeave(id, signal);
              if (!signal.aborted) {
                Alert.alert('已撤回请假单');
                onWithdrawn();
              }
            }),
          },
        ])}
      />
    )}

    {data.leave.status === '3' && <>
      {data.autoReport && <InfoRow label="自动销假规则" value="学校配置为不离校假条到期自动销假；如需提前手动销假也可在下方办理。" />}
      {data.reportPlaces.length > 0 && <InfoRow label="学校销假围栏" value={data.reportPlaces.join('、')} />}
      <View style={c.row}>
        <Button
          title="使用手机定位销假"
          busy={busy}
          disabled={busy}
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
        <Button title="打开今日校园 App 销假" quiet={!needNativeApp} onPress={() => void openCpdailyApp()} testID="cpdaily-open-official-report" />
      </View>
    </>}

    {!!problem && <StatusBox title="操作提示">{problem}</StatusBox>}
    <Button title="刷新状态" quiet onPress={resource.retry} />
  </Panel>}</Result>;
}

/** Full Today's Campus aligned leave application form with Time Picker, Quick Reasons, Counselor, CC People, and Attachments. */
function Apply({ api, reconnect, form, update, initialApproverId, complete, records }: PageProps & {
  form: CpdailyLeaveInput; update: (patch: Partial<CpdailyLeaveInput>) => void;
  initialApproverId?: string;
  complete: (id: string) => void; records: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.cpdailyLeaveTypes(signal), [api]);
  const resource = useCampusRead(true, load);
  const { busy, problem, setProblem, run } = useOperation();

  const [timeModal, setTimeModal] = useState<{ visible: boolean; target: 'start' | 'end' }>({ visible: false, target: 'start' });
  const [ccModalVisible, setCcModalVisible] = useState(false);
  const [ccPeople, setCcPeople] = useState<CpdailyCcPerson[]>(() =>
    (form.cc ?? []).map(p => ({ ...p, source: '已选' })));
  const [recentCc, setRecentCc] = useState<CpdailyCcPerson[]>([]);

  const [flowApprovers, setFlowApprovers] = useState<CpdailyApprover[]>([]);
  const [flowSteps, setFlowSteps] = useState<string[]>([]);
  const [flowLoading, setFlowLoading] = useState(false);
  const [approverId, setApproverId] = useState(initialApproverId ?? '');
  const [agreed, setAgreed] = useState(true);

  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<CampusApi['cpdailyLeavePreview']>> | null>(null);
  const [attempted, setAttempted] = useState(false);

  const destParts = useMemo(() => splitDestination(form.destination), [form.destination]);
  const [regionPrefix, setRegionPrefix] = useState(destParts.region);
  const [detailAddr, setDetailAddr] = useState(destParts.detail);

  useEffect(() => {
    const controller = new AbortController();
    api.cpdailyCcCandidates('teacher', '', controller.signal)
      .then(list => { if (!controller.signal.aborted) setRecentCc(list.slice(0, 5)); })
      .catch(() => {});
    return () => controller.abort();
  }, [api]);

  const schoolTime = (text: string) => text.trim().replace(' ', 'T');
  const duration = formatLeaveDuration(form.start, form.end);

  // Dynamically load counselor & approval flow as soon as type + valid start/end are chosen (just like official Cpdaily!)
  useEffect(() => {
    if (!form.type || !duration) {
      setFlowApprovers([]);
      setFlowSteps([]);
      return;
    }
    const controller = new AbortController();
    setFlowLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.cpdailyApproveFlow(
          { type: form.type, start: schoolTime(form.start), end: schoolTime(form.end) },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setFlowApprovers(res.approvers);
        setFlowSteps(res.steps);
        setApproverId(prev => (prev && res.approvers.some(a => a.id === prev)) ? prev : res.defaultApproverId);
      } catch {
        // Defer strict rule errors until explicit preview click.
      } finally {
        if (!controller.signal.aborted) setFlowLoading(false);
      }
    }, 220);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, form.type, form.start, form.end, duration]);

  function syncDestination(nextRegion: string, nextDetail: string) {
    setRegionPrefix(nextRegion);
    setDetailAddr(nextDetail);
    const cleanRegion = nextRegion.trim().replace(/^\/+|\/+$/g, '');
    const cleanDetail = nextDetail.trim();
    update({ destination: cleanDetail ? `${cleanRegion}/${cleanDetail}` : '' });
  }

  function syncCc(next: CpdailyCcPerson[]) {
    setCcPeople(next);
    update({
      cc: next.map(p => ({ id: p.id, userId: p.userId, name: p.name, label: p.label, personType: p.personType })),
    });
  }

  async function pickAttachment() {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7 });
      const asset = res.assets?.[0];
      if (res.canceled || !asset?.base64) return;
      if (asset.base64.length > 4_000_000) {
        setProblem('图片过大，请选择 3MB 以内的图片。');
        return;
      }
      setUploading(true);
      setProblem('');
      const mime = asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
      const uploaded = await api.cpdailyUploadAttachment(asset.base64, mime, 'leave');
      update({ attachments: [...(form.attachments ?? []), uploaded.url].slice(0, 4) });
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function confirmSubmit() {
    if (!preview || !approverId) return;
    const chosenApprover = preview.approvers.find(a => a.id === approverId);
    Alert.alert('确认提交请假申请？', `审批人：${chosenApprover?.name ?? '已选导员'}\n提交后可在请假记录查看审批进度。`, [
      { text: '返回核对', style: 'cancel' },
      {
        text: '确认提交',
        onPress: () => void run(async signal => {
          setAttempted(true);
          const result = await api.cpdailyLeaveConfirm(preview.id, approverId, signal);
          if (!signal.aborted) complete(result.id);
        }, error => {
          if (error instanceof AppError && error.kind === 'binding') reconnect();
          return error instanceof AppError && ['timeout', 'network', 'response'].includes(error.kind)
            ? '暂时无法确认提交结果。请先返回请假记录核实。' : errorMessage(error);
        }),
      },
    ]);
  }

  return <Result resource={resource} reconnect={reconnect}>{types => {
    const activeTypeCode = types.some(t => t.code === form.type) ? form.type : (types[0]?.code ?? 14);
    const selected = types.find(type => type.code === activeTypeCode);
    const out = form.out || !!selected?.mustOut;
    const reasonMin = selected?.reasonMin ?? 10;
    const reasonLen = Array.from(form.reason.trim()).length;
    const today = campusDay();
    const tomorrow = (() => {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    })();

    return <>
      {!preview ? <>
        {/* 1. Leave Type & Out-of-Campus Switch */}
        <Panel>
          <Text style={c.label}>请假类型（必填）</Text>
          <View style={s.wrapRow}>
            {types.map(type => (
              <Chip key={type.code} text={type.name} selected={type.code === activeTypeCode}
                onPress={() => { if (!busy) update({ type: type.code, out: type.mustOut ? true : form.out }); }} />
            ))}
          </View>
          {!types.length && <Text style={styles.subtitle}>学校暂未返回可用请假类型。</Text>}

          <View style={s.switchRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={c.label}>是否需要离校</Text>
              <Text style={styles.subtitle}>
                {selected?.mustOut ? '「离开本市」固定要求离校并填写目的地' : out ? '离校请假需填写省/市/区及详细地址' : '校内不离校假条到期支持自动销假'}
              </Text>
            </View>
            <Switch
              value={out}
              disabled={busy || !!selected?.mustOut}
              onValueChange={val => update({ out: val })}
              trackColor={{ false: colors.line, true: colors.forest }}
            />
          </View>
        </Panel>

        {/* 2. Start / End Time (Cpdaily Picker + Quick Course Slots) */}
        <Panel>
          <View style={s.rowBetween}>
            <Text style={c.label}>请假时间（必填）</Text>
            {duration && <StatusBadge text={`共 ${duration}`} />}
          </View>

          <Pressable accessibilityRole="button" accessibilityLabel="开始时间" disabled={busy}
            onPress={() => setTimeModal({ visible: true, target: 'start' })} style={s.pickerCell}>
            <Text style={s.pickerCellLabel}>开始时间</Text>
            <Text style={[s.pickerCellValue, !form.start && { color: colors.muted }]}>
              {form.start || '点击选择开始日期与时分'}
            </Text>
            <Icon name="calendar-outline" size={16} color={colors.forest} />
          </Pressable>

          <Pressable accessibilityRole="button" accessibilityLabel="结束时间" disabled={busy}
            onPress={() => setTimeModal({ visible: true, target: 'end' })} style={s.pickerCell}>
            <Text style={s.pickerCellLabel}>结束时间</Text>
            <Text style={[s.pickerCellValue, !form.end && { color: colors.muted }]}>
              {form.end || '点击选择结束日期与时分'}
            </Text>
            <Icon name="time-outline" size={16} color={colors.forest} />
          </Pressable>

          <Text style={styles.subtitle}>一键快捷时段：</Text>
          <View style={s.wrapRow}>
            <Chip text="今天下午课" selected={form.start === `${today} 14:00` && form.end === `${today} 17:40`}
              onPress={() => update({ start: `${today} 14:00`, end: `${today} 17:40` })} />
            <Chip text="明天上午课" selected={form.start === `${tomorrow} 08:00` && form.end === `${tomorrow} 11:40`}
              onPress={() => update({ start: `${tomorrow} 08:00`, end: `${tomorrow} 11:40` })} />
            <Chip text="明天下午课" selected={form.start === `${tomorrow} 14:00` && form.end === `${tomorrow} 17:40`}
              onPress={() => update({ start: `${tomorrow} 14:00`, end: `${tomorrow} 17:40` })} />
            <Chip text="明天全天" selected={form.start === `${tomorrow} 08:00` && form.end === `${tomorrow} 21:55`}
              onPress={() => update({ start: `${tomorrow} 08:00`, end: `${tomorrow} 21:55` })} />
            {COURSE_TIME_SLOTS.slice(4, 6).map(slot => (
              <Chip key={slot.label} text={`今天${slot.label.split(' ')[0]}`}
                selected={form.start === `${today} ${slot.start}` && form.end === `${today} ${slot.end}`}
                onPress={() => update({ start: `${today} ${slot.start}`, end: `${today} ${slot.end}` })} />
            ))}
          </View>
        </Panel>

        {/* 3. Destination & Emergency Contact when Out == true */}
        {out && (
          <Panel>
            <Text style={c.label}>离校目的地与紧急联系人</Text>
            <Text style={styles.subtitle}>省/市/区快捷选择：</Text>
            <View style={s.wrapRow}>
              {COMMON_REGIONS.map(reg => (
                <Chip key={reg.label} text={reg.label} selected={regionPrefix === reg.prefix}
                  onPress={() => syncDestination(reg.prefix, detailAddr)} />
              ))}
            </View>
            <Field accessibilityLabel="省市区" placeholder="省/市/区（如 安徽省/淮南市/田家庵区）"
              value={regionPrefix} editable={!busy} onChangeText={val => syncDestination(val, detailAddr)} />
            <Field accessibilityLabel="目的地详细地址" placeholder="详细地址（必填，如 市第一人民医院 / 家中）"
              value={detailAddr} editable={!busy} maxLength={220} onChangeText={val => syncDestination(regionPrefix, val)} />
            <Field accessibilityLabel="紧急联系人电话" placeholder="紧急联系人手机号（选填）"
              value={form.phone} keyboardType="phone-pad" editable={!busy} maxLength={30}
              onChangeText={phone => update({ phone })} />
          </Panel>
        )}

        {/* 4. Leave Reason + Quick Reason Buttons + Word Count Completion */}
        <Panel>
          <View style={s.rowBetween}>
            <Text style={c.label}>请假原因（必填）</Text>
            <StatusBadge
              text={`已填 ${reasonLen} / 最少 ${reasonMin} 字`}
              warning={reasonLen > 0 && reasonLen < reasonMin}
            />
          </View>
          <Text style={styles.subtitle}>快捷原因（点击即填，可继续修改）：</Text>
          <View style={s.wrapRow}>
            {QUICK_LEAVE_REASONS.map(item => (
              <Chip key={item.label} text={item.label} selected={form.reason.trim() === item.text}
                onPress={() => { if (!busy) update({ reason: item.text }); }} />
            ))}
          </View>
          <Field
            accessibilityLabel="请假事由"
            placeholder={`请输入请假原因（不少于 ${reasonMin} 个字）`}
            value={form.reason}
            editable={!busy}
            onChangeText={reason => update({ reason })}
            multiline
            maxLength={1000}
            style={{ minHeight: 76, textAlignVertical: 'top' }}
          />
          {reasonLen > 0 && reasonLen < reasonMin && (
            <Button
              title={`字数不足 ${reasonMin} 字 · 一键规范补全`}
              quiet
              onPress={() => update({ reason: completeShortReasonClient(form.reason, reasonMin) })}
            />
          )}

          {/* Optional Image Attachments (up to 4, matching official Cpdaily) */}
          <View style={s.rowBetween}>
            <Text style={styles.subtitle}>证明材料图片（选填，最多 {selected?.maxAttachments ?? 4} 张）</Text>
            <Chip
              text={uploading ? '上传中…' : '+ 添加图片'}
              onPress={() => { if (!uploading && (form.attachments?.length ?? 0) < (selected?.maxAttachments ?? 4)) void pickAttachment(); }}
            />
          </View>
          {(form.attachments?.length ?? 0) > 0 && (
            <View style={s.wrapRow}>
              {form.attachments!.map((url, idx) => (
                <View key={url} style={s.attachThumbWrap}>
                  <Image source={{ uri: url }} style={s.attachThumb} />
                  <Chip text={`移除图${idx + 1}`} onPress={() => update({ attachments: form.attachments!.filter((_, i) => i !== idx) })} />
                </View>
              ))}
            </View>
          )}
        </Panel>

        {/* 5. Counselor (审批导员) & CC People (抄录人) */}
        <Panel>
          <View style={s.rowBetween}>
            <Text style={c.label}>审批导员（必填）</Text>
            {flowSteps.length > 0 && <Text style={styles.subtitle}>流程：{flowSteps.join(' → ')}</Text>}
          </View>
          {!duration ? (
            <Text style={styles.subtitle}>选择有效的开始与结束时间后，自动加载本院系可选导员。</Text>
          ) : flowLoading ? (
            <Text style={styles.subtitle}>正在从今日校园读取审批导员名单…</Text>
          ) : flowApprovers.length > 0 ? (
            <View style={s.wrapRow}>
              {flowApprovers.map(person => (
                <Chip
                  key={person.id}
                  text={`${person.name}${person.role ? ` · ${person.role}` : person.counselor ? ' · 辅导员' : ''}`}
                  selected={person.id === approverId}
                  onPress={() => setApproverId(person.id)}
                />
              ))}
            </View>
          ) : (
            <Text style={styles.subtitle}>点击下方「核对并预览申请」后确认审批导员。</Text>
          )}

          <View style={[s.rowBetween, { marginTop: 6 }]}>
            <Text style={c.label}>抄录人 / 抄送人（选填）</Text>
            <Chip text="+ 搜索老师/学生" onPress={() => setCcModalVisible(true)} />
          </View>
          {recentCc.length > 0 && (
            <View style={s.wrapRow}>
              {recentCc.map(p => {
                const picked = ccPeople.some(item => item.id === p.id);
                return <Chip key={p.id} text={`${p.name}（上次抄送）`} selected={picked}
                  onPress={() => syncCc(picked ? ccPeople.filter(i => i.id !== p.id) : [...ccPeople, p])} />;
              })}
            </View>
          )}
          {ccPeople.length > 0 ? (
            <View style={s.wrapRow}>
              {ccPeople.map(p => (
                <Chip key={p.id} text={`${p.name}（${p.personType === 1 ? '学生' : '老师'}） ✕`} selected
                  onPress={() => syncCc(ccPeople.filter(i => i.id !== p.id))} />
              ))}
            </View>
          ) : (
            <Text style={styles.subtitle}>未选择抄录人（可点击右上角搜索添加任课老师或班干部）。</Text>
          )}
        </Panel>

        {/* 6. Disclaimer Checkbox & Preview Button */}
        <Panel>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }}
            onPress={() => setAgreed(v => !v)} style={s.agreeRow}>
            <Icon name={agreed ? 'checkbox' : 'square-outline'} size={19} color={agreed ? colors.forest : colors.muted} />
            <Text style={s.agreeText}>本人承诺填写的请假信息真实有效，并对本次请假申请的信息真实性负责。</Text>
          </Pressable>

          <Button
            title="核对并生成正式请假单"
            busy={busy}
            disabled={busy || uploading || !selected || !duration || reasonLen < reasonMin || !agreed || (out && !form.destination.trim())}
            onPress={() => void run(async signal => {
              const response = await api.cpdailyLeavePreview(
                { ...form, type: activeTypeCode, start: schoolTime(form.start), end: schoolTime(form.end), out },
                signal,
              );
              if (signal.aborted) return;
              setPreview(response);
              setApproverId(prev =>
                (prev && response.approvers.some(a => a.id === prev))
                  ? prev
                  : (response.defaultApproverId || response.approvers[0]?.id || ''));
            }, error => {
              if (error instanceof AppError && error.kind === 'binding') reconnect();
              return errorMessage(error);
            })}
          />
        </Panel>
      </> : (
        <Panel>
          <Text style={c.label}>最终核对请假单</Text>
          <InfoRow label="请假类型" value={selected?.name ?? '请假'} />
          <InfoRow label="请假时间" value={`${form.start} 至 ${form.end}${duration ? `（共 ${duration}）` : ''}`} />
          <InfoRow label="是否离校" value={out ? '需要离校' : '校内请假（不离校）'} />
          {out && <InfoRow label="目的地" value={[form.destination, form.phone].filter(Boolean).join(' · ')} />}
          <InfoRow label="请假原因" value={form.reason} />
          {ccPeople.length > 0 && <InfoRow label="抄录人" value={ccPeople.map(p => p.name).join('、')} />}

          <Text style={c.label}>确认审批导员</Text>
          <View style={s.wrapRow}>
            {preview.approvers.map(person => (
              <Chip key={person.id}
                text={[person.name, person.role || (person.counselor ? '辅导员' : '')].filter(Boolean).join(' · ')}
                selected={person.id === approverId}
                onPress={() => { if (!busy && !attempted) setApproverId(person.id); }} />
            ))}
          </View>
          {!!preview.disclaimer && <Text style={styles.subtitle}>{preview.disclaimer}</Text>}
          {!attempted && (
            <Button
              title="确认提交至今日校园"
              busy={busy}
              disabled={!approverId || busy}
              onPress={confirmSubmit}
            />
          )}
          {attempted
            ? <Button title="查看请假记录" quiet disabled={busy} onPress={records} />
            : <Button title="返回修改表单" quiet disabled={busy} onPress={() => setPreview(null)} />}
        </Panel>
      )}

      {!!problem && <StatusBox title="请假申请提示">{problem}</StatusBox>}

      <CpdailyTimePickerModal
        visible={timeModal.visible}
        initialTarget={timeModal.target}
        start={form.start}
        end={form.end}
        onClose={() => setTimeModal(prev => ({ ...prev, visible: false }))}
        onApply={(nextStart, nextEnd) => update({ start: nextStart, end: nextEnd })}
      />

      <CpdailyCcPickerModal
        visible={ccModalVisible}
        api={api}
        selected={ccPeople}
        onClose={() => setCcModalVisible(false)}
        onApply={syncCc}
        onAuthNeeded={reconnect}
      />
    </>;
  }}</Result>;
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
        meta={[taskStatus(task), task.start && task.end ? `${task.start} ~ ${task.end}` : (task.start || task.end)].filter(Boolean).join(' · ')}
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
  const detail = useCampusRead(hasIds, load);
  const { busy, problem, setProblem, run } = useOperation();
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [needNativeApp, setNeedNativeApp] = useState(false);
  useRefreshOnReturn(detail.retry);

  async function uploadSelfie() {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      const res = perm.granted
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], base64: true, quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7 });
      const asset = res.assets?.[0];
      if (res.canceled || !asset?.base64) return;
      setUploading(true);
      setProblem('');
      const mime = asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
      const uploaded = await api.cpdailyUploadAttachment(asset.base64, mime, channel);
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
      const currentStatus = taskStatus({ ...task, group: data.status ? 'signedTasks' : task.group, status: data.status || task.status });
      const isUnsigned = task.group === 'unSignedTasks' && data.status !== '1';
      return <>
        <InfoRow label="当前状态" value={currentStatus} />
        {!!data.sender && <InfoRow label="发布人" value={data.sender} />}
        {!!data.description && <InfoRow label="任务说明" value={data.description} />}
        {data.places.length > 0 && <InfoRow label="签到围栏" value={data.places.join('、')} />}
        {data.photo && <InfoRow label="拍照要求" value={data.photoRequirements.join('；') || '任务要求上传现场照片'} />}
        {data.extra && <InfoRow label="附加问题" value="包含附加问卷题，请在今日校园 App 填写" />}

        {isUnsigned && !data.extra && <>
          {data.photo && (
            <View style={c.row}>
              <Button title={uploading ? '正在上传照片…' : photoUrl ? '重新拍照上传' : '拍照/上传查寝图片'}
                quiet busy={uploading} disabled={uploading || busy} onPress={() => { void uploadSelfie(); }} />
              {!!photoUrl && <StatusBadge text="照片已上传" />}
            </View>
          )}
          <Button
              title="确认提交查寝签到"
              busy={busy}
              disabled={busy || uploading || (data.photo && !photoUrl)}
              onPress={() => Alert.alert('确认提交查寝签到？', '青途将读取本次手机实时位置并提交签到。', [
                { text: '取消', style: 'cancel' },
                {
                  text: '确认签到',
                  onPress: () => void run(async signal => {
                    setNeedNativeApp(false);
                    const position = await currentCpdailyLocation(signal);
                    await api.cpdailySubmitCheckin(channel, task.id, task.instanceId, {
                      ...position, photoUrl,
                    }, signal);
                    if (!signal.aborted) detail.retry();
                  }, err => {
                    if (err instanceof AppError && err.kind === 'binding') reconnect();
                    if (err instanceof AppError && err.kind === 'selection') setNeedNativeApp(true);
                    return errorMessage(err);
                  }),
                },
              ])}
          />
        </>}
      </>;
    }}</Result>}
    {!!problem && <StatusBox title="查寝操作提示">{problem}</StatusBox>}
    {needNativeApp && <Text style={styles.subtitle}>无法在青途完成时，可打开今日校园 App 核对任务。</Text>}
    <Button title="打开今日校园 App 办理" quiet={!needNativeApp} onPress={() => void openCpdailyApp()} />
    {hasIds && <Button title="刷新签到状态" quiet onPress={detail.retry} />}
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
  topBar: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  switchRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  pickerCell: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 13, paddingVertical: 12, borderRadius: 14,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
  },
  pickerCellLabel: { fontSize: 13, fontWeight: '700', color: colors.inkSoft, width: 64 },
  pickerCellValue: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  attachThumbWrap: { alignItems: 'center', gap: 4 },
  attachThumb: { width: 64, height: 64, borderRadius: 10, borderWidth: 1, borderColor: colors.line },
  agreeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  agreeText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.inkSoft },
  infoBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.soft, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12,
  },
  infoBannerText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.forest, lineHeight: 18 },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statBox: {
    flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12,
    backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line, gap: 2,
  },
  statNum: { fontSize: 18, fontWeight: '800', color: colors.ink },
  statLabel: { fontSize: 11, fontWeight: '600', color: colors.muted },
});
