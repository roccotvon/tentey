import { Loader2, Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { TentIcon } from '@/components/TentMark';
import { type Agent, createAgent, slugFor, type Team } from '@/lib/teams';

/**
 * A team's agents: the built-in ones and the team's own, each called with @name in the chat,
 * on any device. Make one with a name and what it should do; it's ready to call at once.
 */
export function TeamAgents({ team, agents, onClose, onMade, onUse }: { team: Team; agents: Agent[]; onClose: () => void; onMade: () => void; onUse: (slug: string) => void }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), onClose());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function make() {
    setBusy(true);
    setProblem('');
    try {
      const a = await createAgent(team.id, { name, description, instructions });
      onMade();
      onUse(a.slug);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t make the agent.');
      setBusy(false);
    }
  }

  const slug = slugFor(name);
  return (
    <div className="team-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="team-sheet agents-sheet" role="dialog" aria-label={`${team.name} agents`}>
        <button className="team-x" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
        {making ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
          >
            <span className="team-tile big">
              <Sparkles size={19} />
            </span>
            <h2>New agent</h2>
            <p className="team-lede">Everyone in {team.name} can call it in the chat by typing its @name, here and on their iPhone.</p>
            <label className="team-label" htmlFor="ag-name">
              Name
            </label>
            <input id="ag-name" className="input" autoFocus maxLength={40} placeholder="Customer research" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
            {slug && <p className="agent-slug">Called with <b>@{slug}</b></p>}
            <label className="team-label" htmlFor="ag-what">
              What it does <span>(one line, shown to the team)</span>
            </label>
            <input id="ag-what" className="input" maxLength={200} placeholder="Pulls quotes and pain points from customer calls" value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
            <label className="team-label" htmlFor="ag-how">
              Instructions
            </label>
            <textarea
              id="ag-how"
              className="input agent-how"
              rows={5}
              maxLength={4000}
              placeholder="Read the chat and the notes shared in it. List what customers asked for, with a short quote and who said it. End with the three things we should do next."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              disabled={busy}
            />
            {problem && <p className="error team-problem">{problem}</p>}
            <div className="team-actions">
              <button type="button" className="link team-switch" onClick={() => setMaking(false)}>
                Back to agents
              </button>
              <button type="submit" className="btn primary" disabled={!name.trim() || !instructions.trim() || busy}>
                {busy && <Loader2 size={15} className="spin" />}
                Make agent
              </button>
            </div>
          </form>
        ) : (
          <div>
            <h2>Agents</h2>
            <p className="team-lede">Type @ in {team.name}’s chat to call one in. Pick one here to start a message to it.</p>
            <div className="agent-list">
              {agents.map((a) => (
                <button key={a.slug} className="agent-row" onClick={() => onUse(a.slug)}>
                  <span className={`agent-mark ${a.custom ? 'own' : ''}`}>{a.custom ? a.name[0]?.toUpperCase() : <TentIcon size={14} />}</span>
                  <span className="agent-text">
                    <b>
                      {a.name} <i>@{a.slug}</i>
                    </b>
                    <span>{a.description}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="team-actions">
              <span />
              <button className="btn primary" onClick={() => setMaking(true)}>
                <Plus size={15} />
                New agent
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
