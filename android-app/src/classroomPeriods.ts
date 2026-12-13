import type { DailyClassroom } from './contracts';

export function freePair(room: Pick<DailyClassroom, 'units' | 'freeUnits'>, first: number) {
  return [first, first + 1].every(unit => room.units?.length
    ? room.units.some(slot => slot.unit === unit && slot.status === 'AVAILABLE')
    : room.freeUnits.some(slot => slot.unit === unit));
}
