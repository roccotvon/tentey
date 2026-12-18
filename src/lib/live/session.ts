/**
 * Live team docs, part 2: keeping everyone's copy of a doc the same, and showing who's in it.
 *
 * KEEP IN STEP: this file is the same, byte for byte, on the desktop
 * (desktop/src/renderer/src/lib/live/session.ts) and the iPhone (src/lib/live/session.ts).
 *
 * - Every edit is a Yjs update. It goes out at once on the doc's private Realtime channel (for the
 *   people in the doc now) and is written to team_doc_updates a moment later (for anyone who opens
 *   it later). Edits that can't be written yet (offline) wait on this device, and go when it's back.
 * - Opening a doc reads its saved rows; joining the channel then swaps "what I have" with whoever
 *   else is there, so nothing typed in the last moment is missed.
 * - Cursors go out on the same channel; presence says who's viewing.
 * - Losing access (removed from the team, or the doc deleted) closes it and forgets this device's copy.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import * as Y from 'yjs';

import { colorFromId, Reader, textAt, writeContent, type LiveContent, type LiveKind } from './model';

/* ---------- base64 (no Buffer or btoa needed) ---------- */

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = new Uint8Array(128);
for (let i = 0; i < ABC.length; i++) LOOKUP[ABC.charCodeAt(i)] = i;

export function toB64(u: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < u.length; i += 3) {
    const n = (u[i]! << 16) | (u[i + 1]! << 8) | u[i + 2]!;
    out += ABC[n >> 18]! + ABC[(n >> 12) & 63]! + ABC[(n >> 6) & 63]! + ABC[n & 63]!;
  }
  if (i < u.length) {
    const n = (u[i]! << 16) | ((u[i + 1] ?? 0) << 8);
    out += ABC[n >> 18]! + ABC[(n >> 12) & 63]! + (i + 1 < u.length ? ABC[(n >> 6) & 63]! : '=') + '=';
  }
  return out;
}
export function fromB64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (LOOKUP[clean.charCodeAt(i)]! << 18) | (LOOKUP[clean.charCodeAt(i + 1)]! << 12) | (LOOKUP[clean.charCodeAt(i + 2)]! << 6) | LOOKUP[clean.charCodeAt(i + 3)]!;
    if (o < out.length) out[o++] = n >> 16;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/* ---------- types ---------- */

/** Where someone is: a caret or selection in the title, a block, or a table cell; or sheet cells. */
export type LiveCaret = { block: string; from: number; to: number; cell?: [number, number] } | { r: number; c: number; r2: number; c2: number };
export type LivePeer = {
  /** One per open window or phone: the same person on two devices shows twice. */
  key: string;
  user: string;
  name: string;
  color: string;
  /** Where their cursor is now, worked out against this copy of the doc; null while they're just looking. */
  caret: LiveCaret | null;
  /** When their cursor last moved (ms), so a quiet cursor's name can fade. */
  moved: number;
};
export type LiveStatus = 'opening' | 'live' | 'offline' | 'gone' | 'error';
/** A small key-value store on this device: localStorage on the desktop, AsyncStorage on the iPhone. */
export type LiveStore = {
  get(key: string): Promise<string | null> | string | null;
  set(key: string, value: string): Promise<void> | void;
  remove(key: string): Promise<void> | void;
};
export type LiveDocRow = { id: string; team_id: string; kind: LiveKind; title: string; channel_key: string; created_by: string | null; updated_at: string };

type WireCaret = { b: string; a: unknown; h: unknown; cell?: [number, number] } | { r: number; c: number; r2: number; c2: number } | null;

const REMOTE = Symbol('remote');
const LOAD = Symbol('load');
/** Broadcasts stay well under Realtime's message size; anything bigger is fetched from the table. */
const WIRE_MAX = 180_000;
/** One row in team_doc_updates (the policy allows 2,000,000 characters). */
const ROW_MAX = 1_900_000;
/** Fold the doc's rows into one once there are this many. */
const FOLD_AT = 150;

const isGone = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === '42501' || /row-level security|permission denied/i.test(e.message ?? ''));
const isMissing = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || e.code === '42883' || /team_doc|schema cache/i.test(e.message ?? ''));

/** Live docs aren't switched on (the database upgrade isn't in yet). */
export class LiveUnavailable extends Error {}

/* ---------- making one ---------- */

/** Shares a page or sheet into a team as a live doc; returns its id. Sharing the same source again reuses it. */
export async function createLiveDoc(sb: SupabaseClient, teamId: string, content: LiveContent, source?: string): Promise<string> {
  const doc = new Y.Doc();
  writeContent(doc, content);
  const state = toB64(Y.encodeStateAsUpdate(doc));
  if (state.length > ROW_MAX) throw new Error('That’s too big to share live. Take out some pictures and try again.');
  const { data, error } = await sb.rpc('team_doc_create', {
    p_team: teamId,
    p_kind: content.kind,
    p_title: content.title.trim().slice(0, 300),
    p_state: state,
    p_source: source ? source.slice(0, 128) : null,
  });
  if (isMissing(error)) throw new LiveUnavailable('Live docs aren’t switched on for Tentey yet.');
  if (error || !data) throw new Error(/network|fetch/i.test(error?.message ?? '') ? 'Can’t reach Tentey. Check your connection.' : 'Couldn’t share it.');
  return data as string;
}

/** A team's live docs, newest first (for lists). */
export async function listLiveDocs(sb: SupabaseClient, teamIds: string[]): Promise<LiveDocRow[]> {
  if (!teamIds.length) return [];
  const { data, error } = await sb.from('team_docs').select('id, team_id, kind, title, channel_key, created_by, updated_at').in('team_id', teamIds).order('updated_at', { ascending: false }).limit(500);
  if (isMissing(error)) return [];
  if (error) throw new Error('Couldn’t load the team’s docs.');
  return (data ?? []) as LiveDocRow[];
}

/* ---------- a session ---------- */

type Options = {
  supabase: SupabaseClient;
  /** The team_docs id. */
  id: string;
  me: { id: string; name: string };
  store?: LiveStore;
  /** Each member's colour (see memberColors); someone not in it gets one from their id. */
  colors?: Record<string, string>;
};

/**
 * One open live doc. `start()` it, read `content()`, `write()` the editor's changes, `setCaret()`
 * as the caret moves, and `close()` it. `on()` says when the content (from someone else), the
 * status or the people change.
 */
export class LiveSession {
  readonly doc = new Y.Doc();
  readonly undo: Y.UndoManager;
  status: LiveStatus = 'opening';
  /** Why it's closed or failing, in words for the person. */
  problem = '';
  row: LiveDocRow | null = null;
  peers: LivePeer[] = [];

  private sb: SupabaseClient;
  private me: Options['me'];
  private store?: LiveStore;
  private colors: Record<string, string>;
  private reader: Reader;
  private key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  private listeners = new Set<(what: 'content' | 'status' | 'peers') => void>();
  private channel: RealtimeChannel | null = null;
  private metaChannel: RealtimeChannel | null = null;
  private joined = false;
  private closed = false;
  /** Local edits not yet in the table. */
  private pending: Uint8Array[] = [];
  /** Local edits not yet sent on the channel. */
  private outbox: Uint8Array[] = [];
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private cacheTimer: ReturnType<typeof setTimeout> | null = null;
  private caretTimer: ReturnType<typeof setTimeout> | null = null;
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private gossipTimer: ReturnType<typeof setInterval> | null = null;
  private mendTimer: ReturnType<typeof setTimeout> | null = null;
  private retry = 0;
  private saving = false;
  private lastSeq = 0;
  private lastAt = '';
  private rows = 0;
  private myCaret: LiveCaret | null = null;
  private wire = new Map<string, { user: string; name: string; caret: WireCaret; moved: number }>();
  private online = new Map<string, { user: string; name: string }>();

  constructor(o: Options) {
    this.sb = o.supabase;
    this.me = o.me;
    this.store = o.store;
    this.colors = o.colors ?? {};
    this.reader = new Reader(this.doc, o.id);
    this.row = null;
    this.id = o.id;
    this.undo = new Y.UndoManager([this.doc.getText('title'), this.doc.getArray('blocks'), this.doc.getMap('cells'), this.doc.getMap('widths'), this.doc.getMap('meta')], {
      trackedOrigins: new Set([null]),
      captureTimeout: 600,
    });
    this.doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || origin === LOAD) {
        if (origin === REMOTE) {
          this.emit('content');
          this.refreshPeers();
        }
        this.cacheSoon();
        return;
      }
      // Ours: typed here, or undone here.
      this.pending.push(u);
      this.outbox.push(u);
      if (origin === this.undo) this.emit('content');
      this.refreshPeers();
      this.sendSoon();
      this.saveSoon();
      this.cacheSoon();
    });
  }
  readonly id: string;

  on(fn: (what: 'content' | 'status' | 'peers') => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(what: 'content' | 'status' | 'peers') {
    for (const fn of this.listeners) fn(what);
  }
  private setStatus(s: LiveStatus, problem = '') {
    if (this.status === 'gone' && s !== 'gone') return;
    if (this.status === s && this.problem === problem) return;
    this.status = s;
    this.problem = problem;
    this.emit('status');
  }

  /** The doc as a page or sheet (null until it has loaded). */
  content(): LiveContent | null {
    return this.reader.read();
  }
  /** An editor's new version of the doc: only the differences go into it. */
  write(content: LiveContent) {
    if (this.status === 'gone') return;
    writeContent(this.doc, content, null);
  }
  /** Undo or redo this person's own changes (not anyone else's). */
  undoRedo(redo: boolean) {
    if (redo) this.undo.redo();
    else this.undo.undo();
  }

  /* ----- opening ----- */

  async start(): Promise<void> {
    const cacheKey = `tentey.live.${this.id}`;
    // What this device had: show it at once, even offline.
    try {
      const [state, pend] = await Promise.all([this.store?.get(`${cacheKey}.state`), this.store?.get(`${cacheKey}.pending`)]);
      if (state) Y.applyUpdate(this.doc, fromB64(state), LOAD);
      if (pend) {
        const u = fromB64(pend);
        Y.applyUpdate(this.doc, u, LOAD);
        this.pending.push(u);
      }
      if (this.reader.kind()) this.emit('content');
    } catch {
      /* a bad cache is just ignored */
    }
    await this.connect();
    // Every minute: still allowed in? (Also catches a new channel key if Realtime missed it.)
    this.checkTimer = setInterval(() => {
      if (this.loaded) void this.loadRow().then((ok) => ok && !this.channel && this.join());
    }, 60_000);
    // Now and then, compare notes with whoever's here, in case a message got lost on the way.
    this.gossipTimer = setInterval(() => {
      if (this.peers.length) this.hello();
    }, 20_000);
  }

  /** Reads the doc's row and saved edits, then joins its channel; tries again while offline. */
  private async connect(): Promise<void> {
    if (this.closed || this.status === 'gone' || this.status === 'error') return;
    const ok = (await this.loadRow()) && (await this.fetchRows(!this.loaded));
    if (this.closed || this.ended()) return;
    if (!ok) {
      this.setStatus('offline');
      setTimeout(() => void this.connect(), Math.min(30_000, 2000 * 2 ** Math.min(this.retry++, 4)));
      return;
    }
    this.loaded = true;
    this.retry = 0;
    this.join();
    this.watchRow();
    if (this.pending.length) this.saveSoon(0);
  }
  private loaded = false;
  /** Read fresh each time: other calls change the status while this one waits. */
  private ended() {
    const s: LiveStatus = this.status;
    return s === 'gone' || s === 'error';
  }

  /** Reads the doc's row: whether this person may still open it, and its channel key. */
  private async loadRow(): Promise<boolean> {
    const { data, error } = await this.sb.from('team_docs').select('id, team_id, kind, title, channel_key, created_by, updated_at').eq('id', this.id).maybeSingle();
    if (this.closed) return false;
    if (isMissing(error)) {
      this.setStatus('error', 'Live docs aren’t switched on for Tentey yet.');
      return false;
    }
    if (error) return false;
    if (!data) {
      await this.lose();
      return false;
    }
    const row = data as LiveDocRow;
    const rekeyed = this.row && this.row.channel_key !== row.channel_key;
    this.row = row;
    if (rekeyed && this.channel) {
      this.leave();
      this.join();
    }
    return true;
  }

  /** Reads saved edits: all of them the first time, then what's new (with a minute's overlap). */
  private async fetchRows(all: boolean): Promise<boolean> {
    let from = 0;
    const page = 100;
    let got = 0;
    for (;;) {
      let q = this.sb.from('team_doc_updates').select('seq, data, created_at').eq('doc_id', this.id);
      if (!all && this.lastAt) q = q.or(`seq.gt.${this.lastSeq},created_at.gt.${new Date(Date.parse(this.lastAt) - 60_000).toISOString()}`);
      const { data, error } = await q.order('seq', { ascending: true }).range(from, from + page - 1);
      if (this.closed) return false;
      if (error) {
        if (isGone(error)) await this.lose();
        return false;
      }
      const rows = (data ?? []) as { seq: number; data: string; created_at: string }[];
      if (rows.length) {
        const ups = rows.map((r) => fromB64(r.data));
        try {
          Y.applyUpdate(this.doc, Y.mergeUpdates(ups), REMOTE);
        } catch {
          for (const u of ups) {
            try {
              Y.applyUpdate(this.doc, u, REMOTE);
            } catch {
              /* skip a row that isn't a Yjs update */
            }
          }
        }
        for (const r of rows) {
          if (r.seq > this.lastSeq) this.lastSeq = r.seq;
          if (r.created_at > this.lastAt) this.lastAt = r.created_at;
        }
      }
      got += rows.length;
      if (rows.length < page) break;
      from += page;
    }
    if (all) this.rows = got;
    if (!this.reader.kind() && this.row) {
      // A brand-new doc with nothing saved yet: give it its kind.
      this.doc.transact(() => this.doc.getMap('meta').set('kind', this.row!.kind), LOAD);
    }
    this.emit('content');
    if (all && got >= FOLD_AT) void this.fold();
    return true;
  }

  /** Folds every saved row into one (anyone in the doc may; the database keeps it safe). */
  private async fold() {
    const upto = this.lastSeq;
    const state = toB64(Y.encodeStateAsUpdate(this.doc));
    if (state.length > 38_000_000) return;
    const { data } = await this.sb.rpc('team_doc_compact', { p_doc: this.id, p_state: state, p_upto: upto });
    if (data) this.rows = 1;
  }

  /* ----- the live channel ----- */

  private join() {
    if (this.closed || !this.row || this.channel) return;
    const topic = `doc:${this.id}:${this.row.channel_key}`;
    const ch = this.sb.channel(topic, { config: { private: true, broadcast: { self: false, ack: false }, presence: { key: this.key } } });
    ch.on('broadcast', { event: 'u' }, ({ payload }) => this.onUpdate(payload as { u?: string; f?: string }))
      .on('broadcast', { event: 'pull' }, () => void this.fetchRows(!this.loaded))
      .on('broadcast', { event: 'hi' }, ({ payload }) => this.onHello(payload as { f?: string; sv?: string }))
      .on('broadcast', { event: 'hi2' }, ({ payload }) => this.onHelloBack(payload as { f?: string; to?: string; u?: string; sv?: string }))
      .on('broadcast', { event: 'c' }, ({ payload }) => this.onCaret(payload as { f?: string; u?: string; n?: string; c?: WireCaret }))
      .on('presence', { event: 'sync' }, () => this.onPresence())
      .subscribe((status) => {
        if (this.closed || this.channel !== ch) return;
        if (status === 'SUBSCRIBED') {
          const first = !this.joined;
          this.joined = true;
          this.retry = 0;
          void ch.track({ u: this.me.id, n: this.me.name });
          this.hello();
          if (!first) void this.fetchRows(false);
          this.retryUntil = 0;
          if (this.pending.length) this.saveSoon(0);
          this.sendCaret();
          this.setStatus('live');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.joined = false;
          if (status !== 'CLOSED') this.setStatus('offline');
          // Maybe the key changed (someone left the team) or access went: check, then join again.
          this.leave();
          const wait = Math.min(30_000, 1000 * 2 ** this.retry++);
          setTimeout(() => {
            if (this.closed || this.channel) return;
            void this.loadRow().then((ok) => ok && !this.channel && this.join());
          }, wait);
        }
      });
    this.channel = ch;
    // Supabase sends the signed-in token with private joins; make sure it's the current one.
    void (this.sb.realtime as unknown as { setAuth?: () => Promise<void> }).setAuth?.();
  }
  private leave() {
    const ch = this.channel;
    this.channel = null;
    this.joined = false;
    if (ch) void this.sb.removeChannel(ch);
    this.wire.clear();
    this.online.clear();
    this.refreshPeers();
  }

  /** Watches the doc's row: a new channel key (someone left), or the doc deleted. */
  private watchRow() {
    if (this.metaChannel) return;
    this.metaChannel = this.sb
      .channel(`docrow:${this.id}:${this.key}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'team_docs', filter: `id=eq.${this.id}` }, () => void this.loadRow())
      .subscribe();
  }

  private send(event: string, payload: Record<string, unknown>) {
    if (!this.channel || !this.joined) return false;
    void this.channel.send({ type: 'broadcast', event, payload: { ...payload, f: this.key } });
    return true;
  }

  private hello() {
    this.send('hi', { sv: toB64(Y.encodeStateVector(this.doc)) });
  }
  private onHello(p: { f?: string; sv?: string }) {
    if (!p.f || !p.sv) return;
    const diff = Y.encodeStateAsUpdate(this.doc, fromB64(p.sv));
    const u = diff.length > 2 ? toB64(diff) : undefined;
    this.send('hi2', { to: p.f, sv: toB64(Y.encodeStateVector(this.doc)), ...(u && u.length <= WIRE_MAX ? { u } : {}) });
    if (u && u.length > WIRE_MAX) this.saveSoon(0, true);
  }
  private onHelloBack(p: { f?: string; to?: string; u?: string; sv?: string }) {
    if (p.to !== this.key) return;
    if (p.u) this.onUpdate({ u: p.u });
    if (!p.sv) return;
    const diff = Y.encodeStateAsUpdate(this.doc, fromB64(p.sv));
    if (diff.length <= 2) return;
    const u = toB64(diff);
    if (u.length <= WIRE_MAX) this.send('u', { u });
    else this.saveSoon(0, true);
  }
  private onUpdate(p: { u?: string }) {
    if (!p.u) return;
    try {
      Y.applyUpdate(this.doc, fromB64(p.u), REMOTE);
    } catch {
      /* not an update */
    }
    // An edit that builds on one we never got waits in the doc: ask for what's missing.
    if (this.doc.store.pendingStructs || this.doc.store.pendingDs) this.mendSoon();
    this.refreshPeers();
  }

  /** Catches up on missed edits: asks the others for them, and reads the saved ones. */
  private mendSoon() {
    if (this.mendTimer || this.closed) return;
    this.mendTimer = setTimeout(() => {
      this.mendTimer = null;
      if (this.closed || this.ended()) return;
      this.hello();
      void this.fetchRows(false);
    }, 1500);
  }

  /** Our edits out on the channel, gathered for a moment so fast typing isn't a message a key. */
  private sendSoon() {
    if (this.sendTimer) return;
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      if (!this.outbox.length) return;
      const merged = Y.mergeUpdates(this.outbox);
      this.outbox = [];
      const u = toB64(merged);
      if (u.length <= WIRE_MAX) this.send('u', { u });
      else this.saveSoon(0, true);
    }, 40);
  }

  /** Our edits into the table, about a second after typing pauses (and at least every two seconds while it doesn't). */
  private saveSoon(delay = 700, pull = false) {
    if (pull) this.pullAfterSave = true;
    const now = Date.now();
    if (!this.firstUnsaved) this.firstUnsaved = now;
    const due = this.retryUntil > now ? this.retryUntil : Math.min(now + delay, this.firstUnsaved + 2000);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, Math.max(0, due - now));
  }
  private firstUnsaved = 0;
  private retryUntil = 0;
  private pullAfterSave = false;

  private async save() {
    if (this.saving) return;
    if (!this.pending.length) {
      this.firstUnsaved = 0;
      return;
    }
    if (!this.row) {
      this.retryUntil = Date.now() + 3000;
      this.saveSoon();
      return;
    }
    this.saving = true;
    const batch = this.pending.slice();
    const merged = Y.mergeUpdates(batch);
    let chunks: Uint8Array[] = [merged];
    if (toB64(merged).length > ROW_MAX) chunks = batch;
    let failed = false;
    for (const chunk of chunks) {
      const data = toB64(chunk);
      if (data.length > ROW_MAX) {
        // One edit bigger than a row (a huge picture): it stays here and can't be shared.
        this.problem = 'Something you added is too big to share live, so only you can see it.';
        this.emit('status');
        continue;
      }
      const { error } = await this.sb.from('team_doc_updates').insert({ doc_id: this.id, team_id: this.row.team_id, data });
      if (error) {
        failed = true;
        if (isGone(error)) {
          // Not allowed any more, or editing too fast: tell which by checking the doc.
          const still = await this.loadRow();
          if (!still) {
            this.saving = false;
            return;
          }
        }
        break;
      }
      this.rows++;
    }
    this.saving = false;
    if (failed) {
      if (!this.closed) {
        this.setStatus('offline');
        this.retryUntil = Date.now() + Math.min(30_000, 1500 * 2 ** Math.min(this.retry++, 5));
        this.saveSoon();
      }
      return;
    }
    this.pending.splice(0, batch.length);
    this.firstUnsaved = 0;
    this.retryUntil = 0;
    if (this.joined) this.setStatus('live');
    this.cacheSoon();
    if (this.pullAfterSave) {
      this.pullAfterSave = false;
      this.send('pull', {});
    }
    if (this.pending.length && !this.closed) this.saveSoon();
    void this.syncTitle();
    if (this.rows >= FOLD_AT * 2 && !this.closed) {
      await this.fetchRows(false);
      if (this.rows >= FOLD_AT * 2) void this.fold();
    }
  }

  /** The doc's name in the team's list follows its title (whoever renamed it saves it). */
  private async syncTitle() {
    const title = this.doc.getText('title').toString().trim().slice(0, 300);
    if (!this.row || title === this.row.title || this.closed) return;
    const was = this.row.title;
    this.row = { ...this.row, title };
    const { error } = await this.sb.from('team_docs').update({ title }).eq('id', this.id);
    if (error && this.row) this.row = { ...this.row, title: was };
  }

  /** This device's copy (and edits not saved yet), so the doc opens offline and nothing typed is lost. */
  private cacheSoon() {
    if (!this.store || this.cacheTimer || this.status === 'gone') return;
    this.cacheTimer = setTimeout(() => {
      this.cacheTimer = null;
      void this.writeCache();
    }, 1200);
  }
  private async writeCache() {
    if (!this.store || this.status === 'gone') return;
    const k = `tentey.live.${this.id}`;
    try {
      await this.store.set(`${k}.state`, toB64(Y.encodeStateAsUpdate(this.doc)));
      if (this.pending.length) await this.store.set(`${k}.pending`, toB64(Y.mergeUpdates(this.pending)));
      else await this.store.remove(`${k}.pending`);
    } catch {
      /* the store is full: the doc still works, just not offline */
    }
  }

  /** Access is gone: close, and forget this device's copy. */
  private async lose() {
    this.setStatus('gone', 'You’re not in this team any more, or the doc was deleted.');
    this.pending = [];
    this.outbox = [];
    this.leave();
    const k = `tentey.live.${this.id}`;
    try {
      await this.store?.remove(`${k}.state`);
      await this.store?.remove(`${k}.pending`);
    } catch {
      /* nothing to forget */
    }
  }

  /* ----- cursors and who's here ----- */

  /** Where this person's caret is (null when they're not in the doc's text). */
  setCaret(c: LiveCaret | null) {
    this.myCaret = c;
    if (this.caretTimer) return;
    this.caretTimer = setTimeout(() => {
      this.caretTimer = null;
      this.sendCaret();
    }, 60);
  }
  private sendCaret() {
    this.send('c', { u: this.me.id, n: this.me.name, c: this.encodeCaret(this.myCaret) });
  }
  private encodeCaret(c: LiveCaret | null): WireCaret {
    if (!c) return null;
    if ('r' in c) return c;
    const t = textAt(this.doc, c.block, c.cell);
    if (!t) return null;
    const rel = (i: number) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, Math.max(0, Math.min(i, t.length))));
    return { b: c.block, a: rel(c.from), h: rel(c.to), ...(c.cell ? { cell: c.cell } : {}) };
  }
  private decodeCaret(w: WireCaret): LiveCaret | null {
    if (!w) return null;
    if ('r' in w) return w;
    const abs = (j: unknown) => {
      try {
        return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(j), this.doc)?.index ?? null;
      } catch {
        return null;
      }
    };
    const a = abs(w.a);
    const h = abs(w.h);
    if (a === null) return null;
    return { block: w.b, from: Math.min(a, h ?? a), to: Math.max(a, h ?? a), ...(w.cell ? { cell: w.cell } : {}) };
  }
  private onCaret(p: { f?: string; u?: string; n?: string; c?: WireCaret }) {
    if (!p.f || !p.u) return;
    this.wire.set(p.f, { user: p.u, name: String(p.n ?? '').slice(0, 60), caret: p.c ?? null, moved: Date.now() });
    this.refreshPeers();
  }
  private onPresence() {
    const state = this.channel?.presenceState() ?? {};
    this.online.clear();
    for (const [key, metas] of Object.entries(state)) {
      const m = (metas as { u?: string; n?: string }[])[0];
      if (key !== this.key && m?.u) this.online.set(key, { user: m.u, name: String(m.n ?? '').slice(0, 60) });
    }
    for (const k of [...this.wire.keys()]) if (!this.online.has(k)) this.wire.delete(k);
    this.refreshPeers();
    // Someone new: they'll say hello; make sure they also have where our cursor is.
    this.sendCaret();
  }
  /** People in the doc now, with their cursors worked out against our copy. */
  private refreshPeers() {
    const out: LivePeer[] = [];
    for (const [key, who] of this.online) {
      const w = this.wire.get(key);
      out.push({ key, user: who.user, name: who.name || w?.name || 'Someone', color: this.colors[who.user] ?? colorFromId(who.user), caret: w ? this.decodeCaret(w.caret) : null, moved: w?.moved ?? 0 });
    }
    const same =
      out.length === this.peers.length &&
      out.every((p, i) => {
        const q = this.peers[i]!;
        return p.key === q.key && p.name === q.name && p.moved === q.moved && JSON.stringify(p.caret) === JSON.stringify(q.caret);
      });
    if (same) return;
    this.peers = out;
    this.emit('peers');
  }
  /** Cursors move when the text around them changes: work them out again. */
  recalcPeers() {
    this.refreshPeers();
  }

  /* ----- closing ----- */

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.sendTimer) clearTimeout(this.sendTimer);
    if (this.caretTimer) clearTimeout(this.caretTimer);
    if (this.checkTimer) clearInterval(this.checkTimer);
    if (this.gossipTimer) clearInterval(this.gossipTimer);
    if (this.mendTimer) clearTimeout(this.mendTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    // Last edits: out on the channel, into the table if we can, and kept here if we can't.
    if (this.outbox.length && this.joined) {
      const u = toB64(Y.mergeUpdates(this.outbox));
      if (u.length <= WIRE_MAX) this.send('u', { u });
    }
    if (this.status !== 'gone') {
      if (this.pending.length && this.row && !this.saving) await this.save().catch(() => {});
      await this.writeCache();
    }
    this.leave();
    if (this.metaChannel) void this.sb.removeChannel(this.metaChannel);
    this.metaChannel = null;
    this.undo.destroy();
    this.listeners.clear();
  }
}
