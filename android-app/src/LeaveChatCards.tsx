import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, Chip, InfoRow, LinkCard, Panel, StatusBadge } from './campusUi';
import type {
  LeaveAction,
  LeaveDraftAction,
  LeaveReportAction,
} from './contracts';
import { leaveDraftIsCurrent } from './contracts';
import { openCpdailyLeaveApp } from './CpdailyWidgets';
import { AppError } from './network';
import { currentCpdailyLocation } from './cpdailyLocation';
import type { Platform } from './PlatformLogin';
import { Button, colors, Icon, StatusBox, styles } from './ui';

export function LeaveAssistantCard({
  api, action, openLeave, authorize, cancelDraft,
}: {
  api: CampusApi;
  action: LeaveAction;
  openLeave: (next: LeaveAction) => void;
  cancelDraft: () => void;
  authorize: (platform: Platform) => void;
}) {
  if (action.kind === 'DRAFT') {
    if (!leaveDraftIsCurrent(action)) return null;
    return <AiLeaveDraftCard draft={action} openLeave={openLeave} cancelDraft={cancelDraft} />;
  }
  if (action.kind === 'REPORT') {
    return <AiLeaveReportCard api={api} report={action} openLeave={openLeave} authorize={authorize} />;
  }
  if (action.kind === 'CHECKIN') {
    return <LinkCard icon="location-outline" testID="assistant-leave-action"
      title="查看查寝任务与月度出勤" meta="辅导员签到 · 专用查寝 · 宿管查寝"
      onPress={() => openLeave(action)} />;
  }
  if (action.kind === 'RECORDS' && action.pending_withdraw) {
    return <LinkCard icon="arrow-undo-outline" testID="assistant-leave-withdraw"
      title="选择待审批假条" meta="查看进度并确认撤回" onPress={() => openLeave(action)} />;
  }
  return <LinkCard icon="clipboard-outline" testID="assistant-leave-action"
    title="查看请假记录与审批进度" meta="可查看审批意见或撤回待审假条"
    onPress={() => openLeave(action)} />;
}

function AiLeaveDraftCard({ draft, openLeave, cancelDraft }: {
  draft: LeaveDraftAction; openLeave: (next: LeaveAction) => void; cancelDraft: () => void;
}) {
  return <View testID="assistant-leave-action"><Panel>
    {draft.leave_type && <InfoRow label="请假类型" value={draft.leave_type === 'OUT_OF_CITY' ? '离开本市' : '校内请假'} />}
    {!!draft.matched_courses.length && <InfoRow label="关联课程" value={draft.matched_courses.join('、')} />}
    {draft.start && <InfoRow label="开始时间" value={draft.start} />}
    {draft.end && <InfoRow label="结束时间" value={draft.end} />}
    {draft.reason && <InfoRow label="请假原因" value={draft.reason} />}
    {draft.out != null && <InfoRow label="需要离校" value={draft.out ? '是' : '否'} />}
    {draft.destination && <InfoRow label="目的地" value={draft.destination} />}
    <Button title="打开请假表单" testID="ai-open-leave-form" onPress={() => {
      if (leaveDraftIsCurrent(draft)) openLeave(draft);
      else Alert.alert('请假草稿已过期', '可以在聊天中重新申请。');
    }} />
    <Button title="取消草稿" quiet onPress={cancelDraft} />
  </Panel></View>;
}

function AiLeaveReportCard({
  api, report, openLeave, authorize,
}: {
  api: CampusApi;
  report: LeaveReportAction;
  openLeave: (next: LeaveAction) => void;
  authorize: (platform: Platform) => void;
}) {
  const [leaves, setLeaves] = useState(report.leaves);
  const [selectedId, setSelectedId] = useState(report.selected_leave_id ?? report.leaves[0]?.id ?? '');
  const [loading, setLoading] = useState(!report.leaves.length);
  const [partial, setPartial] = useState(report.partial);
  const [readError, setReadError] = useState('');
  const [needAuth, setNeedAuth] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [needNativeApp, setNeedNativeApp] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  // If Agent didn't preload unreported leaves (e.g. unauthenticated or freshly authorized), fetch automatically!
  useEffect(() => {
    if (report.leaves.length > 0) return;
    const controller = new AbortController();
    setLoading(true);
    setReadError('');
    api.cpdailyUnreportedLeaves(controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setNeedAuth(false);
        setPartial(res.partial);
        const mapped = res.items.map(it => ({
          id: it.leave.id,
          type: it.leave.type || '请假',
          start: it.leave.start,
          end: it.leave.end,
          reason: it.leave.reason,
          out: it.out,
          auto_report: it.autoReport,
          act_status: it.leave.actStatus || it.leave.status,
          report_places: it.reportPlaces,
          suggested_location: it.suggestedLocation,
          suggested_longitude: it.suggestedLongitude,
          suggested_latitude: it.suggestedLatitude,
        }));
        setLeaves(mapped);
        if (mapped[0]) setSelectedId(mapped[0].id);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof AppError && err.kind === 'binding') setNeedAuth(true);
        else setReadError(errorMessage(err));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, report.leaves.length]);

  const currentLeave = leaves.find(l => l.id === selectedId) ?? leaves[0];
  const overdue = currentLeave?.act_status === '7';

  const pendingReport = useRef<AbortController | null>(null);
  useEffect(() => () => pendingReport.current?.abort(), []);

  async function confirmReport() {
    if (!currentLeave || inFlight.current || done) return;
    const controller = new AbortController();
    pendingReport.current = controller;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNeedNativeApp(false);
    try {
      const position = await currentCpdailyLocation(controller.signal);
      await api.cpdailyReportLeave(currentLeave.id, position, controller.signal);
      if (controller.signal.aborted) return;
      setDone(true);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof AppError && err.kind === 'binding') setNeedAuth(true);
      if (err instanceof AppError && err.kind === 'selection') setNeedNativeApp(true);
      setError(errorMessage(err));
    } finally {
      pendingReport.current = null;
      inFlight.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (cancelled) {
    return <Panel>
      <Text style={styles.subtitle}>已取消销假操作，假条保持原状态。</Text>
    </Panel>;
  }

  if (done && currentLeave) {
    return <Panel>
      <View style={s.headerRow}>
        <Icon name="checkmark-circle" size={20} color={colors.forest} />
        <Text style={c.label}>销假请求已受理</Text>
        <StatusBadge text="待核实状态" />
      </View>
      <InfoRow label="假条" value={`${currentLeave.type}（${currentLeave.start} 至 ${currentLeave.end}）`} />
      <Button title="查看请假记录" quiet onPress={() => openLeave({ kind: 'RECORDS' })} />
    </Panel>;
  }

  return <View testID="assistant-leave-action"><Panel>
    <View style={s.headerRow}>
      <Icon name="navigate-circle-outline" size={19} color={colors.teal} />
      <Text style={[c.label, { flex: 1 }]}>AI 销假办理</Text>
      {currentLeave && <StatusBadge text={overdue ? '销假逾期' : '待销假'} warning={overdue} />}
    </View>

    {loading ? (
      <StatusBox title="正在读取未销假请假单与定位围栏…" busy />
    ) : needAuth ? (
      <>
        <Text style={styles.subtitle}>连接今日校园授权后，可读取本人待销假假条。</Text>
        <Button title="前往今日校园授权" onPress={() => authorize('CPDAILY')} />
      </>
    ) : readError || (partial && !currentLeave) ? (
      <>
        <StatusBox title="待销假记录尚未核对完整">{readError || '请刷新或到今日校园核对逾期假条。'}</StatusBox>
        <Button title="前往销假专页核对" quiet onPress={() => openLeave(report)} />
      </>
    ) : !currentLeave ? (
      <>
        <Text style={styles.subtitle}>暂未查到待销假的请假单。</Text>
        <Button title="查看全部请假记录" quiet onPress={() => openLeave({ kind: 'RECORDS' })} />
      </>
    ) : (
      <>
        {partial && <Text style={styles.subtitle}>仅显示已核实可销假的记录，请在今日校园核对其余假条。</Text>}
        {leaves.length > 1 && (
          <View style={s.wrapRow}>
            {leaves.map((item, idx) => (
              <Chip key={item.id} text={`假条${idx + 1} · ${item.start}`} selected={item.id === currentLeave.id}
                onPress={() => { if (!busy) setSelectedId(item.id); }} />
            ))}
          </View>
        )}

        <InfoRow label="待销假单" value={`${currentLeave.type} · ${currentLeave.start} 至 ${currentLeave.end}`} />
        <InfoRow label="请假原因" value={currentLeave.reason} />
        {currentLeave.report_places.length > 0 &&
          <InfoRow label="校方围栏" value={currentLeave.report_places.join('、')} />}
        <Text style={styles.subtitle}>确认后读取手机实时位置。</Text>
        {!!error && <StatusBox title="销假结果提示">{error}</StatusBox>}
        <Button title="打开今日校园 App 销假" quiet={!needNativeApp}
          onPress={() => void openCpdailyLeaveApp()} testID="cpdaily-open-official-report" />

        <View style={c.row}>
          <Button title={busy ? '正在销假…' : '是，确认销假'} testID="ai-confirm-leave-report"
            busy={busy} disabled={busy} onPress={() => { void confirmReport(); }} />
          <Button title="否，暂不销假" quiet disabled={busy} onPress={() => setCancelled(true)} />
          <Button title="销假专页" quiet disabled={busy} onPress={() => openLeave(report)} />
        </View>
      </>
    )}
  </Panel></View>;
}

const s = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
