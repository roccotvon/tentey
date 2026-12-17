import { useEffect, useState } from 'react';

import { isMac } from '@/lib/platform';

/**
 * Minimise, maximise and close for Windows (and Linux), drawn by the page in Tentey's own quiet
 * style: thin grey marks that darken on hover over a soft round highlight, black behind close. No
 * system tooltips. The Mac keeps its traffic lights.
 */
export function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (isMac) return;
    void window.tentey.win.isMaximized().then(setMax);
    return window.tentey.win.onMaximized(setMax);
  }, []);
  if (isMac) return null;
  return (
    <div className="winctl">
      <button type="button" aria-label="Minimize" onClick={() => window.tentey.win.minimize()}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M2.5 6h7" />
        </svg>
      </button>
      <button type="button" aria-label={max ? 'Restore' : 'Maximize'} onClick={() => window.tentey.win.toggleMax()}>
        {max ? (
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <rect x="2.25" y="4" width="5.75" height="5.75" rx="1.4" />
            <path d="M4.25 2.25h4.1a1.4 1.4 0 0 1 1.4 1.4v4.1" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <rect x="2.5" y="2.5" width="7" height="7" rx="1.6" />
          </svg>
        )}
      </button>
      <button type="button" className="close" aria-label="Close" onClick={() => window.tentey.win.close()}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M3 3l6 6M9 3l-6 6" />
        </svg>
      </button>
    </div>
  );
}
