import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import type { CourseOperation } from './contracts';
import { Button, StatusBox, styles } from './ui';

const labels = {
  REMOVE: { action: '删除', done: '已从课表删除' },
  RESTORE: { action: '恢复', done: '已恢复到课表' },
  UPDATE: { action: '调整', done: '已更新课表' },
};

/**
 * Show the exact Java preview and allow explicit confirmation once at a time.
 * @param props Reviewed operation, authenticated API and callback for a committed date.
 * @returns A course operation panel that retains the list on failure.
 */
export function CourseOperationCard({ api, operation, onChanged, onCancel }: {
  api: CampusApi; operation: CourseOperation; onChanged: (date: string) => void; onCancel: (id: string) => void;
}) {
  const labelsForKind = labels[operation.kind];
  const [ids, setIds] = useState(operation.courses.map(course => course.id));
  const [expanded, setExpanded] = useState<string[]>([]);
  const removing = operation.kind === 'REMOVE';
  const selected = operation.courses.filter(course => ids.includes(course.id));
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [canRestore, setCanRestore] = useState(false);
  const [restore, setRestore] = useState<CourseOperation>();
  useEffect(() => {
    if (!canRestore) return;
    const timer = setTimeout(() => setCanRestore(false), 30000);
    return () => clearTimeout(timer);
  }, [canRestore]);
  const [expired, setExpired] = useState(() => Date.now() >= Date.parse(operation.expiresAt));
  useEffect(() => {
    const delay = Math.max(0, Date.parse(operation.expiresAt) - Date.now());
    const timer = setTimeout(() => setExpired(true), delay);
    return () => clearTimeout(timer);
  }, [operation.expiresAt]);
  const [error, setError] = useState('');

  /**
   * Submit the same preview ID and refresh only after a validated committed receipt.
   * @returns A promise that settles after updating the card with the receipt or error.
   */
  async function confirm() {
    if (inFlight.current || complete || Date.now() >= Date.parse(operation.expiresAt)) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const receipt = await api.confirmCourseOperation(operation, removing ? ids : undefined);
      setComplete(true);
      setCanRestore(removing);
      if (receipt.changedOn) onChanged(receipt.changedOn);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  /** Fetch a new, owner-checked restore preview before requesting explicit confirmation. */
  async function previewRestore() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try { setRestore(await api.previewRestore(ids)); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); inFlight.current = false; }
  }
  if (restore) return <CourseOperationCard key={restore.id} api={api} operation={restore} onChanged={onChanged}
    onCancel={() => { setRestore(undefined); setCanRestore(false); }} />;
  return <StatusBox title={complete ? labelsForKind.done : expired ? '清单已失效' : `待${labelsForKind.action}课程安排`} busy={busy}>
    <View testID="course-operation-review" style={{gap: 10}}>
      <Text>{selected.length} 组 · {new Set(selected.map(course => course.name)).size} 门课程 · {selected.reduce((n, c) => n + c.dates.length, 0)} 课次</Text>
      {operation.courses.map(course => <View key={course.id} style={{borderTopWidth: 1, borderColor: '#e4e4e2', paddingVertical: 8, gap: 4}}>
        <Pressable accessibilityRole={removing ? 'checkbox' : 'text'} accessibilityState={{checked: ids.includes(course.id)}}
          disabled={!removing || busy || complete || expired}
          onPress={() => setIds(old => old.includes(course.id) ? old.filter(id => id !== course.id) : [...old, course.id])}>
          <Text style={{fontWeight: '700'}}>{removing && (ids.includes(course.id) ? '☑  ' : '□  ')}{course.name}</Text>
        </Pressable>
        <Text>{course.location} · {course.startTime.slice(0, 5)}–{course.endTime.slice(0, 5)}</Text>
        <Text accessibilityRole="button" onPress={() => setExpanded(old => old.includes(course.id) ? old.filter(id => id !== course.id) : [...old, course.id])}
          style={styles.subtitle}>{course.dates[0]} 至 {course.dates[course.dates.length - 1]} · {course.dates.length} 次 {expanded.includes(course.id) ? '▴' : '▾'}</Text>
        {expanded.includes(course.id) && <Text>{course.dates.join('、')}</Text>}
      </View>)}
      {removing && <Text style={styles.subtitle}>仅删除勾选的 AI 加课安排，教务同步课程保留。</Text>}
      {complete && canRestore && <Button title="撤销本次删除" disabled={busy} onPress={() => { void previewRestore(); }} />}
      {!!error && <Text accessibilityLiveRegion="polite">{error}</Text>}
      {!complete && <View style={{flexDirection:'row', alignItems:'center', gap:12}}>
        <Button title="取消" disabled={busy} onPress={() => onCancel(operation.id)} />
        <Pressable disabled={busy || expired || !ids.length} accessibilityRole="button"
          style={{backgroundColor: removing ? '#a13f45' : '#354c59', borderRadius:12, padding:12, opacity:expired || !ids.length ? 0.45 : 1}}
          onPress={() => Alert.alert(`确认${labelsForKind.action}`, `已选择 ${ids.length} 组课程安排。`, [
            { text: '返回核对', style: 'cancel' }, { text: '确认', onPress: () => { void confirm(); } }])}>
          <Text style={{color:'white', fontWeight:'700'}}>确认{labelsForKind.action}</Text>
        </Pressable>
      </View>}
    </View>
  </StatusBox>;
}
