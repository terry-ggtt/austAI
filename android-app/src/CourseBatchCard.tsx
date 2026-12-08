import { StyleSheet, Text, View } from 'react-native';
import { c, Chip, InfoRow, Panel, StatusBadge } from './campusUi';
import type { CourseTask, DraftAction } from './contracts';
import type { ClarifyTab, ClarifyTarget } from './CourseClarifyModal';
import { Button, colors, styles } from './ui';

const names: Record<string, string> = {
  time: '上课时间（起止钟点或节次）', course_name: '课程名称', course_type: '课程类型', classroom: '地点',
  semester_id: '当前学期', day_of_week: '星期', weeks: '周次', date: '上课日期',
  start_time: '开始时间', end_time: '结束时间', start_section: '起始节次', end_section: '结束节次', teacher: '教师',
};

/**
 * Renders the current task with a labeled row per field.
 * @param props Current task, edit permission, draft actions and timetable navigation.
 * @returns A draft or receipt panel, or null when no course groups are visible.
 */
export function CourseBatchCard({ task, editable, send, openPicker, onDraftAction, viewSchedule }: {
  task: CourseTask; editable: boolean; send: (text: string) => void;
  openPicker: (target: ClarifyTarget) => void;
  onDraftAction: (action: DraftAction) => void; viewSchedule: () => void;
}) {
  const batch = task.batch;
  const saved = task.committed;
  const revision = task.revision;
  const hasConflicts = batch?.groups.some(group => group.conflicts.length > 0) ?? false;
  const previewExpired = Boolean(batch && Date.parse(batch.expiresAt) <= Date.now());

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
        {missing.length > 0 && <StatusBadge warning text={'待补充或核实 · ' + missing.map(key => names[key] ?? key).join('、')} />}
        {verified?.conflicts.map((conflict, i) => <Text key={i} style={[styles.subtitle, { fontWeight: '700' }]}>
          冲突 · {conflict.title}{'\n'}{conflict.date} {conflict.startTime.slice(0, 5)}–{conflict.endTime.slice(0, 5)}
        </Text>)}
        {editable && !saved  && <View style={c.row}>
          <Chip text="编辑课程" onPress={() => {
            const first = missing[0];
            const tab: ClarifyTab = ['date', 'weeks', 'day_of_week'].includes(first) ? 'schedule'
              : ['course_name', 'classroom', 'teacher'].includes(first) ? 'info' : 'time';
            openPicker({ groupIndex: index, tab });
          }} />
          <Chip text="删除" onPress={() => send('删除第' + (index + 1) + '组')} />
        </View>}
      </View>;
    })}
    {editable && !saved && (previewExpired || !revision) && <StatusBadge text="请重新预览并核对草稿" warning />}
    {saved && <Button title="查看课表" onPress={viewSchedule} />}
    {editable && !saved && batch && revision && !previewExpired && <Button
      title={hasConflicts ? '确认保留冲突并添加全部' : '确认添加全部'}
      testID="confirm-course-batch"
      onPress={() => onDraftAction({ action: 'CONFIRM', draft_id: batch.id, revision, allow_conflict: hasConflicts })} />}
    {editable && !saved && <View style={c.row}>
      <Chip text={batch || task.error ? '重新预览' : '检查冲突'} onPress={() => send('重新预览')} />
      {revision && <Chip text="取消草稿" onPress={() => onDraftAction({ action: 'CANCEL', draft_id: batch?.id ?? null, revision })} />}
    </View>}
  </Panel>;
}

const draftStyles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 },
  group: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 5 },
  groupNumber: { fontSize: 12, fontWeight: '700', color: colors.forest },
});
