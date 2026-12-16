// Builds the Windows installer signed with Azure Artifact Signing, for the download on tentey.com.
// Unsigned installers make Windows say "Unknown publisher" and SmartScreen warn people off, so this
// refuses to build without the signing details instead of quietly making an unsigned one.
//
// Needs, as environment variables (never committed):
//   TENTEY_SIGN_ENDPOINT   e.g. https://eus.codesigning.azure.net (your account's region)
//   TENTEY_SIGN_ACCOUNT    the Artifact Signing account name
//   TENTEY_SIGN_PROFILE    the certificate profile name (Public Trust)
//   TENTEY_SIGN_PUBLISHER  the publisher name exactly as on the certificate
//   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET  an app registration with the
//                          "Artifact Signing Certificate Profile Signer" role on the account
// Run from desktop/:  node scripts/dist-signed.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const need = ['TENTEY_SIGN_ENDPOINT', 'TENTEY_SIGN_ACCOUNT', 'TENTEY_SIGN_PROFILE', 'TENTEY_SIGN_PUBLISHER', 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Not signing without: ${missing.join(', ')}.\nSee "Installer and code signing" in README.md.`);
  process.exit(1);
}

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run('npx', ['electron-vite', 'build']);
run('npx', [
  'electron-builder',
  '--win',
  `-c.win.azureSignOptions.endpoint=${process.env.TENTEY_SIGN_ENDPOINT}`,
  `-c.win.azureSignOptions.codeSigningAccountName=${process.env.TENTEY_SIGN_ACCOUNT}`,
  `-c.win.azureSignOptions.certificateProfileName=${process.env.TENTEY_SIGN_PROFILE}`,
  `-c.win.azureSignOptions.publisherName=${process.env.TENTEY_SIGN_PUBLISHER}`,
]);

// Check the result is really signed before anyone uploads it.
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const exe = `release/Tentey-Setup-${version}.exe`;
const status = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-AuthenticodeSignature '${exe}').Status`], { encoding: 'utf8' }).trim();
if (status !== 'Valid') {
  console.error(`${exe} is not validly signed (${status}). Don't upload it.`);
  process.exit(1);
}
console.log(`${exe} is signed. Upload it with its .blockmap and latest.yml.`);
