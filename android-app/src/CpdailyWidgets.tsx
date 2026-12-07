import { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, NativeModules, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, campusDay, Chip, Field, SegmentedTabs } from './campusUi';
import type { CpdailyCcPerson } from './contracts';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
import {
  COMMON_REGIONS,
  completeShortReasonClient,
  COURSE_TIME_SLOTS,
  formatLeaveDuration,
  QUICK_LEAVE_REASONS,
  splitDestination,
} from './cpdailyPresentation';

export {
  COMMON_REGIONS,
  completeShortReasonClient,
  COURSE_TIME_SLOTS,
  formatLeaveDuration,
  QUICK_LEAVE_REASONS,
  splitDestination,
};

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'] as const;

export async function openCpdailyApp() {
  try {
    if (await NativeModules.AustCpdaily?.open()) return;
  } catch {
    // Keep user in the current screen on launch error.
  }
  Alert.alert('无法打开今日校园 App', '请确认手机已安装今日校园，再从系统桌面打开。');
}

function addDays(baseIso: string, offset: number): string {
  const ms = Date.parse(`${baseIso}T00:00:00Z`) + offset * 86_400_000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function dayLabel(iso: string, today: string): string {
  const parsed = new Date(`${iso}T00:00:00Z`);
  const wk = '日一二三四五六'[parsed.getUTCDay()] ?? '';
  const md = `${iso.slice(5, 7)}-${iso.slice(8, 10)}`;
  if (iso === today) return `今天 (${md})`;
  if (iso === addDays(today, 1)) return `明天 (${md})`;
  if (iso === addDays(today, 2)) return `后天 (${md})`;
  return `${md} 周${wk}`;
}

function splitDateTime(val: string, fallbackDay: string, fallbackClock: string): { day: string; hour: string; minute: string } {
  const m = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}):(\d{2})$/.exec(val.trim());
  if (m) return { day: m[1], hour: m[2], minute: m[3] };
  const [fh, fm] = fallbackClock.split(':');
  return { day: fallbackDay, hour: fh, minute: fm };
}

/** Official Cpdaily-style Date & Hour:Minute selector with 1-tap AUST course period presets. */
export function CpdailyTimePickerModal({
  visible, initialTarget = 'start', start, end, onClose, onApply,
}: {
  visible: boolean;
  initialTarget?: 'start' | 'end';
  start: string;
  end: string;
  onClose: () => void;
  onApply: (nextStart: string, nextEnd: string) => void;
}) {
  const today = useMemo(() => campusDay(), []);
  const upcomingDays = useMemo(() => Array.from({ length: 14 }, (_, idx) => addDays(today, idx)), [today]);
  const [target, setTarget] = useState<'start' | 'end'>(initialTarget);
  const [sVal, setSVal] = useState(() => splitDateTime(start, today, '14:00'));
  const [eVal, setEVal] = useState(() => splitDateTime(end, start ? splitDateTime(start, today, '14:00').day : today, '17:40'));

  useEffect(() => {
    if (!visible) return;
    setTarget(initialTarget);
    const nextS = splitDateTime(start, today, '14:00');
    const nextE = splitDateTime(end, nextS.day, '17:40');
    setSVal(nextS);
    setEVal(nextE);
  }, [visible, initialTarget, start, end, today]);

  const sFormatted = `${sVal.day} ${sVal.hour}:${sVal.minute}`;
  const eFormatted = `${eVal.day} ${eVal.hour}:${eVal.minute}`;
  const duration = formatLeaveDuration(sFormatted, eFormatted);
  const cur = target === 'start' ? sVal : eVal;
  const setCur = (patch: Partial<typeof sVal>) => {
    if (target === 'start') {
      setSVal(prev => {
        const updated = { ...prev, ...patch };
        if (`${updated.day} ${updated.hour}:${updated.minute}` >= `${eVal.day} ${eVal.hour}:${eVal.minute}` && patch.day) {
          setEVal(ep => ({ ...ep, day: updated.day }));
        }
        return updated;
      });
    } else {
      setEVal(prev => ({ ...prev, ...patch }));
    }
  };

  function applyCoursePreset(slot: { start: string; end: string }) {
    const [sh, sm] = slot.start.split(':');
    const [eh, em] = slot.end.split(':');
    const activeDay = cur.day;
    setSVal({ day: activeDay, hour: sh, minute: sm });
    setEVal({ day: activeDay, hour: eh, minute: em });
  }

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={s.backdrop}>
      <View style={s.sheet}>
        <View style={s.sheetHeader}>
          <Text style={s.sheetTitle}>选择请假时间（今日校园格式）</Text>
          <IconButton name="close" label="关闭" tone="subtle" onPress={onClose} />
        </View>

        <SegmentedTabs
          items={[
            { id: 'start', label: `开始 ${sVal.day.slice(5)} ${sVal.hour}:${sVal.minute}` },
            { id: 'end', label: `结束 ${eVal.day.slice(5)} ${eVal.hour}:${eVal.minute}` },
          ]}
          value={target}
          onChange={setTarget}
        />

        <ScrollView style={{ maxHeight: 430 }} contentContainerStyle={{ gap: 12, paddingVertical: 4 }} showsVerticalScrollIndicator={false}>
          <Text style={s.groupLabel}>1. 选择日期（北京时间）</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.horizRow}>
            {upcomingDays.map(d => (
              <Chip key={d} text={dayLabel(d, today)} selected={cur.day === d} onPress={() => setCur({ day: d })} />
            ))}
          </ScrollView>

          <Text style={s.groupLabel}>2. 快捷套用课程节次（一键同时填好起止时间）</Text>
          <View style={s.wrapRow}>
            {COURSE_TIME_SLOTS.map(slot => {
              const active = `${sVal.hour}:${sVal.minute}` === slot.start && `${eVal.hour}:${eVal.minute}` === slot.end && sVal.day === eVal.day;
              return <Chip key={slot.label} text={slot.label} selected={active} onPress={() => applyCoursePreset(slot)} />;
            })}
          </View>

          <Text style={s.groupLabel}>3. 精确时 : 分（当前正在设置：{target === 'start' ? '开始时刻' : '结束时刻'}）</Text>
          <View style={s.wheelColumns}>
            <View style={s.wheelCol}>
              <Text style={s.wheelColTitle}>小时（时）</Text>
              <View style={s.gridWrap}>
                {HOURS.map(h => (
                  <Pressable key={h} accessibilityRole="button" onPress={() => setCur({ hour: h })}
                    style={[s.timeCell, cur.hour === h && s.timeCellActive]}>
                    <Text style={[s.timeCellText, cur.hour === h && s.timeCellTextActive]}>{h}时</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View style={s.wheelColNarrow}>
              <Text style={s.wheelColTitle}>分钟（分）</Text>
              <View style={s.gridWrap}>
                {MINUTES.map(m => (
                  <Pressable key={m} accessibilityRole="button" onPress={() => setCur({ minute: m })}
                    style={[s.timeCell, cur.minute === m && s.timeCellActive]}>
                    <Text style={[s.timeCellText, cur.minute === m && s.timeCellTextActive]}>{m}分</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
        </ScrollView>

        <View style={s.summaryBar}>
          <Icon name="time-outline" size={16} color={duration ? colors.forest : colors.warn} />
          <Text style={[s.summaryText, !duration && { color: colors.warn }]}>
            {duration ? `请假时长：共 ${duration}` : '结束时间须晚于开始时间'}
          </Text>
        </View>

        <View style={c.row}>
          <Button title="取消" quiet onPress={onClose} />
          <Button title="确定使用该时间" disabled={!duration} onPress={() => { onApply(sFormatted, eFormatted); onClose(); }} />
        </View>
      </View>
    </View>
  </Modal>;
}

/** Official Cpdaily-style CC Person (抄录人/抄送人: 老师 & 学生) search & history selector modal. */
export function CpdailyCcPickerModal({
  visible, api, selected, onClose, onApply, onAuthNeeded,
}: {
  visible: boolean;
  api: CampusApi;
  selected: CpdailyCcPerson[];
  onClose: () => void;
  onApply: (next: CpdailyCcPerson[]) => void;
  onAuthNeeded?: () => void;
}) {
  const [role, setRole] = useState<'teacher' | 'student'>('teacher');
  const [keyword, setKeyword] = useState('');
  const [rows, setRows] = useState<CpdailyCcPerson[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<CpdailyCcPerson[]>(selected);

  useEffect(() => {
    if (visible) setPicked(selected);
  }, [visible, selected]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const list = await api.cpdailyCcCandidates(role, keyword.trim(), controller.signal);
        if (!controller.signal.aborted) setRows(list);
      } catch (err) {
        if (!controller.signal.aborted) {
          const msg = errorMessage(err);
          setError(msg);
          if (msg.includes('授权今日校园')) onAuthNeeded?.();
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, keyword.trim() ? 260 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [visible, role, keyword, api, onAuthNeeded]);

  function togglePerson(person: CpdailyCcPerson) {
    setPicked(prev => prev.some(p => p.id === person.id)
      ? prev.filter(p => p.id !== person.id)
      : [...prev, person].slice(0, 20));
  }

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={s.backdrop}>
      <View style={s.sheet}>
        <View style={s.sheetHeader}>
          <Text style={s.sheetTitle}>选择抄录人（抄送老师 / 学生）</Text>
          <IconButton name="close" label="关闭" tone="subtle" onPress={onClose} />
        </View>

        <SegmentedTabs
          items={[
            { id: 'teacher', label: '老师' },
            { id: 'student', label: '学生' },
          ]}
          value={role}
          onChange={next => { setRole(next); setKeyword(''); }}
        />

        <Field
          placeholder={role === 'teacher' ? '输入老师姓名检索（留空显示上次抄送与历史）' : '输入学生姓名或学号检索'}
          accessibilityLabel="搜索抄录人"
          value={keyword}
          onChangeText={setKeyword}
          maxLength={40}
        />

        {picked.length > 0 && (
          <View style={s.wrapRow}>
            {picked.map(p => (
              <Chip key={p.id} text={`${p.name}（${p.personType === 1 ? '学生' : '老师'}） ✕`} selected
                onPress={() => togglePerson(p)} />
            ))}
          </View>
        )}

        <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
          {loading ? <StatusBox title="正在读取抄录人名单…" busy />
            : error ? <StatusBox title="读取未完成">{error}</StatusBox>
            : rows.length === 0 ? <Text style={styles.subtitle}>
              {keyword.trim() ? '未找到匹配的师生，请换个姓名或学号关键词。' : '暂无历史抄送记录，可在上方搜索框输入姓名查找。'}
            </Text>
            : rows.map(item => {
              const checked = picked.some(p => p.id === item.id);
              return <Pressable key={item.id} accessibilityRole="checkbox" accessibilityState={{ checked }}
                onPress={() => togglePerson(item)} style={[s.personRow, checked && s.personRowActive]}>
                <Icon name={checked ? 'checkbox' : 'square-outline'} size={19} color={checked ? colors.forest : colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={s.personName}>{item.label || item.name}</Text>
                  <Text style={s.personMeta}>{item.personType === 1 ? '学生' : '教职工'}{item.source ? ` · ${item.source}` : ''}</Text>
                </View>
              </Pressable>;
            })}
        </ScrollView>

        <View style={c.row}>
          <Button title="取消" quiet onPress={onClose} />
          <Button title={`确认已选（${picked.length}人）`} onPress={() => { onApply(picked); onClose(); }} />
        </View>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1, backgroundColor: 'rgba(24,24,27,0.42)', justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 18, paddingTop: 14, paddingBottom: 22, gap: 12,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 16.5, fontWeight: '800', color: colors.ink },
  groupLabel: { fontSize: 12.5, fontWeight: '700', color: colors.inkSoft },
  horizRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  wheelColumns: { flexDirection: 'row', gap: 10 },
  wheelCol: { flex: 1.5, gap: 6 },
  wheelColNarrow: { flex: 1, gap: 6 },
  wheelColTitle: { fontSize: 11.5, fontWeight: '700', color: colors.muted },
  gridWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  timeCell: {
    paddingHorizontal: 9, paddingVertical: 7, borderRadius: 10,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper,
  },
  timeCellActive: {
    backgroundColor: colors.forest, borderColor: colors.forest,
  },
  timeCellText: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  timeCellTextActive: { color: colors.white, fontWeight: '700' },
  summaryBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.soft, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12,
  },
  summaryText: { fontSize: 13, fontWeight: '700', color: colors.forest },
  personRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
  },
  personRowActive: { borderColor: colors.forest, backgroundColor: colors.soft },
  personName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  personMeta: { fontSize: 11.5, color: colors.muted },
});
