<p align="center">
  <a href="https://tentey.com"><img src=".github/assets/logo.svg" width="88" alt="Tentey" /></a>
</p>

<h1 align="center">Tentey</h1>

<p align="center">
  <b>The open-source hub for every meeting.</b><br />
  Record it with your phone in your pocket. Get the action items. Send the follow-up in one tap.<br />
  Then talk it through with your team, and call AI agents into the chat.
</p>

<p align="center">
  <a href="https://tentey.com">Website</a> ·
  <a href="#run-it-yourself">Self-host</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/roccotvon/tentey/issues">Issues</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-111110?style=flat-square" /></a>
  <img alt="iOS" src="https://img.shields.io/badge/platform-iPhone%20%7C%20iPad-111110?style=flat-square" />
  <img alt="Expo SDK 58" src="https://img.shields.io/badge/Expo-SDK%2058-111110?style=flat-square" />
  <img alt="MCP" src="https://img.shields.io/badge/MCP-server-111110?style=flat-square" />
  <a href="https://github.com/roccotvon/tentey/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/roccotvon/tentey?style=flat-square&color=111110" /></a>
</p>

---

## Why Tentey

After a meeting, the work is always the same: remember what was said, write it up, email the follow-up, book the next one, and catch the team up. That's four apps and twenty minutes, every time.

Tentey does it in one. It's a meeting recorder, a team chat and an email sender that all share the same notes, with agents that have read every one of them. It's free, it's MIT licensed, and you can run the whole thing yourself.

## What it does

| Feature | |
| --- | --- |
| **Records in your pocket** | Tap once and put your phone away. Recording continues with the screen locked or in another app. Speaker labels, real names from your calendar. |
| **Action items, instantly** | When the meeting ends, Home shows who owes what by when, with one button to send it out. |
| **One-tap follow-ups** | Tentey writes the follow-up from the note and sends it from **your own Gmail or Outlook**, with a calendar invite for the next meeting. Send-only permission: it can never read your inbox. |
| **Team chats around notes** | Make a team, invite people with a `tentey.com` link, drop meeting notes into the thread as docs, discuss. |
| **Agents in the chat** | `@tentey` answers from the team's notes, `@recap` catches everyone up, `@draft` writes the email. |
| **Your calendars** | iCloud, Google and Outlook calendars on the iPhone: notes are named after the meeting, reminders before it starts. |
| **MCP server** | A private link lets Claude (or any MCP client) search your notes and open action items. Read-only. |
| **Private by default** | Postgres row-level security, Face ID lock, audio deleted after the note is written, OAuth tokens kept in the iPhone keychain. |

> Ask it like a person too: "what did I promise Jack?", "prep me for the Atlas call". Every answer cites the note it came from.

## How it works

```
 iPhone (Expo)                        Server (Vercel)                 Database (Postgres)
 ─────────────                        ───────────────                 ───────────────────
 record in background ── audio ──►    /api/transcribe  (xAI)
 note screen          ◄── note ──     /api/notes       (Claude)       notes (RLS)
 team thread ── @agent ──────────►    /api/agent       (Claude) ───►  team_messages (realtime)
 compose  ── draft ──────────────►    /api/email       (Claude)
   └── send ──► Gmail API / Microsoft Graph   (directly from the phone, send-only)
 Claude Desktop ─────── MCP ─────►    /api/mcp         (read-only)
```

| Part | Stack |
| --- | --- |
| App (`src/`) | Expo SDK 58, React Native 0.88, Expo Router, zustand, Reanimated, expo-audio |
| Server (`server/`) | Vercel Functions (Node), Anthropic Claude for notes, answers and agents, xAI for speech-to-text |
| Database (`supabase/`) | Postgres with row-level security, realtime and auth (Apple, Google, email). Runs on [Supabase](https://supabase.com), hosted or self-hosted |
| Site (`site/`) | Static HTML/CSS for tentey.com |

## Run it yourself

You need a Supabase project (the free tier works, or [self-host it](https://supabase.com/docs/guides/self-hosting)), a Vercel account, an Anthropic API key and an xAI API key. Keys go in environment variables only: never commit them.

**1. Database.** Run [`supabase/schema.sql`](supabase/schema.sql) once in the SQL Editor, deploy the account-deletion function with `npx supabase functions deploy delete-account`, and enable the sign-in providers you want.

**2. Server.** Deploy `server/` to Vercel and set:

```bash
ANTHROPIC_API_KEY=        # notes, answers, agents
XAI_API_KEY=              # transcription
SUPABASE_URL=
SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SERVICE_ROLE_KEY=
# optional: texting Tentey over iMessage
SENDBLUE_API_KEY_ID= SENDBLUE_API_SECRET_KEY= SENDBLUE_FROM_NUMBER= SENDBLUE_WEBHOOK_TOKEN=
```

**3. App.**

```bash
git clone https://github.com/roccotvon/tentey
cd tentey && npm install
cp .env.example .env      # your database URL and public key, your server URL
npx expo start
```

Background recording, Face ID, calendars and email sign-in need a development build on an iPhone: `npx expo run:ios` or `npx eas-cli@latest build --profile development`.

**4. Email (optional).** Create a Google iOS OAuth client and a Microsoft Entra app, then set `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` and `EXPO_PUBLIC_MICROSOFT_CLIENT_ID`. Step-by-step, including Google verification: [docs/email.md](docs/email.md).

## Roadmap

- [x] Background meeting recording with speaker labels
- [x] Action items and one-tap follow-up email (Gmail, Outlook) with calendar invites
- [x] Team chats, invite links, shared note docs
- [x] Agents in team chats: `@tentey`, `@recap`, `@draft`
- [x] MCP server for Claude
- [x] One note from two recordings of the same meeting, with disagreements called out
- [x] Every calendar on the phone; Tentey picks which one a new event goes on
- [x] Pinned messages with their own reply threads
- [x] iPad
- [ ] Shared team schedules: see when everyone's free and prep for the in-person meeting
- [ ] Mac app that records online meetings in the background, no bot joining the call
- [ ] Apple Watch
- [ ] Windows (Microsoft Store)
- [ ] Android (Google Play)
- [ ] Custom agents per team

Vote on [issues](https://github.com/roccotvon/tentey/issues), or open one.

## Contributing

PRs welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md); the short version is `npm run typecheck && npm run lint` before you open one.

## Security

Found a vulnerability? Please email roccos@provarion.ai instead of opening a public issue. See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Use it, fork it, ship it.

<p align="center"><a href="https://star-history.com/#roccotvon/tentey&Date"><img src="https://api.star-history.com/svg?repos=roccotvon/tentey&type=Date" width="560" alt="Star history" /></a></p>
