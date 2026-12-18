import { Check, Copy, Link2, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { createTeam, inviteCode, invitePreview, joinTeam, teamInviteLink } from '@/lib/teams';

type Step = { kind: 'name' } | { kind: 'join' } | { kind: 'made'; id: string; name: string; link: string | null };

/**
 * New team: name it, and it's made, with its invite link ready to copy. "Join with a link"
 * switches to pasting a teammate's invite instead. Opens the team's chat when you're done.
 */
export function NewTeam({ onClose, onOpen, code: given = '' }: { onClose: () => void; onOpen: (teamId: string) => void; code?: string }) {
  const [step, setStep] = useState<Step>({ kind: given ? 'join' : 'name' });
  const [name, setName] = useState('');
  const [invite, setInvite] = useState(given);
  const [preview, setPreview] = useState<{ name: string; members: number } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setProblem('');
    requestAnimationFrame(() => field.current?.focus());
  }, [step.kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Looks up a pasted invite as you type, so you see which team you're joining before you do.
  const code = inviteCode(invite);
  useEffect(() => {
    if (step.kind !== 'join' || code.length < 4) return setPreview(undefined);
    let live = true;
    setPreview(undefined);
    const t = setTimeout(() => {
      invitePreview(code)
        .then((p) => live && setPreview(p))
        .catch(() => live && setPreview(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [code, step.kind]);

  async function make() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setProblem('');
    try {
      const id = await createTeam(name);
      const link = await teamInviteLink(id).catch(() => null);
      setStep({ kind: 'made', id, name: name.trim(), link });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t make the team.');
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (!code || busy) return;
    setBusy(true);
    setProblem('');
    try {
      onOpen(await joinTeam(code));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t join the team.');
      setBusy(false);
    }
  }

  async function copy(link: string) {
    await window.tentey.clipboard.write(link).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="team-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="team-sheet" role="dialog" aria-label={step.kind === 'join' ? 'Join a team' : 'New team'}>
        <button className="team-x" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        {step.kind === 'name' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
          >
            <span className="team-tile big">{(name.trim()[0] ?? '+').toUpperCase()}</span>
            <h2>New team</h2>
            <p className="team-lede">A group chat for the people you work with, with Tentey and its agents in every thread. Meetings land here as notes.</p>
            <label className="team-label" htmlFor="team-name">
              Team name
            </label>
            <input id="team-name" ref={field} className="input" placeholder="Sales, Product, Leadership…" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
            {problem && <p className="error team-problem">{problem}</p>}
            <div className="team-actions">
              <button type="button" className="link team-switch" onClick={() => setStep({ kind: 'join' })}>
                <Link2 size={14} />
                Join with an invite link
              </button>
              <button type="submit" className="btn primary" disabled={!name.trim() || busy}>
                {busy ? <Loader2 size={15} className="spin" /> : null}
                Make team
              </button>
            </div>
          </form>
        )}
        {step.kind === 'join' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void join();
            }}
          >
            <span className="team-tile big">
              <Link2 size={20} />
            </span>
            <h2>Join a team</h2>
            <p className="team-lede">Paste the invite link a teammate sent you, or just its code.</p>
            <label className="team-label" htmlFor="team-invite">
              Invite link
            </label>
            <input id="team-invite" ref={field} className="input" placeholder="tentey.com/join/…" spellCheck={false} value={invite} onChange={(e) => setInvite(e.target.value)} disabled={busy} />
            {code.length >= 4 && (
              <p className="team-found">
                {preview === undefined ? (
                  'Looking up the invite…'
                ) : preview ? (
                  <>
                    <span className="team-tile">{preview.name[0]?.toUpperCase()}</span>
                    <b>{preview.name}</b>
                    <span>
                      {preview.members} {preview.members === 1 ? 'person' : 'people'}
                    </span>
                  </>
                ) : (
                  'That invite didn’t work. Ask your teammate for a new link.'
                )}
              </p>
            )}
            {problem && <p className="error team-problem">{problem}</p>}
            <div className="team-actions">
              <button type="button" className="link team-switch" onClick={() => setStep({ kind: 'name' })}>
                Make a new team instead
              </button>
              <button type="submit" className="btn primary" disabled={!preview || busy}>
                {busy ? <Loader2 size={15} className="spin" /> : null}
                {preview ? `Join ${preview.name}` : 'Join'}
              </button>
            </div>
          </form>
        )}
        {step.kind === 'made' && (
          <div>
            <span className="team-tile big done">
              <Check size={20} />
            </span>
            <h2>{step.name} is ready</h2>
            <p className="team-lede">Send this link to the people you want in it. Anyone with it can join, on their iPhone or here.</p>
            {step.link ? (
              <div className="team-link">
                <span>{step.link.replace(/^https:\/\//, '')}</span>
                <button className="btn secondary" onClick={() => void copy(step.link!)}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            ) : (
              <p className="team-found">You can copy the invite link from the team’s chat.</p>
            )}
            <div className="team-actions">
              <span />
              <button className="btn primary" autoFocus onClick={() => onOpen(step.id)}>
                Open {step.name}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
