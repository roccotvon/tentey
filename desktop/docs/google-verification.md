# Google OAuth verification: the demo video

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
