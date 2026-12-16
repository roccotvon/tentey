import { useEffect, useState } from 'react';

import { Button } from '@/components/Button';
import { GoogleLogo } from '@/components/ProviderLogos';

type Status = { configured: boolean; email: string | null };
type Kind = 'gmail' | 'gcal';

const COPY: Record<Kind, { name: string; what: string }> = {
  gmail: { name: 'Gmail', what: 'Send follow-ups from your own address. Send-only: Tentey can never read your inbox.' },
  gcal: { name: 'Google Calendar', what: 'Your meetings in Schedule and on the call card, and your busy times for Find a time if you share them.' },
};

/** Connect or disconnect one Google feature. Sign-in happens in your browser; tokens stay on this computer. */
function Row({ kind }: { kind: Kind }) {
  const api = window.tentey[kind];
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    void api.status().then(setS);
  }, [api]);
  const connect = async () => {
    setBusy(true);
    setErr('');
    const r = await api.connect();
    setBusy(false);
    if (r.ok) setS((p) => ({ configured: p?.configured ?? true, email: r.value }));
    else setErr(r.message);
  };
  const disconnect = async () => {
    await api.disconnect();
    setS((p) => (p ? { ...p, email: null } : p));
  };
  return (
    <div className="row">
      <span className="conn-logo" aria-hidden>
        <GoogleLogo size={18} />
      </span>
      <div className="label">
        <b>{COPY[kind].name}</b>
        <span>{s?.email ? `Connected as ${s.email}.` : COPY[kind].what}</span>
        {err && <span className="conn-err">{err}</span>}
        {s && !s.configured && <span>Available in the installed app.</span>}
      </div>
      {s?.email ? (
        <Button kind="secondary" onClick={() => void disconnect()}>
          Disconnect
        </Button>
      ) : (
        <Button kind="primary" disabled={!s?.configured || busy} onClick={() => void connect()}>
          {busy ? 'Finish in your browser' : 'Connect'}
        </Button>
      )}
    </div>
  );
}

export function GoogleConnections() {
  return (
    <div className="group">
      <Row kind="gmail" />
      <Row kind="gcal" />
    </div>
  );
}
