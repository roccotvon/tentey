import { Check, FileText, Hash, Loader2, StickyNote, Users } from 'lucide-react';
import { useEffect, useState } from 'react';

import { TeamSheet } from '@/components/TeamSheet';
import { TeamTile } from '@/components/TeamTile';
import { type Pending, upload } from '@/lib/chatFiles';
import type { LiveContent } from '@/lib/live/model';
import { shareLive } from '@/lib/liveDocs';
import { type Channel, loadChannels, shareToTeam, type Snapshot, type Team, useTeams } from '@/lib/teams';

/**
 * Share to a team: pick a team, and one of its channels (General unless you choose), add a line
 * if you like, and it posts there as a card everyone can open, on the desktop and their iPhone.
 */
export function ShareToTeam({
  what,
  note,
  body: initial = '',
  title = 'Share to a team',
  live,
  onClose,
  onShared,
  pdf,
  startAs = 'card',
}: {
  /** Makes it into a PDF, for sending it as a file instead of a card. */
  pdf?: () => Promise<Pending>;
  startAs?: 'card' | 'pdf';
  /** What's being shared, for the heading: "Weekly sync". */
  what: string;
  note: Snapshot | null;
  body?: string;
  title?: string;
  /** A page, sheet or note to share as a live team doc everyone edits together. */
  live?: { content: LiveContent; localId: string };
  onClose: () => void;
  /** `doc` is the live team doc it became, when there is one. */
  onShared?: (team: Team, doc: string | null) => void;
}) {
  const { teams } = useTeams();
  const [team, setTeam] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channel, setChannel] = useState<string | null>(null);
  const [body, setBody] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Team | null>(null);
  const [problem, setProblem] = useState('');
  const [closing, setClosing] = useState(false);
  const [as, setAs] = useState<'card' | 'pdf'>(pdf ? startAs : 'card');

  useEffect(() => {
    if (!team && teams?.length) setTeam(teams[0]!.id);
  }, [teams, team]);
  useEffect(() => {
    setChannel(null);
    setChannels([]);
    if (team) void loadChannels(team).then(setChannels).catch(() => {});
  }, [team]);

  async function share() {
    const t = teams?.find((x) => x.id === team);
    if (!t || busy) return;
    setBusy(true);
    setProblem('');
    try {
      let doc: string | null = null;
      if (as === 'pdf' && pdf) await shareToTeam(t.id, channel, null, body, [await upload(t.id, await pdf())]);
      else if (live) doc = await shareLive(t, channel, live.content, live.localId, body, note);
      else await shareToTeam(t.id, channel, note, body);
      setDone(t);
      onShared?.(t, doc);
      setTimeout(() => setClosing(true), 900);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t share it.');
      setBusy(false);
    }
  }

  return (
    <TeamSheet label={title} className="share-sheet" onClose={onClose} closing={closing}>
        <span className={`team-tile big ${done ? 'done' : ''}`}>{done ? <Check size={20} /> : <Users size={19} />}</span>
        <h2>{done ? `Shared with ${done.name}` : title}</h2>
        <p className="team-lede">
          {done
            ? live && as === 'card'
              ? 'Everyone in the team can open it and edit it with you.'
              : 'Everyone in the team can open it now.'
            : as === 'pdf'
              ? `“${what}” goes into the team’s chat as a PDF anyone can open.`
              : live
                ? `“${what}” goes into the team’s chat, and everyone in the team can edit it with you, live.`
                : `“${what}” goes into the team’s chat as a card anyone can open.`}
        </p>
        {!done &&
          (teams && !teams.length ? (
            <p className="team-found">You’re not in a team yet. Make one from Teams in the sidebar.</p>
          ) : (
            <>
              <span className="team-label">Team</span>
              <div className="share-teams">
                {(teams ?? []).map((t) => (
                  <button key={t.id} className={`share-team ${team === t.id ? 'on' : ''}`} onClick={() => setTeam(t.id)}>
                    <TeamTile team={t} className="side-tile" />
                    {t.name}
                  </button>
                ))}
              </div>
              {channels.length > 0 && (
                <>
                  <span className="team-label">Channel</span>
                  <div className="share-teams">
                    <button className={`chan ${channel === null ? 'on' : ''}`} onClick={() => setChannel(null)}>
                      <Hash size={12} strokeWidth={2.2} />
                      general
                    </button>
                    {channels.map((c) => (
                      <button key={c.id} className={`chan ${channel === c.id ? 'on' : ''}`} onClick={() => setChannel(c.id)}>
                        <Hash size={12} strokeWidth={2.2} />
                        {c.name}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {pdf && (
                <>
                  <span className="team-label">Send it as</span>
                  <div className="share-teams">
                    <button className={`chan ${as === 'card' ? 'on' : ''}`} onClick={() => setAs('card')}>
                      <StickyNote size={12} strokeWidth={2.2} />
                      {live ? 'A live doc' : 'A card'}
                    </button>
                    <button className={`chan ${as === 'pdf' ? 'on' : ''}`} onClick={() => setAs('pdf')}>
                      <FileText size={12} strokeWidth={2.2} />
                      A PDF
                    </button>
                  </div>
                </>
              )}
              <label className="team-label" htmlFor="share-body">
                Message <span>(optional)</span>
              </label>
              <textarea id="share-body" className="input share-body" rows={body.length > 120 ? 8 : 2} placeholder="Add a line for the team" value={body} onChange={(e) => setBody(e.target.value)} disabled={busy} />
              {problem && <p className="error team-problem">{problem}</p>}
              <div className="team-actions">
                <span />
                <button className="btn primary" onClick={() => void share()} disabled={!team || busy}>
                  {busy && <Loader2 size={15} className="spin" />}
                  Share
                </button>
              </div>
            </>
          ))}
    </TeamSheet>
  );
}
