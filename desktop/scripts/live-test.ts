/**
 * Stress test for live team docs: two (or three) people editing the same page and sheet at once
 * through a stand-in for Supabase (the table rules, a broadcast channel with lag, presence, and
 * going offline), checking every copy ends up the same.
 *
 * Run from the desktop folder: node scripts/live-test-run.mjs (it bundles this file, then runs it).
 */
import * as Y from 'yjs';

import { parseInline, runsToHtml, type LiveBlock, type LivePage, type LiveSheet } from '../src/renderer/src/lib/live/model';
import { createLiveDoc, LiveSession, type LiveStore } from '../src/renderer/src/lib/live/session';

/* ---------- a stand-in Supabase ---------- */

type Row = { id: string; team_id: string; kind: 'page' | 'sheet'; title: string; channel_key: string; created_by: string; updated_at: string; source: string | null };
type Upd = { seq: number; doc_id: string; team_id: string; data: string; created_at: string; author: string | null };
type Cb = (p: { payload: unknown }) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rnd = (n: number) => Math.floor(Math.random() * n);
const key = () => Array.from({ length: 24 }, () => '0123456789abcdef'[rnd(16)]).join('');
let uuidN = 0;
const uuid = () => `00000000-0000-4000-8000-${(++uuidN).toString(16).padStart(12, '0')}`;

class Server {
  docs = new Map<string, Row>();
  ups: Upd[] = [];
  seq = 0;
  members = new Map<string, Set<string>>();
  channels = new Set<FakeChannel>();
  stats = { broadcasts: 0, inserts: 0, biggest: 0 };
  member(team: string, user: string) {
    return this.members.get(team)?.has(user) ?? false;
  }
  removeMember(team: string, user: string) {
    this.members.get(team)?.delete(user);
    for (const d of this.docs.values()) if (d.team_id === team) d.channel_key = key();
    // Realtime only tells people who can still read the row.
    for (const ch of this.channels) if (ch.pg && this.member(team, ch.client.user)) ch.pgChange();
  }
  allowed(topic: string, user: string) {
    const m = /^doc:([^:]+):([0-9a-f]{24})$/.exec(topic);
    if (!m) return true;
    const d = this.docs.get(m[1]!);
    return !!d && d.channel_key === m[2] && this.member(d.team_id, user);
  }
}

class FakeChannel {
  handlers: { type: string; event?: string; cb: Cb }[] = [];
  status: ((s: string) => void) | null = null;
  presence: Record<string, unknown> | null = null;
  joined = false;
  pg = false;
  constructor(
    public client: FakeClient,
    public topic: string,
    public presenceKey: string,
  ) {}
  on(type: string, filter: { event?: string }, cb: Cb) {
    if (type === 'postgres_changes') this.pg = true;
    this.handlers.push({ type, event: filter.event, cb });
    return this;
  }
  subscribe(cb?: (s: string) => void) {
    this.status = cb ?? null;
    this.client.server.channels.add(this);
    setTimeout(() => this.tryJoin(), 5 + rnd(20));
    return this;
  }
  tryJoin() {
    if (!this.client.server.channels.has(this)) return;
    if (!this.client.online || !this.client.server.allowed(this.topic, this.client.user)) {
      this.status?.('CHANNEL_ERROR');
      return;
    }
    this.joined = true;
    this.status?.('SUBSCRIBED');
  }
  drop() {
    if (this.joined) {
      this.joined = false;
      this.status?.('CHANNEL_ERROR');
      this.presence = null;
      this.syncPresence();
    }
  }
  send(m: { event: string; payload: unknown }) {
    if (!this.joined || !this.client.online) return Promise.resolve('error');
    const size = JSON.stringify(m.payload).length;
    this.client.server.stats.broadcasts++;
    this.client.server.stats.biggest = Math.max(this.client.server.stats.biggest, size);
    if (size > 250_000) throw new Error(`broadcast too big: ${size}`);
    for (const other of this.client.server.channels) {
      if (other === this || other.topic !== this.topic || !other.joined || !other.client.online) continue;
      const lag = this.client.lag();
      setTimeout(() => other.joined && other.client.online && other.handlers.filter((h) => h.type === 'broadcast' && h.event === m.event).forEach((h) => h.cb({ payload: structuredClone(m.payload) })), lag);
    }
    return Promise.resolve('ok');
  }
  track(meta: Record<string, unknown>) {
    this.presence = meta;
    this.syncPresence();
    return Promise.resolve('ok');
  }
  syncPresence() {
    for (const other of this.client.server.channels) {
      if (other.topic !== this.topic || !other.joined) continue;
      setTimeout(() => other.handlers.filter((h) => h.type === 'presence').forEach((h) => h.cb({ payload: {} })), 5);
    }
  }
  presenceState() {
    const out: Record<string, unknown[]> = {};
    for (const ch of this.client.server.channels) if (ch.topic === this.topic && ch.joined && ch.presence && ch.client.online) out[ch.presenceKey] = [ch.presence];
    return out;
  }
  pgChange() {
    if (!this.client.online) return;
    setTimeout(() => this.handlers.filter((h) => h.type === 'postgres_changes').forEach((h) => h.cb({ payload: {} })), 10);
  }
}

class Query {
  filters: ((r: Record<string, unknown>) => boolean)[] = [];
  orderBy: string | null = null;
  lo = 0;
  hi = Infinity;
  constructor(
    private c: FakeClient,
    private table: string,
  ) {}
  select() {
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  or(expr: string) {
    const m = /^seq\.gt\.(\d+),created_at\.gt\.(.+)$/.exec(expr)!;
    const seq = Number(m[1]);
    const at = m[2]!;
    this.filters.push((r) => (r.seq as number) > seq || (r.created_at as string) > at);
    return this;
  }
  order(col: string) {
    this.orderBy = col;
    return this;
  }
  limit() {
    return this;
  }
  range(a: number, b: number) {
    this.lo = a;
    this.hi = b;
    return this.run();
  }
  maybeSingle() {
    return this.run().then((r) => ({ ...r, data: (r.data as unknown[] | null)?.[0] ?? null }));
  }
  then<T>(res: (v: { data: unknown; error: unknown }) => T) {
    return this.run().then(res);
  }
  async run(): Promise<{ data: unknown; error: unknown }> {
    await sleep(this.c.lag());
    if (!this.c.online) return { data: null, error: { message: 'TypeError: fetch failed' } };
    const s = this.c.server;
    let rows: Record<string, unknown>[] = this.table === 'team_docs' ? [...s.docs.values()] : s.ups;
    rows = rows.filter((r) => s.member(r.team_id as string, this.c.user)).filter((r) => this.filters.every((f) => f(r)));
    if (this.orderBy) rows = [...rows].sort((a, b) => (a[this.orderBy!] as number) - (b[this.orderBy!] as number));
    return { data: structuredClone(rows.slice(this.lo, this.hi + 1)), error: null };
  }
}

class FakeClient {
  online = true;
  realtime = { setAuth: async () => {} };
  constructor(
    public server: Server,
    public user: string,
    public maxLag = 30,
  ) {}
  lag() {
    return rnd(this.maxLag);
  }
  from(table: string) {
    const q = new Query(this, table);
    return Object.assign(q, {
      update: (patch: Record<string, unknown>) => ({
        eq: async (col: string, v: unknown) => {
          await sleep(this.lag());
          if (!this.online) return { error: { message: 'TypeError: fetch failed' } };
          for (const r of this.server.docs.values()) if ((r as Record<string, unknown>)[col] === v && this.server.member((r as { team_id: string }).team_id, this.user)) Object.assign(r, patch);
          return { error: null };
        },
      }),
      insert: async (row: { doc_id: string; team_id: string; data: string }) => {
        await sleep(this.lag());
        if (!this.online) return { error: { message: 'TypeError: fetch failed' } };
        if (!this.server.member(row.team_id, this.user) || row.data.length > 2_000_000) return { error: { code: '42501', message: 'new row violates row-level security policy' } };
        this.server.stats.inserts++;
        this.server.ups.push({ seq: ++this.server.seq, doc_id: row.doc_id, team_id: row.team_id, data: row.data, created_at: new Date().toISOString(), author: this.user });
        return { error: null };
      },
    });
  }
  async rpc(name: string, a: Record<string, unknown>) {
    await sleep(this.lag());
    if (!this.online) return { data: null, error: { message: 'fetch failed' } };
    const s = this.server;
    if (name === 'team_doc_create') {
      if (!s.member(a.p_team as string, this.user)) return { data: null, error: { code: '42501' } };
      const id = uuid();
      s.docs.set(id, { id, team_id: a.p_team as string, kind: a.p_kind as 'page', title: a.p_title as string, channel_key: key(), created_by: this.user, updated_at: new Date().toISOString(), source: (a.p_source as string) ?? null });
      s.ups.push({ seq: ++s.seq, doc_id: id, team_id: a.p_team as string, data: a.p_state as string, created_at: new Date().toISOString(), author: this.user });
      return { data: id, error: null };
    }
    if (name === 'team_doc_compact') {
      const d = s.docs.get(a.p_doc as string)!;
      if (!s.member(d.team_id, this.user)) return { data: null, error: { code: '42501' } };
      const old = Date.now() - 10_000;
      const gone = s.ups.filter((u) => u.doc_id === d.id && u.seq <= (a.p_upto as number) && Date.parse(u.created_at) < old);
      if (gone.length < 2) return { data: false, error: null };
      s.ups = s.ups.filter((u) => !gone.includes(u));
      s.ups.push({ seq: ++s.seq, doc_id: d.id, team_id: d.team_id, data: a.p_state as string, created_at: new Date().toISOString(), author: null });
      return { data: true, error: null };
    }
    throw new Error(name);
  }
  channel(topic: string, opts?: { config?: { presence?: { key?: string } } }) {
    return new FakeChannel(this, topic, opts?.config?.presence?.key ?? Math.random().toString(36));
  }
  removeChannel(ch: FakeChannel) {
    this.server.channels.delete(ch);
    if (ch.joined) {
      ch.joined = false;
      ch.syncPresence();
    }
    ch.status?.('CLOSED');
    return Promise.resolve('ok');
  }
  setOnline(on: boolean) {
    this.online = on;
    for (const ch of this.server.channels) {
      if (ch.client !== this) continue;
      if (!on) ch.drop();
    }
  }
}

const memStore = (): LiveStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) };
};

/* ---------- editing like the editors do ---------- */

const WORDS = ['plan', 'ship', 'Q3', 'numbers', 'Maya', 'review', 'déjà vu', 'emoji 🎉', 'x', 'and', 'the'];
let bid = 0;
function editPage(p: LivePage, who: string): LivePage {
  const blocks = [...p.blocks];
  const k = rnd(blocks.length);
  const b = blocks[k]!;
  const roll = rnd(100);
  if (roll < 60) {
    // Type a word somewhere in a block (keeping its styles).
    const runs = parseInline(b.text);
    const plain = runs.map((r) => r.t).join('');
    const at = rnd(plain.length + 1);
    let pos = 0;
    const out = [];
    let done = false;
    for (const r of runs) {
      if (!done && at <= pos + r.t.length) {
        out.push({ ...r, t: r.t.slice(0, at - pos) + WORDS[rnd(WORDS.length)] + who + r.t.slice(at - pos) });
        done = true;
      } else out.push(r);
      pos += r.t.length;
    }
    if (!done) out.push({ t: WORDS[rnd(WORDS.length)]! + who });
    blocks[k] = { ...b, text: runsToHtml(out) };
  } else if (roll < 70) {
    // Delete a few letters.
    const runs = parseInline(b.text);
    const plain = runs.map((r) => r.t).join('');
    if (plain.length) {
      const a = rnd(plain.length);
      const z = Math.min(plain.length, a + 1 + rnd(4));
      const out = [];
      let pos = 0;
      for (const r of runs) {
        const s = Math.max(0, a - pos);
        const e = Math.min(r.t.length, z - pos);
        out.push(e > s ? { ...r, t: r.t.slice(0, s) + r.t.slice(e) } : r);
        pos += r.t.length;
      }
      blocks[k] = { ...b, text: runsToHtml(out) };
    }
  } else if (roll < 78) {
    // Bold part of a block.
    const runs = parseInline(b.text);
    const plain = runs.map((r) => r.t).join('');
    if (plain.length > 2) {
      const a = rnd(plain.length - 1);
      const z = a + 1 + rnd(plain.length - a - 1);
      const out = [];
      let pos = 0;
      for (const r of runs) {
        for (let i = 0; i < r.t.length; i++, pos++) out.push(pos >= a && pos < z ? { ...r, t: r.t[i]!, b: true as const } : { ...r, t: r.t[i]! });
      }
      blocks[k] = { ...b, text: runsToHtml(out) };
    }
  } else if (roll < 88) {
    blocks.splice(k + 1, 0, { id: `${who}-${++bid}`, type: ['p', 'li', 'todo', 'h2'][rnd(4)]!, text: `new ${who}`, ...(rnd(2) ? { done: false } : {}) });
  } else if (roll < 93 && blocks.length > 3) {
    blocks.splice(k, 1);
  } else if (roll < 96) {
    blocks[k] = { ...b, type: 'todo', done: !b.done };
  } else if (blocks.length > 2) {
    // Drag a block somewhere else.
    const [m] = blocks.splice(k, 1);
    blocks.splice(rnd(blocks.length + 1), 0, m!);
  }
  return { ...p, blocks, title: rnd(30) ? p.title : `${p.title} ${who}`, updatedAt: Date.now() };
}

function editSheet(s: LiveSheet, who: string): LiveSheet {
  const cells = { ...s.cells };
  const ref = `${'ABCDEF'[rnd(6)]}${1 + rnd(30)}`;
  if (rnd(8) === 0) delete cells[ref];
  else cells[ref] = rnd(5) ? { v: `${who}${rnd(1000)}` } : { v: `=SUM(A1:A${1 + rnd(9)})`, b: true };
  return { ...s, cells, updatedAt: Date.now() };
}

/* ---------- checks ---------- */

let failures = 0;
function check(ok: boolean, what: string) {
  console.log(`${ok ? '  ok ' : '  FAIL'} ${what}`);
  if (!ok) failures++;
}
const canon = (s: LiveSession) => {
  const c = s.content();
  if (!c) return 'null';
  const { updatedAt: _u, ...rest } = c as LivePage;
  void _u;
  // Cells in a fixed order: a copy read bit by bit lists them in a different order than a fresh one.
  const r = rest as Record<string, unknown>;
  if (r.cells) r.cells = Object.fromEntries(Object.entries(r.cells as object).sort(([x], [y]) => (x < y ? -1 : 1)));
  return JSON.stringify(r);
};
async function settle(sessions: LiveSession[], ms = 6000) {
  const end = Date.now() + ms;
  await sleep(300);
  while (Date.now() < end) {
    const c = sessions.map(canon);
    if (c.every((x) => x === c[0])) {
      await sleep(2600); // let the saves land
      return true;
    }
    await sleep(100);
  }
  // Why: are the Yjs docs themselves different, or only how they're read?
  const svs = sessions.map((s) => JSON.stringify([...Y.decodeStateVector(Y.encodeStateVector(s.doc)).entries()].sort()));
  const fresh = sessions.map((s) => {
    const d = new Y.Doc();
    Y.applyUpdate(d, Y.encodeStateAsUpdate(s.doc));
    return JSON.stringify(d.toJSON());
  });
  console.log('    state vectors equal:', svs.every((x) => x === svs[0]), '· docs equal:', fresh.every((x) => x === fresh[0]));
  for (const x of sessions) {
    const st = x.doc.store as unknown as { pendingStructs: unknown; pendingDs: unknown };
    console.log('    pending structs:', !!st.pendingStructs, 'pending deletes:', !!st.pendingDs, 'sv', svs[sessions.indexOf(x)]);
  }
  const a = JSON.parse(canon(sessions[0]!));
  const b = JSON.parse(canon(sessions[1]!));
  if (a.cells && b.cells) {
    for (const k of new Set([...Object.keys(a.cells), ...Object.keys(b.cells)])) if (JSON.stringify(a.cells[k]) !== JSON.stringify(b.cells[k])) console.log('    cell', k, JSON.stringify(a.cells[k]), JSON.stringify(b.cells[k]));
    for (const k of ['rows', 'cols', 'freeze', 'title', 'widths']) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) console.log('    ', k, JSON.stringify(a[k]), JSON.stringify(b[k]));
  }
  if (a.blocks && b.blocks) {
    console.log('    blocks', a.blocks.length, b.blocks.length);
    for (let i = 0; i < Math.max(a.blocks.length, b.blocks.length); i++) {
      if (JSON.stringify(a.blocks[i]) !== JSON.stringify(b.blocks[i])) {
        console.log('    first diff at', i, JSON.stringify(a.blocks[i]), '\n               ', JSON.stringify(b.blocks[i]));
        break;
      }
    }
  }
  return false;
}
async function waitFor(f: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end && !f()) await sleep(50);
  return f();
}

/* ---------- the runs ---------- */

async function main() {
  const server = new Server();
  const TEAM = 'team-1';
  server.members.set(TEAM, new Set(['alex', 'maya', 'sam']));
  const a = new FakeClient(server, 'alex');
  const b = new FakeClient(server, 'maya');
  const sb = (c: FakeClient) => c as never;

  console.log('Page: share, open on two devices');
  const seed: LivePage = {
    id: 'local-1',
    kind: 'page',
    title: 'Launch plan',
    updatedAt: 0,
    rich: true,
    blocks: [
      { id: 'b1', type: 'h1', text: 'Goals' },
      { id: 'b2', type: 'p', text: 'Ship the <b>desktop</b> app by <i>Friday</i>.' },
      { id: 'b3', type: 'todo', text: 'Book the room', done: false },
      { id: 'b4', type: 'table', text: '', rows: [['Who', 'What'], ['Maya', 'Deck']] },
      { id: 'b5', type: 'code', text: 'npm run build' },
    ],
  };
  const id = await createLiveDoc(sb(a), TEAM, seed, 'local-1');
  const again = await createLiveDoc(sb(a), TEAM, seed, 'local-1');
  check(id !== again || server.docs.size === 2, 'sharing makes a doc (the database reuses one per source; the stand-in makes two)');
  const A = new LiveSession({ supabase: sb(a), id, me: { id: 'alex', name: 'Alex' }, store: memStore() });
  const B = new LiveSession({ supabase: sb(b), id, me: { id: 'maya', name: 'Maya' }, store: memStore() });
  await Promise.all([A.start(), B.start()]);
  check(await waitFor(() => A.status === 'live' && B.status === 'live'), 'both live');
  const start = A.content() as LivePage;
  check(start.title === 'Launch plan' && start.blocks.length === 5, 'opens with what was shared');
  check(start.blocks[1]!.text === 'Ship the <b>desktop</b> app by <i>Friday</i>.', 'styles survive');
  check(JSON.stringify(start.blocks[3]!.rows) === JSON.stringify(seed.blocks[3]!.rows), 'table survives');
  check(await waitFor(() => A.peers.length === 1 && B.peers.length === 1), 'each sees the other in the doc');

  console.log('Fast typing on both sides (400 edits each, 0-30 ms lag)');
  for (let i = 0; i < 400; i++) {
    A.write(editPage(A.content() as LivePage, 'A'));
    B.write(editPage(B.content() as LivePage, 'B'));
    if (i % 4 === 0) await sleep(rnd(8));
  }
  check(await settle([A, B]), 'both copies the same');
  const late = new LiveSession({ supabase: sb(new FakeClient(server, 'sam')), id, me: { id: 'sam', name: 'Sam' } });
  await late.start();
  check(canon(late) === canon(A), 'someone opening it later sees the same (from the table alone)');
  await late.close();
  if (process.env.ONLY1) process.exit(failures ? 1 : 0);
  B.write({ ...(B.content() as LivePage), title: 'Launch plan v2' });
  check(await waitFor(() => (server.docs.get(id) as { title: string }).title === 'Launch plan v2' && A.content()?.title === 'Launch plan v2'), 'renaming it renames it in the team’s list');

  console.log('Cursors');
  const p = A.content() as LivePage;
  const target = p.blocks.find((x) => x.type === 'p' && x.text.length > 12) ?? p.blocks[0]!;
  A.setCaret({ block: target.id, from: 3, to: 7 });
  check(await waitFor(() => (B.peers[0]?.caret as { from?: number } | null)?.from === 3), 'Maya sees Alex’s selection at 3–7');
  // Maya types at the start of that block: Alex's selection moves along.
  const bp = B.content() as LivePage;
  B.write({ ...bp, blocks: bp.blocks.map((x) => (x.id === target.id ? { ...x, text: `Hey ${x.text}` } : x)) });
  check(await waitFor(() => (B.peers[0]?.caret as { from?: number } | null)?.from === 7), 'it moves when text is typed before it');
  check(B.peers[0]?.color !== undefined && B.peers[0]?.name === 'Alex', 'it has a name and colour');

  console.log('Offline: Maya drops off, both keep typing, Maya comes back');
  b.setOnline(false);
  await waitFor(() => B.status === 'offline', 3000);
  check(B.status === 'offline', 'Maya shows offline');
  for (let i = 0; i < 150; i++) {
    A.write(editPage(A.content() as LivePage, 'A'));
    B.write(editPage(B.content() as LivePage, 'B'));
    if (i % 10 === 0) await sleep(5);
  }
  check(canon(A) !== canon(B), 'the copies differ while offline');
  b.setOnline(true);
  check(await waitFor(() => B.status === 'live', 40_000), 'Maya is back live');
  check(await settle([A, B], 10_000), 'both copies the same again');
  const late2 = new LiveSession({ supabase: sb(new FakeClient(server, 'sam')), id, me: { id: 'sam', name: 'Sam' } });
  await late2.start();
  check(canon(late2) === canon(A), 'Maya’s offline edits are saved for later readers');
  await late2.close();

  console.log('Offline and closed: edits wait on the device and go up next time');
  const bStore = memStore();
  const b2 = new FakeClient(server, 'maya');
  const B2 = new LiveSession({ supabase: sb(b2), id, me: { id: 'maya', name: 'Maya' }, store: bStore });
  await B2.start();
  await waitFor(() => B2.status === 'live');
  b2.setOnline(false);
  await sleep(100);
  B2.write({ ...(B2.content() as LivePage), title: 'Written on a plane' });
  await B2.close();
  check(!!bStore.m.get(`tentey.live.${id}.pending`), 'the unsaved edit is kept on the device');
  b2.setOnline(true);
  const B3 = new LiveSession({ supabase: sb(b2), id, me: { id: 'maya', name: 'Maya' }, store: bStore });
  await B3.start();
  check(await waitFor(() => (A.content() as LivePage).title === 'Written on a plane', 8000), 'it reaches Alex once Maya opens it again online');
  await B3.close();

  console.log('A big page (3,000 blocks) and folding the saved rows');
  const big: LivePage = { ...(A.content() as LivePage), blocks: [...(A.content() as LivePage).blocks] };
  for (let i = 0; i < 3000; i++) big.blocks.push({ id: `big-${i}`, type: i % 7 ? 'p' : 'h2', text: `Line ${i} with <b>some</b> words in it, and a bit more text to make it longer.` });
  let t = Date.now();
  A.write(big);
  const writeMs = Date.now() - t;
  t = Date.now();
  A.content();
  const readMs = Date.now() - t;
  check(writeMs < 2000 && readMs < 1000, `write ${writeMs} ms, read ${readMs} ms`);
  t = Date.now();
  const one = big.blocks.length - 5;
  A.write({ ...big, blocks: big.blocks.map((x, i) => (i === one ? { ...x, text: `${x.text}!` } : x)) });
  const small = Date.now() - t;
  check(small < 250, `one keystroke in a big page: ${small} ms`);
  check(await settle([A, B], 15_000), 'Maya gets the big page');
  check(server.stats.biggest < 250_000, `no broadcast too big (largest ${server.stats.biggest} chars)`);
  // Folding: 200 small saved edits (as after a long day of typing) fold into one row when opened.
  const tmp = new Y.Doc();
  Y.applyUpdate(tmp, Y.encodeStateAsUpdate(A.doc));
  const old = new Date(Date.now() - 60_000).toISOString();
  tmp.on('update', (u: Uint8Array) => server.ups.push({ seq: ++server.seq, doc_id: id, team_id: TEAM, data: Buffer.from(u).toString('base64'), created_at: old, author: 'alex' }));
  for (let i = 0; i < 200; i++) tmp.getArray<Y.Map<unknown>>('blocks').get(0).get('text') instanceof Y.Text && (tmp.getArray<Y.Map<unknown>>('blocks').get(0).get('text') as Y.Text).insert(0, 'z');
  const before = server.ups.filter((u) => u.doc_id === id).length;
  const C = new LiveSession({ supabase: sb(new FakeClient(server, 'sam')), id, me: { id: 'sam', name: 'Sam' } });
  await C.start();
  await sleep(1500);
  const after = server.ups.filter((u) => u.doc_id === id).length;
  check(after < 20 && before > 200, `saved rows folded when opened (${before} → ${after})`);
  const C2 = new LiveSession({ supabase: sb(new FakeClient(server, 'sam')), id, me: { id: 'sam', name: 'Sam' } });
  await C2.start();
  check(canon(C2) === canon(C), 'the doc reads the same after folding');
  check(await settle([A, B, C]), 'Alex and Maya get those edits from Sam');
  await C.close();
  await C2.close();

  console.log('Sheet: both typing into cells');
  const sheet: LiveSheet = { id: 's', kind: 'sheet', title: 'Budget', updatedAt: 0, cells: { A1: { v: 'Item' }, B1: { v: 'Cost', b: true } }, widths: { 0: 140 }, rows: 100, cols: 26 };
  const sid = await createLiveDoc(sb(a), TEAM, sheet);
  const SA = new LiveSession({ supabase: sb(a), id: sid, me: { id: 'alex', name: 'Alex' } });
  const SB = new LiveSession({ supabase: sb(b), id: sid, me: { id: 'maya', name: 'Maya' } });
  await Promise.all([SA.start(), SB.start()]);
  await waitFor(() => SA.status === 'live' && SB.status === 'live');
  for (let i = 0; i < 300; i++) {
    SA.write(editSheet(SA.content() as LiveSheet, 'A'));
    SB.write(editSheet(SB.content() as LiveSheet, 'B'));
    if (i % 5 === 0) await sleep(rnd(10));
  }
  check(await settle([SA, SB]), 'both sheets the same');
  SA.setCaret({ r: 4, c: 2, r2: 6, c2: 3 });
  check(await waitFor(() => JSON.stringify(SB.peers[0]?.caret) === JSON.stringify({ r: 4, c: 2, r2: 6, c2: 3 })), 'Maya sees Alex’s selected cells');
  const big2 = { ...(SA.content() as LiveSheet), cells: { ...(SA.content() as LiveSheet).cells } };
  for (let r = 1; r <= 1000; r++) for (let c = 0; c < 5; c++) big2.cells[`${'ABCDE'[c]}${r}`] = { v: String(r * c) };
  t = Date.now();
  SA.write(big2);
  check(Date.now() - t < 2000, `5,000 cells written in ${Date.now() - t} ms`);
  check(await settle([SA, SB], 15_000), 'Maya gets them');

  console.log('Undo takes back only your own edits');
  const before3 = SA.content() as LiveSheet;
  SA.write({ ...before3, cells: { ...before3.cells, Z1: { v: 'mine' } } });
  await sleep(700);
  const mid = SB.content() as LiveSheet;
  SB.write({ ...mid, cells: { ...mid.cells, Z2: { v: 'hers' } } });
  await waitFor(() => !!(SA.content() as LiveSheet).cells.Z2);
  SA.undoRedo(false);
  await settle([SA, SB]);
  const u = SA.content() as LiveSheet;
  check(!u.cells.Z1 && u.cells.Z2?.v === 'hers', 'Alex’s undo removed his cell and kept Maya’s');

  console.log('Removing Maya from the team');
  server.removeMember(TEAM, 'maya');
  await sleep(400); // Alex's app hears of the new key and moves channel (Realtime, ~0.1 s)
  const mayaBefore = canon(B);
  for (let i = 0; i < 20; i++) A.write(editPage(A.content() as LivePage, 'A'));
  await sleep(2500);
  check(canon(B) === mayaBefore, 'Maya no longer receives edits');
  B.write(editPage(B.content() as LivePage, 'B'));
  check(await waitFor(() => B.status === 'gone', 10_000), 'Maya’s doc closes (her next save is refused)');
  check(await waitFor(() => A.peers.length === 0, 5000), 'Alex no longer sees Maya in the doc');
  const M = new LiveSession({ supabase: sb(new FakeClient(server, 'maya')), id, me: { id: 'maya', name: 'Maya' } });
  await M.start();
  check(M.status === 'gone' && !M.content(), 'Maya can’t open it again');
  await M.close();
  check(A.status === 'live', 'Alex is still live (moved to the new channel)');

  await Promise.all([A.close(), B.close(), SA.close(), SB.close()]);
  console.log(`\n${failures ? `${failures} FAILED` : 'All passed'} · ${server.stats.broadcasts} broadcasts, ${server.stats.inserts} saves`);
  process.exit(failures ? 1 : 0);
}

void main();
void Y;
void (null as unknown as LiveBlock);
