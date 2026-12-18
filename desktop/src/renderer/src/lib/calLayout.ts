/**
 * Where things go in a day column of the week view. Events that overlap sit side by side, as in
 * Google Calendar, instead of on top of each other. Short events get room for a line of text, and
 * that room counts when deciding what overlaps, so nothing hides behind a neighbour.
 */

export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** The smallest an event is drawn, in pixels, so its title fits. */
export const MIN_BLOCK = 20;

export type Placed<T> = { item: T; top: number; height: number; s: number; e: number; col: number; cols: number };

export function layoutDay<T>(items: { item: T; s: number; e: number }[], day: number, hourPx: number): Placed<T>[] {
  const end = day + DAY_MS;
  const minMs = (MIN_BLOCK / hourPx) * HOUR_MS;
  const parts = items
    .filter((x) => x.e > day && x.s < end)
    .map((x) => {
      const s = Math.max(x.s, day);
      const e = Math.min(x.e, end);
      return { item: x.item, s, e, ve: Math.max(e, s + minMs) };
    })
    .sort((a, b) => a.s - b.s || b.ve - a.ve);

  const out: Placed<T>[] = [];
  let cluster: Placed<T>[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const p of cluster) p.cols = colEnds.length;
    cluster = [];
    colEnds = [];
  };
  for (const p of parts) {
    if (p.s >= clusterEnd) {
      close();
      clusterEnd = -Infinity;
    }
    let col = colEnds.findIndex((t) => t <= p.s);
    if (col < 0) col = colEnds.push(0) - 1;
    colEnds[col] = p.ve;
    clusterEnd = Math.max(clusterEnd, p.ve);
    const placed: Placed<T> = {
      item: p.item,
      s: p.s,
      e: p.e,
      top: ((p.s - day) / HOUR_MS) * hourPx,
      height: Math.max(((p.e - p.s) / HOUR_MS) * hourPx, MIN_BLOCK),
      col,
      cols: 1,
    };
    cluster.push(placed);
    out.push(placed);
  }
  close();
  return out;
}

/** The hours worth showing for a week: the working day, stretched to fit anything earlier or later. */
export function busyHours(spans: [number, number][], week: number): [number, number] {
  let a = 8;
  let b = 18;
  for (const [s, e] of spans) {
    if (e <= week || s >= week + 7 * DAY_MS) continue;
    const sd = new Date(s);
    const ed = new Date(e);
    // Something running past midnight fills the whole day, so it doesn't stretch the view.
    if (e - s >= 20 * HOUR_MS || sd.toDateString() !== new Date(e - 1).toDateString()) continue;
    a = Math.min(a, sd.getHours());
    b = Math.max(b, ed.getHours() + (ed.getMinutes() ? 1 : 0));
  }
  return [Math.max(0, a - 1), Math.min(24, b + 1)];
}
