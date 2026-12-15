# Tentey server

One small Vercel project (serverless functions, `export default { fetch }`). It keeps the API keys on the server so the app never ships them. It stores nothing of its own: team data lives in Supabase behind row-level security.

| Endpoint | What it does | Provider |
| --- | --- | --- |
| `POST /api/transcribe` | A recording (raw m4a body) → `{ text }`, and with `X-Mode: meeting` `{ text, turns: [{ speaker, text }] }` (who spoke when) | xAI Grok STT (`grok-voice-transcribe-2.0`) |
| `POST /api/notes` | A transcript → one note: `{ title, emoji, kind, summary, bullets, todos, people, remember, followups }`. Long transcripts are split into parts and merged | Claude |
| `POST /api/day` | A day's notes + calendar → `{ headline, bullets, todos }` | Claude |
| `POST /api/ask` | A question + history + the user's notes/calendar/memories → `{ answer, cites }`. `Accept: text/event-stream` streams it | Claude |
| `POST /api/agent` | `{ teamId, messageId, about?, timezone? }`: the agent @-called in a team thread reads it and posts its reply (and an emoji reaction) | Claude |
| `POST /api/notify` | `{ teamId, messageId }`: pushes a teammate's new message to the rest of the team | Expo push |
| `GET /api/health` | `{ ok, model, configured: { supabase, xai, anthropic, revenuecat } }` (booleans only). No session | none |

Every POST needs `Authorization: Bearer <Supabase access token>` (checked against `SUPABASE_URL/auth/v1/user`; anonymous sessions are refused) and an active RevenueCat `pro` entitlement (a trial counts). Answers: 401 no session, 402 `{ code: 'paywall' }` no subscription, 503 `{ code: 'retry' }` RevenueCat unreachable, 429 over the per-user rate limit, 413 too large, 400 invalid body, 422 `{ code: 'refused' }` Claude declined, 502 the model call failed.

All text work goes through `lib/brain.ts`: one model (Claude Opus 5.5, `claude-opus-5-5`, via `@anthropic-ai/sdk`), structured outputs from Zod schemas, cached system prompts, adaptive thinking with per-task effort, and server-side refusal fallback (`fallbacks: "default"`). Recordings go only to xAI; transcripts and notes only to Anthropic.

## Request shapes

```ts
// /api/transcribe: body = the audio bytes
//   Content-Type: audio/m4a   X-Mode: meeting   X-Hint: encodeURIComponent("Priya, budget sync, ...")
//   (multipart `file` / `prompt` / `mode` also accepted). Max 4 MB.

// /api/notes (body ≤ 450k chars, transcript ≤ 400k)
{ transcript: string, startedAt: string, endedAt: string, timezone: string,
  events?: { title: string, start: string, end: string, attendees?: string[] }[], name?: string }
// → { title, emoji, kind: 'meeting'|'class'|'convo'|'thought'|'call'|'other', summary,
//     bullets: string[], todos: { text: string, due?: string }[], people: string[],
//     remember: string[], followups: string[] }
// due is "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" in the user's local time.

// /api/day
{ date: 'YYYY-MM-DD', timezone: string,
  notes: { id, title, summary, bullets: string[], startedAt }[], events: { title, start, end }[] }
// → { headline: string, bullets: string[] (≤ 6), todos: string[] }

// /api/ask (body ≤ 1.5M chars)
{ question: string, now: string, timezone: string,
  history: { role: 'user'|'assistant', text: string }[],   // last 12 used
  context: { notes: { id, title, summary, bullets, startedAt }[],
             events: { title, start, end, location? }[], memories: string[] } }
// → { answer: string, cites: string[] }   (cites are note ids from context.notes)
```

`/api/ask` with `Accept: text/event-stream` answers with SSE `data:` lines:
`{"type":"delta","text":"..."}` (append), `{"type":"reset"}` (rare: clear and start over), then `{"type":"done","answer":"...","cites":[...]}` (the final text; show this) or `{"type":"error","error":"...","code":"..."}`.

## Environment

| Variable | Needed for | Default |
| --- | --- | --- |
| `SUPABASE_URL` | all POSTs (session check) | none, required (your project's URL) |
| `SUPABASE_SERVICE_ROLE_KEY` | team agents, push, texting (server-side reads and writes) | none, required for Teams |
| `EXPO_ACCESS_TOKEN` | push, only if the Expo project has enhanced push security on | none |
| `SUPABASE_PUBLISHABLE_KEY` | all POSTs (session check) | none, required |
| `XAI_API_KEY` | transcribe | none, required |
| `XAI_TRANSCRIBE_MODEL` | transcribe | `grok-voice-transcribe-2.0` |
| `ANTHROPIC_API_KEY` | notes, day, ask | none, required |
| `BRAIN_MODEL` | notes, day, ask | `claude-opus-5-5` |
| `BRAIN_FALLBACKS` | `off` drops the server-side refusal fallback | on |
| `REVENUECAT_SECRET_KEY` | the `pro` entitlement check (v1 secret key) | none: if missing, subscriptions are NOT checked (logged loudly) |
| `PAID_BYPASS_USER_IDS` | comma list of Supabase user ids treated as paying (testers) | none |
| `RATE_LIMIT_PER_MINUTE` | overrides every endpoint's per-user limit | transcribe 20, notes 6, day 10, ask 20 |
| `ALLOWED_ORIGINS` | CORS / foreign-origin refusal | `*` (comma list) |
| `REQUIRE_AUTH=false` | local dev only: skips session + subscription checks (ignored when `VERCEL_ENV=production`) | checks on |

## Deploy

```bash
cd server
npm install
npx vercel link
npx vercel env add SUPABASE_URL production
npx vercel env add SUPABASE_PUBLISHABLE_KEY production
npx vercel env add SUPABASE_SERVICE_ROLE_KEY production --sensitive
npx vercel env add XAI_API_KEY production --sensitive
npx vercel env add ANTHROPIC_API_KEY production --sensitive
npx vercel env add REVENUECAT_SECRET_KEY production --sensitive
npx vercel            # preview
npx vercel --prod     # production
```

Then set the app's API base URL to the deployment (no trailing slash). Function time limits are in each file's `export const config = { maxDuration }` (transcribe 60 s, notes 300 s, day 60 s, ask 120 s).

## Cost and abuse

- Put spending limits on the xAI and Anthropic accounts.
- Add a Vercel Firewall rate-limit rule on `/api/*` (per IP). The in-memory per-user limits are per warm instance only.

## Check it

```bash
npx tsc --noEmit -p .
```
