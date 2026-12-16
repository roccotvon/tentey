import { AtSign, Check, Copy, Lock, Loader2, Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

import { ShareChoice } from '@/components/ShareChoice';
import { ago, AHEAD_DAYS, busyOf, clock, dayLabel, findPeople, freeWindows, type Mine, type Person, type TheirTimes } from '@/lib/freeBusy';

const LENGTHS = [15, 30, 60];
const lengthLabel = (m: number) => (m < 60 ? `${m} min` : '1 hr');
const DAY = 86_400_000;

/**
 * Schedule, for now Find a time: type someone's @username and see when you're both free.
 * You only ever see when they're busy, never what it is. Click a time to copy it into a message.
 */
export function Schedule({ userId, me }: { userId: string; me: string }) {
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

  // People whose username starts with what you typed.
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

  // Their times, once someone is picked.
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

  const days = useMemo(() => {
    if (!them?.shared) return [];
    const now = Date.now();
    const myBusy = (mine?.share !== 'off' ? (mine?.busy ?? []) : []).filter(([, e]) => e > now && e < now + AHEAD_DAYS * DAY + DAY);
    return freeWindows({ mine: myBusy, theirs: them.busy, theirTz: them.tz, minutes, days: 7, now });
  }, [them, mine, minutes]);

  const pick = (u: string) => {
    const clean = u.trim().replace(/^@/, '').toLowerCase();
    if (!clean) return;
    setUsername(clean);
  };
  const change = () => {
    setUsername('');
    setThem(null);
    setError('');
    // Back to the search with what you typed selected, so typing starts a new name.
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
      // The highlighted person, unless the results are from an older search than what's typed now.
      const typed = query.trim().replace(/^@/, '').toLowerCase();
      const hit = found[at];
      pick(hit && !searching && hit.username.startsWith(typed) ? hit.username : typed);
    }
  };

  const who = them ? them.name.split(' ')[0] || `@${them.username}` : '';
  const copy = async (s: number, e: number) => {
    const text = `${dayLabel(s)}, ${clock(s)} – ${clock(e)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(s);
      setTimeout(() => setCopied((c) => (c === s ? null : c)), 1600);
    } catch {
      /* the clipboard can refuse; the time is on screen anyway */
    }
  };

  const mySide =
    !mine || mine.share === 'off'
      ? 'Your calendar isn’t checked yet. Choose who can find a time with you below, and Tentey on your iPhone shares when you’re busy.'
      : mine.updatedAt
        ? `Your calendar from your iPhone, as of ${ago(mine.updatedAt)}.`
        : 'Open Tentey on your iPhone so your calendar is checked too.';

  return (
    <div className="pane-inner">
      <h1>Schedule</h1>
      <p className="sub">Find a time with anyone on Tentey. You see when they’re busy, never what it is.</p>

      <div className="ft">
        {!username ? (
          <div className="ft-search" key="search">
            <label className="ft-field">
              <AtSign size={17} strokeWidth={1.8} />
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
              {searching ? <Loader2 size={16} className="spin" /> : <Search size={16} strokeWidth={1.8} />}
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
              <p className="ft-hint">{query.trim().replace(/^@/, '').length >= 2 && !searching ? 'No one by that username yet.' : 'Type their @username. You’ll see when you’re both free, never what they’re doing.'}</p>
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
                <i style={{ width: '30%' }} />
                <i />
                <i style={{ width: '26%' }} />
                <i />
              </div>
            ) : !them.shared ? (
              <div className="ft-locked">
                <span className="tile">
                  <Lock size={20} strokeWidth={1.75} />
                </span>
                <b>{who} isn’t sharing free times with you</b>
                <p>They can turn on Find a time in Tentey’s settings. Ask them in a message, or suggest a time there.</p>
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
                {days.every((d) => !d.windows.length) ? (
                  <p className="ft-msg">No time that works for both of you in the next week. Try a shorter meeting, or message {who}.</p>
                ) : (
                  <div className="ft-days" key={minutes}>
                    {days.map((d) =>
                      d.windows.length ? (
                        <div key={d.start} className="ft-day">
                          <p className="group-label">{dayLabel(d.start)}</p>
                          <div className="ft-windows">
                            {d.windows.map(([s, e]) => (
                              <button key={s} type="button" className={`ft-window ${copied === s ? 'copied' : ''}`} onClick={() => void copy(s, e)} title="Copy this time">
                                <span>
                                  {clock(s)} – {clock(e)}
                                </span>
                                {copied === s ? <Check size={14} strokeWidth={2.2} /> : <Copy size={13} strokeWidth={1.8} />}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null,
                    )}
                  </div>
                )}
                <div className="ft-notes">
                  <p>Weekdays, 9 to 6 for both of you. Click a time to copy it into a message.</p>
                  <p>
                    {who}’s calendar as of {ago(them.updatedAt)}. You only see when they’re busy, never what it is.
                  </p>
                  <p>{mySide}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <p className="group-label">Who can find a time with you</p>
      <div className="group">
        <div className="row column">
          <div className="label">
            <b>Your free times</b>
            <span>Only when you’re busy is shared, from Tentey on your iPhone. Never what it is.</span>
          </div>
          <ShareChoice userId={userId} onLoaded={setMine} />
        </div>
      </div>
    </div>
  );
}
