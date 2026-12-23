// The picture moment (picture.js): when the cards fade, and what ends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const DAY = [2030, 3, 9];   // well after the page "loads"
const at = (h, m, s = 0) => new Date(...DAY, h, m, s).getTime();
const iso = (h, m) => `2030-04-09T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;

function wall({ pref = 'on', look = 'spring-blossom-lane', phone = false, night = false, still = false, loaded = at(9, 0) } = {}) {
  const classes = new Set(night ? ['is-night'] : []), listeners = {};
  const box = {
    console, Date: class extends Date { static now() { return box.clock; } }, clock: loaded, Intl, Math, JSON, Number, String, Set, Infinity, open: false,
    window: { matchMedia: (q) => ({ matches: /reduce/.test(q) && still }) },
    document: {
      body: { dataset: { conn: 'up' }, classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) } },
      documentElement: { getAttribute: (k) => ({ 'data-picture': pref, 'data-look': look })[k] ?? null },
      addEventListener: (t, f, o) => { listeners[t] = { f, o }; },
    },
    hubData: { date: '2030-04-09', calendar: { events: [] }, people: [] }, hubDataAt: at(23, 0),
    laundryData: null, fleetData: null, fleetFails: 0, lastInteraction: 0,
    NOW_HUB_STALE_MS: 300000, featureEnabled: () => true, todayISO: () => '2030-04-09',
    phoneLayoutActive: () => phone, renderFailed: new Set(),
  };
  box.surfaceOpen = () => box.open;
  vm.createContext(box);
  for (const f of ['common.js', 'now.js', 'far.js', 'picture.js']) vm.runInContext(readFileSync(join(dir, f), 'utf8'), box);
  box.todayISO = () => '2030-04-09';
  return { box, classes, listeners, on: () => classes.has('pic') };
}
/* Every second of [from, to): the times the cards faded and came back. */
function run(w, from, to) {
  const seen = [];
  for (let t = from, was = w.on(); t < to; t += 1000) {
    w.box.picTick(t);
    if (w.on() !== was) { was = w.on(); seen.push([was ? 'fade' : 'back', new Date(t).toTimeString().slice(0, 8)]); }
  }
  return seen;
}

test('twice an hour the cards fade for ten seconds', () => {
  assert.deepEqual(run(wall(), at(10, 0), at(11, 0)), [
    ['fade', '10:05:00'], ['back', '10:05:10'], ['fade', '10:40:00'], ['back', '10:40:10']]);
});

test('only after five minutes without a touch, and once that is reached inside the minute', () => {
  const w = wall();
  w.box.lastInteraction = at(10, 0, 30);
  assert.deepEqual(run(w, at(10, 4), at(10, 6)).map((x) => x[1]), ['10:05:30', '10:05:40']);
  const busy = wall();
  busy.box.lastInteraction = at(10, 2);
  assert.deepEqual(run(busy, at(10, 4), at(10, 10)), []);
});

test('never off, without a look, on a phone, at night, with motion off, over something open or before the first answer', () => {
  for (const o of [{ pref: 'off' }, { look: 'none' }, { look: null }, { phone: true }, { night: true }, { still: true }]) {
    assert.deepEqual(run(wall(o), at(10, 4), at(10, 7)), [], JSON.stringify(o));
  }
  const open = wall(); open.box.open = true;
  assert.deepEqual(run(open, at(10, 4), at(10, 7)), []);
  const early = wall(); early.box.hubData = null;
  assert.deepEqual(run(early, at(10, 4), at(10, 7)), []);
  assert.equal(run(wall({ pref: null }), at(10, 4), at(10, 7)).length, 2, 'on until a screen turns it off');
});

test('never while the wall has something to say', () => {
  const quiet = (set) => { const w = wall(); set(w.box); return run(w, at(10, 4), at(10, 7)).length === 0; };
  const ev = (from, to) => ({ id: 1, title: 'Pickup', start_ts: from, end_ts: to, all_day: 0 });
  assert.ok(quiet((b) => { b.hubData.calendar.events = [ev(iso(10, 15), iso(11, 0))]; }), 'an event in ten minutes');
  assert.ok(quiet((b) => { b.laundryData = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] }; }), 'a load waiting to come out');
  assert.ok(quiet((b) => { b.document.body.dataset.conn = 'down'; }), 'the hub is unreachable');
  assert.ok(!quiet((b) => { b.hubData.calendar.events = [ev(iso(11, 0), iso(12, 0))]; }), 'an hour away can wait');
  assert.ok(!quiet((b) => { b.laundryData = { available: true, machines: [{ id: 'w', kind: 'washer', phase: 'idle' }] }; }));
});

test('never while a card carries a notice of its own, or over the New Year greeting', () => {
  const quiet = (set) => { const w = wall(); set(w.box); return run(w, at(10, 4), at(10, 7)).length === 0; };
  assert.ok(quiet((b) => { b.hubData.calendar.status = { needs_auth: true }; }), 'the calendar sign-in ran out');
  assert.ok(quiet((b) => { b.hubData.calendar.status = { degraded: true }; }), 'the calendar may be old');
  assert.ok(quiet((b) => { b.renderFailed.add('renderPeople'); }), 'a card is stuck');
  assert.ok(!quiet((b) => { b.renderFailed.add('picTick'); }), 'its own trouble is not a card');
  assert.ok(quiet((b) => { b.nyGreeting = () => 2031; }), 'Happy New Year is up');
  assert.ok(!quiet((b) => { b.nyGreeting = () => 0; }));
});

test('the printer counts, and a card that is switched off does not', () => {
  const quiet = (set) => { const w = wall(); set(w.box); return run(w, at(10, 4), at(10, 7)).length === 0; };
  // printerState is hub.js's; now.js asks it for the phase
  assert.ok(quiet((b) => { b.printerState = () => ({ phase: 'paused' }); b.fleetData = { available: true, printer: { online: true, state: 'pause' } }; }), 'a paused print');
  const dryer = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] };
  assert.ok(!quiet((b) => { b.laundryData = dryer; b.featureEnabled = (k) => k !== 'laundry'; }));
});

test('a page that just loaded, or a mouse wheel, waits five minutes too', () => {
  assert.deepEqual(run(wall({ loaded: at(10, 2) }), at(10, 4), at(10, 7)), []);
  const w = wall();
  w.box.clock = at(10, 2);
  w.listeners.wheel.f({});
  assert.deepEqual(run(w, at(10, 4), at(10, 7)), []);
});

test('each time comes once, and again the next hour and the next day', () => {
  const w = wall(), day = 86400000;
  const names = [at(10, 5), at(11, 5), at(10, 40), at(10, 5) + day].map((t) => w.box.picSlot(t));
  assert.equal(new Set(names).size, 4);
  assert.equal(w.box.picSlot(at(10, 5, 59)), names[0]);
  assert.equal(w.box.picSlot(at(10, 6)), null);
});

test('news that clears inside the minute still leaves its turn', () => {
  const w = wall();
  w.box.laundryData = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] };
  assert.deepEqual(run(w, at(10, 5), at(10, 5, 30)), []);
  w.box.laundryData = null;
  assert.deepEqual(run(w, at(10, 5, 30), at(10, 7)).map((x) => x[1]), ['10:05:30', '10:05:40']);
});

test('a clock set back an hour does not leave the cards faint', () => {
  const w = wall();
  w.box.picTick(at(10, 5));
  assert.ok(w.on());
  w.box.picTick(at(9, 5, 1));
  assert.equal(w.on(), false);
});

test('chores left do not hold it back', () => {
  const w = wall();
  w.box.hubData.people = [{ person: { name: 'Ava', color: '#fff' }, chores: [{ done: false }] }];
  w.box.hubDataAt = at(17, 5);
  assert.equal(run(w, at(17, 4), at(17, 7)).length, 2);
});

test('news that arrives in the middle brings the cards back at once', () => {
  const w = wall();
  w.box.picTick(at(10, 5));
  assert.ok(w.on());
  w.box.laundryData = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] };
  w.box.picTick(at(10, 5, 2));
  assert.equal(w.on(), false);
});

test('any touch, key or scroll brings the cards back and still does its job', () => {
  for (const type of ['pointerdown', 'keydown', 'wheel']) {
    const w = wall();
    w.box.picTick(at(10, 5));
    // no preventDefault or stopPropagation to call: using one would throw
    w.listeners[type].f({});
    assert.equal(w.on(), false, type);
    assert.equal(w.listeners[type].o.capture, true, 'even over something that keeps its taps');
    w.box.lastInteraction = at(10, 5, 3);
    assert.deepEqual(run(w, at(10, 5, 4), at(10, 7)), [], 'and it does not start again');
  }
});

test('Show me plays it out even with a load waiting, but not over something open', () => {
  const w = wall();
  w.box.laundryData = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] };
  w.box.picEnter(at(10, 20), true);
  w.box.picTick(at(10, 20, 5));
  assert.ok(w.on());
  w.box.picTick(at(10, 20, 10));
  assert.equal(w.on(), false);
  w.box.picEnter(at(10, 21), true);
  w.box.open = true;
  w.box.picTick(at(10, 21, 1));
  assert.equal(w.on(), false);
});

test('the moments after a Show me still give way to news', () => {
  const w = wall();
  w.box.picEnter(at(10, 20), true);
  w.box.picTick(at(10, 20, 10));
  w.box.picTick(at(10, 40));
  assert.ok(w.on());
  w.box.laundryData = { available: true, machines: [{ id: 'd', kind: 'dryer', phase: 'done' }] };
  w.box.picTick(at(10, 40, 1));
  assert.equal(w.on(), false);
});
