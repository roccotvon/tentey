import { Camera, Check, Link2, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';

import { PersonMark } from '@/components/PersonMark';
import { TeamSheet } from '@/components/TeamSheet';
import { TeamTile } from '@/components/TeamTile';
import { displayName, personById } from '@/lib/chats';
import { setTeamPhoto, shrinkPhoto, type Team, teamInviteLink } from '@/lib/teams';

/**
 * Who's in a team, with its picture and invite link. Owners change the picture here; it shows on
 * everyone's desktop and iPhone.
 *
 * The sizes sit on one grid: 24 px around the edge, a 56 px picture whose height is exactly the name
 * (32) plus a 4 px gap plus the line under it (20), 48 px rows whose marks line up with the picture's
 * left edge and whose Owner badges line up with the button's right edge.
 */
export function TeamMembers({ team, userId, onClose }: { team: Team; userId: string; onClose: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState<'idle' | 'busy' | 'done'>('idle');
  const owner = team.role === 'owner';

  async function photo(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setProblem('');
    try {
      await setTeamPhoto(team.id, await shrinkPhoto(file));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t change the picture.');
    }
    setBusy(false);
  }

  async function unphoto() {
    setBusy(true);
    setProblem('');
    try {
      await setTeamPhoto(team.id, null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t remove the picture.');
    }
    setBusy(false);
  }

  async function copy() {
    if (copied === 'busy') return;
    setCopied('busy');
    setProblem('');
    let link: string;
    try {
      link = await teamInviteLink(team.id);
    } catch (e) {
      setCopied('idle');
      return setProblem(e instanceof Error ? e.message : 'Couldn’t make an invite link.');
    }
    try {
      await window.tentey.clipboard.write(link);
      setCopied('done');
      setTimeout(() => setCopied((c) => (c === 'done' ? 'idle' : c)), 2200);
    } catch {
      setCopied('idle');
      setProblem(`Couldn’t copy it. The link is ${link}`);
    }
  }

  // You first, then owners, then everyone else by name.
  const people = [...team.members].sort((a, b) => {
    const rank = (id: string) => (id === userId ? 0 : team.owners.includes(id) ? 1 : 2);
    return rank(a) - rank(b) || displayName(personById(a)).localeCompare(displayName(personById(b)));
  });
  const count = team.members.length === 1 ? 'Just you so far' : `${team.members.length} people`;

  return (
    <TeamSheet label={`${team.name} members`} className="members-sheet" onClose={onClose}>
      <div className="members-top">
        <button className="members-photo" onClick={() => owner && pick.current?.click()} disabled={!owner || busy} title={owner ? 'Change the team picture' : undefined} aria-label={owner ? 'Change the team picture' : undefined}>
          <TeamTile team={team} size={56} />
          {owner && <span className="members-cam">{busy ? <Loader2 size={12} className="spin" /> : <Camera size={12} />}</span>}
        </button>
        <div className="members-id">
          <h2>{team.name}</h2>
          <p className="members-meta">
            <span>{count}</span>
            {owner && (
              <>
                <button className="link" onClick={() => pick.current?.click()} disabled={busy}>
                  {team.photo ? 'Change picture' : 'Add a picture'}
                </button>
                {team.photo && (
                  <button className="link" onClick={() => void unphoto()} disabled={busy}>
                    Remove
                  </button>
                )}
              </>
            )}
          </p>
        </div>
        <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => void photo(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
      </div>
      {problem && (
        <p className="error team-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="member-list scroll-fade">
        {people.map((id) => {
          const p = personById(id);
          const name = displayName(p);
          return (
            <div key={id} className="member">
              <PersonMark className="member-mark" photo={p?.photo} fallback={name.replace(/^@/, '')[0]?.toUpperCase() ?? '?'} />
              <span className="member-text">
                <b>
                  <span className="member-name">{name}</span>
                  {id === userId && <i>(you)</i>}
                </b>
                {p?.username && !name.startsWith('@') && <span>@{p.username}</span>}
              </span>
              {team.owners.includes(id) && <span className="member-role">Owner</span>}
            </div>
          );
        })}
      </div>
      <div className="members-foot">
        <span className="members-hint">Anyone with the link can join.</span>
        <button className="btn primary members-copy" onClick={() => void copy()} aria-busy={copied === 'busy'}>
          {copied === 'done' ? <Check size={15} /> : copied === 'busy' ? <Loader2 size={15} className="spin" /> : <Link2 size={15} />}
          {copied === 'done' ? 'Link copied' : 'Copy invite link'}
        </button>
      </div>
    </TeamSheet>
  );
}
