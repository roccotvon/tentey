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

## Meeting notes, automatically

Tentey takes notes of a meeting by itself, the way meeting note-takers do:

1. **It notices a meeting start.** `src/main/meetings.ts` checks every few seconds which apps are using the
   microphone. It never listens to do this. On Windows it reads the list Windows keeps under
   `CapabilityAccessManager\ConsentStore\microphone`, where an app still using the mic shows a stop time of 0. On a
   Mac it reads `pmset -g assertions` (a browser in a call holds "WebRTC has active PeerConnections") and looks for
   Zoom's in-meeting `CptHost` process. Only meeting apps and browsers count (Zoom, Teams, Meet in a browser,
   Webex, Slack, Discord, FaceTime and others). It must hold for 8 seconds, so a quick mic check doesn't start
   notes.
2. **It records in the background.** The page records the microphone plus the computer's own sound (the other
   people in the call), mixed into one track. Every 3 minutes it closes a stretch and sends it to `/api/transcribe`,
   the same endpoint the phone uses, so the meeting is mostly transcribed by the time it ends. A notification says
   it started. The tray and the sidebar show it's on, with Stop.
3. **It writes the notes when the meeting ends.** When the meeting app has let go of the mic for 20 seconds, the
   transcript goes to `/api/notes`. The note is saved to the `notes` table in the same shape the phone uses, so it
   shows on the iPhone too. The audio is never kept.

Closing the window keeps Tentey in the tray (menu bar on a Mac), so it's there for the next meeting. Quit from the
tray. In Account, under Meetings, you can switch off automatic notes and choose to open Tentey when you sign in (it
starts hidden). Notes need Tentey's AI switched on, under Privacy. `VITE_API_URL` in `.env` is the AI server (the
phone's `EXPO_PUBLIC_API_URL`). The main process calls it, so the page's content security policy stays unchanged.

## Docs: pages and sheets

Docs are saved on this computer (`src/main/docs.ts`), one JSON file each.

- **Sheets** work like Excel. The formula engine (`src/renderer/src/lib/formula.ts`) has 132 functions, among them
  lookups, SUMIFS-style conditions, dates in Excel's serial numbers, text and finance (PMT, NPV, IRR). Its tests run
  with `node --experimental-strip-types scripts/formula-test.ts`. The editor has number formats, bold, italic,
  colours, alignment, wrapping, sort, a frozen top row, find and replace, a fill handle that continues series, a
  right-click menu, function suggestions as you type, and Excel's shortcuts. **Open Excel or CSV file** reads
  `.xlsx` with its formats (`src/main/xlsxRead.ts`). Export writes `.xlsx` with formulas, formats, colours, widths
  and the frozen row (`src/main/xlsx.ts`), or CSV.
- **Pages** store each block's text as a small set of inline HTML (bold, italic, underline, strike, code, links).
  They have a selection toolbar, typed Markdown, callouts, images, tables, nested lists, block drag and undo. They
  export to PDF, Word (`src/main/docx.ts`) and Markdown.
- **Ask Tentey** (Ctrl/⌘ + J in Docs) writes pages and sheets from a request, using your meeting notes and the doc
  you have open. It goes through the same `/api/ask` endpoint as Ask: the request asks for documents marked
  `=== DOC:` or `=== SHEET:`, and `src/renderer/src/lib/docAi.ts` reads them back into blocks and cells. When work
  is split between people it writes one briefing each, and each can be opened, added to the open doc, or sent from
  your Gmail (send-only) or as a Tentey message. Nothing is sent until you press Send.
  In a page, `/` then **Ask Tentey** writes at that spot. Each doc it writes can be saved as PDF, Word or Markdown
  (pages) or Excel or CSV (sheets); **Save all** puts every one in a folder you pick, as PDFs if you asked for PDFs.
  An email attaches the doc as a file (`src/main/docFiles.ts` builds every format, for Export too).
- **Shortcuts**: Ctrl/⌘ + / (or the keyboard button) lists every shortcut for the open page or sheet.

Notes can also be written by hand (**New note** in Notes, or the pencil to edit one). They're saved to the same
`notes` table as `source: 'written'`, so they show on the iPhone too.

## Mac

Meeting notes on a Mac: the first recording asks for the microphone, and system sound asks for Screen & System Audio Recording (`NSMicrophoneUsageDescription` and `NSAudioCaptureUsageDescription` are set in `package.json`). Without the second, notes come from the microphone alone.

Everything is cross-platform. Before shipping a Mac build:

1. On a Mac, run `npm install` and then `npm run dist:mac`.
2. Sign and notarize with an Apple Developer ID. Set `CSC_LINK` / `CSC_KEY_PASSWORD` and `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` for electron-builder. Unsigned builds work locally, but Gatekeeper blocks them on other Macs.
3. Check the traffic-light buttons, ⌘ shortcuts and Keychain prompt on real hardware.

## Meetings: when notes start and stop

The watcher (`src/main/meetings.ts`) checks every 2 seconds which apps hold the microphone; a call counts after 4 seconds and ends 15 seconds after the microphone is free. By default a card asks whether to take notes; it comes up at once, and names the calendar meeting only if Google answers within a second. **Start notes by itself** (Account, or the tray) skips the card. Notes stop when the call ends, and notes started by hand stop after ten silent minutes. While recording, a pill in the corner and one in the sidebar show it, with Stop.

## Installer and code signing

`npm run dist:win` builds `release/Tentey-Setup-<version>.exe`, a short walkthrough installer (NSIS, set up under `build.nsis` in `package.json`):

1. **Welcome**, with the black Tentey panel on the left. Its button reads Install.
2. **Installing**, with the small Tentey header at the top right.
3. **Finish**, with "Run Tentey" ticked.

It installs just for the current user (no administrator prompt, no "who is this for" page) and adds desktop and Start menu shortcuts. The art lives in `build/`:

| File | What it is |
| --- | --- |
| `build/icon.png` | App icon, 1024 px rounded tile (Mac, the window and the tray) |
| `build/icon.ico` | Windows icon, 16 to 256 px, each size drawn on its own |
| `build/installerSidebar.bmp` | 164 x 314 panel on the Welcome and Finish pages (and the uninstaller's) |
| `build/installerHeader.bmp` | 150 x 57 header on the Installing page |
| `build/installer.nsh` | Page wording, the Install button, and skipping the per-user/per-machine page |

The BMPs must stay 24-bit and exactly those sizes.

**Until the installer is signed, Windows warns about it.** SmartScreen shows "Windows protected your PC" with "Unknown publisher", and people have to click **More info → Run anyway**. Signing puts a verified publisher name on the installer and the app, and the warning goes away as signed downloads build up reputation.

**Signing with Azure Artifact Signing** (formerly Trusted Signing) is the cheapest route: about US$10 a month, and individuals in the US and Canada qualify after Microsoft checks their identity. The publisher shown is the verified name on the account. Once the account and a certificate profile exist, add this to `build.win` in `package.json`:

```json
"azureSignOptions": {
  "publisherName": "<the name on your certificate, exactly>",
  "endpoint": "https://<region>.codesigning.azure.net",
  "certificateProfileName": "<certificate profile>",
  "codeSigningAccountName": "<signing account>"
}
```

and set `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` (an app registration that has the signer role on the account) before `npm run dist:win`. electron-builder installs the `TrustedSigning` PowerShell module and signs the app and the installer.

Or leave `package.json` as it is and run `npm run dist:win:signed` with the four `TENTEY_SIGN_*` values and the three `AZURE_*` values set (see `scripts/dist-signed.mjs`). It refuses to build without them and checks the result is validly signed.

**Publishing the download.** Put the signed `Tentey-Setup-<version>.exe` (with its `.blockmap` and `latest.yml`) on a GitHub Release or other HTTPS file host, and point the download button on tentey.com at it. Never upload an unsigned build: it's the unsigned file that SmartScreen flags. A new certificate starts with little reputation, so the first few hundred downloads can still show a SmartScreen note; signing is what lets that reputation build.

**The alternative is an OV or EV code-signing certificate** from a certificate authority, a few hundred dollars a year. Its key has to live on a hardware token or a cloud HSM, so you sign with `build.win.signtoolOptions` (`certificateSubjectName` or `certificateSha1`) on the machine that holds it. Use one or the other: `signtoolOptions` and `azureSignOptions` can't be combined.

The Mac build needs its own signing: an Apple Developer ID and notarization (see [Mac](#mac)).

## Layout

```
src/main/          Electron main process: window, encrypted session store, sign-in return page
src/preload/       The small API the page may use (window.tentey)
src/renderer/src/  React app: onboarding/, views/, components/, lib/
build/icon.png     App icon, rounded tile (icon.ico on Windows)
```
