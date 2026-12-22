/* The streak celebration's picture: bulbs that spell the number, lit one by
   one, then fireworks. hub.js decides when it plays and owns the words around
   it. Loads before hub.js; nothing here runs until streakScene is called. */

/* Stroke paths for 0-9 in a 1 wide x 1.6 tall box, as lists of points. */
function digitStrokes(ch) {
  const arc = (cx, cy, rx, ry, from, to) => Array.from({ length: 49 }, (_, i) => {
    const a = (from + (to - from) * (i / 48)) * Math.PI / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
  switch (ch) {
    case '0': return [arc(0.5, 0.8, 0.5, 0.8, -90, 270)];
    case '1': return [[[0.18, 0.32], [0.58, 0], [0.58, 1.6]]];
    case '2': return [[...arc(0.5, 0.46, 0.46, 0.46, -170, 35), [0.04, 1.6], [1, 1.6]]];
    case '3': return [[...arc(0.48, 0.41, 0.42, 0.41, -150, 90),
      ...arc(0.48, 1.2, 0.48, 0.4, -90, 150)]];
    case '4': return [[[0.76, 1.6], [0.76, 0], [0, 1.12], [1, 1.12]]];
    case '5': return [[[0.92, 0], [0.16, 0], [0.1, 0.74],
      ...arc(0.47, 1.1, 0.5, 0.5, -135, 145)]];
    case '6': return [[[0.78, 0], ...arc(0.5, 1.12, 0.48, 0.48, 205, -155)]];
    case '7': return [[[0, 0], [1, 0], [0.36, 1.6]]];
    case '8': return [arc(0.5, 0.4, 0.4, 0.4, 90, 450), arc(0.5, 1.2, 0.48, 0.4, -90, 270)];
    case '9': return [[...arc(0.5, 0.48, 0.48, 0.48, 25, 385), [0.22, 1.6]]];
    default: return [];
  }
}

/* `n` bulbs spaced evenly along the digits of `text`, left to right, so the
   light travels across the number. Pure: {pts: [[x, y], ...], w, h}. */
function streakBulbs(text, n) {
  const GAP = 0.42;
  const segs = [];
  let total = 0;
  let pen = 0;   // each digit takes only the width it draws, so a 1 sits close
  [...String(text)].forEach((ch) => {
    const lines = digitStrokes(ch);
    if (!lines.length) return;
    const xs = lines.flat().map((q) => q[0]);
    const off = pen - Math.min(...xs);
    pen = off + Math.max(...xs) + GAP;
    lines.forEach((line) => {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1];
      const [bx, by] = line[i];
      const len = Math.hypot(bx - ax, by - ay);
      if (!len) continue;
      segs.push({ ax: ax + off, ay, bx: bx + off, by, from: total, len });
      total += len;
    }
    });
  });
  const pts = [];
  let s = 0;
  for (let i = 0; i < n && segs.length; i++) {
    const at = ((i + 0.5) / n) * total;
    while (s < segs.length - 1 && at > segs[s].from + segs[s].len) s++;
    const g = segs[s];
    const f = Math.min(1, (at - g.from) / g.len);
    pts.push([g.ax + (g.bx - g.ax) * f, g.ay + (g.by - g.ay) * f]);
  }
  return { pts, w: Math.max(0, pen - GAP), h: 1.6 };
}

/* One bulb a day, except where that would not draw a readable number (7) or
   would only be a blur (1000): then whole groups, or a cap. Pure. */
function streakBulbCount(days) {
  const d = Math.max(1, Math.round(Number(days) || 0));
  return d < 60 ? d * Math.ceil(60 / d) : Math.min(d, 240);
}

/* Seconds into the scene. */
const STREAK_T = { start: 0.8, land: 6.6, end: 15 };

/* The share of days lit at `t` seconds: slow at first, then gathering pace. */
function streakProgress(t) {
  const u = (t - STREAK_T.start) / (STREAK_T.land - STREAK_T.start);
  return u <= 0 ? 0 : u >= 1 ? 1 : Math.pow(u, 1.5);
}

/* ---- one firework, shared with New Year's (newyear.js) ---- */

/* A soft round glow, drawn once and stamped (a blur per bulb per frame is what
   makes a wall stutter). */
function sparkGlow(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = color;
  for (let r = 32; r > 0; r -= 2) {
    x.globalAlpha = 0.012 + 0.10 * Math.pow(1 - r / 32, 2);
    x.beginPath(); x.arc(32, 32, r, 0, 7); x.fill();
  }
  return c;
}

/* `n` sparks thrown in every direction of a ball, seen flat: full in the
   middle, crisp at the rim, never a ring of dots. */
function burstRays(n) {
  return Array.from({ length: n }, (_, i) => {
    const a = i * 2.39996 + Math.random() * 0.25;
    const d = Math.sqrt((i + 0.5) / n) * (0.9 + Math.random() * 0.2);
    return [Math.cos(a) * d, Math.sin(a) * d];
  });
}

/* Where a spark is, `age` 0 to 1 into its burst: fast out, then falling. */
function burstSpark(f, [dx, dy], age) {
  const out = 1 - Math.pow(1 - age, 3.2);
  return [f.x + dx * f.reach * out, f.y + dy * f.reach * out + f.reach * 0.42 * age * age];
}

/* Burst `f` ({x, y, reach, rays}) at `age` 0 to 1. `glow` is its sparkGlow. */
function drawBurst(g, f, age, glow, color) {
  const fade = age < 0.45 ? 1 : 1 - (age - 0.45) / 0.55;
  // all the tails in one stroke: cheap enough for the wall
  g.globalAlpha = 0.55 * fade;
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.2, f.reach * 0.009);
  g.beginPath();
  f.rays.forEach((ray) => {
    const [ax, ay] = burstSpark(f, ray, Math.max(0, age - 0.09));
    const [bx, by] = burstSpark(f, ray, age);
    g.moveTo(ax, ay); g.lineTo(bx, by);
  });
  g.stroke();
  const s = f.reach * (0.075 - 0.035 * age);
  g.globalAlpha = fade;
  f.rays.forEach((ray) => {
    const [x, y] = burstSpark(f, ray, age);
    g.drawImage(glow, x - s, y - s, s * 2, s * 2);
  });
  g.fillStyle = '#ffffff';
  g.beginPath();
  const q = Math.max(1, f.reach * 0.008);
  f.rays.forEach((ray) => {
    const [x, y] = burstSpark(f, ray, age);
    g.moveTo(x + q, y); g.arc(x, y, q, 0, 7);
  });
  g.fill();
  if (age < 0.16) {   // the flash as it opens
    const R = f.reach * 0.55;
    g.globalAlpha = 1 - age / 0.16;
    g.drawImage(glow, f.x - R, f.y - R, R * 2, R * 2);
  }
}

/* Play the scene on `canvas`. `o`: days, color, still (reduced motion: the
   finished picture, no movement), onDay(n), onLand(), onEnd(), onError(e). Returns
   stop().
   Time only runs while frames are drawn, so a tab in the background pauses
   instead of skipping to the end. */
function streakScene(canvas, o) {
  const g = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bulbs = streakBulbs(o.days, streakBulbCount(o.days));
  let W = 0;
  let H = 0;
  let unit = 1;
  let left = 0;
  let top = 0;
  const sized = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === W && h === H) return;
    W = w; H = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    // tall screens give the number their width, wide ones their height
    unit = Math.min((W * (W < H ? 0.8 : 0.62)) / bulbs.w, (H * (W < H ? 0.3 : 0.42)) / bulbs.h);
    left = (W - bulbs.w * unit) / 2;
    top = H * (W < H ? 0.2 : 0.13);
  };

  const halo = sparkGlow(o.color);
  const COLORS = [o.color, '#ffd98a', '#fff4dc', '#ff8fb0', '#8ae0ad'];
  const sparks = COLORS.map(sparkGlow);
  const bursts = [];
  let nextBurst = STREAK_T.land;
  let shot = 0;

  const dot = (x, y, r, color, a) => {
    g.globalAlpha = a; g.fillStyle = color;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  };

  const addBurst = (t) => {
    // turn about, so both sides (tall screens: above and below) stay busy and
    // the words in the middle stay clear
    const wide = W >= H;
    const side = shot % 2 === 0;
    const x = wide ? W * (side ? 0.05 + Math.random() * 0.13 : 0.82 + Math.random() * 0.13)
      : W * (0.12 + Math.random() * 0.76);
    const y = wide ? H * (0.14 + Math.random() * 0.56)
      : H * (side ? 0.05 + Math.random() * 0.09 : 0.86 + Math.random() * 0.08);
    const reach = Math.min(W, H) * (0.2 + Math.random() * 0.12);
    bursts.push({ t, x, y, reach, c: shot % COLORS.length, rays: burstRays(64) });
    shot++;
  };

  const draw = (t) => {
    sized();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const lit = streakProgress(t) * bulbs.pts.length;
    const r = Math.max(2.4, Math.min(unit * 0.034, 11));
    const since = t - STREAK_T.land;
    // one swell of light as the last bulb comes on
    const swell = since > 0 ? Math.max(0, 1 - since / 0.9) : 0;
    bulbs.pts.forEach(([px, py], i) => {
      const x = left + px * unit;
      const y = top + py * unit;
      if (i >= lit) { dot(x, y, r * 0.8, '#ffffff', 0.13); return; }
      const fresh = Math.max(0, 1 - (lit - i) / 5) * (since < 0 ? 1 : 0);
      const tw = o.still ? 0.9 : 0.84 + 0.16 * Math.sin(t * 3.1 + i * 2.4);
      const R = r * (6 + 5 * fresh + 6 * swell);
      g.globalAlpha = tw;
      g.drawImage(halo, x - R, y - R, R * 2, R * 2);
      dot(x, y, r * (1 + 0.5 * fresh + 0.35 * swell), o.color, tw);
      dot(x, y, r * 0.62 * (1 + 0.5 * fresh), '#ffffff', 0.92 * tw);
    });
    for (let b = bursts.length - 1; b >= 0; b--) {
      const f = bursts[b];
      const age = (t - f.t) / 1.9;
      if (age >= 1) { bursts.splice(b, 1); continue; }
      drawBurst(g, f, age, sparks[f.c], COLORS[f.c]);
    }
    g.globalAlpha = 1;
  };

  let t = 0;
  let last = null;
  let raf = 0;
  let day = -1;
  let landed = false;
  const step = (now) => {
    t += last === null ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now;
    // still: the finished picture from the start, on the same clock
    const at = o.still ? STREAK_T.end : t;
    const d = Math.floor(streakProgress(at) * o.days);
    if (d !== day) { day = d; o.onDay(d); }
    if (!landed && t >= (o.still ? 1.5 : STREAK_T.land)) { landed = true; o.onLand(); }
    if (!o.still && t >= nextBurst && t < STREAK_T.end - 1.9) {
      addBurst(t);
      nextBurst = t + 0.3 + Math.random() * 0.35;
    }
    draw(at);
    return t < STREAK_T.end;
  };
  const frame = (now) => {
    raf = 0;
    let more;
    try { more = step(now); } catch (e) { o.onError(e); return; }
    if (more) raf = requestAnimationFrame(frame); else o.onEnd();
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
