import { Plus, Search } from 'lucide-react';
import { useState, type PointerEvent as ReactPointerEvent } from 'react';

import { PersonMark } from '@/components/PersonMark';
import { TentTile } from '@/components/TentMark';
import { clock, useNotetaker, useTicker } from '@/lib/notetaker';
import { TeamTile } from '@/components/TeamTile';
import { PANES, type PaneId } from '@/lib/nav';
import { MOD } from '@/lib/platform';
import { levelOf, teamCount, totals, useInbox } from '@/lib/inbox';
import { useTeams } from '@/lib/teams';

type Props = {
  pane: PaneId | 'account';
  onPick: (p: PaneId | 'account') => void;
  onSearch: () => void;
  name: string;
  handle: string;
  /** Your profile picture, if you've chosen one. */
  photo?: string | null;
  /** The team whose chat is open in Chats, if any. */
  team: string | null;
  onTeam: (id: string) => void;
  onNewTeam: () => void;
};

/** Sidebar width: dragged by its right edge, kept between launches. */
const KEY = 'tentey.sideWidth';
const MIN = 184;
const MAX = 320;
const DEFAULT = 216;
const clampW = (w: number) => Math.round(Math.min(MAX, Math.max(MIN, w)));
function applyWidth(w: number) {
  document.documentElement.style.setProperty('--side-w', `${w}px`);
}
const saved = Number(localStorage.getItem(KEY));
if (saved) applyWidth(clampW(saved));

function Grip() {
  const [on, setOn] = useState(false);
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const side = e.currentTarget.parentElement!;
    const left = side.getBoundingClientRect().left;
    let w = side.getBoundingClientRect().width;
    setOn(true);
    document.body.classList.add('resizing');
    const move = (ev: PointerEvent) => {
      w = clampW(ev.clientX - left);
      applyWidth(w);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
      setOn(false);
      localStorage.setItem(KEY, String(w));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function reset() {
    applyWidth(DEFAULT);
    localStorage.removeItem(KEY);
  }
  return <div className={`side-grip ${on ? 'on' : ''}`} role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize. Double-click to reset." onPointerDown={down} onDoubleClick={reset} />;
}

export function Sidebar({ pane, onPick, onSearch, name, handle, photo, team, onTeam, onNewTeam }: Props) {
  const nt = useNotetaker();
  const { teams } = useTeams();
  const now = useTicker(nt.phase === 'recording');
  useInbox();
  const waiting = totals();
  return (
    <nav className="side" aria-label="Tentey">
      <div className="side-top drag" />
      <div className="brand">
        <TentTile size={26} />
        <b>Tentey</b>
      </div>
      <button className="search-btn" onClick={onSearch}>
        <Search size={15} />
        <span>Search</span>
        <kbd className="kbd">{MOD}</kbd>
        <kbd className="kbd">K</kbd>
      </button>
      <div className="nav">
        {PANES.map(({ id, label, icon: Icon }, i) => (
          <button key={id} className={`nav-item ${pane === id ? 'on' : ''}`} aria-current={pane === id ? 'page' : undefined} onClick={() => onPick(id)}>
            <Icon size={17} strokeWidth={1.85} />
            <span>{label}</span>
            {id === 'chats' && waiting.personal > 0 ? (
              <b className="side-count" aria-label={`${waiting.personal} for you`}>
                {waiting.personal > 99 ? '99+' : waiting.personal}
              </b>
            ) : id === 'chats' && waiting.unread ? (
              <i className="side-dot" aria-label="Unread" />
            ) : (
              <kbd className="kbd">{i + 1}</kbd>
            )}
          </button>
        ))}
      </div>
      <div className="side-teams">
        <div className="side-label">
          <span>Teams</span>
          <button className="side-add" onClick={onNewTeam} title="New team" aria-label="New team">
            <Plus size={14} strokeWidth={2} />
          </button>
        </div>
        <div className="side-team-list">
          {teams?.map((t) => {
            const c = teamCount(t.id);
            const muted = levelOf(t.id) === 'none';
            return (
              <button key={t.id} className={`side-team ${pane === 'chats' && team === t.id ? 'on' : ''} ${c.unread && !muted ? 'new' : ''} ${muted ? 'muted' : ''}`} onClick={() => onTeam(t.id)} title={t.name}>
                <TeamTile team={t} className="side-tile" />
                <span>{t.name}</span>
                {c.personal > 0 && <b className="side-count">{c.personal > 99 ? '99+' : c.personal}</b>}
              </button>
            );
          })}
          {teams && (
            <button className="side-team new" onClick={onNewTeam}>
              <i>
                <Plus size={12} strokeWidth={2.2} />
              </i>
              <span>New team</span>
            </button>
          )}
        </div>
      </div>
      {nt.phase !== 'idle' && (
        <button className={`side-rec ${nt.phase}`} onClick={() => onPick('notes')} title="Open the live note">
          <span className="side-rec-mark">
            <TentTile size={30} />
            <i aria-hidden="true" />
          </span>
          <span className="side-rec-text">
            <b>{nt.phase === 'finishing' ? 'Writing your notes' : 'Taking notes'}</b>
            <span>
              {nt.phase === 'recording' ? clock(now - nt.startedAt) : 'A few seconds'}
              {nt.phase === 'recording' && nt.app && nt.app !== 'Tentey' ? ` · ${nt.app === 'your browser' ? 'Browser call' : nt.app}` : ''}
            </span>
          </span>
          {nt.phase === 'recording' && (
            <span className="bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
        </button>
      )}
      <button className={`me ${pane === 'account' ? 'on' : ''}`} onClick={() => onPick('account')} aria-label="Account">
        <PersonMark className="avatar" photo={photo} fallback={(name || handle || '?').trim()[0]?.toUpperCase()} />
        <span className="who">
          <b>{name || handle}</b>
          <span>{handle}</span>
        </span>
      </button>
      <Grip />
    </nav>
  );
}
