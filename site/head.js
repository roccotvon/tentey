// The hero: Tentey on an iPhone, recording a meeting, with the cards circling it
// in front and behind. The phone leans a little toward the cursor and sinks back
// as you scroll. Only transforms change each frame, so it stays smooth on phones.
(() => {
  const slot = document.getElementById('head-slot');
  const phone = document.getElementById('hero-phone');
  const hero = document.querySelector('.hero');
  const orbit = document.querySelector('.orbit');
  const root = document.documentElement;
  // Nothing to load any more: the loading screen can go as soon as the page is in.
  root.classList.add('head-ready');
  if (!slot || !hero) return;

  const tiles = orbit ? [...orbit.querySelectorAll('.tile')] : [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let hw = 0, hh = 0, running = false, visible = true;
  let scrollP = 0;
  const mouse = { nx: 0, ny: 0 };
  const smooth = { nx: 0, ny: 0, p: 0 };

  // ---- layout ----
  function layout() {
    const sr = slot.getBoundingClientRect();
    hw = sr.width;
    hh = sr.height;
    // The cards circle the top half of the screen on a big display, below the timer on a phone.
    if (orbit) {
      const st = orbit.parentElement.getBoundingClientRect();
      orbit.style.left = `${sr.left - st.left + hw / 2}px`;
      orbit.style.top = `${sr.top - st.top + hh * (innerWidth < 640 ? 0.8 : 0.36)}px`;
    }
  }

  function radii() {
    const w = innerWidth;
    // On a phone the cards stay inside the screen: the hero clips anything past its edges.
    const rx = Math.min(hw * 0.7 + 120, w * (w < 640 ? 0.34 : 0.36), 420);
    return { rx, ry: rx * (w < 640 ? 0.22 : 0.19) };
  }

  // ---- the orbit ----
  let spinBase = 0, lastT = 0;
  function orbitStep(now) {
    if (!tiles.length) return;
    const dt = lastT ? Math.min(64, now - lastT) : 16;
    lastT = now;
    spinBase += dt * (reduce ? 0 : 0.00016) * (1 + smooth.p * 6);
    const { rx, ry } = radii();
    const n = tiles.length;
    const small = innerWidth < 640;
    const lean = 0.1 + smooth.ny * 0.05;
    const turn = spinBase + smooth.nx * 0.45 + smooth.p * 1.6;
    for (let i = 0; i < n; i++) {
      const th = turn + (i / n) * Math.PI * 2;
      const s = Math.sin(th), c = Math.cos(th);
      const x = rx * s;
      const y = ry * (1 + smooth.ny * 0.6) * c + x * lean - smooth.p * 120;
      const depth = (c + 1) / 2;
      const scale = (small ? 0.52 : 0.8) + depth * (small ? 0.18 : 0.26);
      const el = tiles[i];
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) perspective(620px) rotateY(${(-s * 58).toFixed(1)}deg) scale(${scale.toFixed(3)})`;
      // In front of the phone: ordered by depth, so the nearest card is always on top.
      el.style.zIndex = c > 0 ? 6 + Math.round(depth * 20) : 1 + Math.round(depth * 3);
      el.style.setProperty('--sheen', `${(50 + s * 50).toFixed(1)}%`);
      el.style.opacity = ((0.5 + depth * 0.5) * (1 - smooth.p * 0.8)).toFixed(3);
    }
  }

  // ---- the phone ----
  function phoneStep() {
    if (!phone || reduce) return;
    const ry = smooth.nx * 7, rxd = -smooth.ny * 4;
    const y = smooth.p * 90, sc = 1 - smooth.p * 0.06;
    phone.style.setProperty('--tilt', `translateY(${y.toFixed(1)}px) perspective(1400px) rotateX(${rxd.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(3)})`);
  }

  // ---- loop ----
  function loop(now) {
    if (!visible) { running = false; return; }
    smooth.nx += (mouse.nx - smooth.nx) * 0.06;
    smooth.ny += (mouse.ny - smooth.ny) * 0.06;
    smooth.p += (scrollP - smooth.p) * 0.12;
    if (Math.abs(scrollP - smooth.p) < 0.0005) smooth.p = scrollP;
    phoneStep();
    orbitStep(now);
    requestAnimationFrame(loop);
  }

  function wake() {
    if (!running && visible) {
      running = true;
      requestAnimationFrame(loop);
    }
  }

  // ---- inputs ----
  function readScroll() {
    const r = hero.getBoundingClientRect();
    scrollP = Math.max(0, Math.min(1, -r.top / (r.height * 0.75)));
    wake();
  }
  addEventListener('scroll', readScroll, { passive: true });

  if (matchMedia('(pointer: fine)').matches) {
    hero.addEventListener('pointermove', (e) => {
      mouse.nx = (e.clientX / innerWidth) * 2 - 1;
      mouse.ny = (e.clientY / innerHeight) * 2 - 1;
      wake();
    }, { passive: true });
    hero.addEventListener('pointerleave', () => { mouse.nx = mouse.ny = 0; wake(); });
  }

  // Rest when the hero is off screen.
  new IntersectionObserver(([en]) => {
    visible = en.isIntersecting;
    if (visible) wake();
  }).observe(hero);

  let rt = 0;
  addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => { layout(); readScroll(); }, 120);
  });
  // Fonts change the headline height, which moves the phone.
  document.fonts?.ready.then(layout);

  layout();
  readScroll();
  wake();
})();
