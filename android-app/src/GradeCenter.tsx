import { gradeOverview, semesterGrades } from './contracts';
import type { AcademicCache } from './academicCache';
import { useSnapshot } from './useSnapshot';
import { Fragment, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import type { CampusApi } from './api';
import type { GradeOverview, GradeRow } from './contracts';
import { Chip, Field, InfoRow, LinkCard, Panel, ReadError, c, sourceTime, useScreenBack } from './campusUi';
import { colors, IconButton, StatusBox, styles } from './ui';
import { DIRECTORY_REFRESH, useRetainedRead } from './useRetainedRead';
import { creditText, stackGradeMetrics } from './gradePresentation';

type Decimal = GradeOverview['totalGp'];
const GRADE_REFRESH = 24 * 60 * 60_000;

/** Displays an official decimal or the reason the UI has no numeric value to display. */
function metric(value: Decimal) {
  return value?.status === 'PARSED' && value.value != null ? String(value.value) : '未提供';
}

/** Orders and filters course rows, leaving unranked text grades at the end. */
export function presentGrades(rows: GradeRow[], query: string, sort: 'default' | 'score' | 'gp') {
  const needle = query.trim().toLocaleLowerCase();
  const matches = rows.filter(row => !needle || (row.name ?? '').toLocaleLowerCase().includes(needle)
    || row.code?.toLocaleLowerCase().includes(needle));
  if (sort === 'default') return matches;
  return matches.sort((a, b) => {
    const av = (sort === 'score' ? a.numericScore : a.gp)?.value;
    const bv = (sort === 'score' ? b.numericScore : b.gp)?.value;
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return bv - av;
  });
}

/** Plots dated official points and leaves unknown grades as gaps. */
function GradeTrend({ years, onSelect }: { years: GradeOverview['years']; onSelect: (id: string) => void }) {
  const [width, setWidth] = useState(0);
  const terms = years.flatMap(year => year.semesters).filter(term => term.year != null && term.semester != null).reverse();
  const [selected, setSelected] = useState<number>();
  const known = terms.flatMap(term => term.gp?.value == null || term.gp.status !== 'PARSED' ? [] : [term.gp.value]);
  if (!known.length) return <Text style={styles.subtitle}>暂无能按时间排序的教务绩点。</Text>;
  const low = Math.max(0, Math.floor(Math.min(...known) * 2) / 2 - 0.5);
  const span = Math.max(Math.ceil(Math.max(...known) * 2) / 2 - low, 0.5);
  const chartWidth = Math.max(240, width, terms.length * 75);
  const points = terms.map((term, i) => ({ term,
    x: 24 + i * (chartWidth - 48) / Math.max(1, terms.length - 1),
    y: term.gp?.value == null || term.gp.status !== 'PARSED' ? null : 80 - (term.gp.value - low) * 56 / span,
  }));
  return <View onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    {selected != null && points[selected] && <Text style={styles.subtitle} accessibilityLiveRegion="polite">
      {points[selected].term.label ?? `${points[selected].term.year}.${points[selected].term.semester}`} · 绩点 {metric(points[selected].term.gp)}
    </Text>}
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={{ width: chartWidth, height: 112 }} accessibilityLabel={terms.map(term => (term.label ?? '') + ' ' + metric(term.gp)).join('，')}>
        <Svg width={chartWidth} height={90} pointerEvents="none">
          {[24, 52, 80].map(y => <Line key={y} x1={24} y1={y} x2={chartWidth - 16} y2={y} stroke={colors.line} />)}
          {points.map(({ x, y }, i) => {
            const next = points[i + 1];
            if (y == null) return null;
            const midpoint = next ? (x + next.x) / 2 : x;
            return <Fragment key={i}>
              {next?.y != null && <Path d={`M ${x} ${y} C ${midpoint} ${y} ${midpoint} ${next.y} ${next.x} ${next.y}`}
                stroke={colors.forest} strokeWidth={2} fill="none" />}
              <Circle cx={x} cy={y} r={selected === i ? 6 : 4} fill={colors.forest} />
            </Fragment>;
          })}
        </Svg>
        {[24, 52, 80].map((top, i) => <Text key={top} style={[s.axis, { top: top - 8 }]}>{(low + span * (1 - i / 2)).toFixed(1)}</Text>)}
        {points.map(({ term, x, y }, i) => <Pressable key={i} style={[s.point, { left: x - 24 }]}
          accessibilityRole="button" accessibilityState={{ selected: selected === i }}
          accessibilityLabel={`${term.label ?? `${term.year}.${term.semester}`} 绩点 ${metric(term.gp)}`}
          onPress={() => setSelected(i)} onLongPress={term.id ? () => onSelect(term.id!) : undefined}>
          {y != null && <Text style={[s.pointValue, { top: y - 22 }]}>{metric(term.gp)}</Text>}
          <Text style={s.pointLabel}>{term.year}.{term.semester}</Text>
        </Pressable>)}
      </View>
    </ScrollView>
  </View>;
}

function GradeMetrics({ data }: { data: GradeOverview }) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = stackGradeMetrics(width, fontScale);
  const items = [
    { label: '平均绩点', value: metric(data.totalGp), id: 'grade-total-gpa' },
    { label: '累计学分', value: creditText(data.totalCredits), id: 'grade-total-credits' },
    { label: '已修课程', value: String(data.courseCount), id: 'grade-course-count' },
  ];
  return <View style={stacked ? s.kpiStack : s.kpiGrid}>
    {items.map(({ label, value, id }, index) => <Fragment key={id}>
      {!stacked && index > 0 && <View style={s.kpiDivider} />}
      <View style={stacked ? s.kpiRow : s.kpiItem}>
        <Text style={stacked ? styles.subtitle : s.kpiLabel}>{label}</Text>
        <Text style={[s.kpiBig, stacked && s.kpiRowValue]} testID={id}
          numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value}</Text>
      </View>
    </Fragment>)}
  </View>;
}

/** Opens the official cumulative overview, then loads the student's selected semester. */
export function GradeCenter({ api, cache, offline = false, scope, currentId, project, active = true, onScrollActivity }: {
  api: CampusApi; cache?: AcademicCache; offline?: boolean; scope: unknown; currentId?: string | null; project?: string; active?: boolean; onScrollActivity?: () => void;
}) {
  const [semester, setSemester] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'default' | 'score' | 'gp'>('default');
  const [selectedGrade, setSelected] = useState<GradeRow | null>(null);
  const loadOverview = useCallback((signal: AbortSignal) => api.gradeOverview(signal, project), [api, project]);
  const overview = useSnapshot(cache, JSON.stringify(['overview', project]), gradeOverview,
    useRetainedRead(active && !offline, 'overview', loadOverview, GRADE_REFRESH, scope, undefined, DIRECTORY_REFRESH), offline);
  const load = useCallback((signal: AbortSignal) => api.semesterGrades(semester!, signal, project), [api, semester, project]);
  const term = useSnapshot(cache, semester ? JSON.stringify(['grades', project, semester]) : '', semesterGrades,
    useRetainedRead(active && !offline && semester != null, semester ?? '', load, GRADE_REFRESH, scope, undefined, DIRECTORY_REFRESH), offline);
  const selected = selectedGrade && term.state.type === 'ready' ? term.state.data.courses.find(row =>
    row.ordinal === selectedGrade.ordinal && row.code === selectedGrade.code && row.name === selectedGrade.name) : undefined;
  const data = overview.state.type === 'ready' ? overview.state.data : null;
  const [visibleRows, setVisibleRows] = useState(20);
  const currentGrade = currentId ? data?.years.flatMap(year => year.semesters).find(item => item.id === currentId) : undefined;
  const list = useRef<ScrollView>(null);
  const deferredSearch = useDeferredValue(search);
  const position = useRef(0);
  const previous = useRef({ overview: 0, semester: 0 });
  function enter(level: 'overview' | 'semester') {
    previous.current[level] = position.current;
    Keyboard.dismiss();
    list.current?.scrollTo({ y: 0, animated: false });
  }
  const chooseTerm = (id: string) => { enter('overview'); setVisibleRows(20); setSearch(''); setSelected(null); setSemester(id); };
  const rows = useMemo(() => term.state.type === 'ready' && term.state.data.summary.id === semester
    ? presentGrades(term.state.data.courses, deferredSearch, sort) : [], [term.state, semester, deferredSearch, sort]);
  const close = () => {
    Keyboard.dismiss();
    const y = selected ? previous.current.semester : previous.current.overview;
    requestAnimationFrame(() => list.current?.scrollTo({ y, animated: false }));
    if (selected) setSelected(null);
    else if (semester) { setSemester(null); setSearch(''); setSort('default'); }
  };
  useScreenBack(active && !!semester, close);
  const showing = semester ? term : overview;
  return <ScrollView ref={list} onScroll={event => { position.current = event.nativeEvent.contentOffset.y; }}
    scrollEventThrottle={100} style={styles.root} testID="grade-center" onScrollBeginDrag={onScrollActivity} contentContainerStyle={[styles.content, { paddingBottom: 80 }]} keyboardShouldPersistTaps="handled"
    showsVerticalScrollIndicator={false}>
    <View style={[c.row, { paddingTop: 8 }]}>{semester && <IconButton label={selected ? "返回学期成绩" : "返回成绩总览"} name="arrow-back" onPress={close} />}
      <Text style={[styles.sectionTitle, c.grow]}>{selected ? '课程成绩' : semester ? '学期成绩' : '我的成绩'}</Text>
      {!offline && <IconButton name="refresh" label="刷新成绩" tone="ghost" disabled={showing.refreshing} onPress={showing.retry} />}
    </View>
    {showing.refreshing && showing.state.type === 'ready' && <Text style={styles.subtitle}>正在更新成绩…</Text>}
    {showing.refreshError && <Text style={styles.subtitle}>{showing.cached ? '本机缓存 · 以教务最新成绩为准' : '刷新失败，仍显示上次读取的成绩。'}</Text>}
    {!semester && <>
      {overview.state.type === 'loading' && <StatusBox title="正在读取教务成绩" busy />}
      {overview.state.type === 'error' && (offline ? <StatusBox title={overview.state.message} /> : <ReadError error={overview.state.message} retry={overview.retry} />)}
      {data && <>
        <Panel>
          <Text style={c.eyebrow}>学业总览 · {overview.cached ? '本机缓存' : '教务核验'}</Text>
          <GradeMetrics data={data} />
          <InfoRow label="当前学期绩点" value={currentGrade ? metric(currentGrade.gp) : '未提供'} />
          {currentGrade?.id && <Chip text="查看本学期课程成绩" onPress={() => chooseTerm(currentGrade.id!)} />}
          <Text style={styles.subtitle}>教务数据读取时间 {sourceTime(data.fetchedAt)}</Text>
        </Panel>
        <Panel><Text style={styles.sectionTitle}>学期绩点走势</Text><GradeTrend years={data.years} onSelect={chooseTerm} /></Panel>
        {data.years.map((year, index) => <Panel key={year.academicYear ?? index}>
          <View style={s.yearHeader}>
            <Text style={styles.sectionTitle}>{year.academicYear ? year.academicYear + ' 学年' : '学年未确认'}</Text>
            <Text style={s.yearGpa} testID="grade-year-gpa">学年绩点 {year.gp?.status === 'PARSED' && year.gp.value != null
              ? year.gp.value.toFixed(2) : '暂无法计算'}</Text>
          </View>
          {year.semesters.map((item, i) => item.id
            ? <LinkCard key={item.id + '-' + i} title={item.label ?? '学期 ' + item.id} testID="grade-semester"
              meta={item.courseCount + ' 门课程 · 学分\u00a0' + creditText(item.credits) + ' · 绩点 ' + metric(item.gp)}
              onPress={() => chooseTerm(item.id!)} />
            : <Text key={i} style={styles.subtitle}>教务未提供该学期的可查询标识。</Text>)}
        </Panel>)}
      </>}
    </>}
    {semester && selected && term.state.type === 'ready' && <Panel>
      <Text style={styles.sectionTitle}>{selected.name ?? '课程名称未提供'}</Text>
      <InfoRow label="总评成绩" value={selected.score ?? '未提供'} />
      <InfoRow label="课程绩点" value={metric(selected.gp)} />
      <InfoRow label="课程学分" value={creditText(selected.credits)} />
      {selected.code ? <InfoRow label="课程代码" value={selected.code} /> : null}
      {selected.courseType ? <InfoRow label="课程类别" value={selected.courseType} /> : null}
    </Panel>}
    {semester && <>
      {term.state.type === 'loading' && <StatusBox title="正在读取学期成绩" busy />}
      {term.state.type === 'error' && (offline ? <StatusBox title={term.state.message} /> : <ReadError error={term.state.message} retry={term.retry} />)}
      {term.state.type === 'ready' && !selected && <Panel>
        <View style={c.row}>
          <Field style={{ flex: 1 }} value={search} onChangeText={text => { setVisibleRows(20); setSearch(text); }}
            maxLength={120} placeholder="搜索课程名称或代码" accessibilityLabel="搜索课程名称或代码" />
          {!!search && <IconButton name="close" label="清除课程搜索" tone="ghost" onPress={() => setSearch('')} />}
        </View>
        <Text style={styles.subtitle}>{search !== deferredSearch ? '筛选中…' : '共 ' + rows.length + ' 门课程'}</Text>
        <View style={c.row}>
          <Chip text="教务顺序" selected={sort === 'default'} onPress={() => setSort('default')} />
          <Chip text="按成绩" selected={sort === 'score'} onPress={() => setSort('score')} />
          <Chip text="按绩点" selected={sort === 'gp'} onPress={() => setSort('gp')} />
        </View>
        {rows.length === 0 && <Text style={styles.subtitle}>没有匹配的课程。</Text>}
        {rows.slice(0, visibleRows).map(row => <LinkCard key={row.ordinal} title={row.name ?? '课程名称未提供'}
          meta={'成绩 ' + (row.score ?? '未提供') + ' · 学分\u00a0' + creditText(row.credits) + ' · 绩点 ' + metric(row.gp)
            + (row.courseType ? ' · ' + row.courseType : '')} onPress={() => { enter('semester'); setSelected(row); }} />)}
        {rows.length > visibleRows && <Chip text="显示更多课程" onPress={() => setVisibleRows(limit => limit + 20)} />}
      </Panel>}
    </>}
  </ScrollView>;
}

const s = StyleSheet.create({
  kpiStack: { gap: 8 },
  kpiRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  kpiRowValue: { flexShrink: 1, fontSize: 20 },
  kpiGrid: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  kpiItem: { flex: 1, alignItems: 'center', gap: 3 },
  kpiDivider: { width: StyleSheet.hairlineWidth, height: 34, backgroundColor: colors.line },
  kpiLabel: { fontSize: 11.5, color: colors.muted, fontWeight: '600' },
  kpiBig: { maxWidth: '100%', fontSize: 24, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  yearHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between' },
  yearGpa: { fontSize: 12.5, fontWeight: '700', color: colors.forest },
  axis: { position: 'absolute', left: 0, fontSize: 9, color: colors.muted },
  point: { position: 'absolute', top: 0, width: 48, height: 112 },
  pointValue: { position: 'absolute', width: 48, textAlign: 'center', fontSize: 11, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  pointLabel: { position: 'absolute', width: 48, textAlign: 'center', fontSize: 10.5, color: colors.muted, fontVariant: ['tabular-nums'], top: 93 },
});
