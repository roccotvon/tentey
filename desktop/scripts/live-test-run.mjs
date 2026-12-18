// Bundles scripts/live-test.ts (it imports the app's TypeScript) and runs it: node scripts/live-test-run.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'rolldown';

const out = join(mkdtempSync(join(tmpdir(), 'tentey-live-')), 'live-test.mjs');
await build({ input: 'scripts/live-test.ts', platform: 'node', output: { file: out, format: 'esm' }, logLevel: 'warn' });
const r = spawnSync(process.execPath, [out], { stdio: 'inherit' });
process.exit(r.status ?? 1);
