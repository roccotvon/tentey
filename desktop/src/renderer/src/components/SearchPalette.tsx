import { CornerDownLeft, LogOut, Search, UserRound } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { PANES, type PaneId } from '@/lib/nav';

type Item = { id: string; label: string; icon: ReactNode; section: string; run: () => void };

/**
 * Ctrl/⌘+K. Jump anywhere by typing. Arrow keys move, Enter opens, Escape or a click outside
 * closes. Search across chats, docs and notes joins this list as those panes arrive.
 */
export function SearchPalette({ open, onClose, onGo, onSignOut }: { open: boolean; onClose: () => void; onGo: (p: PaneId | 'account') => void; onSignOut: () => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setAt(0);
    const t = setTimeout(() => input.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...PANES.map(({ id, label, icon: Icon }) => ({ id, label, icon: <Icon size={15} />, section: 'Go to', run: () => onGo(id) })),
      { id: 'account', label: 'Account', icon: <UserRound size={15} />, section: 'Go to', run: () => onGo('account') },
      { id: 'signout', label: 'Sign out', icon: <LogOut size={15} />, section: 'Actions', run: onSignOut },
    ];
    const t = q.trim().toLowerCase();
    return t ? all.filter((i) => i.label.toLowerCase().includes(t)) : all;
  }, [q, onGo, onSignOut]);

  useEffect(() => setAt(0), [q]);

  const pick = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    i.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setAt((a) => Math.min(items.length - 1, a + 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), setAt((a) => Math.max(0, a - 1)));
    else if (e.key === 'Enter') (e.preventDefault(), pick(items[at]));
    else if (e.key === 'Escape') (e.preventDefault(), onClose());
  };

  return (
    <div className={`scrim fade ${open ? '' : 'off'}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()} aria-hidden={!open}>
      <div className="palette" role="dialog" aria-label="Search" onKeyDown={onKey}>
        <div className="palette-input">
          <Search size={18} />
          <input ref={input} placeholder="Search Tentey" value={q} onChange={(e) => setQ(e.target.value)} tabIndex={open ? 0 : -1} />
        </div>
        <div className="palette-list" role="listbox">
          {items.length === 0 && <div className="palette-none">Nothing matches “{q.trim()}”.</div>}
          {items.map((item, i) => (
            <div key={item.id}>
              {(i === 0 || items[i - 1]!.section !== item.section) && <div className="palette-head">{item.section}</div>}
              <button
                className={`palette-item ${i === at ? 'on' : ''}`}
                role="option"
                aria-selected={i === at}
                tabIndex={-1}
                onMouseMove={() => setAt(i)}
                onClick={() => pick(item)}
              >
                <span className="tile">{item.icon}</span>
                <span>{item.label}</span>
                {i === at && <CornerDownLeft size={14} color="#9c9c96" />}
              </button>
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span>
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd>Move
          </span>
          <span>
            <kbd className="kbd">↵</kbd>Open
          </span>
          <span>
            <kbd className="kbd">Esc</kbd>Close
          </span>
        </div>
      </div>
    </div>
  );
}
