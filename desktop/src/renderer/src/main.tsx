import '@fontsource-variable/geist';
import '@fontsource/instrument-serif/400.css';
import './styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { WindowControls } from './components/WindowControls';
// After every other sheet (the views' come in with App), so the motion pass has the last word.
import './motion.css';
import { isMac } from './lib/platform';

document.documentElement.classList.toggle('mac', isMac);

// The fonts ship inside the app; wait the few milliseconds they take so the first frame is already
// in Geist and Instrument Serif, never a fallback that swaps.
void Promise.all([document.fonts.load('400 16px "Geist Variable"'), document.fonts.load('600 16px "Geist Variable"'), document.fonts.load('400 44px "Instrument Serif"')])
  .catch(() => {})
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
        <WindowControls />
      </StrictMode>,
    ),
  );
