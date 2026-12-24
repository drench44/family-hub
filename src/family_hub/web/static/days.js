/* Special days: the one list of dates that add something to a season's look.
   Each day adds one thing, the rest of the wall stays the same so the chores
   still read. Christmas and New Year's Eve have files of their own (xmas.js,
   newyear.js), because they keep time to the minute.

   dayTick() writes the day's name on <html data-day>, only while a look of its
   own season paints, and styles.css does the rest:

   - first-fall: a few more leaves, all day.
   - halloween-night: October 31 from 5pm, more bats, the lights breathe
     slowly, and the spider visits twice as often (hub.js spiderDrop).
   - thanksgiving: a warmer light, and the season's piece in the empty space
     (cornerTick finds it) is a steaming pie.

   A birthday (bday.js) can fall in any season, so it is not in the list; it
   only takes over the piece. dayName, cornerPiece and cornerSpot are pure; the rest reads the page. */

/* The date fall starts here: the September equinox, Meeus' mean formula, good
   to about a quarter of an hour. */
function firstOfFall(year) {
  const y = (year - 2000) / 1000;
  const jd = 2451810.21715 + 365242.01767 * y - 0.11575 * y * y + 0.00337 * y ** 3 + 0.00078 * y ** 4;
  return new Date((jd - 2440587.5) * 86400000);
}

const SPECIAL_DAYS = [
  { name: 'first-fall', look: 'fall-', on: (d) => d.toDateString() === firstOfFall(d.getFullYear()).toDateString() },
  { name: 'halloween-night', look: 'halloween-', on: (d) => d.getMonth() === 9 && d.getDate() === 31 && d.getHours() >= 17 },
  // the fourth Thursday of November
  { name: 'thanksgiving', look: 'thanksgiving-', on: (d) => d.getMonth() === 10 && d.getDay() === 4 && d.getDate() >= 22 && d.getDate() <= 28 },
];

/* The special day at `now` while `look` paints, or ''. */
function dayName(now, look) {
  const d = new Date(now);
  const day = SPECIAL_DAYS.find((s) => String(look || '').startsWith(s.look) && s.on(d));
  return day ? day.name : '';
}

/* ---- a piece in the empty space ----
   A cutout stands on the bottom edge of the screen under the column with the
   most room below its last card, and nowhere when none has enough: it is
   there to fill dead space, never to sit under words. Each season has one. A
   day's own piece (the pie, a birthday cake) comes once a year, so when every
   column is full its top still peeks up over the edge. */
const CORNER_MS = 5000, CORNER_AIR = 40, CORNER_W = 300, CORNER_H = 230, CORNER_LEAST = 0.55;
const CORNER_PEEK = 0.8, CORNER_PEEK_LEAST = 48;   // its size, and the least room it peeks into

const CORNER_PIECES = {
  'fall-': 'pumpkins', 'halloween-': 'lantern', 'thanksgiving-': 'wheat', 'christmas-': 'gifts', 'newyear-': 'hats', 'winter-': 'pine',
  'valentine-': 'roses', 'spring-': 'tulips', 'easter-': 'eggs', 'summer-': 'lemonade', 'july-': 'lemonade',
  'birthday-': 'cake',
};
/* How far up its box each day's piece reaches, so a peek shows the piece and not the air over it. */
const CORNER_TOPS = { pie: 150, cake: 228 };

/* Which piece goes with `look` on special day `day`: its name, or ''. */
function cornerPiece(look, day, birthday) {
  const l = String(look || '');
  if (!l || l === 'none') return '';
  if (birthday) return 'cake';
  if (day === 'thanksgiving') return 'pie';
  const season = Object.keys(CORNER_PIECES).find((p) => l.startsWith(p));
  return season ? CORNER_PIECES[season] : '';
}

/* Where it goes: { x, k, y } (its middle, its size against the full 300 by 230,
   and how far below the edge it sits), or null. `columns` are { left, right,
   bottom } on the screen; `top` lets it peek. */
function cornerSpot(columns, height, top) {
  let best = null, peek = null;
  for (const c of columns) {
    const room = height - c.bottom, x = Math.round((c.left + c.right) / 2);
    const k = Math.min(1, (room - CORNER_AIR) / CORNER_H, (c.right - c.left) / CORNER_W);
    if (k >= CORNER_LEAST && (!best || k > best.k)) best = { x, k, y: 0 };
    if (top && room >= CORNER_PEEK_LEAST && c.right - c.left >= CORNER_W * CORNER_PEEK && (!peek || room > peek.room)) {
      peek = { x, k: CORNER_PEEK, y: Math.max(0, Math.round(top * CORNER_PEEK - (room - 8))), room };
    }
  }
  return best || (peek && { x: peek.x, k: peek.k, y: peek.y });
}

/* Every column on the wall and how far down its cards reach. */
function cornerColumns() {
  const out = [];
  for (const col of document.querySelectorAll('.wrap .hub-grid > *')) {
    const parts = [...(col.classList.contains('card') ? [col] : col.querySelectorAll('.card, .shead'))]
      .map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (parts.length) out.push({ left: Math.min(...parts.map((r) => r.left)), right: Math.max(...parts.map((r) => r.right)), bottom: Math.max(...parts.map((r) => r.bottom)) });
  }
  // two sections stacked in one column (the calendar over the to-dos) are one
  // column: what counts is the lowest card anywhere above that spot
  return out.map((c) => ({ ...c, bottom: Math.max(...out.filter((o) => o.left < c.right && o.right > c.left).map((o) => o.bottom)) }));
}

let cornerDue = 0, cornerWas = '';
function cornerTick(now) {
  const root = document.documentElement;
  // a phone scrolls its one column, so it has no empty space to fill
  const piece = phoneLayoutActive() ? '' : cornerPiece(root.getAttribute('data-look'), root.getAttribute('data-day'),
    typeof bdayGreeting === 'function' && !!bdayGreeting(now));
  // another piece, view or window size measures again at once, or the old spot could be under words
  const was = [piece, document.body.classList.contains('far'), window.innerWidth, window.innerHeight].join();
  if (was === cornerWas && now < cornerDue && cornerDue - now <= CORNER_MS) return;
  const el = document.querySelector('body > .season .sn-corner');
  if (!el) return;
  const spot = piece ? cornerSpot(cornerColumns(), window.innerHeight, CORNER_TOPS[piece]) : null;
  if (spot) {
    el.setAttribute('data-piece', piece);
    el.style.setProperty('--cx', `${spot.x}px`);
    el.style.setProperty('--ck', spot.k.toFixed(2));
    el.style.setProperty('--cy', `${spot.y}px`);
  }
  el.classList.toggle('on', !!spot);
  // last, so a step that breaks fails every second and stays in the header's count
  cornerWas = was;
  cornerDue = now + CORNER_MS;
}

/* Once a second, from the clock. */
function dayTick(now = Date.now()) {
  const root = document.documentElement;
  const name = dayName(now, root.getAttribute('data-look'));
  if ((root.getAttribute('data-day') || '') !== name) {
    if (name) root.setAttribute('data-day', name);
    else root.removeAttribute('data-day');
  }
  cornerTick(now);
}
