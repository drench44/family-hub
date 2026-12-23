/* Winter's small moving things, and the twinkle on every strand of lights.
   Spring borrows the bird (a robin) and the wind (its petals lean), and summer
   does too (a yellow finch, dandelion seeds). One at a
   time and rare, so the wall feels alive without asking to be watched:

   - about once a minute, one bulb on the lights flares and settles (any season
     that hangs a strand);
   - on a winter look, a drop falls from one icicle about once a minute while it
     is above freezing outside;
   - every four minutes the snow leans in a breath of wind;
   - every ten minutes a gust catches the falling leaves (fall and Thanksgiving);
   - every twelve minutes on a Halloween look a pair of eyes opens in an empty
     title row, blinks once and is gone;
   - four times a day a cardinal hops up on a card's top edge for a minute, in
     the empty stretch between a title and its button, never on a camera;
   - frost in the cards' lower right corners grows through the evening and
     melts back by noon.

   All of it sits in or follows the front season layer, which CSS takes away on
   a dim wall and for reduced motion. The wn...Slot, wnFrost and wnIcyDrip
   functions are pure; the rest reads hub.js at call time. */

const WN_TWINKLE_MS = 60000, WN_DRIP_MS = 70000, WN_GUST_MS = 240000;
const WN_LEAF_GUST_MS = 600000, WN_LEAF_GUST_FOR = 3000, WN_EYES_MS = 720000, WN_EYES_W = 52, WN_EYES_H = 23;
const WN_BIRD_TIMES = [[8, 20], [10, 50], [13, 35], [16, 10]];
const WN_BIRD_LATE_MS = 120000;   // a page opened or lit up just after still sees it
const WN_BIRD_MS = 62000, WN_BIRD_W = 46;
/* The bulbs of one strand tile (seasons/lights-*strand.svg, 230 x 42), and the
   tips of the long icicles in icicles.webp, as fractions of its tile. */
const WN_BULBS = { w: 230, h: 42, at: [[29, 19.5], [86, 24.3], [144, 24.3], [201, 19.5]] };
const WN_TIPS = { w: 400, h: 34, at: [[0.209, 0.93], [0.421, 0.86], [0.582, 0.98], [0.864, 0.8]] };

/* The visit due at `now` as a name used once, or null. */
function wnBirdSlot(now) {
  const d = new Date(now);
  for (const [h, m] of WN_BIRD_TIMES) {
    const late = now - new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
    if (late >= 0 && late < WN_BIRD_LATE_MS) return `${d.toDateString()} ${h}:${m}`;
  }
  return null;
}

/* How wide the lower right frost is, in px: 150 by day, 200 through the night.
   It grows from 5 to 11 in the evening and melts from 6 to noon. */
function wnFrost(now) {
  const d = new Date(now), h = d.getHours() + d.getMinutes() / 60;
  const k = h >= 23 || h < 6 ? 1 : h >= 17 ? (h - 17) / 6 : h < 12 ? (12 - h) / 6 : 0;
  return Math.round(150 + 50 * k);
}

/* Ice drips only when the feed says it is above freezing right now. */
function wnIcyDrip(wx) {
  if (!wx || !wx.available || wx.stale || wx.temp == null || wx.temp === '') return false;
  const t = Number(wx.temp);
  return Number.isFinite(t) && t > (/c/i.test(String(wx.unit || '')) ? 0 : 32);
}

/* Where a strip's repeated picture puts one point: `background-repeat: round`
   fits a whole number of tiles, stretching each a little. */
function wnTilePoints(strip, art) {
  const tile = art.w * strip.h / art.h;
  const n = Math.max(1, Math.round(strip.w / tile)), w = strip.w / n;
  const out = [];
  for (let i = 0; i < n; i++) for (const [x, y] of art.at) {
    out.push([strip.x + (i + (x > 1 ? x / art.w : x)) * w, strip.y + (y > 1 ? y / art.h : y) * strip.h]);
  }
  return out;
}

const wnLook = () => String(document.documentElement.getAttribute('data-look') || '');
const wnPick = (list, slot) => list[(slot * 7919) % list.length];

/* The wall shrinks itself to fit a narrower screen (fitWall): boxes measure in
   screen px, while the sizes styles.css gives are the wall's own. */
function wnZoom() {
  const wrap = document.querySelector('.wrap');
  return Number(wrap && wrap.style.zoom) || 1;
}

/* What hangs under the top bar, in screen px (the numbers are .topbar::after's
   in styles.css), or null while the bar is scrolled away on a phone. `h` is
   the hanging picture's own height: 42 for the lights, 34 for the ice. */
function wnStrip(h) {
  const bar = document.querySelector('.topbar');
  if (!bar) return null;
  const b = bar.getBoundingClientRect(), z = wnZoom();
  if (document.body.classList.contains('far')) return { x: b.left, y: b.top - 14 * z, w: b.width, h: 58 * z };
  return b.bottom < 30 ? null : { x: b.left + 16 * z, y: b.bottom - 5 * z, w: b.width - 32 * z, h: h * z };
}

/* The empty stretches of the title rows: past a title, up to its button if it
   has one, down to the top edge of the card below. */
function wnGaps() {
  const out = [];
  for (const row of document.querySelectorAll('.wrap .shead')) {
    const box = row.getBoundingClientRect();
    const card = row.parentElement && row.parentElement.querySelector('.card');
    if (!box.width || !card) continue;
    let x0 = box.left, x1 = box.right;
    for (const el of row.children) {
      if (el.classList.contains('wn-bird')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      if (el.classList.contains('act')) x1 = Math.min(x1, r.left);
      else x0 = Math.max(x0, r.right);
    }
    const c = card.getBoundingClientRect();
    const drop = c.top - box.bottom;
    if (c.width && drop >= 0 && drop < 40) out.push({ row, x0: x0 + 10, x1: x1 - 10, top: box.top, floor: c.top, cams: !!row.closest('.tiles') });
  }
  return out;
}

/* A front layer piece, or null when CSS hides it (a dim wall, reduced motion,
   another season) or something covers the page. */
function wnPiece(cls) {
  const el = document.querySelector(`body > .season-fx .${cls}`);
  return el && typeof el.animate === 'function' && el.offsetWidth && !document.hidden && !surfaceOpen() ? el : null;
}

function wnTwinkle(slot) {
  const el = wnPiece('wn-wink'), strip = wnStrip(WN_BULBS.h);
  if (!el || !strip) return;
  const [x, y] = wnPick(wnTilePoints(strip, WN_BULBS), slot);
  const at = `translate3d(${Math.round(x - el.offsetWidth / 2)}px, ${Math.round(y - el.offsetWidth / 2)}px, 0)`;
  const f = (opacity, s, offset) => ({ opacity, offset, transform: `${at} scale(${s})` });
  el.animate([f(0, 0.6, 0), f(1, 1, 0.3), f(0.35, 0.85, 0.5), f(0.9, 1, 0.65), f(0, 0.7, 1)], { duration: 2600, easing: 'ease-in-out' });
}

function wnDrip(slot) {
  const el = wnPiece('wn-drop'), strip = wnStrip(WN_TIPS.h);
  if (!el || !strip || document.body.classList.contains('far')) return;
  // only where nothing is written under the ice
  const gaps = wnGaps();
  const free = wnTilePoints(strip, WN_TIPS).map(([x, y]) => [x, y, gaps.find((g) => x > g.x0 && x < g.x1 && g.floor > y + 12 && g.floor < y + 90)])
    .filter((p) => p[2]);
  if (!free.length) return;
  const [x, y, gap] = wnPick(free, slot);
  const at = (dy, s, opacity, offset, easing = 'linear') => ({ offset, opacity, easing, transform: `translate3d(${Math.round(x - el.offsetWidth / 2)}px, ${Math.round(y - 3 + dy)}px, 0) scale(${s})` });
  const fall = gap.floor - y - 6;
  // it swells on the tip, lets go and falls faster and faster
  el.animate([at(0, 0.2, 0, 0), at(1, 0.7, 0.9, 0.45), at(3, 1, 1, 0.8, 'cubic-bezier(.5, 0, .9, .6)'), at(fall, 1, 0.9, 0.98), at(fall, 0.6, 0, 1)], { duration: 2400 });
}

function wnGust(slot) {
  if (!wnPiece('wn-drop')) return;
  const lean = slot % 2 ? 1 : -1;
  for (const el of document.querySelectorAll('body > .season .sn-snow.back, body > .season-fx .sn-snow.front, body > .season .sn-petals, body > .season .sn-seeds')) {
    // snow clipped to a window stays put: its clip would lean into the room
    if (!el.offsetWidth || (el.dataset && el.dataset.where)) continue;
    el.animate([0, 9, 6, 11, 0].map((a, i) => ({ transform: `skewX(${a * lean}deg)`, offset: [0, 0.3, 0.5, 0.65, 1][i] })),
      // on top of the steady lean of a windy day (sky.js), never instead of it
      { duration: 9000, easing: 'ease-in-out', composite: 'add' });
  }
}

/* The same leaves, for three seconds: they lean and hurry, then settle back. */
function wnLeafGust(slot) {
  if (!wnPiece('sn-leaves')) return;
  const lean = slot % 2 ? 1 : -1;
  for (const el of document.querySelectorAll('body > .season .sn-leaves, body > .season-fx .sn-leaves')) {
    if (!el.offsetWidth) continue;
    el.animate([0, 11, 8, 12, 0].map((a, i) => ({ transform: `skewX(${a * lean}deg)`, offset: [0, 0.3, 0.5, 0.65, 1][i] })),
      { duration: WN_LEAF_GUST_FOR + 1000, easing: 'ease-in-out', composite: 'add' });
    const falling = el.getAnimations({ subtree: true }).filter((a) => a.animationName);
    const pace = (rate) => { for (const a of falling) a.updatePlaybackRate(rate); };
    pace(2.6);
    setTimeout(() => pace(1), WN_LEAF_GUST_FOR);
  }
}

/* A pair of eyes just above a card's edge, where no words are and no camera is. */
function wnEyes(slot) {
  const el = wnPiece('sn-eyes');
  if (!el || document.body.classList.contains('far')) return;
  const room = wnGaps().filter((g) => !g.cams && g.x1 - g.x0 >= WN_EYES_W + 24 && g.top > 30 && g.floor < window.innerHeight);
  if (!room.length) return;
  const g = wnPick(room, slot);
  const x = Math.round(g.x0 + (g.x1 - g.x0 - WN_EYES_W) * (0.3 + (slot % 5) / 10)), y = Math.round(g.floor - WN_EYES_H - 3);
  const f = (offset, opacity, open) => ({ offset, opacity, transform: `translate3d(${x}px, ${y}px, 0) scaleY(${open})` });
  el.animate([f(0, 0, 0.1), f(0.12, 1, 1), f(0.52, 1, 1), f(0.55, 1, 0.06), f(0.58, 1, 1), f(0.9, 1, 1), f(1, 0, 0.1)], { duration: 5200, easing: 'ease-in-out' });
}

/* One visit. False when nobody could see it or there is no room; the next
   second tries again until it is too late. The bird lives in the title row, so
   it scrolls with the card it stands on, and its box ends at the card's edge,
   so it comes up from behind the card. Most cards are painted afresh every
   minute, title and all: the bird steps into the new title before the screen
   is drawn, its visit still running, or leaves if there is no room any more. */
function wnBird(slotName) {
  if (!wnPiece('wn-drop') || document.body.classList.contains('far') || document.querySelector('.wn-bird')) return false;
  const z = wnZoom(), wide = WN_BIRD_W * z;
  const room = wnGaps().filter((g) => !g.cams && g.x1 - g.x0 >= wide + 24 * z && g.top > 30 && g.floor < window.innerHeight * 0.8);
  if (!room.length) return false;
  let n = 0;
  for (const ch of slotName) n = (n * 31 + ch.charCodeAt(0)) % 9973;
  const g = room[n % room.length];
  const box = document.createElement('span');
  box.className = 'wn-bird';
  box.setAttribute('aria-hidden', 'true');
  const left = g.x0 + (g.x1 - g.x0 - wide) * (0.35 + (n % 7) / 20);
  const sink = wnLook().startsWith('winter-') ? 3 : 1;   // feet in the snow on the edge, or on the bare edge
  const settle = (gap) => {
    const home = gap.row.getBoundingClientRect();
    box.style.left = `${Math.round((left - home.left) / z)}px`;
    box.style.top = `${Math.round((gap.floor - home.top) / z - 58 + sink)}px`;
    gap.row.appendChild(box);
  };
  const bird = document.createElement('b');
  box.appendChild(bird);
  const p = (ms, x, y, face, easing = 'ease-out') => ({ offset: ms / WN_BIRD_MS, easing, transform: `translate3d(${x}px, ${y}px, 0) scaleX(${face})` });
  const hop = (ms, x0, x1, f0, f1) => [p(ms, x0, 0, f0), p(ms + 130, (x0 + x1) / 2, -7, f0, 'steps(1, end)'), p(ms + 131, (x0 + x1) / 2, -7, f1, 'ease-in'), p(ms + 260, x1, 0, f1, 'steps(1, end)')];
  const done = bird.animate([
    p(0, 0, 50, 1), p(260, 0, -7, 1, 'ease-in'), p(420, 0, 0, 1, 'steps(1, end)'),
    ...hop(9000, 0, 7, 1, 1), ...hop(9500, 7, 12, 1, 1), ...hop(21000, 12, 12, 1, -1), ...hop(33000, 12, 3, -1, -1), ...hop(47000, 3, 3, -1, 1),
    p(61300, 3, 0, 1), p(61520, 5, -8, 1, 'ease-in'), p(WN_BIRD_MS, 8, 52, 1),
  ], { duration: WN_BIRD_MS });
  const host = g.row.parentElement;
  const repaint = new MutationObserver(() => {
    if (box.isConnected) return;
    const next = wnGaps().find((x) => x.row.parentElement === host);
    if (next && left >= next.x0 && left + wide <= next.x1) settle(next);
    else done.cancel();
  });
  const gone = () => { repaint.disconnect(); box.remove(); };
  done.onfinish = gone;
  done.oncancel = gone;
  settle(g);
  repaint.observe(host, { childList: true });
  return true;
}

const wnSeen = {};
let wnBirdCame = '', wnFrostWas = '';

/* true once each time the clock enters a new slot; the slot a page opens in
   does not count, so nothing happens the moment it loads. */
function wnDue(name, slot) {
  const first = !(name in wnSeen), fresh = !first && wnSeen[name] !== slot;
  wnSeen[name] = slot;
  return fresh;
}

/* Once a second, from the clock. */
function winterTick(now = Date.now()) {
  const winter = wnLook().startsWith('winter-'), mild = winter || /^(spring|easter|summer)-/.test(wnLook());
  const frost = winter ? `${wnFrost(now)}px` : '';
  if (frost !== wnFrostWas) {
    wnFrostWas = frost;
    if (frost) document.documentElement.style.setProperty('--sn-frost-br', frost);
    else document.documentElement.style.removeProperty('--sn-frost-br');
  }
  const twinkle = Math.floor(now / WN_TWINKLE_MS), drip = Math.floor(now / WN_DRIP_MS), gust = Math.floor(now / WN_GUST_MS);
  if (wnDue('twinkle', twinkle)) wnTwinkle(twinkle);
  if (wnDue('drip', drip) && winter && wnIcyDrip(weatherData)) wnDrip(drip);
  if (wnDue('gust', gust) && mild) wnGust(gust);
  const blow = Math.floor(now / WN_LEAF_GUST_MS), peek = Math.floor(now / WN_EYES_MS);
  if (wnDue('blow', blow) && /^(fall|thanksgiving)-/.test(wnLook())) wnLeafGust(blow);
  if (wnDue('peek', peek) && wnLook().startsWith('halloween-')) wnEyes(peek);
  const visit = mild ? wnBirdSlot(now) : null;
  if (visit && visit !== wnBirdCame && wnBird(visit)) wnBirdCame = visit;
}
