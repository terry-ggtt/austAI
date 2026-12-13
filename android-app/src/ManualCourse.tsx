import { CalendarField } from './CalendarField';
import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, campusDay, Chip, Panel, useScreenBack, validDay } from './campusUi';
import type { CourseDraft, CourseInput } from './contracts';
import { COURSE_TIME_PRESETS, isoWeekday, matchTimePreset, termMaxWeeks, WEEKDAY_LABELS, type TimePreset } from './coursePresets';
import { MotionPressable } from './motion';
import { Button, colors, Icon, styles } from './ui';

/** Renders a server-validated draft; only an explicit button may persist it. */
export function DraftCard({ api, draft, saved, edit, cancel, standalone = false, active = false }: {
  standalone?: boolean; active?: boolean;
  api: CampusApi; draft: CourseDraft; saved: () => void; edit: () => void; cancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useScreenBack(standalone && active && !done, () => { if (!busy) edit(); });
  const item = draft.course;
  const preset = matchTimePreset(item.startUnit, item.endUnit, item.startTime, item.endTime);

  /** Submits the immutable draft ID and an explicit acknowledgement when conflicts were displayed. */
  async function confirm() {
    if (busy || done) return;
    setBusy(true); setError('');
    try { await api.confirmCourse(draft.id, draft.conflicts.length > 0); setDone(true); saved(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <>
    {standalone && <View style={s.topBar}>
      <MotionPressable accessibilityRole="button" accessibilityLabel="返回编辑课程" disabled={busy || done} onPress={edit} style={s.closeHit}>
        <Icon name="arrow-back" size={22} color={colors.ink} />
      </MotionPressable>
      <Text accessibilityRole="header" style={s.topTitle}>核对课程与冲突</Text>
      <View style={{ width: 68 }} />
    </View>}
    <Panel>
      <Text style={c.eyebrow}>课程确认 · {item.recurrence ? '周期课程' : '单次课程'}</Text>
      <Text style={styles.sectionTitle}>{item.name}</Text>
      <Text style={styles.subtitle}>
        {item.location}{item.teacher ? ` · ${item.teacher}` : ''} · {preset ? `${preset.label} ` : ''}{item.startTime.slice(0, 5)}–{item.endTime.slice(0, 5)}
      </Text>
      <Text style={styles.subtitle}>{draft.dates.join('、')}</Text>
      {draft.conflicts.map(entry => <Text key={entry.id} style={[styles.subtitle, s.conflictText]}>
        冲突：{entry.title} · {entry.date} {entry.startTime.slice(0, 5)}–{entry.endTime.slice(0, 5)}
      </Text>)}
      {error ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text> : null}
      {done ? <Text style={s.savedText}>课程已保存。</Text> : <>
        <Button title={busy ? '保存中…' : draft.conflicts.length ? '确认保留冲突课程' : '确认添加'} disabled={busy}
          testID="confirm-manual-course" onPress={() => { void confirm(); }} />
        {!busy && <View style={c.row}><Chip text="修改信息" onPress={edit} /><Chip text="取消" onPress={cancel} /></View>}
      </>}
    </Panel>
  </>;
}

type TermBounds = { name?: string; startsOn: string; endsOn: string; currentWeek?: number } | null | undefined;

/** Builds default structured course state modeled after quick campus timetable creation. */
function defaultCourseInput(initial: CourseInput | undefined, term: TermBounds): CourseInput {
  if (initial) return initial;
  const today = campusDay();
  const maxWeek = termMaxWeeks(term);
  const firstPreset = COURSE_TIME_PRESETS[0];
  return {
    name: '',
    location: '',
    teacher: '',
    startTime: firstPreset.startTime,
    endTime: firstPreset.endTime,
    startUnit: firstPreset.startUnit,
    endUnit: firstPreset.endUnit,
    date: today,
    recurrence: {
      dayOfWeek: isoWeekday(today),
      firstWeek: 1,
      lastWeek: Math.min(16, maxWeek),
      parity: 'EVERY',
    },
  };
}

/** Edits single-date or recurring course fields with preset period dropdown and server conflict preview. */
export function ManualCourseEditor({ api, initial, term, standalone = false, active = true, done, cancel }: {
  api: CampusApi; initial?: CourseInput; term?: TermBounds; standalone?: boolean; active?: boolean; done: () => void; cancel: () => void;
}) {
  const maxWeek = termMaxWeeks(term);
  const [input, setInput] = useState<CourseInput>(() => defaultCourseInput(initial, term));
  const [draft, setDraft] = useState<CourseDraft>();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [customClock, setCustomClock] = useState(() =>
    Boolean(initial && !matchTimePreset(initial.startUnit, initial.endUnit, initial.startTime, initial.endTime)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [dirty, setDirty] = useState(false);
  function closeEditor() {
    if (busy) return;
    if (!dirty) return cancel();
    Alert.alert('放弃未添加的课程？', undefined, [
      { text: '继续编辑', style: 'cancel' }, { text: '放弃', style: 'destructive', onPress: cancel },
    ]);
  }
  useScreenBack(active && standalone && !draft, closeEditor);
  const rule = input.recurrence;
  const activePreset = customClock
    ? undefined
    : matchTimePreset(input.startUnit, input.endUnit, input.startTime, input.endTime);

  /** Applies form field values without mutating an existing server draft. */
  function update(fields: Partial<CourseInput>) {
    if (busy) return;
    setError('');
    setDirty(true);
    setInput(value => ({ ...value, ...fields }));
  }

  /** Applies a quick period preset from the dropdown menu. */
  function selectPreset(preset: TimePreset) {
    setCustomClock(false);
    update({
      startUnit: preset.startUnit,
      endUnit: preset.endUnit,
      startTime: preset.startTime,
      endTime: preset.endTime,
    });
    setDropdownOpen(false);
  }

  /** Clamps week bounds safely inside [1, maxWeek]. */
  function setWeekRange(first: number, last: number) {
    if (!rule) return;
    const clampedFirst = Math.max(1, Math.min(maxWeek, first));
    const clampedLast = Math.max(clampedFirst, Math.min(maxWeek, last));
    update({ recurrence: { ...rule, firstWeek: clampedFirst, lastWeek: clampedLast, weeks: null } });
  }

  /** Validates basic fields and displays verified overlap results from Java. */
  async function preview() {
    if (busy) return;
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    const start = input.startTime.slice(0, 5);
    const end = input.endTime.slice(0, 5);
    const issue = !input.name.trim() ? '请填写课程名称。'
      : !input.location.trim() ? '请填写上课地点。'
      : !time.test(start) || !time.test(end) || start >= end ? '请检查起止时间，结束时间须晚于开始时间。'
      : !rule && !validDay(input.date ?? '') ? '请选择有效的上课日期。'
      : rule && (rule.firstWeek < 1 || rule.lastWeek > 33 || rule.lastWeek < rule.firstWeek) ? '请检查教学周范围。'
      : '';
    if (issue) { setError(issue); return; }
    setError(''); setBusy(true);
    try {
      const matched = !customClock && input.startUnit != null && input.endUnit != null
        ? COURSE_TIME_PRESETS.find(item => item.startUnit === input.startUnit && item.endUnit === input.endUnit
          && item.startTime === start && item.endTime === end)
        : undefined;
      const payload: CourseInput = {
        ...input,
        name: input.name.trim(),
        location: input.location.trim(),
        teacher: input.teacher?.trim() || null,
        note: input.note?.trim() || null,
        startTime: start,
        endTime: end,
        startUnit: matched ? matched.startUnit : null,
        endUnit: matched ? matched.endUnit : null,
        date: rule ? null : input.date,
      };
      setDraft(await api.draftCourse(payload));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (draft) {
    return <View style={standalone ? s.standaloneWrap : undefined}>
      <DraftCard standalone={standalone} active={active} api={api} draft={draft} saved={done} cancel={closeEditor} edit={() => setDraft(undefined)} />
    </View>;
  }

  return <View style={standalone ? s.standaloneWrap : s.inlineWrap} pointerEvents={busy ? "none" : "auto"}>
    <View style={s.topBar}>
      <View style={s.topLeft}>
        <MotionPressable accessibilityRole="button" accessibilityLabel="关闭新增课程" testID="close-manual-course"
          disabled={busy} onPress={closeEditor} style={s.closeHit}>
          <Icon name="close" size={23} color={colors.ink} />
        </MotionPressable>
        <View>
          <Text accessibilityRole="header" style={s.topTitle}>新增课程</Text>
          {term?.name ? <Text style={s.topSub} numberOfLines={1}>{term.name}</Text> : null}
        </View>
      </View>
      <MotionPressable accessibilityRole="button" accessibilityLabel="预览课程与冲突" testID="save-manual-course"
        disabled={busy} onPress={() => { void preview(); }} style={[s.savePill, busy && styles.dim]} scaleTo={0.96}>
        <Icon name="checkmark" size={16} color={colors.white} />
        <Text style={s.savePillText}>{busy ? '检查中' : '预览'}</Text>
      </MotionPressable>
    </View>

    {!!error && <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text>}
    {/* Section 1: 基本信息 */}
    <View style={s.sectionBlock}>
      <View style={s.sectionHead}>
        <Icon name="book-outline" size={15} color={s.accent.color} />
        <Text style={s.sectionLabel}>基本信息</Text>
      </View>

      <View style={s.fieldBox}>
        <Icon name="book-outline" size={18} color={colors.inkSoft} />
        <TextInput
          testID="manual-name"
          placeholder="课程名称（必填）"
          placeholderTextColor={colors.muted}
          value={input.name}
          onChangeText={name => update({ name })}
          maxLength={200}
          autoCapitalize="none"
          autoCorrect={false}
          style={s.fieldInput}
        />
      </View>

      <View style={s.twoCol}>
        <View style={[s.fieldBox, s.colLocation]}>
          <Icon name="location-outline" size={18} color={colors.inkSoft} />
          <TextInput
            testID="manual-location"
            placeholder="上课地点 *"
            placeholderTextColor={colors.muted}
            value={input.location}
            onChangeText={location => update({ location })}
            maxLength={255}
            autoCapitalize="none"
            autoCorrect={false}
            style={s.fieldInput}
          />
        </View>
        <View style={[s.fieldBox, s.colTeacher]}>
          <Icon name="person-outline" size={18} color={colors.inkSoft} />
          <TextInput
            testID="manual-teacher"
            placeholder="教师"
            placeholderTextColor={colors.muted}
            value={input.teacher ?? ''}
            onChangeText={teacher => update({ teacher })}
            maxLength={200}
            autoCapitalize="none"
            autoCorrect={false}
            style={s.fieldInput}
          />
        </View>
      </View>
    </View>

    {/* Section 2: 时间设置 */}
    <View style={s.sectionBlock}>
      <View style={s.sectionHeadBetween}>
        <View style={s.sectionHead}>
          <Icon name="time-outline" size={15} color={s.accent.color} />
          <Text style={s.sectionLabel}>时间设置</Text>
        </View>
        <View style={s.modeToggle}>
          <MotionPressable accessibilityRole="tab" accessibilityState={{ selected: !!rule }}
            onPress={() => update({
              recurrence: rule ?? {
                dayOfWeek: isoWeekday(input.date || campusDay()),
                firstWeek: 1,
                lastWeek: Math.min(16, maxWeek),
                parity: 'EVERY',
              },
            })}
            style={[s.modePill, !!rule && s.modePillActive]} scaleTo={0.96}>
            <Text style={[s.modePillText, !!rule && s.modePillTextActive]}>周期课程</Text>
          </MotionPressable>
          <MotionPressable accessibilityRole="tab" accessibilityState={{ selected: !rule }}
            onPress={() => update({ recurrence: null, date: input.date || campusDay() })}
            style={[s.modePill, !rule && s.modePillActive]} scaleTo={0.96}>
            <Text style={[s.modePillText, !rule && s.modePillTextActive]}>单次日期</Text>
          </MotionPressable>
        </View>
      </View>

      {/* Weekday Capsules (for recurring) or Single Date Box */}
      {rule ? (
        <View style={s.weekdayRow}>
          {WEEKDAY_LABELS.map((label, index) => {
            const day = index + 1;
            const selected = rule.dayOfWeek === day;
            return (
              <MotionPressable key={label} accessibilityRole="button" accessibilityState={{ selected }}
                testID={`manual-weekday-${day}`}
                onPress={() => update({ recurrence: { ...rule, dayOfWeek: day } })}
                style={[s.weekdayChip, selected && s.weekdayChipActive]} scaleTo={0.96}>
                <Text style={[s.weekdayText, selected && s.weekdayTextActive]}>{label}</Text>
              </MotionPressable>
            );
          })}
        </View>
      ) : (
        <CalendarField disabled={busy} label="上课日期" testID="manual-date" value={input.date ?? ''} onChange={date => update({ date })} />
      )}

      <MotionPressable accessibilityRole="button" accessibilityLabel="选择上课节次预设" testID="manual-section-picker"
        onPress={() => setDropdownOpen(true)} style={s.dropdownTrigger} scaleTo={0.99}>
        <View style={s.dropdownLeft}>
          <Text style={s.dropdownCaption}>上课节次</Text>
          <Text style={s.dropdownValue}>{activePreset ? activePreset.label : '自定义起止时间'}</Text>
        </View>
        <View style={s.dropdownRight}>
          <Text style={s.dropdownClock}>{input.startTime.slice(0, 5)}–{input.endTime.slice(0, 5)}</Text>
          <Icon name="chevron-down" size={17} color={colors.inkSoft} />
        </View>
      </MotionPressable>

      <CalendarField label="开始 HH:mm" kind="clock" testID="manual-start" disabled={busy}
        value={input.startTime.slice(0, 5)} onChange={startTime => {
          setCustomClock(true);
          update({ startTime, startUnit: null, endUnit: null });
        }} />
      <CalendarField label="结束 HH:mm" kind="clock" testID="manual-end" disabled={busy}
        value={input.endTime.slice(0, 5)} onChange={endTime => {
          setCustomClock(true);
          update({ endTime, startUnit: null, endUnit: null });
        }} />

      {/* Week Range & Parity Pills */}
      {rule && (
        <View style={s.weekCard}>
          <View style={s.weekHeaderRow}>
            <Text style={s.weekTitle}>教学周范围</Text>
            <Text style={s.weekSummary}>第 {rule.firstWeek || 1} 周 - 第 {rule.lastWeek || 1} 周</Text>
          </View>

          <View style={s.quickWeekRow}>
            {[
              { label: '1-8周', first: 1, last: 8 },
              { label: '9-16周', first: 9, last: 16 },
              { label: '1-16周', first: 1, last: 16 },
              { label: `全学期(1-${maxWeek}周)`, first: 1, last: maxWeek },
            ].filter((item, idx) => idx === 3 || (item.last <= maxWeek && (item.first !== 1 || item.last !== maxWeek)))
              .map(item => {
                const active = rule.firstWeek === item.first && rule.lastWeek === item.last;
                return (
                  <MotionPressable key={item.label} accessibilityRole="button" accessibilityState={{ selected: active }}
                    onPress={() => setWeekRange(item.first, item.last)}
                    style={[s.quickWeekChip, active && s.quickWeekChipActive]} scaleTo={0.96}>
                    <Text style={[s.quickWeekText, active && s.quickWeekTextActive]}>{item.label}</Text>
                  </MotionPressable>
                );
              })}
          </View>

          <View style={{ gap: 8 }}>
            <View style={s.stepperBox}>
              <Text style={s.stepperLabel}>起始周</Text>
              <MotionPressable accessibilityRole="button" accessibilityLabel="减少起始周"
                onPress={() => setWeekRange((rule.firstWeek || 1) - 1, rule.lastWeek || 1)} style={s.stepBtn}>
                <Icon name="remove" size={16} color={colors.ink} />
              </MotionPressable>
              <TextInput
                keyboardType="number-pad" accessibilityLabel="起始周"
                value={rule.firstWeek ? String(rule.firstWeek) : ''}
                onChangeText={value => update({ recurrence: { ...rule, firstWeek: Number(value) || 0, weeks: null } })}
                maxLength={2}
                style={s.stepInput}
              />
              <MotionPressable accessibilityRole="button" accessibilityLabel="增加起始周"
                onPress={() => setWeekRange((rule.firstWeek || 1) + 1, Math.max((rule.firstWeek || 1) + 1, rule.lastWeek || 1))} style={s.stepBtn}>
                <Icon name="add" size={16} color={colors.ink} />
              </MotionPressable>
            </View>

            <View style={s.stepperBox}>
              <Text style={s.stepperLabel}>结束周</Text>
              <MotionPressable accessibilityRole="button" accessibilityLabel="减少结束周"
                onPress={() => setWeekRange(Math.min(rule.firstWeek || 1, (rule.lastWeek || 1) - 1), (rule.lastWeek || 1) - 1)} style={s.stepBtn}>
                <Icon name="remove" size={16} color={colors.ink} />
              </MotionPressable>
              <TextInput
                keyboardType="number-pad" accessibilityLabel="结束周"
                value={rule.lastWeek ? String(rule.lastWeek) : ''}
                onChangeText={value => update({ recurrence: { ...rule, lastWeek: Number(value) || 0, weeks: null } })}
                maxLength={2}
                style={s.stepInput}
              />
              <MotionPressable accessibilityRole="button" accessibilityLabel="增加结束周"
                onPress={() => setWeekRange(rule.firstWeek || 1, (rule.lastWeek || 1) + 1)} style={s.stepBtn}>
                <Icon name="add" size={16} color={colors.ink} />
              </MotionPressable>
            </View>
          </View>

          <View style={s.parityRow}>
            {(['EVERY', 'ODD', 'EVEN'] as const).map((parity, index) => {
              const selected = rule.parity === parity;
              const label = ['每周', '单周', '双周'][index];
              return (
                <MotionPressable key={parity} accessibilityRole="button" accessibilityState={{ selected }}
                  onPress={() => update({ recurrence: { ...rule, parity, weeks: null } })}
                  style={[s.parityChip, selected && s.parityChipActive]} scaleTo={0.96}>
                  {selected && <Icon name="checkmark" size={14} color={colors.white} />}
                  <Text style={[s.parityText, selected && s.parityTextActive]}>{label}</Text>
                </MotionPressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Optional Note */}
      <View style={s.fieldBox}>
        <Icon name="create-outline" size={18} color={colors.muted} />
        <TextInput
          placeholder="备注（选填，如实验分组）"
          placeholderTextColor={colors.muted}
          value={input.note ?? ''}
          onChangeText={note => update({ note })}
          maxLength={1000}
          autoCapitalize="none"
          autoCorrect={false}
          style={s.fieldInput}
        />
      </View>
    </View>

    {error ? <Text accessibilityLiveRegion="polite" style={s.errorText}>{error}</Text> : null}

    <Button title={busy ? '检查中…' : '预览课程与冲突'} disabled={busy} onPress={() => { void preview(); }} />
    {!standalone && <Button title="取消" onPress={cancel} quiet />}

    {/* Floating Section Preset Dropdown Modal (modeled on Screenshot 1) */}
    <Modal visible={dropdownOpen} transparent animationType="fade" onRequestClose={() => setDropdownOpen(false)}>
      <Pressable style={s.modalBackdrop} onPress={() => setDropdownOpen(false)}>
        <Pressable style={s.dropdownSheet} onPress={() => {}}>
          <View style={s.dropdownSheetHeader}>
            <Text style={s.dropdownSheetTitle}>选择上课节次</Text>
            <MotionPressable accessibilityRole="button" accessibilityLabel="关闭节次菜单"
              onPress={() => setDropdownOpen(false)} style={s.closeHit}>
              <Icon name="close" size={20} color={colors.muted} />
            </MotionPressable>
          </View>
          <ScrollView style={s.dropdownScroll} showsVerticalScrollIndicator={false}>
            {COURSE_TIME_PRESETS.map(preset => {
              const selected = activePreset?.id === preset.id;
              return (
                <Pressable key={preset.id} accessibilityRole="menuitem" accessibilityState={{ selected }}
                  testID={`preset-option-${preset.id}`}
                  onPress={() => selectPreset(preset)}
                  style={({ pressed }) => [s.dropdownItem, selected && s.dropdownItemSelected, pressed && styles.dim]}>
                  <Text style={[s.dropdownItemText, selected && s.dropdownItemTextSelected]}>{preset.label}</Text>
                  <View style={s.dropdownItemRight}>
                    <Text style={[s.dropdownItemSub, selected && s.dropdownItemTextSelected]}>{preset.sublabel}</Text>
                    {selected && <Icon name="checkmark" size={17} color={colors.forest} />}
                  </View>
                </Pressable>
              );
            })}
            <Pressable accessibilityRole="menuitem" accessibilityState={{ selected: customClock }}
              testID="preset-option-custom"
              onPress={() => {
                setCustomClock(true);
                update({ startUnit: null, endUnit: null });
                setDropdownOpen(false);
              }}
              style={({ pressed }) => [s.dropdownItem, customClock && s.dropdownItemSelected, pressed && styles.dim]}>
              <Text style={[s.dropdownItemText, customClock && s.dropdownItemTextSelected]}>自定义起止时间</Text>
              <Text style={s.dropdownItemSub}>手动填写 HH:MM</Text>
            </Pressable>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  </View>;
}

const s = StyleSheet.create({
  standaloneWrap: { gap: 16 },
  inlineWrap: {
    backgroundColor: colors.white, borderRadius: 22, borderWidth: 1, borderColor: colors.line,
    padding: 16, gap: 16,
  },
  accent: { color: colors.forest },
  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 10, paddingBottom: 4,
  },
  topLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  closeHit: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  topTitle: { fontSize: 20, lineHeight: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  topSub: { fontSize: 11.5, lineHeight: 15, color: colors.muted },
  savePill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: colors.forest, paddingHorizontal: 18, minHeight: 40, borderRadius: 20,
    boxShadow: '0 2px 8px rgba(40,103,190,0.18)',
  },
  savePillText: { color: colors.white, fontSize: 14, fontWeight: '700' },
  sectionBlock: { gap: 11 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionHeadBetween: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionLabel: { fontSize: 13.5, fontWeight: '700', color: colors.forest, letterSpacing: 0.2 },
  fieldBox: {
    minHeight: 54, borderRadius: 14, borderWidth: 1.1, borderColor: colors.lineStrong,
    backgroundColor: colors.white, paddingHorizontal: 13,
    flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  fieldInput: { flex: 1, minWidth: 0, fontSize: 15, color: colors.ink, paddingVertical: 11 },
  twoCol: { flexDirection: 'row', gap: 10 },
  colLocation: { flex: 1.12 },
  colTeacher: { flex: 0.88 },
  modeToggle: {
    flexDirection: 'row', backgroundColor: colors.stone, borderRadius: 12, padding: 2.5, gap: 2,
  },
  modePill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9.5 },
  modePillActive: { backgroundColor: colors.white, boxShadow: '0 1px 3px rgba(24,24,27,0.08)' },
  modePillText: { fontSize: 12, fontWeight: '600', color: colors.muted },
  modePillTextActive: { color: colors.ink, fontWeight: '700' },
  weekdayRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 2 },
  weekdayChip: {
    flexGrow: 1, minWidth: 56, minHeight: 44, paddingHorizontal: 8, borderRadius: 11,
    borderWidth: 1.1, borderColor: colors.lineStrong, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center',
  },
  weekdayChipActive: { backgroundColor: colors.forest, borderColor: colors.forest },
  weekdayText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  weekdayTextActive: { color: colors.white, fontWeight: '700' },
  dropdownTrigger: {
    minHeight: 56, borderRadius: 14, borderWidth: 1.1, borderColor: colors.lineStrong,
    backgroundColor: colors.white, paddingHorizontal: 14, paddingVertical: 9,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
  },
  dropdownLeft: { gap: 2, flex: 1 },
  dropdownCaption: { fontSize: 11, fontWeight: '600', color: colors.muted },
  dropdownValue: { fontSize: 15.5, fontWeight: '700', color: colors.ink },
  dropdownRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dropdownClock: {
    fontSize: 12.5, fontWeight: '700', color: colors.forest, backgroundColor: colors.soft,
    paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, fontVariant: ['tabular-nums'],
  },
  weekCard: {
    backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line,
    padding: 13, gap: 11,
  },
  weekHeaderRow: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekTitle: { fontSize: 13.5, fontWeight: '600', color: colors.inkSoft },
  weekSummary: { fontSize: 14, fontWeight: '800', color: colors.forest },
  quickWeekRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  quickWeekChip: {
    paddingHorizontal: 10, minHeight: 40, justifyContent: 'center', borderRadius: 9,
    backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line,
  },
  quickWeekChipActive: { backgroundColor: colors.soft, borderColor: colors.forest },
  quickWeekText: { fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  quickWeekTextActive: { color: colors.forest, fontWeight: '700' },
  stepperBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
    paddingHorizontal: 8, minHeight: 52, gap: 4,
  },
  stepperLabel: { flex: 1, fontSize: 14, color: colors.muted, fontWeight: '600' },
  stepBtn: {
    width: 42, height: 42, borderRadius: 12, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  stepInput: {
    width: 52, textAlign: 'center', fontSize: 14.5, fontWeight: '700',
    color: colors.ink, paddingVertical: 4, fontVariant: ['tabular-nums'],
  },
  parityRow: { flexWrap: 'wrap', flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
  parityChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 11, minHeight: 42, borderRadius: 21,
    borderWidth: 1.1, borderColor: colors.lineStrong, backgroundColor: colors.white,
  },
  parityChipActive: { backgroundColor: colors.forest, borderColor: colors.forest },
  parityText: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  parityTextActive: { color: colors.white, fontWeight: '700' },
  conflictText: { color: colors.danger, fontWeight: '600' },
  errorText: { fontSize: 13, lineHeight: 19, color: colors.danger, fontWeight: '600' },
  savedText: { fontSize: 14, fontWeight: '700', color: colors.forest },
  modalBackdrop: {
    flex: 1, backgroundColor: 'rgba(24,24,27,0.32)',
    justifyContent: 'center', paddingHorizontal: 22,
  },
  dropdownSheet: {
    backgroundColor: colors.white, borderRadius: 20, maxHeight: '76%',
    overflow: 'hidden', borderWidth: 1, borderColor: colors.line,
    boxShadow: '0 12px 32px rgba(24,24,27,0.18)',
  },
  dropdownSheetHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  dropdownSheetTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  dropdownScroll: { paddingVertical: 4 },
  dropdownItem: {
    minHeight: 50, paddingHorizontal: 18, paddingVertical: 11,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
  },
  dropdownItemSelected: { backgroundColor: '#ECEFEA' },
  dropdownItemText: { fontSize: 15.5, fontWeight: '500', color: colors.ink },
  dropdownItemTextSelected: { fontWeight: '700', color: colors.forest },
  dropdownItemRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dropdownItemSub: { fontSize: 12.5, color: colors.muted, fontVariant: ['tabular-nums'] },
});
