// New Year's (newyear.js): when midnight plays, what closes it, and where the
// week's fireworks may go. Run with `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const src = (f) => readFileSync(join(dir, f), 'utf8');
const EVE = (h, m = 0, s = 0) => new Date(2026, 11, 31, h, m, s).getTime();
const DAY = (h, m = 0, s = 0) => new Date(2027, 0, 1, h, m, s).getTime();

function el() {
  const s = new Set(['hidden']);
  return {
    innerHTML: '', style: {}, clientWidth: 1920, clientHeight: 1080,
    classList: { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)),
      contains: (c) => s.has(c), toggle: (c, on) => (on ? s.add(c) : s.delete(c)) },
  };
}

function hub({ now = EVE(23, 59, 30), look = 'newyear-castle', still = false, ctx = {} } = {}) {
  const els = { 'ny-moment': el(), 'ny-words': el(), 'ny-canvas': el() };
  const calls = { drawImage: 0, fillRect: 0, stroke: 0 };
  const g = new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : () => { if (k in calls) calls[k] += 1; }), set: () => true });
  els['ny-canvas'].getContext = () => g;
  const queue = [], errors = [];
  class Clock extends Date {
    constructor(...a) { if (a.length) super(...a); else super(box.now); }
    static now() { return box.now; }
  }
  const box = {
    now, look, still, Math, String, Number, Array, Promise, Set, JSON, Date: Clock, calls, errors, queue, frameAt: 0,
    console: { error: (...a) => errors.push(a), warn() {} },
    window: { devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080, matchMedia: () => ({ matches: box.still }) },
    document: {
      hidden: false, documentElement: { getAttribute: () => box.look },
      getElementById: (id) => els[id] || null, createElement: () => ({ getContext: () => g }),
      querySelector: () => null, querySelectorAll: () => [],
    },
    hubData: null, hubDataAt: null, AWAY_FRESH_MS: 210000, phone: false, blocked: false, focus: [],
    lastInteraction: 0, idle: true, idleReturnEnabled: () => box.idle, openView: 'cameras', choreState: { editing: false }, personEditing: false, personOf: (v) => (String(v || '').startsWith('person:') ? v.slice(7) : null), typing: false, isTextField: () => box.typing,
    phoneLayoutActive: () => box.phone, momentBlocked: () => box.blocked, surfaceOpen: () => box.blocked,
    closeAllOverlays: () => { box.blocked = false; },
    modalShown: (id) => !!els[id] && !els[id].classList.contains('hidden'),
    dialogOpened: (id) => box.focus.push(`+${id}`), dialogClosed: (id) => box.focus.push(`-${id}`),
    requestAnimationFrame: (f) => queue.push(f), cancelAnimationFrame: () => { queue.length = 0; },
  };
  vm.createContext(box);
  vm.runInContext(src('streak.js'), box);
  vm.runInContext(src('newyear.js'), box);
  box.numbers = [];
  const bulbs = box.streakBulbs;
  box.streakBulbs = (t, n) => { box.numbers.push(t); return bulbs(t, n); };
  // the wall's clock and its frames run together: a tick a second, 20 frames a second
  const run = (s) => {
    for (let i = 0; i < s * 20; i++) {
      box.now += 50; box.frameAt += 50;
      if (box.now % 1000 === 0) box.nyTick();
      if (queue.length) queue.shift()(box.frameAt);
    }
  };
  return { box, els, run, open: () => box.modalShown('ny-moment'), words: () => els['ny-words'].innerHTML };
}

test('nyPhase: the last minute, the party, the greeting until 4, and nothing else all year', () => {
  const { nyPhase } = hub().box;
  const at = (t) => { const p = nyPhase(t); return p && [p.kind, p.year, p.left].filter((x) => x !== undefined).join(' '); };
  assert.equal(at(EVE(23, 58, 59)), null);
  assert.equal(at(EVE(23, 59, 0)), 'count 2027 60');
  assert.equal(at(EVE(23, 59, 59)), 'count 2027 1');
  assert.equal(at(EVE(23, 59, 59) + 999), 'count 2027 1', 'never a zero');
  assert.equal(at(DAY(0)), 'party 2027');
  assert.equal(at(DAY(0, 0, 22)), 'greet 2027');
  assert.equal(at(DAY(3, 59, 59)), 'greet 2027');
  assert.equal(at(DAY(4)), null);
  assert.equal(at(new Date(2026, 11, 30, 23, 59, 30).getTime()), null);
  assert.equal(at(new Date(2027, 0, 2, 0, 0, 5).getTime()), null);
  assert.equal(at(new Date(2027, 5, 30, 23, 59, 30).getTime()), null);
});

test('midnight: counts down, turns to the party, and closes itself into the greeting', () => {
  const h = hub({ now: EVE(23, 58, 58) });
  h.run(1);
  assert.equal(h.open(), false);
  h.run(3);
  assert.equal(h.open(), true);
  assert.match(h.words(), /until 2027/);
  assert.equal(h.box.calls.fillRect, 0, 'no confetti before midnight');
  assert.equal(h.box.calls.stroke, 0, 'and no fireworks');
  assert.equal(h.box.nyGreeting(h.box.now), 0, 'nor a greeting');
  h.run(60);
  assert.deepEqual(h.box.numbers.slice(-3), ['2', '1', '2027'], 'every second, down to the year');
  assert.equal(new Set(h.box.numbers).size, h.box.numbers.length, 'each once');
  assert.match(h.words(), /Happy New Year/);
  assert.ok(h.els['ny-moment'].classList.contains('landed'));
  h.run(5);
  assert.ok(h.box.calls.fillRect > 0, 'confetti');
  assert.ok(h.box.calls.stroke > 0, 'fireworks');
  h.run(20);
  assert.equal(h.open(), false);
  assert.equal(h.box.queue.length, 0, 'and stops asking for frames');
  assert.deepEqual(h.box.focus, ['+ny-moment', '-ny-moment']);
  assert.equal(h.box.nyGreeting(h.box.now), 2027);
  h.run(5);
  assert.equal(h.open(), false, 'once');
});

test('a tap closes it for the year, but not the tap already on its way', () => {
  const h = hub();
  h.run(1);
  h.box.nyClose(true);
  assert.equal(h.open(), true, 'too soon');
  h.run(3);
  h.box.nyClose(true);
  assert.equal(h.open(), false);
  h.run(40);
  assert.equal(h.open(), false, 'not at midnight either');
  assert.equal(h.box.nyGreeting(h.box.now), 2027, 'the greeting still comes');
});

test('it waits for a page in use, then joins at the right second', () => {
  const h = hub();
  h.box.blocked = true;
  h.box.lastInteraction = h.box.now;
  h.run(9);
  assert.equal(h.open(), false, 'somebody is using it');
  h.run(2);
  assert.equal(h.open(), true, 'left alone for ten seconds, the page goes home');
  assert.equal(h.box.numbers[0], '20', 'at the right second');
  for (const [why, over] of [['half typed', { typing: true }], ['Settings', { openView: 'settings' }],
    ['the chore list being edited', { choreState: { editing: true } }],
    ['one person\'s chores being edited', { openView: 'person:1', personEditing: true }], ['told to stay', { idle: false }]]) {
    const t = hub();
    Object.assign(t.box, { blocked: true }, over);
    t.run(20);
    assert.equal(t.open(), false, why);
  }
  const f = hub();
  f.els['chore-modal'] = el();
  f.els['chore-modal'].classList.remove('hidden');
  f.box.blocked = true;
  f.run(20);
  assert.equal(f.open(), false, 'a filled-in chore is not thrown away');
  const p = hub();
  Object.assign(p.box, { blocked: true, phone: true });
  p.run(20);
  assert.equal(p.open(), false, 'and a phone keeps its page');
  p.box.blocked = false;
  p.run(1);
  assert.equal(p.open(), true);
});

test('only under a New Year look, and never to an empty house', () => {
  const h = hub({ look: 'winter-bluebird' });
  h.run(3);
  assert.equal(h.open(), false);
  assert.equal(h.box.nyGreeting(DAY(1)), 0);
  const none = hub({ look: null });
  none.run(3);
  assert.equal(none.open(), false);
  const e = hub();
  e.box.hubData = { dim: { away: { enabled: true, dim: true } } };
  e.box.hubDataAt = e.box.now;
  e.box.blocked = true;
  e.run(3);
  assert.equal(e.open(), false, 'nobody home');
  assert.equal(e.box.blocked, true, 'and nothing on the wall is closed for it');
  e.box.blocked = false;
  const home = hub();
  home.box.hubData = { dim: { away: { enabled: true, dim: false } } };
  home.box.hubDataAt = home.box.now;
  home.run(1);
  assert.equal(home.open(), true, 'the switch is on and somebody is home');
  const old = hub();
  Object.assign(old.box, { hubData: e.box.hubData, hubDataAt: old.box.now - 211000 });
  old.run(1);
  assert.equal(old.open(), true, 'an old answer does not cancel midnight');
  e.box.phone = true;
  e.run(1);
  assert.equal(e.open(), true, 'a phone is in a hand');
  const g = hub();
  g.run(2);
  g.box.look = 'none';
  g.run(1);
  assert.equal(g.open(), false, 'the look was switched off while it played');
});

test('reduced motion: the numbers and the words, no fireworks and no confetti', () => {
  const h = hub({ now: EVE(23, 59, 57), still: true });
  h.run(10);
  assert.match(h.words(), /Happy New Year/);
  assert.equal(h.box.calls.fillRect, 0);
  assert.equal(h.box.calls.stroke, 0);
});

test('a drawing error stops the drawing, and the words still count and turn at midnight', () => {
  let n = 0;
  const h = hub({ now: EVE(23, 59, 40), ctx: { clearRect: () => { n += 1; throw new Error('lost'); } } });
  h.run(10);
  assert.equal(h.open(), true);
  assert.match(h.words(), />10<.*until 2027/);
  assert.equal(n, 1, 'one try');
  assert.equal(h.box.errors.length, 1);
  h.run(12);
  assert.match(h.words(), /Happy New Year/);
  h.els['ny-words'].innerHTML = 'same';
  h.run(3);
  assert.equal(h.words(), 'same', 'said once, not every second');
  h.run(19);
  assert.equal(h.open(), false, 'and it still goes away');
  const bare = hub();
  bare.els['ny-canvas'].getContext = () => null;
  bare.run(2);
  assert.match(bare.words(), /until 2027/, 'no canvas at all');
});

test('the greeting plays the fireworks again, all the way through', () => {
  const h = hub({ now: DAY(1) });
  h.box.nyReplay();
  h.run(15);
  assert.equal(h.open(), true, 'the clock does not cut it short');
  assert.match(h.words(), /Happy New Year/);
  h.run(10);
  assert.equal(h.open(), false);
  const late = hub({ now: DAY(9) });
  late.box.nyReplay();
  assert.equal(late.open(), false, 'nothing to replay by breakfast');
});

test('nySpot: finds the open sky, and gives up when there is none', () => {
  const { nySpot } = hub().box;
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const wall = [{ l: 0, r: 1200, t: 0, b: 1080, see: 0 }];
  for (let i = 0; i < 20; i++) {
    const s = nySpot(1920, 1080, 180, wall, 40, rand);
    assert.ok(s && s.x > 1200, `over the cards at ${s && s.x}`);
  }
  assert.equal(nySpot(1920, 1080, 180, [{ l: 0, r: 1920, t: 0, b: 1080, see: 0 }], 40, rand), null);
  assert.ok(nySpot(1920, 1080, 180, [{ l: 0, r: 1920, t: 0, b: 1080, see: 0.35 }], 40, rand), 'clear glass lets some through');
});

test('nySpot: a sliver of sky is not enough', () => {
  const { nySpot } = hub().box;
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  assert.equal(nySpot(1920, 1080, 180, [{ l: 0, r: 1920, t: 30, b: 1080, see: 0 }], 40, rand), null);
});

// The week's fireworks, on a page with one wide card down the left.
function sky({ card = { left: 0, top: 0, right: 1100, bottom: 1080, width: 1100, height: 1080 } } = {}) {
  const h = hub({ now: EVE(20) });
  const glow = { style: {}, played: 0, animate: () => { glow.played += 1; } };
  const canvas = h.els['ny-canvas'];
  canvas.checkVisibility = () => canvas.seen !== false;
  h.box.getComputedStyle = () => ({ visibility: 'visible' });
  h.box.document.querySelectorAll = () => [{ id: '', getBoundingClientRect: () => card }];
  h.box.document.querySelector = (s) => (s.endsWith('.sn-burst-glow') ? glow : s.endsWith('.sn-burst') ? canvas : null);
  return { ...h, glow, canvas };
}

test('a burst goes off in the open sky, lights the glass once, and ends', async () => {
  const s = sky();
  const done = s.box.nyBurst(s.canvas);
  const x = parseFloat(s.canvas.style.left) + parseFloat(s.canvas.style.width) / 2;
  assert.ok(x > 1000, `behind the card at ${x}`);
  assert.equal(s.glow.played, 1);
  s.run(3);
  assert.equal(await done, true);
  assert.ok(s.box.calls.stroke > 0);
  assert.equal(s.box.queue.length, 0);
  const full = sky({ card: { left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 } });
  assert.equal(await full.box.nyBurst(full.canvas), false, 'no sky, no burst');
  assert.equal(full.glow.played, 0);
});

test('the Fourth of July gets the fireworks in red, white and blue, and nothing else of New Year\'s', () => {
  const s = sky(), at = (look) => { s.box.document.documentElement.getAttribute = () => look; return s.box; };
  assert.deepEqual([...at('july-lake-fireworks').nySkyColors()], ['#FF6B66', '#FFF4E2', '#7FB2FF']);
  assert.equal(s.box.nySkyClear(s.canvas), true);
  assert.equal(vm.runInContext('nyLook()', s.box), false, 'no midnight, no greeting');
  at('birthday-candle-glow');
  assert.equal(vm.runInContext('nyLook()', s.box), true, 'a birthday on December 31 keeps the countdown');
  assert.equal(at('newyear-paris').nySkyColors().length, 5);
  for (const look of ['summer-lake-dock', 'none', null]) {
    assert.equal(at(look).nySkyColors(), null);
    assert.equal(s.box.nySkyClear(s.canvas), false, String(look));
  }
});

test('each burst is one of its own season\'s colors, and July uses all three', () => {
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const fired = (look) => {
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      const s = sky();
      s.box.look = look;
      s.box.Math = Object.assign(Object.create(Math), { random });
      s.box.nyBurst(s.canvas);
      seen.add(s.glow.style.background.match(/circle, (\S+) 0/)[1]);
    }
    return [...seen].sort();
  };
  assert.deepEqual(fired('july-porch-bunting'), ['#7FB2FF', '#FF6B66', '#FFF4E2']);
  assert.deepEqual(fired('newyear-castle'), ['#9CC4FF', '#FF8A7A', '#FFB648', '#FFD27A', '#FFE9B8']);
});

test('the sky keeps going: waits while something covers it, and a failed burst is not the last', async () => {
  const s = sky();
  const waits = [], end = new Error('enough');
  let bursts = 0;
  Object.assign(s.box, { SPIDER_IDLE_MS: 5000, snRnd: (a) => a, nyBurst: async () => { bursts += 1; if (bursts === 1) throw new Error('lost'); } });
  s.box.blocked = true;                       // a page is open
  s.box.snSleep = async (ms) => {
    waits.push(ms);
    if (waits.length === 3) { assert.equal(bursts, 0, 'none behind an open page'); s.box.blocked = false; }
    if (waits.length === 5) s.canvas.seen = false;   // the wall dims
    if (waits.length === 6) throw end;
  };
  await assert.rejects(s.box.nySky(), end);
  assert.equal(bursts, 2);
  assert.deepEqual(waits, [6000, 5000, 5000, 35000, 35000, 5000]);
});
