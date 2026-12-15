# Sending email from Gmail and Outlook

Tentey sends follow-ups and meeting invites from the user's own address. It asks for **send-only**
permission and nothing else, so it can never read anyone's inbox:

| Provider | Scopes | What they allow |
| --- | --- | --- |
| Google | `openid`, `email`, `https://www.googleapis.com/auth/gmail.send` | Send mail as the user. No reading, no drafts, no labels. |
| Microsoft | `openid`, `email`, `offline_access`, `Mail.Send` | Send mail as the user. No reading. |

Sign-in runs on the phone with OAuth + PKCE (no client secret). Tokens are kept in the iPhone
keychain (`expo-secure-store`) and mail goes straight from the phone to Google or Microsoft. The
Tentey server never sees tokens or mail. See `src/services/mail.ts`.

Calendar invites go along as a standard iCalendar `METHOD:REQUEST` attachment, so recipients get
Accept / Decline in Gmail, Outlook and Apple Mail without Tentey needing calendar scopes. The
event is also added to the sender's own iPhone calendar.

## 1. Google (Gmail)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project called **Tentey**.
2. **APIs & Services › Library**: enable the **Gmail API**.
3. **OAuth consent screen** (Google Auth Platform › Branding):
   - App name **Tentey**, support email, the tent logo (`site/icon.png`, 120x120 is fine).
   - App home page `https://tentey.com`, privacy policy `https://tentey.com/privacy`, terms `https://tentey.com/terms`.
   - Authorized domain `tentey.com` (verify it in Google Search Console with a DNS TXT record).
   - Audience: **External**.
4. **Data access**: add the scopes `openid`, `.../auth/userinfo.email` and `.../auth/gmail.send`.
5. **Clients › Create client › iOS**, bundle ID `xyz.tentey.app`. Copy the client ID into
   `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (it's public, not a secret). `app.config.ts` turns it into the
   redirect URL scheme automatically; rebuild the app after setting it.
6. Until Google verifies the app, add yourself and testers under **Audience › Test users** (up to 100).
   They'll see an "unverified app" screen they can click through.

### Getting verified (gmail.send is a *sensitive* scope)

`gmail.send` is sensitive, not restricted, so Google verifies the app **without** a paid CASA
security assessment. Submit from **Verification Center** once these are true:

- [ ] `tentey.com` is verified in Search Console and is the authorized domain.
- [ ] The home page explains what Tentey does and links to the privacy policy (it does).
- [ ] The privacy policy says what Google data is used for, and includes the Limited Use
      statement (it does: "Gmail and Outlook" section of `site/privacy/index.html`).
- [ ] App name and logo on the consent screen match the app and the site.
- [ ] **Scope justification** (paste this):
      > Tentey is a meeting note taker. After a meeting, the user taps "Email follow-up" to send
      > the recap, action items and an optional calendar invite to the people they met with, from
      > their own Gmail address. We request gmail.send only, the narrowest scope that lets the user
      > send mail they wrote and approved. Tentey never reads, lists or modifies the user's mail.
      > The OAuth token stays on the user's iPhone and mail is sent directly from the device to the
      > Gmail API; our servers never receive Google user data.
- [ ] **Demo video** (unlisted YouTube, 1 to 3 minutes, in English), showing:
      1. The consent screen with the app name and the gmail.send scope, and the client ID visible
         in the URL bar or noted in the video description.
      2. Opening a meeting note, tapping **Email follow-up**, reviewing the draft, tapping
         **Send from Gmail**.
      3. The email arriving in the recipient's inbox (and the invite, if used).
      4. Settings › Email › Disconnect.

Review usually takes a few days to a few weeks. Google emails the project owners with questions.

## 2. Microsoft (Outlook, Microsoft 365)

1. In [Microsoft Entra admin center](https://entra.microsoft.com/) › **App registrations** › New registration:
   - Name **Tentey**.
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
   - Redirect URI: platform **Public client/native (mobile & desktop)**, `tentey://oauth/microsoft`.
2. **API permissions**: Microsoft Graph › Delegated › `Mail.Send`, `openid`, `email`, `offline_access`.
   These are user-consentable, so no admin consent is needed for most people. (A company can still
   require admin approval in its own tenant.)
3. **Authentication**: allow public client flows = Yes.
4. Copy the **Application (client) ID** into `EXPO_PUBLIC_MICROSOFT_CLIENT_ID`.
5. **Branding & properties**: add the home page, terms and privacy URLs and the logo.
6. **Publisher verification** (removes the "unverified" label on the consent screen): link a
   verified Microsoft AI Cloud Partner Program (MPN) ID to the registration. The domain in the
   publisher's email must match a verified domain.

## 3. Testing

- Set both client IDs in `.env`, then make a development build (`npx expo run:ios` or
  `eas build --profile development`). OAuth redirects don't work in Expo Go.
- Settings › Email › Connect Gmail / Connect Outlook.
- Open a recorded note › **Send it out** › **Email follow-up**. Send it to yourself first.
