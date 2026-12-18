/**
 * Where "get Tentey" goes, per device. One place, so the invite page and the site agree. Flip a
 * `live` flag once its download really exists; until then that device gets the beta instead.
 */

export const DOWNLOADS = {
  iphone: { live: false, url: 'https://apps.apple.com/app/id6847431534', label: 'Download on the App Store' },
  windows: { live: false, url: 'https://github.com/roccotvon/tentey/releases/latest/download/Tentey-Setup.exe', label: 'Download for Windows' },
  /** No Mac build yet: Macs are pointed at the iPhone app and told the Mac app is coming. */
  mac: { live: false, url: '', label: 'Download for Mac' },
} as const;

/** Until the App Store listing is live, iPhone people ask for the TestFlight beta. */
export const BETA = 'mailto:roccos@provarion.ai?subject=Tentey%20beta';
