import '@fontsource-variable/geist';
import './popup.css';

/**
 * The card that asks, when a call starts, whether to take notes of it. Tentey never records a
 * call until someone says yes here, on the switch, or from the tray.
 */
const q = new URLSearchParams(location.search);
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

const choose = (choice: 'take' | 'dismiss') => window.tentey.popup.choose(choice);
document.getElementById('yes')!.addEventListener('click', () => choose('take'));
document.getElementById('no')!.addEventListener('click', () => choose('dismiss'));
document.getElementById('x')!.addEventListener('click', () => choose('dismiss'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') choose('dismiss');
  if (e.key === 'Enter') choose('take');
});
