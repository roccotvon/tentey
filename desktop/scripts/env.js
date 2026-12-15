#!/usr/bin/env node
/**
 * Reads desktop/.env (same names as the repo's .env.example) and writes src/env.generated.ts,
 * which the app imports. Only the public client values are copied: the Supabase URL and its
 * publishable key. The generated file is gitignored, like .env itself.
 *
 * Runs before `npm start`, `npm run windows` and `npm run macos`.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const outPath = path.join(root, 'src', 'env.generated.ts');

const PUBLIC = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_KEY'];

function parse(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const values = fs.existsSync(envPath)
  ? parse(fs.readFileSync(envPath, 'utf8'))
  : {};
const missing = PUBLIC.filter(k => !values[k] && !process.env[k]);

const body =
  '// Written by scripts/env.js from desktop/.env. Do not edit, do not commit.\n' +
  'export const env = {\n' +
  `  supabaseUrl: ${JSON.stringify(
    values.EXPO_PUBLIC_SUPABASE_URL ||
      process.env.EXPO_PUBLIC_SUPABASE_URL ||
      '',
  )},\n` +
  `  supabaseKey: ${JSON.stringify(
    values.EXPO_PUBLIC_SUPABASE_KEY ||
      process.env.EXPO_PUBLIC_SUPABASE_KEY ||
      '',
  )},\n` +
  '};\n';

const previous = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
if (previous !== body) fs.writeFileSync(outPath, body);

if (missing.length) {
  console.warn(
    `[env] ${missing.join(
      ', ',
    )} not set in desktop/.env. Sign-in will say so until it is.`,
  );
} else {
  console.log('[env] Supabase settings loaded from desktop/.env');
}
