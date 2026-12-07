import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ClassroomSlot } from './contracts';
import { colors, styles } from './ui';

const stateLabel = { AVAILABLE: '未排课', OCCUPIED: '占用', UNKNOWN: '未知' } as const;

/** Formats a server-provided teaching interval without deriving it from the period number. */
export function periodTime(slot: Pick<ClassroomSlot, 'start' | 'end'>) {
  return slot.start && slot.end ? `${slot.start.slice(0, 5)}–${slot.end.slice(0, 5)}` : '';
}

/** Shows 12 teaching periods in two rows, highlighting available rooms cleanly. */
export function ClassroomGrid({ slots, current }: { slots: ClassroomSlot[]; current?: number | null }) {
  const [selected, setSelected] = useState<number | null>(null);
  const byUnit = new Map(slots.map(slot => [slot.unit, slot]));
  const active = byUnit.get(selected ?? current ?? 0);
  return <View style={grid.root}>
    {[1, 7].map(first => <View style={grid.row} key={first}>
      {Array.from({ length: 6 }, (_, index) => {
        const unit = first + index;
        const slot = byUnit.get(unit);
        const status = slot?.status ?? 'UNKNOWN';
        const label = `第${unit}节 · ${stateLabel[status]}`;
        return <Pressable accessibilityRole="button" accessibilityLabel={[label, slot && periodTime(slot)].filter(Boolean).join('，')}
          accessibilityState={{ selected: unit === selected }} key={unit} onPress={() => setSelected(unit)}
          style={[
            grid.tile,
            status === 'AVAILABLE' && grid.available,
            status === 'OCCUPIED' && grid.occupied,
            status === 'UNKNOWN' && grid.unknown,
            (unit === selected || unit === current) && grid.highlight,
          ]}>
          <Text style={[grid.number, status === 'AVAILABLE' && grid.availableText, status === 'OCCUPIED' && grid.occupiedText]}>{unit}</Text>
          <Text style={[grid.symbol, status === 'AVAILABLE' && grid.availableText, status === 'OCCUPIED' && grid.occupiedText]}>{status === 'UNKNOWN' ? '·' : '节'}</Text>
        </Pressable>;
      })}
    </View>)}
    {(active || selected) != null && <Text style={styles.subtitle}>
      {active ? [`第${active.unit}节`, periodTime(active), stateLabel[active.status]].filter(Boolean).join(' · ')
        : `第${selected}节 · 暂无排课数据`}
    </Text>}
  </View>;
}

/** Labels occupied, unoccupied and unknown periods using the same visual styles as the tiles. */
export function ClassroomLegend() {
  return <View style={grid.legend}>
    {(['AVAILABLE', 'OCCUPIED', 'UNKNOWN'] as const).map(status => <View style={grid.legendItem} key={status}>
      <View style={[grid.swatch, status === 'AVAILABLE' && grid.available, status === 'OCCUPIED' && grid.occupied, status === 'UNKNOWN' && grid.unknown]} />
      <Text style={styles.subtitle}>{stateLabel[status]}</Text>
    </View>)}
  </View>;
}

const grid = StyleSheet.create({
  root: { gap: 8 },
  row: { flexDirection: 'row', gap: 6 },
  tile: {
    flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
  },
  available: { backgroundColor: colors.mint, borderColor: '#BCE4D5' },
  occupied: { backgroundColor: colors.stone, borderColor: colors.line },
  unknown: { backgroundColor: colors.paper, borderStyle: 'dashed', borderColor: colors.lineStrong },
  highlight: { borderWidth: 2, borderColor: colors.forest },
  number: { color: colors.ink, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  symbol: { color: colors.muted, fontSize: 9.5 },
  availableText: { color: '#0F6B54' },
  occupiedText: { color: colors.muted },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  swatch: { width: 14, height: 14, borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
});
