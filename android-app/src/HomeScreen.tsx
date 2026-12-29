import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { MotionPressable, MotionSurface } from './motion';
import type { CampusApi } from './api';
import { campusDay, ReadError, sourceTime } from './campusUi';
import type { Activity, CourseOccurrence, ExamTask } from './contracts';
import { upcomingExams, type Exam } from './examPresentation';
import { HomeAiAssistant } from './HomeAiAssistant';
import { agendaPreview, coursePeriods, coursesForDay, homeActivityDetails, shortcutColumns } from './homePresentation';
import { colors, Icon, IconButton, NoticeRow, StatusBox, styles } from './ui';
import { ACTIVITY_REFRESH, useRetainedRead } from './useRetainedRead';
import { activityBrowseKey, emptyActivityFilters } from './activityPresentation';
import type { RetainedReadCache } from './retainedReadCache';

import { useSnapshot } from './useSnapshot';
import type { AcademicCache } from './academicCache';
import { timetable } from './contracts';
import { createTodayReader, type DayWindow } from './timetableSync';

// Earlier app versions could persist SYNC_STALE as a successful daily snapshot.
const verifiedDay = timetable.refine(value => value.status !== 'SYNC_STALE');

type Props = {
  cache?: AcademicCache; restoring?: boolean; cachedExams?: boolean;
  api: CampusApi; keyboard?: boolean; refreshVersion?: number; active: boolean; signed: boolean; ask: () => void; list: () => void; open: (id: number) => void;
  campusScope: unknown; activityRevision: number;
  activityCache: RetainedReadCache<Awaited<ReturnType<CampusApi['browseActivities']>>>;
  schedule: () => void; second: () => void; rooms: () => void; account: () => void; services: () => void; plan: () => void;
  leave: () => void; checkin: () => void;
  courseDetail: (row: CourseOccurrence) => void; activityDetail: (id: string) => void;
  officialExams?: ExamTask[]; manualExams: Exam[]; openExams: () => void; refreshExams: () => void;
};

/** Format YYYY-MM-DD into concise Chinese date + weekday (e.g. "11月30日 · 周一"). */
function formatHeaderDate(day: string) {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime())) return day;
  const weekday = '日一二三四五六'[parsed.getUTCDay()];
  return `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日 · 周${weekday}`;
}

/** Read the current timetable, activity page and public notices through their existing campus APIs. */
export function HomeScreen({ cache, restoring, cachedExams, api, keyboard, campusScope, activityRevision, activityCache, refreshVersion, active, signed, ask, list, open, schedule, second, rooms, account, services, plan, leave, checkin, courseDetail, activityDetail, officialExams, manualExams, openExams, refreshExams }: Props) {
  const [now, setNow] = useState(Date.now);
  const [foreground, setForeground] = useState(() => !AppState.currentState || AppState.currentState === 'active');
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    setForeground(!AppState.currentState || AppState.currentState === 'active');
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') setNow(Date.now());
      setForeground(state === 'active');
    });
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => { clearInterval(timer); listener.remove(); };
  }, [active]);
  const day = campusDay(new Date(now));
  const [docked, setDocked] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const motion = useRef(false);

  useEffect(() => () => { if (idle.current) clearTimeout(idle.current); }, []);

  useEffect(() => {
    if (active) return;
    if (idle.current) clearTimeout(idle.current);
    motion.current = false; setDocked(false);
  }, [active]);

  /** React to gesture boundaries without handling every scroll frame. */
  function scrollActivity() {
    if (!motion.current) { motion.current = true; setDocked(true); }
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => { motion.current = false; setDocked(false); }, 2200);
  }

  const { width, fontScale } = useWindowDimensions();
  const readNotices = useCallback((signal: AbortSignal) => api.notices({ collegeId: null, keyword: '' }, 0, 3, signal), [api]);
  const notices = useRetainedRead(active, 'home-notices', readNotices, ACTIVITY_REFRESH, api);
  const readToday = useMemo(() => createTodayReader(api), [api, campusScope]);
  const query = useMemo(() => ({ readToday, day, refreshVersion }), [readToday, day, refreshVersion]);
  const [pending, setPending] = useState<{ query: typeof query; previous?: DayWindow }>();
  const readCourses = useCallback(async (signal: AbortSignal, manual: boolean) => {
    const result = await query.readToday(query.day, signal, manual, previous => setPending({ query, previous }));
    if (!signal.aborted) setPending(undefined);
    return result;
  }, [query]);
  const live = useRetainedRead(active && foreground && signed, `${day}:${refreshVersion ?? 0}`, readCourses, ACTIVITY_REFRESH, campusScope);
  const today = useSnapshot(cache, 'today-' + day, verifiedDay, live);
  const denied = live.state.type === 'error' && ['authentication', 'expired', 'binding', 'forbidden'].includes(live.state.kind ?? '');
  useEffect(() => {
    if (pending && (denied || pending.query !== query)) setPending(undefined);
  }, [denied, pending, query]);
  const recovery = !denied && pending?.query === query ? pending : undefined;
  const syncError = live.state.type === 'error' ? live.state.message : live.refreshError;
  const readActivities = useCallback((signal: AbortSignal) =>
    api.browseActivities({ ...emptyActivityFilters, page: 1, category: '', status: 'ELIGIBLE' }, signal), [api]);
  const secondFeed = useRetainedRead(active && signed, activityBrowseKey(activityRevision, 'ELIGIBLE', 1, emptyActivityFilters),
    readActivities, ACTIVITY_REFRESH, campusScope, activityCache);
  const saved = today.state.type === 'ready' ? today.state.data : undefined;
  const courses = useMemo(() => {
    if (!recovery) return saved ? coursesForDay(saved, day) : null;
    const previous = recovery.previous;
    const preview = previous && coursesForDay(previous, day);
    if (preview?.state === 'previous') return preview;
    if (saved && (!previous?.semesterId || previous.semesterId === saved.semesterId)) {
      const cached = coursesForDay(saved, day);
      if (cached.state === 'ready' && cached.rows.length) return { state: 'previous', rows: cached.rows } as const;
    }
    return { state: 'stale' } as const;
  }, [saved, recovery, day]);
  const [expandedDay, setExpandedDay] = useState<string>();
  const expanded = expandedDay === day;
  const upcoming = signed ? upcomingExams(officialExams ?? [], manualExams, now) : [];

  const rows = courses?.rows ?? [];
  const preview = agendaPreview(rows, now);
  const canCollapse = rows.length > preview.visible.length;
  const subjects = new Set(rows.map(({course}) => course.courseName)).size;
  const units = rows.reduce((sum, row) => sum + (coursePeriods(row) ?
    (row.course.endUnit ?? row.course.startUnit!) - row.course.startUnit! + 1 : 0), 0);
  const count = rows.every(row => coursePeriods(row)) ? `${subjects}门课程 · ${units}节课` : `${subjects}门课程 · ${rows.length}组安排`;
  const shortcuts = [
    { tint: colors.forest, wash: colors.soft, label: '我的课表', icon: 'calendar-outline', run: schedule, id: 'home-schedule' },
    { tint: colors.teal, wash: colors.mint, label: '二课活动', icon: 'school-outline', run: second, id: 'home-activities' },
    { tint: colors.violet, wash: colors.violetSoft, label: '校园公告', icon: 'document-text-outline', run: list, id: 'home-list' },
    { tint: colors.amber, wash: colors.amberSoft, label: '空教室', icon: 'business-outline', run: rooms, id: 'home-rooms' },
    { tint: colors.slateBlue, wash: colors.slateBlueSoft, label: '培养方案', icon: 'git-branch-outline', run: plan, id: 'home-plan' },
    { tint: colors.rose, wash: colors.roseSoft, label: '校园服务', icon: 'grid-outline', run: services, id: 'home-services' },
    { tint: colors.forest, wash: colors.soft, label: '请假与销假', icon: 'clipboard-outline', run: leave, id: 'home-leave' },
    { tint: colors.teal, wash: colors.mint, label: '查寝', icon: 'location-outline', run: checkin, id: 'home-checkin' },
  ] as const;

  const columns = shortcutColumns(width, fontScale);
  const shortcutRows = Array.from({ length: Math.ceil(shortcuts.length / columns) }, (_, index) =>
    shortcuts.slice(index * columns, (index + 1) * columns));

  const companionHint = signed && courses?.state === 'ready'
    ? (courses.rows.length > 0 ? count : '今日无排课')
    : '查课表 · 问校园';

  return <View style={styles.root}>
    <ScrollView style={s.scrollViewport} contentContainerStyle={s.feed} showsVerticalScrollIndicator={false} testID="home-screen"
      onScrollBeginDrag={scrollActivity} onScrollEndDrag={scrollActivity}
      onMomentumScrollBegin={scrollActivity} onMomentumScrollEnd={scrollActivity}
      refreshControl={<RefreshControl refreshing={notices.refreshing || (!recovery && today.refreshing) || secondFeed.refreshing}
        onRefresh={() => { notices.retry(); today.retry(); secondFeed.retry(); if (signed) refreshExams(); }} colors={[colors.forest]} />}>

      {/* Minimalist Editorial Top Header */}
      <View style={s.bar}>
        <Image source={require('../assets/icon.png')} style={s.brandMark} />
        <View style={s.brandText}>
          <Text accessibilityRole="header" style={s.brand}>青途</Text>
          <Text style={s.school}>{width / fontScale >= 380 ? '安徽理工大学 · ' : ''}{formatHeaderDate(day)}</Text>
        </View>
        <IconButton name="notifications-outline" label="校园公告通知" onPress={list} testID="home-notifications" />
        <IconButton name="person-outline" label={signed ? '我的账号' : '登录'} onPress={account} testID="home-account" />
      </View>

      {((!recovery && !today.cached && today.refreshError) || secondFeed.refreshError || notices.refreshError) && <Text style={styles.subtitle}
        accessibilityLiveRegion="polite">部分内容刷新失败，保留上次结果。下拉可重试。</Text>}
      {/* Today's Agenda Section */}
      <MotionSurface active={active} style={s.section} testID="home-today">
        <View style={s.sectionHeading}>
          <View style={s.headingTitle}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>今日课程</Text>
            {signed && courses?.state === 'ready' && courses.rows.length > 0
              && <Text style={s.count}>{count}</Text>}
          </View>
          <SectionAction label="完整课表" open={schedule} />
        </View>
        {((!recovery && today.cached) || cachedExams) && <Text style={styles.subtitle}>部分课程或考试来自本机缓存</Text>}
        {signed && courses?.state === 'previous' && <View style={s.sectionHeading} accessibilityLiveRegion="polite">
          <Text style={styles.subtitle}>{today.refreshing ? '正在同步，先显示上次课表' : '暂未更新，显示上次课表'}</Text>
          {!today.refreshing && <SectionAction label="重试" open={today.retry} />}
        </View>}
        {restoring ? <HomeState title="正在恢复登录" busy /> : !signed ? <HomeState icon="calendar-outline" title="登录后查看今日课程"
          detail="连接教务账号，自动同步本学期课表。" onPress={account} action="前往登录" />
          : denied ? <HomeState title="请检查教务授权" detail={syncError} onPress={account} action="去查看" />
          : courses?.state === 'stale' ? today.refreshing ? <HomeState title="正在同步今日课表" busy />
            : <HomeState icon="sync-outline" title="今日课表暂未更新" detail={syncError} onPress={today.retry} action="重试" />
          : !courses ? today.state.type === 'error' ? <ReadError error={today.state.message} retry={today.retry} />
            : <HomeState title="正在读取今日课程" busy />
          : rows.length ? <View style={s.courseCard}>
            {!expanded && <Text style={s.agendaLabel}>{preview.title}</Text>}
            {(expanded ? rows : preview.visible).map((row, index) =>
              <TodayCourse key={row.id} row={row} index={index} now={now} open={courseDetail} />)}
            {canCollapse && <MotionPressable style={s.agendaToggle} accessibilityRole="button"
              testID="home-toggle-agenda" accessibilityState={{ expanded }}
              onPress={() => setExpandedDay(expanded ? undefined : day)}>
              <Text style={s.toggleLabel}>{expanded ? '收起课程' : '查看今天全部 ' + rows.length + ' 组安排'}</Text>
              <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.forest} />
            </MotionPressable>}
          </View> : <HomeState icon="sunny-outline" title="今天没有课程安排" />}
        {upcoming.length > 0 && <>
          <View style={s.sectionHeading}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>近期考试</Text>
            <SectionAction label={upcoming.length > 2 ? `全部 ${upcoming.length} 场` : '全部考试'} open={openExams} />
          </View>
          <View style={s.courseCard} testID="home-upcoming-exams">
            {upcoming.slice(0, 2).map((exam, index) => <MotionPressable key={exam.id} accessibilityRole="button" onPress={openExams}
              style={[s.course, index > 0 && s.courseDivider, { backgroundColor: colors.violetSoft }]}>
              <View style={s.courseClock}>
                <Text style={s.start}>{exam.day.slice(5).replace('-', '/')}</Text>
              </View>
              <View style={[s.courseRail, { backgroundColor: colors.violet }]} />
              <View style={s.courseCopy}>
                <Text style={s.courseName}>{exam.name}</Text>
                <Text style={styles.subtitle}>{[exam.type, exam.start.slice(0, 5) + '–' + exam.end.slice(0, 5), exam.room || '地点待确认'].filter(Boolean).join(' · ')}</Text>
              </View>
              <Icon name="chevron-forward" size={15} color={colors.muted} />
            </MotionPressable>)}
          </View>
        </>}
      </MotionSurface>

      {/* Compact Editorial Quick-Access Bento Dock */}
      <MotionSurface active={active} delay={40} style={s.section}>
        <View style={s.sectionHeadingCompact}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>常用服务</Text>
          <SectionAction label="问 AI 学伴" open={ask} />
        </View>
        <View style={s.shortcutPanel}>
          {shortcutRows.map((row, rowIndex) => <View key={row[0].id} style={[s.shortcutRow, rowIndex > 0 && s.shortcutRowDivider]}>
            {row.map(({ id, label, icon, run, tint, wash }, colIndex) => <MotionPressable accessibilityRole="button" key={id} onPress={run}
              testID={id} style={[s.shortcut, colIndex > 0 && s.shortcutColDivider]} scaleTo={0.96}>
              <View style={[s.shortcutIcon, { backgroundColor: wash }]}><Icon name={icon} size={18} color={tint} /></View>
              <Text style={s.shortcutText}>{label}</Text>
            </MotionPressable>)}
            {Array.from({ length: columns - row.length }, (_, index) => <View key={index} style={{ flex: 1 }} />)}
          </View>)}
        </View>
      </MotionSurface>

      {/* Second-Classroom Activities Feed */}
      <MotionSurface active={active} delay={80} style={s.section} testID="home-recent-activities">
        <View style={s.sectionHeading}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>近期二课活动</Text>
          <SectionAction label="活动广场" open={second} />
        </View>
        {!signed ? <HomeState icon="school-outline" title="登录后查看二课活动" detail="第二课堂支持独立账号授权与学时筛选。" />
          : secondFeed.state.type === 'loading' ? <HomeState title="正在读取活动" busy />
          : secondFeed.state.type === 'error' ? <ReadError error={secondFeed.state.message} retry={secondFeed.retry} />
          : <View style={s.stackList}>
            {secondFeed.state.data.items.length
              ? secondFeed.state.data.items.slice(0, 3).map(({ activity: item }) =>
                <HomeActivity key={item.id} item={item} open={activityDetail} />)
              : <HomeState icon="school-outline" title="暂未核验到可报名的活动" />}
            {secondFeed.state.data.query.queryStatus === 'PARTIAL' &&
              <Text style={styles.subtitle}>部分活动的报名资格暂未核实。</Text>}
          </View>}
      </MotionSurface>

      {/* Campus Notices Feed */}
      <MotionSurface active={active} delay={110} style={s.section}>
        <View style={s.sectionHeading}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>校园资讯</Text>
          <SectionAction label="全部公告" open={list} />
        </View>
        {notices.state.type === 'loading' && <HomeState title="正在读取公告" busy />}
        {notices.state.type === 'error' && <ReadError error={notices.state.message} retry={notices.retry} />}
        {notices.state.type === 'ready' && (notices.state.data.items.length
          ? <View style={s.stackList}>{notices.state.data.items.map(item => <NoticeRow key={item.id} item={item} open={open} />)}</View>
          : <StatusBox title="已接入栏目暂无可展示公告" icon="file-tray-outline" />)}
      </MotionSurface>
    </ScrollView>

    {active && (
      <HomeAiAssistant
        open={ask}
        hint={companionHint}
        state={!active || keyboard ? 'HIDDEN' : docked ? 'DOCKED' : 'EXPANDED'}
      />
    )}
  </View>;
}

type IconName = Parameters<typeof Icon>[0]['name'];

/** Render a compact section link with touch feedback. */
function SectionAction({ label, open }: { label: string; open: () => void }) {
  return <MotionPressable accessibilityRole="button" onPress={open} style={s.action}>
    <Text style={s.actionText}>{label}</Text>
    <Icon name="chevron-forward" size={13} color={colors.muted} />
  </MotionPressable>;
}

/** Display a calm paper empty/loading card inside Home sections. */
function HomeState({ icon = 'information-circle-outline', title, detail, busy, action, onPress }: {
  icon?: IconName; title: string; detail?: string; busy?: boolean; action?: string; onPress?: () => void;
}) {
  return <View style={s.state} accessibilityLiveRegion="polite">
    <View style={s.stateIcon}>{busy ? <ActivityIndicator size="small" color={colors.forest} /> : <Icon name={icon} size={17} color={colors.forest} />}</View>
    <View style={s.stateCopy}>
      <Text style={s.stateTitle}>{title}</Text>
      {!!detail && <Text style={styles.subtitle}>{detail}</Text>}
    </View>
    {action && onPress && <SectionAction label={action} open={onPress} />}
  </View>;
}

const dotAccents = [colors.forest, colors.teal, colors.violet];

/** Render a timed course row inside the unified Today's Agenda card. */
function TodayCourse({ row, index, now, open }: { now: number; row: CourseOccurrence; index: number; open: (row: CourseOccurrence) => void }) {
  const { course } = row;
  const periods = coursePeriods(row);
  const tint = Array.from(course.courseName).reduce((hash, ch) => (hash * 31 + ch.charCodeAt(0)) >>> 0, 0) % dotAccents.length;
  const accent = dotAccents[tint];
  const start = Date.parse(`${course.date}T${course.startTime}+08:00`);
  const end = Date.parse(`${course.date}T${course.endTime}+08:00`);
  const minutes = Math.ceil((start - now) / 60000);
  const status = now >= end ? '已结束' : now >= start ? '正在上课' : minutes <= 30 ? `${minutes}分钟后开始` : '尚未开始';
  return <MotionPressable accessibilityRole="button" onPress={() => open(row)} testID={`home-course-${row.id}`}
    style={[s.course, index > 0 && s.courseDivider, now >= start && now < end && { backgroundColor: colors.soft }]} scaleTo={0.985}>
    <View style={s.courseClock}>
      <Text style={s.start}>{course.startTime.slice(0, 5)}</Text>
      <Text style={s.end}>{course.endTime.slice(0, 5)}</Text>
    </View>
    <View style={[s.courseRail, { backgroundColor: accent }]} />
    <View style={s.courseCopy}>
      <Text style={s.courseName}>{course.courseName}</Text>
      <View style={s.courseMetaWrap}>
        {!!course.classroom?.trim() && <View style={s.inlineChip}>
          <Icon name="location-outline" size={12} color={colors.muted} />
          <Text style={s.metaText} numberOfLines={1}>{course.classroom}</Text>
        </View>}
        {periods && <Text style={s.periods}>{periods}</Text>}<Text style={s.metaText}>{status}</Text>
      </View>
    </View>
    <Icon name="chevron-forward" size={15} color={colors.muted} />
  </MotionPressable>;
}

/** Display published activity metadata in an editorial card layout. */
function HomeActivity({ item, open }: { item: Activity; open: (id: string) => void }) {
  const { format, place, time, hours, hasCredits } = homeActivityDetails(item, sourceTime);
  return <MotionPressable accessibilityRole="button" onPress={() => open(item.id)} testID={`home-activity-${item.id}`}
    style={s.activity} scaleTo={0.985}>
    <View style={s.activityTop}>
      <View style={s.tags}>
        {hours.map((entry, index) => <Text key={`${index}-${entry}`}
          style={[s.hours, !hasCredits && s.hoursPending]}>{entry}</Text>)}
        <Text style={s.formatBadge}>{format}</Text>
      </View>
      <Icon name="chevron-forward" size={15} color={colors.muted} />
    </View>
    <Text style={s.activityTitle} numberOfLines={2}>{item.name}</Text>
    <View style={s.activityFooter}>
      <View style={s.metaRow}>
        <Icon name="location-outline" size={13} color={colors.muted} />
        <Text style={s.metaText} numberOfLines={1}>{place}</Text>
      </View>
      <View style={s.metaRow}>
        <Icon name="time-outline" size={13} color={colors.muted} />
        <Text style={s.metaText} numberOfLines={1}>{time}</Text>
      </View>
    </View>
  </MotionPressable>;
}

const border = { borderWidth: 1, borderColor: colors.line };
const s = StyleSheet.create({
  scrollViewport: { flex: 1 },
  feed: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 96, gap: 14 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50 },
  brandMark: {
    height: 38, width: 38, borderRadius: 12,
    backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center',
  },
  brandText: { flex: 1, minWidth: 0, gap: 1 },
  brand: { color: colors.ink, fontSize: 19, lineHeight: 23, fontWeight: '800', letterSpacing: -0.3 },
  school: { color: colors.muted, fontSize: 12, lineHeight: 17, fontWeight: '500' },
  section: { gap: 10 },
  stackList: { gap: 10 },
  sectionHeading: { minHeight: 32, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8 },
  sectionHeadingCompact: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  agendaLabel: { color: colors.forestDeep, fontSize: 13, fontWeight: '700', paddingHorizontal: 16, paddingTop: 12 },
  agendaToggle: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  toggleLabel: { color: colors.forest, fontWeight: '600', fontSize: 13 },
  headingTitle: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  count: {
    color: colors.forest, backgroundColor: colors.soft,
    paddingHorizontal: 8, paddingVertical: 2,
    fontSize: 11.5, lineHeight: 17, borderRadius: 10, fontWeight: '700',
  },
  action: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 2 },
  actionText: { color: colors.muted, fontSize: 12.5, fontWeight: '600', flexShrink: 1 },
  state: {
    ...border, backgroundColor: colors.white, paddingHorizontal: 15, paddingVertical: 14, borderRadius: 18,
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, minHeight: 64,
    boxShadow: '0 2px 8px rgba(24,24,27,0.025)',
  },
  stateIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  stateCopy: { flex: 1, minWidth: 110, gap: 2 },
  stateTitle: { color: colors.ink, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  courseCard: {
    ...border, backgroundColor: colors.white, borderRadius: 20, overflow: 'hidden',
    boxShadow: '0 3px 12px rgba(24,24,27,0.035)',
  },
  course: { paddingHorizontal: 15, paddingVertical: 13, minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 12 },
  courseDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  courseClock: { minWidth: 44, alignItems: 'flex-end' },
  start: { color: colors.ink, fontSize: 15, lineHeight: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  end: { color: colors.muted, fontSize: 11.5, lineHeight: 16, fontVariant: ['tabular-nums'] },
  courseRail: { width: 3, height: 32, borderRadius: 2 },
  courseCopy: { flex: 1, minWidth: 0, gap: 4 },
  courseName: { color: colors.ink, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  courseMetaWrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  inlineChip: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 },
  periods: {
    color: colors.forest, backgroundColor: colors.soft,
    paddingHorizontal: 7, paddingVertical: 1.5, borderRadius: 6,
    fontSize: 11, lineHeight: 15, fontWeight: '700',
  },
  shortcutPanel: {
    ...border, borderRadius: 20, backgroundColor: colors.white, overflow: 'hidden',
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  shortcutRow: { flexDirection: 'row' },
  shortcutRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  shortcutColDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  shortcut: {
    flex: 1, minWidth: 0, minHeight: 74,
    paddingHorizontal: 6, paddingVertical: 12,
    alignItems: 'center', justifyContent: 'center', gap: 7,
  },
  shortcutIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  shortcutText: { color: colors.ink, fontSize: 12.5, lineHeight: 17, fontWeight: '600', textAlign: 'center' },
  activity: {
    ...border, borderRadius: 18, paddingHorizontal: 15, paddingVertical: 14, gap: 8,
    backgroundColor: colors.white,
    boxShadow: '0 2px 8px rgba(24,24,27,0.028)',
  },
  activityTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  activityTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  tags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flex: 1 },
  hours: {
    color: '#0F6B54', backgroundColor: colors.mint,
    paddingHorizontal: 8, paddingVertical: 2.5,
    borderRadius: 11, fontSize: 12, lineHeight: 17, fontWeight: '700',
  },
  hoursPending: { color: colors.muted, backgroundColor: colors.stone },
  formatBadge: {
    color: colors.inkSoft, backgroundColor: colors.stone,
    paddingHorizontal: 8, paddingVertical: 2.5,
    borderRadius: 11, fontSize: 11, lineHeight: 16, fontWeight: '600',
  },
  activityFooter: { gap: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { flex: 1, minWidth: 0, color: colors.muted, fontSize: 12, lineHeight: 17 },
});
