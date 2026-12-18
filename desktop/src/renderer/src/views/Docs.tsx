import './docs.css';

import { Download, FileText, FileUp, Keyboard, PanelLeftClose, PanelLeftOpen, Plus, Search, Sheet as SheetIcon, Trash2, Users } from 'lucide-react';
import { LiveBar } from '@/components/LiveBar';
import { ShareToTeam } from '@/components/ShareToTeam';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DocAi } from '@/components/DocAi';
import { PageEditor, type PageLive } from '@/components/PageEditor';
import { PaneGrip, ReadGrips } from '@/components/PaneGrip';
import { SheetEditor, type SheetLive } from '@/components/SheetEditor';
import { Shortcuts } from '@/components/Shortcuts';
import { TentIcon } from '@/components/TentMark';
import { typing, useCommands } from '@/lib/commands';
import { pendingPdf } from '@/lib/chatFiles';
import { docTitle, flushSaves, getDoc, inlineText, listDocs, migratePage, newPage, newSheet, pageHtml, removeDoc, saveSoon, type Doc, type DocMeta } from '@/lib/docs';
import { docSnapshot, FILE_SAVED, fileOf, type FileFormat } from '@/lib/docFiles';
import type { LiveContent } from '@/lib/live/model';
import { Presence } from '@/lib/motion';
import { sheetsFromImport } from '@/lib/sheetFormat';
import { liveLinkOf, useLiveDoc, useTeamDocs } from '@/lib/liveDocs';
import { supabase } from '@/lib/supabase';
import { useTeams } from '@/lib/teams';

const when = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (now.getTime() - ms < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

/** Pages and sheets, written on this computer and saved as you type. */
/** A doc as live content: pages always in the inline-HTML form live docs use. */
const asLive = (d: Doc): LiveContent => (d.kind === 'page' ? { ...migratePage(d), rich: true } : d);

export function Docs({ active }: { active: boolean }) {
  const [list, setList] = useState<DocMeta[] | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [q, setQ] = useState('');
  const [hidden, setHidden] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState<false | 'card' | 'pdf'>(false);
  const [note, setNote] = useState('');
  const [ai, setAi] = useState(false);
  const [keys, setKeys] = useState(false);
  /** The block "/" Ask Tentey was typed in, so what it writes goes there. */
  const [askAt, setAskAt] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  // Live team docs: shared into a team, edited by everyone in it at once.
  const { teams } = useTeams();
  const teamDocs = useTeamDocs(teams);
  const [liveId, setLiveId] = useState<string | null>(null);
  const liveRow = teamDocs?.find((r) => r.id === liveId) ?? null;
  const liveTeam = teams?.find((t) => t.id === liveRow?.team_id) ?? null;
  const live = useLiveDoc(liveId, liveTeam);
  const [myId, setMyId] = useState('');
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setMyId(data.session?.user.id ?? ''));
  }, []);
  /** What's open: a live doc's content, or a doc on this computer. */
  const current: Doc | null = liveId ? ((live.content as Doc | null) ?? null) : doc;
  const openLive = (id: string) => {
    if (liveId === id) return;
    flushSaves();
    dropIfEmpty(doc);
    setDoc(null);
    setLiveId(id);
  };
  // A doc you shared shows once, as the team's live doc (your copy stays on this computer).
  const sharedAway = (localId: string) => {
    const l = liveLinkOf(localId);
    return !!l && !!teamDocs?.some((r) => r.id === l.doc);
  };
  const removeLive = async (id: string, title: string) => {
    if (!window.confirm(`Delete “${title}” for everyone in the team? This can’t be undone.`)) return;
    const { error } = await supabase.from('team_docs').delete().eq('id', id);
    if (error) return window.alert('Couldn’t delete it. Only whoever shared it, or a team owner, can.');
    if (liveId === id) setLiveId(null);
    window.dispatchEvent(new Event('tentey:live-docs'));
  };

  const reload = useCallback(async () => setList(await listDocs()), []);
  useEffect(() => {
    void reload();
  }, [reload]);

  /** A page or sheet you opened and never wrote in isn't worth keeping. */
  const dropIfEmpty = (d: Doc | null) => {
    if (!d || d.title.trim()) return;
    const empty = d.kind === 'page' ? d.blocks.every((b) => (b.type === 'p' || b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'li' || b.type === 'ol' || b.type === 'todo' || b.type === 'quote' || b.type === 'callout' || b.type === 'code') && !inlineText(b.text).trim()) : Object.values(d.cells).every((c) => !c.v);
    if (!empty) return;
    void removeDoc(d.id);
    setList((l) => (l ?? []).filter((x) => x.id !== d.id));
  };
  const open = async (id: string) => {
    const l = liveLinkOf(id);
    if (l && sharedAway(id)) return openLive(l.doc);
    if (doc?.id === id && !liveId) return;
    flushSaves();
    dropIfEmpty(doc);
    const d = await getDoc(id);
    if (d) {
      setLiveId(null);
      setDoc(d);
    }
  };
  const create = (kind: 'page' | 'sheet') => {
    flushSaves();
    dropIfEmpty(doc);
    const d = kind === 'page' ? newPage() : newSheet();
    setLiveId(null);
    setDoc(d);
    setList((l) => [{ id: d.id, kind: d.kind, title: d.title, updatedAt: d.updatedAt }, ...(l ?? [])]);
    void window.tentey.docs.save(d);
  };
  const change = (d: Doc) => {
    if (liveId) return live.write(asLive(d));
    setDoc(d);
    setList((l) => (l ?? []).map((m) => (m.id === d.id ? { ...m, title: d.title, updatedAt: d.updatedAt } : m)));
    saveSoon(d);
  };
  /** Opens an Excel workbook or CSV: each of its sheets becomes a sheet here. */
  const openFile = async () => {
    const res = await window.tentey.docs.importFile();
    if (!res) return;
    if ('error' in res) {
      window.alert(res.error);
      return;
    }
    const made = sheetsFromImport(res);
    if (!made.length) {
      window.alert('That file has no sheets with anything in them.');
      return;
    }
    flushSaves();
    dropIfEmpty(doc);
    setLiveId(null);
    for (const s of made) await window.tentey.docs.save(s);
    setList((l) => [...made.map((s) => ({ id: s.id, kind: s.kind, title: s.title, updatedAt: s.updatedAt })), ...(l ?? [])]);
    setDoc(made[0]!);
  };
  /** A doc Tentey wrote: saved, listed, and opened if asked. */
  const adopt = (d: Doc, show: boolean) => {
    void window.tentey.docs.save(d);
    setList((l) => [{ id: d.id, kind: d.kind, title: d.title, updatedAt: d.updatedAt }, ...(l ?? []).filter((x) => x.id !== d.id)]);
    if (show) {
      flushSaves();
      if (doc?.id !== d.id) dropIfEmpty(doc);
      setLiveId(null);
      setDoc(d);
    }
  };
  /** Tentey added to the open doc: show it (the editor starts over from the new content). */
  const aiChange = (d: Doc) => {
    change(d);
    setRev((r) => r + 1);
  };
  const remove = async (m: DocMeta) => {
    if (!window.confirm(`Delete “${docTitle(m)}”? This can’t be undone.`)) return;
    await removeDoc(m.id);
    if (doc?.id === m.id) setDoc(null);
    setList((l) => (l ?? []).filter((x) => x.id !== m.id));
  };

  // Ctrl+\ shows or hides the list, for more room.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setHidden((h) => !h);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setKeys((k) => !k);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAi((a) => !a);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
  useEffect(() => () => flushSaves(), []);

  // The command bar and app-wide shortcuts: make a page or sheet, open a doc, Ask Tentey, the keys.
  useCommands((c, arg) => {
    if (c === 'new-page') create('page');
    else if (c === 'new-sheet') create('sheet');
    else if (c === 'docs-ai') setAi(true);
    else if (c === 'docs-keys') setKeys(true);
    else if (c === 'open-doc' && arg) void open(arg);
    else if (c === 'open-live-doc' && arg) openLive(arg);
  });

  // J / K or Down / Up walk the list, opening each doc, when you're not typing in one.
  const walk = useRef<(step: number) => void>(() => {});
  walk.current = (step) => {
    if (!shown.length) return;
    const i = shown.findIndex((m) => m.id === doc?.id);
    const next = shown[i < 0 ? 0 : Math.min(shown.length - 1, Math.max(0, i + step))];
    if (next && (next.id !== doc?.id || liveId)) void open(next.id);
  };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      walk.current(step);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  useEffect(() => {
    if (!exporting) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setExporting(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [exporting]);

  const exportAs = async (format: FileFormat) => {
    if (!current) return;
    setExporting(false);
    flushSaves();
    const { name, payload } = fileOf(current, format);
    const ok = await window.tentey.docs.exportAs(format, name, payload);
    if (ok) {
      setNote(`Saved as ${FILE_SAVED[format]}.`);
      setTimeout(() => setNote(''), 2600);
    }
  };

  const shown = useMemo(() => (list ?? []).filter((m) => (!q || docTitle(m).toLowerCase().includes(q.toLowerCase())) && !sharedAway(m.id)), [list, q, teamDocs]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownLive = useMemo(() => (teamDocs ?? []).filter((r) => !q || docTitle(r).toLowerCase().includes(q.toLowerCase())), [teamDocs, q]);

  // Teammates' cursors, for the editor that's open.
  const pageLive = useMemo<PageLive | undefined>(
    () =>
      liveId
        ? {
            peers: live.peers.flatMap((p) => (p.caret && 'block' in p.caret ? [{ key: p.key, name: p.name, color: p.color, moved: p.moved, ...p.caret }] : [])),
            onCaret: live.setCaret,
            onUndo: live.undo,
          }
        : undefined,
    [liveId, live.peers, live.setCaret, live.undo],
  );
  const sheetLive = useMemo<SheetLive | undefined>(
    () =>
      liveId
        ? {
            peers: live.peers.flatMap((p) => (p.caret && 'r' in p.caret ? [{ key: p.key, name: p.name, color: p.color, moved: p.moved, ...p.caret }] : [])),
            onSelect: live.setCaret,
            onUndo: live.undo,
          }
        : undefined,
    [liveId, live.peers, live.setCaret, live.undo],
  );

  return (
    <div className={`docs ${hidden ? 'list-hidden' : ''}`}>
      {!hidden && <PaneGrip name="docs-list" def={300} min={220} max={520} label="Resize the docs list" />}
      <aside className="docs-list" aria-hidden={hidden}>
        <div className="notes-head">
          <h1>Docs</h1>
        </div>
        <p className="sub">Pages and spreadsheets. Share one with a team and everyone edits it together.</p>
        <div className="docs-new">
          <button type="button" onClick={() => create('page')}>
            <FileText size={15} strokeWidth={1.9} /> New page
          </button>
          <button type="button" onClick={() => create('sheet')}>
            <SheetIcon size={15} strokeWidth={1.9} /> New sheet
          </button>
        </div>
        <button type="button" className="docs-open" onClick={() => void openFile()} title="Open an Excel workbook (.xlsx) or a CSV file as a sheet">
          <FileUp size={14} strokeWidth={1.9} /> Open Excel or CSV file
        </button>
        {(list?.length ?? 0) > 4 && (
          <label className="docs-search">
            <Search size={14} strokeWidth={2} />
            <input placeholder="Find a doc" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        )}
        <div className="note-items">
          {list === null
            ? [0, 1, 2].map((i) => <div key={i} className="note-item skeleton" />)
            : shown.map((m) => (
                <div key={m.id} className={`doc-item ${doc?.id === m.id && !liveId ? 'on' : ''}`}>
                  <button type="button" className="doc-open" onClick={() => void open(m.id)}>
                    <span className="doc-ic">{m.kind === 'sheet' ? <SheetIcon size={15} strokeWidth={1.8} /> : <FileText size={15} strokeWidth={1.8} />}</span>
                    <span className="doc-tx">
                      <b>{docTitle(m)}</b>
                      <span>
                        {m.kind === 'sheet' ? 'Sheet' : 'Page'} · {when(m.updatedAt)}
                      </span>
                    </span>
                  </button>
                  <button type="button" className="doc-del" aria-label={`Delete ${docTitle(m)}`} onClick={() => void remove(m)}>
                    <Trash2 size={14} strokeWidth={1.8} />
                  </button>
                </div>
              ))}
          {shownLive.length > 0 && <span className="docs-group">Shared with your teams</span>}
          {shownLive.map((r) => {
            const t = teams?.find((x) => x.id === r.team_id);
            const mine = r.created_by === myId || t?.role === 'owner';
            return (
              <div key={r.id} className={`doc-item live ${liveId === r.id ? 'on' : ''}`}>
                <button type="button" className="doc-open" onClick={() => openLive(r.id)}>
                  <span className="doc-ic">
                    {r.kind === 'sheet' ? <SheetIcon size={15} strokeWidth={1.8} /> : <FileText size={15} strokeWidth={1.8} />}
                    <span className="doc-live-dot" />
                  </span>
                  <span className="doc-tx">
                    <b>{docTitle(r)}</b>
                    <span>
                      {t?.name ?? 'Team'} · {when(Date.parse(r.updated_at))}
                    </span>
                  </span>
                </button>
                {mine && (
                  <button type="button" className="doc-del" aria-label={`Delete ${docTitle(r)}`} onClick={() => void removeLive(r.id, docTitle(r))}>
                    <Trash2 size={14} strokeWidth={1.8} />
                  </button>
                )}
              </div>
            );
          })}
          {list?.length === 0 && !shownLive.length && (
            <div className="notes-empty">
              <b>No docs yet</b>
              <p>Start a page for meeting prep or a plan, or a sheet for numbers. Sheets export to Excel.</p>
            </div>
          )}
        </div>
      </aside>

      <section className="docs-read">
        <div className="docs-top">
          <button type="button" className="icon-btn" aria-label={hidden ? 'Show the list (Ctrl+\\)' : 'Hide the list (Ctrl+\\)'} title={hidden ? 'Show the list (Ctrl+\\)' : 'Hide the list (Ctrl+\\)'} onClick={() => setHidden((h) => !h)}>
            {hidden ? <PanelLeftOpen size={16} strokeWidth={1.8} /> : <PanelLeftClose size={16} strokeWidth={1.8} />}
          </button>
          {current?.kind === 'sheet' && (
            <input className="sheet-title" placeholder="Untitled sheet" value={current.title} onChange={(e) => change({ ...current, title: e.target.value, updatedAt: Date.now() })} />
          )}
          {liveId ? <LiveBar team={liveTeam} status={live.status} problem={live.problem} peers={live.peers} /> : null}
          <span className="docs-saved">{note}</span>
          <div className="docs-keys">
            <button type="button" className={`icon-btn docs-keys-btn ${keys ? 'on' : ''}`} onClick={() => setKeys((k) => !k)} aria-expanded={keys} aria-label="Keyboard shortcuts (Ctrl+/)" title="Keyboard shortcuts (Ctrl+/)">
              <Keyboard size={16} strokeWidth={1.8} />
            </button>
            <Presence show={keys}>
              <Shortcuts kind={current?.kind ?? null} onClose={() => setKeys(false)} />
            </Presence>
          </div>
          <button type="button" className={`followup-btn slim docs-ai-btn ${ai ? 'on' : ''}`} onClick={() => setAi((a) => !a)} aria-expanded={ai} title="Ask Tentey to write (Ctrl+J)">
            <TentIcon size={14} /> Ask Tentey
          </button>
          {current && (
            <div className="docs-export" ref={menuRef}>
              <button type="button" className="followup-btn slim" onClick={() => setExporting((x) => !x)} aria-expanded={exporting}>
                <Download size={14} strokeWidth={2} /> Export
              </button>
              <Presence show={exporting}>
                <div className="export-menu" role="menu">
                  {!liveId && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setExporting(false);
                        flushSaves();
                        setSharing('card');
                      }}
                    >
                      <b>
                        <Users size={13} strokeWidth={2} /> Share to a team
                      </b>
                      <span>Everyone in the team edits it with you, live</span>
                    </button>
                  )}
                  {current.kind === 'sheet' ? (
                    <>
                      <button type="button" role="menuitem" onClick={() => void exportAs('xlsx')}>
                        <b>Excel workbook</b>
                        <span>.xlsx, keeps formulas, formats and colours</span>
                      </button>
                      <button type="button" role="menuitem" onClick={() => void exportAs('csv')}>
                        <b>CSV</b>
                        <span>Values only, for any app</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" role="menuitem" onClick={() => void exportAs('pdf')}>
                        <b>PDF</b>
                        <span>Ready to print or send</span>
                      </button>
                      {!liveId && (
                        <button type="button" role="menuitem" onClick={() => (setExporting(false), flushSaves(), setSharing('pdf'))}>
                          <b>PDF to a team chat</b>
                          <span>Sends the PDF to a team, ready to open</span>
                        </button>
                      )}
                      <button type="button" role="menuitem" onClick={() => void exportAs('docx')}>
                        <b>Word (.docx)</b>
                        <span>Opens in Word and Google Docs</span>
                      </button>
                      <button type="button" role="menuitem" onClick={() => void exportAs('md')}>
                        <b>Markdown</b>
                        <span>.md, opens in Notion and most editors</span>
                      </button>
                    </>
                  )}
                </div>
              </Presence>
              {sharing && doc && (
                <ShareToTeam
                  what={docTitle(doc)}
                  note={docSnapshot(doc)}
                  live={{ content: asLive(doc), localId: doc.id }}
                  startAs={sharing}
                  pdf={
                    doc.kind === 'page'
                      ? async () => {
                          const made = await window.tentey.files.makePdf(docTitle(doc), pageHtml(doc));
                          if (!made) throw new Error('Couldn’t make the PDF.');
                          return pendingPdf(docTitle(doc), made);
                        }
                      : undefined
                  }
                  onClose={() => setSharing(false)}
                  onShared={(_t, liveDoc) => {
                    if (liveDoc) setTimeout(() => openLive(liveDoc), 900);
                  }}
                />
              )}
            </div>
          )}
        </div>
        <Presence show={ai} className="grow" ms={240}>
          <DocAi
            key={askAt ?? 'top'}
            doc={current}
            at={current?.kind === 'page' ? askAt : null}
            onChange={aiChange}
            onCreate={adopt}
            onClose={() => {
              setAi(false);
              setAskAt(null);
            }}
          />
        </Presence>
        {liveId && !current ? (
          <div className="note-none">
            <span className="tile">
              <Users size={20} strokeWidth={1.75} />
            </span>
            <b>{live.status === 'gone' ? 'This doc isn’t shared with you any more' : live.status === 'error' ? 'Live docs aren’t on yet' : live.status === 'offline' ? 'Can’t reach Tentey' : 'Opening…'}</b>
            <p>{live.status === 'gone' ? 'You left the team, or it was deleted.' : live.problem || (live.status === 'offline' ? 'It opens once you’re back online.' : 'Getting the latest from your team.')}</p>
          </div>
        ) : current?.kind === 'page' ? (
          <div className="page-scroll" key={`${current.id}:${rev}`}>
            <div className="page-col">
              <ReadGrips pad={112} />
              <PageEditor
                page={current}
                live={pageLive}
                onChange={change}
                onAsk={(id) => {
                  setAskAt(id);
                  setAi(true);
                }}
              />
            </div>
          </div>
        ) : current?.kind === 'sheet' ? (
          <div className="sheet-wrap" key={`${current.id}:${rev}`}>
            <SheetEditor sheet={current} onChange={change} active={active} live={sheetLive} />
          </div>
        ) : (
          <div className="note-none">
            <span className="tile">
              <FileText size={20} strokeWidth={1.75} />
            </span>
            <b>Write a page or start a sheet</b>
            <p>Pages work like Notion: type / for headings, lists and to-dos. Sheets work like Excel, with formulas and the usual shortcuts, and export to .xlsx.</p>
            <div className="docs-new center">
              <button type="button" onClick={() => create('page')}>
                <Plus size={15} strokeWidth={2} /> New page
              </button>
              <button type="button" onClick={() => create('sheet')}>
                <Plus size={15} strokeWidth={2} /> New sheet
              </button>
            </div>
            {!ai && (
              <button type="button" className="docs-open" onClick={() => setAi(true)}>
                <TentIcon size={14} /> Or ask Tentey to write it, from your meeting notes
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
