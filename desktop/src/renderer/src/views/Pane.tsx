import { Smartphone } from 'lucide-react';

import { PANES, type PaneId } from '@/lib/nav';
import { MOD } from '@/lib/platform';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Home: where to go. The other panes say plainly that they're still coming to the desktop. */
export function Pane({ id, first, onGo }: { id: PaneId; first: string; onGo: (p: PaneId) => void }) {
  const pane = PANES.find((p) => p.id === id)!;
  if (id === 'home') {
    return (
      <div className="pane-inner">
        <h1>{first ? `${greeting()}, ${first}` : greeting()}</h1>
        <p className="sub">Everything your team talks about, in one place.</p>
        <div className="cards">
          {PANES.slice(1).map(({ id: p, label, icon: Icon, blurb }, i) => (
            <button key={p} className="card" onClick={() => onGo(p)}>
              <span className="tile">
                <Icon size={18} strokeWidth={1.85} />
              </span>
              <b>{label}</b>
              <span>{blurb}</span>
              <span>
                <kbd className="kbd">{MOD}</kbd> <kbd className="kbd">{i + 2}</kbd>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  const Icon = pane.icon;
  return (
    <div className="pane-inner">
      <h1>{pane.label}</h1>
      <p className="sub">{pane.blurb}</p>
      <div className="empty">
        <span className="tile">
          <Icon size={22} strokeWidth={1.75} />
        </span>
        <b>Coming to the desktop app soon</b>
        <p>
          <Smartphone size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
          {pane.label} works in Tentey on your iPhone today, with the same account.
        </p>
      </div>
    </div>
  );
}
