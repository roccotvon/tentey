import { Smartphone } from 'lucide-react';

import { PANES, type PaneId } from '@/lib/nav';

/** The panes still coming to the desktop say so plainly. (Home, Ask, Notes and Schedule have their own views.) */
export function Pane({ id }: { id: PaneId }) {
  const pane = PANES.find((p) => p.id === id)!;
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
