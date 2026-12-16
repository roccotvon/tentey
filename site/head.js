// The hero head: drawn as a few thousand fragments that fly together on load,
// scatter around the cursor, come apart as you scroll down and back together
// as you scroll up. The cards circle him, in front and behind.
(() => {
  const canvas = document.getElementById('head');
  const slot = document.getElementById('head-slot');
  const hero = document.querySelector('.hero');
  const orbit = document.querySelector('.orbit');
  if (!canvas || !slot || !hero) return;

  const ctx = canvas.getContext('2d');
  const tiles = orbit ? [...orbit.querySelectorAll('.tile')] : [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touch = matchMedia('(pointer: coarse)').matches;

  const img = new Image();
  img.decoding = 'async';
  img.src = '/head.webp?v=2';
  // The placeholder and the loading screen wait for this picture.
  const ready = () => document.documentElement.classList.add('head-ready');
  img.addEventListener('load', ready, { once: true });
  img.addEventListener('error', ready, { once: true });

  let dpr = 1, cw = 0, ch = 0; // canvas size in CSS px
  let hx0 = 0, hy0 = 0, hw = 0, hh = 0; // head box inside the canvas
  let src = null, parts = [], cell = 8, maxDelay = 0, builtDpr = 0;
  let born = 0, settled = false, drawnWhole = false, running = false, visible = true;
  let scrollP = 0, lastScrollP = -1;
  const mouse = { x: -1e4, y: -1e4, on: false, nx: 0, ny: 0 };
  const smooth = { nx: 0, ny: 0, p: 0 };

  // ---- layout ----
  function layout() {
    const hr = hero.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = hr.width;
    ch = hr.height;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    hw = sr.width;
    hh = sr.height;
    hx0 = Math.round((sr.left - hr.left) * dpr) / dpr;
    hy0 = Math.round((sr.top - hr.top) * dpr) / dpr;
    drawnWhole = false;

    // On a phone the fragments never cross the headline: the canvas fades in just below it.
    const copy = hero.querySelector('.hero-copy');
    // offsetTop, not the box on screen: the headline is still rising into place when this runs.
    if (copy) canvas.style.setProperty('--copy-end', `${copy.offsetTop + copy.offsetHeight}px`);

    // The cards circle his face, not the middle of the picture (on a phone, his shoulders,
    // where they don't cover his face).
    if (orbit) {
      const st = orbit.parentElement.getBoundingClientRect();
      orbit.style.left = `${sr.left - st.left + hw / 2}px`;
      orbit.style.top = `${sr.top - st.top + hh * (innerWidth < 640 ? 0.6 : 0.3)}px`;
    }
  }

  function radii() {
    // A band that wraps his head at eye level, just wider than his hair.
    const w = innerWidth;
    // On a phone the cards stay inside the screen: the hero clips anything past its edges.
    const rx = Math.min(hw * 0.56 + 64, w * (w < 640 ? 0.34 : 0.38), 400);
    return { rx, ry: rx * (w < 640 ? 0.22 : 0.19) };
  }

  // ---- the fragments ----
  const SAMPLES = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  function build(first) {
    if (!img.complete || !img.naturalWidth || !hw) return;
    builtDpr = dpr;
    src = document.createElement('canvas');
    src.width = Math.round(hw * dpr);
    src.height = Math.round(hh * dpr);
    const s = src.getContext('2d');
    s.drawImage(img, 0, 0, src.width, src.height);
    // Fade his shoulders out so the picture ends inside the first screen.
    s.globalCompositeOperation = 'destination-in';
    const g = s.createLinearGradient(0, 0, 0, src.height);
    g.addColorStop(0.64, 'rgba(0,0,0,1)');
    g.addColorStop(0.97, 'rgba(0,0,0,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, src.width, src.height);
    s.globalCompositeOperation = 'source-over';

    let alpha;
    try {
      alpha = s.getImageData(0, 0, src.width, src.height).data;
    } catch {
      alpha = null;
    }

    cell = Math.round((hw < 360 ? 7 : hw < 460 ? 8 : 9) * dpr) / dpr;
    const cx = hw / 2, cy = hh * 0.32, reach = Math.hypot(hw, hh) * 0.55;
    parts = [];
    maxDelay = 0;
    for (let y = 0; y < hh; y += cell) {
      for (let x = 0; x < hw; x += cell) {
        if (alpha) {
          let most = 0;
          for (const [fx, fy] of SAMPLES) {
            const px = Math.min(src.width - 1, Math.floor((x + cell * fx) * dpr));
            const py = Math.min(src.height - 1, Math.floor((y + cell * fy) * dpr));
            most = Math.max(most, alpha[(py * src.width + px) * 4 + 3]);
          }
          if (most < 12) continue;
        }
        const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1;
        const ang = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.1;
        const far = first ? 320 + Math.random() * 900 : 0;
        const delay = first ? (d / reach) * 650 + Math.random() * 550 : 0;
        maxDelay = Math.max(maxDelay, delay);
        parts.push({
          hx: x, hy: y,
          x: x + Math.cos(ang) * far, y: y + Math.sin(ang) * far,
          vx: 0, vy: 0,
          r: first ? (Math.random() - 0.5) * 5 : 0, vr: 0,
          ox: Math.cos(ang), oy: Math.sin(ang),
          k: 0.55 + Math.random() * 0.9,
          spin: (Math.random() - 0.5) * 2,
          delay,
        });
      }
    }
    born = performance.now();
    settled = false;
    drawnWhole = false;
    wake();
  }

  // ---- drawing ----
  function drawWhole() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (src) ctx.drawImage(src, hx0, hy0, src.width / dpr, src.height / dpr);
    drawnWhole = true;
  }

  let lastStep = 0;
  function step(now) {
    const age = now - born;
    const subs = Math.max(1, Math.min(3, Math.round((now - (lastStep || now - 16.7)) / 16.7)));
    lastStep = now;
    const spread = smooth.p * smooth.p * Math.max(cw, 900) * 0.9;
    const mr = touch ? 80 : 105;
    const mx = mouse.x - hx0, my = mouse.y - hy0;
    let energy = 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const c = cell, sc = Math.round(cell * dpr), pad = 0;

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const live = age >= p.delay;
      if (live) {
        const tx = p.hx + p.ox * spread * p.k;
        const ty = p.hy + p.oy * spread * p.k + spread * 0.25 * p.k;
        const tr = smooth.p * p.spin * 3;
        for (let k = 0; k < subs; k++) {
          let ax = (tx - p.x) * 0.09, ay = (ty - p.y) * 0.09;
          if (mouse.on) {
            const dx = p.x + c / 2 - mx, dy = p.y + c / 2 - my, d2 = dx * dx + dy * dy;
            if (d2 < mr * mr) {
              const d = Math.sqrt(d2) || 1, f = (1 - d / mr) * 7;
              ax += (dx / d) * f;
              ay += (dy / d) * f;
              p.vr += p.spin * f * 0.012;
            }
          }
          p.vx = (p.vx + ax) * 0.78;
          p.vy = (p.vy + ay) * 0.78;
          p.x += p.vx;
          p.y += p.vy;
          p.vr = (p.vr + (tr - p.r) * 0.08) * 0.8;
          p.r += p.vr;
        }
        const ex = tx - p.x, ey = ty - p.y;
        if (Math.abs(ex) + Math.abs(ey) < 0.8 && Math.abs(p.vx) + Math.abs(p.vy) < 0.4 && Math.abs(tr - p.r) < 0.01) {
          p.x = tx; p.y = ty; p.vx = p.vy = 0; p.r = tr; p.vr = 0; // home
        } else {
          energy += 1;
        }
      } else {
        energy += 1;
        continue; // not on stage yet
      }

      const off = Math.hypot(p.x - p.hx, p.y - p.hy);
      const a = Math.max(0, Math.min(1, 1.15 - off / (cw < 640 ? 420 : 900)));
      if (a <= 0.01) continue;
      ctx.globalAlpha = a;
      const sx = Math.round(p.hx * dpr), sy = Math.round(p.hy * dpr);
      if (Math.abs(p.r) < 0.015) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.drawImage(src, sx, sy, sc, sc, hx0 + p.x, hy0 + p.y, c + pad, c + pad);
      } else {
        const co = Math.cos(p.r), si = Math.sin(p.r);
        ctx.setTransform(dpr * co, dpr * si, -dpr * si, dpr * co, (hx0 + p.x + c / 2) * dpr, (hy0 + p.y + c / 2) * dpr);
        ctx.drawImage(src, sx, sy, sc, sc, -c / 2, -c / 2, c + pad, c + pad);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Once every fragment is home and nothing is pulling, draw him whole and rest.
    settled = age > maxDelay && energy < 1 && smooth.p < 0.001 && !mouse.on;
    if (settled) {
      for (const p of parts) { p.x = p.hx; p.y = p.hy; p.vx = p.vy = p.r = p.vr = 0; }
      drawWhole();
    }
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
      // In front of his head: ordered by depth, so the nearest card is always on top.
      el.style.zIndex = c > 0 ? 6 + Math.round(depth * 20) : 1 + Math.round(depth * 3);
      el.style.setProperty('--sheen', `${(50 + s * 50).toFixed(1)}%`);
      el.style.opacity = (0.62 + depth * 0.38) * (1 - smooth.p * 0.8);
      el.style.filter = c < -0.3 ? `blur(${((-c - 0.3) * 2.2).toFixed(2)}px)` : 'none';
    }
  }

  // ---- loop ----
  function loop(now) {
    if (!visible) { running = false; return; }
    smooth.nx += (mouse.nx - smooth.nx) * 0.06;
    smooth.ny += (mouse.ny - smooth.ny) * 0.06;
    smooth.p += (scrollP - smooth.p) * 0.12;
    if (Math.abs(scrollP - smooth.p) < 0.0005) smooth.p = scrollP;

    if (src && parts.length) {
      if (!settled || mouse.on || smooth.p > 0.001) {
        settled = false;
        step(now);
      } else if (!drawnWhole) {
        drawWhole();
      }
    }
    orbitStep(now);
    requestAnimationFrame(loop);
  }

  function wake() {
    settled = false;
    if (!running && visible) {
      running = true;
      requestAnimationFrame(loop);
    }
  }

  // ---- inputs ----
  function readScroll() {
    const r = hero.getBoundingClientRect();
    // On phones the head stays whole while scrolling, so the words and buttons under it stay readable.
    scrollP = innerWidth < 640 ? 0 : Math.max(0, Math.min(1, -r.top / (r.height * 0.75)));
    if (scrollP !== lastScrollP) { lastScrollP = scrollP; wake(); }
  }
  addEventListener('scroll', readScroll, { passive: true });

  hero.addEventListener('pointermove', (e) => {
    const r = hero.getBoundingClientRect();
    mouse.x = e.clientX - r.left;
    mouse.y = e.clientY - r.top;
    mouse.nx = (e.clientX / innerWidth) * 2 - 1;
    mouse.ny = (e.clientY / innerHeight) * 2 - 1;
    // Only the space around him pushes fragments.
    const sx = mouse.x - hx0, sy = mouse.y - hy0;
    mouse.on = !reduce && sx > -60 && sx < hw + 60 && sy > -60 && sy < hh + 60;
    wake();
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { mouse.on = false; mouse.nx = mouse.ny = 0; wake(); });
  if (touch) addEventListener('touchend', () => { mouse.on = false; }, { passive: true });

  // Click or tap him: he bursts apart and pulls himself back together.
  slot.addEventListener('click', (e) => {
    if (reduce || !parts.length) return;
    const r = slot.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    for (const p of parts) {
      const dx = p.hx - cx, dy = p.hy - cy, d = Math.hypot(dx, dy) || 1;
      const f = (14 + Math.random() * 26) * Math.max(0.25, 1 - d / (hw * 1.2));
      p.vx += (dx / d) * f + (Math.random() - 0.5) * 6;
      p.vy += (dy / d) * f + (Math.random() - 0.5) * 6;
      p.vr += p.spin * 0.25;
    }
    drawnWhole = false;
    wake();
  });

  // Rest when the hero is off screen.
  new IntersectionObserver(([en]) => {
    visible = en.isIntersecting;
    if (visible) wake();
  }).observe(hero);

  let rt = 0;
  addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => { const was = hw; layout(); if (Math.abs(hw - was) > 1 || dpr !== builtDpr) build(false); readScroll(); wake(); }, 120);
  });

  // Moving to a screen with a different pixel density needs a rebuild too.
  const watchDpr = () => {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener('change', () => { layout(); if (src) build(false); wake(); watchDpr(); }, { once: true });
  };
  watchDpr();

  const start = () => {
    layout();
    readScroll();
    build(!reduce);
    if (reduce) { drawWhole(); }
  };
  if (img.complete && img.naturalWidth) start();
  else img.addEventListener('load', start, { once: true });
  // Fonts change the headline height, which moves him.
  document.fonts?.ready.then(() => {
    const was = hw;
    layout();
    if (src && (Math.abs(hw - was) > 1 || dpr !== builtDpr)) build(!reduce && performance.now() - born < maxDelay + 600);
    wake();
  });
  layout();
  wake();
})();
