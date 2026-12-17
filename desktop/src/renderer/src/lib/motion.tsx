import { type ReactNode, useEffect, useState } from 'react';

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps something on screen for `ms` after it's closed, so it can animate out instead of
 * vanishing. `leaving` is true for that last moment.
 */
export function usePresence(show: boolean, ms = 160): { shown: boolean; leaving: boolean } {
  const [kept, setKept] = useState(show);
  useEffect(() => {
    if (show) return setKept(true);
    const t = setTimeout(() => setKept(false), calm() ? 0 : ms);
    return () => clearTimeout(t);
  }, [show, ms]);
  return { shown: show || kept, leaving: !show && kept };
}

/**
 * Shows its children while `show` is on; when it goes off they ease out (motion.css: `.leaving`)
 * before they're removed. `className` styles the wrapper, e.g. `grow` to open and close by height.
 */
export function Presence({ show, ms, className, children }: { show: boolean; ms?: number; className?: string; children: ReactNode }) {
  const { shown, leaving } = usePresence(show, ms);
  if (!shown) return null;
  return <div className={`presence ${className ?? ''} ${leaving ? 'leaving' : ''}`}>{children}</div>;
}
