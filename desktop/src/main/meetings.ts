import { execFile } from 'node:child_process';

/**
 * Notices when a meeting starts and ends, the way meeting note-takers do: by watching which apps
 * are using the microphone, never by listening.
 *
 * - Windows records every app that's using the microphone under CapabilityAccessManager in the
 *   registry; an entry whose LastUsedTimeStop is 0 is using it right now.
 * - On a Mac, apps in a call hold a power assertion (Chrome's "WebRTC has active PeerConnections",
 *   Zoom, Teams, FaceTime…), and Zoom runs its CptHost process only while you're in a meeting.
 *
 * Only meeting apps and browsers count, so dictation or a voice memo doesn't start notes. It has
 * to hold for a few seconds before it counts, so a quick mic check doesn't either.
 */

export type MeetingState = { active: boolean; app: string };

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

/** Meeting apps using the microphone right now, on Windows. */
async function windowsMicUsers(self: string): Promise<string[]> {
  return parseWindows(await run('reg', ['query', KEY, '/s', '/v', 'LastUsedTimeStop']), self);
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
 */
export function watchMeetings(onChange: (s: MeetingState) => void, opts = { every: 4000, startAfter: 8000, endAfter: 20_000 }): () => void {
  let active = false;
  let app = '';
  let since = 0;
  let quietSince = 0;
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
        app = top;
        onChange({ active, app });
      }
    } else {
      since = 0;
      quietSince ||= now;
      if (active && now - quietSince >= opts.endAfter) {
        active = false;
        onChange({ active, app });
        app = '';
      }
    }
    if (!stopped) timer = setTimeout(() => void tick(), opts.every);
  };
  let timer = setTimeout(() => void tick(), 1500);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
