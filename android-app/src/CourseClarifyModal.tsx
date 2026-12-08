import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CampusApi } from './api';
import { campusDay, Field, Panel, useCampusRead } from './campusUi';
import type { CourseTask, DraftTimePatch } from './contracts';
import { CpdailyTimePickerModal } from './CpdailyWidgets';
import { changedDraftValues, dateLabel, draftLabels, makeDraftPatch, parityLabels, weekRange, weeksForParity, type DraftField, type DraftGroup, type DraftParity, type DraftValues } from './courseDraftEditor';
import { isoWeekday, termMaxWeeks, UNIT_TIMES, WEEKDAY_LABELS } from './coursePresets';
import { Button, colors, IconButton, StatusBox, styles } from './ui';

export type ClarifyTarget = { groupIndex: number; field?: DraftField } | { batch: true };

export function CourseClarifyModal({ api, task, target, busy, error, onClose, onSave }: {
  api: CampusApi; task: CourseTask; target: ClarifyTarget; busy: boolean; error: string;
  onClose: () => void; onSave: (patch: DraftTimePatch) => void;
}) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  const focus = useRef<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const reveal = () => {
    if (focus.current !== null) scroll.current?.scrollResponderScrollNativeHandleToKeyboard(focus.current, 16, true);
  };
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => { setKeyboard(true); requestAnimationFrame(reveal); });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const batch = 'batch' in target;
  const group = batch ? undefined : task.groups[target.groupIndex];
  const title = batch ? '统一填写课程名称' : target.field ? draftLabels[target.field] : `编辑第${target.groupIndex + 1}组课程`;
  const [patch, setPatch] = useState<DraftTimePatch | null>(null);
  const close = () => { if (!busy) onClose(); };
  function focusInput(id: number) {
    focus.current = id;
    requestAnimationFrame(reveal);
  }

  return <Modal visible presentationStyle="fullScreen" animationType="slide" onRequestClose={close}>
    <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={s.header}>
        <IconButton name="arrow-back" label="返回" onPress={close} />
        <Text accessibilityRole="header" style={[styles.sectionTitle, s.title]}>{title}</Text>
        <Button title="取消" quiet disabled={busy} onPress={close} />
      </View>
      <ScrollView ref={scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={false}>
        <View pointerEvents={busy ? 'none' : 'auto'}>
          {batch ? <BatchFields task={task} setPatch={setPatch} focusInput={focusInput} />
            : group && <GroupFields api={api} task={task} group={group} field={target.field} setPatch={setPatch} focusInput={focusInput} />}
        </View>
        {!!error && <StatusBox title="草稿保存未完成">{error}</StatusBox>}
      </ScrollView>
      <View style={[s.footer, { paddingBottom: keyboard ? 10 : Math.max(insets.bottom, 10) }]}>
        <Button title={error ? '重试保存草稿' : '保存草稿修改'} disabled={busy || !patch} busy={busy}
          testID="save-course-draft" onPress={() => { if (patch) onSave(patch); }} />
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function TextField({ label, value, update, maxLength, focusInput }: {
  label: string; value: string; update: (value: string) => void; maxLength: number; focusInput: (id: number) => void;
}) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <Field accessibilityLabel={label} value={value} onChangeText={update} maxLength={maxLength}
      onFocus={event => focusInput(event.nativeEvent.target)} />
  </View>;
}

function Choice({ label, selected, onPress, grow }: { label: string; selected: boolean; onPress: () => void; grow?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={[s.choice, selected && s.selected, grow && s.cell]}>
    <Text style={[s.choiceText, selected && s.selectedText]}>{label}</Text>
  </Pressable>;
}

type FieldsProps = { task: CourseTask; setPatch: (patch: DraftTimePatch | null) => void; focusInput: (id: number) => void };

function BatchFields({ task, setPatch, focusInput }: FieldsProps) {
  const missing = task.groups.flatMap(group => !group.course_name && group.draft_item_id ? [group.draft_item_id] : []);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'missing' | 'selected'>('missing');
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    const ids = scope === 'missing' ? missing : selected;
    setPatch(name.trim() ? makeDraftPatch(task, ids, { course_name: name.trim() }, scope === 'missing') : null);
  }, [name, scope, selected, task, setPatch]);
  return <Panel>
    <TextField label="课程名称" value={name} update={setName} maxLength={200} focusInput={focusInput} />
    <View style={s.grid}>
      <Choice label={`仅未填写的组（${missing.length}）`} selected={scope === 'missing'} onPress={() => setScope('missing')} />
      <Choice label="指定组" selected={scope === 'selected'} onPress={() => setScope('selected')} />
    </View>
    {scope === 'selected' && task.groups.map((group, index) => {
      const id = group.draft_item_id;
      return id && <Choice key={id} label={`第${index + 1}组 · ${group.course_name || '待填写'}`} selected={selected.includes(id)}
        onPress={() => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])} />;
    })}
  </Panel>;
}

function GroupFields({ api, task, group, field, setPatch, focusInput }: FieldsProps & { api: CampusApi; group: DraftGroup; field?: DraftField }) {
  const { width } = useWindowDimensions();
  const show = (name: DraftField) => !field || field === name;
  const schedule = show('weeks') || show('parity') || show('date');
  const loadTerm = useCallback((signal: AbortSignal) => api.syncState(signal), [api]);
  const termResource = useCampusRead(schedule, loadTerm, false);
  const term = termResource.state.type === 'ready' ? termResource.state.data.term : undefined;
  const max = term && (!group.semester_id || term.id === group.semester_id) ? termMaxWeeks(term) : undefined;
  const [values, setValues] = useState<DraftValues>({});
  const [mode, setMode] = useState<'weeks' | 'date'>(group.date || field === 'date' ? 'date' : 'weeks');
  const [date, setDate] = useState(group.date ?? '');
  const [dateOpen, setDateOpen] = useState(field === 'date');
  const [timeMode, setTimeMode] = useState<'section' | 'clock'>(group.start_time ? 'clock' : 'section');
  const [clock, setClock] = useState<'start_time' | 'end_time' | null>(null);
  const [unit, setUnit] = useState<'start_section' | 'end_section' | null>(field === 'time' && !group.start_time ? 'start_section' : null);
  const [first, setFirst] = useState(group.weeks[0] ?? 1);
  const [last, setLast] = useState(group.weeks.at(-1) ?? 1);
  const [picked, setPicked] = useState(group.weeks);
  const [editedWeekModes, setEditedWeekModes] = useState({ range: false, list: false });
  const [parity, setParity] = useState(group.parity);
  const [weekMode, setWeekMode] = useState<'range' | 'list'>(() => {
    if (group.week_mode) return group.week_mode === 'RANGE' ? 'range' : 'list';
    return weekRange(first, last).join() === group.weeks.join() || !group.weeks.length ? 'range' : 'list';
  });
  const update = (patch: DraftValues) => setValues(current => ({ ...current, ...patch }));
  const startUnit = values.start_section ?? group.start_section;
  const endUnit = values.end_section ?? group.end_section;
  const startTime = values.start_time ?? group.start_time;
  const endTime = values.end_time ?? group.end_time;
  const dateIncomplete = !field && mode === 'date' && !date;
  const timeIncomplete = timeMode === 'clock' && ('start_time' in values || 'end_time' in values) && (!startTime || !endTime || startTime >= endTime);
  const candidateWeeks = values.weeks ?? group.weeks;
  const weekIncomplete = (mode === 'weeks' || !!field) && ('weeks' in values || 'parity' in values || mode === 'weeks' && 'date' in values)
    && (!weeksForParity(candidateWeeks, parity).length || ('weeks' in values && (!max || candidateWeeks.some(week => week > max))));

  useEffect(() => {
    const current = mode === 'date' && !field ? { ...values, date: date || null } : values;
    const changes = changedDraftValues(group, current);
    setPatch(group.draft_item_id && !dateIncomplete && !timeIncomplete && !weekIncomplete
      ? makeDraftPatch(task, [group.draft_item_id], changes) : null);
  }, [group, values, task, setPatch, dateIncomplete, timeIncomplete, weekIncomplete, mode, date, field]);

  function switchTimeMode(next: 'section' | 'clock') {
    if (next === timeMode) return;
    setTimeMode(next);
    setUnit(null);
    setClock(null);
    setValues(current => {
      const { start_section, end_section, start_time, end_time, ...other } = current;
      return other;
    });
  }

  function applyUnit(value: number) {
    if (unit === 'start_section') update({ start_section: value, end_section: Math.max(endUnit ?? value, value) });
    if (unit === 'end_section') update({ start_section: Math.min(startUnit ?? value, value), end_section: value });
    setUnit(null);
  }

  function applyClock(value: string) {
    const start = clock === 'start_time' ? value : startTime;
    const end = clock === 'end_time' ? value : endTime;
    update({ start_time: start ?? '', end_time: end ?? '' });
  }

  function switchWeekMode(next: 'range' | 'list') {
    setWeekMode(next);
    if (editedWeekModes[next]) {
      update(next === 'range' ? { weeks: weekRange(first, last), week_mode: 'RANGE' } : { weeks: picked, week_mode: 'LIST' });
    }
  }

  const textField = (name: 'course_name' | 'teacher' | 'classroom') => <TextField label={draftLabels[name]}
    value={name in values ? values[name] ?? '' : group[name] ?? ''} maxLength={name === 'classroom' ? 255 : 200}
    update={value => update({ [name]: value })} focusInput={focusInput} />;

  return <View style={s.sections}>
    {(show('course_name') || show('classroom') || show('teacher')) && <Panel>
      {!field && <Text style={s.label}>基本信息</Text>}
      {show('course_name') && textField('course_name')}
      <View style={width >= 560 ? s.inlineFields : s.sections}>
        {show('classroom') && textField('classroom')}
        {show('teacher') && textField('teacher')}
      </View>
    </Panel>}
    {(show('day_of_week') || show('time')) && <Panel>
      {!field && <Text style={s.label}>时间设置</Text>}
      {show('day_of_week') && <>
        <Text style={s.label}>星期</Text>
        <View style={s.grid}>{WEEKDAY_LABELS.map((label, index) => <Choice key={label} label={label}
          selected={(values.day_of_week ?? group.day_of_week) === index + 1} onPress={() => update({ day_of_week: index + 1 })} />)}</View>
      </>}
      {show('time') && <>
        <View style={s.grid}>
          <Choice label="按节次" selected={timeMode === 'section'} onPress={() => switchTimeMode('section')} />
          <Choice label="自定义时间" selected={timeMode === 'clock'} onPress={() => switchTimeMode('clock')} />
        </View>
        {timeMode === 'section' ? <>
          <Button title={`开始节次 · ${startUnit ? `第${startUnit}节` : '请选择'}`} quiet onPress={() => setUnit('start_section')} />
          <Button title={`结束节次 · ${endUnit ? `第${endUnit}节` : '请选择'}`} quiet onPress={() => setUnit('end_section')} />
          {unit && <View style={s.grid}>{UNIT_TIMES.map(item => <Choice key={item.unit} label={`第${item.unit}节`}
            selected={item.unit === (unit === 'start_section' ? startUnit : endUnit)} onPress={() => applyUnit(item.unit)} />)}</View>}
        </> : <>
          <Button title={`开始时间 · ${startTime || '请选择'}`} quiet onPress={() => setClock('start_time')} />
          <Button title={`结束时间 · ${endTime || '请选择'}`} quiet onPress={() => setClock('end_time')} />
          {timeIncomplete && <Text style={styles.subtitle}>请选择完整时间，结束时间须晚于开始时间。</Text>}
        </>}
      </>}
    </Panel>}
    {schedule && <Panel>
      {!field && <Text style={s.label}>周次安排</Text>}
      {!field && <View style={s.grid}>
        <Choice label="按周上课" selected={mode === 'weeks'} onPress={() => { setMode('weeks'); update({ date: null }); }} />
        <Choice label="指定日期" selected={mode === 'date'} onPress={() => { setMode('date'); if (date) update({ date }); else setDateOpen(true); }} />
      </View>}
      {show('date') && mode === 'date' && <>
        <Button title={date ? dateLabel(date) : '选择上课日期'} quiet onPress={() => setDateOpen(open => !open)} />
        {dateOpen && <CalendarPicker value={date} onSelect={value => { setDate(value); update({ date: value }); setDateOpen(false); }} />}
      </>}
      {(show('weeks') || show('parity')) && (mode === 'weeks' || field === 'weeks' || field === 'parity') && <>
        {!max ? <StatusBox title={termResource.state.type === 'loading' ? '正在读取学期周次' : '无法读取草稿学期的周次范围'}
          busy={termResource.state.type === 'loading'} action={termResource.state.type === 'loading' ? undefined : { title: '重试', run: termResource.retry }} /> : <>
          {show('weeks') && <>
            <View style={s.grid}>
              <Choice label="连续周次" selected={weekMode === 'range'} onPress={() => switchWeekMode('range')} />
              <Choice label="指定周次" selected={weekMode === 'list'} onPress={() => switchWeekMode('list')} />
            </View>
            {weekMode === 'range' ? <WeekSlider first={Math.min(first, max)} last={Math.min(last, max)} max={max}
              onChange={(from, to) => {
                setFirst(from); setLast(to); setEditedWeekModes(current => current.range ? current : { ...current, range: true });
                update({ weeks: weekRange(from, to), week_mode: 'RANGE' });
              }} />
              : <View style={s.grid}>{weekRange(1, max).map(week => <Choice label={`第${week}周`} key={week}
                selected={picked.includes(week)} onPress={() => {
                  const next = picked.includes(week) ? picked.filter(value => value !== week) : [...picked, week].sort((a, b) => a - b);
                  setPicked(next);
                  setEditedWeekModes(current => current.list ? current : { ...current, list: true });
                  update({ weeks: next, week_mode: 'LIST' });
                }} />)}</View>}
          </>}
          {show('parity') && <View style={s.grid}>{(Object.keys(parityLabels) as DraftParity[]).map(next => <Choice
            key={next} label={parityLabels[next]} selected={parity === next} onPress={() => {
              if (next === parity) return;
              setParity(next);
              update({ parity: next });
            }} />)}</View>}
          {weekIncomplete && <Text style={styles.subtitle}>请选择学期范围内符合重复方式的周次。</Text>}
        </>}
      </>}
    </Panel>}
    {clock && <CpdailyTimePickerModal kind="clock" value={(clock === 'start_time' ? startTime : endTime) || ''}
      fallback={clock === 'start_time' ? '08:00' : '09:40'} onClose={() => setClock(null)} onApply={applyClock} />}
  </View>;
}

function CalendarPicker({ value, onSelect }: { value: string; onSelect: (day: string) => void }) {
  const [month, setMonth] = useState((value || campusDay()).slice(0, 7));
  const [year, number] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const blanks = isoWeekday(`${month}-01`) - 1;
  const move = (delta: number) => setMonth(new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7));
  return <View style={s.sections}>
    <View style={s.header}>
      <IconButton name="chevron-back" label="上个月" onPress={() => move(-1)} />
      <Text style={s.label}>{year}年{number}月</Text>
      <IconButton name="chevron-forward" label="下个月" onPress={() => move(1)} />
    </View>
    <View style={s.calendar}>
      {WEEKDAY_LABELS.map(label => <Text key={label} style={[s.cell, s.calendarHeading]}>{label}</Text>)}
      {Array.from({ length: blanks }, (_, index) => <View key={`blank-${index}`} style={s.cell} />)}
      {Array.from({ length: days }, (_, index) => {
        const day = `${month}-${String(index + 1).padStart(2, '0')}`;
        return <Choice key={day} grow label={String(index + 1)} selected={value === day} onPress={() => onSelect(day)} />;
      })}
    </View>
  </View>;
}

function WeekSlider({ first, last, max, onChange }: { first: number; last: number; max: number; onChange: (first: number, last: number) => void }) {
  const [width, setWidth] = useState(0);
  const drag = useRef<{ handle: 'first' | 'last'; left: number } | null>(null);
  const fraction = (week: number) => (week - 1) / Math.max(1, max - 1);
  const weekAt = (x: number) => Math.max(1, Math.min(max, 1 + Math.round(x / Math.max(1, width) * (max - 1))));
  function move(week: number, handle: 'first' | 'last') {
    if (handle === 'first') onChange(Math.max(1, Math.min(week, last)), last);
    else onChange(first, Math.min(max, Math.max(week, first)));
  }
  function begin(event: GestureResponderEvent) {
    const { locationX, pageX } = event.nativeEvent;
    const week = weekAt(locationX);
    const handle = first === last ? (week < first ? 'first' : 'last') : week - first < last - week ? 'first' : 'last';
    drag.current = { handle, left: pageX - locationX };
    move(week, handle);
  }
  const actions = [{ name: 'increment', label: '加一周' }, { name: 'decrement', label: '减一周' }];
  return <View style={s.sections}>
    <View style={s.header}>{(['first', 'last'] as const).map(handle => {
      const week = handle === 'first' ? first : last;
      return <Text key={handle} accessible accessibilityRole="adjustable" accessibilityLabel={handle === 'first' ? '起始周' : '结束周'}
        accessibilityValue={{ min: 1, max, now: week }} accessibilityActions={actions}
        onAccessibilityAction={event => move(week + (event.nativeEvent.actionName === 'increment' ? 1 : -1), handle)}
        style={s.label}>{handle === 'first' ? '起始周' : '结束周'} · 第{week}周</Text>;
    })}</View>
    <View style={s.slider} onLayout={event => setWidth(event.nativeEvent.layout.width)} onStartShouldSetResponder={() => true}
      onResponderGrant={begin} onResponderTerminationRequest={() => false}
      onResponderMove={event => { if (drag.current) move(weekAt(event.nativeEvent.pageX - drag.current.left), drag.current.handle); }}
      onResponderRelease={() => { drag.current = null; }} onResponderTerminate={() => { drag.current = null; }}>
      <View pointerEvents="none" style={s.track} />
      <View pointerEvents="none" style={[s.track, s.trackSelected, { left: width * fraction(first), right: width * (1 - fraction(last)) }]} />
      {[first, last].map((week, index) => <View key={index} pointerEvents="none" style={[s.thumb, { left: width * fraction(week) }]} />)}
    </View>
  </View>;
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12 },
  title: { flex: 1, textAlign: 'center' },
  content: { padding: 14, gap: 10 },
  footer: { paddingTop: 10, paddingHorizontal: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.white },
  sections: { gap: 10 },
  field: { gap: 6, flexGrow: 1, minWidth: 0, flexBasis: 'auto' },
  inlineFields: { flexDirection: 'row', gap: 12 },
  label: { fontSize: 14, fontWeight: '700', color: colors.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choice: { minHeight: 42, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: colors.soft, paddingHorizontal: 10 },
  selected: { backgroundColor: colors.forest },
  choiceText: { fontWeight: '600', color: colors.ink },
  selectedText: { color: colors.white },
  calendar: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '14.28%', paddingHorizontal: 0 },
  calendarHeading: { textAlign: 'center', color: colors.muted, paddingVertical: 8 },
  slider: { marginHorizontal: 13, height: 42, justifyContent: 'center' },
  track: { position: 'absolute', left: 0, right: 0, height: 5, borderRadius: 3, backgroundColor: colors.line },
  trackSelected: { backgroundColor: colors.forest },
  thumb: { position: 'absolute', width: 22, height: 22, marginLeft: -11, borderRadius: 11, borderWidth: 2, borderColor: colors.forest, backgroundColor: colors.white },
});
