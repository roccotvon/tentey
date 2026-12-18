# Google OAuth verification

Tentey asks Google for three *sensitive* scopes (none are *restricted*, so there is no paid
security assessment). Until the app is verified, people see "Google hasn't verified this app",
and at most 100 people can connect.

| Scope | Used by | What for |
| --- | --- | --- |
| `calendar.readonly` | iPhone, Windows and Mac | Show your week in Schedule, name notes after the meeting, answer "what's on tomorrow" |
| `calendar.events` | iPhone | Add an event you asked Ask for, and edit or delete events you open |
| `gmail.send` | iPhone, Windows and Mac | Send a meeting follow-up, an invite or a doc from your own address. Never reads mail |

All three go in **one** Google Cloud project (the one that has Tentey's iPhone client), and one
verification covers every client in it.

## 1. One-time setup (Google Cloud Console, as a project Owner)

1. **Use the right client type for the desktop app.** Google checks that each client matches its
   platform, and today the desktop app borrows the iPhone client. In *Google Auth Platform →
   Clients*, create an **OAuth client ID** of type **Desktop app**, named "Tentey for desktop".
   Put its ID and secret in `tentey/.env` as `VITE_GOOGLE_DESKTOP_CLIENT_ID` and
   `VITE_GOOGLE_DESKTOP_CLIENT_SECRET` (a desktop client's secret isn't truly secret: Google
   expects it inside the app). The app then signs in through a 127.0.0.1 loopback page, which is
   Google's recommended flow for desktop apps. People who connected before connect once more.
2. **Prove you own tentey.com.** Open Google Search Console with the same Google account, add the
   *Domain* property `tentey.com`, and add the TXT record it shows at your DNS host. Wait until it
   says Verified.
3. **Branding** (*Google Auth Platform → Branding*):
   - App name: `Tentey`. Logo: the 120 x 120 tile (`desktop/build/icon.png`, resized).
   - User support email and developer contact: `roccos@provarion.ai`.
   - Home page `https://tentey.com`, privacy `https://tentey.com/privacy`,
     terms `https://tentey.com/terms`. Authorized domain: `tentey.com`.
4. **Data Access**: add the three scopes above and nothing else.
5. **Audience**: click **Publish app** so it's *In production*. (While it's in *Testing*, Google
   ends every connection after 7 days and people have to connect again.)

## 2. What tentey.com must show (Google reviews it)

- The home page says what Tentey is, that it runs on iPhone, Windows and Mac, and links to the
  privacy policy. It must also offer the Windows download (today it says Windows is "Later").
- The privacy policy names each Google permission, where it's used and what for, and has the
  Limited Use paragraph (its "Google permissions" section, added Dec 16).

## 3. Submit (*Google Auth Platform → Verification Center → Prepare for verification*)

Paste these when it asks why each scope is needed:

> **calendar.readonly**: Tentey is a meeting notes app. It reads the user's calendar to show their
> week in the app's Schedule view, to name each set of meeting notes after the calendar event it
> happened during, and to answer questions the user asks about their schedule. Events are read
> on the user's device. Tentey never changes or deletes events with this scope.
>
> **calendar.events**: On iPhone, when the user asks Tentey to schedule something (for example
> "put a follow-up with Sam on Friday at 2"), Tentey creates that event and shows it under its
> reply, where the user can remove it. The user can also open an event in the app and change or
> delete it. Tentey only writes to the calendar when the user asks it to.
>
> **gmail.send**: On iPhone, Windows and Mac, after a meeting the user can email the follow-up, an
> invite or a document Tentey wrote to the people in the meeting, from their own address. Tentey composes the message in the app and
> sends it only when the user presses Send. It cannot read, list or delete any email.

Then add the demo video below and submit. Google usually answers by email in 3 to 5 working days.
Reply to its questions in the same thread.

# The demo video

Google asks for one unlisted YouTube video showing how Tentey uses each sensitive scope:

- `https://www.googleapis.com/auth/calendar.readonly` (Google Calendar, read-only)
- `https://www.googleapis.com/auth/gmail.send` (Gmail, send-only)

## Record

1. Close everything personal on screen. Set the display language to English.
2. In PowerShell, from `desktop/`, run `scripts/record-screen.ps1`. It records the whole screen to
   your Videos folder. Press **Q** in that window to stop.
3. Go through the shots below, slowly: about 3 to 4 minutes in all.

## Shots

1. **What Tentey is.** Open Tentey. Show Home, then Schedule and Notes, so it's clear it's a
   meeting notes and calendar app.
2. **Connect Google Calendar.** On Home, under *Connect your calendar and email*, click
   **Connect** next to Google Calendar. The browser opens Google's sign-in.
   - Click the address bar and scroll through it slowly so the `client_id=...` is readable.
   - Pick the account. On the consent screen, hold for a few seconds on the app name
     **Tentey** and the line *See and download any calendar you can access*. Click **Allow**.
3. **How Calendar is used.** Back in Tentey, the card shows *1 of 2*. Open **Schedule**: your
   week's events appear. Click one to show its details (time, guests, Join call). Then in **Ask**,
   type *What's on my calendar tomorrow?*. Tentey only reads events. It never changes them.
4. **Connect Gmail.** On Home, click **Connect** next to Gmail. In the browser, show the
   `client_id` again and the line *Send email on your behalf*. Click **Allow**. The Home card
   goes away.
5. **How Gmail is used.** Open a note in **Notes** and click **Email follow-up**. Send it to
   yourself. Switch to Gmail in the browser and open the email that just arrived. Tentey can
   only send. It never reads your inbox.
6. **Turning it off.** Open Account and go to *Calendar and email*. Click **Disconnect** on
   both. Then open tentey.com/privacy and scroll to the Google section.

## Upload

Upload the MP4 to YouTube as **Unlisted**. Paste the link into Google Cloud Console under
*Google Auth Platform*, then *Verification Center*, in the demo video field.
