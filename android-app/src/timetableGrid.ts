import type { Exam } from './examPresentation';
import type { CourseOccurrence } from './contracts';

const bands = [
  { first: 1, last: 2, start: '08:00', end: '09:40', compact: false },
  { first: 3, last: 4, start: '10:00', end: '11:40', compact: false },
  { first: 5, last: 6, start: '14:00', end: '15:40', compact: false },
  { first: 7, last: 8, start: '16:00', end: '17:40', compact: false },
  { first: 9, last: 9, start: '17:50', end: '18:35', compact: true },
  { first: 10, last: 11, start: '19:20', end: '21:00', compact: false },
  { first: 12, last: 12, start: '21:10', end: '21:55', compact: true },
];

/**
 * Groups visible occurrences into stable seven-day rows.
 * @param days Dates from Monday through Sunday in ISO format.
 * @param courses Verified course occurrences for the selected interval.
 * @returns Section rows (including empty periods) plus chronological custom-time rows.
 */
export function timetableRows(days: readonly string[], courses: readonly CourseOccurrence[], exams: readonly Exam[] = []) {
  const rows = bands.map(band => ({
    key: `unit-${band.first}`, label: band.first === band.last ? String(band.first) : `${band.first}–${band.last}`,
    sort: band.start, start: band.start, end: band.end, compact: band.compact,
    cells: days.map((): CourseOccurrence[] => []), examCells: days.map((): Exam[] => []),
  }));
  const extra = new Map<string, typeof rows[number]>();
  for (const item of courses) {
    const dayIndex = days.indexOf(item.course.date);
    if (dayIndex < 0) continue;
    const start = item.course.startTime.slice(0, 5);
    const end = item.course.endTime.slice(0, 5);
    const firstUnit = item.course.startUnit;
    const lastUnit = item.course.endUnit ?? firstUnit;
    const matchedIndices = firstUnit != null
      ? bands.flatMap((band, idx) => firstUnit <= band.last && (lastUnit ?? firstUnit) >= band.first ? [idx] : [])
      : bands.flatMap((band, idx) => start < band.end && band.start < end ? [idx] : []);
    if (matchedIndices.length > 0) {
      for (const index of matchedIndices) {
        rows[index].cells[dayIndex].push(item);
      }
    } else {
      const key = `${start}-${end}`;
      const row = extra.get(key) ?? { key, label: '自定', sort: start, start, end, compact: false, cells: days.map((): CourseOccurrence[] => []), examCells: days.map((): Exam[] => []) };
      row.cells[dayIndex].push(item);
      extra.set(key, row);
    }
  }
  for (const exam of exams) {
    const dayIndex = days.indexOf(exam.day);
    if (dayIndex < 0) continue;
    const key = 'exam-' + exam.start + '-' + exam.end;
    const row = extra.get(key) ?? { key, label: '考试', sort: exam.start, start: exam.start, end: exam.end,
      compact: false, cells: days.map((): CourseOccurrence[] => []), examCells: days.map((): Exam[] => []) };
    row.examCells[dayIndex].push(exam);
    extra.set(key, row);
  }
  return [...rows, ...extra.values()].sort((left, right) => left.sort.localeCompare(right.sort)).map(row => ({
    ...row, cells: row.cells.map(items => [...items].sort((left, right) => left.course.startTime.localeCompare(right.course.startTime))),
  }));
}

/**
 * Gives the same official course its color on different dates and weeks.
 * @param course Identifying fields of the verified course.
 * @returns Index of the course's accent in the project palette.
 */
export function courseAccent(course: CourseOccurrence['course']) {
  let hash = 0;
  for (const character of course.courseCode || course.courseName) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash % 3;
}

/**
 * @param horizontal Signed horizontal gesture distance.
 * @param vertical Signed vertical gesture distance.
 * @param minimum Activation threshold in density-independent pixels.
 * @returns -1 for the previous week, 1 for the next week, or 0 for a tap or vertical scroll.
 */
export function swipeWeek(horizontal: number, vertical: number, minimum = 60) {
  return Math.abs(horizontal) >= minimum && Math.abs(horizontal) > Math.abs(vertical) * 1.5
    ? (horizontal < 0 ? 1 : -1) : 0;
}

/** Reserve more space for occupied rows without making extra classes or exams extend the grid. */
export function timetableLayout(rows: ReturnType<typeof timetableRows>, height: number) {
  const weights = rows.map(row => {
    const count = Math.max(...row.cells.map((items, i) => items.length + row.examCells[i].length));
    return count > 1 ? 1.35 : count ? 1 : row.compact ? 0.55 : 0.8;
  });
  const unit = height / weights.reduce((sum, value) => sum + value, 0);
  return weights.map(weight => ({ weight, height: weight * unit }));
}
