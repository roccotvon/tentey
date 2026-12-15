/** Small date helpers: request validation and showing times the way the user reads them. */

import { z } from 'zod';

/** An ISO 8601 date or date-time the JS Date parser accepts. */
export const IsoDate = z
  .string()
  .max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)), 'must be an ISO 8601 date');

/** An IANA time zone ("America/New_York"); unknown ones fall back to UTC when shown. */
export const TimeZone = z.string().trim().min(1).max(64);

export function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

/** "Mon, Dec 14, 2026, 3:05 PM" in the user's zone. */
export function localTime(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone(timeZone),
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

/** Just the clock time, "3:05 PM", in the user's zone. */
export function localClock(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', { timeZone: safeZone(timeZone), hour: 'numeric', minute: '2-digit' }).format(d);
}

/** Minutes between two ISO times, at least 0. */
export function minutesBetween(a: string, b: string): number {
  return Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60_000));
}

/** A due date the model wrote: kept when it is YYYY-MM-DD or YYYY-MM-DDTHH:mm(:ss), otherwise dropped. */
export function cleanDue(due: string): string | undefined {
  const s = due.trim();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(s)) return undefined;
  return Number.isNaN(Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s)) ? undefined : s;
}
