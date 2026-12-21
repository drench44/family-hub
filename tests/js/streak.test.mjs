// The streak celebration: streak.js's picture maths, the card's countdown, and
// when hub.js plays it. Run with `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'src', 'family_hub', 'web', 'static');
const src = (f) => readFileSync(join(dir, f), 'utf8');

const pic = vm.createContext({ Math });
vm.runInContext(src('streak.js'), pic);
const common = vm.createContext({});
vm.runInContext(src('common.js'), common);

test('streakBulbs: exactly n bulbs, inside the box, evenly spaced, left to right', () => {
  const b = pic.streakBulbs(100, 100);
  assert.equal(b.pts.length, 100);
  for (const [x, y] of b.pts) {
    assert.ok(x >= -0.01 && x <= b.w + 0.01 && y >= -0.01 && y <= b.h + 0.01, `${x},${y}`);
  }
  // the number is centered on what it draws: no empty margin beside the 1
  const xs = b.pts.map(([x]) => x);
  assert.ok(Math.min(...xs) < 0.06 && Math.max(...xs) > b.w - 0.06);
  // the 1 (0.4 wide) is finished before the first 0 starts
  const ones = xs.findIndex((x) => x > 0.45);
  assert.ok(ones > 10 && xs.slice(ones).every((x) => x > 0.8));
});

test('streakBulbs: every digit draws something', () => {
  for (let d = 0; d <= 9; d++) {
    const { pts } = pic.streakBulbs(d, 40);
    assert.equal(pts.length, 40, `digit ${d}`);
    assert.ok(pts.every((p) => p.every(Number.isFinite)), `digit ${d}`);
    const ys = pts.map((p) => p[1]);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 1.4, `digit ${d} is full height`);
  }
});

test('streakBulbCount: a bulb a day, enough for a small number, capped for a big one', () => {
  assert.equal(pic.streakBulbCount(100), 100);
  assert.equal(pic.streakBulbCount(200), 200);
  assert.equal(pic.streakBulbCount(7), 63);
  assert.equal(pic.streakBulbCount(25), 75);
  assert.equal(pic.streakBulbCount(1000), 240);
});

const R = {
  earns: true, streak: 93, goal: 100, wallet_cents: 1520, bonus_today_cents: 0,
  next_bonus: { at: 100, cents: 10000 }, next_level: null, outcomes7: ['kept', 'kept'],
};
test('bonusCountdown: only the last week, and the last day says what to do', () => {
  const c = common.bonusCountdown;
  assert.equal(c({ ...R, streak: 92 }), null);
  assert.equal(c(R).text, '7 days to go for $100');
  assert.equal(c({ ...R, streak: 99 }).text, '1 day to go for $100');
  assert.equal(c({ ...R, streak: 99, outcomes7: ['kept', 'open'] }).text, 'Finish today for $100');
  assert.equal(c({ ...R, earns: false }), null);
  assert.equal(c({ ...R, next_bonus: null }), null);
  assert.equal(c({ error: true }), null);
  assert.equal(c(undefined), null);
  assert.match(common.walletLineHtml(R), /wallet-near">7 days to go for \$100</);
});

// ---- hub.js: just the celebration's own block, against small stand-ins
const hub = src('hub.js');
const from = hub.indexOf("const MOMENTS_KEY = 'fh.moments';");
const block = hub.slice(from, hub.indexOf('function celebrate(card, color) {'));
assert.ok(from > 0 && block.includes('function replayMoment'));

function el() {
  const s = new Set();
  return {
    classList: { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) },
    style: { setProperty() {} }, textContent: '', innerHTML: '',
  };
}
const kid = (id, moment) => ({ person: { id, name: `Kid <${id}>`, color: '#5BC9F0' }, reward: { moment } });
const M = (id, day = '2026-12-28') => ({ id, day, at: 100, cents: 10000, gold: true });

function stage(people, over = {}) {
  const els = { 'streak-moment': el(), 'sm-words': el(), 'sm-day': el(), 'sm-canvas': el() };
  els['streak-moment'].classList.add('hidden');
  const store = new Map();
  const scenes = [];
  const timers = [];
  const box = {
    console: { error() {} }, JSON, Object, Number, String, Set,
    now: 1e6, Date: { now: () => box.now },
    hubData: { people }, data_date: '2026-12-28', openView: null,
    choreState: { editing: false }, MODAL_CLOSERS: { 'streak-moment': 1, 'pin-modal': 1 },
    phone: false, night: false, modal: null, typing: false,
    lastInteraction: 0, INTERACTION_QUIET_MS: 4000,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      getElementById: (id) => els[id] || null, visibilityState: 'visible', activeElement: null,
      body: { classList: { contains: () => box.night } },
    },
    modalShown: (id) => (id === 'streak-moment' ? !els[id].classList.contains('hidden') : box.modal === id),
    hasClassOn: () => false, overlayOpen: () => !!box.openView,
    isTextField: () => box.typing, phoneLayoutActive: () => box.phone,
    dialogOpened() {}, dialogClosed() {},
    safeColor: (c) => c, escapeHtml: common.escapeHtml, formatBonus: common.formatBonus,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    streakScene: (_c, o) => { scenes.push(o); return () => { o.stopped = true; }; },
    ...over,
  };
  vm.createContext(box);
  vm.runInContext(block, box);
  const go = () => { box.soonPlayMoment(); while (timers.length) timers.shift()(); };
  return { box, els, scenes, store, go, open: () => box.modalShown('streak-moment') };
}

test('plays once per device, and is remembered only after the number lands', () => {
  const s = stage([kid(1, M('b1'))]);
  s.go();
  assert.equal(s.scenes.length, 1);
  assert.match(s.els['sm-words'].innerHTML, /Kid &lt;1&gt;/);
  assert.match(s.els['sm-words'].innerHTML, /\$100 earned/);
  assert.equal(s.store.get('fh.moments'), undefined, 'not seen yet');
  s.scenes[0].onLand();
  s.scenes[0].onEnd();
  assert.equal(s.open(), false);
  s.go();
  assert.equal(s.scenes.length, 1, 'no second showing');
  assert.equal(s.store.get('fh.moments'), '["b1"]');
  s.box.replayMoment('1');
  assert.equal(s.scenes.length, 2, 'the card button still plays it');
});

test('two people on one day: one after the other', () => {
  const s = stage([kid(1, M('b1')), kid(2, M('b2'))]);
  s.go();
  s.box.now += 1000;
  s.box.closeMoment(true);   // a tap skips the first, and only the first
  assert.equal(s.store.get('fh.moments'), '["b1"]');
  s.go();
  assert.equal(s.scenes.length, 2);
  assert.match(s.els['sm-words'].innerHTML, /Kid &lt;2&gt;/);
});

test('the tap that finished the last chore cannot close it', () => {
  const s = stage([kid(1, M('b1'))]);
  s.go();
  s.box.now += 300;
  s.box.closeMoment(true);
  assert.equal(s.open(), true);
});

test('a dim wall waits; after midnight it waits for a touch; a phone never waits', () => {
  const s = stage([kid(1, M('b1'))]);
  s.box.night = true; s.go();
  assert.equal(s.scenes.length, 0, 'dim');
  s.box.night = false; s.box.data_date = '2026-12-29'; s.go();
  assert.equal(s.scenes.length, 0, 'morning, nobody there');
  s.box.lastInteraction = s.box.now; s.go();
  assert.equal(s.scenes.length, 1, 'first touch');
  const p = stage([kid(1, M('b1', '2026-12-25'))], { phone: true, night: true });
  p.go();
  assert.equal(p.scenes.length, 1);
});

test('never covers a prompt, typing, or another view; All chores is fine', () => {
  const s = stage([kid(1, M('b1'))]);
  s.box.modal = 'pin-modal'; s.go();
  s.box.modal = null; s.box.typing = true; s.go();
  s.box.typing = false; s.box.openView = 'cameras'; s.go();
  s.box.openView = 'chores'; s.box.choreState.editing = true; s.go();
  s.box.choreState.editing = false; s.box.document.visibilityState = 'hidden'; s.go();
  assert.equal(s.scenes.length, 0);
  s.box.document.visibilityState = 'visible'; s.go();
  assert.equal(s.scenes.length, 1);
});

test('blocked storage or a broken canvas: once per page load, never every poll', () => {
  const no = () => { throw new Error('blocked'); };
  const s = stage([kid(1, M('b1'))], { localStorage: { getItem: no, setItem: no } });
  s.go(); s.scenes[0].onLand(); s.scenes[0].onEnd(); s.go();
  assert.equal(s.scenes.length, 1);
  let tries = 0;
  const b = stage([kid(1, M('b1'))], { streakScene: () => { tries++; throw new Error('no canvas'); } });
  b.go(); b.go();
  assert.equal(tries, 1);
  assert.equal(b.open(), false);
});

test('no money line for streak only, and a failed wallet plays nothing', () => {
  const s = stage([{ person: { id: 9, name: 'X', color: '#fff' }, reward: { error: true } },
    kid(1, { ...M('s1'), cents: 0 })]);
  s.go();
  assert.equal(s.scenes.length, 1);
  assert.doesNotMatch(s.els['sm-words'].innerHTML, /earned/);
});
