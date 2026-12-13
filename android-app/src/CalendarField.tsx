import { memo, useMemo, useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { campusDay, Field, validDay } from './campusUi';
import { Button, colors, IconButton } from './ui';

/** Preserve direct input and make choosing a valid campus date/time possible without typing separators. */
export function CalendarField({ kind = 'date', value, onChange, label, fallback, disabled, testID }: {
  kind?: 'date' | 'clock'; value: string; onChange: (text: string) => void; label: string;
  fallback?: string; disabled?: boolean; testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const date = kind === 'date';
  const valid = date ? validDay : (v: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
  return <View style={s.field}>
    {!!value && <Text style={s.prefix}>{label.split(' ')[0]}</Text>}
    <Field value={value} onChangeText={onChange} testID={testID} style={s.input}
      editable={!disabled} maxLength={date ? 10 : 5} placeholder={label} accessibilityLabel={label} />
    <IconButton label={'选择' + label} name={date ? 'calendar-outline' : 'time-outline'} tone="ghost"
      disabled={disabled} onPress={() => { Keyboard.dismiss(); setOpen(true); }} />
    {open && <TimePickerModal kind={kind} value={valid(value) ? value : ''}
      fallback={fallback && valid(fallback) ? fallback : date ? campusDay() : '09:00'}
      onClose={() => setOpen(false)} onApply={onChange} />}
  </View>;
}

const ROW_HEIGHT = 46;

const pad = (value: number) => String(value).padStart(2, '0');

const Wheel = memo(function Wheel({ title, from, to, value, onChange }: {
  title: string; from: number; to: number; value: number; onChange: (value: number) => void;
}) {
  const values = useMemo(() => Array.from({ length: to - from + 1 }, (_, index) => from + index), [from, to]);
  const scroll = useRef<ScrollView>(null);
  const initial = Math.max(0, values.indexOf(value));
  return <ScrollView ref={scroll} style={{ flex: 1, height: 5 * ROW_HEIGHT }}
    accessibilityLabel={title} onLayout={() => scroll.current?.scrollTo({ y: initial * ROW_HEIGHT, animated: false })}
    snapToInterval={ROW_HEIGHT} decelerationRate="fast" showsVerticalScrollIndicator={false}
    contentContainerStyle={{ paddingVertical: 2 * ROW_HEIGHT }}
    scrollEventThrottle={32}
    onScroll={event => {
      const index = Math.max(0, Math.min(values.length - 1, Math.round(event.nativeEvent.contentOffset.y / ROW_HEIGHT)));
      onChange(values[index]);
    }}>
    {values.map((item, index) => <Pressable key={item} accessibilityRole="button"
      accessibilityLabel={title + pad(item)} accessibilityState={{ selected: item === value }}
      onPress={() => { onChange(item); scroll.current?.scrollTo({ y: index * ROW_HEIGHT, animated: false }); }}
      style={{ height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: item === value ? colors.ink : colors.muted, opacity: item === value ? 1 : 0.6, fontSize: 18 }}>
        {pad(item)}
      </Text>
    </Pressable>)}
  </ScrollView>;
});

export function TimePickerModal({ kind, value, fallback, onClose, onApply }: {
  kind: 'date' | 'clock'; value: string; fallback: string; onClose: () => void; onApply: (value: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [initial] = useState(() => (value || fallback).split(kind === 'date' ? '-' : ':').map(Number));
  const [year, setYear] = useState(kind === 'date' ? initial[0] : Number(campusDay().slice(0, 4)));
  const [month, setMonth] = useState(kind === 'date' ? initial[1] : 1);
  const [day, setDay] = useState(initial[2] ?? 1);
  const [hour, setHour] = useState(initial[0]);
  const [minute, setMinute] = useState(initial[1]);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const selectedDay = Math.min(day, maxDay);
  const label = kind === 'date' ? '选择日期' : '选择时分';
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={s.backdrop}>
      <View style={{ backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: insets.bottom + 12, paddingHorizontal: 14 }}>
        <View style={[s.sheetHeader, { paddingVertical: 12 }]}>
          <Button title="取消" quiet onPress={onClose} />
          <Text accessibilityRole="header" style={s.sheetTitle}>{label}</Text>
          <Button title="确认" quiet onPress={() => {
            onApply(kind === 'date' ? year + '-' + pad(month) + '-' + pad(selectedDay) : pad(hour) + ':' + pad(minute));
            onClose();
          }} />
        </View>
        <View style={{ flexDirection: 'row' }}>
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0,
            top: 2 * ROW_HEIGHT, height: ROW_HEIGHT, borderColor: colors.line, borderTopWidth: 1, borderBottomWidth: 1 }} />
          {kind === 'date' ? <>
            <Wheel title="年" from={initial[0] - 5} to={initial[0] + 5} value={year} onChange={setYear} />
            <Wheel title="月" from={1} to={12} value={month} onChange={setMonth} />
            <Wheel key={year + '-' + month} title="日" from={1} to={maxDay} value={selectedDay} onChange={setDay} />
          </> : <>
            <Wheel title="小时" from={0} to={23} value={hour} onChange={setHour} />
            <Wheel title="分钟" from={0} to={59} value={minute} onChange={setMinute} />
          </>}
        </View>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.paper,
    borderColor: colors.line, borderWidth: 1, borderRadius: 12, paddingRight: 3 },
  prefix: { fontSize: 12, fontWeight: '600', color: colors.muted, maxWidth: '34%', paddingLeft: 10 },
  input: { flex: 1, minWidth: 0, borderWidth: 0, paddingHorizontal: 10 },
  backdrop: { flex: 1, backgroundColor: 'rgba(20,32,54,0.42)', justifyContent: 'flex-end' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { flexShrink: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.ink },
});
