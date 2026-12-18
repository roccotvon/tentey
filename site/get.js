/*
 * The right "get Tentey" for this device, on any page of the site.
 *
 *   <a data-get href="#get">Get Tentey</a>                 becomes the download for this device
 *   <span data-get-label>Get Tentey</span>                  its words ("Download for Windows")
 *   <p data-get-note hidden></p>                             a line under it when there's something to say
 *
 * iPhone and iPad: the App Store (the TestFlight beta until the listing is live). Windows: the
 * installer. Mac: the Mac app isn't out yet, so the iPhone app. Anything else keeps the href it has.
 * Flip a `live` flag once that download exists; it mirrors server/lib/get.ts.
 */
(function () {
  var D = {
    iphone: { live: false, url: 'https://apps.apple.com/app/id6847431534', label: 'Download on the App Store' },
    beta: { url: 'mailto:roccos@provarion.ai?subject=Tentey%20beta', label: 'Join the iPhone beta' },
    windows: { live: false, url: 'https://github.com/roccotvon/tentey/releases/latest/download/Tentey-Setup.exe', label: 'Download for Windows' },
  };
  var ua = navigator.userAgent;
  var ipad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var device = /iPhone|iPod/.test(ua) || ipad ? 'iphone' : /Windows/.test(ua) ? 'windows' : /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Android/.test(ua) ? 'android' : 'other';
  var iphone = D.iphone.live ? D.iphone : D.beta;
  var pick = device === 'windows' && D.windows.live ? D.windows : device === 'iphone' || device === 'mac' ? iphone : null;
  var note =
    device === 'mac' ? 'The Mac app is on its way. Get Tentey on your iPhone for now.' : device === 'android' ? 'Tentey is on iPhone and Windows for now.' : device === 'windows' && !D.windows.live ? 'The Windows app is almost here. Join the iPhone beta for now.' : '';

  document.documentElement.setAttribute('data-device', device);
  function apply() {
    if (pick) {
      document.querySelectorAll('a[data-get]').forEach(function (a) {
        a.href = pick.url;
        if (pick === D.windows) a.setAttribute('download', '');
        var l = a.querySelector('[data-get-label]') || (a.children.length ? null : a);
        if (l) l.textContent = pick.label;
      });
    }
    document.querySelectorAll('[data-get-note]').forEach(function (n) {
      n.textContent = note;
      n.hidden = !note;
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
})();
