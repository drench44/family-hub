/* New Year's, the parts that move. Two things, only while a New Year's look
   paints (the first also on a Fourth of July look, in its own colors):

   - A soft firework in the open sky behind the cards, about once a minute.
     One at a time, behind the cards (only its light crosses them), none while
     the wall is dim.
   - Midnight on December 31: the last minute counts down in light bulbs on the
     whole screen, then fireworks and confetti, then "Happy New Year" by the
     clock until 4am. Once a year. A tap closes it.

   nyPhase and nySpot are pure; the rest reads hub.js at call time. The bulbs
   and the bursts themselves are streak.js's. */

const NY_COUNT_S = 60;
const NY_PARTY_S = 22;
const NY_GREET_UNTIL = 4;          // o'clock on January 1
const NY_COLORS = ['#FFD27A', '#FFE9B8', '#FFB648', '#FF8A7A', '#9CC4FF'];
const JULY_COLORS = ['#FF6B66', '#FFF4E2', '#7FB2FF'];   // red, white and blue, the sky only

/* What the clock calls for at `now`: null, the countdown, the party, or the
   greeting for the rest of the night. This screen's own clock and time zone. */
function nyPhase(now) {
  const d = new Date(now);
  const y = d.getFullYear();
  if (d.getMonth() === 11 && d.getDate() === 31) {
    const left = (new Date(y + 1, 0, 1).getTime() - now) / 1000;
    return left <= NY_COUNT_S ? { kind: 'count', left: Math.ceil(left), year: y + 1 } : null;
  }
  if (d.getMonth() === 0 && d.getDate() === 1) {
    if (now - new Date(y, 0, 1).getTime() < NY_PARTY_S * 1000) return { kind: 'party', year: y };
    if (d.getHours() < NY_GREET_UNTIL) return { kind: 'greet', year: y };
  }
  return null;
}

// a birthday on December 31 takes the look, never the countdown
const nyLook = () => /^(newyear|birthday)-/.test(String(document.documentElement.getAttribute('data-look') || ''));
/* Which fireworks this look's sky has: New Year's, July's, or null for none. */
function nySkyColors() {
  const look = String(document.documentElement.getAttribute('data-look') || '');
  return look.startsWith('newyear-') ? NY_COLORS : look.startsWith('july-') ? JULY_COLORS : null;
}
const nyStill = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
};

/* The year to greet now, or 0. The clock's neighbors say it (hub.js, far.js). */
function nyGreeting(now) {
  const p = nyLook() ? nyPhase(now) : null;
  return p && p.kind !== 'count' ? p.year : 0;
}

/* ------------------------------------------------------------- midnight */

let nyStop = null;
let nyClosedFor = 0;        // the year someone tapped away
let nyOpenedAt = 0;
let nyReplayUntil = 0;      // the greeting's button plays past nyPhase
let nyPlain = null;         // the canvas failed: phaseNow, for words alone
const NY_LEFT_OPEN_MS = 10000;

/* A dim wall still plays it: people who are up at midnight are up for this,
   and the scene is its own dark sky. An empty house does not, but only on an
   answer as fresh as the dimming's own (wallDimmed, common.js): with the hub
   unreachable, the family may be back. */
function nyNobodyHome(now) {
  const away = hubData && hubData.dim && hubData.dim.away;
  return !phoneLayoutActive() && !!away && away.enabled === true && away.dim === true
    && typeof hubDataAt === 'number' && now - hubDataAt <= AWAY_FRESH_MS;
}

/* May it take the screen now? On the wall a page somebody walked away from (a
   camera stays up five minutes) goes home first, or it would swallow the one
   minute this has. A page in use, anything with a form in it, and a screen
   told not to go home by itself are left alone. */
function nyMayOpen(now) {
  if (nyNobodyHome(now)) return false;
  if (surfaceOpen() && !phoneLayoutActive() && idleReturnEnabled() && !isTextField(document.activeElement)
      && !modalShown('chore-modal') && !choreState.editing && !(personOf(openView) !== null && personEditing) && openView !== 'settings'
      && now - lastInteraction >= NY_LEFT_OPEN_MS) closeAllOverlays();
  return !momentBlocked();
}

/* Once a second, from the clock. */
function nyTick(now = Date.now()) {
  const p = nyLook() ? nyPhase(now) : null;
  const live = !!p && p.kind !== 'greet';
  if (modalShown('ny-moment')) {
    if (!live && now >= nyReplayUntil) nyClose();
    else if (nyPlain) nyWords(nyPlain(), true);
    return;
  }
  if (live && nyClosedFor !== p.year && nyMayOpen(now)) nyOpen(() => (nyLook() ? nyPhase(Date.now()) : null));
}

/* `plain`: no canvas, so the number is text too. Called every second then, and
   written only when it changes: new words fade in and are read aloud. */
let nySaid = '';
function nyWords(p, plain) {
  if (!p || (p.kind !== 'count' && p.kind !== 'party')) return;
  const html = p.kind === 'party' ? '<div class="ny-happy">Happy New Year</div>'
    : `${plain === true ? `<div class="ny-happy">${Number(p.left)}</div>` : ''}<div class="ny-until">until ${Number(p.year)}</div>`;
  if (html === nySaid) return;
  nySaid = html;
  document.getElementById('ny-moment').classList.toggle('landed', p.kind === 'party');
  document.getElementById('ny-words').innerHTML = html;
}

/* `phaseNow` says what to draw at any instant, so a slow frame, a hidden tab or
   a page opened halfway through all show the right second. */
function nyOpen(phaseNow) {
  const root = document.getElementById('ny-moment');
  const words = document.getElementById('ny-words');
  const canvas = document.getElementById('ny-canvas');
  if (!root || !words || !canvas) return;
  words.innerHTML = nySaid = '';
  root.classList.remove('hidden', 'landed');
  nyOpenedAt = Date.now();
  dialogOpened('ny-moment');
  const failed = (e) => {
    // it cannot be tried again for a year, so the words go on without the picture
    console.error('the New Year countdown could not be drawn', e);
    nyStop = null;
    nyPlain = phaseNow;
    canvas.width = canvas.width;     // wipes a number left half drawn
    nyWords(phaseNow(), true);
  };
  try {
    nyStop = nyScene(canvas, {
      phaseNow, still: nyStill(), onError: failed, onEnd: nyClose, onKind: nyWords,
    });
  } catch (e) { failed(e); }
}

/* `byHand`: a tap or Escape. Not again this year, but the greeting stays. */
function nyClose(byHand) {
  const root = document.getElementById('ny-moment');
  if (!root || root.classList.contains('hidden')) return;
  if (byHand === true) {
    if (Date.now() - nyOpenedAt < 1500) return;   // a tap already on its way to a chore
    const p = nyPhase(Date.now());
    if (p) nyClosedFor = p.year;
  }
  if (nyStop) { nyStop(); nyStop = null; }
  nyReplayUntil = 0;
  nyPlain = null;
  root.classList.add('hidden');
  dialogClosed('ny-moment');
}

/* The greeting's button: the fireworks once more. */
function nyReplay(now = Date.now()) {
  const year = nyGreeting(now);
  if (!year || modalShown('ny-moment')) return;
  const until = now + NY_PARTY_S * 1000;
  nyReplayUntil = until;
  nyOpen(() => (Date.now() < until ? { kind: 'party', year } : null));
}

/* Draws until phaseNow() says neither count nor party. `o`: phaseNow, still
   (reduced motion: numbers and words only), onKind(p), onEnd(), onError(e).
   Returns stop(). */
function nyScene(canvas, o) {
  const g = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const glow = sparkGlow('#FFC65C');
  const sprites = NY_COLORS.map(sparkGlow);
  const bursts = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const foil = Array.from({ length: 110 }, (_, i) => ({
    x: Math.random(), y: rnd(-1.1, -0.02), v: rnd(0.12, 0.26), sway: rnd(0.6, 1.7), at: rnd(0, 6),
    w: rnd(6, 12), h: [1, 0.4, 0.6][i % 3], c: NY_COLORS[i % NY_COLORS.length] }));
  let W = 0, H = 0, kind = '', shown = '', bulbs = null, shownAt = 0, kindAt = 0, next = 0, shot = 0;

  const draw = (t) => {
    const p = o.phaseNow();
    if (!p || (p.kind !== 'count' && p.kind !== 'party')) return false;
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) {
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    if (p.kind !== kind) { kind = p.kind; kindAt = t; next = t; o.onKind(p); }
    const text = String(kind === 'count' ? p.left : p.year);
    if (text !== shown) { shown = text; shownAt = t; bulbs = streakBulbs(text, text.length * 46); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // the last ten seconds stand taller
    const tall = kind === 'count' && p.left <= 10 ? 0.5 : 0.36;
    const unit = Math.min((W * 0.74) / Math.max(bulbs.w, 1.4), (H * tall) / bulbs.h);
    const left = (W - bulbs.w * unit) / 2;
    const top = H * 0.36 - (bulbs.h * unit) / 2;
    const r = Math.max(2.4, Math.min(unit * 0.036, 12));
    const pop = o.still ? 0 : Math.max(0, 1 - (t - shownAt) / 0.45);
    bulbs.pts.forEach(([px, py], i) => {
      const x = left + px * unit, y = top + py * unit;
      const R = r * (6 + 5 * pop);
      g.globalAlpha = o.still ? 0.9 : 0.86 + 0.14 * Math.sin(t * 3 + i * 2.4);
      g.drawImage(glow, x - R, y - R, R * 2, R * 2);
      g.fillStyle = '#FFF6DF';
      g.beginPath(); g.arc(x, y, r * (0.8 + 0.3 * pop), 0, 7); g.fill();
    });
    if (kind === 'party' && !o.still) {
      const since = t - kindAt;
      if (t >= next && since < NY_PARTY_S - 2) {
        // round the edges, so the year and the words stay clear
        const wide = W >= H, side = shot % 2 === 0;
        bursts.push({ t, c: shot % NY_COLORS.length, rays: burstRays(64), reach: Math.min(W, H) * rnd(0.2, 0.34),
          x: W * (wide ? (side ? rnd(0.05, 0.22) : rnd(0.78, 0.95)) : rnd(0.12, 0.88)),
          y: H * (wide ? rnd(0.14, 0.7) : side ? rnd(0.05, 0.14) : rnd(0.74, 0.92)) });
        shot += 1;
        next = t + rnd(0.28, 0.6);
      }
      for (let i = bursts.length - 1; i >= 0; i--) {
        const f = bursts[i], age = (t - f.t) / 2.1;
        if (age >= 1) bursts.splice(i, 1);
        else drawBurst(g, f, age, sprites[f.c], NY_COLORS[f.c]);
      }
      foil.forEach((b) => {
        const y = (b.y + b.v * since) * H;
        if (y < -20 || y > H + 20) return;
        g.globalAlpha = Math.min(1, (NY_PARTY_S - since) / 2);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.translate(b.x * W + Math.sin(since * b.sway + b.at) * 26, y);
        g.rotate(since * b.sway + b.at);
        g.scale(1, Math.cos(since * b.sway * 2.3 + b.at));     // it tumbles, so its face comes and goes
        g.fillStyle = b.c;
        g.fillRect(-b.w / 2, -b.w * b.h / 2, b.w, b.w * b.h);
      });
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    g.globalAlpha = 1;
    return true;
  };

  let raf = 0, first = null;
  const frame = (now) => {
    raf = 0;
    if (first === null) first = now;
    let more;
    try { more = draw((now - first) / 1000); } catch (e) { o.onError(e); return; }
    if (more) raf = requestAnimationFrame(frame); else o.onEnd();
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/* ------------------------------------------------- now and then, all week */

const NY_BURST_S = 2.6;

/* Where a burst of radius `reach` shows best in a `w` x `h` sky: the spot of
   `tries` random ones with the most of it clear of `covers` ({l, r, t, b, see},
   see 0 to 1 for a see-through one), a little fonder of high ones. null when
   nowhere shows enough of it to look like a firework. Pure but for `rand`. */
function nySpot(w, h, reach, covers, tries = 40, rand = Math.random) {
  let best = null, top = 0;
  for (let i = 0; i < tries; i++) {
    const x = w * (0.04 + rand() * 0.92), y = h * (0.04 + rand() * 0.6);
    let clear = 0;
    for (let k = 0; k < 17; k++) {
      const a = k * Math.PI / 4, d = k === 0 ? 0 : k < 9 ? 0.4 : 0.8;
      const px = x + Math.cos(a) * reach * d, py = y + Math.sin(a) * reach * d;
      if (px < 0 || px > w || py < 0 || py > h) continue;
      clear += covers.reduce((see, c) => (px > c.l && px < c.r && py > c.t && py < c.b ? Math.min(see, c.see) : see), 1);
    }
    const score = (clear / 17) * (1 - 0.3 * y / h);
    if (score > top) { top = score; best = { x, y }; }
  }
  return top >= 0.2 ? best : null;
}

function nyCovers() {
  return Array.from(document.querySelectorAll('.topbar, .wrap .card, .wrap .tile, .wrap .expand, .tabbar'))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ el, r }) => r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden')
    .map(({ el, r }) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom, see: el.id === 'far' ? 0.35 : 0 }));
}

/* Its light on the frosted cards around it: a wide, faint bloom in its color.
   The burst itself stays behind them. */
function nyGlow(spot, reach, color) {
  const el = document.querySelector('body > .season-fx .sn-burst-glow');
  if (!el || typeof el.animate !== 'function') return;
  const r = reach * 2.4;
  el.style.left = `${Math.round(spot.x - r)}px`;
  el.style.top = `${Math.round(spot.y - r)}px`;
  el.style.width = el.style.height = `${Math.round(r * 2)}px`;
  el.style.background = `radial-gradient(circle, ${color} 0, transparent 68%)`;
  el.animate([{ opacity: 0 }, { opacity: 0.3, offset: 0.1 }, { opacity: 0.12, offset: 0.5 }, { opacity: 0 }],
    { duration: NY_BURST_S * 1000, easing: 'ease-out' });
}

/* One firework in the photo's sky. Resolves when it has faded. */
function nyBurst(canvas) {
  const w = window.innerWidth, h = window.innerHeight;
  const reach = Math.max(90, Math.min(w, h) * (0.15 + Math.random() * 0.07));
  const spot = nySpot(w, h, reach, nyCovers());
  if (!spot) return Promise.resolve(false);
  const half = reach * 1.6, dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.style.left = `${Math.round(spot.x - half)}px`;
  canvas.style.top = `${Math.round(spot.y - half)}px`;
  canvas.style.width = canvas.style.height = `${Math.round(half * 2)}px`;
  canvas.width = canvas.height = Math.round(half * 2 * dpr);
  const g = canvas.getContext('2d');
  // mostly gold, now and then red or blue; July takes its three evenly
  const colors = nySkyColors() || NY_COLORS;
  const color = colors[colors.length === 3 || Math.random() < 0.75 ? Math.floor(Math.random() * 3) : 3 + Math.floor(Math.random() * 2)];
  const sprite = sparkGlow(color);
  const f = { x: half, y: half, reach, rays: burstRays(72) };
  nyGlow(spot, reach, color);
  return new Promise((done, broke) => {
    let first = null;
    const frame = (now) => {
      if (first === null) first = now;
      const age = (now - first) / 1000 / NY_BURST_S;
      try {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, half * 2, half * 2);
        if (age >= 1 || document.hidden) { done(true); return; }
        drawBurst(g, f, age, sprite, color);
      } catch (e) { broke(e); return; }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

/* Is the sky on a lit screen, with nothing over it? CSS hides the canvas for
   every other look, when the wall is dim and for reduced motion. */
function nySkyClear(canvas) {
  return !document.hidden && !!nySkyColors() && !surfaceOpen()
    && typeof canvas.checkVisibility === 'function' && canvas.checkVisibility();
}

/* Forever: a wait, then a burst. Slower by day, when it is only a hint. */
async function nySky() {
  const canvas = document.querySelector('body > .season .sn-burst');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  await snSleep(6000);
  for (;;) {
    if (!nySkyClear(canvas)) { await snSleep(SPIDER_IDLE_MS); continue; }
    try {
      await nyBurst(canvas);
    } catch (e) {
      console.warn('season: a firework could not be drawn', e);
    }
    const hour = new Date().getHours();
    await snSleep(hour >= 8 && hour < 16 ? snRnd(70000, 110000) : snRnd(35000, 60000));
  }
}
