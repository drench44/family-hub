// The far view (far.js): what it says, when it comes up, and what a tap does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const NOON = new Date(2026, 11, 22, 12, 0).getTime();
const pad = (n) => String(n).padStart(2, '0');
const at = (h, m = 0, day = 22) => `2026-12-${day}T${pad(h)}:${pad(m)}:00`;

function far({ pref = 'on', phone = false, open = false } = {}) {
  const els = {}, listeners = {}, classes = new Set();
  const el = (id) => (els[id] = els[id] || { id, writes: 0, _h: '', get innerHTML() { return this._h; }, set innerHTML(v) { this._h = v; this.writes += 1; } });
  const calls = { fit: 0, tick: 0, top: 0 };
  const sandbox = {
    console, Date, Intl, Math, JSON, Number, String, Set, Infinity, calls,
    document: {
      body: { dataset: { conn: 'up' }, classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
      documentElement: { getAttribute: (k) => (k === 'data-far-view' ? pref : null) },
      getElementById: el, querySelector: (s) => (s in sandbox.page ? sandbox.page[s] : { style: {} }),
      addEventListener: (t, f, capture) => { listeners[t] = { f, capture }; },
    },
    page: {}, renderFailed: new Set(), hubData: { date: '2026-12-22', calendar: { events: [] }, people: [] }, hubDataAt: NOON, weatherData: null, fleetData: null, fleetFails: 0,
    laundryData: null, lastInteraction: 0, NOW_HUB_STALE_MS: 300000, featureEnabled: () => true,
    phoneLayoutActive: () => phone, surfaceOpen: () => open, fitCalendar: () => { calls.fit += 1; }, scrollPageToTop: () => { calls.top += 1; },
    laundryTickIn: () => { calls.tick += 1; }, lnMachineHtml: (m) => `<div class="ln-m" id="ln-m-${m.id}"></div>`,
  };
  sandbox.renderStep = (name, fn) => { try { fn(); sandbox.renderFailed.delete(name); } catch (e) { sandbox.renderFailed.add(name); } };
  vm.createContext(sandbox);
  for (const f of ['common.js', 'now.js', 'newyear.js', 'xmas.js', 'bday.js', 'far.js']) vm.runInContext(readFileSync(join(dir, f), 'utf8'), sandbox);
  const tap = (...sels) => {
    const e = { stopped: 0, target: { closest: (s) => (s.split(', ').some((x) => sels.includes(x)) ? {} : null) }, preventDefault() {}, stopPropagation() { this.stopped += 1; } };
    listeners.click.f(e);
    return e;
  };
  return { sandbox, els, classes, calls, listeners, tap, on: () => classes.has('far') };
}
const next = (evs, now = NOON) => {
  const r = far().sandbox.farNext(evs, now, '2026-12-22');
  return r && `${r.label} | ${r.title} | ${r.when}`;
};
const ev = (title, from, to, more = {}) => ({ title, start_ts: from, end_ts: to, all_day: 0, ...more });
const day = (title, from, to) => ev(title, `2026-12-${from}`, `2026-12-${to}`, { all_day: 1 });

test('the next event today comes first, soonest first', () => {
  assert.match(next([ev('Late', at(17), at(18)), ev('Dentist', at(13, 26), at(14))]), /^Next \| Dentist \| 1:26pm, in 1h 26m$/);
});

test('an event under way shows unless the next one is close', () => {
  const work = ev('Lesson', at(11), at(13, 30));
  assert.match(next([work]), /^Now \| Lesson \| until 1:30pm$/);
  assert.match(next([work, ev('Pickup', at(12, 40), at(13))]), /^Next \| Pickup/);
  assert.equal(next([ev('Work', at(8), at(17))]), null, 'a work day is not news');
});

test('then an all-day one, then tomorrow, then nothing', () => {
  const school = ev('School', at(8, 30, 23), at(15, 0, 23));
  assert.equal(next([school, day('Visit', 21, 24)]), 'Today | Visit | all day');
  assert.equal(next([school, day('Birthday', 23, 24)]), 'Tomorrow | School | 8:30am');
  assert.equal(next([day('Birthday', 23, 24)]), 'Tomorrow | Birthday | all day');
  assert.equal(next([day('Over', 21, 22), ev('Friday', at(9, 0, 25), at(10, 0, 25)), ev('Done', at(9), at(10))]), null);
  assert.equal(next([null, ev('Broken', 'x', 'y')]), null);
  assert.equal(next(undefined), null);
});

test('words from a calendar or a feed cannot become markup', () => {
  const { sandbox } = far();
  const html = sandbox.farHtml({ hub: { calendar: { events: [ev('<img src=x>', at(13), at(14))] } }, on: () => true, today: '2026-12-22',
    weather: { available: true, temp: 74.8, conditions: '<b>Hot</b>' }, alerts: [{ icon: '!', title: '<i>', text: '<u>' }] }, NOON);
  assert.doesNotMatch(html, /<img|<b>Hot|<i>|<u>/);
  assert.match(html, /75°/);
});

test('weather says when it is old, and is gone when off, missing or empty', () => {
  const { sandbox } = far();
  const wx = (weather, on = () => true) => sandbox.farHtml({ hub: {}, weather, on, today: '2026-12-22' }, NOON);
  assert.match(wx({ available: true, temp: 50, high: 55, low: 41, stale: true }), /50°.*55° \/ 41°.*an older reading/);
  assert.doesNotMatch(wx({ available: true, temp: 50, high: null, low: 41 }), /41°/);
  for (const html of [wx(null), wx({ available: false, temp: 50 }), wx({ available: true, temp: null }), wx({ available: true, temp: 50 }, (id) => id !== 'weather')]) {
    assert.doesNotMatch(html, /far-wx/);
  }
});

test('only machines with something to say show, under ids of their own', () => {
  const { sandbox } = far();
  const m = (id, phase) => ({ id, phase });
  assert.deepEqual(Array.from(sandbox.farMachines({ available: true, machines: [m('w', 'running'), m('d', 'idle'), m('x', 'offline')] }), (x) => x.id), ['far-w']);
  assert.equal(sandbox.farMachines({ available: false, machines: [m('w', 'running')] }).length, 0);
  assert.equal(sandbox.farMachines(null).length, 0);
});

test('it comes up after two minutes without a touch, and not before', () => {
  const f = far(), t0 = Date.now() + 1000;
  f.sandbox.lastInteraction = t0;
  f.sandbox.farTick(t0 + 119000);
  assert.equal(f.on(), false);
  f.sandbox.farTick(t0 + 120000);
  assert.equal(f.on(), true);
  assert.equal(f.calls.top, 1);
});

test('never when off, on a phone, over something open or before the first answer', () => {
  const late = Date.now() + 9e6;
  for (const opt of [{ pref: 'off' }, { pref: null }, { phone: true }, { open: true }]) {
    const f = far(opt);
    f.sandbox.farTick(late);
    assert.equal(f.on(), false, JSON.stringify(opt));
  }
  const f = far();
  f.sandbox.hubData = null;
  f.sandbox.farTick(late);
  assert.equal(f.on(), false);
});

test('a chore tap goes through and the view stays', () => {
  const f = far();
  f.sandbox.farEnter();
  for (const s of ['.people-col .chore-row', '.people-col .fold-row']) {
    assert.equal(f.tap(s).stopped, 0);
    assert.equal(f.on(), true);
  }
});

test('any other tap only brings the page back', () => {
  const f = far();
  f.sandbox.farEnter();
  assert.equal(f.listeners.click.capture, true, 'it must run before the page opens a camera');
  assert.equal(f.tap('.tile').stopped, 1);
  assert.equal(f.on(), false);
  assert.equal(f.calls.fit, 1, 'the calendar is measured again');
  assert.equal(f.tap('.tile').stopped, 0, 'the next tap is an ordinary one');
  f.sandbox.farEnter();
  assert.equal(f.tap('.people-col .person-head').stopped, 0, 'a name still opens that person');
  f.sandbox.farEnter();
  assert.equal(f.tap('.shead-open', '.people-col button').stopped, 1, 'the Chores title only wakes the page');
  assert.equal(f.on(), false);
});

test('an open card keeps its own taps', () => {
  const f = far({ open: true });
  f.sandbox.farEnter();
  assert.equal(f.tap('.confirm-cancel').stopped, 0);
  assert.equal(f.on(), true);
});

test('keys: walking the chores stays, anything else wakes the page', () => {
  const f = far();
  f.sandbox.farEnter();
  for (const key of ['Tab', 'Enter', ' ', 'Shift']) {
    f.listeners.keydown.f({ key });
    assert.equal(f.on(), true, `"${key}"`);
  }
  f.listeners.keydown.f({ key: 'Escape' });
  assert.equal(f.on(), false);
});

test('the drum is not redrawn while nothing changed', () => {
  const f = far();
  f.sandbox.laundryData = { available: true, machines: [{ id: 'w', phase: 'running' }] };
  f.sandbox.farEnter();
  f.sandbox.farPaint(NOON); f.sandbox.farPaint(NOON + 1000);
  assert.equal(f.els['far-laundry'].writes, 1);
  assert.ok(f.calls.tick >= 1, 'the minutes still move');
  f.sandbox.laundryData = { available: true, machines: [{ id: 'w', phase: 'done' }] };
  f.sandbox.farPaint(NOON + 2000);
  assert.equal(f.els['far-laundry'].writes, 2);
});

test('a hub that stopped answering says so', () => {
  const f = far();
  f.sandbox.farEnter();
  f.sandbox.farPaint(NOON);
  assert.doesNotMatch(f.els['far-text'].innerHTML, /Offline/);
  f.sandbox.document.body.dataset.conn = 'down';
  f.sandbox.farPaint(NOON + 60000);
  assert.match(f.els['far-text'].innerHTML, /far-alert.*Offline.*since/);
});

test('turning it off, or a wall with no cameras, is noticed', () => {
  const f = far();
  f.sandbox.page = { '.tiles': { style: { display: 'none' } } };
  f.sandbox.farEnter();
  assert.ok(f.classes.has('far-nocams') && !f.classes.has('far-nochores'));
  f.sandbox.document.documentElement.getAttribute = () => 'off';
  f.sandbox.farTick();
  assert.equal(f.on(), false);
});

test('soon beats all day, even just past midnight, and evenings look ahead', () => {
  const late = new Date(2026, 11, 22, 23, 30).getTime(), evening = new Date(2026, 11, 22, 18, 0).getTime();
  const flight = ev('Flight', at(0, 15, 23), at(3, 0, 23)), school = ev('School', at(8, 30, 23), at(15, 0, 23));
  assert.equal(next([day('Birthday', 22, 23), flight], late), 'Next | Flight | 12:15am, in 45 min');
  assert.equal(next([day('Visit', 21, 24), school], evening), 'Tomorrow | School | 8:30am');
  assert.equal(next([day('Visit', 21, 24)], evening), 'Today | Visit | all day');
});

test('notes the full page shows are said here too', () => {
  const said = (status, failed = []) => {
    const f = far();
    f.sandbox.hubData.calendar.status = status;
    f.sandbox.renderFailed = new Set(failed);
    f.sandbox.farEnter();
    return (f.els['far-text'].innerHTML.match(/far-alert">.*?<\/div>/g) || []).join('');
  };
  assert.equal(said({ ok: true }), '');
  assert.match(said({ ok: true, needs_auth: true }), /Calendar sign-in expired/);
  assert.match(said({ ok: true, degraded: true }), /Calendar may be old/);
  assert.match(said({ ok: false, error: 'timeout' }), /Calendar may be old/);
  assert.equal(said({ ok: false, error: 'not configured' }), '');
  assert.match(said({ ok: true }, ['renderPeople']), /Some cards are stuck/);
  assert.equal(said({ ok: true }, ['farTick']), '');
});

test('three warnings make two lines, and the second counts the rest', () => {
  const f = far();
  f.sandbox.hubData.calendar.status = { needs_auth: true };
  f.sandbox.renderFailed = new Set(['renderPeople']);
  f.sandbox.document.body.dataset.conn = 'down';
  f.sandbox.farEnter();
  const lines = f.els['far-text'].innerHTML.match(/far-alert">.*?<\/div>/g);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Offline/);
  assert.match(lines[1], /stuck.* \+1</);
  assert.match(f.els['far-text'].innerHTML, /far-tight/);
});

test('every urgent note shows, not only the offline one', () => {
  const f = far();
  f.sandbox.nowItems = () => [{ icon: 'P', title: 'Printer', text: 'stopped', tone: 'crit' }, { icon: 'D', title: 'Dryer', text: 'done', tone: '' }];
  f.sandbox.farEnter();
  assert.match(f.els['far-text'].innerHTML, /far-alert.*Printer/);
  assert.doesNotMatch(f.els['far-text'].innerHTML, /Dryer/);
});

test('if it cannot be drawn the full page comes back, and stays a while', () => {
  const f = far(), t0 = Date.now() + 9e6;
  f.sandbox.farTick(t0);
  assert.equal(f.on(), true);
  const fine = f.sandbox.nowItems;
  f.sandbox.nowItems = () => { throw new Error('boom'); };
  f.sandbox.farTick(t0 + 1000);
  assert.equal(f.on(), false);
  f.sandbox.nowItems = fine;
  f.sandbox.farTick(t0 + 2000);
  assert.equal(f.on(), false, 'not straight back');
  assert.ok(f.sandbox.renderFailed.has('farView'), 'the header still names it');
  f.sandbox.farTick(t0 + 1000 + 120000);
  assert.equal(f.on(), true);
  assert.ok(!f.sandbox.renderFailed.has('farView'));
  assert.doesNotMatch(f.els['far-text'].innerHTML, /stuck/, 'its own old trouble is not a stuck card');
});

test('a page that just loaded waits two minutes as well', () => {
  const f = far();
  f.sandbox.farTick(Date.now() + 1000);
  assert.equal(f.on(), false);
});

test('a card or box that is open keeps the view when a key is pressed', () => {
  const f = far({ open: true });
  f.sandbox.farEnter();
  f.listeners.keydown.f({ key: 'Escape' });
  assert.equal(f.on(), true);
});

test('chores off, no camera tile, laundry off, and a switch to the phone layout', () => {
  let f = far();
  f.sandbox.page = { '.people-col': { style: { display: 'none' } }, '.tiles .tile': null };
  f.sandbox.featureEnabled = (id) => id !== 'laundry';
  f.sandbox.laundryData = { available: true, machines: [{ id: 'w', phase: 'running' }] };
  f.sandbox.farEnter();
  assert.ok(f.classes.has('far-nochores') && f.classes.has('far-nocams'));
  assert.equal(f.els['far-laundry'].innerHTML, '');
  f.sandbox.page = {};
  f.sandbox.farTick();
  assert.ok(!f.classes.has('far-nochores') && !f.classes.has('far-nocams'), 'switched back on from a phone');
  f.sandbox.phoneLayoutActive = () => true;
  f.sandbox.farTick();
  assert.equal(f.on(), false);
});

test('the far view says Happy New Year after midnight, under a New Year look only', () => {
  const f = far();
  const one = new Date(2027, 0, 1, 1, 0).getTime();
  const html = () => f.sandbox.farHtml({ hub: { calendar: { events: [] } }, on: () => true, today: '2027-01-01', weather: null, alerts: [] }, one);
  assert.doesNotMatch(html(), /Happy New Year/);
  f.sandbox.document.documentElement.getAttribute = (k) => (k === 'data-look' ? 'newyear-castle' : 'on');
  assert.match(html(), /far-ny[^]*Happy New Year/);
});

test('the far view counts the sleeps in full, under a Christmas look only', () => {
  const f = far();
  const html = () => f.sandbox.farClockHtml(NOON);
  assert.doesNotMatch(html(), /far-xmas/);
  f.sandbox.document.documentElement.getAttribute = (k) => (k === 'data-look' ? 'christmas-morning' : 'on');
  assert.match(html(), /far-xmas">3 sleeps until Christmas</);
});

test('the far view keeps its clock when a holiday file did not load', () => {
  const f = far();
  f.sandbox.nyGreeting = f.sandbox.xmasGreeting = undefined;
  assert.match(f.sandbox.farClockHtml(NOON), /12:00[^]*far-date/);
});

test('the far view says whose birthday it is, as text', () => {
  const f = far();
  const html = () => f.sandbox.farClockHtml(NOON);
  assert.doesNotMatch(html(), /birthday/);
  f.sandbox.bdayGreeting = (now) => (now === NOON ? 'Happy birthday, <b>Ava' : '');
  assert.match(html(), /far-xmas">Happy birthday, &lt;b&gt;Ava</);
  f.sandbox.bdayGreeting = undefined;
  assert.match(html(), /far-clock/, 'the clock stands without bday.js');
});
