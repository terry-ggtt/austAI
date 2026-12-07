import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, campusDay, Chip, Field, InfoRow, LinkCard, Panel, StatusBadge } from './campusUi';
import type {
  CpdailyApprover,
  CpdailyCcPerson,
  LeaveAction,
  LeaveDraftAction,
  LeaveReportAction,
} from './contracts';
import {
  COMMON_REGIONS,
  completeShortReasonClient,
  CpdailyCcPickerModal,
  CpdailyTimePickerModal,
  formatLeaveDuration,
  openCpdailyApp,
  QUICK_LEAVE_REASONS,
  splitDestination,
} from './CpdailyWidgets';
import { AppError } from './network';
import { currentCpdailyLocation } from './cpdailyLocation';
import type { Platform } from './PlatformLogin';
import { Button, colors, Icon, StatusBox, styles } from './ui';

export function LeaveAssistantCard({
  api, action, openLeave, authorize,
}: {
  api: CampusApi;
  action: LeaveAction;
  openLeave: (next: LeaveAction) => void;
  authorize: (platform: Platform) => void;
}) {
  if (action.kind === 'DRAFT') {
    if (!action.active) return null;
    return <AiLeaveDraftCard api={api} draft={action} openLeave={openLeave} authorize={authorize} />;
  }
  if (action.kind === 'REPORT') {
    return <AiLeaveReportCard api={api} report={action} openLeave={openLeave} authorize={authorize} />;
  }
  if (action.kind === 'CHECKIN') {
    return <LinkCard icon="location-outline" testID="assistant-leave-action"
      title="查看查寝任务与月度出勤" meta="辅导员签到 · 专用查寝 · 宿管查寝"
      onPress={() => openLeave(action)} />;
  }
  return <LinkCard icon="clipboard-outline" testID="assistant-leave-action"
    title="查看请假记录与审批进度" meta="可查看审批意见或撤回待审假条"
    onPress={() => openLeave(action)} />;
}

function AiLeaveDraftCard({
  api, draft, openLeave, authorize,
}: {
  api: CampusApi;
  draft: LeaveDraftAction;
  openLeave: (next: LeaveAction) => void;
  authorize: (platform: Platform) => void;
}) {
  const [leaveType, setLeaveType] = useState<'IN_CAMPUS' | 'OUT_OF_CITY'>(draft.leave_type ?? 'IN_CAMPUS');
  const [start, setStart] = useState(draft.start ?? '');
  const [end, setEnd] = useState(draft.end ?? '');
  const [reason, setReason] = useState(draft.reason ?? '');
  const [out, setOut] = useState<boolean>(draft.out ?? (draft.leave_type === 'OUT_OF_CITY'));
  const initialDest = useMemo(() => splitDestination(draft.destination ?? ''), [draft.destination]);
  const [region, setRegion] = useState(initialDest.region);
  const [detailAddr, setDetailAddr] = useState(initialDest.detail);
  const [phone, setPhone] = useState(draft.phone ?? '');

  const [approvers, setApprovers] = useState<CpdailyApprover[]>(() =>
    draft.approvers.map(a => ({ id: a.id, name: a.name, role: a.role, counselor: a.counselor })));
  const [approverId, setApproverId] = useState(draft.approver_id ?? '');
  const [flowLoading, setFlowLoading] = useState(false);
  const [needAuth, setNeedAuth] = useState(false);

  const [ccPeople, setCcPeople] = useState<CpdailyCcPerson[]>(() =>
    draft.cc_people.map(p => ({
      id: p.id, userId: p.user_id, name: p.name, label: p.label, personType: p.person_type,
    })));
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [ccPickerOpen, setCcPickerOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const inFlight = useRef(false);

  // Sync incoming AI turn updates when not yet submitted
  useEffect(() => {
    if (submittedId) return;
    if (draft.leave_type) setLeaveType(draft.leave_type);
    if (draft.start) setStart(draft.start);
    if (draft.end) setEnd(draft.end);
    if (draft.reason) setReason(draft.reason);
    if (draft.out != null) setOut(draft.out);
    if (draft.destination) {
      const sp = splitDestination(draft.destination);
      setRegion(sp.region);
      setDetailAddr(sp.detail);
    }
    if (draft.approvers.length) {
      setApprovers(draft.approvers.map(a => ({ id: a.id, name: a.name, role: a.role, counselor: a.counselor })));
    }
    if (draft.approver_id) setApproverId(draft.approver_id);
  }, [draft, submittedId]);

  const duration = formatLeaveDuration(start, end);
  const effectiveOut = out || leaveType === 'OUT_OF_CITY';
  const destination = effectiveOut && detailAddr.trim() ? `${region.trim()}/${detailAddr.trim()}` : '';
  const reasonLen = Array.from(reason.trim()).length;
  const typeCode = leaveType === 'OUT_OF_CITY' ? 13 : 14;

  // Auto-fetch counselor options when time becomes valid
  useEffect(() => {
    if (!duration || submittedId) return;
    const controller = new AbortController();
    setFlowLoading(true);
    const timer = setTimeout(async () => {
      try {
        const flow = await api.cpdailyApproveFlow(
          { type: typeCode, start: start.trim().replace(' ', 'T'), end: end.trim().replace(' ', 'T') },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setNeedAuth(false);
        setApprovers(flow.approvers);
        setApproverId(prev => (prev && flow.approvers.some(a => a.id === prev)) ? prev : flow.defaultApproverId);
      } catch (err) {
        if (!controller.signal.aborted && err instanceof AppError && err.kind === 'binding') {
          setNeedAuth(true);
        }
      } finally {
        if (!controller.signal.aborted) setFlowLoading(false);
      }
    }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, typeCode, start, end, duration, submittedId]);

  async function submitDirectly() {
    if (inFlight.current || submittedId) return;
    const finalReason = reasonLen > 0 && reasonLen < 10 ? completeShortReasonClient(reason, 10) : reason.trim();
    if (finalReason !== reason.trim()) setReason(finalReason);
    if (!duration || Array.from(finalReason).length < 10) {
      setError('请先补齐有效的请假起止时间与不少于 10 字的请假原因。');
      return;
    }
    if (effectiveOut && !destination) {
      setError('离校请假需填写详细目的地地址。');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const preview = await api.cpdailyLeavePreview({
        type: typeCode,
        start: start.trim().replace(' ', 'T'),
        end: end.trim().replace(' ', 'T'),
        reason: finalReason,
        out: effectiveOut,
        destination,
        phone: phone.trim(),
        cc: ccPeople.map(p => ({
          id: p.id, userId: p.userId, name: p.name, label: p.label, personType: p.personType,
        })),
      });
      setApprovers(preview.approvers);
      const chosen = (approverId && preview.approvers.some(a => a.id === approverId))
        ? approverId
        : (preview.defaultApproverId || preview.approvers[0]?.id || '');
      if (!chosen) {
        setError('请选择一位审批导员后再确认提交。');
        return;
      }
      setApproverId(chosen);
      const receipt = await api.cpdailyLeaveConfirm(preview.id, chosen);
      setSubmittedId(receipt.id);
    } catch (err) {
      if (err instanceof AppError && err.kind === 'binding') {
        setNeedAuth(true);
      }
      setError(err instanceof AppError && ['timeout', 'network', 'response'].includes(err.kind)
        ? '提交结果暂未确认，请先打开请假记录核实，切勿重复提交。'
        : errorMessage(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (cancelled) {
    return <Panel>
      <Text style={styles.subtitle}>已取消本次 AI 请假表单，未提交任何请假申请。</Text>
    </Panel>;
  }

  if (submittedId) {
    return <Panel>
      <View style={s.headerRow}>
        <Icon name="checkmark-circle" size={20} color={colors.forest} />
        <Text style={c.label}>请假单已自动提交至今日校园</Text>
        <StatusBadge text="审批中" />
      </View>
      <InfoRow label="假条编号" value={submittedId} />
      <InfoRow label="请假时间" value={`${start} 至 ${end}`} />
      <InfoRow label="请假原因" value={reason} />
      <Button title="查看审批进度与假条详情" quiet onPress={() => openLeave({ kind: 'RECORDS' })} />
    </Panel>;
  }

  const today = campusDay();
  const tomorrow = (() => {
    const d = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  })();

  return <View testID="assistant-leave-action"><Panel>
    <View style={s.headerRow}>
      <Icon name="clipboard-outline" size={18} color={colors.forest} />
      <Text style={[c.label, { flex: 1 }]}>今日校园请假单确认卡</Text>
      <StatusBadge text={duration && reasonLen >= 10 ? '可一键提交' : '待补全信息'} warning={!duration || reasonLen < 10} />
    </View>

    {draft.matched_courses.length > 0 && (
      <View style={s.tipBox}>
        <Icon name="calendar-outline" size={15} color={colors.forest} />
        <Text style={s.tipText}>已自动提取课表时段：{draft.matched_courses.join('、')}</Text>
      </View>
    )}
    {draft.reason_completed && (
      <View style={s.tipBox}>
        <Icon name="sparkles-outline" size={15} color={colors.forest} />
        <Text style={s.tipText}>AI 已按 ≥10 字规范补全请假事由，可直接在下方修改</Text>
      </View>
    )}

    {/* Type & Out toggle */}
    <View style={s.wrapRow}>
      <Chip text="校内请假" selected={leaveType === 'IN_CAMPUS'}
        onPress={() => { setLeaveType('IN_CAMPUS'); }} />
      <Chip text="离开本市" selected={leaveType === 'OUT_OF_CITY'}
        onPress={() => { setLeaveType('OUT_OF_CITY'); setOut(true); }} />
      {leaveType === 'IN_CAMPUS' && (
        <Chip text={effectiveOut ? '需要离校 · 已开' : '不离校（到期自动销假）'} selected={effectiveOut}
          onPress={() => setOut(v => !v)} />
      )}
    </View>

    {/* Time Picker Launcher */}
    <View style={{ gap: 6 }}>
      <View style={s.rowBetween}>
        <Text style={s.subLabel}>请假起止时间{duration ? `（共 ${duration}）` : ''}</Text>
        <Chip text="今日校园时间选择器" selected={Boolean(duration)} onPress={() => setTimePickerOpen(true)} />
      </View>
      {duration ? (
        <Text style={s.timeDisplay}>{start}  至  {end}</Text>
      ) : (
        <View style={s.wrapRow}>
          <Chip text="今天下午课" onPress={() => { setStart(`${today} 14:00`); setEnd(`${today} 17:40`); }} />
          <Chip text="明天上午课" onPress={() => { setStart(`${tomorrow} 08:00`); setEnd(`${tomorrow} 11:40`); }} />
          <Chip text="明天下午课" onPress={() => { setStart(`${tomorrow} 14:00`); setEnd(`${tomorrow} 17:40`); }} />
          <Chip text="自选日期时分…" onPress={() => setTimePickerOpen(true)} />
        </View>
      )}
    </View>

    {/* Destination if leaving campus */}
    {effectiveOut && (
      <View style={{ gap: 6 }}>
        <Text style={s.subLabel}>离校目的地（省/市/区 + 详细地址）</Text>
        <View style={s.wrapRow}>
          {COMMON_REGIONS.slice(0, 4).map(r => (
            <Chip key={r.label} text={r.label} selected={region === r.prefix} onPress={() => setRegion(r.prefix)} />
          ))}
        </View>
        <Field accessibilityLabel="省市区" placeholder="省/市/区" value={region} onChangeText={setRegion} />
        <Field accessibilityLabel="详细地址" placeholder="详细地址（如 医院 / 家中）" value={detailAddr} onChangeText={setDetailAddr} />
        <Field accessibilityLabel="紧急联系电话" placeholder="紧急联系人电话（选填）" value={phone} keyboardType="phone-pad" onChangeText={setPhone} />
      </View>
    )}

    {/* Reason + Quick Reason Chips + Auto-complete */}
    <View style={{ gap: 6 }}>
      <View style={s.rowBetween}>
        <Text style={s.subLabel}>请假原因（{reasonLen}/最少10字）</Text>
        {reasonLen > 0 && reasonLen < 10 && (
          <Chip text="AI 补全满10字" onPress={() => setReason(completeShortReasonClient(reason, 10))} />
        )}
      </View>
      <View style={s.wrapRow}>
        {QUICK_LEAVE_REASONS.slice(0, 4).map(r => (
          <Chip key={r.label} text={r.label} selected={reason.trim() === r.text} onPress={() => setReason(r.text)} />
        ))}
      </View>
      <Field accessibilityLabel="请假原因" placeholder="输入请假原因（不足10字提交时会自动帮你规范补全）"
        value={reason} onChangeText={setReason} multiline maxLength={1000} />
    </View>

    {/* Counselor Selection */}
    <View style={{ gap: 6 }}>
      <Text style={s.subLabel}>审批导员选择</Text>
      {needAuth ? (
        <Button title="前往授权今日校园以加载导员" quiet onPress={() => authorize('CPDAILY')} />
      ) : flowLoading ? (
        <Text style={styles.subtitle}>正在读取本院系审批导员…</Text>
      ) : approvers.length > 0 ? (
        <View style={s.wrapRow}>
          {approvers.map(ap => (
            <Chip key={ap.id}
              text={`${ap.name}${ap.role ? ` · ${ap.role}` : ap.counselor ? ' · 辅导员' : ''}`}
              selected={ap.id === approverId}
              onPress={() => setApproverId(ap.id)} />
          ))}
        </View>
      ) : (
        <Text style={styles.subtitle}>{duration ? '点击确认提交时自动匹配导员' : '选定请假时间后自动显示可选导员'}</Text>
      )}
    </View>

    {/* CC People Selection */}
    <View style={{ gap: 6 }}>
      <View style={s.rowBetween}>
        <Text style={s.subLabel}>抄录人（选填）</Text>
        <Chip text="+ 选择抄录人" onPress={() => setCcPickerOpen(true)} />
      </View>
      {ccPeople.length > 0 && (
        <View style={s.wrapRow}>
          {ccPeople.map(p => (
            <Chip key={p.id} text={`${p.name} ✕`} selected
              onPress={() => setCcPeople(prev => prev.filter(x => x.id !== p.id))} />
          ))}
        </View>
      )}
    </View>

    {!!error && <StatusBox title="提交提示">{error}</StatusBox>}

    <View style={c.row}>
      <Button
        title={busy ? '正在提交请假单…' : '确认提交请假'}
        testID="ai-confirm-leave-submit"
        busy={busy}
        disabled={busy || !duration || !reason.trim() || (effectiveOut && !detailAddr.trim())}
        onPress={() => { void submitDirectly(); }}
      />
      <Button
        title="完整表单"
        quiet
        disabled={busy}
        onPress={() => openLeave({
          ...draft,
          leave_type: leaveType,
          start: duration ? start : null,
          end: duration ? end : null,
          reason: reason.trim() || null,
          out: effectiveOut,
          destination: destination || null,
          phone: phone.trim() || null,
          approver_id: approverId || null,
          cc_people: ccPeople.map(p => ({
            id: p.id, user_id: p.userId, name: p.name, label: p.label, person_type: p.personType,
          })),
        })}
      />
      <Button title="取消" quiet disabled={busy} onPress={() => setCancelled(true)} />
    </View>

    <CpdailyTimePickerModal
      visible={timePickerOpen}
      start={start}
      end={end}
      onClose={() => setTimePickerOpen(false)}
      onApply={(sNext, eNext) => { setStart(sNext); setEnd(eNext); }}
    />
    <CpdailyCcPickerModal
      visible={ccPickerOpen}
      api={api}
      selected={ccPeople}
      onClose={() => setCcPickerOpen(false)}
      onApply={setCcPeople}
      onAuthNeeded={() => authorize('CPDAILY')}
    />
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
  const [loading, setLoading] = useState(false);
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
    api.cpdailyUnreportedLeaves(controller.signal)
      .then(res => {
        if (controller.signal.aborted) return;
        setNeedAuth(false);
        const mapped = res.items.map(it => ({
          id: it.leave.id,
          type: it.leave.type || '请假',
          start: it.leave.start,
          end: it.leave.end,
          reason: it.leave.reason,
          out: it.out,
          auto_report: it.autoReport,
          report_places: it.reportPlaces,
          suggested_location: it.suggestedLocation,
          suggested_longitude: it.suggestedLongitude,
          suggested_latitude: it.suggestedLatitude,
        }));
        setLeaves(mapped);
        if (mapped[0]) setSelectedId(mapped[0].id);
      })
      .catch(err => {
        if (!controller.signal.aborted && err instanceof AppError && err.kind === 'binding') {
          setNeedAuth(true);
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, report.leaves.length]);

  const currentLeave = leaves.find(l => l.id === selectedId) ?? leaves[0];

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
      {currentLeave && <StatusBadge text={currentLeave.auto_report ? '支持到期自动销假' : '待销假'} />}
    </View>

    {loading ? (
      <StatusBox title="正在读取未销假请假单与定位围栏…" busy />
    ) : needAuth ? (
      <>
        <Text style={styles.subtitle}>连接今日校园授权后，可读取本人待销假假条。</Text>
        <Button title="前往今日校园授权" onPress={() => authorize('CPDAILY')} />
      </>
    ) : !currentLeave ? (
      <>
        <Text style={styles.subtitle}>当前没有「审批已通过且未销假」的请假单。</Text>
        <Button title="查看全部请假记录" quiet onPress={() => openLeave({ kind: 'RECORDS' })} />
      </>
    ) : (
      <>
        {leaves.length > 1 && (
          <View style={s.wrapRow}>
            {leaves.map((item, idx) => (
              <Chip key={item.id} text={`假条${idx + 1} · ${item.start}`} selected={item.id === currentLeave.id}
                onPress={() => setSelectedId(item.id)} />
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
          onPress={() => void openCpdailyApp()} testID="cpdaily-open-official-report" />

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
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  subLabel: { fontSize: 12.5, fontWeight: '700', color: colors.inkSoft },
  timeDisplay: {
    fontSize: 13.5, fontWeight: '700', color: colors.forest,
    backgroundColor: colors.soft, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 10,
  },
  tipBox: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.soft, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10,
  },
  tipText: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.forest, lineHeight: 17 },
});
