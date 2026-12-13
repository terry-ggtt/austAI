import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { errorMessage } from './api';
import { activityBrowseKey, activityStatus, canEnroll, creditLabels, detectActivityCampus, emptyActivityFilters, formatCampusLocation, type ActivityCampus } from './activityPresentation';
import { cancellationMessage, enrollmentMessage, newRequestUuid, participationAction, participationState, readActivityParticipation } from './enrollment';
import type { CampusApi } from './api';
import { CalendarField } from './CalendarField';
import { c, campusDay, shiftDay, useScreenBack, Chip, Field, InfoRow, Panel, ReadError, SegmentedTabs, sourceTime, StatusBadge, validDay } from './campusUi';
import { ACTIVITY_REFRESH, DIRECTORY_REFRESH, type RetainedRead, useRetainedRead } from './useRetainedRead';
import type { RetainedReadCache } from './retainedReadCache';
import { AppError } from './network';
import type { Activity, CampusCard } from './contracts';
import { MotionPressable } from './motion';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';

const personalFilters = [
  ['all', '全部'], ['enrolling', '报名中'], ['upcoming', '待开始'], ['ongoing', '进行中'], ['ended', '已结束'], ['cancelled', '已取消'],
] as const;

const cancelReasonPresets = ['时间冲突', '课程调整', '误报异地校区', '身体不适'] as const;

const campusFilters = [
  ['', '全部校区'],
  ['淮南校区', '淮南校区'],
  ['合肥校区', '合肥校区'],
  ['线上', '仅看线上'],
] as const;

const viewTabs = [
  { id: 'recommended', label: '推荐可报名' },
  { id: 'all', label: '全部活动' },
  { id: 'mine', label: '我的报名', testID: 'my-activities' },
] as const;
const emptyBrowseFilters = emptyActivityFilters;

function CampusTag({ campus }: { campus: ActivityCampus }) {
  if (!campus) return null;
  const isHefei = campus === '合肥校区';
  const isOnline = campus === '线上';
  const isHuainan = campus === '淮南校区' || campus === '淮南/合肥校区';
  return (
    <Text style={[
      s.campusPill,
      isHefei && s.campusPillHefei,
      isOnline && s.campusPillOnline,
      isHuainan && s.campusPillHuainan,
    ]}>
      {isHefei ? '📍 合肥校区' : isHuainan ? `📍 ${campus}` : campus}
    </Text>
  );
}

/** Returns a scalar verified field, otherwise omits it from the display. */
function textField(activity: Activity, field: string) {
  const value = activity.fields[field];
  return typeof value === 'string' ? value.trim() : '';
}

function restrictionNames(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value.flatMap(row => row && typeof row.name === 'string' && row.name.trim() ? [row.name.trim()] : []).join('、');
}

function hasPublishedRestriction(value: unknown) {
  return value !== undefined && value !== null && value !== '' && value !== 0 && value !== '0';
}

function activityPhase(item: Activity) {
  switch (item.fields.activityPhase) {
    case 'NOT_OPEN': return '待报名';
    case 'ENROLLING': return '报名中';
    case 'UPCOMING': return '待开始';
    case 'ONGOING': return '进行中';
    case 'ENDED': return '已结束';
    default: return '';
  }
}

function timeRange(start: unknown, end: unknown) {
  const from = sourceTime(start);
  const to = sourceTime(end);
  if (from && to) return `${from}-${to}`;
  if (from) return `${from} 起`;
  return to ? `截至 ${to}` : '暂未公布';
}

/** Returns a neutral time label based only on the verified signup window. */
export function enrollmentWindow(item: Activity, now = Date.now()) {
  const start = String(item.fields.enrollStartTime ?? '');
  const end = String(item.fields.enrollEndTime ?? '');
  if (!/^\d{13}$/.test(start) || !/^\d{13}$/.test(end) || Number(end) <= Number(start)) return '';
  if (now < Number(start)) return '未到报名时间';
  return now >= Number(end) ? '报名时段已结束' : '报名时段内 · 资格以平台为准';
}

/** Single unified editorial card for an activity (no double-nested borders). */
export function ActivityCard({ item, open, eligibility }: {
  item: Activity; open: (id: string, allowed?: boolean) => void;
  eligibility?: NonNullable<CampusCard['eligibility']>;
}) {
  const reason = eligibility?.reasons.map(code => ({
    COLLEGE_MISMATCH: '当前活动面向指定学院', MAJOR_MISMATCH: '当前活动面向指定专业',
    GRADE_MISMATCH: '当前活动面向指定年级', PLATFORM_RESTRICTED: '平台判定当前账号不符合条件',
    ALREADY_ENROLLED: '已有参与记录', FULL: '活动名额已满', MATERIAL_REQUIRED: '报名需在平台提交材料',
  } as Record<string, string>)[code]).filter(Boolean).join(' · ');
  const status = eligibility ? activityStatus({ kind: 'ACTIVITY', id: item.id, title: item.name, eligibility,
    activityMode: eligibility.canEnroll ? 'ELIGIBLE' : 'ALL', credits: [] }) : enrollmentWindow(item);
  const published = sourceTime(item.fields.startTime);
  const ends = sourceTime(item.fields.endTime);
  const deadline = sourceTime(item.fields.enrollEndTime);
  const credits = creditLabels(item);
  const rawAddress = textField(item, 'address');
  const campus = detectActivityCampus(item);
  const address = formatCampusLocation(rawAddress, campus);
  const org = textField(item, 'organizationName');
  const enrolled = item.fields.enrollCount ?? item.fields.joinMemberCount;
  const limit = item.fields.peopleLimit;
  const remaining = typeof enrolled === 'number' && Number.isInteger(enrolled) && enrolled >= 0
    && typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? Math.max(0, limit - enrolled) : null;

  return (
    <MotionPressable accessibilityRole="button" onPress={() => open(item.id, eligibility?.canEnroll)} testID={'activity-' + item.id}
      style={[s.card, campus === '合肥校区' && eligibility?.canEnroll && s.cardHefei]} scaleTo={0.985}>
      <Text style={s.cardTitle} numberOfLines={2}>{item.name}</Text>
      <View style={s.cardTop}>
        <View style={s.badgeGroup}>
          {status ? <StatusBadge text={status} warning={!eligibility?.canEnroll} /> : null}
          {!!activityPhase(item) && <StatusBadge text={activityPhase(item)} />}
          {!!textField(item, 'applyLabel') && <StatusBadge text={textField(item, 'cancelLabel') || textField(item, 'applyLabel')} />}
          <CampusTag campus={campus} />
          {credits.map((label, index) => <Text key={index} style={s.creditPill}>{label}</Text>)}
        </View>
        <Icon name="chevron-forward" size={16} color={colors.muted} />
      </View>

      <View style={s.metaBlock}>
        {!!published && <View style={s.metaLine}>
          <Icon name="calendar-outline" size={13} color={colors.muted} />
          <Text style={s.metaText}>{published}{ends ? ' 至 ' + ends : ''}</Text>
        </View>}
        {!!address && <View style={s.metaLine}>
          <Icon name="location-outline" size={13} color={campus === '合肥校区' ? colors.warn : colors.muted} />
          <Text style={[s.metaText, campus === '合肥校区' && s.metaTextHefei]} numberOfLines={1}>{address}</Text>
        </View>}
        {!!org && <View style={s.metaLine}>
          <Icon name="ribbon-outline" size={13} color={colors.muted} />
          <Text style={s.metaText} numberOfLines={1}>主办 · {org}</Text>
        </View>}
        {!!deadline && <View style={s.metaLine}>
          <Icon name="time-outline" size={13} color={colors.muted} />
          <Text style={s.metaText}>报名 · {timeRange(item.fields.enrollStartTime, item.fields.enrollEndTime)}</Text>
        </View>}
        {remaining !== null && <Text style={s.metaText}>已报名 {String(enrolled)} 人 · 剩余 {remaining} 个名额</Text>}
        {campus === '合肥校区' && eligibility?.canEnroll && (
          <Text style={s.campusWarnText}>⚠️ 合肥校区线下活动：淮南校区同学请勿误报（异地无法到场签到）</Text>
        )}
        {!!reason && <Text style={s.reasonText}>{reason}</Text>}
      </View>
    </MotionPressable>
  );
}

// Draft filter edits leave the published activity data and eligibility unchanged.
const BrowseActivityCard = memo(ActivityCard);

/** Render the assistant's evaluated activity, including every published credit category and campus tag. */
export function RecommendedActivityCard({ card, open }: { card: CampusCard; open: () => void }) {
  const eligible = canEnroll(card);
  const campus = detectActivityCampus(card);
  const locationLabel = formatCampusLocation(card.location, campus) || '暂未获取';
  const deadline = card.enrollmentDeadline && sourceTime(Date.parse(card.enrollmentDeadline));
  return <View testID={`assistant-ACTIVITY-${card.id}`}>
    <Panel>
      <View style={s.badgeGroup}>
        <StatusBadge text={activityStatus(card)} warning={!eligible} />
        <CampusTag campus={campus} />
        {creditLabels(card).map((label, index) => <Text key={`${index}-${label}`} style={s.creditPill}>{label}</Text>)}
      </View>
      <Text style={styles.sectionTitle}>{card.title}</Text>
      <View style={s.metaBlock}>
        <Text style={styles.subtitle}>活动时间 · {card.when || '暂未获取'}</Text>
        <Text style={[styles.subtitle, campus === '合肥校区' && s.metaTextHefei]}>地点 · {locationLabel}</Text>
        <Text style={styles.subtitle}>报名截止 · {deadline || '暂未获取'}</Text>
      </View>
      {card.summary && <Text style={[styles.subtitle, campus === '合肥校区' && s.campusWarnText]}>{card.summary}</Text>}
      <Button title={eligible ? (campus === '合肥校区' ? '核对校区并报名（合肥校区）' : '查看详情与报名') : '查看详情'} onPress={open} />
    </Panel>
  </View>;
}

/** Browse activity feeds and view the current member's records and transcript. */
export function ActivitiesScreen({ api, signed, active, authorize, open, openPortal, openScanner, onScrollActivity, myActivitiesRequest,
  scope, activityRevision, bound, activityCache }: {
  api: CampusApi; signed: boolean; active: boolean; authorize: () => void; open: (id: string, allowed?: boolean) => void;
  openPortal: () => void; openScanner: () => void; onScrollActivity?: () => void; myActivitiesRequest?: number;
  scope: unknown; activityRevision: number; bound: RetainedRead<Awaited<ReturnType<CampusApi['integrations']>>>;
  activityCache: RetainedReadCache<Awaited<ReturnType<CampusApi['browseActivities']>>>;
}) {
  const [view, setView] = useState<'recommended' | 'all' | 'mine'>('recommended');
  const [page, setPage] = useState(1);
  const [memberCategory, setMemberCategory] = useState('all');
  const [campusFilter, setCampusFilter] = useState<'' | '淮南校区' | '合肥校区' | '线上'>('');
  const [showScores, setShowScores] = useState(false);
  const [showBrowseFilters, setShowBrowseFilters] = useState(false);
  const [draftFilters, setDraftFilters] = useState(emptyBrowseFilters);
  const [appliedFilters, setAppliedFilters] = useState(emptyBrowseFilters);
  const [filterError, setFilterError] = useState('');
  const [eventState, setEventState] = useState<'all' | 'upcoming' | 'ongoing' | 'ended'>('all');
  useEffect(() => {
    if (myActivitiesRequest) { setView('mine'); setPage(1); }
  }, [myActivitiesRequest]);
  const mine = view === 'mine';
  const connected = bound.state.type === 'ready' && bound.state.data.secondClassroom.status === 'ACTIVE';
  const enabled = signed && active && connected;
  const status = view === 'recommended' ? 'ELIGIBLE' : 'ALL';
  const browse = useRetainedRead(enabled && !mine, activityBrowseKey(activityRevision, status, page, appliedFilters),
    useCallback((signal: AbortSignal) => api.browseActivities({ page, category: '', ...appliedFilters, status }, signal),
      [api, page, appliedFilters, status]), ACTIVITY_REFRESH, scope, activityCache);
  const choices = useRetainedRead(enabled && !mine && showBrowseFilters, 'choices', api.activityChoices, DIRECTORY_REFRESH, scope);
  const own = useRetainedRead(enabled && mine, JSON.stringify([activityRevision, memberCategory, page]),
    useCallback((signal: AbortSignal) => api.myActivities(memberCategory, page, signal),
      [api, memberCategory, page]), ACTIVITY_REFRESH, scope);
  const scores = useRetainedRead(enabled && mine && showScores, 'transcript', api.transcript, DIRECTORY_REFRESH, scope);

  const shown = mine ? own : browse;
  const result = shown.state;
  const refreshing = bound.refreshing || shown.refreshing || (mine ? showScores && scores.refreshing : showBrowseFilters && choices.refreshing);
  function refresh() {
    bound.retry();
    shown.retry();
    if (mine && showScores) scores.retry();
    if (!mine && showBrowseFilters) choices.retry();
  }
  const list = useRef<ScrollView>(null);
  useEffect(() => { list.current?.scrollTo({ y: 0, animated: false }); }, [page, view, appliedFilters]);
  function closeFilters() {
    Keyboard.dismiss();
    setDraftFilters({ ...appliedFilters, search: draftFilters.search });
    setFilterError('');
    setShowBrowseFilters(false);
  }
  useScreenBack(enabled && !mine && showBrowseFilters, closeFilters);
  function applyFilters() {
    Keyboard.dismiss();
    const { start, end } = draftFilters;
    if ((start && !validDay(start)) || (end && !validDay(end)) || (start && end && start > end)) {
      setFilterError('请输入有效的日期范围，结束日期不能早于开始日期。');
      return;
    }
    const next = { ...draftFilters, search: draftFilters.search.trim(), organization: draftFilters.organization.trim() };
    setDraftFilters(next);
    setAppliedFilters(next);
    setFilterError('');
    setShowBrowseFilters(false);
    setPage(1);
  }
  function clearFilters() {
    Keyboard.dismiss();
    setDraftFilters(emptyBrowseFilters);
    setAppliedFilters(emptyBrowseFilters);
    setCampusFilter('');
    setEventState('all');
    setPage(1);
    setFilterError('');
    setShowBrowseFilters(false);
  }
  const advancedCount = Object.entries(appliedFilters).filter(([key, value]) => key !== 'search' && value).length;
  const filteredBrowseItems = browse.state.type === 'ready'
    ? browse.state.data.items.filter(({ activity }) => {
        if (view === 'all' && eventState !== 'all') {
          const start = Number(activity.fields.startTime);
          const end = Number(activity.fields.endTime);
          if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) return false;
          const now = Date.now();
          if ((now < start ? 'upcoming' : now < end ? 'ongoing' : 'ended') !== eventState) return false;
        }
        if (!campusFilter) return true;
        const detected = detectActivityCampus(activity);
        if (campusFilter === '线上') return detected === '线上';
        return detected === campusFilter || detected === '淮南/合肥校区' || detected === '线上';
      })
    : [];
  const hasNext = mine
    ? own.state.type === 'ready' && page * own.state.data.pageSize < own.state.data.total
    : browse.state.type === 'ready' && browse.state.data.hasNext;

  return <View style={styles.root} testID="activities-screen">
    <View style={s.headerRow}>
      <View style={s.headerCopy}>
        <Text accessibilityRole="header" style={styles.title}>二课活动</Text>
      </View>
      {signed && <IconButton label="刷新二课活动" name="refresh-outline" onPress={refresh} disabled={refreshing} testID="second-refresh" />}
    </View>
    <View style={s.quickActions}>
      <View style={s.quickAction}><Button title="扫码" icon="qr-code-outline" quiet onPress={openScanner} testID="second-open-scanner" /></View>
      <View style={s.quickAction}><Button title="官方平台" icon="globe-outline" quiet onPress={openPortal} testID="second-open-portal" /></View>
    </View>

    <ScrollView ref={list} contentContainerStyle={[styles.content, { paddingBottom: 80 }]} onScrollBeginDrag={onScrollActivity} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
      refreshControl={signed ? <RefreshControl refreshing={refreshing} onRefresh={refresh} /> : undefined}>
      <SegmentedTabs items={viewTabs} value={view} onChange={next => { if (next !== view) { setView(next); setPage(1); } }} />

      {!signed ? <StatusBox title="登录后查看二课活动" action={{ title: '前往登录', run: authorize }} />
        : bound.state.type === 'loading' ? <StatusBox title="检查二课授权" busy />
        : bound.state.type === 'error' ? <ReadError error={bound.state.message} retry={bound.retry} />
        : !connected ? <StatusBox title="请连接第二课堂" action={{ title: '前往二课登录', run: authorize }} />
        : <>
        {(shown.refreshError || bound.refreshError || (mine && showScores && scores.refreshError)
          || (!mine && showBrowseFilters && choices.refreshError)) && <Text style={styles.subtitle}>暂未刷新，仍显示上次读取的数据。</Text>}
        {mine ? <>
          <View style={s.transcript}>
            <MotionPressable style={s.transcriptHeader} onPress={() => setShowScores(value => !value)}
              accessibilityRole="button" accessibilityState={{ expanded: showScores }} testID="activity-transcript">
              <View style={s.transcriptIcon}><Icon name="stats-chart-outline" size={19} color={colors.forest} /></View>
              <Text style={s.transcriptTitle}>二课成绩单</Text>
              <Text style={s.transcriptToggle}>{showScores ? '收起' : '查看'}</Text>
              <Icon name={showScores ? 'chevron-up' : 'chevron-down'} size={16} color={colors.forest} />
            </MotionPressable>
            {showScores && <View style={s.transcriptBody}>
              {scores.state.type === 'loading' && <StatusBox title="读取成绩单" busy />}
              {scores.state.type === 'error' && <ReadError error={scores.state.message} retry={scores.retry} />}
              {scores.state.type === 'ready' && (scores.state.data.list.length ? <>
                <View style={s.scoreRow}>
                  <Text style={s.scoreNameHeading}>类别</Text>
                  <Text style={s.scoreHeading}>积分</Text>
                  <Text style={s.scoreHeading}>学时</Text>
                </View>
                {scores.state.data.list.map((row, i) => <View key={i} style={[s.scoreRow, s.scoreDataRow]}>
                  <Text style={s.scoreName}>{row.classifyName ?? row.name ?? '类别未提供'}</Text>
                  <Text style={s.scoreValue}>{row.rtScore?.status === 'PARSED' ? row.rtScore.value ?? '—' : '—'}</Text>
                  <Text style={s.scoreValue}>{row.rtHours?.status === 'PARSED' ? row.rtHours.value ?? '—' : '—'}</Text>
                </View>)}
              </> : <Text style={styles.subtitle}>平台暂无成绩单记录</Text>)}
            </View>}
          </View>
          <View style={s.filterStrip}>
            <Text accessibilityRole="header" style={s.recordsTitle}>报名记录</Text>
            <View style={s.personalFilters}>
              {personalFilters.map(([id, label]) => <MotionPressable key={id} accessibilityRole="button"
                accessibilityState={{ selected: memberCategory === id }}
                style={[s.personalFilter, memberCategory === id && s.personalFilterActive]}
                onPress={() => { setMemberCategory(id); setPage(1); }}>
                <Text style={[s.personalFilterText, memberCategory === id && s.personalFilterTextActive]}>{label}</Text>
              </MotionPressable>)}
            </View>
          </View>
        </> : <View testID="activity-filters" style={s.filterStrip}>
          <View style={c.row}>
            <Field style={{ flex: 1, minWidth: 96 }} value={draftFilters.search} placeholder="搜索活动" accessibilityLabel="活动关键词"
              maxLength={80} returnKeyType="search" onSubmitEditing={applyFilters}
              onChangeText={search => setDraftFilters(old => ({ ...old, search }))} />
            <IconButton label="搜索活动" name="search-outline" onPress={applyFilters} />
            <Chip text={showBrowseFilters ? '收起' : advancedCount ? '筛选 · ' + advancedCount : '筛选'}
              selected={showBrowseFilters || advancedCount > 0}
              onPress={showBrowseFilters ? closeFilters : () => setShowBrowseFilters(true)} />
          </View>
          {!showBrowseFilters && (!!appliedFilters.search || advancedCount > 0 || !!campusFilter || (view === 'all' && eventState !== 'all')) &&
            <View style={c.row}>
              {!!appliedFilters.search && <Text style={[styles.subtitle, { flexShrink: 1 }]}>关键词 · {appliedFilters.search}</Text>}
              <Chip text="清空筛选" onPress={clearFilters} />
            </View>}
          {showBrowseFilters && <Panel>
            <Field value={draftFilters.organization} placeholder="主办组织" accessibilityLabel="主办组织" maxLength={80}
              onChangeText={organization => setDraftFilters(old => ({ ...old, organization }))} />
            <View style={c.row}>
              {[1, 7].map(days => <Chip key={days} text={days === 1 ? '今天' : '未来 7 天'} onPress={() => {
                const start = campusDay();
                setDraftFilters(old => ({ ...old, start, end: shiftDay(start, days - 1) }));
                setFilterError('');
              }} />)}
            </View>
            <CalendarField label="开始日期" value={draftFilters.start} onChange={start => setDraftFilters(old => ({ ...old, start }))} />
            <CalendarField label="结束日期" value={draftFilters.end} fallback={draftFilters.start}
              onChange={end => setDraftFilters(old => ({ ...old, end }))} />
            {choices.state.type === 'ready' && <>
              <Text style={s.filterLabel}>平台排序</Text>
              <ScrollView horizontal contentContainerStyle={s.filterScroll} showsHorizontalScrollIndicator={false}>
                {choices.state.data.sortArray.map(item => <Chip key={item.id} text={item.name} selected={draftFilters.sortType === item.id}
                  onPress={() => setDraftFilters(old => ({ ...old, sortType: old.sortType === item.id ? '' : item.id }))} />)}
              </ScrollView>
              <Text style={s.filterLabel}>活动分类</Text>
              <ScrollView horizontal contentContainerStyle={s.filterScroll} showsHorizontalScrollIndicator={false}>
                {choices.state.data.filterArray.map(item => <Chip key={item.id} text={item.name} selected={draftFilters.categoryId === item.id}
                  onPress={() => setDraftFilters(old => ({ ...old, categoryId: old.categoryId === item.id ? '' : item.id }))} />)}
              </ScrollView>
            </>}
            {choices.state.type === 'error' && <Text style={styles.subtitle}>平台分类和排序暂不可用。</Text>}
            {!!filterError && <Text style={s.reasonText}>{filterError}</Text>}
            <View style={c.row}>
              <Chip text="应用筛选" selected onPress={applyFilters} />
              <Chip text="清空" onPress={clearFilters} />
            </View>
          </Panel>}
          <Text style={s.filterLabel}>{view === 'all' ? '本页筛选 · 地点与状态' : '本页筛选 · 地点'}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterScroll}>
            {campusFilters.map(([id, label]) => (
              <Chip key={id || 'all'} text={label} selected={campusFilter === id}
                onPress={() => setCampusFilter(id)} />
            ))}
          </ScrollView>
          {view === 'all' && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterScroll}>
            {([['all', '全部状态'], ['upcoming', '待开始'], ['ongoing', '进行中'], ['ended', '已结束']] as const).map(([id, label]) =>
              <Chip key={id} text={label} selected={eventState === id} onPress={() => setEventState(id)} />)}
          </ScrollView>}
        </View>}
        <>
          {result.type === 'loading' && <StatusBox title="读取活动" busy />}
          {result.type === 'error' && <StatusBox title="活动暂时不可用" action={{ title: '重试', run: refresh }}>
            <Text style={styles.subtitle}>{result.message}</Text><Chip text="重新授权二课" onPress={authorize} />
          </StatusBox>}
          {mine && own.state.type === 'ready' && (own.state.data.list.length ? own.state.data.list.map(item =>
            <ActivityCard key={item.id} item={item} open={id => open(id)} />) : <StatusBox title="当前没有报名记录" />)}
          {!mine && browse.state.type === 'ready' && <>
              {browse.state.data.query.issues.some(issue => issue !== 'PAGE_LIMIT') &&
                <Text style={styles.subtitle}>部分活动的资格或详情暂未核实。</Text>}
              {filteredBrowseItems.length ? filteredBrowseItems.map(({ activity, eligibility }) =>
                <BrowseActivityCard key={activity.id} item={activity} eligibility={eligibility} open={open} />)
                : <StatusBox title={hasNext ? '本页暂无匹配活动，可调整筛选或查看下一页' : '当前筛选下暂无匹配活动'} />}
            </>}
          {result.type === 'ready' && <View style={s.pagination}>
            {page > 1 ? <Chip text="上一页" onPress={() => setPage(page - 1)} /> : <View />}
            <Text style={s.pageLabel}>第 {page} 页</Text>
            {hasNext ? <Chip text="下一页" onPress={() => setPage(page + 1)} /> : <View />}
          </View>}
        </>
      </>}
    </ScrollView>
  </View>;
}

/** Display official activity details and the caller's optional participation state. */
export function ActivityDetail({ api, id, back, allowEnrollment, openPortal, onParticipationChanged, active, scope, activityRevision }: {
  api: CampusApi; id: string; back: () => void; allowEnrollment?: boolean; openPortal: () => void; onParticipationChanged: () => void;
  active: boolean; scope: unknown; activityRevision: number;
}) {
  const detailRead = useCallback((signal: AbortSignal) => api.activity(id, signal), [api, id]);
  const detail = useRetainedRead(active, id, detailRead, ACTIVITY_REFRESH, scope);
  const { state, retry } = detail;
  const [mine, setMine] = useState(false);
  const [section, setSection] = useState<'notices' | 'materials'>();
  const readSection = useCallback((signal: AbortSignal) => api.activitySection(id, section ?? 'notices', signal),
    [api, id, section]);
  const supplemental = useRetainedRead(active && section !== undefined, section ?? 'notices',
    readSection, ACTIVITY_REFRESH, scope);
  const memberRead = useCallback((signal: AbortSignal) => readActivityParticipation(api, id, signal), [api, id]);
  const member = useRetainedRead(active, String(activityRevision), memberRead, ACTIVITY_REFRESH, scope);
  const refreshing = detail.refreshing || member.refreshing || supplemental.refreshing;
  function refreshDetail() {
    retry();
    member.retry();
    if (section) supplemental.retry();
  }
  const submitting = useRef(false);
  const cancelling = useRef(false);
  const [enrollment, setEnrollment] = useState('');
  const [enrollmentSubmission, setEnrollmentSubmission] = useState<'ACKNOWLEDGED' | 'UNKNOWN'>();
  const [blocked, setBlocked] = useState(false);
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelFeedback, setCancelFeedback] = useState('');
  const [cancelBlocked, setCancelBlocked] = useState(false);
  const [cancelSubmission, setCancelSubmission] = useState<'ACKNOWLEDGED' | 'UNKNOWN'>();
  const participation = member.state.type === 'ready' ? member.state.data : undefined;
  const participantRecord = participation?.kind === 'enrolled' ? participation.record : undefined;
  const current = participationState(participation);
  const action = participationAction(current.action, enrollmentSubmission, cancelSubmission, allowEnrollment);
  const showEnrollment = action === 'enroll';

  /** Read current conditions, then ask for an explicit tap; no school write occurs during preflight. */
  async function prepareEnrollment() {
    if (submitting.current || blocked || !showEnrollment) return;
    submitting.current = true;
    setBlocked(true);
    try {
      const preflight = await api.enrollmentPreflight(id);
      const actCampus = detectActivityCampus(preflight.activity);
      const alertTitle = actCampus === '合肥校区'
        ? '确认报名（合肥校区线下活动）'
        : actCampus === '淮南校区'
        ? '确认报名（淮南校区线下活动）'
        : '确认报名';
      Alert.alert(alertTitle, `${preflight.activity.name}\n${preflight.notice}`, [
        { text: '暂不报名', style: 'cancel', onPress: () => { submitting.current = false; setBlocked(false); } },
        { text: '确认提交报名', onPress: () => { void submitEnrollment(preflight.requestId); } },
      ], { cancelable: false });
    } catch (error) {
      setEnrollment(errorMessage(error)); submitting.current = false; setBlocked(false);
    }
  }

  /** Submit the preflight requestId once; every attempted write remains blocked until state is reviewed. */
  async function submitEnrollment(requestId: string) {
    try {
      const result = await api.enrollActivity(id, requestId);
      setEnrollmentSubmission(result.submission);
      setEnrollment(enrollmentMessage(result));
      setMine(true);
    } catch (error) {
      setEnrollmentSubmission('UNKNOWN');
      setEnrollment(`${errorMessage(error)} 若请求已发出，报名结果可能待核实，请查询参与状态，勿重复提交。`);
    } finally { submitting.current = false; onParticipationChanged(); }
  }

  /** Ask explicit confirmation before submitting one cancellation application with a non-blank reason. */
  function prepareCancellation() {
    if (cancelling.current || cancelBlocked || action !== 'cancel') return;
    const reason = cancelReason.trim();
    if (!reason) {
      setCancelFeedback('请先选择或输入取消报名的具体原因。');
      return;
    }
    const activityTitle = state.type === 'ready' ? state.data.name : `活动 #${id}`;
    Alert.alert(
      '确认提交取消报名申请',
      `${activityTitle}\n取消原因：${reason}\n\n提交后仅代表平台受理取消申请，仍需主办方审核通过才算取消完成，期间请勿重复提交。`,
      [
        { text: '暂不取消', style: 'cancel' },
        {
          text: '确认提交取消申请',
          style: 'destructive',
          onPress: () => { void submitCancellation(reason); },
        },
      ],
      { cancelable: false },
    );
  }

  /** Submit cancellation application once using a fresh idempotency UUID and refresh participation state. */
  async function submitCancellation(reason: string) {
    if (cancelling.current || cancelBlocked) return;
    cancelling.current = true;
    setCancelBlocked(true);
    setCancelFeedback('');
    try {
      const result = await api.cancelActivity(id, newRequestUuid(), reason);
      setCancelSubmission(result.submission);
      setCancelFeedback(cancellationMessage(result));
      setShowCancelForm(false);
      setMine(true);
    } catch (error) {
      setCancelSubmission('UNKNOWN');
      setShowCancelForm(false);
      setCancelFeedback(`${errorMessage(error)} 请刷新本人参与状态，核实平台是否已受理。`);
    } finally {
      cancelling.current = false;
      onParticipationChanged();
    }
  }

  return <ScrollView style={styles.root} contentContainerStyle={styles.content} testID="activity-detail" showsVerticalScrollIndicator={false}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshDetail} />}>
    <View style={s.detailHeader}>
      <IconButton label="返回" name="arrow-back" onPress={back} />
      <Text style={styles.sectionTitle}>活动详情</Text>
      <IconButton label="刷新活动详情" name="refresh-outline" onPress={refreshDetail} disabled={refreshing} />
    </View>
    {(detail.refreshError || member.refreshError || supplemental.refreshError) &&
      <Text style={styles.subtitle}>暂未刷新，仍显示上次读取的数据。</Text>}
    {state.type === 'loading' && <StatusBox title="读取活动详情" busy />}
    {state.type === 'error' && <ReadError error={state.message} retry={retry} />}
    {state.type === 'ready' && (() => {
      const detailCampus = detectActivityCampus(state.data);
      const rawAddr = textField(state.data, 'address');
      return <>
      <Panel>
          <Text style={s.detailTitle}>{state.data.name}</Text>
        <View style={s.badgeGroup}>
          {!!activityPhase(state.data) && <StatusBadge text={activityPhase(state.data)} />}
          {enrollmentWindow(state.data) ? <StatusBadge text={enrollmentWindow(state.data)} /> : null}
          <CampusTag campus={detailCampus} />
          {creditLabels(state.data).map((label, index) => <Text key={`${index}-${label}`} style={s.creditPill}>{label}</Text>)}
        </View>
        {[['所属校区', detailCampus === '校区未注明' ? '未明确标注（请结合主办单位核实）' : detailCampus ?? '暂未注明'],
          ['活动时间', timeRange(state.data.fields.startTime, state.data.fields.endTime)],
          ['报名时间', timeRange(state.data.fields.enrollStartTime, state.data.fields.enrollEndTime)],
          ['地点', formatCampusLocation(rawAddr, detailCampus)], ['主办', textField(state.data, 'organizationName')],
          ['年级限制', restrictionNames(state.data.fields.gradeList)], ['学院限制', restrictionNames(state.data.fields.collegeList)],
          ['组织限制', restrictionNames(state.data.fields.organizationList)],
          ['诚信分要求', typeof state.data.fields.honestLimit === 'number' && state.data.fields.honestLimit > 0
            ? String(state.data.fields.honestLimit) : textField(state.data, 'honestLimit')],
          ['性别限制', hasPublishedRestriction(state.data.fields.genderLimit) ? '请在官方平台核对' : ''],
          ['签到方式', state.data.fields.signWay == null ? '' : '请在官方活动页查看']].map(([label, value]) =>
          value ? <InfoRow key={label} label={label} value={value} /> : null)}
        {typeof state.data.fields.enrollCount === 'number' && Number.isInteger(state.data.fields.enrollCount)
          && state.data.fields.enrollCount >= 0 && <InfoRow label="报名人数" value={String(state.data.fields.enrollCount)} />}
        {typeof state.data.fields.peopleLimit === 'number' && Number.isInteger(state.data.fields.peopleLimit)
          && state.data.fields.peopleLimit > 0 && <InfoRow label="人数上限" value={String(state.data.fields.peopleLimit)} />}
        {state.data.introduce ? <View style={s.introBlock}>
          <Text style={c.label}>活动简介</Text>
          <Text selectable style={s.introBody}>{state.data.introduce.replace(/<[^>]+>/g, ' ').trim()}</Text>
        </View> : null}
      </Panel>
      <View style={c.row}>
        <Chip text="活动通知" selected={section === 'notices'} onPress={() => setSection(section === 'notices' ? undefined : 'notices')} />
        <Chip text="报名材料" selected={section === 'materials'} onPress={() => setSection(section === 'materials' ? undefined : 'materials')} />
      </View>
      {section && supplemental.state.type === 'loading' && <StatusBox title="读取活动补充信息" busy />}
      {section && supplemental.state.type === 'error' && <ReadError error={supplemental.state.message} retry={supplemental.retry} />}
      {section && supplemental.state.type === 'ready' && supplemental.state.data.section === section && <Panel>
        {supplemental.state.data.items.length === 0 && <Text style={styles.subtitle}>平台暂未返回记录。</Text>}
        {supplemental.state.data.items.map((item, index) => {
          const label = section === 'materials' ? item.filedName : item.title ?? item.name;
          const content = section === 'notices' ? item.content : null;
          if (typeof label !== 'string' && typeof content !== 'string') return null;
          return <View key={index} style={s.introBlock}>
            {typeof label === 'string' && <Text style={c.label}>{label}{section === 'materials'
              && (item.isRequired === 1 || item.isRequired === '1' || item.isRequired === true) ? ' · 必填' : ''}</Text>}
            {typeof content === 'string' && <Text style={s.introBody}>{content.replace(/<[^>]+>/g, ' ').trim()}</Text>}
          </View>;
        })}
        {section === 'materials' && supplemental.state.data.total > 0 && <Button title="在官方平台填写和上传材料" quiet onPress={openPortal} />}
      </Panel>}
      {showEnrollment && detailCampus === '合肥校区' && (
        <StatusBox title="⚠️ 合肥校区线下活动提醒">
          我校分为淮南、合肥两个异地校区，二课系统不会自动拦截跨校区报名。若你在淮南校区将无法到场签到，请务必确认你在合肥校区后再报名！
        </StatusBox>
      )}
      {showEnrollment && detailCampus === '淮南校区' && (
        <StatusBox title="📍 淮南校区线下活动提醒">
          本活动线下地点位于淮南校区，合肥校区同学请注意异地距离，避免误报。
        </StatusBox>
      )}
      {showEnrollment && detailCampus === '校区未注明' && (
        <StatusBox title="📍 校区位置待核实">
          该活动地点未明确写明淮南或合肥校区，报名前请结合主办单位确认校区位置，避免异地误报。
        </StatusBox>
      )}
      {allowEnrollment === false && action === 'none' && current.action === 'enroll' &&
        <StatusBox title="当前活动无法报名">请查看活动要求和个人参与记录。</StatusBox>}
      <Button title={mine ? '刷新本人参与状态' : '查看本人参与状态'} quiet onPress={() => mine ? member.retry() : setMine(true)} />
      {showEnrollment ? <Button title={allowEnrollment ? (detailCampus === '合肥校区' ? '确认在合肥校区 · 立即报名' : '立即报名') : '核验报名条件'} disabled={blocked}
        onPress={() => { void prepareEnrollment(); }} testID="activity-enroll" /> : action === 'cancel' ? <Button
        title={showCancelForm ? '收起取消报名申请' : '申请取消报名'}
        quiet
        disabled={cancelBlocked}
        onPress={() => { setShowCancelForm(prev => !prev); setCancelFeedback(''); }}
        testID="activity-toggle-cancel"
      /> : null}
      {action === 'cancel' && showCancelForm && (
        <Panel>
          <Text style={c.label}>申请取消报名（提交后需主办方审核，不代表立即取消完成）</Text>
          <View style={c.row}>
            {cancelReasonPresets.map(preset => (
              <Chip key={preset} text={preset} selected={cancelReason === preset}
                onPress={() => { setCancelReason(preset); setCancelFeedback(''); }} />
            ))}
          </View>
          <TextInput
            testID="activity-cancel-reason"
            value={cancelReason}
            onChangeText={text => { setCancelReason(text); if (cancelFeedback) setCancelFeedback(''); }}
            placeholder="请输入取消原因（如：上课时间冲突 / 误报异地校区）"
            placeholderTextColor={colors.muted}
            maxLength={200}
            multiline
            style={s.cancelInput}
          />
          <Button title="提交取消申请" disabled={cancelBlocked || !cancelReason.trim()}
            onPress={prepareCancellation} testID="activity-submit-cancel" />
        </Panel>
      )}
      {enrollment ? <StatusBox title="报名状态">{enrollment}</StatusBox> : null}
      {cancelFeedback ? <StatusBox title="取消申请状态">{cancelFeedback}</StatusBox> : null}
      {member.state.type === 'loading' && <StatusBox title="核对本人报名记录" busy />}
      {member.state.type === 'error' && <ReadError error={member.state.message} retry={member.retry} />}
      {mine && participation && <Panel>
        <Text style={c.label}>本人参与记录</Text>
        <InfoRow label="报名状态" value={cancelSubmission === 'ACKNOWLEDGED' ? '取消申请已受理 · 等待平台审核'
          : cancelSubmission === 'UNKNOWN' ? '取消申请结果待核实'
          : enrollmentSubmission === 'ACKNOWLEDGED' && participation.kind === 'not-enrolled' ? '报名请求已受理 · 等待平台更新'
          : enrollmentSubmission === 'UNKNOWN' && participation.kind === 'not-enrolled' ? '报名结果待核实' : current.label} />
        {participantRecord && [['报名审核备注', participantRecord.applyRejectReason], ['取消审核备注', participantRecord.cancelAuditRemark],
          ['签到次数', participantRecord.signInCount], ['签退次数', participantRecord.signOutCount],
          ['已发放学时', participantRecord.grantHours]].map(([label, value]) =>
          (typeof value === 'number' || (typeof value === 'string' && value.trim())) ? <InfoRow key={String(label)} label={String(label)} value={String(value)} /> : null)}
      </Panel>}
      <Button title="打开第二课堂网页" icon="open-outline" quiet onPress={openPortal} />
      </>;
    })()}
  </ScrollView>;
}

const s = StyleSheet.create({
  headerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10, gap: 12,
  },
  headerCopy: { flex: 1, gap: 2 },
  quickActions: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingBottom: 4 },
  quickAction: { flex: 1, minWidth: 0 },
  filterStrip: { gap: 6 },
  filterLabel: { fontSize: 11.5, fontWeight: '700', color: colors.muted, letterSpacing: 0.3 },
  filterScroll: { gap: 8, paddingVertical: 2 },
  card: {
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    borderRadius: 20, padding: 16, gap: 10,
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  cardHefei: { borderColor: '#F2C58A', backgroundColor: '#FFFDF8' },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flex: 1 },
  campusPill: {
    color: colors.inkSoft, backgroundColor: colors.stone,
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: 11,
    fontSize: 11.5, fontWeight: '700',
  },
  campusPillHefei: { color: '#B45309', backgroundColor: '#FEF3C7' },
  campusPillOnline: { color: colors.teal, backgroundColor: colors.mint },
  campusPillHuainan: { color: colors.slateBlue, backgroundColor: colors.slateBlueSoft },
  creditPill: {
    color: colors.forest, backgroundColor: colors.soft,
    paddingHorizontal: 9, paddingVertical: 3.5, borderRadius: 12,
    fontSize: 11.5, fontWeight: '700',
  },
  cardTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink },
  metaBlock: { gap: 5 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: colors.muted },
  metaTextHefei: { color: '#B45309', fontWeight: '700' },
  campusWarnText: { fontSize: 12, lineHeight: 18, color: '#B45309', marginTop: 2, fontWeight: '700' },
  reasonText: { fontSize: 12, lineHeight: 18, color: colors.warn, marginTop: 2, fontWeight: '600' },
  transcript: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line },
  transcriptHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 58, paddingHorizontal: 12, paddingVertical: 8 },
  transcriptIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  transcriptTitle: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
  transcriptToggle: { color: colors.forest, fontSize: 12, fontWeight: '700' },
  transcriptBody: { paddingHorizontal: 12, paddingBottom: 8 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 4 },
  scoreDataRow: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  scoreNameHeading: { flex: 1, color: colors.muted, fontSize: 12, fontWeight: '600' },
  scoreHeading: { flex: 0.38, textAlign: 'right', color: colors.muted, fontSize: 12, fontWeight: '600' },
  scoreName: { flex: 1, color: colors.ink, fontSize: 13, fontWeight: '600' },
  scoreValue: { flex: 0.38, textAlign: 'right', color: colors.inkSoft, fontSize: 13, fontVariant: ['tabular-nums'] },
  recordsTitle: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  personalFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  personalFilter: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 9, borderRadius: 10 },
  personalFilterActive: { backgroundColor: colors.soft },
  personalFilterText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  personalFilterTextActive: { color: colors.forestDeep, fontWeight: '800' },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 },
  pageLabel: { fontSize: 12.5, color: colors.muted, fontWeight: '600', fontVariant: ['tabular-nums'] },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8 },
  detailTitle: { fontSize: 22, lineHeight: 30, fontWeight: '800', color: colors.ink },
  cancelInput: {
    minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.lineStrong,
    backgroundColor: colors.paper, paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, color: colors.ink,
  },
  introBlock: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: 6 },
  introBody: { fontSize: 14, lineHeight: 22, color: colors.inkSoft },
});
