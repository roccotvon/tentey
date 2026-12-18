import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** "YYYY-MM-DD" for a local date. */
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * A month of days to pick one from, in Tentey's own look. Weeks start on Monday; days before
 * `min` can't be picked. Arrow keys move the day, Enter picks it, Escape closes.
 */
export function DayPicker({ value, min, onPick, onClose }: { value: string | null; min?: string; onPick: (day: string) => void; onClose: () => void }) {
  const today = key(new Date());
  const start = value ?? (min && min > today ? min : today);
  const [month, setMonth] = useState(() => {
    const d = parse(start);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [focus, setFocus] = useState(start);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && onClose();
    document.addEventListener('mousedown', away, true);
    box.current?.focus();
    return () => document.removeEventListener('mousedown', away, true);
  }, [onClose]);

  // Six rows from the Monday on or before the 1st, so the box never changes height.
  const first = new Date(month);
  first.setDate(1 - ((month.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(first);
    d.setDate(first.getDate() + i);
    return d;
  });
  const earliest = min ?? '';
  const canBack = !min || key(new Date(month.getFullYear(), month.getMonth(), 0)) >= min;
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));

  function move(by: number) {
    const d = parse(focus);
    d.setDate(d.getDate() + by);
    const k = key(d);
    if (earliest && k < earliest) return;
    setFocus(k);
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  }

  return (
    <div
      ref={box}
      className="daypicker"
      role="dialog"
      aria-label="Pick a day"
      tabIndex={-1}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (step) {
          e.preventDefault();
          move(step);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onPick(focus);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="dp-head">
        <b>{month.toLocaleDateString([], { month: 'long', year: month.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}</b>
        <button type="button" aria-label="Previous month" disabled={!canBack} onClick={() => shift(-1)}>
          <ChevronLeft size={15} />
        </button>
        <button type="button" aria-label="Next month" onClick={() => shift(1)}>
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="dp-grid" role="grid">
        {WEEK.map((w, i) => (
          <span key={i} className="dp-week">
            {w}
          </span>
        ))}
        {days.map((d) => {
          const k = key(d);
          const out = d.getMonth() !== month.getMonth();
          const past = !!earliest && k < earliest;
          return (
            <button
              key={k}
              type="button"
              role="gridcell"
              aria-selected={k === value}
              aria-label={d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
              disabled={past}
              className={['dp-day', out && 'out', k === today && 'today', k === value && 'on', k === focus && 'focus'].filter(Boolean).join(' ')}
              onMouseEnter={() => setFocus(k)}
              onClick={() => onPick(k)}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
