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
  assert.equal(c({ ...R, bonus_today_cents: 500 }), null, 'paid today: say that instead');
  assert.match(common.walletLineHtml(R), /wallet-near">7 days to go for \$100</);
});

// ---- the scene itself, on a canvas that records nothing
function scene(over = {}, ctx = {}) {
  const g = new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : () => {}), set: () => true });
  const queue = [];
  const log = [];
  const w = vm.createContext({
    Math, window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ getContext: () => g }) },
    requestAnimationFrame: (f) => queue.push(f), cancelAnimationFrame: () => { queue.length = 0; },
  });
  vm.runInContext(src('streak.js'), w);
  const stop = w.streakScene({ getContext: () => g, clientWidth: 1920, clientHeight: 1080 }, {
    days: 100, color: '#5BC9F0', still: false,
    onDay: (d) => log.push(d), onLand: () => log.push('land'), onEnd: () => log.push('end'),
    onError: () => log.push('error'), ...over,
  });
  let now = 0;
  const run = (s) => { for (let i = 0; i < s * 20 && queue.length; i++) { now += 50; queue.shift()(now); } };
  return { log, run, stop, queue };
}

test('streakScene: counts every day up, lands, ends once and stops asking for frames', () => {
  const s = scene();
  s.run(20);
  const days = s.log.filter(Number.isFinite);
  assert.deepEqual([days[0], days.at(-1)], [0, 100]);
  assert.deepEqual([...days], [...days].sort((x, y) => x - y));
  assert.deepEqual(s.log.slice(-2), ['land', 'end']);
  assert.equal(s.queue.length, 0);
});

test('streakScene: reduced motion shows the finished number, and lands after a moment', () => {
  const s = scene({ still: true });
  s.run(1);
  assert.deepEqual(s.log, [100]);
  s.run(20);
  assert.deepEqual(s.log, [100, 'land', 'end']);
});

test('streakScene: a drawing error mid-scene reports once and stops', () => {
  let n = 0;
  const s = scene({}, { clearRect: () => { if (++n > 30) throw new Error('lost'); } });
  s.run(20);
  assert.equal(s.log.filter((x) => x === 'error').length, 1);
  assert.equal(s.log.includes('end'), false);
  assert.equal(s.queue.length, 0);
});

test('streakScene: a long gap (a hidden tab) pauses it instead of skipping ahead', () => {
  const s = scene();
  s.run(2);
  s.queue.shift()(9e6);
  assert.equal(s.log.includes('land'), false);
});

// ---- hub.js: just the celebration's own block, against small stand-ins
const hub = src('hub.js');
const from = hub.indexOf('const MOMENT_FRESH_MS = ');
const block = hub.slice(from, hub.indexOf('function celebrate(card, color) {'));
assert.ok(from > 0 && block.includes('function replayMoment'));

function el() {
  const s = new Set();
  return {
    classList: { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) },
    style: { setProperty() {} }, textContent: '', innerHTML: '',
  };
}
const kid = (id, moment, run = moment ? 100 : 99) => ({ person: { id, name: `Kid <${id}>`, color: '#5BC9F0' },
  chores: [{ id: id * 10, kind: 'house' }], reward: { run, moment } });
const M = (id, day = '2026-12-28') => ({ id, day, at: 100, cents: 10000, gold: true });

function stage(people, over = {}) {
  const els = { 'streak-moment': el(), 'sm-words': el(), 'sm-day': el(), 'sm-canvas': el() };
  els['streak-moment'].classList.add('hidden');
  const scenes = [];
  const timers = [];
  const box = {
    console: { error() {} }, Array, Object, Number, String, Set, Map,
    now: 1e6, Date: { now: () => box.now },
    hubData: null, hubDataAt: null, data_date: '2026-12-28', openView: null,
    choreState: { editing: false }, MODAL_CLOSERS: { 'streak-moment': 1, 'pin-modal': 1 },
    phone: false, night: false, modal: null, typing: false,
    lastInteraction: 0, INTERACTION_QUIET_MS: 4000,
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
    setTimeout: (fn, ms) => { timers.push(fn); box.waits.push(ms); return timers.length; },
    clearTimeout: () => { timers.length = 0; }, waits: [],
    streakScene: (_c, o) => { scenes.push(o); return () => { o.stopped = true; }; },
    ...over,
  };
  vm.createContext(box);
  vm.runInContext(src('person.js'), box);   // personOf: one person's screen lets it play
  vm.runInContext(block, box);
  const go = () => { box.soonPlayMoment(); while (timers.length) timers.shift()(); };
  // what poll() does with a payload
  const poll = (list, date = '2026-12-28') => {
    const data = { people: list, date };
    box.noteMoments(data);
    box.hubData = data; box.hubDataAt = box.now; box.data_date = date;
  };
  // open and watching with nothing reached yet, then everything in `people` lands
  if (!over.closed) {
    poll(people.map((p) => ({ ...p, reward: { ...p.reward, run: 99, moment: null } })));
    box.now += 60000;
    poll(people);
  }
  return { box, els, scenes, go, poll, open: () => box.modalShown('streak-moment') };
}

test('plays when it is reached, once; after that only the card button plays it', () => {
  const s = stage([kid(1, M('b1'))]);
  s.go();
  assert.equal(s.scenes.length, 1);
  assert.match(s.els['sm-words'].innerHTML, /Kid &lt;1&gt;/);
  assert.match(s.els['sm-words'].innerHTML, /\$100 earned/);
  s.scenes[0].onLand();
  s.scenes[0].onEnd();
  assert.equal(s.open(), false);
  s.go();
  s.poll([kid(1, null)]); s.poll([kid(1, M('b2'))]); s.go();   // unticked and ticked again
  assert.equal(s.scenes.length, 1, 'no second showing');
  s.box.replayMoment('1');
  assert.equal(s.scenes.length, 2, 'the card button still plays it');
});

test('opening the hub never plays it, however often, touched or not, the same day or later', () => {
  for (const phone of [true, false]) {
    for (const date of ['2026-12-28', '2026-12-29']) {
      const s = stage([], { closed: true, phone });
      s.poll([kid(1, M('b1'))], date);
      s.go();
      s.box.lastInteraction = s.box.now;
      s.poll([kid(1, M('b1'))], date);
      s.go();
      assert.equal(s.scenes.length, 0, `${phone} ${date}`);
      s.box.replayMoment('1');
      assert.equal(s.scenes.length, 1, 'the button does');
    }
  }
});

test('a phone asleep since before it was reached plays it only if the chore that earned it was ticked there', () => {
  const wake = (tick) => {
    const s = stage([], { closed: true, phone: true });
    s.poll([kid(1, null), kid(2, null)]);
    if (tick === 'before') vm.runInContext('lastTick = { id: 10, at: Date.now() }', s.box);
    s.box.now += 3 * 3600e3;
    if (tick !== 'before' && tick) vm.runInContext(`lastTick = { id: ${tick}, at: Date.now() }`, s.box);
    s.poll([kid(1, M('b1')), kid(2, null)]);
    s.go();
    return s.scenes.length;
  };
  assert.equal(wake(null), 0);
  assert.equal(wake(10), 1, 'their own chore');
  assert.equal(wake(20), 0, 'someone else\'s chore');
  assert.equal(wake('before'), 0, 'ticked before the nap');
});

test('only a house chore counts as the tick that earned it', () => {
  const s = stage([], { closed: true });
  vm.runInContext('lastTick = { id: 10, at: Date.now() }', s.box);
  assert.equal(s.box.tickedFor(kid(1, null), s.box.now), true);
  for (const kind of ['personal', 'once']) {
    assert.equal(s.box.tickedFor({ ...kid(1, null), chores: [{ id: 10, kind }] }, s.box.now), false, kind);
  }
});

test('just reached: read moments ago, the run went up, and it is from today', () => {
  const after = (...steps) => {
    const s = stage([], { closed: true });
    for (const [people, gap = 60000] of steps) { s.poll(people); s.box.now += gap; }
    s.go();
    return s.scenes.length;
  };
  const now = [kid(1, M('b1'))];
  const broke = [{ ...kid(1, null), reward: { error: true } }];
  assert.equal(after([[kid(1, null)]], [now, 0]), 1);
  assert.equal(after([[kid(1, null)], 125000], [now, 0]), 1, 'one slow or missed poll');
  assert.equal(after([[kid(1, null)], 200000], [now, 0]), 0, 'too long ago');
  assert.equal(after([[kid(1, null)]], [broke], [now, 0]), 1, 'one failed read in between');
  assert.equal(after([broke], [now, 0]), 0, 'never read');
  assert.equal(after([[]], [now, 0]), 0, 'the person was not there');
  assert.equal(after([[kid(1, null, 100)]], [now, 0]), 0, 'only its lookup had failed on the load');
  assert.equal(after([[kid(1, null)]], [[kid(1, M('b1', '2026-12-27'))], 0]), 0, 'an earlier day');
  assert.equal(after([now], [[kid(1, M('s1:x:100'), 101)], 0]), 0, 'a new id, the same milestone');
});

test('a second, higher milestone the same day plays too', () => {
  const s = stage([kid(1, M('b1'))]);
  s.go();
  s.scenes[0].onEnd();
  s.poll([kid(1, { ...M('b2'), at: 101 }, 101)]);
  s.go();
  assert.equal(s.scenes.length, 2);
});

test('one waiting to play holds off a reload, until it lapses', () => {
  const s = stage([kid(1, M('b1'))], { night: true });
  assert.equal(s.box.momentPending(), true);
  s.box.now += 4 * 60000;
  assert.equal(s.box.momentPending(), false);
});

test('two people on one day: one after the other', () => {
  const s = stage([kid(1, M('b1')), kid(2, M('b2'))]);
  s.go();
  s.box.now += 2000;
  s.box.closeMoment(true);   // a tap skips the first, and only the first
  s.go();
  assert.equal(s.scenes.length, 2);
  assert.match(s.els['sm-words'].innerHTML, /Kid &lt;2&gt;/);
});

test('the tap that finished the last chore cannot close it', () => {
  const s = stage([kid(1, M('b1'))]);
  s.go();
  s.box.now += 1000;
  s.box.closeMoment(true);
  assert.equal(s.open(), true);
});

test('a dim wall plays it only for a touch, and not hours later; a dim phone plays it', () => {
  const s = stage([kid(1, M('b1'))], { night: true });
  s.go();
  assert.equal(s.scenes.length, 0, 'an empty room');
  s.box.lastInteraction = s.box.now; s.go();
  assert.equal(s.scenes.length, 1, 'someone is there');
  const own = stage([kid(1, M('b1'))], { night: true });
  vm.runInContext('lastTick = { id: 10, at: Date.now() }', own.box);
  own.go();
  assert.equal(own.scenes.length, 1, 'their own tick, slow to save');
  const late = stage([kid(1, M('b1'))], { night: true });
  late.go();
  late.box.now += 4 * 60000;
  late.box.night = false; late.box.lastInteraction = late.box.now; late.go();
  assert.equal(late.scenes.length, 0, 'the morning only has the gold card');
  const p = stage([kid(1, M('b1'))], { phone: true, night: true });
  p.go();
  assert.equal(p.scenes.length, 1);
});

test('soonPlayMoment: the later ask wins, so the confetti gets its second', () => {
  const s = stage([kid(1, M('b1'))]);
  s.box.soonPlayMoment(600);
  s.box.soonPlayMoment(1100);
  s.box.soonPlayMoment(600);
  assert.deepEqual([...s.box.waits], [600, 1100]);
  s.go();
  assert.equal(s.scenes.length, 1);
});

test('plays over one person\'s screen, where the last chore may just have been ticked', () => {
  const s = stage([kid(1, M('b1'))]);
  s.box.openView = 'person:1'; s.go();
  assert.equal(s.scenes.length, 1);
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

test('a broken canvas: tried once, never every poll', () => {
  let tries = 0;
  const b = stage([kid(1, M('b1'))], { streakScene: () => { tries++; throw new Error('no canvas'); } });
  b.go(); b.go();
  assert.equal(tries, 1);
  assert.equal(b.open(), false);
});

test('no money line for streak only, and a failed wallet plays nothing', () => {
  const s = stage([{ person: { id: 9, name: 'X', color: '#fff' }, reward: { error: true, moment: M('x') } },
    kid(1, { ...M('s1'), cents: 0 })]);
  s.go();
  assert.equal(s.scenes.length, 1);
  assert.doesNotMatch(s.els['sm-words'].innerHTML, /earned/);
});
