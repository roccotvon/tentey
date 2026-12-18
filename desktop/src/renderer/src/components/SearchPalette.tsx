import { CornerDownLeft, FileText, Keyboard, LogOut, Mic, NotebookPen, PenLine, Search, Sheet as SheetIcon, Square, UserRound, UsersRound } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { TeamTile } from '@/components/TeamTile';
import { HINT, keyText } from '@/lib/commands';
import { docTitle, listDocs, type DocMeta } from '@/lib/docs';
import { PANES, type PaneId } from '@/lib/nav';
import { supabase } from '@/lib/supabase';
import { useTeams } from '@/lib/teams';

/** What the command bar can do besides go somewhere. */
export type Action = 'new-note' | 'new-page' | 'new-sheet' | 'new-team' | 'record' | 'docs-ai' | 'shortcuts';

type Item = { id: string; label: string; sub?: string; words?: string; icon: ReactNode; section: string; hint?: string; run: () => void };
type NoteRow = { id: string; title: string | null; started_at: string | null };

const day = (iso: string | number | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

/**
 * Ctrl/⌘+K (or /). Do anything or open anything by typing: make a note, page or sheet, start or
 * stop taking notes, jump to a screen, or open a note or doc by its title. Arrow keys move, Enter
 * runs, Escape or a click outside closes.
 */
export function SearchPalette({
  open,
  recording,
  onClose,
  onGo,
  onRun,
  onOpenNote,
  onOpenDoc,
  onOpenTeam,
  onSignOut,
}: {
  open: boolean;
  recording: boolean;
  onClose: () => void;
  onGo: (p: PaneId | 'account') => void;
  onRun: (a: Action) => void;
  onOpenNote: (id: string) => void;
  onOpenDoc: (id: string) => void;
  onOpenTeam: (id: string) => void;
  onSignOut: () => void;
}) {
  const { teams } = useTeams();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // Each time it opens: an empty box, and a fresh list of notes and docs to search behind it.
  useEffect(() => {
    if (!open) return;
    setQ('');
    setAt(0);
    const t = setTimeout(() => input.current?.focus(), 10);
    void listDocs()
      .then((d) => setDocs([...d].sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch(() => {});
    void supabase
      .from('notes')
      .select('id, title, started_at')
      .eq('deleted', false)
      .order('started_at', { ascending: false })
      .limit(300)
      .then(({ data }) => setNotes((data as NoteRow[] | null) ?? []));
    return () => clearTimeout(t);
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const t = q.trim().toLowerCase();
    const hit = (i: Item) => !t || `${i.label} ${i.words ?? ''}`.toLowerCase().includes(t);
    const actions: Item[] = [
      { id: 'new-note', label: 'Write a note', words: 'new create', icon: <NotebookPen size={15} />, section: 'Do', hint: HINT['new-note'], run: () => onRun('new-note') },
      { id: 'new-page', label: 'New page', words: 'doc create write', icon: <FileText size={15} />, section: 'Do', run: () => onRun('new-page') },
      { id: 'new-sheet', label: 'New sheet', words: 'spreadsheet excel create', icon: <SheetIcon size={15} />, section: 'Do', hint: HINT['new-sheet'], run: () => onRun('new-sheet') },
      { id: 'new-team', label: 'New team', words: 'create group invite join link people', icon: <UsersRound size={15} />, section: 'Do', run: () => onRun('new-team') },
      recording
        ? { id: 'record', label: 'Stop taking notes', words: 'record end meeting', icon: <Square size={14} />, section: 'Do', hint: HINT.record, run: () => onRun('record') }
        : { id: 'record', label: 'Start taking notes', words: 'record meeting mic listen', icon: <Mic size={15} />, section: 'Do', hint: HINT.record, run: () => onRun('record') },
      { id: 'docs-ai', label: 'Ask Tentey to write a doc', words: 'ai draft briefing agenda', icon: <PenLine size={15} />, section: 'Do', run: () => onRun('docs-ai') },
      { id: 'shortcuts', label: 'Keyboard shortcuts', words: 'keys help', icon: <Keyboard size={15} />, section: 'Do', hint: HINT.shortcuts, run: () => onRun('shortcuts') },
    ];
    const places: Item[] = [
      ...PANES.map(({ id, label, icon: Icon }) => ({ id, label, words: 'go open', icon: <Icon size={15} />, section: 'Go to', hint: HINT[id], run: () => onGo(id) })),
      { id: 'account', label: 'Account', words: 'settings profile', icon: <UserRound size={15} />, section: 'Go to', run: () => onGo('account') },
      ...(teams ?? []).map((tm) => ({ id: `team:${tm.id}`, label: tm.name, sub: 'Team', words: 'team chat group', icon: <TeamTile team={tm} className="palette-team" />, section: 'Go to', run: () => onOpenTeam(tm.id) })),
    ];
    const noteItems: Item[] = notes.map((n) => ({
      id: `note:${n.id}`,
      label: n.title?.trim() || 'Untitled note',
      sub: day(n.started_at),
      icon: <NotebookPen size={15} />,
      section: t ? 'Notes' : 'Recent notes',
      run: () => onOpenNote(n.id),
    }));
    const docItems: Item[] = docs.map((d) => ({
      id: `doc:${d.id}`,
      label: docTitle(d),
      sub: `${d.kind === 'sheet' ? 'Sheet' : 'Page'} · ${day(d.updatedAt)}`,
      icon: d.kind === 'sheet' ? <SheetIcon size={15} /> : <FileText size={15} />,
      section: t ? 'Docs' : 'Recent docs',
      run: () => onOpenDoc(d.id),
    }));
    const more: Item[] = [{ id: 'signout', label: 'Sign out', words: 'log out leave', icon: <LogOut size={15} />, section: 'Account', run: onSignOut }];
    const cap = t ? 8 : 4;
    return [...actions.filter(hit), ...places.filter(hit), ...noteItems.filter(hit).slice(0, cap), ...docItems.filter(hit).slice(0, cap), ...(t ? more.filter(hit) : [])];
  }, [q, notes, docs, teams, recording, onGo, onRun, onOpenNote, onOpenDoc, onOpenTeam, onSignOut]);

  useEffect(() => setAt(0), [q]);
  // The chosen row stays in view as the arrow keys move past the edge.
  useEffect(() => {
    list.current?.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const pick = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    i.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) (e.preventDefault(), setAt((a) => Math.min(items.length - 1, a + 1)));
    else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) (e.preventDefault(), setAt((a) => Math.max(0, a - 1)));
    else if (e.key === 'Enter') (e.preventDefault(), pick(items[at]));
    else if (e.key === 'Escape') (e.preventDefault(), onClose());
  };

  return (
    <div className={`scrim fade ${open ? '' : 'off'}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()} aria-hidden={!open}>
      <div className="palette" role="dialog" aria-label="Search and commands" onKeyDown={onKey}>
        <div className="palette-input">
          <Search size={18} />
          <input ref={input} placeholder="Type a command, or search your notes and docs" value={q} onChange={(e) => setQ(e.target.value)} tabIndex={open ? 0 : -1} />
        </div>
        <div className="palette-list" role="listbox" ref={list}>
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
                <span className="palette-label">
                  {item.label}
                  {item.sub && <small>{item.sub}</small>}
                </span>
                {item.hint ? <kbd className="kbd palette-hint">{keyText(item.hint)}</kbd> : i === at ? <CornerDownLeft size={14} color="#9c9c96" /> : null}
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
