import { ChevronLeft, ChevronRight, Download, FileDown, FileText, Loader2, Paperclip, Send, X } from 'lucide-react';
import { type ClipboardEvent, type DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { type Message, send } from '@/lib/chats';
import {
  type Attachment,
  fileBytes,
  fileUrl,
  MAX_FILES,
  notePdf,
  type Pending,
  pdfLine,
  prepare,
  removeFiles,
  savePending,
  upload,
} from '@/lib/chatFiles';
import type { Snapshot } from '@/lib/teams';

import './chatFiles.css';

/* ---------- In a message ---------- */

/** A message's photos (rounded thumbnails; click for full size) and PDFs (a card; click to read). */
export function MessageFiles({ files }: { files: Attachment[] }) {
  const photos = files.filter((a) => a.kind === 'image');
  const pdfs = files.filter((a) => a.kind === 'pdf');
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      {photos.length > 0 && (
        <div className={`msg-photos ${photos.length === 1 ? 'one' : 'many'}`}>
          {photos.map((a, i) => (
            <Thumb key={a.path} a={a} one={photos.length === 1} onOpen={() => setOpen(i)} />
          ))}
        </div>
      )}
      {pdfs.map((a) => (
        <PdfCard key={a.path} a={a} />
      ))}
      {open !== null && <Lightbox photos={photos} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** A file's signed link, asked for once it's needed. */
function useFileUrl(path: string) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fileUrl(path)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [path]);
  return { url, failed };
}

function Thumb({ a, one, onOpen }: { a: Attachment; one: boolean; onOpen: () => void }) {
  const { url, failed } = useFileUrl(a.path);
  const [loaded, setLoaded] = useState(false);
  // One photo keeps its shape (up to 320 by 360); several sit in a grid of squares.
  const ratio = a.width && a.height ? a.height / a.width : 0.75;
  const w = one ? Math.min(320, a.width || 320, 360 / ratio) : undefined;
  const style = one ? { width: w, height: Math.round((w ?? 320) * ratio) } : undefined;
  return (
    <button type="button" className={`msg-photo ${loaded ? 'in' : ''}`} style={style} onClick={onOpen} aria-label={`Open ${a.name}`} title={a.name}>
      {url && !failed && <img src={url} alt={a.name} draggable={false} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />}
      {failed && <span className="msg-photo-miss">Couldn’t load</span>}
    </button>
  );
}

function PdfCard({ a }: { a: Attachment }) {
  const [busy, setBusy] = useState<'open' | 'save' | null>(null);
  const [problem, setProblem] = useState('');
  async function go(what: 'open' | 'save') {
    if (busy) return;
    setBusy(what);
    setProblem('');
    try {
      const data = await fileBytes(a.path);
      const ok = what === 'open' ? await window.tentey.files.openPdf(a.name, data) : await window.tentey.files.save(a.name, data);
      if (!ok && what === 'open') setProblem('Couldn’t open it.');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Couldn’t open it.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="msg-pdf">
      <button type="button" className="msg-pdf-open" onClick={() => void go('open')} title={`Open ${a.name}`}>
        <span className="msg-pdf-cover">
          {a.thumb ? <PageShot path={a.thumb} name={a.name} /> : <DrawnPage name={a.name} />}
          {busy === 'open' && (
            <span className="msg-pdf-busy">
              <Loader2 size={18} className="spin" />
            </span>
          )}
        </span>
        <span className="msg-pdf-foot">
          <span className="msg-pdf-mark">PDF</span>
          <span className="msg-pdf-text">
            <b>{a.name.replace(/\.pdf$/i, '')}</b>
            <small className={problem ? 'bad' : ''}>{problem || pdfLine(a)}</small>
          </span>
        </span>
      </button>
      <button type="button" className="msg-pdf-save" onClick={() => void go('save')} title="Save a copy" aria-label={`Save ${a.name}`}>
        {busy === 'save' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
      </button>
    </div>
  );
}

/** The PDF's own first page, top-aligned on the card. */
function PageShot({ path, name }: { path: string; name: string }) {
  const { url, failed } = useFileUrl(path);
  const [loaded, setLoaded] = useState(false);
  if (failed) return <DrawnPage name={name} />;
  return (
    <span className={`msg-pdf-page shot ${loaded ? 'in' : ''}`}>
      {url && <img src={url} alt="" draggable={false} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />}
    </span>
  );
}

/**
 * A page drawn for a PDF with no picture of its own: its title set at the top, then lines of
 * "text" whose lengths come from the name, so each file looks a little different.
 */
export function DrawnPage({ name }: { name: string }) {
  let h = 7;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const widths = Array.from({ length: 9 }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return i === 3 || i === 7 ? 0 : 52 + (h % 46);
  });
  return (
    <span className="msg-pdf-page drawn" aria-hidden>
      <span className="drawn-title">{name.replace(/\.pdf$/i, '')}</span>
      {widths.map((w, i) => (w ? <span key={i} className="drawn-line" style={{ width: `${w}%` }} /> : <span key={i} className="drawn-gap" />))}
    </span>
  );
}

/** Photos at full size over the window: arrows move between them, Escape closes. */
function Lightbox({ photos, start, onClose }: { photos: Attachment[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const a = photos[i]!;
  const { url } = useFileUrl(a.path);
  const [saving, setSaving] = useState(false);
  const step = useCallback((d: number) => setI((n) => (n + d + photos.length) % photos.length), [photos.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && photos.length > 1) step(1);
      else if (e.key === 'ArrowLeft' && photos.length > 1) step(-1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, step, photos.length]);
  async function save() {
    setSaving(true);
    try {
      await window.tentey.files.save(a.name, await fileBytes(a.path));
    } catch {
      /* nothing saved; the button comes back */
    } finally {
      setSaving(false);
    }
  }
  return createPortal(
    <div className="lightbox" role="dialog" aria-label={a.name} onClick={onClose}>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span className="lightbox-name">
          {a.name}
          {photos.length > 1 && <small>{` ${i + 1} of ${photos.length}`}</small>}
        </span>
        <button type="button" onClick={() => void save()} title="Save a copy" aria-label="Save a copy">
          {saving ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
        </button>
        <button type="button" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <X size={17} />
        </button>
      </div>
      {photos.length > 1 && (
        <>
          <button type="button" className="lightbox-step prev" onClick={(e) => (e.stopPropagation(), step(-1))} aria-label="Previous photo">
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="lightbox-step next" onClick={(e) => (e.stopPropagation(), step(1))} aria-label="Next photo">
            <ChevronRight size={20} />
          </button>
        </>
      )}
      {url ? <img key={a.path} className="lightbox-img" src={url} alt={a.name} onClick={(e) => e.stopPropagation()} draggable={false} /> : <Loader2 size={22} className="spin lightbox-wait" />}
    </div>,
    document.body,
  );
}

/* ---------- In the message box ---------- */

/**
 * The files waiting to go with the next message: added with the paperclip, by pasting, or by
 * dropping them on the chat. `sendAll` uploads them into the chat's folder.
 */
export function useChatFiles() {
  const [pending, setPending] = useState<Pending[]>([]);
  const [problem, setProblem] = useState('');
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const live = useRef(pending);
  live.current = pending;
  // Local thumbnails are let go when the chat closes.
  useEffect(() => () => live.current.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)), []);

  const add = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setProblem('');
    const room = MAX_FILES - live.current.length;
    if (room <= 0) return setProblem(`A message can carry ${MAX_FILES} files at most.`);
    if (files.length > room) setProblem(`Only ${room} more ${room === 1 ? 'file fits' : 'files fit'} in this message.`);
    for (const f of files.slice(0, room)) {
      try {
        const p = await prepare(f);
        setPending((cur) => [...cur, p]);
        // A PDF's first page shows in the tray once it's drawn.
        void p.thumb?.then((jpg) => {
          if (!jpg) return;
          const preview = URL.createObjectURL(jpg);
          setPending((cur) => (cur.some((x) => x.id === p.id) ? cur.map((x) => (x.id === p.id ? { ...x, preview } : x)) : (URL.revokeObjectURL(preview), cur)));
        });
      } catch (e) {
        setProblem(e instanceof Error ? e.message : 'Couldn’t add that file.');
      }
    }
  }, []);
  const remove = (id: string) =>
    setPending((cur) => {
      const gone = cur.find((p) => p.id === id);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return cur.filter((p) => p.id !== id);
    });
  const clear = () =>
    setPending((cur) => {
      cur.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
      return [];
    });

  /** Uploads every waiting file; on a failure nothing is kept and the files stay in the box. */
  async function sendAll(teamId: string): Promise<Attachment[]> {
    const list = live.current;
    if (!list.length) return [];
    setSending(true);
    const done: Attachment[] = [];
    try {
      for (const p of list) done.push(await upload(teamId, p));
      return done;
    } catch (e) {
      void removeFiles(done).catch(() => {});
      throw e;
    } finally {
      setSending(false);
    }
  }

  const has = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');
  const drop = {
    onDragEnter: (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!has(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      void add([...e.dataTransfer.files]);
    },
  };
  /** Pasting a screenshot or a copied file adds it; pasting text works as before. */
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  };
  const input = (
    <input
      ref={picker}
      type="file"
      multiple
      hidden
      accept="image/jpeg,image/png,image/gif,image/webp,application/pdf"
      onChange={(e) => {
        void add([...(e.target.files ?? [])]);
        e.target.value = '';
      }}
    />
  );
  return { pending, problem, setProblem, dragging, sending, add, remove, clear, sendAll, drop, onPaste, input, pick: () => picker.current?.click() };
}

export function AttachButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="composer-attach" onClick={onClick} disabled={disabled} title="Add photos or PDFs" aria-label="Add photos or PDFs">
      <Paperclip size={16} />
    </button>
  );
}

/** The files waiting in the message box, each with a way to take it out. */
export function FileTray({ pending, sending, onRemove }: { pending: Pending[]; sending: boolean; onRemove: (id: string) => void }) {
  if (!pending.length) return null;
  return (
    <div className={`file-tray ${sending ? 'busy' : ''}`}>
      {pending.map((p) => (
        <span key={p.id} className={`file-chip ${p.kind}`} title={p.name}>
          {p.kind === 'image' && p.preview ? (
            <img src={p.preview} alt="" />
          ) : (
            <span className="file-chip-pdf">
              {p.preview ? <img className="file-chip-page" src={p.preview} alt="" /> : <FileText size={16} strokeWidth={1.8} />}
              <span>
                <b>{p.name}</b>
                <small>{pdfLine({ pages: p.pages, size: p.data.size })}</small>
              </span>
            </span>
          )}
          {sending ? (
            <span className="file-chip-busy">
              <Loader2 size={13} className="spin" />
            </span>
          ) : (
            <button type="button" onClick={() => onRemove(p.id)} aria-label={`Remove ${p.name}`}>
              <X size={11} strokeWidth={2.4} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

/* ---------- A note card as a PDF ---------- */

/**
 * The note card's PDF button: makes the note into a PDF and sends it into this chat, or saves it
 * wherever you choose.
 */
export function NotePdfTool({ note, teamId, channel, onSent, onProblem }: { note: Snapshot; teamId: string; channel: string | null; onSent: (m: Message) => void; onProblem: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'send' | 'save' | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [open]);
  async function go(what: 'send' | 'save') {
    setBusy(what);
    try {
      const pdf = await notePdf(note);
      if (what === 'save') await savePending(pdf);
      else onSent(await send(teamId, '', null, channel, [await upload(teamId, pdf)]));
      setOpen(false);
    } catch (e) {
      onProblem(e instanceof Error ? e.message : 'Couldn’t make the PDF.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <span className="pdf-tool" ref={box}>
      <button type="button" onClick={() => setOpen((o) => !o)} title="Make a PDF" aria-label="Make a PDF" aria-expanded={open}>
        {busy ? <Loader2 size={14} className="spin" /> : <FileDown size={14} />}
      </button>
      {open && (
        <span className="pdf-menu" role="menu">
          <button type="button" role="menuitem" disabled={!!busy} onClick={() => void go('send')}>
            <Send size={13} /> Send as a PDF here
          </button>
          <button type="button" role="menuitem" disabled={!!busy} onClick={() => void go('save')}>
            <Download size={13} /> Save as a PDF…
          </button>
        </span>
      )}
    </span>
  );
}
