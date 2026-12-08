import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Field, SegmentedTabs, validDay } from './campusUi';
import type { Chat, CourseTask, DraftTimePatch } from './contracts';
import { Button, colors, styles } from './ui';

export type ClarifyTab = 'time' | 'schedule' | 'info';
export type ClarifyTarget = { groupIndex: number; tab?: ClarifyTab };

type Group = CourseTask['groups'][number];

export function CourseClarifyModal({ visible, data, target, onClose, onSend }: {
  visible: boolean; data?: Chat; target: ClarifyTarget | null; onClose: () => void;
  onSend: (message: string, patch?: DraftTimePatch) => void;
}) {
  const task = data?.course_task;
  const group = target != null && task?.groups[target.groupIndex];
  if (!visible || data?.course_action || !task?.active || task.committed || !group || !target) return null;
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={s.backdrop}>
      <GroupFields key={task.revision + ':' + target.groupIndex} group={group} tab={target.tab ?? 'time'}
        index={target.groupIndex} revision={task.revision} onClose={onClose} onSend={onSend} />
    </View>
  </Modal>;
}

function GroupFields({ group, tab: initialTab, index, revision, onClose, onSend }: {
  group: Group; tab: ClarifyTab; index: number; revision?: string | null;
  onClose: () => void; onSend: (message: string, patch?: DraftTimePatch) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [mode, setMode] = useState<'sections' | 'clock'>(group.start_section ? 'sections' : group.start_time ? 'clock' : 'sections');
  const [startSection, setStartSection] = useState(String(group.start_section ?? ''));
  const [endSection, setEndSection] = useState(String(group.end_section ?? ''));
  const [startTime, setStartTime] = useState(group.start_time ?? '');
  const [endTime, setEndTime] = useState(group.end_time ?? '');
  const [schedule, setSchedule] = useState<'date' | 'weeks'>(group.date ? 'date' : 'weeks');
  const [date, setDate] = useState(group.date ?? '');
  const [weeks, setWeeks] = useState(group.weeks.join('、'));
  const [weekday, setWeekday] = useState(String(group.day_of_week ?? ''));
  const [name, setName] = useState(group.course_name ?? '');
  const [room, setRoom] = useState(group.classroom ?? '');
  const [teacher, setTeacher] = useState(group.teacher ?? '');
  const [error, setError] = useState('');
  const prefix = '第' + (index + 1) + '组';

  function save() {
    if (tab === 'time') {
      if (!revision || !group.draft_item_id) {
        setError('请重新打开最新草稿后修改时间。');
        return;
      }
      const scope = { revision, ids: [group.draft_item_id] };
      if (mode === 'sections') {
        const start = Number(startSection);
        const end = Number(endSection);
        if (!/^\d{1,2}$/.test(startSection) || !/^\d{1,2}$/.test(endSection) || start < 1 || end > 30 || start > end) {
          setError('请填写有效的起止节次。');
          return;
        }
        onSend(prefix + '节次是第' + start + '–' + end + '节', { ...scope, start_section: start, end_section: end });
      } else {
        const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
        if (!validTime.test(startTime) || !validTime.test(endTime) || startTime >= endTime) {
          setError('请填写有效的 24 小时制时分，结束须晚于开始。');
          return;
        }
        onSend(prefix + '时间改成' + startTime + '–' + endTime, { ...scope, start_time: startTime, end_time: endTime });
      }
    } else if (tab === 'schedule') {
      if (schedule === 'date') {
        if (!validDay(date.trim())) { setError('请填写有效日期，格式为 YYYY-MM-DD。'); return; }
        onSend(prefix + '日期改成 ' + date.trim());
      } else {
        const value = weeks.trim().replace(/\s+/g, '').replace(/[,，]/g, '、');
        if (weekday && !/^[1-7]$/.test(weekday) || value && !/^\d{1,2}(?:[-–、]\d{1,2})*$/.test(value) || !weekday && !value) {
          setError('请填写星期 1 至 7，或有效周次，如 2、4、6 或 1-8。');
          return;
        }
        const clauses = [weekday ? '星期改成星期' + weekday : '', value ? '周次是第' + value + '周' : ''];
        onSend(prefix + clauses.filter(Boolean).join('，'));
      }
    } else {
      const clauses = [
        name.trim() && name.trim() !== group.course_name ? '课程名叫 ' + name.trim() : '',
        room.trim() && room.trim() !== group.classroom ? '地点是 ' + room.trim() : '',
        teacher.trim() && teacher.trim() !== group.teacher ? '教师是 ' + teacher.trim() : '',
      ].filter(Boolean);
      if (!clauses.length) { setError('请填写要补充或修改的课程信息。'); return; }
      onSend(prefix + clauses.join('，'));
    }
    onClose();
  }

  return <View style={s.sheet} testID="clarification-sheet">
    <View style={s.header}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{prefix}课程</Text>
      <Button title="取消" quiet onPress={onClose} />
    </View>
    <SegmentedTabs items={[{ id: 'time', label: '节次与时间' }, { id: 'schedule', label: '日期与周次' },
      { id: 'info', label: '课程信息' }]} value={tab} onChange={value => { setTab(value); setError(''); }} />
    <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 10 }}>
      {tab === 'time' ? <>
        <SegmentedTabs items={[{ id: 'sections', label: '节次' }, { id: 'clock', label: '起止时分' }]} value={mode} onChange={setMode} />
        {mode === 'sections' ? <>
          <Field accessibilityLabel="开始节次" placeholder="开始节次" keyboardType="number-pad" maxLength={2}
            value={startSection} onChangeText={setStartSection} />
          <Field accessibilityLabel="结束节次" placeholder="结束节次" keyboardType="number-pad" maxLength={2}
            value={endSection} onChangeText={setEndSection} />
        </> : <>
          <Field accessibilityLabel="开始时分" placeholder="开始时分 HH:mm" maxLength={5} value={startTime} onChangeText={setStartTime} />
          <Field accessibilityLabel="结束时分" placeholder="结束时分 HH:mm" maxLength={5} value={endTime} onChangeText={setEndTime} />
        </>}
      </> : tab === 'schedule' ? <>
        <SegmentedTabs items={[{ id: 'date', label: '指定日期' }, { id: 'weeks', label: '按周上课' }]}
          value={schedule} onChange={setSchedule} />
        {schedule === 'date'
          ? <Field accessibilityLabel="上课日期" placeholder="上课日期 YYYY-MM-DD" maxLength={10} value={date} onChangeText={setDate} />
          : <>
            <Field accessibilityLabel="星期" placeholder="星期 1 至 7" keyboardType="number-pad" maxLength={1}
              value={weekday} onChangeText={setWeekday} />
            <Field accessibilityLabel="周次" placeholder="周次，如 1-8 或 2、4、6" value={weeks} onChangeText={setWeeks} maxLength={100} />
          </>}
      </> : <>
        <Field accessibilityLabel="课程名称" placeholder="课程名称" value={name} onChangeText={setName} maxLength={200} />
        <Field accessibilityLabel="教室" placeholder="教室" value={room} onChangeText={setRoom} maxLength={255} />
        <Field accessibilityLabel="教师" placeholder="教师" value={teacher} onChangeText={setTeacher} maxLength={200} />
      </>}
      {!!error && <Text accessibilityLiveRegion="polite" style={{ color: colors.warn }}>{error}</Text>}
    </ScrollView>
    <Button title="保存草稿修改" onPress={save} />
  </View>;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(24,24,27,0.34)' },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
