/* Christmas, the parts that know the date. Two small things, only while a
   Christmas look paints:

   - "3 sleeps" beside the clock until Christmas Eve, "Merry Christmas" on the
     day (in full on the far view).
   - Santa's sleigh crosses the strip under the top bar, above the cards: 6
     and 8 in the evening, and every half hour on Christmas Eve.

   xmasSleeps, xmasWords and sleighSlot are pure; the rest reads hub.js at call
   time. */

const SLEIGH_LATE_MS = 120000;   // a page opened or lit up just after still sees it
const SLEIGH_S = 14;

/* Nights until December 25: 1 on Christmas Eve, 0 on the day, null outside
   December 1 to 25. This screen's own date. */
function xmasSleeps(now) {
  const d = new Date(now);
  return d.getMonth() === 11 && d.getDate() <= 25 ? 25 - d.getDate() : null;
}

/* What to say, or ''. `long` is the far view's, with room for all of it. */
function xmasWords(now, long) {
  const n = xmasSleeps(now);
  if (n === null) return '';
  if (n === 0) return 'Merry Christmas';
  const nights = n === 1 ? '1 sleep' : `${n} sleeps`;
  return long ? `${nights} until Christmas` : nights;
}

/* The flight due at `now` as a name used once ("24 17:30"), or null. */
function sleighSlot(now) {
  const n = xmasSleeps(now);
  if (!n) return null;                      // not on Christmas Day: he is home
  const d = new Date(now), h = d.getHours();
  const eve = n === 1;
  if (eve ? h < 17 : h !== 18 && h !== 20) return null;
  const start = new Date(d.getFullYear(), 11, d.getDate(), h, eve && d.getMinutes() >= 30 ? 30 : 0).getTime();
  return now - start < SLEIGH_LATE_MS ? `${d.getDate()} ${h}:${new Date(start).getMinutes()}` : null;
}

const xmasLook = () => String(document.documentElement.getAttribute('data-look') || '').startsWith('christmas-');
const xmasGreeting = (now, long) => (xmasLook() ? xmasWords(now, long) : '');

let sleighFlown = '';

/* Once a second, from the clock. */
function xmasTick(now = Date.now()) {
  const el = document.getElementById('clock-sleeps');
  if (el) {
    // a birthday takes the spot for the day (bday.js); the far view has room for both
    const words = typeof bdayGreeting === 'function' && bdayGreeting(now) ? '' : xmasGreeting(now);
    if (el.textContent !== words) {
      el.textContent = words;
      el.title = xmasGreeting(now, true);
    }
    el.hidden = !words;
    el.classList.toggle('day', xmasSleeps(now) === 0);
  }
  const slot = xmasLook() ? sleighSlot(now) : null;
  if (slot && slot !== sleighFlown && sleighFly()) sleighFlown = slot;
}

/* One pass, left to right, climbing and then leveling off. False when nobody
   could see it (CSS hides it on a dim wall and for reduced motion, a page may
   be open over it, or a phone is scrolled past the strip or on its Cameras
   tab, where a camera sits right under the bar); the next second tries again
   until it is too late. */
function sleighFly() {
  const el = document.querySelector('body > .season-fx .sn-sleigh');
  const bar = document.querySelector('.topbar');
  if (!el || !bar || typeof el.animate !== 'function' || document.hidden || surfaceOpen()
      || !el.offsetWidth   // display: none, on it or on its layer
      || (phoneLayoutActive() && document.body.dataset.tab === 'cams')) return false;
  const under = bar.getBoundingClientRect().bottom;
  if (under < 30) return false;
  // the far view hides the bar, and its lights hang where the bar was
  const top = Math.round(document.body.classList.contains('far') ? 30 : under + 2);
  const w = window.innerWidth, own = el.offsetWidth;
  const at = (k, y, deg) => ({ transform: `translate3d(${Math.round(-own + (w + own * 2) * k)}px, ${top + y}px, 0) rotate(${deg}deg)`, offset: k });
  el.animate([at(0, 6, -2), at(0.3, 2, -1), at(0.55, 0, 0), at(0.8, 1, 0.5), at(1, 3, 1)],
    { duration: SLEIGH_S * 1000 * Math.max(0.6, Math.min(1, w / 1920)), easing: 'linear' });
  return true;
}
