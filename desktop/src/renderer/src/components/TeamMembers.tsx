import { Camera, Check, Link2, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { PersonMark } from '@/components/PersonMark';
import { TeamTile } from '@/components/TeamTile';
import { displayName, personById } from '@/lib/chats';
import { setTeamPhoto, shrinkPhoto, type Team, teamInviteLink } from '@/lib/teams';

/**
 * Who's in a team, with its picture and invite link. Owners change the picture here; it shows on
 * everyone's desktop and iPhone.
 */
export function TeamMembers({ team, userId, onClose }: { team: Team; userId: string; onClose: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState<'idle' | 'busy' | 'done' | 'fail'>('idle');
  const owner = team.role === 'owner';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), onClose());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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

  async function copy() {
    setCopied('busy');
    try {
      await window.tentey.clipboard.write(await teamInviteLink(team.id));
      setCopied('done');
      setTimeout(() => setCopied('idle'), 2200);
    } catch {
      setCopied('fail');
    }
  }

  // You first, then owners, then everyone else by name.
  const people = [...team.members].sort((a, b) => {
    const rank = (id: string) => (id === userId ? 0 : team.owners.includes(id) ? 1 : 2);
    return rank(a) - rank(b) || displayName(personById(a)).localeCompare(displayName(personById(b)));
  });

  return (
    <div className="team-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="team-sheet members-sheet" role="dialog" aria-label={`${team.name} members`}>
        <button className="team-x" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        <div className="members-top">
          <button className="members-photo" onClick={() => owner && pick.current?.click()} disabled={!owner || busy} title={owner ? 'Change the team picture' : undefined}>
            <TeamTile team={team} size={64} />
            {owner && <span className="members-cam">{busy ? <Loader2 size={13} className="spin" /> : <Camera size={13} />}</span>}
          </button>
          <div>
            <h2>{team.name}</h2>
            <p className="team-lede">
              {team.members.length === 1 ? 'Just you so far.' : `${team.members.length} people.`} Everyone here sees the chat, its channels and what’s shared in it.
            </p>
            {owner && (
              <span className="members-photo-acts">
                <button className="link" onClick={() => pick.current?.click()} disabled={busy}>
                  {team.photo ? 'Change picture' : 'Add a picture'}
                </button>
                {team.photo && (
                  <button className="link" onClick={() => void setTeamPhoto(team.id, null).catch((e: Error) => setProblem(e.message))} disabled={busy}>
                    Remove
                  </button>
                )}
              </span>
            )}
          </div>
          <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => void photo(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        </div>
        {problem && <p className="error team-problem">{problem}</p>}
        <div className="member-list">
          {people.map((id) => {
            const p = personById(id);
            const name = displayName(p);
            return (
              <div key={id} className="member">
                <PersonMark className="member-mark" photo={p?.photo} fallback={name.replace(/^@/, '')[0]?.toUpperCase() ?? '?'} />
                <span className="member-text">
                  <b>
                    {name}
                    {id === userId && <i> (you)</i>}
                  </b>
                  {p?.username && !name.startsWith('@') && <span>@{p.username}</span>}
                </span>
                {team.owners.includes(id) && <span className="member-role">Owner</span>}
              </div>
            );
          })}
        </div>
        <div className="team-actions">
          <span className="members-hint">Anyone with the link can join, on the desktop or iPhone.</span>
          <button className="btn primary" onClick={() => void copy()} disabled={copied === 'busy'}>
            {copied === 'done' ? <Check size={15} /> : copied === 'busy' ? <Loader2 size={15} className="spin" /> : <Link2 size={15} />}
            {copied === 'done' ? 'Link copied' : copied === 'fail' ? 'Couldn’t copy. Try again' : 'Copy invite link'}
          </button>
        </div>
      </div>
    </div>
  );
}
