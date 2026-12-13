import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, campusDay, Chip, InfoRow, monday, Panel, ReadError, shiftDay, sourceTime, StatusBadge, useCampusRead, useScreenBack } from './campusUi';
import type { CourseOccurrence } from './contracts';
import { Button, colors, Heading, Icon, IconButton, StatusBox, styles } from './ui';
import { ManualCourseEditor } from './ManualCourse';
import { examStatus, type Exam } from './examPresentation';
import { courseAccent, swipeWeek, timetableRows } from './timetableGrid';
import type { TimetableCache } from './timetableCache';

/**
 * @param props Displayed Monday, actual course occurrences and detail opener.
 * @returns A viewport-width seven-day grid with fixed section labels and tappable courses.
 */
export const TimetableGrid = memo(function TimetableGrid({ start, rows, exams, open, now }: {
  start: string; rows: CourseOccurrence[]; exams: Exam[]; open: (row: CourseOccurrence) => void; now: number;
}) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => shiftDay(start, index)), [start]);
  const slots = useMemo(() => timetableRows(days, rows, exams), [days, rows, exams]);
  const today = campusDay();
  const accents = [s.blueCourse, s.tealCourse, s.violetCourse];
  const bars = [colors.forest, colors.teal, colors.violet];
  const seenCourseIds = new Set<number>();

  return <View style={s.grid} accessibilityLabel="七天课程网格" testID="week-grid">
    <View style={s.headerGridRow}>
      <View style={[s.clock, s.clockHeader]}><Text style={s.sectionHeader}>节次</Text></View>
      {days.map((day, index) => {
        const isToday = day === today;
        return <View key={day} style={[s.day, isToday && s.currentDayHeader]}>
          <View style={[s.weekdayBadge, isToday && s.weekdayBadgeToday]}>
            <Text style={[s.weekday, isToday && s.currentText]}>周{'一二三四五六日'[index]}</Text>
          </View>
          <Text style={[s.date, isToday && s.currentDateText]}>{day.slice(5).replace('-', '.')}</Text>
        </View>;
      })}
    </View>
    {slots.map(slot => <View key={slot.key}
      style={[s.gridRow, s.slot, slot.compact && !slot.cells.some(items => items.length) && s.compactSlot]}>
      <View style={s.clock}>
        <Text style={s.section}>{slot.label}</Text>
        <Text style={s.clockTime}>{slot.start}</Text>
        <Text style={s.clockTime}>{slot.end}</Text>
      </View>
      {slot.cells.map((items, dayIndex) => <View key={days[dayIndex]} style={[s.cell, days[dayIndex] === today && s.todayCell]}>
        {slot.examCells[dayIndex].map(exam => <Pressable key={exam.id} accessibilityRole="button"
          accessibilityLabel={exam.name + '，' + examStatus(exam, now)} onPress={() => Alert.alert(exam.name,
            [exam.type, exam.day + ' ' + exam.start + '–' + exam.end, exam.room, examStatus(exam, now)].filter(Boolean).join('\n'))}
          style={s.examTile}>
          <Text style={s.courseName} numberOfLines={3}>{exam.name}</Text>
          <Text style={s.manualLabel}>{examStatus(exam, now) === '已考完' ? '已考完' : '考试'}</Text>
        </Pressable>)}
        {items.map(item => {
          const { course } = item;
          const accentIdx = courseAccent(course);
          const manual = item.source !== 'ACADEMIC';
          const primarySlot = !seenCourseIds.has(item.id);
          seenCourseIds.add(item.id);
          return <Pressable key={item.id} accessibilityRole="button" onPress={() => open(item)}
            accessibilityLabel={[course.courseName, course.classroom, course.teacher, item.source === 'ACADEMIC' ? '教务课' : item.source === 'MANUAL' ? '手动课程' : 'AI 添加',
              `${course.startTime.slice(0, 5)} 至 ${course.endTime.slice(0, 5)}`, item.conflict && '时间冲突'].filter(Boolean).join('，')}
            style={({ pressed }) => [s.course, manual ? s.manualCourse : accents[accentIdx], pressed && styles.dim]}
            testID={primarySlot ? `course-${item.id}` : `course-${item.id}-${slot.key}`}>
            <View style={[s.courseBar, { backgroundColor: manual ? colors.amber : bars[accentIdx] }]} />
            <Text numberOfLines={3} style={s.courseName}>{course.courseName}</Text>
            {!!course.classroom && <Text numberOfLines={2} style={s.courseMeta}>{course.classroom}</Text>}
            {!!course.teacher && <Text numberOfLines={1} style={s.courseMeta}>{course.teacher}</Text>}
            {course.startUnit == null && <Text numberOfLines={1} style={s.courseMeta}>{course.startTime.slice(0, 5)}-{course.endTime.slice(0, 5)}</Text>}
            {manual && <Text style={s.manualLabel}>{item.source === 'MANUAL' ? '手动' : 'AI'}</Text>}
            {item.conflict && <Text style={s.conflict}>冲突</Text>}
          </Pressable>;
        })}
      </View>)}
    </View>)}
  </View>;
});

const WeekAgenda = memo(function WeekAgenda({ start, rows, exams, open, now }: {
  start: string; rows: CourseOccurrence[]; exams: Exam[]; open: (row: CourseOccurrence) => void; now: number;
}) {
  return <View style={{ gap: 12 }} testID="week-agenda">
    {Array.from({ length: 7 }, (_, index) => {
      const day = shiftDay(start, index);
      const events = [
        ...rows.filter(row => row.course.date === day).map(row => ({
          key: 'course-' + row.id, title: row.course.courseName, start: row.course.startTime, end: row.course.endTime,
          detail: [row.course.classroom, row.course.teacher, row.conflict && '时间冲突'].filter(Boolean).join(' · '),
          color: row.conflict ? colors.danger : colors.forest, press: () => open(row),
        })),
        ...exams.filter(exam => exam.day === day).map(exam => ({
          key: 'exam-' + exam.id, title: '考试 · ' + exam.name, start: exam.start, end: exam.end,
          detail: [exam.room, examStatus(exam, now)].filter(Boolean).join(' · '), color: colors.violet,
          press: () => Alert.alert(exam.name, [exam.day, exam.start + '–' + exam.end, exam.room, exam.type].filter(Boolean).join(' · ')),
        })),
      ].sort((a, b) => a.start.localeCompare(b.start));
      if (!events.length) return null;
      return <View key={day} style={s.agendaDay}>
        <Text style={s.agendaDate}>{day === campusDay() ? '今天 · ' : ''}周{'一二三四五六日'[index]}  {day.slice(5)}</Text>
        {events.map(entry => <Pressable key={entry.key} testID={'agenda-' + entry.key} accessibilityRole="button"
          onPress={entry.press} style={({ pressed }) => [s.agendaRow, pressed && styles.dim]}>
          <View><Text style={[c.label, { color: entry.color }]}>{entry.start.slice(0, 5)}</Text>
            <Text style={styles.subtitle}>{entry.end.slice(0, 5)}</Text></View>
          <View style={[c.grow, { borderLeftWidth: 3, borderColor: entry.color, paddingLeft: 12 }]}>
            <Text style={c.label}>{entry.title}</Text>
            {!!entry.detail && <Text style={styles.subtitle}>{entry.detail}</Text>}
          </View>
          <Icon name="chevron-forward" color={colors.muted} size={16} />
        </Pressable>)}
      </View>;
    })}
  </View>;
});

/** Reads the current term locally and queues school refresh only after the sync button is pressed. */
export function TimetableScreen({ api, signed, active, authorize, open, changed, addedDate, refreshVersion, exams, onScrollActivity, onEditorVisibility,
  cache: deviceCache, owner, offline = false }: {
  api: CampusApi; signed: boolean; active: boolean; authorize: () => void; open: (row: CourseOccurrence) => void; changed: () => void; addedDate?: string; refreshVersion?: number;
  exams: Exam[]; onScrollActivity?: () => void; onEditorVisibility?: (visible: boolean) => void;
  cache: TimetableCache; owner?: string; offline?: boolean;
}) {
  const [start, setStart] = useState(monday);
  const { width, fontScale } = useWindowDimensions();
  const [listPreference, setListPreference] = useState<boolean>();
  const listMode = listPreference ?? (width < 350 || fontScale >= 1.3);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!active || !adding) return;
    onEditorVisibility?.(true);
    return () => onEditorVisibility?.(false);
  }, [active, adding, onEditorVisibility]);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showWeeks, setShowWeeks] = useState(false);
  useScreenBack(active && showWeeks && !adding, () => setShowWeeks(false));
  const end = shiftDay(start, 6);
  const sync = useCampusRead(signed && active && !offline, api.syncState);
  const [cached, setCached] = useState<Awaited<ReturnType<TimetableCache['read']>>>();
  useEffect(() => {
    if (!active || !owner) return;
    let disposed = false;
    void deviceCache.read(owner).then(value => {
      if (disposed) return;
      setCached(value);
      if (offline && value?.weeks[0]) setStart(current =>
        value.weeks.some(week => week.start === current) ? current : value.weeks[0].start);
    });
    return () => { disposed = true; };
  }, [active, deviceCache, offline, owner]);
  const [lastSnapshot, setLastSnapshot] = useState<Awaited<ReturnType<CampusApi['syncState']>>>();
  useEffect(() => {
    if (sync.state.type !== 'ready') return;
    if (lastSnapshot && sync.state.data.lastSyncedAt && sync.state.data.lastSyncedAt !== lastSnapshot.lastSyncedAt) changed();
    setLastSnapshot(sync.state.data);
  }, [sync.state, lastSnapshot, changed]);
  const live = sync.state.type === 'ready' ? sync.state.data : lastSnapshot;
  const snapshot = live ?? (cached?.owner === owner ? cached?.sync : undefined);
  const term = snapshot?.term;
  const inProgress = live?.status === 'WAITING' || live?.status === 'RUNNING';
  const semester = term?.id;
  const revision = [semester, snapshot?.lastSyncedAt, refreshVersion].join(':');
  type WeekData = Awaited<ReturnType<CampusApi['timetable']>>;
  const cache = useRef(new Map<string, WeekData>());
  const cacheKey = `${revision}/${start}`;
  const load = useCallback(async (signal: AbortSignal) => {
    const saved = cache.current.get(cacheKey);
    if (saved) return { cacheKey, data: saved };
    const data = await api.timetable(start, end, semester ?? undefined, signal);
    if (!signal.aborted && data.status !== 'SYNC_STALE') {
      cache.current.set(cacheKey, data);
      if (owner && live?.term) {
        void deviceCache.save(owner, start, live, data, signal).catch(() => {});
      }
    }
    return { cacheKey, data };
  }, [api, start, end, semester, cacheKey, deviceCache, owner, live]);
  const read = useCampusRead(signed && active && !!live?.term && !offline, load);
  const retryRead = read.retry;
  const retry = useCallback(() => { cache.current.clear(); retryRead(); }, [retryRead]);
  const liveWeek = cache.current.get(cacheKey) ?? (read.state.type === 'ready' && read.state.data.cacheKey === cacheKey
    ? read.state.data.data : undefined);
  const denied = [sync.state, read.state].some(state => state.type === 'error'
    && (state.kind === 'authentication' || state.kind === 'forbidden'));
  const diskWeek = !denied && cached?.owner === owner && cached?.sync.term?.id === term?.id
    ? cached?.weeks.find(week => week.start === start) : undefined;
  const showCached = !!diskWeek && (!liveWeek || liveWeek.status === 'SYNC_STALE');
  const currentWeek = denied ? undefined : showCached ? diskWeek.data : liveWeek;
  const examWeeks = useMemo(() => exams.map(exam => monday(exam.day)).sort(), [exams]);
  const emptyCourses = useMemo<CourseOccurrence[]>(() => [], []);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active || !exams.length) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active, exams.length]);
  useEffect(() => {
    if (!active || offline || !term || !live?.term || !liveWeek) return;
    const controller = new AbortController();
    for (const key of cache.current.keys()) if (!key.startsWith(revision + '/')) cache.current.delete(key);
    for (const day of [shiftDay(start, -7), shiftDay(start, 7)]) {
      const key = `${revision}/${day}`;
      if (day < monday(term.startsOn) || day > term.endsOn || cache.current.has(key)) continue;
      void api.timetable(day, shiftDay(day, 6), semester ?? undefined, controller.signal).then(data => {
        if (!controller.signal.aborted && data.status !== 'SYNC_STALE') cache.current.set(key, data);
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [api, active, offline, term, live?.term, liveWeek, start, semester, revision]);
  const retryStatus = sync.retry;

  useEffect(() => {
    if (addedDate) {
      const day = new Date(addedDate + 'T00:00:00Z').getUTCDay();
      setStart(shiftDay(addedDate, -((day + 6) % 7)));
    }
  }, [addedDate, refreshVersion]);

  useEffect(() => {
    if (!active || !inProgress) return;
    const timer = setTimeout(retryStatus, 1700);
    return () => clearTimeout(timer);
  }, [active, inProgress, retryStatus, snapshot]);

  const termMonday = monday(term?.startsOn);
  const week = term && start >= termMonday && start <= term.endsOn
    ? Math.floor((Date.parse(start) - Date.parse(termMonday)) / 604800000) + 1 : null;
  const firstWeek = [termMonday, examWeeks[0] ?? monday()].sort()[0];
  const lastDay = [term?.endsOn ?? monday(), examWeeks.at(-1) ?? monday()].sort().at(-1)!;
  const canMove = firstWeek < lastDay;
  const weeks = useMemo(() => {
    if (!term) return [];
    const first = monday(term.startsOn);
    const length = Math.min(54, 1 + Math.floor((Date.parse(term.endsOn) - Date.parse(first)) / 604800000));
    return Array.from({ length }, (_, i) => shiftDay(first, i * 7));
  }, [term?.startsOn, term?.endsOn]);

  /** Moves once within the current term; the existing local read runs for the new date range. */
  const moveWeek = useCallback((direction: number) => {
    if (!direction || !firstWeek || !lastDay) return;
    setStart(current => {
      const next = shiftDay(current, direction * 7);
      return next >= firstWeek && next <= lastDay ? next : current;
    });
  }, [firstWeek, lastDay]);

  const gesture = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, motion) => swipeWeek(motion.dx, motion.dy, 16) !== 0,
    onPanResponderGrant: onScrollActivity,
    onPanResponderRelease: (_, motion) => { moveWeek(swipeWeek(motion.dx, motion.dy)); },
  }), [moveWeek, onScrollActivity]);

  /** Queues current-term sync, then tracks it via local status reads. */
  async function refreshSchool() {
    if (syncing) return;
    setSyncing(true); setFeedback('');
    try {
      await api.synchronize(); retryStatus(); setFeedback('已请求同步课表。');
    } catch (error) { setFeedback(errorMessage(error)); }
    finally { setSyncing(false); }
  }

  if (adding && signed && term) return <View style={styles.root} testID="manual-course-screen">
    <ScrollView contentContainerStyle={[styles.content, { paddingTop: 14 }]} keyboardShouldPersistTaps="handled">
      <ManualCourseEditor api={api} term={term} standalone active={active} done={() => { setAdding(false); changed(); }} cancel={() => setAdding(false)} />
    </ScrollView>
  </View>;

  return <View style={styles.root} testID="timetable-screen">
    <ScrollView contentContainerStyle={signed ? s.scheduleContent : styles.content} keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false} onScrollBeginDrag={onScrollActivity}
      refreshControl={signed && !offline ? <RefreshControl refreshing={sync.state.type === 'loading'} onRefresh={() => { retryStatus(); retry(); }} colors={[colors.forest]} /> : undefined}>
      {!signed ? <>
        <Heading title="我的课表" subtitle="教务平台 · 以实际排课日期为准" />
        <StatusBox title="连接教务后查看课表" testID="timetable-auth" action={{ title: '登录与授权', run: authorize }}>课表仅对本人开放。</StatusBox>
      </> : <>
        <View style={s.toolbar}>
          <View style={s.toolbarTitle}>
            <Text accessibilityRole="header" style={styles.title}>{week ? `第 ${week} 周` : '我的课表'}</Text>
            <Text style={s.termName} numberOfLines={1}>
              {`${start.slice(5)} – ${end.slice(5)}${week != null && week === term?.currentWeek ? ' · 本周' : ''}${term?.name ? ' · ' + term.name : ''}`}
            </Text>
          </View>
          {!offline && <IconButton label="同步课表" name="refresh" testID="sync-current-schedule" disabled={syncing || inProgress} onPress={() => { void refreshSchool(); }} />}
          {!offline && <IconButton label="添加课程" name="add" testID="add-course" disabled={!term || denied} onPress={() => setAdding(true)} />}
          <IconButton label="选择教学周" name="calendar-outline" testID="choose-week" disabled={!weeks.length} onPress={() => setShowWeeks(!showWeeks)} />
        </View>

        <View style={s.weekSwitcher}>
          <IconButton label="上一周" name="chevron-back" testID="week-prev" disabled={!canMove || start <= firstWeek} onPress={() => moveWeek(-1)} />
          <Chip text={start === monday() ? '本周' : '回本周'} selected={start === monday()} onPress={() => { setStart(monday()); setShowWeeks(false); }} />
          <IconButton label="下一周" name="chevron-forward" testID="week-next" disabled={!canMove || shiftDay(start, 7) > lastDay} onPress={() => moveWeek(1)} />
          <View style={{ flex: 1 }} />
          <Chip text={listMode ? '看周表' : '看列表'} testID="toggle-week-layout" onPress={() => setListPreference(!listMode)} />
        </View>
        {showWeeks && weeks.length > 0 && <Panel>
          <Text style={c.label}>跳转教学周</Text>
          <View style={c.row}>{weeks.map((day, i) =>
            <Chip key={day} selected={day === start} text={`第 ${i + 1} 周`}
              onPress={() => { setStart(day); setShowWeeks(false); }} />)}</View>
        </Panel>}
        <View style={s.statusLine}>
          <StatusBadge text={snapshot ? syncMessage(snapshot.errorCode ?? snapshot.status) : sync.state.type === 'error' ? '未获取同步状态' : '读取中'}
            warning={snapshot?.status === 'FAILED'} />
          <Text style={s.syncTime}>{sourceTime(snapshot?.lastSyncedAt) ? '最近同步 ' + sourceTime(snapshot?.lastSyncedAt) : '暂无同步记录'}</Text>
        </View>
        {!!feedback && <Text accessibilityLiveRegion="polite" style={[styles.subtitle, { paddingHorizontal: 8 }]}>{feedback}</Text>}
        {sync.state.type === 'error' && <ReadError error={sync.state.message} retry={retryStatus} />}
        {!offline && term && !currentWeek && read.state.type !== 'error' && <StatusBox title={inProgress ? '正在逐周同步课表' : '读取教务课表'} busy />}
        {read.state.type === 'error' && <ReadError error={read.state.message} retry={retry} />}
        {(currentWeek || exams.length > 0) && <>
          {currentWeek?.status === 'SYNC_STALE' && <StatusBadge text="数据尚未核验或已过期，不能确认无课" warning />}
          {!inProgress && currentWeek?.status === 'NO_DATA' && <Text style={[styles.subtitle, { paddingHorizontal: 8 }]}>
            {showCached ? '上次同步时，该周没有课程记录。' : '该周已同步，教务平台暂无课程记录'}
          </Text>}
          <View {...gesture.panHandlers}>
            {listMode ? <>
              {currentWeek?.status === 'READY' && !currentWeek.courses.length && !exams.some(item => item.day >= start && item.day <= end) &&
                <StatusBox title="这周没有课程或手动考试提醒" />}
              <WeekAgenda start={start} rows={currentWeek?.courses ?? emptyCourses} exams={exams} open={open} now={now} />
            </> : <TimetableGrid start={start} rows={currentWeek?.courses ?? emptyCourses} exams={exams} open={open} now={now} />}
          </View>
        </>}
      </>}
    </ScrollView>
  </View>;
}

/** Translates confirmed sync codes without relaying raw school messages. */
export function syncMessage(code: string) {
  if (code === 'WAITING') return '等待同步';
  if (code === 'RUNNING') return '正在同步';
  if (code === 'SUCCESS') return '已同步';
  if (code === 'NOT_SYNCED') return '尚未同步';
  if (code === 'WEEKLY_RESYNC_REQUIRED') return '旧课表不完整，请同步课表';
  if (code === 'ACADEMIC_CALENDAR_UNAVAILABLE') return '同步失败：当前学期校历尚未配置。';
  if (['SEMESTER_SELECTION_REQUIRED', 'PROJECT_SELECTION_REQUIRED'].includes(code)) return '教务返回多个项目或未确认当前学期，请联系管理员。';
  if (['SCHOOL_SESSION_REJECTED', 'SCHOOL_REAUTHENTICATION_REQUIRED'].includes(code)) return '教务授权已过期，请重新连接。';
  if (code === 'SCHOOL_TIMEOUT') return '教务平台响应超时，请重试。';
  return '同步未完成。请检查教务连接，成功同步前继续显示已有快照。';
}

/** Opens from an existing occurrence or looks up an ID received from navigation. */
export function CourseDetail({ api, id, preview, back, changed }: {
  api: CampusApi; id: string; preview?: CourseOccurrence; back: () => void; changed: () => void;
}) {
  const read = useCallback((signal: AbortSignal) => api.course(id, signal), [api, id]);
  const { state: remote, retry } = useCampusRead(!preview, read);
  const state = preview ? { type: 'ready' as const, data: preview } : remote;
  const [remove, setRemove] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  /** Removes the whole manual definition only after a separate confirmation. */
  async function deleteCourse(manual: string) {
    if (busy) return;
    setBusy(true);
    try {
      if (state.type === 'ready' && state.data.source.startsWith('AI_')) await api.revokeAssistant(manual, [state.data.course.date]);
      else await api.deleteManualCourse(manual);
      changed();
      back();
    }
    catch (err) { setFeedback(errorMessage(err)); }
    finally { setBusy(false); }
  }

  return <ScrollView style={styles.root} contentContainerStyle={styles.content} testID="course-detail">
    <View style={[c.row, { paddingTop: 8 }]}><IconButton label="返回" name="arrow-back" onPress={back} /><Text style={styles.sectionTitle}>课程详情</Text></View>
    {state.type === 'loading' && <StatusBox title="读取课程" busy />}
    {state.type === 'error' && <ReadError error={state.message} retry={retry} />}
    {state.type === 'ready' && <Panel>
      <Text style={c.eyebrow}>{state.data.source === 'ACADEMIC' ? '教务平台' : state.data.source === 'MANUAL' ? '手动课程' : state.data.source === 'AI_IMAGE' ? 'AI 图片添加' : 'AI 文本添加'}{state.data.conflict ? ' · 时间冲突' : ''}</Text>
      <Text style={s.detailTitle}>{state.data.course.courseName}</Text>
      <InfoRow label="上课时间" value={`${state.data.course.date} · ${state.data.course.startTime.slice(0, 5)}–${state.data.course.endTime.slice(0, 5)}`} />
      {state.data.course.classroom ? <InfoRow label="上课地点" value={state.data.course.classroom} /> : null}
      {state.data.course.teacher ? <InfoRow label="任课教师" value={state.data.course.teacher} /> : null}
      {state.data.course.startUnit != null && state.data.course.endUnit != null ? <InfoRow label="教学节次" value={`第 ${state.data.course.startUnit}–${state.data.course.endUnit} 节`} /> : null}
      <InfoRow label="教务学期" value={String(state.data.course.semesterId)} />
      {state.data.manualCourseId && (remove ? <>
        <Text style={styles.subtitle}>将删除该手动课程及所有重复课次。</Text>
        <Button title="确认删除" disabled={busy} onPress={() => { void deleteCourse(state.data.manualCourseId!); }} />
        <Button title="取消" quiet disabled={busy} onPress={() => setRemove(false)} />
      </> : <Button title="删除手动课程" quiet onPress={() => setRemove(true)} />)}
      {!!feedback && <Text style={styles.subtitle}>{feedback}</Text>}
    </Panel>}
    <Button title="返回" onPress={back} quiet />
  </ScrollView>;
}

const s = StyleSheet.create({
  examTile: { backgroundColor: colors.violetSoft, borderLeftWidth: 2, borderColor: colors.violet,
    borderRadius: 6, paddingHorizontal: 3, paddingVertical: 5, minHeight: 48, gap: 3 },
  scheduleContent: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 80, gap: 10 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6 },
  toolbarTitle: { flex: 1, minWidth: 0, gap: 2 },
  statusLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingHorizontal: 6 },
  termName: { color: colors.muted, fontSize: 12 },
  syncTime: { color: colors.muted, fontSize: 12 },
  weekSwitcher: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  agendaDay: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 16, overflow: 'hidden' },
  agendaDate: { backgroundColor: colors.soft, color: colors.forestDeep, fontSize: 14, paddingHorizontal: 16, paddingVertical: 10, fontWeight: '700' },
  agendaRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  grid: {
    borderWidth: 1, borderColor: colors.line, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.white,
    boxShadow: '0 2px 12px rgba(24,24,27,0.035)',
  },
  headerGridRow: { flexDirection: 'row', alignItems: 'stretch', borderBottomWidth: 1, borderColor: colors.line },
  gridRow: { flexDirection: 'row', alignItems: 'stretch' },
  slot: { minHeight: 96, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  compactSlot: { minHeight: 46 },
  clock: { width: 38, paddingVertical: 4, backgroundColor: '#FAF9F6', alignItems: 'center', justifyContent: 'center', borderRightWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  clockHeader: { backgroundColor: '#FAF9F6' },
  sectionHeader: { color: colors.muted, fontSize: 10.5, fontWeight: '700' },
  section: { color: colors.ink, fontSize: 10.5, fontWeight: '700' },
  clockTime: { color: colors.muted, fontSize: 8.5, fontVariant: ['tabular-nums'] },
  day: { flex: 1, minWidth: 0, minHeight: 50, backgroundColor: '#FAF9F6', alignItems: 'center', justifyContent: 'center', gap: 2 },
  currentDayHeader: { backgroundColor: colors.soft },
  weekdayBadge: { paddingHorizontal: 5, paddingVertical: 1.5, borderRadius: 6 },
  weekdayBadgeToday: { backgroundColor: colors.forest },
  weekday: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  date: { color: colors.muted, fontSize: 9.5, fontVariant: ['tabular-nums'] },
  currentText: { color: colors.white, fontWeight: '800' },
  currentDateText: { color: colors.forest, fontWeight: '700' },
  cell: { flex: 1, minWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: 2, gap: 2 },
  todayCell: { backgroundColor: '#F7F9FF' },
  course: { flexGrow: 1, borderRadius: 8, paddingHorizontal: 3, paddingTop: 6, paddingBottom: 5, justifyContent: 'flex-start', gap: 2, overflow: 'hidden' },
  courseBar: { position: 'absolute', top: 0, left: 0, right: 0, height: 2.5 },
  blueCourse: { backgroundColor: colors.soft },
  tealCourse: { backgroundColor: colors.mint },
  violetCourse: { backgroundColor: colors.violetSoft },
  manualCourse: { backgroundColor: colors.warm, borderWidth: 1, borderColor: colors.warmLine },
  courseName: { color: colors.ink, fontWeight: '700', fontSize: 10.5, lineHeight: 13.5, textAlign: 'center' },
  courseMeta: { color: colors.muted, fontSize: 9, lineHeight: 11.5, textAlign: 'center' },
  manualLabel: { color: colors.warn, fontSize: 8.5, fontWeight: '700', textAlign: 'center' },
  conflict: { color: colors.danger, fontSize: 8.5, fontWeight: '800', textAlign: 'center' },
  detailTitle: { fontSize: 22, lineHeight: 30, fontWeight: '800', color: colors.ink },
});
