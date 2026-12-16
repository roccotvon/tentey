import '@fontsource-variable/geist';
import './popup.css';

/**
 * The card that asks, when a call starts, whether to take notes of it. Tentey never records a
 * call until someone says yes here, on the switch, or from the tray.
 */
const app = new URLSearchParams(location.search).get('app') || '';
const sub = document.getElementById('s')!;
sub.textContent = !app || app === 'your browser' ? 'A call in your browser is using your microphone.' : `${app} is using your microphone.`;

const choose = (choice: 'take' | 'dismiss') => window.tentey.popup.choose(choice);
document.getElementById('yes')!.addEventListener('click', () => choose('take'));
document.getElementById('no')!.addEventListener('click', () => choose('dismiss'));
document.getElementById('x')!.addEventListener('click', () => choose('dismiss'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') choose('dismiss');
  if (e.key === 'Enter') choose('take');
});
