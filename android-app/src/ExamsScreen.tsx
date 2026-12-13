import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { Chip, Field, InfoRow, Panel, c, campusDay, shiftDay, useScreenBack, validDay } from './campusUi';
import { Button, colors, Heading, Icon, IconButton, radius, StatusBox, styles } from './ui';
import { CalendarField } from './CalendarField';
import { endAfter, nextExamTick, examStatus, officialExamStatus, type Exam } from './examPresentation';
import type { CampusApi } from './api';
import type { AcademicSemesters, ExamSchedule } from './contracts';
import { DIRECTORY_REFRESH, useRetainedRead, type RetainedRead } from './useRetainedRead';
import type { Remote } from './useRemote';

const examRows = z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), day: z.string(),
  start: z.string(), end: z.string(), room: z.string() }));
const blank = { id: '', name: '', type: '', day: '', start: '', end: '', room: '' };
const empty: Exam[] = [];

/** Reads and atomically replaces the device's saved exam list for this account and campus endpoint. */
export function useExams(namespace: string, owner?: string) {
  const key = owner ? namespace + '.exams.' + owner : null;
  const [snapshot, setSnapshot] = useState<{ key: string; rows: Exam[] }>();
  const [failure, setFailure] = useState<string>();
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  const currentKey = useRef(key);
  const writeVersion = useRef(0);
  useEffect(() => { currentKey.current = key; }, [key]);
  useEffect(() => {
    if (!key) return;
    let active = true;
    const version = writeVersion.current;
    setFailure(undefined);
    void SecureStore.getItemAsync(key).then(value => {
      if (!active || version !== writeVersion.current) return;
      setSnapshot({ key, rows: value ? examRows.parse(JSON.parse(value)) : [] });
    }).catch(() => {
      if (active) setFailure('无法读取设备上的考试安排。');
    });
    return () => { active = false; };
  }, [key, revision]);
  const ready = !!key && snapshot?.key === key;

  /** Persists the edited snapshot before it becomes visible to either tab. */
  async function save(rows: Exam[]) {
    if (!ready || !key || pending.current) return false;
    pending.current = true;
    writeVersion.current += 1;
    try {
      await SecureStore.setItemAsync(key, JSON.stringify(rows));
      if (currentKey.current !== key) return false;
      setSnapshot({ key, rows });
      return true;
    } finally {
      pending.current = false;
    }
  }
  return { rows: ready ? snapshot.rows : empty, ready, failure, save, retry: () => setRevision(value => value + 1) };
}

/** Shows the school's schedule and the device's existing personal reminders. */
export function ExamsScreen({ exams, signed, active, authorize, onScrollActivity, onEditorVisibility,
  api, catalog, catalogState, official, refreshOfficial, scope, project, pickProject }: {
  api: CampusApi; catalog?: AcademicSemesters; catalogState: Remote<unknown>;
  official: RetainedRead<ExamSchedule>; refreshOfficial: () => void; scope: unknown;
  project?: string; pickProject: (id: string) => void;
  exams: ReturnType<typeof useExams>; signed: boolean; active: boolean; authorize: () => void; onScrollActivity?: () => void; onEditorVisibility?: (visible: boolean) => void;
}) {
  const [draft, setDraft] = useState<Exam | null>(null);
  const [selection, setSelection] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const semester = catalog?.currentSemesterId;
  const term = catalog?.terms?.find(item => item.id === semester);
  const termNumber = term?.name?.match(/^0?([12])$/)?.[1];
  const termName = termNumber ? '第' + termNumber + '学期' : term?.name;
  const termLabel = [term?.year, termName].filter(Boolean).join(' · ') || '本学期';
  const projects = useRetainedRead(signed && active && (!!project || catalogState.type === 'error' && catalogState.kind === 'selection'),
    'academic-projects', api.projects, DIRECTORY_REFRESH, scope);
  const ready = official.state.type === 'ready' ? official.state.data : undefined;
  const officialError = !catalog && catalogState.type === 'error' ? catalogState :
    semester && official.state.type === 'error' ? official.state : undefined;
  const editing = draft != null;
  useEffect(() => {
    if (!active || !editing) return;
    onEditorVisibility?.(true);
    return () => onEditorVisibility?.(false);
  }, [active, editing, onEditorVisibility]);
  const selected = exams.rows.find(row => row.id === selection);
  const sorted = useMemo(() => [...exams.rows].sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start)), [exams.rows]);
  const list = useRef<FlatList<Exam>>(null);
  const today = campusDay();
  useEffect(() => {
    if (!active || editing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function tick() {
      clearTimeout(timer);
      if (AppState.currentState && AppState.currentState !== 'active') return;
      const instant = Date.now();
      setNow(instant);
      const delay = nextExamTick(ready?.tasks ?? [], sorted, instant);
      if (delay != null) timer = setTimeout(tick, delay);
    }
    const sub = AppState.addEventListener('change', tick);
    tick();
    return () => { clearTimeout(timer); sub.remove(); };
  }, [active, editing, ready, sorted]);
  function cancelEdit() {
    if (busy) return;
    const original = selected ?? blank;
    const close = () => { setDraft(null); setFeedback(''); };
    if (draft && Object.keys(blank).some(key => draft[key as keyof Exam] !== original[key as keyof Exam])) {
      Alert.alert('放弃未保存的修改？', undefined, [
        { text: '继续编辑', style: 'cancel' }, { text: '放弃', style: 'destructive', onPress: close },
      ]);
    } else close();
  }
  useScreenBack(active && !!(draft || selected), () => {
    if (draft) cancelEdit();
    else setSelection(undefined);
  });
  useEffect(() => {
    if (editing || selection) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [editing, selection]);
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const valid = draft && draft.name.trim() && validDay(draft.day) &&
    clock.test(draft.start) && clock.test(draft.end) && draft.start < draft.end;

  /** Reports a failed device write while preserving the form and existing list. */
  async function store(rows: Exam[]) {
    setBusy(true);
    setFeedback('');
    try {
      if (!await exams.save(rows)) return;
      setDraft(null);
      setSelection(undefined);
    } catch {
      setFeedback('考试安排未保存，请重试。');
    } finally {
      setBusy(false);
    }
  }

  /** Applies a stable-id update after validating inputs and checking for duplicate entries. */
  function submit() {
    if (!draft || !valid || busy) return;
    const next = { ...draft, name: draft.name.trim(), type: draft.type.trim(), room: draft.room.trim() };
    if (exams.rows.some(row => row.id !== next.id && row.name === next.name && row.day === next.day &&
        row.start === next.start && row.end === next.end)) {
      setFeedback('已有同一课程及时间的考试。');
      return;
    }
    next.id ||= Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const action = () => { void store([...exams.rows.filter(row => row.id !== next.id), next]); };
    if (draft.id) Alert.alert('保存对考试安排的修改？', undefined, [
      { text: '取消', style: 'cancel' }, { text: '保存', onPress: action },
    ]);
    else action();
  }

  return <View style={styles.root} testID="exams-screen">
    <View style={[layout.toolbar, { paddingRight: 16 }]}>
      <View style={layout.main}><Heading title={draft ? '考试提醒' : '我的考试'} /></View>
      {signed && exams.ready && !draft && !selected && <Chip text="＋ 添加提醒" onPress={() => { setDraft(blank); setFeedback(''); }} />}
    </View>
    <FlatList ref={list} contentContainerStyle={[styles.content, { paddingBottom: 80 }]} onScrollBeginDrag={onScrollActivity} keyboardShouldPersistTaps="handled"
      data={draft || selected || !signed ? [] : sorted}
      keyExtractor={row => row.id} onRefresh={signed && !draft && !selected ? refreshOfficial : undefined}
      refreshing={signed && !draft && !selected && official.refreshing}
      ListHeaderComponent={<View style={{ gap: 12 }}>
        {signed && !draft && !selected && <>
          <View style={layout.toolbar}>
            <View style={layout.main}>
              <Text style={styles.sectionTitle}>本学期考试</Text>
              {!!semester && termLabel !== '本学期' && <Text style={layout.meta}>{termLabel}</Text>}
            </View>
            <IconButton label="刷新考试" name="refresh" tone="ghost" onPress={refreshOfficial} />
          </View>
          {projects.state.type === 'ready' && projects.state.data.length > 1 && <View style={c.row}>
            {projects.state.data.map(id => <Chip key={id} text={'教学项目 ' + id}
              onPress={() => pickProject(id)} />)}
          </View>}
          {!!official.refreshError && <Text style={styles.subtitle}>{official.refreshError}</Text>}
          {officialError ? <StatusBox title={officialError.kind === 'expired' || officialError.kind === 'authentication' || officialError.kind === 'binding'
            ? '请重新登录教务' : '无法读取教务考试'} action={officialError.kind === 'expired' || officialError.kind === 'authentication' || officialError.kind === 'binding'
            ? { title: '前往登录', run: authorize } : { title: '重试', run: refreshOfficial }}>{officialError.message}</StatusBox>
            : !ready ? <StatusBox title="正在读取教务考试" busy />
            : ready.tasks.length === 0 ? <StatusBox title="本学期暂无教务考试安排" />
            : [false, true].map(finished => {
              const group = ready.tasks.filter(row => row.finished === finished);
              return group.length > 0 && <View key={String(finished)} style={{ gap: 8 }}>
                <Text style={styles.sectionTitle}>{finished ? '已完成' : '未完成'}</Text>
                {group.map(row => <CompactExam key={row.examTaskId} testID={'official-exam-' + row.examTaskId} title={row.courseName} type={row.examTypeName}
                  when={row.date + '  ' + shortClock(row.timeStart) + '–' + shortClock(row.timeEnd)}
                  room={row.placeName || '教务未提供地点'} finished={row.finished}
                  status={officialExamStatus({ day: row.date, start: row.timeStart, end: row.timeEnd }, row.finished, now)} />)}
              </View>;
            })}
          <Text style={styles.sectionTitle}>手动考试提醒</Text>
          <Text style={styles.subtitle}>提醒保存在这台设备上，不会修改教务记录。</Text>
        </>}
        {feedback ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{feedback}</Text> : null}
        {draft && <Panel>
          <Text style={styles.sectionTitle}>{draft.id ? '编辑考试' : '添加考试'}</Text>
          <Field testID="exam-field-name" value={draft.name} placeholder="课程名称（必填）" accessibilityLabel="课程名称"
            maxLength={80} editable={!busy} onChangeText={name => setDraft({ ...draft, name })} />
          <Text style={c.label}>考试日期</Text>
          <View style={c.row}>{['今天', '明天', '后天'].map((label, offset) =>
            <Chip key={label} text={label} selected={draft.day === shiftDay(today, offset)}
              onPress={() => { if (!busy) setDraft({ ...draft, day: shiftDay(today, offset) }); }} />)}</View>
          <CalendarField label="日期 YYYY-MM-DD" testID="exam-field-day" disabled={busy} value={draft.day}
            onChange={day => setDraft({ ...draft, day })} />
          <Text style={c.label}>考试时间</Text>
          <CalendarField label="开始时间 HH:mm" kind="clock" testID="exam-field-start" disabled={busy} value={draft.start}
            onChange={start => setDraft({ ...draft, start })} />
          <CalendarField label="结束时间 HH:mm" kind="clock" testID="exam-field-end" disabled={busy} value={draft.end}
            fallback={endAfter(draft.start, 120) ?? draft.start} onChange={end => setDraft({ ...draft, end })} />
          <View style={c.row}>{[60, 90, 120].map(minutes => {
            const end = endAfter(draft.start, minutes);
            return end && <Chip key={minutes} text={minutes + ' 分钟'} selected={draft.end === end}
              onPress={() => { if (!busy) setDraft({ ...draft, end }); }} />;
          })}</View>
          <Field testID="exam-field-room" value={draft.room} placeholder="考试地点（选填）" accessibilityLabel="考试地点"
            maxLength={80} editable={!busy} onChangeText={room => setDraft({ ...draft, room })} />
          <Field testID="exam-field-type" value={draft.type} placeholder="考试类型（选填）" accessibilityLabel="考试类型"
            maxLength={32} editable={!busy} onChangeText={type => setDraft({ ...draft, type })} />
          {!valid && <Text style={styles.subtitle}>填写课程和有效日期，结束时间须晚于开始时间。</Text>}
          <Button title="保存考试" testID="exam-save" disabled={!valid || busy} onPress={submit} />
          <Button title="取消" quiet disabled={busy} onPress={cancelEdit} />
        </Panel>}
        {!draft && selected && <Panel>
          <Text style={styles.sectionTitle}>{selected.name}</Text>
          <InfoRow label="考试类型" value={selected.type || '未填写'} />
          <InfoRow label="考试时间" value={`${selected.day} ${selected.start}–${selected.end}`} />
          <InfoRow label="考试地点" value={selected.room || '未填写'} />
          <Text style={styles.subtitle}>{examStatus(selected, now)}</Text>
          <View style={c.row}>
            <Chip text="返回列表" onPress={() => setSelection(undefined)} />
            <Chip text="编辑" onPress={() => { if (!busy) setDraft(selected); }} />
            <Chip text="删除" onPress={() => { if (!busy) Alert.alert('删除这项考试？', undefined, [
              { text: '取消', style: 'cancel' },
              { text: '删除', style: 'destructive', onPress: () => { void store(exams.rows.filter(row => row.id !== selected.id)); } },
            ]); }} />
          </View>
        </Panel>}
        {!signed && <StatusBox title="登录后查看考试安排" action={{ title: '前往登录', run: authorize }} />}
        {!!exams.failure && signed && <StatusBox title={exams.failure} action={{ title: '重试', run: exams.retry }} />}
        {signed && !exams.ready && !exams.failure && <StatusBox title="正在读取已保存的考试" busy />}
      </View>}
      ListEmptyComponent={signed && exams.ready && !draft && !selected ? <StatusBox title="暂无手动考试提醒" /> : null}
      renderItem={({ item }) => <CompactExam testID="manual-exam" title={item.name} type={item.type}
        when={item.day + '  ' + item.start + '–' + item.end} room={item.room || '未填写地点'}
        status={examStatus(item, now)} onPress={() => { setSelection(item.id); setFeedback(''); }} />} />
  </View>;
}

function shortClock(value: string) {
  return value.endsWith(':00') && value.length === 8 ? value.slice(0, 5) : value;
}

function CompactExam({ title, type, when, room, status, finished, onPress, testID }: {
  title: string; type: string; when: string; room: string; status: string; finished?: boolean;
  onPress?: () => void; testID: string;
}) {
  const body = <>
    <View style={layout.top}>
      <Text style={layout.courseTitle}>{title}</Text>
      {!!type && <Text style={layout.type}>{type}</Text>}
    </View>
    <View style={layout.info}><Icon name="time-outline" size={15} color={colors.muted} />
      <Text style={layout.meta}>{when}</Text></View>
    <View style={layout.info}><Icon name="location-outline" size={15} color={colors.muted} />
      <Text style={layout.meta}>{room}</Text></View>
    <View style={layout.top}>
      <Text style={[layout.countdown, finished && layout.completed]}>{status}</Text>
      {onPress && <Icon name="chevron-forward" size={16} color={colors.muted} />}
    </View>
  </>;
  return onPress
    ? <Pressable testID={testID} accessibilityRole="button" accessibilityHint="查看或编辑考试提醒"
        onPress={onPress} style={({ pressed }) => [layout.card, pressed && layout.pressed]}>{body}</Pressable>
    : <View testID={testID} style={layout.card}>{body}</View>;
}

const layout = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  main: { flex: 1, gap: 2 },
  card: { backgroundColor: colors.surface, borderRadius: radius.control, borderWidth: 1,
    borderColor: colors.stoneDeep, paddingHorizontal: 12, paddingVertical: 9, gap: 4, marginBottom: 4 },
  pressed: { backgroundColor: colors.stone },
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  courseTitle: { flexGrow: 1, flexShrink: 1, color: colors.ink, fontSize: 17, fontWeight: '700' },
  type: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  info: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  meta: { flexShrink: 1, color: colors.muted, fontSize: 13 },
  countdown: { color: colors.forestDeep, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  completed: { color: colors.muted },
});
