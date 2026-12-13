import { useCallback, useState, type ReactNode } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { freePair } from './classroomPeriods';
import { TimePickerModal } from './CalendarField';
import type { CampusApi } from './api';
import { c, campusDay, Chip, Field, LinkCard, Panel, ReadError, shiftDay, sourceTime, useCampusRead } from './campusUi';
import type { CampusCard, DailyClassroom, PlanGroup, PlanSection } from './contracts';
import { openLink } from './DetailScreen';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
import { ClassroomGrid, ClassroomLegend, periodTime } from './ClassroomGrid';
import { DIRECTORY_REFRESH, useRetainedRead } from './useRetainedRead';

type Props = { api: CampusApi; back: () => void };

/** Clean editorial header for secondary campus pages (avoids oversized double-padded titles). */
function Page({ title, subtitle, back, action, children }: { title: string; subtitle?: string; back: () => void; action?: ReactNode; children: ReactNode }) {
  return <View style={styles.root}>
    <View style={rooms.pageHeader}>
      <IconButton name="arrow-back" label="返回" onPress={back} />
      <View style={c.grow}>
        <Text accessibilityRole="header" style={rooms.pageTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={rooms.pageSub} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {action}
    </View>
    {children}
  </View>;
}

/** Shows confirmed campus guides while delegating external navigation to the existing URL validator. */
export function CampusServices({ api, back, active }: Props & { active: boolean }) {
  const { state, retry, refreshing, refreshError } = useRetainedRead(active, 'campus-services', api.services, DIRECTORY_REFRESH, api);
  return <Page title="校园服务" subtitle="官方平台直达与常用指南" back={back}
    action={<IconButton label="刷新校园服务" name="refresh-outline" onPress={retry} disabled={refreshing} />}>
    <ScrollView contentContainerStyle={styles.content} testID="campus-services" showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={retry} />}>
      {state.type === 'loading' && <StatusBox title="正在读取校园服务" busy />}
      {state.type === 'error' && <ReadError error={state.message} retry={retry} />}
      {!!refreshError && <Text style={styles.subtitle}>暂未刷新，仍显示上次读取的数据。</Text>}
      {state.type === 'ready' && (state.data.length ? state.data.map(entry =>
        <LinkCard key={entry.id} icon="compass-outline" title={entry.title} meta={entry.summary} testID={'service-' + entry.id}
          onPress={() => { void openLink(entry.officialUrl, true); }} />) : <StatusBox title="暂无校园服务入口" />)}
    </ScrollView>
  </Page>;
}

type BuildingChoice = { id: string; name: string; campus: string };

/** Groups the authenticated school directory by campus and opens a selected building. */
export function ClassroomDirectory({ api, signed, authorize, open, back }: Props & {
  signed: boolean; authorize: () => void; open: (building: BuildingChoice) => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.campuses(signal), [api]);
  const directory = useCampusRead(signed, load);
  const sites = directory.state.type === 'ready' ? directory.state.data.filter(site => site.buildings.length) : [];
  return <Page title="空教室查询" subtitle="选择校区与教学楼查看实时排课" back={back}>
    <ScrollView testID="classroom-directory" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {!signed && <StatusBox title="登录并连接教务后可查看" action={{ title: '前往登录', run: authorize }} />}
      {signed && directory.state.type === 'loading' && <StatusBox title="正在读取教学楼" busy />}
      {signed && directory.state.type === 'error' && <ReadError error={directory.state.message} retry={directory.retry} />}
      {directory.state.type === 'ready' && !sites.length && <StatusBox title="教务未返回教学楼" />}
      {sites.map(site => <Panel key={site.name}>
        <Text style={styles.sectionTitle} accessibilityRole="header">{site.name}</Text>
        {site.buildings.map((building, index) => <Pressable key={building.id} accessibilityRole="button"
          testID={`building-${building.id}`} onPress={() => open({ ...building, campus: site.name })}
          style={({ pressed }) => [rooms.building, index > 0 && rooms.divider, pressed && styles.dim]}>
          <View style={rooms.buildingIcon}><Icon name="business-outline" size={17} color={colors.forest} /></View>
          <Text style={[c.label, c.grow]}>{building.name}</Text>
          <Icon name="chevron-forward" color={colors.muted} size={15} />
        </Pressable>)}
      </Panel>)}
    </ScrollView>
  </Page>;
}

/** Formats known floor metadata and leaves absent metadata unlabeled. */
function floorLabel(floor: string | null | undefined) {
  if (!floor) return '';
  if (/^-\d+$/.test(floor)) return '地下' + floor.slice(1) + '层';
  return /^\d+$/.test(floor) ? floor + '楼' : floor;
}

/** Renders the school period states for one building/day, with floor and period filters. */
export function ClassroomBrowser({ api, building, back }: Props & { building: BuildingChoice }) {
  const [day, setDay] = useState(campusDay());
  const [showFilters, setShowFilters] = useState(false);
  const [showAllRooms, setShowAllRooms] = useState(false);
  const [floor, setFloor] = useState<string | null>(null);
  const [unit, setUnit] = useState<number | null>(null);
  const [minimum, setMinimum] = useState('');
  const [pickingDate, setPickingDate] = useState(false);
  const load = useCallback((signal: AbortSignal) => api.classrooms(building.id, day, signal), [api, building.id, day]);
  const remote = useCampusRead(true, load);
  const data = remote.state.type === 'ready' ? remote.state.data : null;
  const result = data && (!data.date || data.date === day) && (!data.buildingId || data.buildingId === building.id) ? data : null;
  const allRooms = result ? [...result.rooms, ...result.unknownRooms] : [];
  const floors = [...new Set(allRooms.flatMap(row => row.room.floor == null ? [] : [row.room.floor]))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const filtered = allRooms.filter(row => (!floor || row.room.floor === floor)
    && (!minimum || (row.room.capacity != null && row.room.capacity >= Number(minimum)))
    && (!unit || freePair(row, unit)));

  /** Reset pagination on a new date. */
  function changeDay(next: string) {
    setDay(next);
    setPickingDate(false);
    setShowAllRooms(false);
  }

  /** Shows original school fields and a full 12-period grid. */
  function roomItem({ item }: { item: DailyClassroom }) {
    const slots = item.units ?? item.freeUnits.map(slot => ({ ...slot, status: 'AVAILABLE' as const }));
    return <Panel>
      <View style={rooms.roomHeader}>
        <Text style={styles.sectionTitle}>{item.room.name}</Text>
        <Text style={rooms.roomMeta}>{[building.campus, floorLabel(item.room.floor),
          item.room.capacity != null ? `${item.room.capacity} 座` : null].filter(Boolean).join(' · ')}</Text>
      </View>
      {unit && <Text style={rooms.freePair}>第 {unit}-{unit + 1} 节均未排课</Text>}
      <ClassroomGrid slots={slots} current={unit} />
    </Panel>;
  }

  return <Page title={building.name} subtitle={`${building.campus} · 空教室排课`} back={back}>
    <FlatList testID="classroom-browser" data={showAllRooms ? filtered : filtered.slice(0, 3)} keyExtractor={row => day + '-' + row.room.id}
      contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
      renderItem={roomItem} initialNumToRender={3} maxToRenderPerBatch={6}
      refreshing={remote.state.type === 'loading'} onRefresh={remote.retry}
      ListFooterComponent={filtered.length > 3 ? <Button quiet
        title={showAllRooms ? '收起其余教室' : `查看剩余 ${filtered.length - 3} 间教室`}
        onPress={() => setShowAllRooms(value => !value)} /> : null}
      ListHeaderComponent={<View style={c.column}>
        <Panel>
          <Pressable accessibilityRole="button" accessibilityLabel="选择查询日期" style={rooms.dateButton} onPress={() => setPickingDate(true)}>
            <Icon name="calendar-outline" size={21} color={colors.forest} />
            <Text style={[c.label, c.grow]}>查询日期　{day}</Text>
            <Icon name="chevron-down" size={16} color={colors.forest} />
          </Pressable>
          <View style={c.row}>
            {['今天', '明天', '后天'].map((label, offset) => {
              const date = shiftDay(campusDay(), offset);
              return <Chip key={date} text={label} selected={day === date} onPress={() => changeDay(date)} />;
            })}
          </View>
          <Text style={c.label}>未排课节次</Text>
          <View style={c.row}>
            {[null, 1, 3, 5, 7, 9, 11].map(first =>
              <Chip key={first ?? 'all'} text={first ? first + '-' + (first + 1) : '全部'} selected={unit === first}
                onPress={() => { setUnit(first); setShowAllRooms(false); }} />)}
          </View>
        </Panel>
        <ClassroomLegend />
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFilters }} testID="classroom-filters"
          style={rooms.filterToggle} onPress={() => setShowFilters(value => !value)}>
          <Icon name="options-outline" size={18} color={colors.forest} />
          <Text style={[c.label, c.grow]}>楼层与容量筛选</Text>
          <Icon name={showFilters ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
        </Pressable>
        {showFilters && <Panel>
          <Text style={c.label}>楼层</Text>
          <View style={c.row}><Chip text="全部" selected={floor == null} onPress={() => { setFloor(null); setShowAllRooms(false); }} />
            {floors.map(value => <Chip key={value} text={floorLabel(value)} selected={floor === value} onPress={() => { setFloor(value); setShowAllRooms(false); }} />)}
          </View>
          <Field accessibilityLabel="最低容量" placeholder="最低容量（人数）" keyboardType="number-pad"
            value={minimum} maxLength={4} onChangeText={value => { setMinimum(value.replace(/[^0-9]/g, '')); setShowAllRooms(false); }} />
        </Panel>}
        {remote.state.type === 'error' && <ReadError error={remote.state.message} retry={remote.retry} />}
        {(remote.state.type === 'loading' || remote.state.type === 'ready' && !result) &&
          <StatusBox title="正在读取教室排课" busy />}
        {result && <>
          <Text style={styles.subtitle}>符合条件 {filtered.length} 间 · 开放情况以现场为准{sourceTime(result.queriedAt) ? ' · 查询于 ' + sourceTime(result.queriedAt) : ''}</Text>
          {result.dataStatus === 'EMPTY' ? <StatusBox title="教务未返回当天教室记录" />
            : !result.semanticsVerified ? <StatusBox title="部分排课状态暂无法核实" />
              : !filtered.length ? <StatusBox title="未找到符合筛选条件的教室" /> : null}
        </>}
      </View>}
    />
    {pickingDate && <TimePickerModal kind="date" value={day} fallback={campusDay()}
      onClose={() => setPickingDate(false)} onApply={changeDay} />}
    <View style={rooms.dates}>
      <IconButton label="前一天" name="chevron-back" onPress={() => changeDay(shiftDay(day, -1))} />
      <Text style={c.label} testID="classroom-query-date">{day === campusDay() ? '今天' : day}</Text>
      <IconButton label="后一天" name="chevron-forward" onPress={() => changeDay(shiftDay(day, 1))} />
    </View>
  </Page>;
}

const rooms = StyleSheet.create({
  pageHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 10 },
  pageTitle: { fontSize: 20, lineHeight: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  pageSub: { fontSize: 12, lineHeight: 16, color: colors.muted },
  building: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  buildingIcon: {
    width: 34, height: 34, borderRadius: 10, backgroundColor: colors.soft,
    justifyContent: 'center', alignItems: 'center',
  },
  roomHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  roomMeta: { fontSize: 12, color: colors.muted, fontWeight: '600' },
  filterToggle: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: 14,
    borderRadius: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  freePair: { color: colors.forest, fontWeight: '700', fontSize: 13 },
  dateButton: { flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 48, paddingHorizontal: 14,
    backgroundColor: colors.soft, borderRadius: 14 },
  dates: {
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.white,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, paddingVertical: 8,
  },
});

/** Flatten normalized course groups while retaining inherited category labels for display. */
function coursesIn(group: PlanGroup, parent = ''): { id?: string; title: string; meta: string }[] {
  const label = [parent, group.name].filter(Boolean).join(' / ');
  return [{ title: group.name, meta: parent }, ...group.courses.map(course => ({
    id: course.id == null ? undefined : String(course.id), title: course.courseName,
    meta: [label, course.credits?.rawText ? course.credits.rawText + ' 学分' : null].filter(Boolean).join(' · '),
  })), ...group.groups.flatMap(child => coursesIn(child, label))];
}

/** Lists the verified personal plan using a virtualized course list. */
export function TrainingPlan({ api, signed, authorize, open, back }: Props & {
  signed: boolean; authorize: () => void; open: (id: string) => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.plan(signal), [api]);
  const { state, retry } = useCampusRead(signed, load);
  const plan = state.type === 'ready' ? state.data : null;
  const entries = [...(plan?.courses.map(course => ({ id: course.id == null ? undefined : String(course.id),
    title: course.courseName, meta: course.credits?.rawText ? course.credits.rawText + ' 学分' : '' })) ?? []),
    ...(plan?.courseTree.flatMap(group => coursesIn(group)) ?? [])];
  return <Page title="培养方案" subtitle="专业课程体系与学分要求" back={back}>
    <FlatList testID="training-plan" data={entries} keyExtractor={(row, index) => `${row.id ?? row.title}-${index}`}
      contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
      ListHeaderComponent={<View style={c.column}>
        {!signed && <StatusBox title="登录并连接教务后可查看" action={{ title: '前往登录', run: authorize }} />}
        {signed && state.type === 'loading' && <StatusBox title="正在读取培养方案" busy />}
        {signed && state.type === 'error' && <ReadError error={state.message} retry={retry} />}
        {plan && <Text style={c.label}>{plan.name ?? '本人的培养方案'}</Text>}
        {plan && !entries.length && <StatusBox title="教务未返回课程分类" />}
      </View>}
      renderItem={({ item }) => item.id && /^[1-9]\d{0,18}$/.test(item.id)
        ? <LinkCard title={item.title} meta={item.meta} onPress={() => open(item.id!)} />
        : <Text style={[styles.sectionTitle, { paddingTop: 6 }]}>{item.title}</Text>} />
  </Page>;
}

/** Return readable details from the verified text and recursive list node types. */
function sectionLines(sections: PlanSection[]): string[] {
  return sections.flatMap(section => section.type === 'list'
    ? [...(section.title ? [section.title] : []), ...sectionLines(section.children)]
    : (section.type === 'text' || section.type === 'textarea') && typeof section.content === 'string'
      ? [[section.title, section.content].filter(Boolean).join(' · ')] : []);
}

/** Reads a specific plan course through Java and displays only its student-readable sections. */
export function TrainingCourse({ api, id, back }: Props & { id: string }) {
  const load = useCallback((signal: AbortSignal) => api.planDetail(id, signal), [api, id]);
  const { state, retry } = useCampusRead(true, load);
  const lines = state.type === 'ready' ? sectionLines(state.data) : [];
  return <Page title="培养方案课程详情" back={back}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {state.type === 'loading' && <StatusBox title="正在读取课程要求" busy />}
      {state.type === 'error' && <ReadError error={state.message} retry={retry} />}
      {state.type === 'ready' && (lines.length ? <Panel>{lines.map((line, index) =>
        <Text selectable key={index} style={styles.subtitle}>{line}</Text>)}</Panel> : <StatusBox title="教务未返回文字说明" />)}
    </ScrollView>
  </Page>;
}

/** Shows the full details of a verified Agent card, including an official link when supplied. */
export function CampusCardDetail({ card, back }: { card: CampusCard; back: () => void }) {
  return <Page title={card.title} back={back}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {card.classroom && <Panel>
        <Text style={c.label}>{[card.classroom.building, floorLabel(card.classroom.floor)].filter(Boolean).join(' · ')}</Text>
        <Text style={styles.subtitle}>{[
          card.when, card.location, card.classroom.capacity != null ? `${card.classroom.capacity} 人` : null,
        ].filter(Boolean).join(' · ')}</Text>
        <ClassroomLegend />
        <ClassroomGrid slots={card.classroom.periods} current={card.classroom.current_period} />
        <Text style={c.label}>全天 {card.classroom.total_free_periods} 节未排课</Text>
        {card.classroom.free_runs.map(run => <Text key={run.periods[0]} style={styles.subtitle}>
          {[`第${run.periods[0]}${run.periods.length > 1 ? '–' + run.periods.at(-1) : ''}节`,
            periodTime(run)].filter(Boolean).join(' · ')}
        </Text>)}
        {card.classroom.next_free_period != null && <Text style={styles.subtitle}>下一空闲节次 第{card.classroom.next_free_period}节</Text>}
        {!!sourceTime(card.classroom.queried_at) && <Text style={styles.subtitle}>教务查询于 {sourceTime(card.classroom.queried_at)}</Text>}
        <Text style={styles.subtitle}>节次来自教务排课，课间和现场开放情况以现场为准。</Text>
      </Panel>}
      {!card.classroom && <Panel>
        {[card.when, card.location, card.summary].filter(Boolean).map((line, index) =>
          <Text key={index} selectable style={styles.subtitle}>{line}</Text>)}
        {!!card.official_url && <Button title="打开学校官方入口" icon="open-outline"
          onPress={() => { if (card.official_url) void openLink(card.official_url, true); }} />}
      </Panel>}
    </ScrollView>
  </Page>;
}
