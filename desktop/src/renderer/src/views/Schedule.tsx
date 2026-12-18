import { AtSign, Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Loader2, Lock, MapPin, Search, Users, Video, X, ZoomIn, ZoomOut } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { PaneGrip } from '@/components/PaneGrip';
import { GoogleLogo } from '@/components/ProviderLogos';
import { ShareChoice } from '@/components/ShareChoice';
import { connectGoogle as connectKind, disconnectGoogle as disconnectKind, refreshConnections, useConnections } from '@/lib/connections';
import { busyHours, layoutDay } from '@/lib/calLayout';
import { ago, AHEAD_DAYS, busyOf, clock, dayLabel, range, findPeople, freeWindows, type Mine, type Person, publishBusy, type Span, type TheirTimes } from '@/lib/freeBusy';

type Guest = { name: string; email: string; you: boolean; organizer: boolean; reply: 'accepted' | 'declined' | 'tentative' | 'needsAction' };
type GEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  color: string | null;
  location: string | null;
  free?: boolean;
  notes?: string | null;
  link?: string | null;
  join?: string | null;
  guests?: Guest[];
};
const REPLY: Record<Guest['reply'], string> = { accepted: 'Going', declined: 'Declined', tentative: 'Maybe', needsAction: 'No reply yet' };

const LENGTHS = [15, 30, 60];
const lengthLabel = (m: number) => (m < 60 ? `${m} min` : '1 hr');
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Pixels per hour in the week grid before it's fitted to the window. */
const HOUR = 48;
/** The most you can zoom in, in pixels per hour. */
const MAX_HOUR = 160;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Midnight at the start of the Monday of the week holding `ms`. */
function mondayOf(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const addDays = (ms: number, n: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
/** "Today", "Tomorrow" or "Thu, Dec 17", short enough for the side panel. */
function shortDay(ms: number): string {
  const label = dayLabel(ms);
  if (label === 'Today' || label === 'Tomorrow') return label;
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
const hourLabel = (h: number) => (h === 0 ? '' : h === 12 ? 'Noon' : h < 12 ? `${h} AM` : `${h - 12} PM`);

function weekTitle(start: number): string {
  const end = addDays(start, 6);
  const a = new Date(start);
  const b = new Date(end);
  const month = (d: Date, year: boolean) => d.toLocaleDateString(undefined, year ? { month: 'long', year: 'numeric' } : { month: 'long' });
  if (a.getMonth() === b.getMonth()) return month(a, true);
  if (a.getFullYear() === b.getFullYear()) return `${a.toLocaleDateString(undefined, { month: 'short' })} – ${b.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
  return `${a.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })} – ${b.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`;
}

/** The parts of `spans` that fall on the day starting at `day`, as offsets in the column. */
function onDay(spans: Span[], day: number, hour: number): { top: number; height: number; s: number; e: number }[] {
  const end = day + DAY_MS;
  return spans
    .filter(([s, e]) => e > day && s < end)
    .map(([s, e]) => {
      const a = Math.max(s, day);
      const b = Math.min(e, end);
      return { top: ((a - day) / HOUR_MS) * hour, height: Math.max(((b - a) / HOUR_MS) * hour, 18), s: a, e: b };
    });
}

/**
 * Schedule: your week as a calendar, with Find a time beside it. Type someone's @username and
 * their busy times join yours on the calendar, with the times you're both free marked out.
 * You only ever see when they're busy, never what it is. Click a free time to copy it.
 */
export function Schedule({ userId, me, active }: { userId: string; me: string; active: boolean }) {
  // ----- the calendar -----
  const [week, setWeek] = useState(() => mondayOf(Date.now()));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const body = useRef<HTMLDivElement>(null);
  const calRef = useRef<HTMLElement>(null);
  // ----- zoom: the day fits the window; Ctrl+scroll, a pinch or the buttons zoom in and out -----
  const [hourPx, setHourPx] = useState(HOUR);
  const hourRef = useRef(hourPx);
  hourRef.current = hourPx;
  const [bodyH, setBodyH] = useState(0);
  const zoomed = useRef(false);
  const anchor = useRef<{ t: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setBodyH(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** Pixels per hour with the whole day on screen: as far out as it zooms. */
  const fitAll = bodyH ? (bodyH - 10) / 24 : 20;
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const thisWeek = mondayOf(now);
  const lastWeek = mondayOf(now + AHEAD_DAYS * DAY_MS);

  // ----- find a time -----
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);
  const [at, setAt] = useState(0);
  const [username, setUsername] = useState('');
  const [them, setThem] = useState<TheirTimes | null>(null);
  const [error, setError] = useState('');
  const [minutes, setMinutes] = useState(30);
  const [mine, setMine] = useState<Mine | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (username) return;
    const q = query.trim();
    if (q.replace(/^@/, '').length < 2) {
      setFound([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      void findPeople(q)
        .then((p) => {
          setFound(p.filter((x) => x.username !== me));
          setAt(0);
        })
        .catch(() => setFound([]))
        .finally(() => setSearching(false));
    }, 200);
    return () => clearTimeout(t);
  }, [query, me, username]);

  useEffect(() => {
    if (!username) return;
    let live = true;
    setThem(null);
    setError('');
    busyOf(username)
      .then((t) => live && setThem(t))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Couldn’t look up their times.'));
    return () => {
      live = false;
    };
  }, [username]);

  // ----- Google Calendar on this computer -----
  const { gcal } = useConnections();
  const [events, setEvents] = useState<GEvent[]>([]);
  const [gBusy, setGBusy] = useState(false);
  const [gError, setGError] = useState('');
  const from = Math.min(week, thisWeek);
  const to = Math.max(week + 7 * DAY_MS, thisWeek + (AHEAD_DAYS + 7) * DAY_MS);
  // Read every five minutes (and when you change week). A miss keeps what's showing and tries again
  // after 15 seconds, then a minute; only a problem that lasts says anything.
  const [loadedAt, setLoadedAt] = useState(0);
  const [retry, setRetry] = useState(0);
  const misses = useRef(0);
  const tick = Math.floor(now / 300_000);
  useEffect(() => {
    if (!gcal.email) {
      setEvents([]);
      setGError('');
      return;
    }
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    void window.tentey.gcal.events(from, to).then((r) => {
      if (!live) return;
      if (r.ok) {
        misses.current = 0;
        setEvents(r.value);
        setLoadedAt(Date.now());
        setGError('');
        return;
      }
      if (r.code === 'not_connected') return void refreshConnections();
      misses.current += 1;
      if (misses.current >= 2)
        setGError(
          r.code === 'offline'
            ? 'You’re offline. Your calendar updates when you’re back.'
            : r.code === 'denied'
              ? 'Google won’t let Tentey read this calendar. Disconnect and connect it again.'
              : 'Google Calendar isn’t answering right now.',
        );
      if (misses.current <= 3) again = setTimeout(() => live && setRetry((n) => n + 1), misses.current === 1 ? 15_000 : 60_000);
    });
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [gcal.email, from, to, tick, retry]);
  const connectGoogle = async () => {
    setGBusy(true);
    setGError('');
    const r = await connectKind('gcal');
    setGBusy(false);
    if (!r.ok) setGError(r.message);
  };
  const disconnectGoogle = async () => {
    await disconnectKind('gcal');
    setEvents([]);
  };
  const timed = useMemo(() => events.filter((e) => !e.allDay), [events]);
  const gSpans = useMemo<Span[]>(() => timed.filter((e) => !e.free && e.end > now).map((e) => [e.start, e.end] as Span), [timed, now]);
  // Find a time uses your Google Calendar when it's connected here, and shares it if you share.
  const shared = useRef('');
  useEffect(() => {
    if (!gcal.email || !mine || mine.share === 'off') return;
    const ahead = gSpans.filter(([s]) => s < now + AHEAD_DAYS * DAY_MS);
    const key = JSON.stringify(ahead);
    if (key === shared.current) return;
    shared.current = key;
    void publishBusy(userId, ahead);
  }, [gcal.email, gSpans, mine, now, userId]);

  const myBusy = useMemo(() => (gcal.email ? gSpans : mine && mine.share !== 'off' ? mine.busy : []), [gcal.email, gSpans, mine]);
  const theirBusy = them?.shared ? them.busy : [];
  const free = useMemo(() => {
    if (!them?.shared) return [];
    return freeWindows({ mine: myBusy, theirs: them.busy, theirTz: them.tz, minutes, days: 10, now });
  }, [them, myBusy, minutes, now]);
  const freeSpans = useMemo(() => free.flatMap((d) => d.windows), [free]);

  // The hours that matter this week, fitted to the window until you zoom yourself.
  const hours = useMemo(
    () => busyHours([...(gcal.email ? timed.map((e) => [e.start, e.end] as Span) : myBusy), ...theirBusy, ...freeSpans], week),
    [gcal.email, timed, myBusy, theirBusy, freeSpans, week],
  );
  const scrollTo = (t: number, y = 0) => {
    const el = body.current;
    if (el) el.scrollTop = t * hourRef.current - y;
  };
  const fit = useCallback(() => {
    if (!bodyH) return;
    zoomed.current = false;
    const px = Math.max(fitAll, (bodyH - 10) / (hours[1] - hours[0]));
    if (Math.abs(px - hourRef.current) < 0.01) return scrollTo(hours[0]);
    anchor.current = { t: hours[0], y: 0 };
    setHourPx(px);
  }, [bodyH, fitAll, hours]);
  useLayoutEffect(() => {
    if (!zoomed.current) fit();
  }, [fit]);
  // While zooming, the time under the pointer (or the middle) stays where it is.
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    scrollTo(a.t, a.y);
  }, [hourPx]);
  const zoomTo = useCallback(
    (px: number, y?: number) => {
      const el = body.current;
      if (!el) return;
      const next = Math.min(MAX_HOUR, Math.max(fitAll, px));
      if (Math.abs(next - hourRef.current) < 0.01) return;
      const at = y ?? el.clientHeight / 2;
      anchor.current = { t: (el.scrollTop + at) / hourRef.current, y: at };
      zoomed.current = true;
      setHourPx(next);
    },
    [fitAll],
  );
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    // A trackpad pinch arrives as Ctrl+wheel too.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(hourRef.current * Math.exp(-e.deltaY * 0.004), e.clientY - el.getBoundingClientRect().top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  // ----- an event, opened -----
  const [openEv, setOpenEv] = useState<{ ev: GEvent; left: number; top: number; maxHeight: number } | null>(null);
  const openEvent = (ev: GEvent, el: HTMLElement) => {
    const c = calRef.current?.getBoundingClientRect();
    if (!c) return;
    const r = el.getBoundingClientRect();
    const W = 320;
    const left = r.right + W + 12 < c.right ? r.right - c.left + 8 : Math.max(8, r.left - c.left - W - 8);
    const top = Math.min(Math.max(r.top - c.top, 8), Math.max(8, c.height - 320));
    setOpenEv((o) => (o?.ev.id === ev.id ? null : { ev, left, top, maxHeight: c.height - top - 12 }));
  };
  useEffect(() => setOpenEv(null), [week]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') return setOpenEv(null);
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+' || e.code === 'Equal') {
        e.preventDefault();
        zoomTo(hourRef.current * 1.3);
      } else if (e.key === '-' || e.code === 'Minus') {
        e.preventDefault();
        zoomTo(hourRef.current / 1.3);
      } else if (e.key === '0') {
        e.preventDefault();
        fit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, zoomTo, fit]);
  useEffect(() => {
    if (!openEv) return;
    const close = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('.ev-card') && !t.closest('.blk.event') && !t.closest('.cal-allday')) setOpenEv(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [openEv]);

  const pick = (u: string) => {
    const clean = u.trim().replace(/^@/, '').toLowerCase();
    if (clean) setUsername(clean);
  };
  const change = () => {
    setUsername('');
    setThem(null);
    setError('');
    requestAnimationFrame(() => input.current?.select());
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && found.length) {
      e.preventDefault();
      setAt((i) => (i + 1) % found.length);
    } else if (e.key === 'ArrowUp' && found.length) {
      e.preventDefault();
      setAt((i) => (i - 1 + found.length) % found.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const typed = query.trim().replace(/^@/, '').toLowerCase();
      const hit = found[at];
      pick(hit && !searching && hit.username.startsWith(typed) ? hit.username : typed);
    }
  };

  const who = them ? them.name.split(' ')[0] || `@${them.username}` : '';
  const copy = async (s: number, e: number) => {
    try {
      await navigator.clipboard.writeText(`${dayLabel(s)}, ${clock(s)} – ${clock(e)}`);
      setCopied(s);
      setTimeout(() => setCopied((c) => (c === s ? null : c)), 1600);
    } catch {
      /* the clipboard can refuse; the time is on screen anyway */
    }
  };
  /** Shows the week holding a free time, then copies it. */
  const choose = (s: number, e: number) => {
    setWeek(mondayOf(s));
    void copy(s, e);
  };

  const mySide = gcal.email
    ? `Your Google Calendar (${gcal.email}), checked on this computer.`
    : !mine || mine.share === 'off'
      ? 'Your calendar isn’t checked yet. Choose who can find a time with you below, and Tentey on your iPhone shares when you’re busy.'
      : mine.updatedAt
        ? `Your calendar from your iPhone, as of ${ago(mine.updatedAt)}.`
        : 'Open Tentey on your iPhone so your calendar is checked too.';
  const nextFree = freeSpans.slice(0, 6);
  const shown = them?.shared;

  return (
    <div className="sched">
      <PaneGrip name="sched-side" def={300} min={240} max={520} side="right" cap="40%" keepMain={520} label="Resize the Find a time panel" />
      <section className="cal" aria-label="Your week" ref={calRef}>
        <header className="cal-top">
          <h1 key={week}>{weekTitle(week)}</h1>
          <div className="cal-nav">
            {gcal.configured && !gcal.email ? (
              <button type="button" className="btn secondary sm gcal-btn" onClick={() => void connectGoogle()} disabled={gBusy}>
                {gBusy ? <Loader2 size={14} className="spin" /> : <GoogleLogo size={14} />}
                {gBusy ? 'Finish in your browser' : 'Connect Google Calendar'}
              </button>
            ) : null}
            <div className="cal-zoom" role="group" aria-label="Zoom">
              <button type="button" className="icon-btn" aria-label="Zoom out" title="Zoom out (Ctrl+−, or Ctrl+scroll)" onClick={() => zoomTo(hourPx / 1.3)} disabled={hourPx <= fitAll + 0.5}>
                <ZoomOut size={16} strokeWidth={1.9} />
              </button>
              <button type="button" className="icon-btn" aria-label="Zoom in" title="Zoom in (Ctrl+=, or Ctrl+scroll)" onClick={() => zoomTo(hourPx * 1.3)} disabled={hourPx >= MAX_HOUR - 0.5}>
                <ZoomIn size={16} strokeWidth={1.9} />
              </button>
              {zoomed.current ? (
                <button type="button" className="cal-fit" title="Fit the day to the window (Ctrl+0)" onClick={fit}>
                  Fit
                </button>
              ) : null}
            </div>
            <button type="button" className="btn secondary sm" onClick={() => setWeek(thisWeek)} disabled={week === thisWeek}>
              Today
            </button>
            <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))} disabled={week <= addDays(thisWeek, -84)}>
              <ChevronLeft size={18} />
            </button>
            <button type="button" className="icon-btn" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))} disabled={week >= lastWeek}>
              <ChevronRight size={18} />
            </button>
          </div>
        </header>

        <div className="cal-head">
          <span className="cal-gutter" />
          {days.map((d) => {
            const date = new Date(d);
            const today = new Date(now).toDateString() === date.toDateString();
            const allDay = events.filter((e) => e.allDay && e.start < d + DAY_MS && e.end > d);
            return (
              <div key={d} className={`cal-day-head ${today ? 'today' : ''}`}>
                <span>{date.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                <b>{date.getDate()}</b>
                {allDay.slice(0, 2).map((e) => (
                  <button key={e.id} type="button" className="cal-allday" title={e.title} onClick={(ev) => openEvent(e, ev.currentTarget)}>
                    {e.title}
                  </button>
                ))}
                {allDay.length > 2 ? (
                  <button type="button" className="cal-allday more" title={allDay.slice(2).map((e) => e.title).join(', ')} onClick={(ev) => openEvent(allDay[2]!, ev.currentTarget)}>
                    {allDay.length - 2} more
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="cal-body" ref={body}>
          <div className={`cal-grid ${hourPx < 36 ? 'dense' : ''}`} key={week} style={{ height: hourPx * 24, '--hour': `${hourPx}px` } as CSSProperties}>
            <div className="cal-gutter">
              {HOURS.filter((h) => h % (hourPx < 20 ? 3 : hourPx < 30 ? 2 : 1) === 0).map((h) => (
                <span key={h} style={{ top: h * hourPx }}>
                  {hourLabel(h)}
                </span>
              ))}
            </div>
            {days.map((d, i) => {
              const date = new Date(d);
              const weekend = date.getDay() === 0 || date.getDay() === 6;
              const isToday = new Date(now).toDateString() === date.toDateString();
              const past = d + DAY_MS <= now;
              // Yours and theirs share the column only where they overlap; elsewhere each is full width.
              const mineB = onDay(myBusy, d, hourPx);
              const theirB = onDay(theirBusy, d, hourPx);
              const overlaps = (b: { s: number; e: number }, others: { s: number; e: number }[]) => others.some((o) => o.s < b.e && o.e > b.s);
              return (
                <div key={d} className={`cal-col ${weekend ? 'weekend' : ''} ${past ? 'past' : ''}`} style={{ '--i': i } as CSSProperties}>
                  {onDay(freeSpans, d, hourPx).map((b) => (
                    <button
                      key={`f${b.s}`}
                      type="button"
                      className={`blk free ${copied === b.s ? 'copied' : ''} ${b.height < 34 ? 'tight' : ''}`}
                      style={{ top: b.top, height: b.height }}
                      onClick={() => void copy(b.s, b.e)}
                      title={`Free for both: ${clock(b.s)} – ${clock(b.e)}. Click to copy.`}
                    >
                      <b>{copied === b.s ? 'Copied' : 'Free'}</b>
                      <span>{b.height < 34 ? clock(b.s) : range(b.s, b.e)}</span>
                    </button>
                  ))}
                  {gcal.email
                    ? layoutDay(
                        timed.map((e) => ({ item: e, s: e.start, e: e.end })),
                        d,
                        hourPx,
                      ).map((p) => {
                        const e = p.item;
                        const lane = overlaps(p, theirB) ? 50 : 100;
                        const w = lane / p.cols;
                        const tight = p.height < 38;
                        return (
                          <button
                            key={e.id}
                            type="button"
                            className={`blk mine event ${e.free ? 'free-ev' : ''} ${tight ? 'tight' : ''} ${e.end <= now ? 'done' : ''} ${openEv?.ev.id === e.id ? 'open' : ''}`}
                            style={{ top: p.top, height: p.height, left: `calc(${p.col * w}% + 2px)`, width: `calc(${w}% - 4px)`, right: 'auto' }}
                            onClick={(ev) => openEvent(e, ev.currentTarget)}
                            title={`${e.title}, ${clock(p.s)} – ${clock(p.e)}${e.location ? ` · ${e.location}` : ''}`}
                          >
                            <b>{e.title}</b>
                            <span>{tight ? clock(p.s) : range(p.s, p.e)}</span>
                          </button>
                        );
                      })
                    : null}
                  {!gcal.email &&
                    mineB.map((b) => (
                      <div key={`m${b.s}`} className={`blk mine ${overlaps(b, theirB) ? 'half' : ''} ${b.height < 34 ? 'tight' : ''}`} style={{ top: b.top, height: b.height }} title={`You’re busy, ${clock(b.s)} – ${clock(b.e)}`}>
                        <b>Busy</b>
                        <span>{b.height < 34 ? clock(b.s) : range(b.s, b.e)}</span>
                      </div>
                    ))}
                  {theirB.map((b) => (
                    <div key={`t${b.s}`} className={`blk theirs ${overlaps(b, mineB) || (gcal.email && overlaps(b, timed.filter((x) => !x.free).map((x) => ({ s: x.start, e: x.end })))) ? 'half' : ''} ${b.height < 34 ? 'tight' : ''}`} style={{ top: b.top, height: b.height }} title={`${who} is busy, ${clock(b.s)} – ${clock(b.e)}`}>
                      <b>{who}</b>
                      <span>{b.height < 34 ? clock(b.s) : range(b.s, b.e)}</span>
                    </div>
                  ))}
                  {isToday ? <div className="cal-now" style={{ top: ((now - d) / HOUR_MS) * hourPx }} /> : null}
                </div>
              );
            })}
          </div>
        </div>

        {openEv ? <EventCard ev={openEv.ev} style={{ left: openEv.left, top: openEv.top, maxHeight: openEv.maxHeight }} onClose={() => setOpenEv(null)} /> : null}

        <footer className="cal-legend">
          <span>
            <i className="key mine" />
            {gcal.email ? 'Your events' : 'You’re busy'}
          </span>
          {shown ? (
            <>
              <span>
                <i className="key theirs" />
                {who} is busy
              </span>
              <span>
                <i className="key free" />
                Free for both
              </span>
            </>
          ) : null}
          {gcal.email ? (
            <span className="gcal-on">
              <GoogleLogo size={12} />
              {gcal.email}
              <button type="button" className="link" onClick={() => void disconnectGoogle()}>
                Disconnect
              </button>
            </span>
          ) : null}
          {gError ? (
            <span className="gcal-err">
              {gError}
              {loadedAt ? ` Showing what loaded at ${new Date(loadedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.` : ''}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  misses.current = 0;
                  setGError('');
                  setRetry((n) => n + 1);
                }}
              >
                Try again
              </button>
            </span>
          ) : null}
          <span className="cal-tz">{Intl.DateTimeFormat().resolvedOptions().timeZone?.replace(/_/g, ' ')}</span>
        </footer>
      </section>

      <aside className="ft-panel" aria-label="Find a time">
        <h2>Find a time</h2>
        <p className="ft-lede">See when you’re both free. You only see when they’re busy, never what it is.</p>

        {!username ? (
          <div className="ft-search" key="search">
            <label className="ft-field">
              <AtSign size={16} strokeWidth={1.8} />
              <input
                ref={input}
                className="ft-input"
                placeholder="username"
                spellCheck={false}
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKey}
                aria-label="Their username"
              />
              {searching ? <Loader2 size={15} className="spin" /> : <Search size={15} strokeWidth={1.8} />}
            </label>
            {found.length ? (
              <div className="ft-people" role="listbox">
                {found.map((p, i) => (
                  <button key={p.id} type="button" role="option" aria-selected={i === at} className={`ft-person ${i === at ? 'on' : ''}`} onMouseMove={() => setAt(i)} onClick={() => pick(p.username)}>
                    <span className="avatar">{(p.name || p.username)[0]?.toUpperCase()}</span>
                    <span className="who">
                      <b>{p.name || `@${p.username}`}</b>
                      <span>@{p.username}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="ft-hint">{query.trim().replace(/^@/, '').length >= 2 && !searching ? 'No one by that username yet.' : 'Type their @username.'}</p>
            )}
          </div>
        ) : (
          <div className="ft-them" key={`them-${username}`}>
            <div className="ft-person static">
              <span className="avatar">{(them?.name || them?.username || username)[0]?.toUpperCase()}</span>
              <span className="who">
                <b>{them?.name || `@${them?.username ?? username}`}</b>
                <span>@{them?.username ?? username}</span>
              </span>
              <button type="button" className="btn quiet sm" onClick={change}>
                Change
              </button>
            </div>

            {error ? (
              <p className="ft-msg">{error}</p>
            ) : !them ? (
              <div className="ft-skeleton" aria-label="Loading">
                <i />
                <i />
                <i />
              </div>
            ) : !them.shared ? (
              <div className="ft-locked">
                <span className="tile">
                  <Lock size={18} strokeWidth={1.75} />
                </span>
                <b>{who} isn’t sharing free times with you</b>
                <p>They can turn on Find a time in Tentey’s settings. Ask them in a message.</p>
              </div>
            ) : (
              <div className="ft-times">
                <div className="segmented small" role="radiogroup" aria-label="Meeting length">
                  {LENGTHS.map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={m === minutes} className={m === minutes ? 'on' : ''} onClick={() => setMinutes(m)}>
                      {lengthLabel(m)}
                    </button>
                  ))}
                </div>
                {nextFree.length ? (
                  <div className="ft-list" key={minutes}>
                    <p className="ft-label">Next free times</p>
                    {nextFree.map(([s, e]) => (
                      <button key={s} type="button" className={`ft-slot ${copied === s ? 'copied' : ''}`} onClick={() => choose(s, e)} title="Show it and copy it">
                        <span className="ft-slot-day">{shortDay(s)}</span>
                        <span className="ft-slot-time">{range(s, e)}</span>
                        {copied === s ? <Check size={14} strokeWidth={2.2} /> : <Copy size={13} strokeWidth={1.8} />}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="ft-msg">No time that works for both of you in the next two weeks. Try a shorter meeting.</p>
                )}
                <div className="ft-notes">
                  <p>Weekdays, 9 to 6 for both of you. Click a time to copy it into a message.</p>
                  <p>{who}’s calendar as of {ago(them.updatedAt)}.</p>
                  <p>{mySide}</p>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="ft-share">
          <p className="ft-label">Who can find a time with you</p>
          <ShareChoice userId={userId} onLoaded={setMine} stacked />
        </div>
      </aside>
    </div>
  );
}

/** An event, opened: when, the call link, where, who's coming, and its notes. */
function EventCard({ ev, style, onClose }: { ev: GEvent; style: CSSProperties; onClose: () => void }) {
  const when = ev.allDay
    ? `${new Date(ev.start).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · All day`
    : `${new Date(ev.start).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · ${clock(ev.start)} – ${clock(ev.end)}`;
  const guests = ev.guests ?? [];
  const going = guests.filter((g) => g.reply === 'accepted').length;
  const isLink = (s: string) => /^https:\/\//.test(s);
  return (
    <div className="ev-card" style={style} role="dialog" aria-label={ev.title}>
      <header>
        <h3>{ev.title}</h3>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <X size={16} strokeWidth={1.9} />
        </button>
      </header>
      <p className="ev-when">{when}</p>
      {ev.join ? (
        <button type="button" className="btn primary sm ev-join" onClick={() => window.tentey.open(ev.join!)}>
          <Video size={15} strokeWidth={1.9} /> Join call
        </button>
      ) : null}
      {ev.location ? (
        <p className="ev-row">
          <MapPin size={15} strokeWidth={1.8} />
          {isLink(ev.location) ? (
            <button type="button" className="link" onClick={() => window.tentey.open(ev.location!)}>
              {ev.location.replace(/^https:\/\//, '')}
            </button>
          ) : (
            <span>{ev.location}</span>
          )}
        </p>
      ) : null}
      {guests.length ? (
        <div className="ev-guests">
          <p className="ev-row">
            <Users size={15} strokeWidth={1.8} />
            <span>
              {guests.length} {guests.length === 1 ? 'guest' : 'guests'}
              {going ? ` · ${going} going` : ''}
            </span>
          </p>
          <ul>
            {guests.slice(0, 10).map((g) => (
              <li key={g.email || g.name}>
                <span className="avatar">{(g.name || g.email)[0]?.toUpperCase()}</span>
                <span className="ev-guest">
                  <b>
                    {g.name || g.email.split('@')[0]}
                    {g.you ? ' (you)' : ''}
                  </b>
                  <span>{g.organizer ? 'Organizer' : REPLY[g.reply]}</span>
                </span>
              </li>
            ))}
            {guests.length > 10 ? <li className="ev-more">and {guests.length - 10} more</li> : null}
          </ul>
        </div>
      ) : null}
      {ev.notes ? <p className="ev-notes">{ev.notes}</p> : null}
      <footer>
        <span>{ev.calendar}</span>
        {ev.link ? (
          <button type="button" className="link" onClick={() => window.tentey.open(ev.link!)}>
            Open in Google Calendar <ExternalLink size={12} strokeWidth={2} />
          </button>
        ) : null}
      </footer>
    </div>
  );
}
