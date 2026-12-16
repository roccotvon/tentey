import { Search } from 'lucide-react';

import { TentTile } from '@/components/TentMark';
import { PANES, type PaneId } from '@/lib/nav';
import { MOD } from '@/lib/platform';

type Props = {
  pane: PaneId | 'account';
  onPick: (p: PaneId | 'account') => void;
  onSearch: () => void;
  name: string;
  handle: string;
};

export function Sidebar({ pane, onPick, onSearch, name, handle }: Props) {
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
            <kbd className="kbd">{i + 1}</kbd>
          </button>
        ))}
      </div>
      <button className={`me ${pane === 'account' ? 'on' : ''}`} onClick={() => onPick('account')} aria-label="Account">
        <span className="avatar">{(name || handle || '?').trim()[0]?.toUpperCase()}</span>
        <span className="who">
          <b>{name || handle}</b>
          <span>{handle}</span>
        </span>
      </button>
    </nav>
  );
}
