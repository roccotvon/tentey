import { Check, Loader2 } from 'lucide-react';
import { useState } from 'react';

import { GoogleLogo } from '@/components/ProviderLogos';
import { connectGoogle, useConnections, type Kind } from '@/lib/connections';

const ROWS: { kind: Kind; name: string; why: string }[] = [
  { kind: 'gcal', name: 'Google Calendar', why: 'Briefs you before each call and fills Schedule.' },
  { kind: 'gmail', name: 'Gmail', why: 'Sends follow-ups from your own address. Send-only.' },
];

/**
 * On Home until both are connected: Google Calendar and Gmail, one click each. It goes away by
 * itself once both are done, here or in Account.
 */
export function ConnectCard() {
  const c = useConnections();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [err, setErr] = useState('');
  if (!c.loaded || !c.gcal.configured) return null;
  const done = ROWS.filter((r) => c[r.kind].email).length;
  if (done === ROWS.length) return null;
  const go = async (k: Kind) => {
    setBusy(k);
    setErr('');
    const r = await connectGoogle(k);
    setBusy(null);
    if (!r.ok) setErr(r.message);
  };
  return (
    <section className="connect-card" aria-label="Connect your calendar and email">
      <div className="connect-head">
        <div>
          <h2>Connect your calendar and email</h2>
          <p>So Tentey knows your meetings and can send follow-ups for you.</p>
        </div>
        <span className="connect-count">{done} of 2</span>
      </div>
      {ROWS.map((r) => {
        const email = c[r.kind].email;
        return (
          <div key={r.kind} className={`connect-row ${email ? 'done' : ''}`}>
            <span className="connect-logo" aria-hidden>
              {email ? <Check size={15} strokeWidth={2.4} /> : <GoogleLogo size={16} />}
            </span>
            <span className="connect-tx">
              <b>{r.name}</b>
              <span>{email ? `Connected as ${email}` : r.why}</span>
            </span>
            {email ? null : (
              <button type="button" className="btn primary sm" disabled={!!busy} onClick={() => void go(r.kind)}>
                {busy === r.kind ? (
                  <>
                    <Loader2 size={14} className="spin" /> Finish in your browser
                  </>
                ) : (
                  'Connect'
                )}
              </button>
            )}
          </div>
        );
      })}
      {err ? <p className="connect-err">{err}</p> : null}
    </section>
  );
}
