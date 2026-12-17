import '@fontsource-variable/geist';
import './popup.css';

/**
 * The card that asks, when a call starts, whether to take notes of it. Tentey never records a
 * call until someone says yes here, on the switch, or from the tray.
 */
const q = new URLSearchParams(location.search);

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
  setInterval(tick, 1000);
  document.getElementById('stop')!.addEventListener('click', () => window.tentey.popup.choose('stop'));
}
if (q.get('mode') === 'rec') {
  recording(Number(q.get('since')) || Date.now(), q.get('app') || '');
  throw new Error('rec-mode');
}
const app = q.get('app') || '';
const title = q.get('title');
const sub = document.getElementById('s')!;
const where = !app || app === 'your browser' ? 'A call in your browser' : app;
if (title) {
  // The meeting on your calendar now: its name, when, and who's in it.
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const people = (q.get('people') || '').split('|').filter(Boolean);
  document.getElementById('t')!.textContent = title;
  sub.textContent = `${where} · ${clock(Number(q.get('start')))} – ${clock(Number(q.get('end')))}`;
  const who = document.getElementById('w')!;
  who.textContent = people.length ? `With ${people.join(', ')}. Take notes of the whole call?` : 'Take notes of the whole call?';
  who.hidden = false;
} else sub.textContent = `${where} is using your microphone.`;

let chosen = false;
const choose = (choice: 'take' | 'dismiss') => {
  if (chosen) return;
  chosen = true;
  window.tentey.popup.choose(choice);
  if (choice === 'take') recording(Date.now(), app);
};
document.getElementById('yes')!.addEventListener('click', () => choose('take'));
document.getElementById('no')!.addEventListener('click', () => choose('dismiss'));
document.getElementById('x')!.addEventListener('click', () => choose('dismiss'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') choose('dismiss');
  if (e.key === 'Enter') choose('take');
});
