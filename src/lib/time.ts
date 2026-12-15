/** Date and time helpers. Times of day are stored as minutes after midnight. */

export type DateKey = string; // YYYY-MM-DD in local time

const pad = (n: number) => String(n).padStart(2, '0');

export function toDateKey(d: Date): DateKey {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromDateKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function todayKey(): DateKey {
  return toDateKey(new Date());
}

export function addDays(key: DateKey, days: number): DateKey {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

/** Monday-first week containing `key`. */
export function weekOf(key: DateKey): DateKey[] {
  const d = fromDateKey(key);
  const offset = (d.getDay() + 6) % 7;
  const monday = addDays(key, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function nowMinutes(date = new Date()): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** Past midnight and before five: still up, and the night belongs to the day before. */
export const upLate = (now = nowMinutes()): boolean => now < 5 * 60;

/** The day a night's journal page is about: at 1 AM that is still the day they haven't gone to bed on. */
export const journalDay = (): DateKey => (upLate() ? addDays(todayKey(), -1) : todayKey());

/**
 * Past midnight and well before their day starts: they haven't been to bed, so to them the date
 * that has just begun is "tomorrow". The voice server reads the clock the same way (stillUp in
 * server/voice/lib/plan.ts): keep the two in step.
 */
export const stillUp = (dayStart = 7 * 60, now = nowMinutes()): boolean => now < Math.min(5 * 60, dayStart - 60);

export function snap(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step;
}

/** 9:30, 14:00 -> "2:00" with optional meridiem. */
export function formatTime(minutes: number, opts: { meridiem?: boolean } = {}): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const base = `${h12}:${pad(mm)}`;
  if (!opts.meridiem) return base;
  return `${base} ${h24 < 12 ? 'AM' : 'PM'}`;
}

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} hr` : `${h} hr ${r} min`;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function weekdayName(key: DateKey, short = false): string {
  const name = WEEKDAYS[fromDateKey(key).getDay()];
  return short ? name.slice(0, 3) : name;
}

export function monthName(index: number, short = false): string {
  const name = MONTHS[index];
  return short ? name.slice(0, 3) : name;
}

/** "Monday, December 8" */
export function formatLongDate(key: DateKey): string {
  const d = fromDateKey(key);
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "Dec 8" */
export function formatShortDate(key: DateKey): string {
  const d = fromDateKey(key);
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
}

export function dayOfMonth(key: DateKey): number {
  return fromDateKey(key).getDate();
}

export function relativeDayLabel(key: DateKey): string {
  const today = todayKey();
  if (key === today) return 'Today';
  if (key === addDays(today, 1)) return 'Tomorrow';
  if (key === addDays(today, -1)) return 'Yesterday';
  return formatShortDate(key);
}
