import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage, initialNotices, mergeNotices, type CampusApi, type Filters } from './api';
import type { College, Coverage, Notice } from './contracts';
import { CalendarField } from './CalendarField';
import { c, campusDay, shiftDay, Chip, Field, validDay } from './campusUi';
import { MotionPressable } from './motion';
import { Button, colors, Heading, Icon, IconButton, NoticeRow, StatusBox, styles } from './ui';
import { useRemote } from './useRemote';

const pageSize = 12;
const topics = [
  { label: '竞赛与创新', code: 'aust_cxcy' },
  { label: '研究生培养', code: 'aust_grad_training' },
  { label: '学生事务', code: 'aust_student_affairs' },
  { label: '校园活动', code: 'aust_youth_notices' },
  { label: '体测安排', code: 'aust_sports_testing' },
] as const;
const studentSources = new Set<string>(topics.map(topic => topic.code));
type Ready = { type: 'ready'; coverage: Coverage; rows: Notice[]; total: number; nextPage: number };
type Feed = Ready | { type: 'loading' } | { type: 'error'; message: string };

function CollegePicker({ api, visible, current, close, apply }: {
  api: CampusApi; visible: boolean; current: number | null; close: () => void; apply: (college: College | null) => void;
}) {
  const load = useCallback((signal: AbortSignal) => api.colleges(signal), [api]);
  const { state, retry } = useRemote(visible, load);
  const options = state.type === 'ready' ? [null, ...state.data] : [];
  return <Modal visible={visible} onRequestClose={close} animationType="slide" presentationStyle="fullScreen">
    <SafeAreaView style={styles.root}>
      <View style={s.modalHeading}>
        <Heading title="选择学院" subtitle="按学院或部门过滤公告来源" />
        <IconButton label="关闭学院选择" name="close" onPress={close} />
      </View>
      {state.type === 'loading' && <View style={s.gutter}><StatusBox title="正在加载学院" busy /></View>}
      {state.type === 'error' && <View style={s.gutter}><StatusBox title="学院加载失败" action={{ title: '重试', run: retry }}>{state.message}</StatusBox></View>}
      <FlatList data={options} keyExtractor={item => String(item?.id ?? 'all')}
        contentContainerStyle={s.gutter}
        renderItem={({ item }) => {
          const selected = (item?.id ?? null) === current;
          return <Pressable onPress={() => apply(item)} accessibilityRole="radio" accessibilityState={{ checked: selected }}
            testID={`college-${item?.id ?? 'all'}`}
            style={({ pressed }) => [s.college, selected && s.selected, pressed && styles.dim]}>
            <Text style={[s.collegeText, selected && s.selectedText]}>{item?.name ?? '全部学院'}</Text>
            {selected && <Icon name="checkmark-circle" color={colors.forest} />}
          </Pressable>;
        }} />
    </SafeAreaView>
  </Modal>;
}

/** Search, scope and page the Java announcement feed while keeping NO_SOURCE distinct. */
export function NoticesScreen({ api, open }: { api: CampusApi; open: (id: number) => void }) {
  const [college, setCollege] = useState<College | null>(null);
  const [all, setAll] = useState(false);
  const [input, setInput] = useState('');
  const [filters, setFilters] = useState<Filters>({ collegeId: null, keyword: '' });
  const [revision, setRevision] = useState(0);
  const [picking, setPicking] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  const [criteria, setCriteria] = useState<Pick<Filters, 'sourceCode' | 'category' | 'startDate' | 'endDate'>>({});
  const datesValid = (!criteria.startDate || validDay(criteria.startDate)) &&
    (!criteria.endDate || validDay(criteria.endDate)) &&
    !(criteria.startDate && criteria.endDate && criteria.startDate > criteria.endDate);
  const [feed, setFeed] = useState<Feed>({ type: 'loading' });
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const inFlight = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    setFeed({ type: 'loading' });
    setPageError(null);
    setLoadingMore(false);
    inFlight.current = false;
    initialNotices(api, filters, pageSize, controller.signal).then(
      ({ coverage, page }) => {
        if (!controller.signal.aborted) {
          setFeed({ type: 'ready', coverage, rows: page?.items ?? [], total: page?.total ?? 0, nextPage: 1 });
        }
      },
      error => { if (!controller.signal.aborted) setFeed({ type: 'error', message: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [api, filters, revision]);

  function refresh(next: Filters) {
    activeRequest.current?.abort();
    setFeed({ type: 'loading' });
    setFilters(next);
  }

  function search() {
    Keyboard.dismiss();
    refresh({ ...filters, keyword: input.trim() });
  }

  function openFilters() {
    Keyboard.dismiss();
    const { category, startDate, endDate, sourceCode } = filters;
    setCriteria({ category, startDate, endDate, sourceCode });
    setMoreFilters(true);
  }

  async function loadNext() {
    const controller = activeRequest.current;
    if (!controller || controller.signal.aborted || inFlight.current || feed.type !== 'ready'
      || feed.nextPage * pageSize >= feed.total) return;
    inFlight.current = true;
    setLoadingMore(true);
    setPageError(null);
    try {
      const next = await api.notices(filters, feed.nextPage, pageSize, controller.signal);
      if (!controller.signal.aborted) {
        setFeed({ ...feed, rows: mergeNotices(feed.rows, next.items), total: next.total, nextPage: feed.nextPage + 1 });
      }
    } catch (error) {
      if (!controller.signal.aborted) setPageError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) {
        inFlight.current = false;
        setLoadingMore(false);
      }
    }
  }

  const noSource = feed.type === 'ready' && feed.coverage.configurationStatus === 'NO_SOURCE';
  const limited = feed.type === 'ready' && feed.coverage.sources.some(
    entry => entry.recentScan !== 'FRESH' || ['FAILED', 'PARTIAL'].includes(entry.source.lastRunStatus ?? ''),
  );
  const rows = feed.type === 'ready' ? feed.rows : [];
  const curated = !all && !filters.keyword && !filters.category && !filters.sourceCode;
  const visibleRows = curated ? rows.filter(item => item.sourceCode !== 'aust_sports_open' && item.category !== '部务公开') : rows;
  const important = curated ? visibleRows.filter(item => studentSources.has(item.sourceCode ?? '')).slice(0, 3) : [];
  const featuredIds = new Set(important.map(item => item.id));
  const items = visibleRows.filter(item => !featuredIds.has(item.id));
  const configured = new Set(feed.type === 'ready' ? feed.coverage.sources.map(({ source }) => source.code) : []);
  return <View style={styles.root} testID="notices-screen">
    <Heading title="校园公告" />
    <View style={s.controls}>
      <View style={s.search}>
        <Icon name="search-outline" size={18} color={colors.muted} />
        <TextInput value={input} onChangeText={setInput} placeholder="搜索公告标题关键词…"
          placeholderTextColor={colors.muted} style={s.searchInput} returnKeyType="search"
          accessibilityLabel="公告关键词" testID="notice-search" onSubmitEditing={search} maxLength={200} />
        {input ? <IconButton label="清除关键词" name="close" tone="ghost" onPress={() => {
          setInput('');
          refresh({ ...filters, keyword: '' });
        }} /> : null}
      </View>
      <Button title="搜索" testID="notice-search-submit" onPress={search} />
    </View>

    <View style={s.filterLine}>
      <MotionPressable accessibilityRole="button" accessibilityLabel={`学院筛选，${college?.name ?? '全部学院'}`}
        onPress={() => { Keyboard.dismiss(); setPicking(true); }} testID="college-filter"
        style={s.filter}>
        <Icon name="business-outline" size={15} color={colors.forest} />
        <Text numberOfLines={1} style={s.filterText}>{college?.name ?? '全部学院'}</Text>
        <Icon name="chevron-down" size={14} color={colors.muted} />
      </MotionPressable>
      <Chip text={filters.category || filters.startDate || filters.endDate || filters.sourceCode ? '已筛选' : '更多筛选'}
        selected={!!(filters.category || filters.startDate || filters.endDate || filters.sourceCode)} onPress={openFilters} />
      {feed.type === 'ready' && !noSource && <Text style={styles.meta} testID="notice-total">来源共 {feed.total} 条</Text>}
    </View>

    <View style={{ flexGrow: 0 }}><ScrollView horizontal showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.topicStrip} keyboardShouldPersistTaps="handled">
      <Chip text="学生栏目" selected={!all && !filters.sourceCode} onPress={() => {
        setAll(false);
        refresh({ ...filters, sourceCode: undefined });
      }} />
      {topics.filter(topic => configured.has(topic.code)).map(topic => <Chip key={topic.code} text={topic.label}
        selected={filters.sourceCode === topic.code} onPress={() => {
          refresh({ ...filters, sourceCode: topic.code });
        }} />)}
      <Chip text="全部公告" selected={all && !filters.sourceCode} onPress={() => {
        setAll(true);
        refresh({ ...filters, sourceCode: undefined });
      }} />
    </ScrollView></View>
    {moreFilters && <Modal visible animationType="slide" onRequestClose={() => setMoreFilters(false)}>
      <SafeAreaView style={[styles.root, { paddingHorizontal: 18, paddingVertical: 12, gap: 12 }]}>
        <View style={c.row}>
          <Text accessibilityRole="header" style={[styles.title, c.grow]}>筛选公告</Text>
          <IconButton label="取消筛选" name="close" onPress={() => setMoreFilters(false)} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 18 }} keyboardShouldPersistTaps="handled">
          <View style={c.row}>
            {[7, 30].map(days => <Chip key={days} text={'近 ' + days + ' 天'} onPress={() => {
              const endDate = campusDay();
              setCriteria(old => ({ ...old, startDate: shiftDay(endDate, 1 - days), endDate }));
            }} />)}
          </View>
          <CalendarField label="开始日期" value={criteria.startDate ?? ''} onChange={startDate => setCriteria(old => ({ ...old, startDate }))} />
          <CalendarField label="结束日期" value={criteria.endDate ?? ''} fallback={criteria.startDate}
            onChange={endDate => setCriteria(old => ({ ...old, endDate }))} />
          <Field accessibilityLabel="公告类别" placeholder="输入官方公告类别" value={criteria.category ?? ''}
            onChangeText={category => setCriteria(value => ({ ...value, category }))} maxLength={100} />
          <View style={c.row}>
            <Chip text="全部来源" selected={!criteria.sourceCode} onPress={() => setCriteria(value => ({ ...value, sourceCode: undefined }))} />
            {feed.type === 'ready' && feed.coverage.sources.map(({ source }) =>
              <Chip key={source.code} text={source.name} selected={criteria.sourceCode === source.code}
                onPress={() => setCriteria(value => ({ ...value, sourceCode: source.code }))} />)}
          </View>
        </ScrollView>
        {!datesValid && <Text style={styles.subtitle}>请输入有效日期，结束日期不能早于开始日期。</Text>}
        <View style={c.row}>
          <Button title="重置" quiet onPress={() => setCriteria({})} />
          <View style={c.grow}><Button title="应用筛选" disabled={!datesValid} onPress={() => {
            Keyboard.dismiss();
            setMoreFilters(false);
            refresh({ ...filters, keyword: input.trim(), sourceCode: criteria.sourceCode, category: criteria.category?.trim(),
              startDate: criteria.startDate, endDate: criteria.endDate });
          }} /></View>
        </View>
      </SafeAreaView>
    </Modal>}

    <FlatList data={items} keyExtractor={item => String(item.id)} keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.content} testID="notice-feed"
      refreshing={feed.type === 'loading'} onRefresh={() => setRevision(value => value + 1)}
      renderItem={({ item }) => <NoticeRow item={item} open={open} />}
      ListHeaderComponent={feed.type === 'ready' && !noSource ? <View style={{ gap: 8 }}>
        {limited && <StatusBox title="部分来源可能尚未更新">以下为数据库中已有记录。</StatusBox>}
        {!!important.length && <>
          <Text style={styles.sectionTitle}>学生栏目速览</Text>
          {important.map(item => <NoticeRow key={item.id} item={item} open={open} />)}
        </>}
        {!!items.length && <Text style={styles.sectionTitle}>{filters.keyword ? '搜索结果' : '最新公告'}</Text>}
      </View> : null}
      ListEmptyComponent={important.length ? null : feed.type === 'loading'
        ? <StatusBox title="正在查询公告" busy />
        : feed.type === 'error'
          ? <StatusBox title="查询失败" action={{ title: '重试', run: () => setRevision(value => value + 1) }}>{feed.message}</StatusBox>
          : noSource
            ? <StatusBox title={college ? '该学院公告来源尚未接入' : '校园公告来源尚未接入'} icon="link-outline" testID="coverage-no-source">
              {college ? '当前无法通过公告库查询该学院。' : '当前无法通过公告库查询。'}
            </StatusBox>
            : <StatusBox title="未找到匹配公告" icon="search-outline" testID="notices-empty">
              可更换关键词或学院后重新查询。
            </StatusBox>}
      ListFooterComponent={feed.type === 'ready' && feed.nextPage * pageSize < feed.total
        ? <View style={s.footer}>
          {pageError && <Text accessibilityLiveRegion="polite" style={styles.subtitle}>{pageError}</Text>}
          {loadingMore ? <ActivityIndicator color={colors.forest} /> : <Button title={pageError ? '重试加载' : '加载更多'}
            icon="chevron-down" quiet testID="load-more" onPress={() => { void loadNext(); }} />}
        </View>
        : null} />
    <CollegePicker api={api} visible={picking} current={filters.collegeId} close={() => setPicking(false)} apply={selected => {
      setPicking(false);
      setCollege(selected);
      refresh({ ...filters, collegeId: selected?.id ?? null, sourceCode: undefined });
    }} />
  </View>;
}

const s = StyleSheet.create({
  topicStrip: { paddingHorizontal: 20, paddingBottom: 12, gap: 8 },
  controls: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 20 },
  search: {
    flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 14,
    paddingLeft: 12, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 6,
    boxShadow: '0 1px 4px rgba(24,24,27,0.025)',
  },
  searchInput: { minHeight: 44, flex: 1, fontSize: 14.5, color: colors.ink, paddingHorizontal: 4 },
  filterLine: { flexWrap: 'wrap', alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingHorizontal: 20, paddingVertical: 11 },
  filter: {
    minHeight: 36, maxWidth: '58%', alignItems: 'center', flexDirection: 'row', gap: 6,
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  filterText: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.ink },
  modalHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 20 },
  gutter: { paddingHorizontal: 20, paddingBottom: 24, gap: 6 },
  college: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50,
    borderRadius: 14, paddingHorizontal: 14, gap: 8,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
  },
  selected: { backgroundColor: colors.soft, borderColor: colors.forest },
  collegeText: { color: colors.ink, flex: 1, fontSize: 14.5, fontWeight: '500' },
  selectedText: { color: colors.forest, fontWeight: '700' },
  footer: { paddingVertical: 10, gap: 8 },
});
