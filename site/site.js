// Nav turns into a frosted pill once you scroll.
const nav = document.getElementById('nav');
const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 10);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

// Fade things in as they reach the screen.
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))),
  { rootMargin: '0px 0px -6% 0px' },
);
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// Every recording timer on the page keeps counting.
const clocks = document.querySelectorAll('[data-clock], [data-clock3], [data-clock4]');
if (clocks.length) {
  let s = 18 * 60 + 38;
  setInterval(() => {
    s++;
    const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    clocks.forEach((el) => (el.textContent = t));
  }, 1000);
}

// The loading screen: gone once the page and its picture are in, and never longer than 1.5s.
(() => {
  const root = document.documentElement;
  if (root.classList.contains('no-loader')) return root.classList.add('loaded');
  const start = performance.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    setTimeout(() => root.classList.add('loaded'), Math.max(0, 450 - (performance.now() - start)));
  };
  const check = () => root.classList.contains('head-ready') && document.readyState === 'complete' && finish();
  addEventListener('load', check);
  new MutationObserver(check).observe(root, { attributes: true, attributeFilter: ['class'] });
  setTimeout(finish, 1500);
  check();
})();

// Live GitHub star count: a shimmer while it loads, then the number (or nothing).
const starEls = document.querySelectorAll('[data-stars]');
starEls.forEach((el) => ((el.hidden = false), el.classList.add('sk'), (el.textContent = '00')));
const noStars = () => starEls.forEach((el) => ((el.hidden = true), el.classList.remove('sk')));
fetch('https://api.github.com/repos/roccotvon/tentey')
  .then((r) => (r.ok ? r.json() : null))
  .then((repo) => {
    const n = repo?.stargazers_count;
    if (typeof n !== 'number' || n < 1) return noStars();
    const text = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
    starEls.forEach((el) => ((el.textContent = text), el.classList.remove('sk')));
  })
  .catch(noStars);

// The headline's word flips: meeting, note, conversation, team.
(() => {
  const flip = document.querySelector('.flip');
  if (!flip) return;
  // Each word carries its own comma, so nothing trails behind it as it changes.
  const words = flip.dataset.words.split('|');
  let i = 0;
  // offsetWidth ignores the in-flight transform, so the width never jumps.
  const measure = (el) => el.offsetWidth;
  const fit = () => { flip.style.width = `${measure(flip.lastElementChild)}px`; };
  document.fonts?.ready.then(fit);
  fit();
  addEventListener('resize', fit);
  setInterval(() => {
    if (document.hidden) return;
    i = (i + 1) % words.length;
    const old = flip.lastElementChild;
    const next = document.createElement('span');
    next.textContent = words[i];
    next.className = 'in';
    old.className = 'out';
    flip.append(next);
    flip.style.width = `${measure(next)}px`;
    setTimeout(() => old.remove(), 360);
  }, 2200);
})();

// The terminal types the setup commands the first time it comes into view.
(() => {
  const term = document.querySelector('[data-term]');
  if (!term) return;
  const lines = [...term.querySelectorAll('.ln')];
  const commands = lines.filter((l) => l.classList.contains('cmd')).map((l) => l.textContent);

  const copy = term.querySelector('[data-copy]');
  copy?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(commands.join('\n'));
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Select';
    }
    setTimeout(() => (copy.textContent = 'Copy'), 1600);
  });

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  term.classList.add('typing');
  const caret = document.createElement('span');
  caret.className = 'caret';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const run = async () => {
    for (const line of lines) {
      line.classList.add('shown');
      if (line.classList.contains('out')) {
        await wait(320);
        continue;
      }
      const full = line.textContent;
      line.textContent = '';
      line.append(caret);
      for (let i = 1; i <= full.length; i++) {
        caret.before(full[i - 1]);
        await wait(full[i - 1] === ' ' ? 30 : 22 + Math.random() * 26);
      }
      await wait(380);
      line.normalize();
    }
    lines[lines.length - 1].append(caret);
  };

  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    run();
  }, { threshold: 0.5 });
  seen.observe(term);
})();

// The beta form opens a ready-to-send email, so there's no server to keep.
(() => {
  const form = document.querySelector('[data-join]');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = form.querySelector('input').value.trim();
    window.tenteyTrack?.('Beta requested', { device: window.tenteyDevice ?? 'unknown' });
    const body = encodeURIComponent(`Please add me to the Tentey iPhone beta.\n\nTestFlight email: ${email}`);
    location.href = `mailto:roccos@provarion.ai?subject=${encodeURIComponent('Tentey beta')}&body=${body}`;
  });
})();

// Questions open and close with a smooth height change, one at a time.
(() => {
  const items = [...document.querySelectorAll('details')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

  // A click mid-animation starts from wherever the card is, so nothing jumps.
  const stop = (d) => d.getAnimations().forEach((a) => a.effect?.getKeyframes().some((k) => k.height) && a.cancel());
  const close = (d) => {
    if (!d.open || d.dataset.closing) return;
    const summary = d.querySelector('summary');
    if (reduce) { d.open = false; return; }
    const from = d.offsetHeight;
    stop(d);
    d.dataset.closing = '1';
    const a = d.animate({ height: [`${from}px`, `${summary.offsetHeight}px`] }, { duration: 320, easing: ease });
    a.onfinish = () => { delete d.dataset.closing; d.open = false; };
    a.oncancel = () => { delete d.dataset.closing; };
  };
  const open = (d) => {
    const from = d.offsetHeight;
    stop(d);
    d.open = true;
    if (reduce) return;
    d.classList.remove('opening'); void d.offsetWidth; d.classList.add('opening');
    d.animate({ height: [`${from}px`, `${d.offsetHeight}px`] }, { duration: 420, easing: ease });
  };

  items.forEach((d) => {
    d.querySelector('summary').addEventListener('click', (e) => {
      e.preventDefault();
      if (d.open && !d.dataset.closing) { close(d); return; }
      items.forEach((o) => o !== d && close(o));
      open(d);
    });
  });
})();

// Each step and agent plays its little scene once, as it comes into view.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const once = (el, fn) => {
    const o = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      o.disconnect();
      fn();
    }, { threshold: 0.45 });
    o.observe(el);
  };

  // The agent in step 04 thinks for a moment, then answers.
  document.querySelectorAll('.step').forEach((step) => {
    if (!step.querySelector('.viz-chat')) return;
    if (reduce) { step.classList.add('done'); return; }
    once(step, () => setTimeout(() => step.classList.add('done'), 2300));
  });

  // @tentey types its answer, then shows where it came from.
  const ask = document.querySelector('.ag-ask');
  const typed = ask?.querySelector('[data-type]');
  if (ask && typed) {
    const text = typed.dataset.type;
    if (reduce) { typed.textContent = text; ask.classList.add('typing', 'done'); return; }
    once(ask, async () => {
      await wait(2000);
      ask.classList.add('typing');
      for (const ch of text) {
        typed.textContent += ch;
        await wait(ch === ' ' ? 24 : 18 + Math.random() * 22);
      }
      await wait(250);
      ask.classList.add('done');
    });
  }
})();
