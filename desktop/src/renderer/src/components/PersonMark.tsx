import type { ReactNode } from 'react';

/**
 * A person's picture, or `fallback` (their initials or first letter) when they have none, inside
 * whatever round mark the screen already uses (`className`), so every place keeps its own size.
 */
export function PersonMark({ photo, fallback, className, style }: { photo?: string | null; fallback: ReactNode; className: string; style?: React.CSSProperties }) {
  return (
    <span className={`${className} ${photo ? 'has-photo' : ''}`} style={style}>
      {photo ? <img src={photo} alt="" draggable={false} /> : fallback}
    </span>
  );
}
