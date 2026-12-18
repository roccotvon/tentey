import '@fontsource-variable/geist';
import './popup.css';

/**
 * The card that asks, when a call starts, whether to take notes of it. Tentey never records a
 * call until someone says yes here, on the switch, or from the tray.
 */
const q = new URLSearchParams(location.search);
const MARK = `<svg viewBox="-3 -3 106 86" width="17" height="14"><path fill="#fff" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" d="M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z"/></svg>`;
let ticking: ReturnType<typeof setInterval> | undefined;

type Status = { kind: 'saving' | 'saved' | 'nothing' | 'failed'; title?: string; summary?: string; message?: string };
const plain = (md: string) => md.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
/* After Stop: the same pill says how the notes are going, so you always know they were kept. */
function status(s: Status) {
  // While writing, the title and summary type themselves into the pill that's already there.
  const writing = document.querySelector('.pill.status.saving');
  if (s.kind === 'saving' && writing) {
    const b = writing.querySelector('.rec-text b')!;
    const line = writing.querySelector('.rec-text span')!;
    const title = plain(s.title ?? '');
    b.textContent = title || 'Writing your notes…';
    line.textContent = plain(s.summary ?? '') || (title ? 'Writing your notes…' : 'Takes a moment. You can keep working.');
    writing.classList.toggle('live', !!title);
    return;
  }
  clearInterval(ticking);
  document.body.classList.add('rec-mode');
  const icon =
    s.kind === 'saving'
      ? '<span class="spin" aria-hidden="true"></span>'
      : s.kind === 'saved'
        ? '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : s.kind === 'failed'
          ? '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 7v6" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="17" r="1.6" fill="#fff"/></svg>'
          : MARK;
  const heading = { saving: 'Writing your notes…', saved: 'Notes saved', nothing: 'Nothing to save', failed: 'Couldn’t save your notes' }[s.kind];
  const sub = s.kind === 'saving' ? 'Takes a moment. You can keep working.' : s.kind === 'saved' ? s.title || 'In Tentey and on your iPhone' : s.kind === 'nothing' ? 'No one was heard in this call.' : s.message || 'Open Tentey to try again.';
  document.body.innerHTML = `<div class="pill status ${s.kind}" role="status" aria-live="polite">
    <span class="mark">${icon}</span>
    <span class="rec-text"><b></b><span></span></span>
    ${s.kind === 'saved' || s.kind === 'failed' ? '<button type="button" class="stop" id="open">Open</button>' : ''}
  </div>`;
  document.querySelector('.rec-text b')!.textContent = heading;
  document.querySelector('.rec-text span')!.textContent = sub;
  document.getElementById('open')?.addEventListener('click', () => window.tentey.popup.choose('open'));
}
window.tentey.popup.onStatus(status);

/* While recording: a pill with a live timer and Stop. The card turns into it the moment you say
   yes, so there's no wait while the recording gets going behind it. */
function recording(since: number, callApp: string) {
  document.body.classList.add('rec-mode');
  document.body.innerHTML = `<div class="pill" role="status" aria-live="polite">
    <span class="mark" aria-hidden="true">
      <svg viewBox="-3 -3 106 86" width="17" height="14"><path fill="#fff" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" d="M47.6 1.7C48.8 0.3 51.2 0.3 52.4 1.7Q77 30 99.6 60.7C100.3 61.7 99.9 63 98.8 63.4L64.6 79.3C63.8 79.7 62.9 79.3 62.7 78.4L50 26L37.3 78.4C37.1 79.3 36.2 79.7 35.4 79.3L1.2 63.4C0.1 63 -0.3 61.7 0.4 60.7Q23 30 47.6 1.7Z"/></svg>
      <i></i>
    </span>
    <span class="rec-text"><b>Tentey is taking notes</b><span id="rt">0:00</span></span>
    <span class="bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <button type="button" class="stop" id="stop">Stop</button>
  </div>`;
  const rt = document.getElementById('rt')!;
  const where = callApp && callApp !== 'Tentey' ? ` · ${callApp === 'your browser' ? 'Browser call' : callApp}` : '';
  const tick = () => {
    const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    rt.textContent = `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${sec}${where}`;
  };
  tick();
  ticking = setInterval(tick, 1000);
  document.getElementById('stop')!.addEventListener('click', () => window.tentey.popup.choose('stop'));
}
if (q.get('mode') === 'status') {
  try {
    status(JSON.parse(q.get('status') || '') as Status);
  } catch {
    status({ kind: 'saving' });
  }
  throw new Error('status-mode');
}
if (q.get('mode') === 'rec') {
  recording(Number(q.get('since')) || Date.now(), q.get('app') || '');
  throw new Error('rec-mode');
}
const app = q.get('app') || '';
const title = q.get('title');
const soonMode = q.get('mode') === 'soon';
const sub = document.getElementById('s')!;
const who = document.getElementById('w')!;
const head = document.getElementById('t')!;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const start = Number(q.get('start'));
const end = Number(q.get('end'));
const people = (q.get('people') || '').split('|').filter(Boolean);
const withPeople = people.length ? `With ${people.length > 3 ? `${people.slice(0, 3).join(', ')} and ${people.length - 3} more` : people.join(', ')}` : '';
const where = !app || app === 'your browser' ? 'A call in your browser' : app;
const card = document.querySelector('.card')!;
const actions = document.querySelector('.actions')!;

/** A small button at the card's left, away from the main two. */
function side(id: string, label: string) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'side';
  b.id = id;
  b.textContent = label;
  actions.prepend(b);
  return b;
}

if (soonMode) {
  // A meeting about to start, from the calendar: a live countdown, where it is, who's in it.
  card.classList.add('soon');
  const kind = q.get('kind') || 'video';
  const hasLink = q.get('join') === '1';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'eyebrow';
  head.before(eyebrow);
  head.textContent = title || 'Meeting';
  sub.textContent = `${kind === 'video' ? where : kind === 'phone' ? 'Phone call' : where} · ${clock(start)} – ${clock(end)}`;
  if (withPeople) {
    who.textContent = withPeople;
    who.hidden = false;
  }
  const tickSoon = () => {
    const ms = start - Date.now();
    const s = Math.round(ms / 1000);
    eyebrow.textContent =
      ms > 90_000 ? `Starts in ${Math.round(ms / 60_000)} min` : ms > 5000 ? `Starts in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ms > -60_000 ? 'Starting now' : `Started ${Math.round(-ms / 60_000)} min ago`;
    eyebrow.classList.toggle('now', ms <= 60_000);
  };
  tickSoon();
  setInterval(tickSoon, 1000);
  const yes = document.getElementById('yes')!;
  if (hasLink) {
    yes.textContent = 'Join and take notes';
    side('only', 'Just take notes').addEventListener('click', () => choose('take'));
  }
  yes.addEventListener('click', () => choose(hasLink ? 'join' : 'take'));
} else {
  if (title) {
    // The meeting on your calendar now: its name, when, and who's in it.
    head.textContent = title;
    sub.textContent = `${where} · ${clock(start)} – ${clock(end)}`;
    who.textContent = withPeople ? `${withPeople}. Take notes of the whole call?` : 'Take notes of the whole call?';
    who.hidden = false;
  } else sub.textContent = `${where} is using your microphone.`;
  document.getElementById('yes')!.addEventListener('click', () => choose('take'));
  // Say yes for good: every call from now on starts notes by itself (changeable in Account).
  side('always', 'Always take notes').addEventListener('click', () => choose('always'));
}

/* The line along the bottom runs down until the card goes by itself. */
const until = Number(q.get('until')) || Date.now() + 60_000;
const linger = Number(q.get('linger')) || 60_000;
const line = document.createElement('i');
line.className = 'timer';
line.setAttribute('aria-hidden', 'true');
card.append(line);
const left = Math.max(0, until - Date.now());
line.style.transform = `scaleX(${Math.min(1, left / linger)})`;
line.style.transition = `transform ${left}ms linear`;
requestAnimationFrame(() => requestAnimationFrame(() => (line.style.transform = 'scaleX(0)')));

let chosen = false;
function choose(choice: 'take' | 'join' | 'always' | 'dismiss') {
  if (chosen) return;
  chosen = true;
  window.tentey.popup.choose(choice);
  if (choice !== 'dismiss') recording(Date.now(), soonMode ? q.get('where') || app : app);
}
document.getElementById('no')!.addEventListener('click', () => choose('dismiss'));
document.getElementById('x')!.addEventListener('click', () => choose('dismiss'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') choose('dismiss');
  if (e.key === 'Enter') choose(soonMode && q.get('join') === '1' ? 'join' : 'take');
});
