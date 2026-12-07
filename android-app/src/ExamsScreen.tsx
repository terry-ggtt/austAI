import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';
import { Chip, Field, InfoRow, Panel, c, validDay } from './campusUi';
import { Button, colors, Heading, Icon, IconButton, radius, StatusBox, styles } from './ui';
import { examStatus, officialExamStatus, type Exam } from './examPresentation';
import type { CampusApi } from './api';
import type { AcademicSemesters } from './contracts';
import { useRemote, type Remote } from './useRemote';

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
  api, catalog, catalogState, retryCatalog, project, pickProject }: {
  api: CampusApi; catalog?: AcademicSemesters; catalogState: Remote<unknown>; retryCatalog: () => void;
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
  const forceRefresh = useRef(false);
  const load = useCallback((signal: AbortSignal) => {
    const refresh = forceRefresh.current;
    forceRefresh.current = false;
    return api.examSchedule(semester!, project, refresh, signal).then(data => ({ project, data }));
  }, [api, semester, project]);
  const official = useRemote(signed && active && !!semester, load);
  const projects = useRemote(signed && active && (!!project || catalogState.type === 'error' && catalogState.kind === 'selection'), api.projects);
  const refreshOfficial = () => {
    forceRefresh.current = true;
    if (!semester || official.state.type === 'error' && official.state.kind === 'selection') {
      retryCatalog();
    } else {
      official.retry();
    }
  };
  const ready = official.state.type === 'ready' && official.state.data.data.semesterId === semester &&
    official.state.data.project === project ? official.state.data.data : undefined;
  const officialError = !catalog && catalogState.type === 'error' ? catalogState :
    semester && official.state.type === 'error' ? official.state : undefined;
  const editing = draft != null;
  useEffect(() => {
    if (!active || !editing) return;
    onEditorVisibility?.(true);
    return () => onEditorVisibility?.(false);
  }, [active, editing, onEditorVisibility]);
  useEffect(() => {
    if (!active || draft) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, draft]);
  const selected = exams.rows.find(row => row.id === selection);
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
    <Heading title="我的考试安排" />
    <FlatList contentContainerStyle={[styles.content, { paddingBottom: 80 }]} onScrollBeginDrag={onScrollActivity} keyboardShouldPersistTaps="handled"
      data={draft || selected || !signed ? [] : [...exams.rows].sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start))}
      keyExtractor={row => row.id} onRefresh={signed && !draft && !selected ? refreshOfficial : undefined}
      refreshing={signed && !draft && !selected && !officialError && !ready}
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
          {exams.ready && <Button title="添加考试" icon="add" onPress={() => { setDraft(blank); setFeedback(''); }} />}
        </>}
        {feedback ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{feedback}</Text> : null}
        {draft && <Panel>
          <Text style={styles.sectionTitle}>{draft.id ? '编辑考试' : '添加考试'}</Text>
          {([
            ['name', '课程名称', 80], ['type', '考试类型', 32], ['day', '考试日期 YYYY-MM-DD', 10],
            ['start', '开始时间 HH:mm', 5], ['end', '结束时间 HH:mm', 5], ['room', '考试地点', 80],
          ] as const).map(([field, label, limit]) => <Field key={field} testID={`exam-field-${field}`} value={draft[field]} placeholder={label}
            accessibilityLabel={label} maxLength={limit} editable={!busy}
            onChangeText={value => setDraft(previous => previous ? { ...previous, [field]: value } : previous)} />)}
          {!valid && <Text style={styles.subtitle}>填写课程和有效日期，结束时间须晚于开始时间。</Text>}
          <Button title="保存考试" testID="exam-save" disabled={!valid || busy} onPress={submit} />
          <Button title="取消" quiet disabled={busy} onPress={() => { setDraft(null); setFeedback(''); }} />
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
