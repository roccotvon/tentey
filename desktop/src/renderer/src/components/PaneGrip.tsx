import { useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * Widths you set by dragging: a list column, a side panel, or how wide text runs. Each is a CSS
 * variable on the page (--w-<name>), kept on this computer between launches. Double-click a grip to
 * put it back.
 */

const KEY = (name: string) => `tentey.w.${name}`;
const setVar = (name: string, w: number | null) =>
  w === null ? document.documentElement.style.removeProperty(`--w-${name}`) : document.documentElement.style.setProperty(`--w-${name}`, `${w}px`);

/** Puts every saved width back before the first paint. */
export function restoreWidths() {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith('tentey.w.')) continue;
    const w = Number(localStorage.getItem(k));
    if (w > 0) setVar(k.slice('tentey.w.'.length), w);
  }
}
restoreWidths();

export function getWidth(name: string, def: number): number {
  return Number(localStorage.getItem(KEY(name))) || def;
}
export function setWidth(name: string, w: number | null) {
  if (w === null) localStorage.removeItem(KEY(name));
  else localStorage.setItem(KEY(name), String(Math.round(w)));
  setVar(name, w === null ? null : Math.round(w));
  window.dispatchEvent(new Event('tentey:widths'));
}

function drag(e: ReactPointerEvent<HTMLElement>, setOn: (b: boolean) => void, onMove: (x: number) => void, onDone: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  setOn(true);
  document.body.classList.add('resizing');
  const move = (ev: PointerEvent) => onMove(ev.clientX);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('resizing');
    setOn(false);
    onDone();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * The edge between a column and the rest of a two-column view. Put it straight inside the grid (which
 * must be position: relative). `side` is where the column sits: a list on the left, a panel on the right.
 * The column's own CSS uses min(var(--w-<name>, <def>px), <cap>) so a small window still fits.
 */
export function PaneGrip({ name, def, min, max, side = 'left', cap = '45%', label, keepMain = 420 }: { name: string; def: number; min: number; max: number; side?: 'left' | 'right'; cap?: string; label: string; keepMain?: number }) {
  const [on, setOn] = useState(false);
  const place = `calc(min(var(--w-${name}, ${def}px), ${cap}) - 4px)`;
  const clampTo = (w: number, box: DOMRect) => Math.round(Math.max(min, Math.min(max, box.width - keepMain, w)));
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    let w = getWidth(name, def);
    drag(
      e,
      setOn,
      (x) => {
        w = clampTo(side === 'left' ? x - box.left : box.right - x, box);
        setVar(name, w);
      },
      () => setWidth(name, w),
    );
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    const grow = (e.key === 'ArrowRight') === (side === 'left');
    setWidth(name, clampTo(getWidth(name, def) + (grow ? 24 : -24), box));
  };
  return (
    <div
      className={`pane-grip ${on ? 'on' : ''}`}
      style={side === 'left' ? { left: place } : { right: place }}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={down}
      onKeyDown={key}
      onDoubleClick={() => setWidth(name, null)}
    />
  );
}

/** How wide text runs in notes, pages and Ask. One setting, shared by all three. */
export const READ = { name: 'read', def: 640, min: 440, max: 1200 };
export const READ_PRESETS: { label: string; w: number }[] = [
  { label: 'Narrow', w: 560 },
  { label: 'Medium', w: 640 },
  { label: 'Wide', w: 820 },
  { label: 'Full', w: 1200 },
];

/**
 * Grips on both edges of a centred text column. Dragging one edge moves both, so the text stays
 * centred and the edge follows the pointer. The column must be position: relative.
 */
export function ReadGrips({ pad = 0 }: { pad?: number }) {
  const [on, setOn] = useState<'l' | 'r' | null>(null);
  const down = (which: 'l' | 'r') => (e: ReactPointerEvent<HTMLDivElement>) => {
    const startX = e.clientX;
    const start = getWidth(READ.name, READ.def);
    // The column can't grow past what's around it; stop there so the edge stays under the pointer.
    const room = (e.currentTarget.parentElement!.parentElement?.getBoundingClientRect().width ?? 2000) - pad;
    let w = start;
    drag(
      e,
      (b) => setOn(b ? which : null),
      (x) => {
        w = Math.round(Math.max(READ.min, Math.min(READ.max, room, start + 2 * (which === 'r' ? x - startX : startX - x))));
        setVar(READ.name, w);
      },
      () => setWidth(READ.name, w),
    );
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = getWidth(READ.name, READ.def) + (e.key === 'ArrowRight' ? 40 : -40);
    setWidth(READ.name, Math.max(READ.min, Math.min(READ.max, w)));
  };
  return (
    <>
      {(['l', 'r'] as const).map((s) => (
        <div
          key={s}
          className={`read-grip ${s} ${on === s ? 'on' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Text width"
          title="Drag to change how wide the text runs. Double-click to reset."
          tabIndex={s === 'r' ? 0 : -1}
          onPointerDown={down(s)}
          onKeyDown={key}
          onDoubleClick={() => setWidth(READ.name, null)}
        />
      ))}
    </>
  );
}
