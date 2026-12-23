// Christmas (xmas.js): the sleeps count and when the sleigh flies.
// Run with `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const at = (day, h = 12, m = 0, s = 0, month = 11) => new Date(2026, month, day, h, m, s).getTime();

function hub({ look = 'christmas-cabin', sleigh = {}, open = false, hidden = false, far = false, under = 68, phone = false, tab = 'chores' } = {}) {
  const sleeps = { textContent: '', title: '', hidden: true, day: false, classList: { toggle: (c, on) => { sleeps[c] = on; } } };
  const flights = [];
  const el = { offsetWidth: 250, animate: (frames, o) => flights.push({ frames, o }), ...sleigh };
  const box = {
    look, open, under, Date, Math, String,
    window: { innerWidth: 1920 },
    document: {
      hidden, documentElement: { getAttribute: () => box.look },
      getElementById: (id) => (id === 'clock-sleeps' ? sleeps : null),
      body: { dataset: { tab }, classList: { contains: (c) => c === 'far' && far } },
      querySelector: (q) => ({ 'body > .season-fx .sn-sleigh': el, '.topbar': { getBoundingClientRect: () => ({ bottom: box.under }) } })[q] || null,
    },
    surfaceOpen: () => box.open, phoneLayoutActive: () => phone,
  };
  vm.createContext(box);
  vm.runInContext(readFileSync(join(dir, 'xmas.js'), 'utf8'), box);
  return { box, sleeps, flights, el };
}

test('sleeps count down through December and end on the day', () => {
  const { box } = hub();
  assert.equal(box.xmasWords(at(30, 12, 0, 0, 10)), '');
  assert.equal(box.xmasWords(at(1, 0)), '24 sleeps');
  assert.equal(box.xmasWords(at(22, 23, 59, 59)), '3 sleeps');
  assert.equal(box.xmasWords(at(24)), '1 sleep');
  assert.equal(box.xmasWords(at(24), true), '1 sleep until Christmas');
  assert.equal(box.xmasWords(at(25)), 'Merry Christmas');
  assert.equal(box.xmasWords(at(25), true), 'Merry Christmas');
  assert.equal(box.xmasWords(at(26)), '');
});

test('the count shows only with a Christmas look, and goes away with it', () => {
  const { box, sleeps } = hub();
  box.xmasTick(at(22));
  assert.equal(sleeps.hidden, false);
  assert.equal(sleeps.textContent, '3 sleeps');
  assert.equal(sleeps.title, '3 sleeps until Christmas');
  assert.equal(sleeps.day, false);
  box.xmasTick(at(25));
  assert.equal(sleeps.day, true, 'a phone gives the greeting the whole bar');
  box.look = 'winter-aurora';
  box.xmasTick(at(22));
  assert.equal(sleeps.hidden, true);
  assert.equal(sleeps.textContent, '');
});

// every flight of a day, stepping a second at a time like the clock
function day(d, opts) {
  const h = hub(opts), times = [];
  for (let t = at(d, 0); t < at(d + 1, 0); t += 1000) {
    const before = h.flights.length;
    h.box.xmasTick(t);
    if (h.flights.length > before) times.push(new Date(t).toTimeString().slice(0, 5));
  }
  return times;
}

test('the sleigh flies at 6 and 8, and every half hour on Christmas Eve', () => {
  assert.deepEqual(day(5), ['18:00', '20:00']);
  assert.deepEqual(day(23), ['18:00', '20:00']);
  assert.deepEqual(day(24), ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30',
    '21:00', '21:30', '22:00', '22:30', '23:00', '23:30']);
  assert.deepEqual(day(25), []);
  assert.deepEqual(day(28), []);
  assert.deepEqual(day(24, { look: 'none' }), []);
});

test('a flight nobody could see waits two minutes, then is skipped', () => {
  const h = hub({ open: true });
  h.box.xmasTick(at(22, 18, 0, 5));
  assert.equal(h.flights.length, 0);
  h.box.open = false;
  h.box.xmasTick(at(22, 18, 1, 59));
  assert.equal(h.flights.length, 1, 'the page over it closed in time');
  h.el.offsetWidth = 0;                       // a dim wall, or reduced motion
  h.box.xmasTick(at(22, 20, 0, 0));
  h.el.offsetWidth = 250;
  h.box.xmasTick(at(22, 20, 2, 0));
  assert.equal(h.flights.length, 1);
  for (const opts of [{ hidden: true }, { sleigh: { animate: null } }, { phone: true, tab: 'cams' }]) {
    const x = hub(opts);
    x.box.xmasTick(at(22, 18));
    assert.equal(x.flights.length, 0);
  }
});

test('it starts and ends off the screen, and a phone takes less time', () => {
  const h = hub();
  h.box.xmasTick(at(22, 18));
  const { frames, o } = h.flights[0];
  assert.match(frames[0].transform, /^translate3d\(-250px, 76px/, 'just under the bar');
  assert.match(frames.at(-1).transform, /^translate3d\(2170px/);
  assert.equal(o.duration, 14000);
  const p = hub();
  p.box.window.innerWidth = 390;
  p.box.xmasTick(at(22, 18));
  assert.equal(p.flights[0].o.duration, 8400);
});

test('it keeps to the strip: under the lights on the far view, and not over a scrolled phone', () => {
  const f = hub({ far: true });
  f.box.xmasTick(at(22, 18));
  assert.match(f.flights[0].frames[0].transform, /, 36px, 0\)/);
  const p = hub({ under: -200 });
  p.box.xmasTick(at(22, 18));
  assert.equal(p.flights.length, 0);
  p.box.under = 160;
  p.box.xmasTick(at(22, 18, 1));
  assert.equal(p.flights.length, 1, 'scrolled back up in time');
  for (const opts of [{ phone: true }, { tab: 'cams' }]) {
    const x = hub(opts);
    x.box.xmasTick(at(22, 18));
    assert.equal(x.flights.length, 1, 'only a phone on its Cameras tab is skipped');
  }
});

test('a birthday takes the spot by the clock, and the count comes back after', () => {
  const h = hub();
  h.box.bdayGreeting = () => 'Happy birthday, Ava';
  h.box.xmasTick(at(22));
  assert.ok(h.sleeps.hidden && !h.sleeps.textContent);
  assert.equal(vm.runInContext(`xmasGreeting(${at(22)}, true)`, h.box), '3 sleeps until Christmas', 'the far view says both');
  h.box.bdayGreeting = () => '';
  h.box.xmasTick(at(22));
  assert.equal(h.sleeps.textContent, '3 sleeps');
});
