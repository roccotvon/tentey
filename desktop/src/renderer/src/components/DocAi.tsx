import './docai.css';

import { ArrowUp, Download, FileText, Mail, MessageSquare, Sheet as SheetIcon, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/Button';
import { TentIcon } from '@/components/TentMark';
import { findPeople, send as sendChat, startDm, type Person } from '@/lib/chats';
import { connectGoogle, refreshConnections, useConnections } from '@/lib/connections';
import { draftPage, draftSheet, draftText, mdToBlocks, parseDrafts, placeTable, tableSpot, docFacts, docQuestion, type Drafted } from '@/lib/docAi';
import { askedFormat, FILE_LABEL, FILE_SAVED, fileOf, formatsFor, payloadFor, type FileFormat } from '@/lib/docFiles';
import type { Doc } from '@/lib/docs';
import { loadPrefs, savePrefs } from '@/lib/prefs';
import { supabase } from '@/lib/supabase';
import { askBody, explain, fetchNotes } from '@/views/Ask';

/**
 * Ask Tentey, inside Docs: say what you need ("brief each analyst on their part of the pitch") and it
 * writes the pages or sheets, using your meeting notes. Each one can be opened, added to the doc
 * you're in, or sent from your Gmail or as a Tentey message.
 */

const PAGE_IDEAS = ['Write a briefing for each person from my last meeting', 'Turn this page into a one-page summary', 'Draft the agenda for our next meeting', 'Make a task tracker sheet from my last meeting'];
const SHEET_IDEAS = ['Add a totals row with formulas', 'Make a comparison table of the options we discussed', 'Build a budget sheet from my last meeting', 'Explain what this sheet shows, as a page'];

export function DocAi({ doc, at, onChange, onCreate, onClose }: { doc: Doc | null; at?: string | null; onChange: (d: Doc) => void; onCreate: (d: Doc, open: boolean) => void; onClose: () => void }) {
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState('');
  const [drafts, setDrafts] = useState<Drafted[]>([]);
  const [made, setMade] = useState<Record<number, Doc>>({});
  const [added, setAdded] = useState<Record<number, boolean>>({});
  const [sending, setSending] = useState<number | null>(null);
  const [saveMenu, setSaveMenu] = useState<number | null>(null);
  const [asked, setAsked] = useState('');
  const [saved, setSaved] = useState('');
  const [err, setErr] = useState('');
  const [me, setMe] = useState<string | null>(null);
  const [consent, setConsent] = useState<boolean | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const gen = useRef(0);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      const id = data.session?.user.id ?? null;
      setMe(id);
      setConsent(id ? loadPrefs(id).aiConsent === true : false);
    });
    box.current?.focus();
    return () => {
      gen.current++;
    };
  }, []);

  // The box grows with what you type.
  useEffect(() => {
    const t = box.current;
    if (!t) return;
    t.style.height = '0px';
    t.style.height = `${Math.min(180, t.scrollHeight)}px`;
  }, [task]);

  const run = async (text = task) => {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setErr('');
    setLive('');
    setDrafts([]);
    setMade({});
    setAdded({});
    setSending(null);
    setSaveMenu(null);
    setSaved('');
    setAsked(q);
    const mine = ++gen.current;
    try {
      const [notes, token] = await Promise.all([fetchNotes(), supabase.auth.getSession().then((r) => r.data.session?.access_token ?? '')]);
      const body = askBody(docQuestion(q, doc), [], notes ?? [], [], docFacts(doc));
      const res = await window.tentey.ai.ask(body, token, (soFar) => gen.current === mine && setLive(soFar));
      if (gen.current !== mine) return;
      if (!res.ok) {
        setErr(explain(res));
        return;
      }
      const out = parseDrafts(res.value.answer);
      if (!out.length) setErr('Tentey didn’t write anything for that. Try saying a bit more.');
      setDrafts(out);
    } catch {
      if (gen.current === mine) setErr('Tentey couldn’t write that just now. Try again in a moment.');
    } finally {
      if (gen.current === mine) {
        setBusy(false);
        setLive('');
      }
    }
  };

  const build = (d: Drafted): Doc => (d.kind === 'page' ? draftPage(d) : draftSheet(d));
  /** The doc for draft i, made once so opening, saving and sending all use the same one. */
  const docFor = (i: number): Doc => {
    const existing = made[i];
    if (existing) return existing;
    const d = build(drafts[i]!);
    setMade((m) => ({ ...m, [i]: d }));
    onCreate(d, false);
    return d;
  };
  /** The file each kind of draft saves as: what they asked for ("as PDFs"), else the usual one. */
  const formatOf = (d: Drafted): FileFormat => askedFormat(asked, d.kind) ?? formatsFor(d.kind)[0]!;
  const saveOne = async (i: number, format: FileFormat) => {
    setSaveMenu(null);
    const ok = await window.tentey.docs.exportAs(format, drafts[i]!.title, payloadFor(docFor(i), format));
    if (ok) setSaved(`Saved “${drafts[i]!.title}” as ${FILE_SAVED[format]}.`);
  };
  const saveAll = async () => {
    const files = drafts.map((d, i) => fileOf(docFor(i), formatOf(d)));
    const n = await window.tentey.docs.exportAll(files);
    if (n) setSaved(n === 1 ? 'Saved 1 file.' : `Saved ${n} files to that folder.`);
  };
  const open = (i: number) => {
    const existing = made[i];
    if (existing) return onCreate(existing, true);
    const d = build(drafts[i]!);
    setMade((m) => ({ ...m, [i]: d }));
    onCreate(d, true);
  };
  const createAll = () => {
    const next = { ...made };
    drafts.forEach((d, i) => {
      if (next[i]) return;
      next[i] = build(d);
      onCreate(next[i]!, false);
    });
    setMade(next);
  };
  const addHere = (i: number) => {
    const d = drafts[i]!;
    if (!doc) return;
    if (doc.kind === 'page' && d.kind === 'page') {
      const blocks = mdToBlocks(d.body);
      const empty = doc.blocks.every((b) => !b.text.replace(/<[^>]+>/g, '').trim() && b.type !== 'divider' && b.type !== 'image' && b.type !== 'table');
      // Where "/" Ask Tentey was typed, or at the end.
      const k = at ? doc.blocks.findIndex((b) => b.id === at) : -1;
      const placed = empty ? blocks : k >= 0 ? [...doc.blocks.slice(0, k + 1), ...blocks, ...doc.blocks.slice(k + 1)].filter((b, j) => !(j === k && !['table', 'image', 'divider'].includes(b.type) && !(b.text ?? '').replace(/<[^>]+>/g, '').trim())) : [...doc.blocks, ...blocks];
      onChange({ ...doc, rich: true, title: doc.title || d.title, blocks: placed, updatedAt: Date.now() });
    } else if (doc.kind === 'sheet' && d.kind === 'sheet') {
      onChange({ ...placeTable(doc, d.rows, tableSpot(doc)), title: doc.title || d.title });
    } else return;
    setAdded((a) => ({ ...a, [i]: true }));
  };

  const words = live.split(/\s+/).filter(Boolean).length;
  const writing = parseDrafts(live).filter((d) => d.title !== 'From Tentey');
  const ideas = doc?.kind === 'sheet' ? SHEET_IDEAS : PAGE_IDEAS;

  if (consent === false)
    return (
      <div className="dai">
        <div className="dai-consent">
          <span className="tile">
            <ShieldCheck size={17} strokeWidth={1.8} />
          </span>
          <div>
            <b>Use Tentey’s AI to write docs?</b>
            <p>It writes with our AI provider xAI, using your notes and the doc you have open. It doesn’t train on your data. You can turn it off in Account.</p>
          </div>
          <div className="dai-consent-actions">
            <Button kind="quiet" onClick={onClose}>
              Not now
            </Button>
            <Button
              kind="primary"
              onClick={() => {
                if (me) savePrefs(me, { aiConsent: true });
                setConsent(true);
              }}
            >
              Use Tentey’s AI
            </Button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="dai" role="region" aria-label="Ask Tentey to write">
      <form
        className={`dai-ask ${busy ? 'busy' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <span className="dai-mark">
          <TentIcon size={15} />
        </span>
        <textarea
          ref={box}
          rows={1}
          value={task}
          placeholder={
            doc?.kind === 'sheet'
              ? 'Ask Tentey to build or change this sheet…'
              : at
                ? 'What should Tentey write here?'
                : 'Ask Tentey to write… e.g. a briefing PDF for each analyst on their part of the pitch'
          }
          onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void run();
            }
            if (e.key === 'Escape') onClose();
          }}
          aria-label="What should Tentey write?"
        />
        <button type="submit" className="dai-go" disabled={!task.trim() || busy} aria-label="Write">
          <ArrowUp size={16} strokeWidth={2.2} />
        </button>
        <button type="button" className="dai-x" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <X size={15} strokeWidth={1.9} />
        </button>
      </form>

      {!busy && !drafts.length && !err && (
        <div className="dai-ideas">
          {ideas.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTask(t);
                void run(t);
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {busy && (
        <div className="dai-status" role="status">
          <span className="dai-dots">
            <i />
            <i />
            <i />
          </span>
          {words ? `Writing${writing.length > 1 ? ` ${writing.length} docs` : ''} · ${words} words` : 'Reading your notes…'}
          {writing.length > 0 && <span className="dai-live">{writing.map((d) => d.title).join(' · ')}</span>}
        </div>
      )}
      {err && <p className="dai-err">{err}</p>}
      {saved && <p className="dai-saved">{saved}</p>}

      {drafts.length > 0 && (
        <div className="dai-results">
          <div className="dai-results-head">
            <b>{drafts.length === 1 ? 'Tentey wrote 1 doc' : `Tentey wrote ${drafts.length} docs`}</b>
            {drafts.length > 1 && (
              <span className="dai-head-actions">
                <button type="button" className="dai-link" onClick={() => void saveAll()} title="Pick a folder; each doc is saved into it">
                  {(() => {
                    const fs = [...new Set(drafts.map(formatOf))];
                    return `Save all as ${fs.map((f) => FILE_LABEL[f]).join(' and ')}`;
                  })()}
                </button>
                <button type="button" className="dai-link" onClick={createAll} disabled={drafts.every((_, i) => made[i])}>
                  {drafts.every((_, i) => made[i]) ? 'All added to Docs' : 'Add all to Docs'}
                </button>
              </span>
            )}
          </div>
          {drafts.map((d, i) => {
            const fits = doc && doc.kind === d.kind;
            return (
              <div key={i} className="dai-card" style={{ animationDelay: `${i * 0.05}s` }}>
                <span className="dai-ic">{d.kind === 'sheet' ? <SheetIcon size={16} strokeWidth={1.8} /> : <FileText size={16} strokeWidth={1.8} />}</span>
                <div className="dai-card-tx">
                  <b>{d.title}</b>
                  <span>
                    {d.forWho ? `For ${d.forWho} · ` : ''}
                    {d.kind === 'sheet' ? `${d.rows.length} rows` : `${d.body.split(/\s+/).filter(Boolean).length} words`}
                  </span>
                  <p>{d.kind === 'sheet' ? d.rows[0]?.join(' · ') : d.body.replace(/[#*>`_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)}</p>
                </div>
                <div className="dai-card-actions">
                  <button type="button" className="followup-btn slim" onClick={() => open(i)}>
                    {made[i] ? 'Open' : `Open as ${d.kind}`}
                  </button>
                  {fits && (
                    <button type="button" className="followup-btn slim" onClick={() => addHere(i)} disabled={added[i]}>
                      {added[i] ? 'Added' : at && d.kind === 'page' ? 'Add here' : `Add to this ${d.kind}`}
                    </button>
                  )}
                  <span className="dai-save">
                    <button type="button" className={`followup-btn slim ${saveMenu === i ? 'on' : ''}`} onClick={() => setSaveMenu(saveMenu === i ? null : i)} aria-haspopup="menu" aria-expanded={saveMenu === i}>
                      <Download size={13} strokeWidth={2} /> {FILE_LABEL[formatOf(d)]}
                    </button>
                    {saveMenu === i && (
                      <span className="dai-save-menu" role="menu">
                        {formatsFor(d.kind).map((f) => (
                          <button key={f} type="button" role="menuitem" onClick={() => void saveOne(i, f)}>
                            Save as {FILE_LABEL[f]}
                          </button>
                        ))}
                      </span>
                    )}
                  </span>
                  <button type="button" className={`followup-btn slim ${sending === i ? 'on' : ''}`} onClick={() => setSending(sending === i ? null : i)}>
                    Send
                  </button>
                </div>
                {sending === i && <SendDraft draft={d} me={me} format={formatOf(d)} file={() => fileOf(docFor(i), formatOf(d))} onDone={() => setSending(null)} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Sends one drafted doc: from your own Gmail, or as a Tentey message to someone. */
function SendDraft({ draft, me, format, file, onDone }: { draft: Drafted; me: string | null; format: FileFormat; file: () => ReturnType<typeof fileOf>; onDone: () => void }) {
  const email = /\S+@\S+\.\S+/.exec(draft.forWho)?.[0] ?? '';
  const [how, setHow] = useState<'email' | 'tentey'>('email');
  const [to, setTo] = useState(email);
  const [subject, setSubject] = useState(draft.title);
  const [body, setBody] = useState(draftText(draft));
  const [q, setQ] = useState(email ? '' : draft.forWho.replace(/^@/, '').split(/\s+/)[0] ?? '');
  const [found, setFound] = useState<Person[]>([]);
  const [who, setWho] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [attach, setAttach] = useState(true);
  const from = useConnections().gmail.email;

  useEffect(() => {
    if (how !== 'tentey' || who || !me) return;
    let stale = false;
    const t = setTimeout(() => {
      findPeople(q, me)
        .then((p) => !stale && setFound(p))
        .catch(() => !stale && setFound([]));
    }, 180);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q, how, who, me]);

  const go = async () => {
    setBusy(true);
    setMsg('');
    try {
      if (how === 'email') {
        const r = await window.tentey.gmail.send({ to: to.split(/[,;\s]+/).filter(Boolean), subject, body, attach: attach ? [file()] : [] });
        if (!r.ok) {
          setMsg(r.message);
          if (r.code === 'not_connected') void refreshConnections();
          return;
        }
        window.tentey.notify('Sent', `“${subject}” went from ${from ?? 'your Gmail'}.`);
      } else {
        if (!who) return;
        const teamId = await startDm(who);
        const text = `${subject}\n\n${body}`;
        await sendChat(teamId, text.length > 7_800 ? `${text.slice(0, 7_780)}\n…` : text);
        window.tentey.notify('Sent', `“${subject}” is in your chat with ${who.name || `@${who.username}`}.`);
      }
      onDone();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Couldn’t send that.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dai-send">
      <div className="segmented" role="tablist" aria-label="Send as">
        <button type="button" role="tab" aria-selected={how === 'email'} className={how === 'email' ? 'on' : ''} onClick={() => setHow('email')}>
          <Mail size={13} strokeWidth={2} /> Email
        </button>
        <button type="button" role="tab" aria-selected={how === 'tentey'} className={how === 'tentey' ? 'on' : ''} onClick={() => setHow('tentey')}>
          <MessageSquare size={13} strokeWidth={2} /> Tentey message
        </button>
      </div>
      {how === 'email' ? (
        <>
          <input className="followup-field" placeholder="To (email addresses)" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
          <input className="followup-field" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <label className="dai-attach">
            <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
            Attach it as a {FILE_LABEL[format]} file
          </label>
        </>
      ) : who ? (
        <div className="dai-who">
          To <b>{who.name || `@${who.username}`}</b>
          {who.name && <span>@{who.username}</span>}
          <button type="button" className="dai-link" onClick={() => setWho(null)}>
            Change
          </button>
        </div>
      ) : (
        <div className="dai-find">
          <input className="followup-field" placeholder="Their @username" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {found.length > 0 && (
            <div className="dai-found">
              {found.map((p) => (
                <button key={p.id} type="button" onClick={() => setWho(p)}>
                  <b>{p.name || `@${p.username}`}</b>
                  <span>@{p.username}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <textarea className="followup-field body" rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
      {msg && <p className="conn-err">{msg}</p>}
      <div className="followup-actions">
        <span className="dai-from">{how === 'email' ? (from ? `From ${from}` : 'Connect Gmail to send from your own address.') : 'Arrives in your chat with them, on their phone too.'}</span>
        <Button kind="quiet" onClick={onDone}>
          Cancel
        </Button>
        {how === 'email' && !from ? (
          <Button
            kind="primary"
            busy={busy}
            onClick={() => {
              setBusy(true);
              void connectGoogle('gmail').then((r) => {
                setBusy(false);
                if (!r.ok) setMsg(r.message);
              });
            }}
          >
            {busy ? 'Finish in your browser' : 'Connect Gmail'}
          </Button>
        ) : (
          <Button kind="primary" busy={busy} disabled={how === 'email' ? !to.trim() : !who} onClick={() => void go()}>
            Send
          </Button>
        )}
      </div>
    </div>
  );
}
