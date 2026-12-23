/* The picture moment: twice an hour, when nobody has touched the wall for a
   while, the cards fade for a few seconds so the whole seasonal picture shows,
   with its lights and whatever is falling. Any touch brings the cards straight
   back and still does what it was meant to do: a chore is never two taps.

   It is one body class (pic); styles.css does the fading. Never on a phone, at
   night, with motion off, over something open, or while the wall has something
   to say that will not wait (picQuiet). Each screen can turn it off (Settings,
   Screen). picSlot and picQuiet are pure; the rest reads hub.js at call time. */

const PIC_AFTER_MS = 300000;      // this long without a touch
const PIC_FOR_MS = 9600;          // the slow fade out is inside this
const PIC_MINUTES = [5, 40];      // clear of the visiting bird's times (winter.js)

let picDone = null;               // the last slot shown, so each comes once
let picUntil = 0, picAsked = false;
let picTouch = Date.now();        // a page that just loaded waits its turn too

/* The moment due at `now` as a name used once, or null. */
function picSlot(now) {
  const d = new Date(now), m = d.getMinutes();
  return PIC_MINUTES.includes(m) ? `${d.toDateString()} ${d.getHours()}:${m}` : null;
}

/* Is there nothing on the "right now" line someone may be about to read?
   Chores left and an event more than 15 minutes away can wait ten seconds. */
function picQuiet(items) {
  return items.every((i) => i.go === 'chores' || (i.go === 'event' && i.tone !== 'warn'));
}

const picOn = () => document.body.classList.contains('pic');
const picPref = () => document.documentElement.getAttribute('data-picture') !== 'off';

/* Is there a picture to show, on a screen that can show it? Settings asks this
   too, before it offers Show me. */
function picReady() {
  const look = document.documentElement.getAttribute('data-look');
  return !!look && look !== 'none' && !phoneLayoutActive()
    && !document.body.classList.contains('is-night')
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
const picCan = () => picReady() && !surfaceOpen();

function picWanted(now) {
  if (!picPref() || !hubData || !picCan()) return false;
  // notices that live inside the cards, so a faint card would hide them
  if (farTrouble(hubData.calendar, [...renderFailed].some((k) => k !== 'picTick')).length) return false;
  const down = document.body.dataset.conn === 'down' ? hubDataAt : null;
  return picQuiet(nowItems({ hub: hubData, laundry: laundryData, fleet: fleetData, on: featureEnabled, today: todayISO(),
    hubStale: now - hubDataAt > NOW_HUB_STALE_MS, fleetStale: fleetFails > 0, down,
    newYear: typeof nyGreeting === 'function' ? nyGreeting(now) : 0 }, now));
}

function picEnter(now = Date.now(), asked = false) {
  picUntil = now + PIC_FOR_MS;
  picAsked = asked;
  document.body.classList.add('pic');
}

function picLeave() { document.body.classList.remove('pic'); }

/* Once a second, from the clock. */
function picTick(now = Date.now()) {
  if (picOn()) {
    // one asked for from Settings plays out whatever the wall has to say. A clock
    // set back must not hold the cards faint until it catches up again.
    if (now >= picUntil || now < picUntil - PIC_FOR_MS || !(picAsked ? picCan() : picWanted(now))) picLeave();
    return;
  }
  const slot = picSlot(now);
  if (!slot || slot === picDone) return;
  if (now - Math.max(lastInteraction, picTouch) < PIC_AFTER_MS || !picWanted(now)) return;
  picDone = slot;
  picEnter(now);
}

/* It never stops the tap: the cards are only faint, not gone. A mouse wheel
   counts as someone near too, which hub.js's own lastInteraction leaves out. */
for (const type of ['pointerdown', 'keydown', 'wheel']) {
  document.addEventListener(type, () => { picTouch = Date.now(); if (picOn()) picLeave(); }, { capture: true, passive: true });
}
