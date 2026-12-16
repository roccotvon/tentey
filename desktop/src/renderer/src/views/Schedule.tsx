import { AtSign, Check, ChevronLeft, ChevronRight, Copy, Loader2, Lock, Search } from 'lucide-react';
import { type CSSProperties, type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { GoogleLogo } from '@/components/ProviderLogos';
import { ShareChoice } from '@/components/ShareChoice';
import { ago, AHEAD_DAYS, busyOf, clock, dayLabel, range, findPeople, freeWindows, type Mine, type Person, publishBusy, type Span, type TheirTimes } from '@/lib/freeBusy';

type GEvent = { id: string; title: string; start: number; end: number; allDay: boolean; calendar: string; color: string | null; location: string | null; free?: boolean };

const LENGTHS = [15, 30, 60];
const lengthLabel = (m: number) => (m < 60 ? `${m} min` : '1 hr');
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Pixels per hour in the week grid. */
const HOUR = 48;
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
function onDay(spans: Span[], day: number): { top: number; height: number; s: number; e: number }[] {
  const end = day + DAY_MS;
  return spans
    .filter(([s, e]) => e > day && s < end)
    .map(([s, e]) => {
      const a = Math.max(s, day);
      const b = Math.min(e, end);
      return { top: ((a - day) / HOUR_MS) * HOUR, height: Math.max(((b - a) / HOUR_MS) * HOUR, 10), s: a, e: b };
    });
}

/**
 * Schedule: your week as a calendar, with Find a time beside it. Type someone's @username and
 * their busy times join yours on the calendar, with the times you're both free marked out.
 * You only ever see when they're busy, never what it is. Click a free time to copy it.
 */
export function Schedule({ userId, me }: { userId: string; me: string }) {
  // ----- the calendar -----
  const [week, setWeek] = useState(() => mondayOf(Date.now()));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const body = useRef<HTMLDivElement>(null);
  // Open on the working day, a little before 9.
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = HOUR * 7.5;
  }, []);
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
  const [gcal, setGcal] = useState<{ configured: boolean; email: string | null }>({ configured: false, email: null });
  const [events, setEvents] = useState<GEvent[]>([]);
  const [gBusy, setGBusy] = useState(false);
  const [gError, setGError] = useState('');
  useEffect(() => {
    void window.tentey.gcal?.status().then(setGcal);
  }, []);
  const from = Math.min(week, thisWeek);
  const to = Math.max(week + 7 * DAY_MS, thisWeek + (AHEAD_DAYS + 7) * DAY_MS);
  useEffect(() => {
    if (!gcal.email) return setEvents([]);
    let live = true;
    void window.tentey.gcal.events(from, to).then((r) => {
      if (!live) return;
      if (r.ok) {
        setEvents(r.value);
        setGError('');
      } else if (r.code === 'not_connected') setGcal((g) => ({ ...g, email: null }));
      else setGError('Couldn’t load your Google Calendar. It’ll try again shortly.');
    });
    return () => {
      live = false;
    };
  }, [gcal.email, from, to, now]);
  const connectGoogle = async () => {
    setGBusy(true);
    setGError('');
    const r = await window.tentey.gcal.connect();
    setGBusy(false);
    if (r.ok) setGcal((g) => ({ ...g, email: r.value }));
    else setGError(r.message);
  };
  const disconnectGoogle = async () => {
    await window.tentey.gcal.disconnect();
    setGcal((g) => ({ ...g, email: null }));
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
      <section className="cal" aria-label="Your week">
        <header className="cal-top">
          <h1 key={week}>{weekTitle(week)}</h1>
          <div className="cal-nav">
            {gcal.configured && !gcal.email ? (
              <button type="button" className="btn secondary sm gcal-btn" onClick={() => void connectGoogle()} disabled={gBusy}>
                {gBusy ? <Loader2 size={14} className="spin" /> : <GoogleLogo size={14} />}
                {gBusy ? 'Finish in your browser' : 'Connect Google Calendar'}
              </button>
            ) : null}
            <button type="button" className="btn secondary sm" onClick={() => setWeek(thisWeek)} disabled={week === thisWeek}>
              Today
            </button>
            <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))} disabled={week <= thisWeek}>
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
            return (
              <div key={d} className={`cal-day-head ${today ? 'today' : ''}`}>
                <span>{date.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                <b>{date.getDate()}</b>
                {events
                  .filter((e) => e.allDay && e.start < d + DAY_MS && e.end > d)
                  .slice(0, 2)
                  .map((e) => (
                    <i key={e.id} className="cal-allday" title={e.title}>
                      {e.title}
                    </i>
                  ))}
              </div>
            );
          })}
        </div>

        <div className="cal-body" ref={body}>
          <div className="cal-grid" key={week} style={{ height: HOUR * 24 } as CSSProperties}>
            <div className="cal-gutter">
              {HOURS.map((h) => (
                <span key={h} style={{ top: h * HOUR }}>
                  {hourLabel(h)}
                </span>
              ))}
            </div>
            {days.map((d, i) => {
              const date = new Date(d);
              const weekend = date.getDay() === 0 || date.getDay() === 6;
              const isToday = new Date(now).toDateString() === date.toDateString();
              const past = d + DAY_MS <= now;
              // Your blocks and theirs share the column only where they overlap; elsewhere each is full width.
              const mineB = onDay(myBusy, d);
              const theirB = onDay(theirBusy, d);
              const overlaps = (b: { s: number; e: number }, others: { s: number; e: number }[]) => others.some((o) => o.s < b.e && o.e > b.s);
              return (
                <div key={d} className={`cal-col ${weekend ? 'weekend' : ''} ${past ? 'past' : ''}`} style={{ '--i': i } as CSSProperties}>
                  {onDay(freeSpans, d).map((b) => (
                    <button
                      key={`f${b.s}`}
                      type="button"
                      className={`blk free ${copied === b.s ? 'copied' : ''}`}
                      style={{ top: b.top, height: b.height }}
                      onClick={() => void copy(b.s, b.e)}
                      title={`Free for both: ${clock(b.s)} – ${clock(b.e)}. Click to copy.`}
                    >
                      <b>{copied === b.s ? 'Copied' : 'Free'}</b>
                      {b.height >= 34 ? (
                        <span>{range(b.s, b.e)}</span>
                      ) : null}
                    </button>
                  ))}
                  {gcal.email
                    ? timed
                        .filter((e) => e.end > d && e.start < d + DAY_MS)
                        .map((e) => {
                          const [b] = onDay([[e.start, e.end]], d);
                          return (
                            <div
                              key={e.id}
                              className={`blk mine event ${e.free ? 'free-ev' : ''} ${overlaps(b!, theirB) ? 'half' : ''}`}
                              style={{ top: b!.top, height: b!.height }}
                              title={`${e.title}, ${clock(b!.s)} – ${clock(b!.e)}${e.location ? ` · ${e.location}` : ''}`}
                            >
                              <b>{e.title}</b>
                              {b!.height >= 34 ? <span>{range(b!.s, b!.e)}</span> : null}
                            </div>
                          );
                        })
                    : null}
                  {!gcal.email && mineB.map((b) => (
                    <div key={`m${b.s}`} className={`blk mine ${overlaps(b, theirB) ? 'half' : ''}`} style={{ top: b.top, height: b.height }} title={`You’re busy, ${clock(b.s)} – ${clock(b.e)}`}>
                      <b>Busy</b>
                      {b.height >= 34 ? (
                        <span>{range(b.s, b.e)}</span>
                      ) : null}
                    </div>
                  ))}
                  {theirB.map((b) => (
                    <div key={`t${b.s}`} className={`blk theirs ${overlaps(b, mineB) ? 'half' : ''}`} style={{ top: b.top, height: b.height }} title={`${who} is busy, ${clock(b.s)} – ${clock(b.e)}`}>
                      <b>{who}</b>
                      {b.height >= 34 ? (
                        <span>{range(b.s, b.e)}</span>
                      ) : null}
                    </div>
                  ))}
                  {isToday ? <div className="cal-now" style={{ top: ((now - d) / HOUR_MS) * HOUR }} /> : null}
                </div>
              );
            })}
          </div>
        </div>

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
          {gError ? <span className="gcal-err">{gError}</span> : null}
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
