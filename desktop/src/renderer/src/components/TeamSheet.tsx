import { X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const Close = createContext<() => void>(() => {});

/** Closes the sheet you're in, easing it out first. */
export const useCloseSheet = (): (() => void) => useContext(Close);

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A team sheet (members, agents, sharing) over the whole window. It's drawn at the top of the page,
 * not inside the screen that opened it, so the dim covers the sidebar and the title bar too and the
 * sheet is centred in the window. Escape, the cross and a click outside all close it, and it eases
 * out before it's gone. Focus goes back to whatever had it.
 */
export function TeamSheet({
  label,
  className = '',
  onClose,
  closing = false,
  children,
}: {
  label: string;
  className?: string;
  onClose: () => void;
  /** Turn on to ease the sheet out from outside, e.g. a moment after something's done. */
  closing?: boolean;
  children: ReactNode;
}) {
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const after = useRef(onClose);
  after.current = onClose;
  const gone = useRef(false);

  const close = useCallback(() => {
    if (gone.current) return;
    gone.current = true;
    setLeaving(true);
    setTimeout(() => after.current(), calm() ? 0 : 130);
  }, []);

  useEffect(() => {
    if (closing) close();
  }, [closing, close]);

  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (was?.isConnected) was.focus({ preventScroll: true });
    };
  }, [close]);

  return createPortal(
    <div className={`team-float ${leaving ? 'leaving' : ''}`}>
      <div className="team-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div ref={box} className={`team-sheet ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
          <button className="team-x" onClick={close} aria-label="Close">
            <X size={16} />
          </button>
          <Close.Provider value={close}>{children}</Close.Provider>
        </div>
      </div>
    </div>,
    document.body,
  );
}
