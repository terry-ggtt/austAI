import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AiCharacter } from './AiCharacter';
import { SegmentedTabs } from './campusUi';
import type { Chat, CourseTask, DraftTimePatch } from './contracts';
import { COURSE_TIME_PRESETS, WEEKDAY_LABELS, type TimePreset } from './coursePresets';
import { MotionPressable } from './motion';
import { usePersona } from './personas';
import { Button, colors, Icon, styles } from './ui';

export type ClarifyTab = 'time' | 'schedule' | 'info';

export type ClarifyTarget = {
  /** Zero-based group index when launched from a specific group card, or null for automatic scope. */
  groupIndex?: number | null;
  tab?: ClarifyTab;
};

const QUICK_CLOCKS = [
  { label: '晚上 18:00–21:00', start: '18:00', end: '21:00' },
  { label: '下午 14:00–17:00', start: '14:00', end: '17:00' },
  { label: '上午 08:00–11:40', start: '08:00', end: '11:40' },
  { label: '晚间 19:20–21:00', start: '19:20', end: '21:00' },
] as const;

/** Formats target indices into the exact group prefix expected by course_workflow.py. */
function formatScopePrefix(mode: 'missing' | 'all' | number, missingIndices: number[], total: number): string {
  if (total <= 1 && mode !== 'all') return '第1组';
  if (mode === 'all') return '全部';
  if (mode === 'missing' && missingIndices.length > 0) {
    if (missingIndices.length === total && total > 1) return '全部';
    return '第' + missingIndices.map(idx => idx + 1).join('、') + '组';
  }
  const index = typeof mode === 'number' ? mode : 0;
  return `第${index + 1}组`;
}

/** Detects which structured tab addresses the first missing field in the selected group(s). */
function inferInitialTab(task: CourseTask | null | undefined, groupIndex?: number | null): ClarifyTab {
  if (!task?.groups.length) return 'time';
  const rows = groupIndex != null && task.groups[groupIndex] ? [task.groups[groupIndex]] : task.groups;
  for (const row of rows) {
    for (const field of row.missing_fields) {
      if (field === 'time' || field.startsWith('start_') || field.startsWith('end_')) return 'time';
      if (field === 'weeks' || field === 'day_of_week' || field === 'date') return 'schedule';
      if (field === 'course_name' || field === 'classroom' || field === 'teacher') return 'info';
    }
  }
  return 'time';
}

/**
 * Pop-up bottom-sheet modal replacing plain-text clarification back-and-forth.
 * Supports both one-tap AI ReplyOptions and Screenshot-1-style structured period/week/info pickers.
 */
export function CourseClarifyModal({
  visible,
  data,
  target,
  onClose,
  onSend,
  onPrefill: _onPrefill,
}: {
  visible: boolean;
  data?: Chat;
  target?: ClarifyTarget | null;
  onClose: () => void;
  onSend: (message: string, patch?: DraftTimePatch) => void;
  onPrefill: (prefix: string) => void;
}) {
  const { persona } = usePersona();
  const task = !data?.course_action && data?.course_task?.active && !data.course_task.committed ? data.course_task : null;
  const options = data?.clarification_options ?? [];
  const replyOptions = options.filter(item => item.kind === 'REPLY');
  const editOption = options.find(item => item.kind === 'EDIT');
  const hasReplyOptions = replyOptions.length > 0;

  const [showPicker, setShowPicker] = useState(false);
  const [tab, setTab] = useState<ClarifyTab>('time');
  const [scope, setScope] = useState<'missing' | 'all' | number>('missing');
  const [inlineInput, setInlineInput] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);

  // Time tab state
  const [customStart, setCustomStart] = useState('18:00');
  const [customEnd, setCustomEnd] = useState('21:00');
  const [standardOpen, setStandardOpen] = useState(false);
  const [clockError, setClockError] = useState('');

  // Schedule tab state
  const [dayOfWeek, setDayOfWeek] = useState<number | null>(null);
  const [firstWeek, setFirstWeek] = useState(1);
  const [lastWeek, setLastWeek] = useState(16);
  const [parity, setParity] = useState<'EVERY' | 'ODD' | 'EVEN'>('EVERY');

  // Info tab state
  const [courseName, setCourseName] = useState('');
  const [classroom, setClassroom] = useState('');
  const [teacher, setTeacher] = useState('');
  const [infoError, setInfoError] = useState('');

  const groups = task?.groups ?? [];

  useEffect(() => {
    if (!visible) return;
    const explicitGroup = target?.groupIndex ?? null;
    const nextTab = target?.tab ?? inferInitialTab(task, explicitGroup);
    setShowPicker(explicitGroup != null || !hasReplyOptions);
    setTab(nextTab);
    setStandardOpen(false);
    setClockError('');
    setInfoError('');
    setInlineInput(editOption?.message ?? '');
    setSelectedPresetId(null);

    if (explicitGroup != null && groups[explicitGroup]) {
      setScope(explicitGroup);
      hydrateFromGroup(groups[explicitGroup]);
    } else if (groups.length > 0) {
      const missingForTab = groups
        .map((row, idx) => ({ row, idx }))
        .filter(({ row }) =>
          nextTab === 'time' ? row.missing_fields.includes('time')
          : nextTab === 'schedule' ? row.missing_fields.some(f => f === 'weeks' || f === 'day_of_week')
          : row.missing_fields.some(f => f === 'course_name' || f === 'classroom'));
      if (missingForTab.length > 1) {
        setScope(missingForTab[0].idx);
        hydrateFromGroup(missingForTab[0].row);
      } else if (missingForTab.length === 1) {
        setScope(missingForTab[0].idx);
        hydrateFromGroup(missingForTab[0].row);
      } else {
        setScope(0);
        hydrateFromGroup(groups[0]);
      }
    }
  }, [visible, data?.request_id, target?.groupIndex, target?.tab]);

  function hydrateFromGroup(group: CourseTask['groups'][number]) {
    setCustomStart(group.start_time ?? (group.period === '晚上' ? '18:00' : group.period === '下午' ? '14:00' : '08:00'));
    setCustomEnd(group.end_time ?? (group.period === '晚上' ? '21:00' : group.period === '下午' ? '17:00' : '09:40'));
    setDayOfWeek(group.day_of_week ?? null);
    if (group.weeks.length > 0) {
      setFirstWeek(group.weeks[0]);
      setLastWeek(group.weeks[group.weeks.length - 1]);
    } else {
      setFirstWeek(1);
      setLastWeek(16);
    }
    setParity('EVERY');
    setCourseName(group.course_name ?? '');
    setClassroom(group.classroom ?? '');
    setTeacher(group.teacher ?? '');
  }

  if (!visible || (!options.length && !task)) return null;

  const missingIndicesForTab = groups
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) =>
      tab === 'time' ? row.missing_fields.includes('time')
      : tab === 'schedule' ? row.missing_fields.some(f => f === 'weeks' || f === 'day_of_week')
      : row.missing_fields.some(f => f === 'course_name' || f === 'classroom'))
    .map(({ idx }) => idx);

  const prefix = formatScopePrefix(scope, missingIndicesForTab, groups.length);
  const referenceGroup = typeof scope === 'number' && groups[scope]
    ? groups[scope]
    : missingIndicesForTab.length > 0 ? groups[missingIndicesForTab[0]] : groups[0];

  const periodHint = referenceGroup?.period;
  const orderedPresets: readonly TimePreset[] = periodHint === '晚上'
    ? [...COURSE_TIME_PRESETS.filter(p => p.period === 'evening'), ...COURSE_TIME_PRESETS.filter(p => p.period !== 'evening')]
    : periodHint === '下午'
    ? [...COURSE_TIME_PRESETS.filter(p => p.period === 'afternoon'), ...COURSE_TIME_PRESETS.filter(p => p.period !== 'afternoon')]
    : COURSE_TIME_PRESETS;

  const selectedPreset = orderedPresets.find(p => p.id === selectedPresetId) ?? null;
  const inlineTrimmed = inlineInput.trim();
  const baseEditPrefix = (editOption?.message ?? '').trim();
  const canSubmitInline = inlineTrimmed.length > 0 && inlineTrimmed !== baseEditPrefix;

  function submitInlineInput() {
    if (!canSubmitInline) return;
    onClose();
    onSend(inlineTrimmed);
  }

  /** Send a version-bound edit for the explicitly selected draft groups. */
  function submitTime(message: string, fields: Omit<DraftTimePatch, 'ids'|'revision'>) {
    const indices = typeof scope === 'number' ? [scope] : scope === 'all' ? groups.map((_, i) => i) : missingIndicesForTab;
    const ids = indices.map(i => groups[i]?.draft_item_id).filter((id): id is string => !!id);
    if (!task?.revision || !ids.length || ids.length !== indices.length) {
      setClockError('请重新打开最新草稿后修改时间。');
      return;
    }
    onClose();
    onSend(message, { ...fields, revision: task.revision, ids });
  }

  function applyPreset(preset: TimePreset) {
    const unitRange = preset.startUnit === preset.endUnit
      ? `第${preset.startUnit}节`
      : `第${preset.startUnit}-${preset.endUnit}节`;
    submitTime(`${prefix}节次是${unitRange}`, { start_section: preset.startUnit, end_section: preset.endUnit });
  }

  function applyCustomClock(start = customStart, end = customEnd) {
    const valid = /^([01]\d|2[0-3]):[0-5]\d$/;
    const sTime = start.trim();
    const eTime = end.trim();
    if (!valid.test(sTime) || !valid.test(eTime) || sTime >= eTime) {
      setClockError('请输入有效的 24 小时起止时间（如 18:00 与 21:00），且结束晚于开始。');
      return;
    }
    setClockError('');
    submitTime(`${prefix}时间改成${sTime}–${eTime}`, { start_time: sTime, end_time: eTime });
  }

  function applySchedule() {
    const first = Math.max(1, Math.min(33, firstWeek || 1));
    const last = Math.max(first, Math.min(33, lastWeek || first));
    const paritySuffix = parity === 'ODD' ? '的单周' : parity === 'EVEN' ? '的双周' : '';
    const clauses: string[] = [];
    if (dayOfWeek != null) {
      clauses.push(`星期改成${WEEKDAY_LABELS[dayOfWeek - 1]}`);
    }
    clauses.push(`周次从第${first}周到第${last}周${paritySuffix}`);
    onClose();
    onSend(`${prefix}${clauses.join('，')}`);
  }

  function applyInfo() {
    const clauses: string[] = [];
    if (courseName.trim()) clauses.push(`课程名叫 ${courseName.trim()}`);
    if (classroom.trim()) clauses.push(`地点是 ${classroom.trim()}`);
    if (teacher.trim()) clauses.push(`教师是 ${teacher.trim()}`);
    if (clauses.length === 0) {
      setInfoError('请至少填写一项需要补充或修改的信息。');
      return;
    }
    setInfoError('');
    onClose();
    onSend(`${prefix}${clauses.join('，')}`);
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="关闭选项弹窗" />
        <View style={s.sheet} testID="clarification-sheet">
          <View style={s.grabber} />

          {/* Sheet Header */}
          <View style={s.header}>
            <AiCharacter size={38} mood="speaking" halo={false} />
            <View style={s.headerCopy}>
              <Text style={s.headerTitle}>{persona.name} · 快捷选项</Text>
              {data?.answer ? <Text style={s.headerSub} numberOfLines={2}>{data.answer}</Text> : null}
            </View>
            <MotionPressable accessibilityRole="button" accessibilityLabel={task ? '先看草稿' : '收起选项'} testID="close-clarification-sheet"
              onPress={onClose} style={s.closePill} scaleTo={0.95}>
              <Text style={s.closePillText}>{task ? '先看草稿' : '收起'}</Text>
              <Icon name="close" size={15} color={colors.muted} />
            </MotionPressable>
          </View>

          <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>

            {/* Mode A: Direct AI Multiple-Choice Options + Direct Inline Input */}
            {!showPicker && options.length > 0 && (
              <View testID="clarification-options" style={s.choiceList}>
                {replyOptions.map((choice, index) => (
                  <MotionPressable
                    key={index}
                    accessibilityRole="button"
                    accessibilityLabel={choice.label}
                    testID={`clarification-choice-${index}`}
                    scaleTo={0.985}
                    style={s.choiceCard}
                    onPress={() => {
                      onClose();
                      onSend(choice.message);
                    }}>
                    <View style={s.choiceCopy}>
                      <Text style={s.choiceTitle}>{choice.label}</Text>
                      <Text style={s.choiceHint}>点此选择该项</Text>
                    </View>
                    <View style={s.choiceActionPill}>
                      <Text style={s.choiceActionText}>选择</Text>
                      <Icon name="chevron-forward" size={14} color={PINE} />
                    </View>
                  </MotionPressable>
                ))}

                {/* Direct inline input right inside the sheet — never sends until user taps 发送 */}
                <View style={s.inlineComposerCard}>
                  <Text style={s.inlineComposerLabel}>或者直接输入你的想法 / 补充条件</Text>
                  <View style={s.inlineComposerRow}>
                    <TextInput
                      testID="clarify-inline-input"
                      value={inlineInput}
                      onChangeText={setInlineInput}
                      placeholder={`直接输入补充内容发给${persona.name}…`}
                      placeholderTextColor={colors.muted}
                      maxLength={500}
                      returnKeyType="send"
                      onSubmitEditing={submitInlineInput}
                      style={s.inlineComposerInput}
                    />
                    <MotionPressable
                      accessibilityRole="button"
                      accessibilityLabel="发送补充内容"
                      testID="clarify-inline-send"
                      disabled={!canSubmitInline}
                      onPress={submitInlineInput}
                      style={[s.inlineSendBtn, !canSubmitInline && s.inlineSendBtnDisabled]}
                      scaleTo={0.95}>
                      <Text style={[s.inlineSendText, !canSubmitInline && s.inlineSendTextDisabled]}>发送</Text>
                    </MotionPressable>
                  </View>
                </View>

                {task && groups.length > 0 && (
                  <MotionPressable accessibilityRole="button" testID="switch-to-course-picker"
                    onPress={() => setShowPicker(true)} style={s.switchBanner} scaleTo={0.985}>
                    <Icon name="calendar-outline" size={17} color={PINE} />
                    <Text style={s.switchBannerText}>打开节次下拉列表与周次选择器</Text>
                    <Icon name="chevron-forward" size={15} color={PINE} />
                  </MotionPressable>
                )}
              </View>
            )}

            {/* Mode B: Structured Course Picker (Screenshot 1 presets + Week/Day + Info) */}
            {(showPicker || !options.length) && task && groups.length > 0 && (
              <View style={s.pickerWrap}>
                {hasReplyOptions && (
                  <MotionPressable accessibilityRole="button" onPress={() => setShowPicker(false)} style={s.backToChoices}>
                    <Icon name="arrow-back" size={15} color={colors.forest} />
                    <Text style={s.backToChoicesText}>返回快捷猜测选项</Text>
                  </MotionPressable>
                )}

                {/* Target Group Selector */}
                {groups.length > 1 && (
                  <View style={s.scopeBlock}>
                    <Text style={s.subHeading}>应用范围</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pillRow}>
                      {missingIndicesForTab.length > 1 && (
                        <MotionPressable accessibilityRole="button" accessibilityState={{ selected: scope === 'missing' }}
                          onPress={() => setScope('missing')}
                          style={[s.scopePill, scope === 'missing' && s.scopePillActive]} scaleTo={0.96}>
                          <Text style={[s.scopePillText, scope === 'missing' && s.scopePillTextActive]}>
                            待补组 (第{missingIndicesForTab.map(i => i + 1).join('、')}组)
                          </Text>
                        </MotionPressable>
                      )}
                      {groups.map((row, idx) => {
                        const active = scope === idx;
                        return (
                          <MotionPressable key={idx} accessibilityRole="button" accessibilityState={{ selected: active }}
                            testID={`clarify-group-${idx + 1}`}
                            onPress={() => { setScope(idx); hydrateFromGroup(row); }}
                            style={[s.scopePill, active && s.scopePillActive]} scaleTo={0.96}>
                            <Text style={[s.scopePillText, active && s.scopePillTextActive]}>
                              第{idx + 1}组{row.course_name ? ` · ${row.course_name.slice(0, 6)}` : ''}
                            </Text>
                          </MotionPressable>
                        );
                      })}
                      <MotionPressable accessibilityRole="button" accessibilityState={{ selected: scope === 'all' }}
                        testID="clarify-group-all"
                        onPress={() => setScope('all')}
                        style={[s.scopePill, scope === 'all' && s.scopePillActive]} scaleTo={0.96}>
                        <Text style={[s.scopePillText, scope === 'all' && s.scopePillTextActive]}>全部组</Text>
                      </MotionPressable>
                    </ScrollView>
                  </View>
                )}

                <SegmentedTabs
                  value={tab}
                  onChange={setTab}
                  items={[
                    { id: 'time', label: '节次 / 时间', testID: 'clarify-tab-time' },
                    { id: 'schedule', label: '星期 / 周次', testID: 'clarify-tab-schedule' },
                    { id: 'info', label: '名称 / 地点', testID: 'clarify-tab-info' },
                  ]}
                />

                {tab === 'time' && (
                  <View style={s.tabPane}>
                    <View style={s.customClockCard}>
                      <Text style={s.subHeading}>{prefix} · {referenceGroup?.course_name} {referenceGroup?.classroom}</Text>
                      <View style={s.quickClockWrap}>
                        {QUICK_CLOCKS.map(item => {
                          const activeClock = customStart === item.start && customEnd === item.end;
                          return (
                            <MotionPressable key={item.label} accessibilityRole="button"
                              onPress={() => { setCustomStart(item.start); setCustomEnd(item.end); setClockError(''); }}
                              style={[s.quickClockPill, activeClock && s.quickClockPillActive]} scaleTo={0.96}>
                              <Text style={[s.quickClockText, activeClock && s.quickClockTextActive]}>{item.label}</Text>
                            </MotionPressable>
                          );
                        })}
                      </View>
                      <View style={s.twoCol}>
                        <View style={s.inputBox}>
                          <Text style={s.inputPrefix}>开始</Text>
                          <TextInput
                            testID="clarify-custom-start"
                            value={customStart}
                            onChangeText={setCustomStart}
                            placeholder="18:00"
                            placeholderTextColor={colors.muted}
                            maxLength={5}
                            style={s.inputControl}
                          />
                        </View>
                        <View style={s.inputBox}>
                          <Text style={s.inputPrefix}>结束</Text>
                          <TextInput
                            testID="clarify-custom-end"
                            value={customEnd}
                            onChangeText={setCustomEnd}
                            placeholder="21:00"
                            placeholderTextColor={colors.muted}
                            maxLength={5}
                            style={s.inputControl}
                          />
                        </View>
                      </View>
                      {!!clockError && <Text style={s.errorText}>{clockError}</Text>}
                      <Button title={`填入${prefix}（${customStart}–${customEnd}）`} testID="clarify-apply-clock"
                        onPress={() => applyCustomClock()} />
                    </View>
                    <Button title={standardOpen ? '收起标准节次' : '按学校标准节次选择'} onPress={() => setStandardOpen(!standardOpen)} />
                    {standardOpen && <>
                    <Text style={s.subHeading}>
                      选择节次（{prefix}）{periodHint ? ` · 已按「${periodHint}」优先排序` : ''}
                    </Text>
                    <View style={s.presetList}>
                      {orderedPresets.map(preset => {
                        const recommended = (periodHint === '晚上' && preset.period === 'evening')
                          || (periodHint === '下午' && preset.period === 'afternoon');
                        const chosen = selectedPresetId === preset.id;
                        return (
                          <MotionPressable key={preset.id} accessibilityRole="button"
                            accessibilityState={{ selected: chosen }}
                            testID={`clarify-preset-${preset.id}`}
                            onPress={() => setSelectedPresetId(preset.id)}
                            style={[s.presetRow, recommended && s.presetRowRecommended, chosen && s.presetRowSelected]} scaleTo={0.985}>
                            <View style={s.presetLeft}>
                              <View style={[s.radioOuter, chosen && s.radioOuterActive]}>
                                {chosen && <View style={s.radioInner} />}
                              </View>
                              <Text style={[s.presetLabel, (recommended || chosen) && s.presetLabelRecommended]}>{preset.label}</Text>
                              {recommended && <Text style={s.recommendTag}>推荐</Text>}
                            </View>
                            <View style={s.presetRight}>
                              <Text style={s.presetClock}>{preset.sublabel}</Text>
                            </View>
                          </MotionPressable>
                        );
                      })}
                    </View>
                    {selectedPreset && (
                      <Button
                        title={`确认填入：${selectedPreset.label}`}
                        testID="clarify-apply-preset"
                        onPress={() => applyPreset(selectedPreset)}
                      />
                    )}

                    </>}

                  </View>
                )}

                {tab === 'schedule' && (
                  <View style={s.tabPane}>
                    <Text style={s.subHeading}>选择上课星期（可选）</Text>
                    <View style={s.quickClockWrap}>
                      {WEEKDAY_LABELS.map((label, idx) => {
                        const val = idx + 1;
                        const active = dayOfWeek === val;
                        return (
                          <MotionPressable key={label} accessibilityRole="button" accessibilityState={{ selected: active }}
                            onPress={() => setDayOfWeek(active ? null : val)}
                            style={[s.dayChip, active && s.dayChipActive]} scaleTo={0.96}>
                            <Text style={[s.dayChipText, active && s.dayChipTextActive]}>{label}</Text>
                          </MotionPressable>
                        );
                      })}
                    </View>

                    <View style={s.weekRangeRow}>
                      <Text style={s.subHeading}>教学周范围</Text>
                      <Text style={s.weekHighlight}>第 {firstWeek} 周 - 第 {lastWeek} 周</Text>
                    </View>

                    <View style={s.quickClockWrap}>
                      {[
                        { label: '1-8周', f: 1, l: 8 },
                        { label: '9-16周', f: 9, l: 16 },
                        { label: '1-16周', f: 1, l: 16 },
                        { label: '1-18周', f: 1, l: 18 },
                      ].map(preset => {
                        const active = firstWeek === preset.f && lastWeek === preset.l;
                        return (
                          <MotionPressable key={preset.label} accessibilityRole="button"
                            onPress={() => { setFirstWeek(preset.f); setLastWeek(preset.l); }}
                            style={[s.quickClockPill, active && s.quickClockPillActive]} scaleTo={0.96}>
                            <Text style={[s.quickClockText, active && s.quickClockTextActive]}>{preset.label}</Text>
                          </MotionPressable>
                        );
                      })}
                    </View>

                    <View style={s.twoCol}>
                      <View style={s.stepperBox}>
                        <Text style={s.inputPrefix}>起始周</Text>
                        <MotionPressable accessibilityRole="button" accessibilityLabel="减少起始周"
                          onPress={() => setFirstWeek(w => Math.max(1, w - 1))} style={s.stepBtn}>
                          <Icon name="remove" size={15} color={colors.ink} />
                        </MotionPressable>
                        <Text style={s.stepVal}>{firstWeek}</Text>
                        <MotionPressable accessibilityRole="button" accessibilityLabel="增加起始周"
                          onPress={() => setFirstWeek(w => { const next = Math.min(33, w + 1); if (next > lastWeek) setLastWeek(next); return next; })} style={s.stepBtn}>
                          <Icon name="add" size={15} color={colors.ink} />
                        </MotionPressable>
                      </View>
                      <View style={s.stepperBox}>
                        <Text style={s.inputPrefix}>结束周</Text>
                        <MotionPressable accessibilityRole="button" accessibilityLabel="减少结束周"
                          onPress={() => setLastWeek(w => { const next = Math.max(1, w - 1); if (next < firstWeek) setFirstWeek(next); return next; })} style={s.stepBtn}>
                          <Icon name="remove" size={15} color={colors.ink} />
                        </MotionPressable>
                        <Text style={s.stepVal}>{lastWeek}</Text>
                        <MotionPressable accessibilityRole="button" accessibilityLabel="增加结束周"
                          onPress={() => setLastWeek(w => Math.min(33, w + 1))} style={s.stepBtn}>
                          <Icon name="add" size={15} color={colors.ink} />
                        </MotionPressable>
                      </View>
                    </View>

                    <View style={s.parityRow}>
                      {(['EVERY', 'ODD', 'EVEN'] as const).map((item, idx) => {
                        const active = parity === item;
                        return (
                          <MotionPressable key={item} accessibilityRole="button" accessibilityState={{ selected: active }}
                            onPress={() => setParity(item)}
                            style={[s.dayChip, active && s.dayChipActive]} scaleTo={0.96}>
                            {active && <Icon name="checkmark" size={14} color={colors.white} />}
                            <Text style={[s.dayChipText, active && s.dayChipTextActive]}>{['每周', '单周', '双周'][idx]}</Text>
                          </MotionPressable>
                        );
                      })}
                    </View>

                    <Button title={`应用到${prefix}`} testID="clarify-apply-schedule" onPress={applySchedule} />
                  </View>
                )}

                {tab === 'info' && (
                  <View style={s.tabPane}>
                    <View style={s.inputBox}>
                      <Icon name="book-outline" size={17} color={colors.inkSoft} />
                      <TextInput
                        testID="clarify-course-name"
                        value={courseName}
                        onChangeText={setCourseName}
                        placeholder="课程名称（如：操作系统）"
                        placeholderTextColor={colors.muted}
                        maxLength={200}
                        style={s.inputControl}
                      />
                    </View>
                    <View style={s.twoCol}>
                      <View style={[s.inputBox, { flex: 1.1 }]}>
                        <Icon name="location-outline" size={17} color={colors.inkSoft} />
                        <TextInput
                          testID="clarify-classroom"
                          value={classroom}
                          onChangeText={setClassroom}
                          placeholder="上课地点"
                          placeholderTextColor={colors.muted}
                          maxLength={255}
                          style={s.inputControl}
                        />
                      </View>
                      <View style={[s.inputBox, { flex: 0.9 }]}>
                        <Icon name="person-outline" size={17} color={colors.inkSoft} />
                        <TextInput
                          testID="clarify-teacher"
                          value={teacher}
                          onChangeText={setTeacher}
                          placeholder="教师（选填）"
                          placeholderTextColor={colors.muted}
                          maxLength={200}
                          style={s.inputControl}
                        />
                      </View>
                    </View>
                    {!!infoError && <Text style={s.errorText}>{infoError}</Text>}
                    <Button title={`保存修改 (${prefix})`} testID="clarify-apply-info" onPress={applyInfo} />
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const PINE = '#2E604A';
const PINE_SOFT = '#EAF2EE';

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(24,24,27,0.34)' },
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: colors.paper,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '84%',
    paddingBottom: 18,
    borderTopWidth: 1,
    borderColor: colors.line,
    boxShadow: '0 -8px 28px rgba(24,24,27,0.14)',
  },
  grabber: {
    alignSelf: 'center', width: 38, height: 4, borderRadius: 2,
    backgroundColor: colors.lineStrong, marginTop: 9, marginBottom: 4,
  },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 11,
    paddingHorizontal: 18, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  headerCopy: { flex: 1, gap: 2 },
  headerTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  headerSub: { fontSize: 12.5, lineHeight: 18, color: colors.muted },
  closePill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  closePillText: { fontSize: 12, fontWeight: '600', color: colors.muted },
  body: { flexGrow: 0 },
  bodyContent: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 12, gap: 14 },
  choiceList: { gap: 10 },
  choiceCard: {
    minHeight: 58, borderRadius: 16, borderWidth: 1.2, borderColor: colors.line,
    backgroundColor: colors.white, paddingHorizontal: 15, paddingVertical: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    boxShadow: '0 2px 8px rgba(24,24,27,0.03)',
  },
  choiceCopy: { flex: 1, gap: 3 },
  choiceTitle: { fontSize: 15.5, fontWeight: '700', color: colors.ink },
  choiceHint: { fontSize: 12, color: colors.muted },
  choiceActionPill: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: 14,
    backgroundColor: PINE_SOFT, borderWidth: 1, borderColor: '#CBE0D6',
  },
  choiceActionText: { fontSize: 12.5, fontWeight: '700', color: PINE },
  inlineComposerCard: {
    backgroundColor: colors.white, borderRadius: 16, borderWidth: 1.2, borderColor: colors.lineStrong,
    paddingHorizontal: 13, paddingVertical: 11, gap: 8,
  },
  inlineComposerLabel: { fontSize: 12, fontWeight: '700', color: colors.muted },
  inlineComposerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inlineComposerInput: {
    flex: 1, minHeight: 40, borderRadius: 11, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.paper, paddingHorizontal: 11, paddingVertical: 7,
    fontSize: 14, color: colors.ink,
  },
  inlineSendBtn: {
    paddingHorizontal: 14, minHeight: 40, borderRadius: 11,
    backgroundColor: PINE, alignItems: 'center', justifyContent: 'center',
  },
  inlineSendBtnDisabled: { backgroundColor: colors.stone },
  inlineSendText: { fontSize: 13.5, fontWeight: '700', color: colors.white },
  inlineSendTextDisabled: { color: colors.muted },
  presetRowSelected: { backgroundColor: '#DDECE4' },
  radioOuter: {
    width: 18, height: 18, borderRadius: 9, borderWidth: 1.6, borderColor: colors.lineStrong,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white,
  },
  radioOuterActive: { borderColor: PINE },
  radioInner: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: PINE },
  switchBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14,
    backgroundColor: PINE_SOFT, borderWidth: 1, borderColor: '#CBE0D6',
  },
  switchBannerText: { flex: 1, fontSize: 13.5, fontWeight: '700', color: PINE },
  pickerWrap: { gap: 13 },
  backToChoices: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  backToChoicesText: { fontSize: 13, fontWeight: '700', color: colors.forest },
  scopeBlock: { gap: 6 },
  subHeading: { fontSize: 12.5, fontWeight: '700', color: colors.muted },
  pillRow: { gap: 7, paddingVertical: 2 },
  scopePill: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  scopePillActive: { backgroundColor: PINE, borderColor: PINE },
  scopePillText: { fontSize: 12.5, fontWeight: '600', color: colors.inkSoft },
  scopePillTextActive: { color: colors.white, fontWeight: '700' },
  tabPane: { gap: 11 },
  presetList: {
    backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line,
    overflow: 'hidden',
  },
  presetRow: {
    minHeight: 46, paddingHorizontal: 14, paddingVertical: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  presetRowRecommended: { backgroundColor: PINE_SOFT },
  presetLeft: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  presetLabel: { fontSize: 14.5, fontWeight: '600', color: colors.ink },
  presetLabelRecommended: { fontWeight: '800', color: PINE },
  recommendTag: {
    fontSize: 10.5, fontWeight: '700', color: colors.white, backgroundColor: PINE,
    paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6,
  },
  presetRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  presetClock: { fontSize: 12.5, color: colors.muted, fontVariant: ['tabular-nums'] },
  customClockCard: {
    backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line,
    padding: 13, gap: 10,
  },
  quickClockWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  quickClockPill: {
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: 10,
    backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line,
  },
  quickClockPillActive: { backgroundColor: PINE_SOFT, borderColor: PINE },
  quickClockText: { fontSize: 12.5, fontWeight: '600', color: colors.inkSoft },
  quickClockTextActive: { color: PINE, fontWeight: '700' },
  twoCol: { flexDirection: 'row', gap: 9 },
  inputBox: {
    flex: 1, minHeight: 46, borderRadius: 13, borderWidth: 1, borderColor: colors.lineStrong,
    backgroundColor: colors.white, paddingHorizontal: 11,
    flexDirection: 'row', alignItems: 'center', gap: 7,
  },
  inputPrefix: { fontSize: 12, fontWeight: '600', color: colors.muted },
  inputControl: { flex: 1, minWidth: 0, fontSize: 14.5, color: colors.ink, paddingVertical: 9 },
  dayChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 13, minHeight: 38, borderRadius: 11,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineStrong,
  },
  dayChipActive: { backgroundColor: PINE, borderColor: PINE },
  dayChipText: { fontSize: 13.5, fontWeight: '600', color: colors.ink },
  dayChipTextActive: { color: colors.white, fontWeight: '700' },
  weekRangeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekHighlight: { fontSize: 14, fontWeight: '800', color: PINE },
  stepperBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: 9, minHeight: 42,
  },
  stepBtn: {
    width: 28, height: 28, borderRadius: 8, backgroundColor: colors.paper,
    borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  stepVal: { fontSize: 15, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  parityRow: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
  errorText: { fontSize: 12.5, color: colors.danger, fontWeight: '600' },
});
