import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { AppState, BackHandler, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { errorMessage } from './api';
import { MotionPressable } from './motion';
import { colors, Icon, radius, spacing, StatusBox, styles, touchTarget } from './ui';
import { useRemote } from './useRemote';

const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Returns the calendar day in Shanghai regardless of the device time zone. */
export function campusDay(instant = new Date()) {
  return dayFormat.format(instant);
}

/** Advances a canonical calendar day by days without local DST effects. */
export function shiftDay(day: string, days: number) {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Returns the Monday containing day. */
export function monday(day = campusDay()) {
  return shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** Validates an entered calendar date, including invalid month/day combinations. */
export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

/** Formats the observed millisecond timestamp or explicit ISO timestamp in Shanghai. */
export function sourceTime(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const raw = String(value);
  if (!/^\d{13}$/.test(raw) && !/^\d{4}-\d{2}-\d{2}T/.test(raw)) return '';
  const parsed = new Date(/^\d{13}$/.test(raw) ? Number(raw) : raw);
  if (!Number.isFinite(parsed.getTime())) return '';
  const parts = timeFormat.formatToParts(parsed);
  const { month, day, hour, minute } = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${month}/${day} ${hour}:${minute}`;
}

/** Loads a private view with cancellation plus revalidation on return to the foreground. */
export function useCampusRead<T>(active: boolean, read: (signal: AbortSignal) => Promise<T>, foreground = true) {
  const value = useRemote(active, read);
  const refresh = value.retry;
  useEffect(() => {
    if (!active || !foreground) return;
    let pausedAt = 0;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') pausedAt = Date.now();
      if (state === 'active' && pausedAt && Date.now() - pausedAt >= 30_000) { pausedAt = 0; refresh(); }
    });
    return () => sub.remove();
  }, [active, foreground, refresh]);
  return value;
}

/** Wraps stable read callbacks for screens that share a single occurrence ID. */
export function useCampusDetail<T>(id: string, read: (id: string, signal: AbortSignal) => Promise<T>) {
  const fetchRow = useCallback((signal: AbortSignal) => read(id, signal), [id, read]);
  return useCampusRead(true, fetchRow);
}

export function useScreenBack(enabled: boolean, close: () => void) {
  const handler = useRef(close);
  handler.current = close;
  useEffect(() => {
    if (!enabled) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { handler.current(); return true; });
    return () => listener.remove();
  }, [enabled]);
}

/** Renders an accessible pill chip with tactile spring feedback. */
export function Chip({ text, onPress, selected = false, testID }: { text: string; onPress: () => void; selected?: boolean; testID?: string }) {
  return <MotionPressable accessibilityRole="button" accessibilityState={{ selected }} hitSlop={3} testID={testID} onPress={onPress} scaleTo={0.96}
    style={[c.chip, selected && c.chipActive]}>
    <Text style={[c.chipText, selected && c.chipActiveText]}>{text}</Text>
  </MotionPressable>;
}

/** Renders a light-office segmented tab switch inside a warm stone track. */
export function SegmentedTabs<T extends string>({ items, value, onChange }: {
  items: readonly { id: T; label: string; testID?: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return <View style={c.segmentTrack}>
    {items.map(item => {
      const selected = item.id === value;
      return <MotionPressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected }}
        testID={item.testID} onPress={() => onChange(item.id)} scaleTo={0.98}
        style={[c.segmentItem, selected && c.segmentActive]}>
        <Text style={[c.segmentText, selected && c.segmentActiveText]}>{item.label}</Text>
      </MotionPressable>;
    })}
  </View>;
}

/** Renders a clean editorial paper card surface. */
export function Panel({ children }: { children: ReactNode }) { return <View style={c.panel}>{children}</View>; }

/** Renders a key-value metadata row inside detail panels. */
export function InfoRow({ label, value }: { label: string; value: string }) {
  return <View style={c.infoRow}>
    <Text style={c.infoLabel}>{label}</Text>
    <Text selectable style={c.infoValue}>{value}</Text>
  </View>;
}

/** Renders a touchable linked card with crisp subtle elevation. */
export function LinkCard({ title, meta, onPress, testID, icon }: {
  title: string; meta?: string; onPress: () => void; testID?: string;
  icon?: Parameters<typeof Icon>[0]['name'];
}) {
  return <MotionPressable accessibilityRole="button" onPress={onPress} testID={testID} style={c.link} scaleTo={0.985}>
    {icon ? <View style={c.linkIcon}><Icon name={icon} color={colors.forest} size={17} /></View> : null}
    <View style={c.grow}>
      <Text style={c.label}>{title}</Text>
      {meta ? <Text style={styles.subtitle}>{meta}</Text> : null}
    </View>
    <Icon name="chevron-forward" color={colors.muted} size={15} />
  </MotionPressable>;
}

/** Renders a clean semantic status pill. */
export function StatusBadge({ text, warning = false }: { text: string; warning?: boolean }) {
  return <View style={[c.badgeWrap, warning && c.badgeWrapWarning]}>
    <View style={[c.badgeDot, warning && c.badgeDotWarning]} />
    <Text style={[c.badgeText, warning && c.badgeTextWarning]}>{text}</Text>
  </View>;
}

/** Renders a refined light-office text input across forms. */
export function Field(props: TextInputProps) {
  return <TextInput placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} {...props} style={[c.input, props.style]} />;
}

/** Maps a transient request problem into a retry surface. */
export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <StatusBox title="暂时无法读取" action={{ title: '重试', run: retry }}>{typeof error === 'string' ? error : errorMessage(error)}</StatusBox>;
}

export const c = StyleSheet.create({
  panel: {
    backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1,
    borderRadius: radius.card, padding: spacing.lg, gap: spacing.md,
    boxShadow: '0 2px 10px rgba(24,24,27,0.03)',
  },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  column: { gap: 12 },
  grow: { flex: 1, gap: 3 },
  label: { color: colors.ink, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  eyebrow: { color: colors.forest, fontSize: 11.5, fontWeight: '700', letterSpacing: 0.7 },
  chip: {
    minHeight: 42, maxWidth: '100%', borderRadius: 21, paddingHorizontal: 13, paddingVertical: 8,
    justifyContent: 'center', alignItems: 'center',
    backgroundColor: colors.white, borderColor: colors.line, borderWidth: 1,
  },
  chipActive: { backgroundColor: colors.forest, borderColor: colors.forest },
  chipText: { color: colors.inkSoft, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  chipActiveText: { color: colors.white, fontWeight: '700' },
  segmentTrack: {
    flexDirection: 'row', backgroundColor: colors.stone, borderRadius: 16, padding: 4, gap: 4,
  },
  segmentItem: {
    flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 6,
  },
  segmentActive: {
    backgroundColor: colors.white,
    boxShadow: '0 1px 4px rgba(24,24,27,0.08)',
  },
  segmentText: { color: colors.muted, fontSize: 13.5, fontWeight: '600', textAlign: 'center' },
  segmentActiveText: { color: colors.forestDeep, fontWeight: '700' },
  input: {
    minHeight: touchTarget, borderRadius: radius.control, borderColor: colors.line, borderWidth: 1,
    backgroundColor: colors.paper, color: colors.ink, paddingHorizontal: 14, fontSize: 14,
  },
  badgeWrap: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.mint, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12,
  },
  badgeWrapWarning: { backgroundColor: colors.warm },
  badgeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.teal },
  badgeDotWarning: { backgroundColor: colors.amber },
  badgeText: { color: '#0F6B54', fontSize: 12, fontWeight: '700' },
  badgeTextWarning: { color: colors.warn },
  badge: { alignSelf: 'flex-start', color: '#0F6B54', backgroundColor: colors.mint, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12, fontSize: 12, fontWeight: '700' },
  badgeWarning: { color: colors.warn, backgroundColor: colors.warm },
  link: {
    minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: colors.white, borderRadius: 16, borderColor: colors.line, borderWidth: 1,
    paddingHorizontal: 14, paddingVertical: 12,
    boxShadow: '0 2px 8px rgba(24,24,27,0.025)',
  },
  linkIcon: {
    width: 34, height: 34, borderRadius: 10, backgroundColor: colors.soft,
    alignItems: 'center', justifyContent: 'center',
  },
  infoRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12,
    paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  infoLabel: { fontSize: 13, color: colors.muted, minWidth: 74 },
  infoValue: { flex: 1, fontSize: 13.5, color: colors.ink, fontWeight: '600', textAlign: 'right', lineHeight: 20 },
});
