import { useEffect, useState } from 'react';
import { Alert, Modal, NativeModules, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { errorMessage, type CampusApi } from './api';
import { c, Chip, Field, SegmentedTabs } from './campusUi';
import type { CpdailyCcPerson, CpdailyChannel } from './contracts';
import { ccPersonLabel } from './cpdailyPresentation';
import { Button, colors, Icon, IconButton, StatusBox, styles } from './ui';
export async function openCpdailyApp() {
  try {
    if (await NativeModules.AustCpdaily?.open()) return;
  } catch {
    // Keep user in the current screen on launch error.
  }
  Alert.alert('无法打开今日校园 App', '请确认手机已安装今日校园，再从系统桌面打开。');
}

async function openOfficialPage(open: () => Promise<boolean> | undefined) {
  try {
    if (await open()) return;
  } catch {
    // Older versions can still launch the official app through its launcher activity.
  }
  await openCpdailyApp();
}

export function openCpdailyLeaveApp() {
  return openOfficialPage(() => NativeModules.AustCpdaily?.openLeave?.());
}

export function openCpdailyCheckinApp(channel: CpdailyChannel) {
  return openOfficialPage(() => NativeModules.AustCpdaily?.openCheckin?.(channel));
}

export { TimePickerModal as CpdailyTimePickerModal } from './CalendarField';

/** Official Cpdaily-style CC Person (抄录人/抄送人: 老师 & 学生) search & history selector modal. */
export function CpdailyCcPickerModal({
  api, selected, onClose, onApply, onAuthNeeded,
}: {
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
  }, [role, keyword, api, onAuthNeeded]);

  function togglePerson(person: CpdailyCcPerson) {
    setPicked(prev => prev.some(p => p.id === person.id)
      ? prev.filter(p => p.id !== person.id)
      : [...prev, person].slice(0, 20));
  }

  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={s.backdrop}>
      <View style={s.sheet}>
        <View style={s.sheetHeader}>
          <Text style={s.sheetTitle}>抄送人</Text>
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
          accessibilityLabel="搜索抄送人"
          value={keyword}
          onChangeText={setKeyword}
          maxLength={40}
        />

        {picked.length > 0 && (
          <View style={s.wrapRow}>
            {picked.map(p => (
              <Chip key={p.id} text={`${ccPersonLabel(p)} ✕`} selected
                onPress={() => togglePerson(p)} />
            ))}
          </View>
        )}

        <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
          {loading ? <StatusBox title="正在读取抄送人名单…" busy />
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
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  personRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
  },
  personRowActive: { borderColor: colors.forest, backgroundColor: colors.soft },
  personName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  personMeta: { fontSize: 11.5, color: colors.muted },
});
