# Tentey for Windows and Mac

The desktop app for Tentey, built with Electron, Vite and React the same way as Tobey Teams. It uses the same Supabase account as the iPhone app.

- **Sign in** with Google, Microsoft, GitHub or an emailed six-digit code.
- **Your session stays encrypted** on your computer: Windows encrypts it to your Windows account, and on a Mac it's kept in the Keychain (Electron `safeStorage`). Signing out deletes it.
- **First-run setup** shows one screen per question: your name, a username, your team (create one, join with an invite, or skip), AI consent and keyboard shortcuts. Anything you already set up on your phone is skipped.
- **The app** has a sidebar with Home, Chats, Docs, Notes, Ask and Schedule. Ctrl/⌘ + K searches, and Ctrl/⌘ + 1–6 jumps to a pane.

## Run it

Requires Node 20 or later.

```bash
cd desktop
npm install
cp .env.example .env      # then fill in the two values (see below)
npm run dev               # opens the app with live reload
```

`.env` takes the same public Supabase URL and publishable key as the phone app's `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_KEY`, under the names `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY`. It is gitignored; never commit it.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app with live reload |
| `npm run build` | Builds to `out/` |
| `npm start` | Runs the built app |
| `npm run typecheck` | Type-checks the main process and the page |
| `npm run dist:win` | Builds the Windows installer (NSIS) into `release/` |
| `npm run dist:mac` | Builds the Mac `.dmg` and `.zip` into `release/` (on a Mac) |

## Signing in with Google, Microsoft and GitHub

Sign-in happens in your browser (Google and Microsoft don't allow it inside an app window). The flow:

1. The app starts a small page on your own computer at `http://127.0.0.1:47824/auth/callback` (`src/main/auth-callback.ts`).
2. It opens Supabase's sign-in address for that provider in the browser. The app keeps a PKCE secret.
3. When you finish, Supabase sends the browser back to that local page with a one-time code.
4. The app exchanges the code for a session using its secret, so the code is useless to anything else.

The Supabase project needs:

- **Authentication → URL Configuration → Redirect URLs:** `http://127.0.0.1:47824/auth/callback` must be allowed. It is today.
- **Authentication → Providers:** Google, Azure (Microsoft) and GitHub must be on. They are today.
- **Each provider's own OAuth app** must allow Supabase's callback, `https://<project-ref>.supabase.co/auth/v1/callback`. For Google, that's the **Web application** client in Google Cloud Console (APIs & Services → Credentials → Authorized redirect URIs). Supabase's Google provider must list that web client's ID first. An iOS client ID can't be used for browser sign-in.

## Mac

Everything is cross-platform. Before shipping a Mac build:

1. On a Mac, run `npm install` and then `npm run dist:mac`.
2. Sign and notarize with an Apple Developer ID. Set `CSC_LINK` / `CSC_KEY_PASSWORD` and `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` for electron-builder. Unsigned builds work locally, but Gatekeeper blocks them on other Macs.
3. Check the traffic-light buttons, ⌘ shortcuts and Keychain prompt on real hardware.

## Layout

```
src/main/          Electron main process: window, encrypted session store, sign-in return page
src/preload/       The small API the page may use (window.tentey)
src/renderer/src/  React app: onboarding/, views/, components/, lib/
build/icon.png     App icon (same as the phone app)
```
