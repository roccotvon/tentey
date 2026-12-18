import { initials, type LivePeer, type LiveStatus } from '@/lib/liveDocs';
import type { Team } from '@/lib/teams';

/**
 * Above a live team doc: whether it's live, whose team it is, and who else has it open, each in
 * their cursor colour.
 */
export function LiveBar({ team, status, problem, peers }: { team: Team | null; status: LiveStatus; problem: string; peers: LivePeer[] }) {
  // The same person on two devices is one face here.
  const people: LivePeer[] = [];
  for (const p of peers) if (!people.some((x) => x.user === p.user)) people.push(p);
  const shown = people.slice(0, 5);
  const more = people.length - shown.length;
  const label = status === 'live' ? 'Live' : status === 'offline' ? 'Offline' : status === 'opening' ? 'Connecting' : status === 'gone' ? 'No access' : 'Not available';
  const here = people.length ? `${people.map((p) => p.name).join(', ')} ${people.length === 1 ? 'is' : 'are'} here` : 'Only you are here';
  return (
    <div className={`live-bar ${status}`} title={problem || (status === 'offline' ? 'Your edits are kept and go up when you’re back online' : here)}>
      <span className="live-state">
        <i />
        {label}
      </span>
      {team && <span className="live-team">{team.name}</span>}
      <span className="live-faces" aria-label={here}>
        {shown.map((p) => (
          <span key={p.user} className="live-face" style={{ background: p.color }} title={p.name}>
            {initials(p.name)}
          </span>
        ))}
        {more > 0 && <span className="live-face more">+{more}</span>}
      </span>
    </div>
  );
}
