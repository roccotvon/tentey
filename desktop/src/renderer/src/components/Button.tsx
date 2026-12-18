import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  /** primary: the one thing to do (black). secondary: outlined. quiet: text only. */
  kind?: 'primary' | 'secondary' | 'quiet';
  size?: 'md' | 'lg';
  wide?: boolean;
  /** Shows a spinner in place of the label, at the same size, and ignores clicks. */
  busy?: boolean;
  type?: 'button' | 'submit';
  children: ReactNode;
};

/** Hover darkens, press shrinks a touch, and a ring shows only when you got there with the keyboard. */
export function Button({ kind = 'secondary', size = 'md', wide, busy, type = 'button', disabled, className, children, ...rest }: Props) {
  return (
    <button
      type={type}
      className={['btn', kind, size === 'lg' && 'lg', wide && 'wide', className].filter(Boolean).join(' ')}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <Loader2 size={18} className="spin" aria-label="Working" /> : children}
    </button>
  );
}
