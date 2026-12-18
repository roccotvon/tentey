import { Mail, Users } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/Button';
import { ShareToTeam } from '@/components/ShareToTeam';
import { connectGoogle, refreshConnections, useConnections } from '@/lib/connections';
import type { Snapshot } from '@/lib/teams';

type Block = { type: string; text: string; done?: boolean };
const plain = (s: string) => s.replace(/\*\*/g, '');

/** The email Tentey drafts from a note: the summary, then the action items. */
function draft(title: string, summary: string | undefined, blocks: Block[] = []) {
  const todos = blocks.filter((b) => b.type === 'todo' && !b.done).map((b) => `- ${plain(b.text)}`);
  return [
    'Hi all,',
    '',
    `Thanks for the time today. A quick recap of ${title || 'our meeting'}:`,
    '',
    plain(summary ?? '').trim(),
    ...(todos.length ? ['', 'Next steps:', ...todos] : []),
    '',
    'Thanks,',
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** "Email follow-up" on a note: writes the draft and sends it from your own Gmail. */
export function FollowUp({ title, summary, blocks, snapshot }: { title: string; summary?: string; blocks?: Block[]; snapshot?: Snapshot }) {
  const [open, setOpen] = useState(false);
  const [toTeam, setToTeam] = useState(false);
  const from = useConnections().gmail.email;
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const start = () => {
    setSubject(`Follow-up: ${title || 'our meeting'}`);
    setBody(draft(title, summary, blocks));
    setMsg('');
    setOpen(true);
  };
  const connect = async () => {
    setBusy(true);
    const r = await connectGoogle('gmail');
    setBusy(false);
    if (!r.ok) setMsg(r.message);
  };
  const send = async () => {
    setBusy(true);
    setMsg('');
    const r = await window.tentey.gmail.send({ to: to.split(/[,;\s]+/).filter(Boolean), subject, body });
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      setTo('');
      window.tentey.notify('Follow-up sent', `From ${from ?? 'your Gmail'}.`);
    } else {
      setMsg(r.message);
      if (r.code === 'not_connected') void refreshConnections();
    }
  };

  if (!open)
    return (
      <button type="button" className="followup-btn" onClick={start}>
        <Mail size={14} strokeWidth={2} /> Email follow-up
      </button>
    );
  return (
    <div className="followup">
      <div className="followup-head">
        <b>Email follow-up</b>
        <span>{from ? `From ${from}` : 'Connect Gmail to send from your own address.'}</span>
      </div>
      <input className="followup-field" placeholder="To (email addresses)" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
      <input className="followup-field" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
      <textarea className="followup-field body" rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
      {msg && <p className="conn-err">{msg}</p>}
      <div className="followup-actions">
        <Button kind="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <button type="button" className="followup-btn team" onClick={() => setToTeam(true)} title="Post this follow-up in a team’s chat, so everyone in it gets it">
          <Users size={14} strokeWidth={2} /> Send to a team
        </button>
        {from ? (
          <Button kind="primary" busy={busy} disabled={!to.trim()} onClick={() => void send()}>
            Send
          </Button>
        ) : (
          <Button kind="primary" busy={busy} onClick={() => void connect()}>
            {busy ? 'Finish in your browser' : 'Connect Gmail'}
          </Button>
        )}
      </div>
      {toTeam && (
        <ShareToTeam
          title="Send follow-up to a team"
          what={title || 'Untitled'}
          note={snapshot ?? null}
          body={body}
          onClose={() => setToTeam(false)}
          onShared={(t) => window.tentey.notify('Follow-up sent', `Posted in ${t.name}.`)}
        />
      )}
    </div>
  );
}
