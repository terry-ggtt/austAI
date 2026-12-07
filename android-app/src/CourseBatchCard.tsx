import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, Chip, InfoRow, Panel, StatusBadge } from './campusUi';
import type { CourseTask } from './contracts';
import type { ClarifyTab, ClarifyTarget } from './CourseClarifyModal';
import { MotionPressable } from './motion';
import { Button, colors, Icon, styles } from './ui';

const names: Record<string, string> = {
  time: '上课时间（起止钟点或节次）', course_name: '课程名称', course_type: '课程类型', classroom: '地点',
  semester_id: '当前学期', day_of_week: '星期', weeks: '周次', date: '上课日期',
  start_time: '开始时间', end_time: '结束时间', start_section: '起始节次', end_section: '结束节次', teacher: '教师',
};

/**
 * Renders the current task with a labeled row per field.
 * @param props Current task, Java API, edit permission, chat actions and timetable callbacks.
 * @returns A draft or receipt panel, or null when no course groups are visible.
 */
export function CourseBatchCard({ api, task, editable, send, prepare, openPicker, onSaved, viewSchedule }: {
  api: CampusApi; task: CourseTask; editable: boolean; send: (text: string) => void; prepare: (text: string) => void;
  openPicker?: (target: ClarifyTarget) => void;
  onSaved: (date: string) => void; viewSchedule: () => void;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(task.committed);
  const [attempted, setAttempted] = useState(false);
  const batch = task.batch;
  const hasConflicts = batch?.groups.some(group => group.conflicts.length > 0) ?? false;
  const previewExpired = Boolean(batch && Date.parse(batch.expiresAt) <= Date.now());

  /** Save the current preview by ID and notify the parent after timetable verification. */
  async function confirm() {
    if (!editable || !batch || submitting.current || saved) return;
    submitting.current = true;
    setBusy(true);
    setAttempted(true);
    setError('');
    try {
      const date = await api.confirmBatch(batch, hasConflicts);
      setSaved(true);
      onSaved(date);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!task.active || !task.groups.length) return null;
  const allFromImage = task.groups.every(group => group.source === 'AI_IMAGE');
  return <Panel>
    <View style={draftStyles.header}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{saved ? '已加入我的课表' : '加课草稿'}</Text>
      <Text style={styles.subtitle}>{task.groups.length} 组{allFromImage ? ' · 图片识别' : ''}</Text>
    </View>
    {task.groups.map((group, index) => {
      const verified = batch?.groups[index];
      const clockTime = verified ? verified.course.startTime.slice(0, 5) + '–' + verified.course.endTime.slice(0, 5)
        : group.start_time && group.end_time ? group.start_time + '–' + group.end_time : null;
      const sections = group.start_section && group.end_section
        ? '第 ' + group.start_section + (group.end_section === group.start_section ? '' : '–' + group.end_section) + ' 节' : null;
      const weekday = group.day_of_week ? '周' + ('一二三四五六日'[group.day_of_week - 1]) : null;
      const time = clockTime || group.period;
      const date = verified?.dates.join('、') ?? group.date;
      const missing = group.missing_fields.filter(key => key !== 'semester_id');
      return <View key={index} style={draftStyles.group}>
        <Text style={draftStyles.groupNumber}>第 {index + 1} 组</Text>
        <Text accessibilityRole="header" style={c.label}>{group.course_name || '待填写课程名称'}</Text>
        {weekday && <InfoRow label="星期" value={weekday} />}
        {sections && <InfoRow label="节次" value={sections} />}
        {time && <InfoRow label="时间" value={time} />}
        {group.weeks.length > 0 && <InfoRow label="周次" value={'第 ' + group.weeks.join('、') + ' 周'} />}
        {group.classroom && <InfoRow label="地点" value={group.classroom} />}
        {group.teacher && <InfoRow label="教师" value={group.teacher} />}
        {date && <InfoRow label={verified ? '实际上课日期' : '上课日期'} value={date} />}
        {!allFromImage && group.source === 'AI_IMAGE' && <InfoRow label="来源" value="图片识别" />}
        {missing.length > 0 && (editable && !saved && !busy && openPicker ? (
          <MotionPressable accessibilityRole="button" testID={`group-missing-${index + 1}`}
            onPress={() => {
              const firstMissing = missing[0];
              const tab: ClarifyTab = firstMissing === 'time' ? 'time'
                : (firstMissing === 'weeks' || firstMissing === 'day_of_week') ? 'schedule' : 'info';
              openPicker({ groupIndex: index, tab });
            }}
            style={draftStyles.missingBanner} scaleTo={0.985}>
            <StatusBadge warning text={'待补充或核实 · ' + missing.map(key => names[key] ?? key).join('、')} />
            <View style={draftStyles.missingAction}>
              <Text style={draftStyles.missingActionText}>弹出选择</Text>
              <Icon name="chevron-up" size={14} color={colors.warn} />
            </View>
          </MotionPressable>
        ) : <StatusBadge warning text={'待补充或核实 · ' + missing.map(key => names[key] ?? key).join('、')} />)}
        {verified?.conflicts.map((conflict, i) => <Text key={i} style={[styles.subtitle, { fontWeight: '700' }]}>
          冲突 · {conflict.title}{'\n'}{conflict.date} {conflict.startTime.slice(0, 5)}–{conflict.endTime.slice(0, 5)}
        </Text>)}
        {editable && !saved && !busy && <View style={c.row}>
          {openPicker ? (
            <Chip text={missing.includes('time') ? '选择节次/时间' : missing.includes('course_name') ? '填写课程信息' : '弹出修改'}
              selected={missing.length > 0}
              onPress={() => {
                const firstMissing = missing[0];
                const tab: ClarifyTab = firstMissing === 'time' ? 'time'
                  : (firstMissing === 'weeks' || firstMissing === 'day_of_week') ? 'schedule'
                  : (firstMissing === 'course_name' || firstMissing === 'classroom') ? 'info' : 'time';
                openPicker({ groupIndex: index, tab });
              }} />
          ) : (
            <Chip text={missing.includes('course_name') ? '填写课程名' : '修改'}
              onPress={() => prepare('第' + (index + 1) + (missing.includes('course_name') ? '组课程名叫 ' : '组改成 '))} />
          )}
          <Chip text="删除" onPress={() => send('删除第' + (index + 1) + '组')} />
        </View>}
      </View>;
    })}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{error}</Text> : null}
    {editable && !saved && previewExpired && !attempted && <StatusBadge text="预览已过期，请重新预览" warning />}
    {saved && <Button title="查看课表" onPress={viewSchedule} />}
    {editable && !saved && batch && (!previewExpired || attempted) && <Button
      title={busy ? '正在保存并核对…' : attempted ? '重试确认与核验' : hasConflicts ? '确认保留冲突并添加全部' : '确认添加全部'}
      disabled={busy} testID="confirm-course-batch" onPress={() => { void confirm(); }} />}
    {editable && !saved && !busy && <View style={c.row}>
      <Chip text={batch || task.error ? '重新预览' : '检查冲突'} onPress={() => send('重新预览')} />
      <Chip text="取消草稿" onPress={() => send('取消加课')} />
    </View>}
  </Panel>;
}

const draftStyles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 },
  group: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 5 },
  groupNumber: { fontSize: 12, fontWeight: '700', color: colors.forest },
  missingBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: colors.warm, borderRadius: 12, paddingRight: 10, paddingVertical: 2,
    borderWidth: 1, borderColor: colors.warmLine,
  },
  missingAction: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  missingActionText: { fontSize: 12, fontWeight: '700', color: colors.warn },
});
