import { useEffect, useState } from 'react';

import { loadMine, type Mine, setShare, SHARE_LABEL, type Share } from '@/lib/freeBusy';

const ORDER: Share[] = ['off', 'chats', 'anyone'];
const SHORT: Record<Share, string> = { off: 'No one', chats: 'People I chat with', anyone: 'Anyone' };

/**
 * Who can find a time with you: one segmented choice, saved as you pick. Off until you turn it
 * on. Reports what it loaded so Find a time can say whether your side is being checked.
 */
export function ShareChoice({ userId, onLoaded, stacked }: { userId: string; onLoaded?: (mine: Mine | null) => void; stacked?: boolean }) {
  const [share, setLocal] = useState<Share | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [bad, setBad] = useState(false);

  useEffect(() => {
    let live = true;
    loadMine(userId)
      .then((m) => {
        if (!live) return;
        setLocal(m.share);
        onLoaded?.(m);
      })
      .catch((e) => {
        if (!live) return;
        setLocal('off');
        setBad(true);
        setNote(e instanceof Error ? e.message : 'Couldn’t load it.');
        onLoaded?.(null);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const pick = async (s: Share) => {
    if (s === share || saving) return;
    const prev = share;
    setLocal(s);
    setSaving(true);
    setBad(false);
    setNote('');
    try {
      await setShare(userId, s);
      setNote(s === 'off' ? 'No one can see when you’re free.' : 'Shared: when you’re busy, never what it is.');
      if (s === 'off') onLoaded?.({ share: s, busy: [], updatedAt: null });
    } catch (e) {
      setLocal(prev);
      setBad(true);
      setNote(e instanceof Error ? e.message : 'Couldn’t change it.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="share">
      <div className={`segmented ${share === null ? 'loading' : ''}`} role="radiogroup" aria-label="Who can find a time with you">
        {ORDER.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={share === s} title={SHARE_LABEL[s]} className={share === s ? 'on' : ''} disabled={share === null} onClick={() => void pick(s)}>
            {stacked ? SHARE_LABEL[s] : SHORT[s]}
          </button>
        ))}
      </div>
      <p key={note} className={`share-note ${note ? 'show' : ''} ${bad ? 'bad' : ''}`} role={bad ? 'alert' : 'status'}>
        {note}
      </p>
    </div>
  );
}
