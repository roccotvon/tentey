import { type ChildProcess, execFile, spawn } from 'node:child_process';

import { MIC_PROBE } from './micProbe.ps1';

/**
 * Notices when a meeting starts and ends, the way meeting note-takers do: by watching which apps
 * are using the microphone, never by listening.
 *
 * - On Windows, a small PowerShell helper asks the audio system (WASAPI) which apps have a
 *   microphone stream open, and reads window titles to name the call (Google Meet in Chrome).
 *   The registry's microphone history is checked too, for older Windows builds.
 * - On a Mac, apps in a call hold a power assertion (Chrome's "WebRTC has active PeerConnections",
 *   Zoom, Teams, FaceTime…), and Zoom runs its CptHost process only while you're in a meeting.
 *
 * Only meeting apps and browsers count, so dictation or a voice memo doesn't start notes. It has
 * to hold for a few seconds before it counts, so a quick mic check doesn't either.
 */

/** `again`: still in a call, but a new one: you left and rejoined. */
export type MeetingState = { active: boolean; app: string; again?: boolean };

const MEETING_APPS: [RegExp, string][] = [
  [/zoom|cpthost/i, 'Zoom'],
  [/teams/i, 'Teams'],
  [/webex|ciscocollab/i, 'Webex'],
  [/slack/i, 'Slack'],
  [/discord/i, 'Discord'],
  [/skype/i, 'Skype'],
  [/facetime|avconferenced/i, 'FaceTime'],
  [/whatsapp/i, 'WhatsApp'],
  [/goto|gotomeeting/i, 'GoTo'],
  [/ringcentral/i, 'RingCentral'],
  [/bluejeans/i, 'BlueJeans'],
  [/chrome|msedge|edge|firefox|brave|opera|vivaldi|arc|safari|webkit/i, 'your browser'],
];

const appName = (raw: string): string | null => {
  for (const [re, name] of MEETING_APPS) if (re.test(raw)) return name;
  return null;
};

const run = (cmd: string, args: string[]) =>
  new Promise<string>((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 4000, maxBuffer: 2 * 1024 * 1024 }, (_err, stdout) => resolve(String(stdout ?? '')));
  });

const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';

/** What the audio helper last saw: apps holding the microphone, and meeting window titles. */
let probe: ChildProcess | null = null;
let seen: { mic: string[]; titles: string[]; at: number } = { mic: [], titles: [], at: 0 };

function startProbe() {
  if (probe || process.platform !== 'win32') return;
  const encoded = Buffer.from(MIC_PROBE, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, TENTEY_PID: String(process.pid) },
  });
  probe = child;
  let buf = '';
  child.stdout?.on('data', (d: Buffer) => {
    buf += d.toString('utf8');
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      try {
        const j = JSON.parse(line) as { mic?: unknown; titles?: unknown };
        const list = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
        seen = { mic: list(j.mic), titles: list(j.titles), at: Date.now() };
      } catch {
        /* a partial line; the next one is complete */
      }
    }
  });
  child.on('exit', () => {
    probe = null;
    // Start it again if it stops (sleep, a crash), a little later.
    setTimeout(() => !stoppedAll && startProbe(), 10_000);
  });
}
let stoppedAll = false;
export function stopProbe() {
  stoppedAll = true;
  probe?.kill();
  probe = null;
}

/** Names a call from window titles: a Meet tab in the browser is "Google Meet". */
export function callName(titles: string[]): string | null {
  for (const t of titles) {
    if (/(^|\s)Meet\s*[-–]|Google Meet/i.test(t)) return 'Google Meet';
    if (/zoom/i.test(t)) return 'Zoom';
    if (/teams/i.test(t)) return 'Teams';
    if (/webex/i.test(t)) return 'Webex';
    if (/whereby|around\.co|gather/i.test(t)) return 'your browser';
  }
  return null;
}

let registry: { at: number; users: string[] } = { at: 0, users: [] };

/** Meeting apps using the microphone right now, on Windows. */
async function windowsMicUsers(self: string): Promise<string[]> {
  startProbe();
  const users: string[] = [];
  if (Date.now() - seen.at < 12_000) {
    for (const raw of seen.mic) {
      // Our own recording holds the microphone too; it mustn't keep the meeting "on".
      if (/^(tentey|electron)$/i.test(raw)) continue;
      const name = appName(raw);
      if (!name) continue;
      users.push(name === 'your browser' ? (callName(seen.titles) ?? name) : name);
    }
  }
  // The registry is the backstop for apps the helper can't name; asking it costs a process, so
  // it's asked every couple of seconds rather than on every check.
  if (Date.now() - registry.at > 2000) registry = { at: Date.now(), users: parseWindows(await run('reg', ['query', KEY, '/s', '/v', 'LastUsedTimeStop']), self) };
  return [...new Set([...users, ...registry.users])];
}

/** Reads `reg query` output: the meeting apps whose microphone use hasn't stopped. */
export function parseWindows(out: string, self: string): string[] {
  const users: string[] = [];
  let key = '';
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('HKEY_')) key = line.trim();
    else if (/LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/i.test(line) && key) {
      const leaf = key.slice(key.lastIndexOf('\\') + 1);
      const exe = leaf.replace(/#/g, '\\');
      // Our own recording uses the microphone too; it mustn't keep the meeting "on".
      if (self && exe.toLowerCase() === self.toLowerCase()) continue;
      if (/electron|tentey/i.test(leaf)) continue;
      const name = appName(leaf);
      if (name) users.push(name);
    }
  }
  return users;
}

/** Meeting apps in a call right now, on a Mac. */
async function macCallApps(): Promise<string[]> {
  const [assertions, procs] = await Promise.all([run('pmset', ['-g', 'assertions']), run('pgrep', ['-lx', 'CptHost'])]);
  const apps: string[] = [];
  if (procs.trim()) apps.push('Zoom');
  for (const line of assertions.split('\n')) {
    if (/WebRTC has active PeerConnections/i.test(line)) apps.push(appName(line) ?? 'your browser');
    else if (/PreventUserIdle(Display|System)Sleep/i.test(line)) {
      const name = /\(([^)]+)\)/.exec(line)?.[1] ?? line;
      const app = appName(name);
      if (app && app !== 'your browser') apps.push(app);
    }
  }
  return apps;
}

/**
 * Watches for meetings and calls `onChange` when one starts or ends. Returns a stop function.
 * A meeting starts after the microphone has been in use for `startAfter` ms and ends after it's
 * been free for `endAfter` ms (muting doesn't free it, so a muted stretch doesn't end the notes).
 * Leaving and rejoining inside that time (the microphone free for `rejoinAfter` ms, then back),
 * counts as a new call: it's reported again with `again`. (A browser call's name can change
 * with the tab in front, so a name change alone doesn't count.)
 */
export function watchMeetings(onChange: (s: MeetingState) => void, opts = { every: 600, startAfter: 1200, endAfter: 15_000, rejoinAfter: 4000 }): () => void {
  let active = false;
  let app = '';
  let since = 0;
  let quietSince = 0;
  let left = false;
  let stopped = false;
  const self = process.execPath;

  const tick = async () => {
    if (stopped) return;
    const users = process.platform === 'win32' ? await windowsMicUsers(self) : process.platform === 'darwin' ? await macCallApps() : [];
    const now = Date.now();
    // A real meeting app beats "your browser" when both are on.
    const top = users.find((u) => u !== 'your browser') ?? users[0] ?? '';
    if (top) {
      quietSince = 0;
      since ||= now;
      if (!active && now - since >= opts.startAfter) {
        active = true;
        left = false;
        app = top;
        onChange({ active, app });
      } else if (active && now - since >= opts.startAfter && left) {
        left = false;
        app = top;
        onChange({ active, app, again: true });
      }
    } else {
      since = 0;
      quietSince ||= now;
      if (active && now - quietSince >= opts.rejoinAfter) left = true;
      if (active && now - quietSince >= opts.endAfter) {
        active = false;
        onChange({ active, app });
        app = '';
      }
    }
    if (!stopped) timer = setTimeout(() => void tick(), opts.every);
  };
  let timer = setTimeout(() => void tick(), 300);
  return () => {
    stopped = true;
    clearTimeout(timer);
    stopProbe();
  };
}
