import { AtSign, CircleCheck, CornerDownRight, Hash, MessageCircle, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { type Alert, dismissToast, goFor, type Kind, useToasts } from '@/lib/inbox';

const LABEL: Record<Kind, string> = { task: 'Task', mention: 'Mention', reply: 'Reply', dm: 'Message', agent: 'Agent', channel: 'Team' };
const ICON: Record<Kind, typeof AtSign> = { task: CircleCheck, mention: AtSign, reply: CornerDownRight, dm: MessageCircle, agent: Sparkles, channel: Hash };

const initials = (s: string) =>
  s
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/**
 * New messages while you're using Tentey: a card in the bottom corner, newest nearest the corner,
 * at most three. Click to open the chat; it goes by itself after a few seconds (longer for
 * things for you), and waits while the pointer is on it.
 */
export function Toasts({ onGo }: { onGo: (go: string) => void }) {
  const list = useToasts();
  return (
    <div className="toasts" aria-live="polite" aria-label="Notifications">
      {list.map((a) => (
        <Toast key={a.key} alert={a} onGo={onGo} />
      ))}
    </div>
  );
}

function Toast({ alert: a, onGo }: { alert: Alert; onGo: (go: string) => void }) {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const life = a.kind === 'channel' ? 5000 : 8000;
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => dismissToast(a.key), reduce ? 0 : 160);
  };
  const arm = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(leave, life);
  };
  // A new message in the same chat refreshes the card and its time.
  useEffect(() => {
    setLeaving(false);
    arm();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.at]);

  const Icon = ICON[a.kind];
  return (
    <div className={`toast ${a.kind} ${leaving ? 'leaving' : ''}`} onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={arm}>
      <button
        className="toast-open"
        onClick={() => {
          onGo(a.go ?? goFor(a));
          leave();
        }}
      >
        <span className={`toast-mark ${a.agent ? 'agent' : ''}`} aria-hidden="true">
          {a.agent ? <Sparkles size={15} /> : initials(a.from)}
          <i>
            <Icon size={10} strokeWidth={2.4} />
          </i>
        </span>
        <span className="toast-text">
          <span className="toast-top">
            <span className="toast-kind">{LABEL[a.kind]}</span>
            <span className="toast-where">{a.dm ? 'Direct message' : a.where}</span>
          </span>
          <b>
            {a.title}
            {a.count > 1 && <em className="toast-more">+{a.count - 1} more</em>}
          </b>
          {a.text && <span className="toast-body">{a.text}</span>}
          {a.kind === 'task' && <span className="toast-sub">From {a.from}</span>}
        </span>
      </button>
      <button className="toast-x" onClick={leave} aria-label="Dismiss">
        <X size={13} />
      </button>
    </div>
  );
}
