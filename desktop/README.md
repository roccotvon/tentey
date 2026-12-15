# Tentey for Mac and Windows

Native desktop apps for Tentey, built with React Native for Windows and React Native for macOS.
They are real native apps (WinAppSDK on Windows, AppKit on macOS), not a web page in a window.

What's here today:

- A calm shell: a sidebar with Home, Chats, Docs, Notes, Ask and Schedule. Switching fades the
  pane in place; nothing slides or jumps.
- Ctrl+K (Windows) or Cmd+K (Mac) opens a search box. For now it finds places in the app.
  Ctrl/Cmd+1 to 6 jump straight to a pane. Esc closes search.
- Sign in with a one-time code emailed by Supabase, the same code the phone app uses.
- The session lives in the Windows Credential Locker or the Mac Keychain, never in a plain file.
- Tentey's look: light monochrome, Geist for text, Instrument Serif for page titles, black as
  the accent.

The panes other than Sign in are placeholders.

## Versions

| Package              | Version |
| -------------------- | ------- |
| react-native         | 0.83.10 |
| react-native-windows | 0.83.3  |
| react-native-macos   | 0.83.2  |
| react                | 19.2.0  |

React Native for Windows is at 0.85, but React Native for macOS stops at 0.83, so 0.83 is the
newest version both support. `desktop/` has its own `package.json` and `node_modules`; it does
not share anything with the phone app (which is on React Native 0.88). Metro is set to never
look in the repo root's `node_modules`.

## Layout

```
desktop/
  index.js                  entry; registers src/App
  src/                      the app (TypeScript)
    App.tsx                 window: sidebar, fading panes, keyboard shortcuts
    components/             Sidebar, SearchBox, Fade, Button, Field
    panes/                  SignInPane, PlaceholderPane
    lib/supabase.ts         Supabase client, email code sign-in
    theme.ts                colours, spacing, fonts (copied from the phone app's tokens)
  modules/tentey-native/    Tentey's own native code
    index.ts                session store (JS side; splits values into small pieces)
    windows/                TenteySecureStore.h: Credential Locker (PasswordVault), C++/WinRT
    macos/                  TenteySecureStore.m: Keychain, and registers the fonts
    fonts/                  Geist 400/500/600 and Instrument Serif (SIL Open Font License)
  windows/                  Visual Studio solution (Tentey.sln): app + MSIX packaging project
  macos/                    Xcode project (Tentey.xcodeproj) and Podfile
  scripts/env.js            writes src/env.generated.ts from .env
```

Shared code will move into a `packages/core` workspace package later. Until then the desktop
app keeps its own small copies (the colours in `src/theme.ts`, the sign-in calls in
`src/lib/supabase.ts`).

## Settings (.env)

The app needs the Supabase project URL and publishable key. They are public client values (the
phone app ships them too), but like the phone app's `.env` they stay out of git.

```powershell
cd desktop
Copy-Item .env.example .env
```

Fill in `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_KEY` with the same values as the
repo root's `.env`. `npm install`, `npm start`, `npm run windows` and `npm run macos` turn them
into `src/env.generated.ts` (also gitignored). Without them the Sign in pane says so.

## Windows

### What the PC needs

React Native for Windows 0.83 checks for these (its own list, from
`node_modules/react-native-windows/scripts/rnw-dependencies.ps1`):

- Windows 10 1809 (10.0.17763) or later, 16 GB of memory, 15 GB free.
- **Developer Mode** on (Settings > System > For developers).
- **Long paths** enabled (`LongPathsEnabled = 1` under
  `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem`).
- **Visual Studio 2026**, version 18.6.1 or later, with:
  - Workloads: **Desktop development with C++** (`Microsoft.VisualStudio.Workload.NativeDesktop`),
    **.NET desktop development** (`Microsoft.VisualStudio.Workload.ManagedDesktop`),
    **WinUI / Universal Windows Platform development** (`Microsoft.VisualStudio.Workload.Universal`).
  - Components: `Microsoft.Component.MSBuild`, `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`
    (`.ARM64` on an ARM PC), `Microsoft.VisualStudio.ComponentGroup.UWP.Support`,
    `Microsoft.VisualStudio.ComponentGroup.NativeDesktop.Core`,
    `Microsoft.VisualStudio.ComponentGroup.UWP.VC`,
    `Microsoft.VisualStudio.Component.Windows11SDK.22621` (Windows 11 SDK 10.0.22621).
  - The project builds with the v145 toolset that comes with Visual Studio 2026.
- **.NET SDK 10**.
- **PowerShell 7** (`pwsh.exe` on the PATH). The Windows CLI will not load without it.
- Node.js 22 or later. Yarn is on the script's list but this project uses npm.

To check, from `desktop/` after `npm install` (reports only, installs nothing):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File node_modules\react-native-windows\scripts\rnw-dependencies.ps1 -NoPrompt
```

To install what is missing, run the same script with `-Install` in an **elevated** PowerShell
(it uses winget and the Visual Studio installer, and turns on Developer Mode and long paths),
then install PowerShell 7:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File node_modules\react-native-windows\scripts\rnw-dependencies.ps1 -Install
```

```powershell
winget install --id Microsoft.PowerShell --source winget
```

Open a new terminal afterwards so `pwsh` and `dotnet` are on the PATH.

### Run it

```powershell
cd desktop
npm install
npm run windows
```

`npm run windows` writes the env file and runs `npx react-native run-windows`: it starts Metro,
builds `windows/Tentey.sln` (Debug, x64), deploys the app and opens it. The first build takes a
while (it restores the React Native for Windows NuGet packages). Metro uses port 8081, so stop
anything else using it first (another Expo or React Native dev server).

You can also open `windows\Tentey.sln` in Visual Studio, pick **Debug** and **x64**, set
**Tentey.Package** as the startup project, run `npm start` in `desktop/`, and press F5.

### Release build and MSIX

A Release build embeds the JavaScript bundle, so it runs without Metro:

```powershell
npx react-native run-windows --release --arch x64
```

To make an installable MSIX:

1. Make a signing certificate whose subject matches the `Publisher` in
   `windows/Tentey.Package/Package.appxmanifest` (`CN=Tentey`). For testing, a self-signed one:

   ```powershell
   $cert = New-SelfSignedCertificate -Type Custom -Subject "CN=Tentey" -KeyUsage DigitalSignature -FriendlyName "Tentey (test signing)" -CertStoreLocation "Cert:\CurrentUser\My" -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
   ```

   ```powershell
   $pw = Read-Host -AsSecureString "Password for the .pfx"; Export-PfxCertificate -Cert $cert -FilePath "$env:USERPROFILE\TenteyTest.pfx" -Password $pw
   ```

   For release, use a code-signing certificate from a trusted authority (or let the Microsoft
   Store sign it) and set `Publisher` to its exact subject.

2. Build the package, either in Visual Studio (right-click **Tentey.Package** > **Publish** >
   **Create App Packages...**, choose **Sideloading**, x64, Release), or from a
   **Developer PowerShell for VS 2026** in `desktop/`:

   ```powershell
   msbuild windows\Tentey.sln /restore /p:Configuration=Release /p:Platform=x64 /p:AppxBundle=Never /p:UapAppxPackageBuildMode=SideloadOnly /p:AppxPackageDir=windows\AppPackages\ /p:AppxPackageSigningEnabled=true /p:PackageCertificateKeyFile=$env:USERPROFILE\TenteyTest.pfx /p:PackageCertificatePassword=<the password>
   ```

   The `.msix` lands in `windows\AppPackages\` (gitignored).

3. To install a test-signed package, first trust the certificate once (elevated PowerShell:
   `Import-PfxCertificate -FilePath $env:USERPROFILE\TenteyTest.pfx -CertStoreLocation Cert:\LocalMachine\TrustedPeople -Password $pw`), then double-click the `.msix`.

Bump `Version` in `Package.appxmanifest` for each release.

Fonts on Windows: React Native for Windows draws text with DirectWrite's system font list, so
the package declares Geist and Instrument Serif as `windows.sharedFonts` in
`Package.appxmanifest`. They are available while Tentey is installed. Without them Windows falls
back to Segoe UI.

## Mac

### What the Mac needs

- macOS 14 or later (the app's deployment target is 14.0).
- Xcode (current release) with its command line tools: `xcode-select --install`.
- Node.js 22 or later.
- CocoaPods. Either `sudo gem install cocoapods`, or with Bundler from `desktop/`:
  `bundle install` and then use `bundle exec pod` below.
- An Apple Developer account in Xcode (Xcode > Settings > Accounts) to sign with your team.

### Build and run

```bash
cd desktop
npm install
cp .env.example .env    # then fill in the two values (or copy desktop/.env across)
cd macos
pod install             # or: bundle exec pod install
cd ..
npm run macos
```

`npm run macos` writes the env file, starts Metro and builds and launches the `Tentey-macOS`
scheme. To use Xcode instead:

1. `npm start` in `desktop/` (Metro, keep it running).
2. `open macos/Tentey.xcworkspace` (the workspace, not the .xcodeproj).
3. Select the **Tentey-macOS** scheme and **My Mac**.
4. Target **Tentey-macOS** > **Signing & Capabilities**: tick **Automatically manage signing**
   and pick your **Team**. The bundle identifier is `xyz.tentey.desktop`.
5. Press Run (Cmd+R).

Signing with your team matters for the session store: with a team the app uses the data
protection keychain; an unsigned "Sign to Run Locally" build falls back to the login keychain
and macOS may ask for permission to use it.

The Podfile builds the old architecture unless you set `RCT_NEW_ARCH_ENABLED=1`. To try the new
architecture: `RCT_NEW_ARCH_ENABLED=1 pod install` (and again whenever you run `pod install`).

### Release

1. In Xcode, **Product > Archive**. It builds Release with the JavaScript bundle inside the app.
2. In the Organizer, **Distribute App**:
   - **Direct Distribution** (Developer ID, notarized) for a download from tentey.com, or
   - **App Store Connect** for the Mac App Store.
3. Before a Mac App Store build, turn on the App Sandbox: target > **Build Settings** >
   **Code Signing Entitlements** = `Tentey-macOS/Tentey.entitlements` (sandbox, outgoing
   network). It is not switched on yet so tonight's first build stays simple.

## Checks

```powershell
cd desktop
npm run typecheck
npm run lint
```

`desktop/` is excluded from the phone app's `tsconfig.json` and ESLint config, and has its own
`eslint.config.js` so the two never mix.

## How sign-in works

1. Email: `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })`
   (same call as the phone app).
2. Code: `supabase.auth.verifyOtp({ email, token, type: 'email' })`.
3. Supabase Auth stores the session through `modules/tentey-native` (`storageKey`
   `tentey.session`). The store splits it into 1,000-character pieces under the service
   `xyz.tentey.desktop`: Credential Locker entries on Windows, Keychain generic passwords on the
   Mac. Signing out removes them.
