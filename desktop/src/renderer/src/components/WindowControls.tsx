import { useEffect, useState } from 'react';

import { isMac } from '@/lib/platform';

/**
 * Minimise, maximise and close for Windows (and Linux), drawn by the page so they behave like
 * Windows 11's own: a soft grey highlight on hover, red behind close. The Mac keeps its traffic lights.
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
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => window.tentey.win.minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0 5.5h10" stroke="currentColor" />
        </svg>
      </button>
      <button type="button" aria-label={max ? 'Restore' : 'Maximize'} title={max ? 'Restore down' : 'Maximize'} onClick={() => window.tentey.win.toggleMax()}>
        {max ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden fill="none" stroke="currentColor">
            <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
            <path d="M2.5 2.5V1.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H7.5" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden fill="none" stroke="currentColor">
            <rect x="0.5" y="0.5" width="9" height="9" rx="1" />
          </svg>
        )}
      </button>
      <button type="button" className="close" aria-label="Close" title="Close" onClick={() => window.tentey.win.close()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" />
        </svg>
      </button>
    </div>
  );
}
