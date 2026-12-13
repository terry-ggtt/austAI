import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { MotionPressable } from './motion';
import type { Notice } from './contracts';

/** Light theme roles. Foreground accents are tuned for contrast on white surfaces. */
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, page: 20, xl: 24 } as const;
export const radius = { control: 12, card: 16, pill: 24 } as const;
export const touchTarget = 48;
export const colors = {
  paper: '#F5F7FB',
  white: '#FFFFFF',
  surface: '#FFFFFF',
  stone: '#EAF0F6',
  stoneDeep: '#E5E5DF',
  ink: '#20252B',
  inkSoft: '#3F3F46',
  muted: '#58677B',
  forest: '#2867BE',
  forestDeep: '#1E3F9E',
  soft: '#EEF3FF',
  mint: '#E8F6F1',
  line: '#E2E8F0',
  lineStrong: '#D5D5CE',
  gold: '#C4EDE0',
  warn: '#8A5616',
  warm: '#FEF6E7',
  warmLine: '#F0DCB8',
  teal: '#147C66',
  violet: '#6246B2',
  violetSoft: '#F3EFFD',
  rose: '#B44560',
  roseSoft: '#FDF0F3',
  amber: '#B46918',
  amberSoft: '#FEF4E6',
  slateBlue: '#3B6694',
  slateBlueSoft: '#ECF3FA',
  danger: '#C93B4B',
  dangerSoft: '#FDEEEF',
};

type IconName = keyof typeof Ionicons.glyphMap;

export function Icon({ name, size = 19, color = colors.ink }: { name: IconName; size?: number; color?: string }) {
  return <Ionicons name={name} color={color} size={size} importantForAccessibility="no" />;
}

/** Spring touch target for back, close, utility and send controls.
 * @param props Accessible label, icon, action, test ID, emphasis and disabled state.
 * @returns Native button; action runs only on an enabled completed press. */
export function IconButton({ label, name, onPress, testID, strong = false, disabled = false, tone = 'surface' }: {
  label: string; name: IconName; onPress: () => void; testID?: string; strong?: boolean; disabled?: boolean;
  tone?: 'surface' | 'subtle' | 'ghost';
}) {
  return (
    <MotionPressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} hitSlop={3}
      onPress={onPress} testID={testID} disabled={disabled}
      style={[
        styles.iconButton,
        tone === 'subtle' && styles.iconSubtle,
        tone === 'ghost' && styles.iconGhost,
        strong && styles.iconStrong,
      ]}>
      <Icon name={name} size={19} color={strong ? colors.white : colors.inkSoft} />
    </MotionPressable>
  );
}

/** Render a prominent or quiet paper-bordered action with spring feedback.
 * @param props Title, optional icon, action, emphasis, disabled state and test ID.
 * @returns Accessible native button; never retries its action. */
export function Button({ title, icon, onPress, quiet = false, disabled = false, busy = false, testID }: {
  title: string; icon?: IconName; onPress: () => void; quiet?: boolean; disabled?: boolean; busy?: boolean; testID?: string;
}) {
  return (
    <MotionPressable accessibilityRole="button" disabled={disabled || busy} accessibilityState={{ disabled: disabled || busy, busy }} onPress={onPress} testID={testID}
      style={[styles.button, quiet && styles.quiet]}>
      {busy ? <ActivityIndicator size="small" color={quiet ? colors.forest : colors.white} />
        : icon ? <Icon name={icon} size={16} color={quiet ? colors.ink : colors.white} /> : null}
      <Text style={[styles.buttonText, quiet && styles.quietText]}>{title}</Text>
    </MotionPressable>
  );
}

/** Editorial page heading with refined scale and optional eyebrow/subtitle. */
export function Heading({ title, subtitle, eyebrow }: { title: string; subtitle?: string; eyebrow?: string }) {
  return <View style={styles.heading}>
    {eyebrow ? <Text style={styles.headingEyebrow}>{eyebrow}</Text> : null}
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
  </View>;
}

/** Loading, error or empty state presented on a calm, elevated paper card. */
export function StatusBox({ title, children, busy = false, icon = 'information-circle-outline', action, testID }: {
  title: string; children?: ReactNode; busy?: boolean; icon?: IconName;
  action?: { title: string; run: () => void }; testID?: string;
}) {
  return (
    <View style={styles.status} testID={testID} accessibilityLiveRegion="polite">
      <View style={styles.statusIcon}>
        {busy ? <ActivityIndicator size="small" color={colors.forest} /> : <Icon name={icon} size={18} color={colors.forest} />}
      </View>
      <View style={styles.statusBody}>
        <Text style={styles.statusTitle}>{title}</Text>
        {typeof children === 'string' ? <Text style={styles.subtitle}>{children}</Text> : children}
        {action ? <View style={styles.retry}><Button title={action.title} onPress={action.run} quiet /></View> : null}
      </View>
    </View>
  );
}

/** Render a refined editorial announcement card with calendar date stamp.
 * @param props Verified notice and navigation callback receiving its database ID.
 * @returns Announcement press target; pressing opens the existing detail route. */
export function NoticeRow({ item, open }: { item: Notice; open: (id: number) => void }) {
  return (
    <MotionPressable accessibilityRole="button" accessibilityLabel={item.title} testID={`notice-${item.id}`}
      onPress={() => open(item.id)} style={styles.notice} scaleTo={0.985}>
      <View style={styles.dateTile}>
        <Text style={styles.day}>{item.publishedAt?.slice(8) ?? '—'}</Text>
        <Text style={styles.month}>{item.publishedAt ? `${Number(item.publishedAt.slice(5, 7))}月` : '日期'}</Text>
      </View>
      <View style={styles.noticeBody}>
        <Text style={styles.noticeTitle} numberOfLines={2}>{item.title}</Text>
        <View style={styles.noticeMetaRow}>
          <Text style={styles.noticeSource} numberOfLines={1}>{item.sourceName || '安徽理工大学'}</Text>
          {item.category ? <Text style={styles.meta}>{item.category}</Text> : null}
          {item.publishedAt ? <Text style={styles.meta}>{item.publishedAt}</Text> : null}
        </View>
      </View>
      <Icon name="chevron-forward" size={15} color={colors.muted} />
    </MotionPressable>
  );
}

export const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.paper },
  content: { paddingHorizontal: spacing.page, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10, gap: 4 },
  headingEyebrow: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.forest, letterSpacing: 0.8, textTransform: 'uppercase' },
  title: { fontSize: 26, lineHeight: 33, fontWeight: '800', color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: 13, lineHeight: 20, color: colors.muted },
  sectionTitle: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: colors.ink, letterSpacing: -0.2 },
  iconButton: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 1px 4px rgba(24,24,27,0.04)',
  },
  iconSubtle: { backgroundColor: colors.stone, borderColor: 'transparent', boxShadow: 'none' },
  iconGhost: { backgroundColor: 'transparent', borderColor: 'transparent', boxShadow: 'none' },
  iconStrong: { backgroundColor: colors.forest, borderColor: colors.forest, boxShadow: '0 2px 8px rgba(43,92,230,0.22)' },
  dim: { opacity: 0.65 },
  button: {
    minHeight: touchTarget, borderRadius: radius.control, paddingHorizontal: spacing.lg, paddingVertical: 10, gap: spacing.sm,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.forest,
    boxShadow: '0 2px 8px rgba(24,24,27,0.10)',
  },
  quiet: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, boxShadow: '0 1px 3px rgba(24,24,27,0.03)' },
  buttonText: { flexShrink: 1, textAlign: 'center', fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.white },
  quietText: { color: colors.ink },
  status: {
    gap: spacing.md, flexDirection: 'row', alignItems: 'flex-start', borderRadius: radius.card, padding: spacing.lg,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
    boxShadow: '0 2px 8px rgba(24,24,27,0.025)',
  },
  statusIcon: { borderRadius: 12, width: 36, height: 36, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  statusBody: { flex: 1, gap: 4 },
  statusTitle: { color: colors.ink, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  retry: { alignSelf: 'flex-start', marginTop: 6 },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: 13,
    paddingHorizontal: 14, paddingVertical: 13, minHeight: 78,
    borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
    boxShadow: '0 2px 8px rgba(24,24,27,0.028)',
  },
  dateTile: {
    width: 44, height: 48, borderRadius: 12, justifyContent: 'center', alignItems: 'center',
    backgroundColor: colors.stone,
  },
  day: { fontSize: 18, lineHeight: 21, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  month: { fontSize: 10, lineHeight: 13, fontWeight: '600', color: colors.muted },
  noticeBody: { flex: 1, gap: 5 },
  noticeTitle: { fontSize: 14.5, lineHeight: 21, fontWeight: '600', color: colors.ink },
  noticeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  noticeSource: { fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.forest, flexShrink: 1 },
  meta: { fontSize: 11.5, lineHeight: 16, color: colors.muted },
});
