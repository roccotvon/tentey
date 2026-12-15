# Contributing to Tentey

Thanks for helping. Tentey is small on purpose, so the bar is: simple, fast, and private.

## Setup

```bash
npm install
cp .env.example .env
npx expo start            # the app
cd server && npm install  # the server (deploy with Vercel, or run with `vercel dev`)
```

Recording, Face ID, calendars and email sign-in only work in a development build on an iPhone (`npx expo run:ios`).

## Before you open a pull request

- `npm run typecheck` and `npm run lint` pass (and `npx tsc --noEmit -p server` for server changes).
- Schema changes go in `supabase/schema.sql` (for new installs) and in a dated file in `supabase/upgrades/` (for existing ones), with row-level security on every new table.
- Never commit keys. `.env` is ignored; add new settings to `.env.example` with an empty value.
- Keep the design: light, monochrome, icons with bold text, no emoji in the app.
- Expo changes fast. Check the versioned docs for SDK 58 rather than memory (see `AGENTS.md`).

## Good first issues

Look for the [`good first issue`](https://github.com/roccotvon/tentey/labels/good%20first%20issue) label, or pick something from the roadmap in the README and open an issue first so we can agree on the shape.
