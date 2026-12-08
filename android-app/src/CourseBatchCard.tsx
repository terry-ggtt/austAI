import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { c, Chip, InfoRow, Panel, StatusBadge } from './campusUi';
import type { CourseTask, DraftAction } from './contracts';
import type { ClarifyTarget } from './CourseClarifyModal';
import { draftLabels, draftValue, requiredDraftFields, type DraftField } from './courseDraftEditor';
import { Button, colors, Icon, styles } from './ui';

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
export function CourseBatchCard({ task, editable, send, openPicker, onDraftAction, viewSchedule, changes }: {
  task: CourseTask; editable: boolean; send: (text: string) => void;
  openPicker: (target: ClarifyTarget) => void;
  onDraftAction: (action: DraftAction) => void; viewSchedule: () => void;
  changes?: string[];
}) {
  const batch = task.batch;
  const saved = task.committed;
  const revision = task.revision;
  const hasConflicts = batch?.groups.some(group => group.conflicts.length > 0) ?? false;
  const previewExpired = Boolean(batch && Date.parse(batch.expiresAt) <= Date.now());

  if (!task.active || !task.groups.length) return null;
  const allFromImage = task.groups.every(group => group.source === 'AI_IMAGE');
  const canEdit = editable && !saved && !!revision && !task.confirmation_blocked;
  const missingGroups = task.groups.filter(group => requiredDraftFields(group).length).length;
  const canConfirm = canEdit && !!batch && !previewExpired && missingGroups === 0 && !task.error;
  const cancel = () => {
    if (!revision) return;
    Alert.alert('取消加课草稿？', '草稿中的课程安排将被丢弃。', [
      { text: '继续编辑', style: 'cancel' },
      { text: '取消草稿', style: 'destructive',
        onPress: () => onDraftAction({ action: 'CANCEL', draft_id: batch?.id ?? null, revision }) },
    ]);
  };
  return <Panel>
    <View style={draftStyles.header}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{saved ? '已加入我的课表' : '加课草稿'}</Text>
      <Text style={styles.subtitle}>{task.groups.length} 组{allFromImage ? ' · 图片识别' : ''}</Text>
    </View>
    {canEdit && task.groups.length > 1 && <Button title="统一填写课程名称" quiet onPress={() => openPicker({ batch: true })} />}
    {!!changes?.length && <View accessibilityLiveRegion="polite" style={draftStyles.changes}>
      <Text style={c.label}>已保存草稿修改</Text>
      {changes.map(change => <Text key={change} style={styles.subtitle}>{change}</Text>)}
    </View>}
    {task.groups.map((group, index) => {
      const verified = batch?.groups[index];
      const missing = requiredDraftFields(group);
      const fields: DraftField[] = group.date ? ['course_name', 'time', 'classroom', 'teacher', 'weeks']
        : ['course_name', 'day_of_week', 'time', 'classroom', 'teacher', 'weeks', 'parity'];
      return <View key={group.draft_item_id ?? index} style={draftStyles.group}>
        <Text style={draftStyles.groupNumber}>第 {index + 1} 组</Text>
        {fields.map(field => {
          const optional = field === 'teacher' || field === 'parity';
          const label = draftLabels[field] + (optional ? '（选填）' : '');
          const value = draftValue(group, field);
          return canEdit && group.draft_item_id ? <Pressable key={field} accessibilityRole="button"
            accessibilityLabel={`编辑第${index + 1}组${label}`} onPress={() => openPicker({ groupIndex: index, field })}
            style={draftStyles.editField}>
            <View style={draftStyles.editValue}><InfoRow label={label} value={value || (optional ? '未填写' : '待填写')} /></View>
            <Icon name="create-outline" size={16} color={colors.forest} />
          </Pressable> : value ? <InfoRow key={field} label={label} value={value} /> : null;
        })}
        {!!verified && <InfoRow label="已核对课次" value={verified.dates.join('、')} />}
        {!allFromImage && group.source === 'AI_IMAGE' && <InfoRow label="来源" value="图片识别" />}
        {missing.length > 0 && <StatusBadge warning text={'待补充或核实 · ' + missing.map(key => names[key] ?? key).join('、')} />}
        {verified?.conflicts.map((conflict, i) => <Text key={i} style={[styles.subtitle, { fontWeight: '700' }]}>
          冲突 · {conflict.title}{'\n'}{conflict.date} {conflict.startTime.slice(0, 5)}–{conflict.endTime.slice(0, 5)}
        </Text>)}
        {canEdit && group.draft_item_id && <View style={c.row}>
          <Chip text="编辑课程" onPress={() => openPicker({ groupIndex: index })} />
          <Chip text="删除" onPress={() => send('删除第' + (index + 1) + '组')} />
        </View>}
      </View>;
    })}
    {saved && <Button title="查看课表" onPress={viewSchedule} />}
    {editable && !saved && <View style={draftStyles.footer}>
      {missingGroups > 0 && <Text style={styles.subtitle}>还有 {missingGroups} 组需补齐必填项。选填项可留空。</Text>}
      {previewExpired && <Text style={styles.subtitle}>预览已过期，请重新检查冲突。</Text>}
      {task.confirmation_blocked || !revision
        ? <Button title="恢复加课草稿" onPress={() => send('继续加课草稿')} />
        : canConfirm && batch
          ? <Button title={hasConflicts ? '保留冲突并确认添加' : '确认添加全部'}
              testID="confirm-course-batch"
              onPress={() => onDraftAction({ action: 'CONFIRM', draft_id: batch.id, revision, allow_conflict: hasConflicts })} />
          : <Button title={batch || task.error ? '重新检查冲突' : '检查冲突并预览'}
              disabled={missingGroups > 0} testID="preview-course-batch" onPress={() => send('重新预览')} />}
      {canEdit && <Button title="取消草稿" quiet onPress={cancel} />}
    </View>}
  </Panel>;
}

const draftStyles = StyleSheet.create({
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 12, gap: 8 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 6 },
  group: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 5 },
  groupNumber: { fontSize: 12, fontWeight: '700', color: colors.forest },
  editField: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  editValue: { flex: 1, minWidth: 0 },
  changes: { backgroundColor: colors.soft, borderRadius: 10, padding: 10, gap: 4 },
});
