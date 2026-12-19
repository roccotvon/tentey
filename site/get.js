/*
 * The right "get Tentey" for this device, on any page of the site.
 *
 *   <a data-get href="#get">Join the beta</a>            becomes the download or beta for this device
 *   <span data-get-label>Join the beta</span>            its words ("Download for Windows")
 *   <p data-get-note hidden></p>                         a line under it when there's something to say
 *
 * Windows: the installer. iPhone, iPad and Mac: the iPhone beta on TestFlight once the public link
 * exists, until then the beta form on the home page. Android and anything else: the beta form.
 * Clicks are counted in Vercel Web Analytics with the device they came from.
 */
(function () {
  var D = {
    windows: { url: 'https://github.com/roccotvon/tentey/releases/latest/download/Tentey-Setup.exe', label: 'Download for Windows', target: 'windows' },
    // Set the public TestFlight link (App Store Connect › TestFlight › a public group) and live: true.
    testflight: { live: false, url: '', label: 'Join the beta', target: 'testflight' },
    beta: { url: '/#get', label: 'Join the beta', target: 'beta' },
  };
  var ua = navigator.userAgent;
  var ipad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var device = /iPhone|iPod/.test(ua) ? 'iphone' : ipad ? 'ipad' : /Windows/.test(ua) ? 'windows' : /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Android/.test(ua) ? 'android' : 'other';
  var apple = device === 'iphone' || device === 'ipad' || device === 'mac';
  var pick = device === 'windows' ? D.windows : apple && D.testflight.live ? D.testflight : D.beta;
  var note = device === 'mac' ? 'The Mac app is on its way. Get Tentey on your iPhone for now.' : device === 'android' ? 'Tentey is on iPhone and Windows for now. Leave your email and we’ll tell you when Android is ready.' : '';

  document.documentElement.setAttribute('data-device', device);

  function track(name, data) {
    if (typeof window.va === 'function') window.va('event', { name: name, data: data });
  }
  window.tenteyDevice = device;
  window.tenteyTrack = track;

  function apply() {
    document.querySelectorAll('a[data-get]').forEach(function (a) {
      // On the home page the beta form is right here, so the link just scrolls to it.
      a.href = pick === D.beta && location.pathname === '/' ? '#get' : pick.url;
      if (pick === D.windows) a.setAttribute('download', '');
      else a.removeAttribute('download');
      var l = a.querySelector('[data-get-label]') || (a.children.length ? null : a);
      if (l) l.textContent = pick.label;
      a.addEventListener('click', function () {
        track('Get clicked', { device: device, target: pick.target, place: a.getAttribute('data-get') || 'link' });
      });
    });
    document.querySelectorAll('[data-get-note]').forEach(function (n) {
      n.textContent = note;
      n.hidden = !note;
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
})();
