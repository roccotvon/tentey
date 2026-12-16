import './record.css';

import { Mic } from 'lucide-react';

import { clock, startNotes, stopNotes, useNotetaker, useTicker } from '@/lib/notetaker';

/**
 * The one control for recording a meeting: a big switch. On records your microphone and your
 * computer's sound; off stops and has Tentey write the notes. The whole card is the switch, so
 * there's nothing else to choose.
 */
export function RecordSwitch({ onStarted, compact }: { onStarted?: () => void; compact?: boolean }) {
  const nt = useNotetaker();
  const now = useTicker(nt.phase === 'recording');
  const on = nt.phase === 'recording' || nt.phase === 'starting';
  const flip = () => {
    if (nt.phase === 'starting' || nt.phase === 'finishing') return;
    if (on) return void stopNotes();
    void startNotes('Tentey', false);
    onStarted?.();
  };
  const where = nt.app && nt.app !== 'Tentey' ? `${nt.app} meeting` : 'Recording';
  const title =
    nt.phase === 'recording' ? `${where} · ${clock(now - nt.startedAt)}` : nt.phase === 'starting' ? 'Starting…' : nt.phase === 'finishing' ? 'Writing your notes…' : 'Record a meeting';
  const sub =
    nt.phase === 'recording'
      ? 'Switch off when it ends and Tentey writes it up.'
      : nt.phase === 'finishing'
        ? 'About a minute. You can close the window.'
        : nt.phase === 'starting'
          ? 'Turning on your microphone.'
          : 'Hears your microphone and your computer’s sound.';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Record a meeting"
      className={`rec-switch ${nt.phase} ${on ? 'on' : ''} ${compact ? 'compact' : ''}`}
      disabled={nt.phase === 'finishing'}
      onClick={flip}
    >
      <span className="rec-switch-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
      <span className="rec-switch-track" aria-hidden>
        <span className="rec-switch-knob">{on ? <i className="rec-switch-dot" /> : <Mic size={16} strokeWidth={2} />}</span>
      </span>
    </button>
  );
}
