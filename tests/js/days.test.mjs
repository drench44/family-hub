// Special days (days.js): which day it is, and where the pie may stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'America/Los_Angeles';
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/family_hub/web/static');
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

function hub({ look = 'thanksgiving-harvest-table', columns = [], phone = false, birthday = '' } = {}) {
  const attrs = { 'data-look': look }, style = {}, classes = new Set();
  const corner = { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) }, style: { setProperty: (k, v) => { style[k] = v; } }, setAttribute: (k, v) => { style[k] = v; } };
  const box = {
    Date, Math, String, columns, phone, asked: 0,
    far: false, window: { innerWidth: 1920, innerHeight: 1080 },
    phoneLayoutActive: () => box.phone,
    birthday, bdayGreeting: () => box.birthday,
    document: {
      body: { classList: { contains: (c) => c === 'far' && box.far } },
      documentElement: { getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } },
      querySelector: (q) => (q === 'body > .season .sn-corner' ? corner : null),
      querySelectorAll: (q) => {
        assert.equal(q, '.wrap .hub-grid > *'); box.asked += 1;
        return box.columns.map((cards) => (Array.isArray(cards)
          ? { classList: { contains: () => false }, querySelectorAll: (sel) => { assert.equal(sel, '.card, .shead'); return cards.map((r) => ({ getBoundingClientRect: () => r })); } }
          : { classList: { contains: (c) => c === 'card' }, getBoundingClientRect: () => cards, querySelectorAll: () => [] }));
      },
    },
  };
  vm.createContext(box);
  vm.runInContext(readFileSync(join(dir, 'days.js'), 'utf8'), box);
  return { box, attrs, style, classes };
}

test('fall starts on the equinox, by this screen\'s own date', () => {
  const { box } = hub();
  // published times: 2026-09-23 00:05, 2027-09-23 06:02, 2028-09-22 11:45, 2031-09-23 05:15 UTC
  for (const [y, when] of [[2026, Date.UTC(2026, 8, 23, 0, 5)], [2027, Date.UTC(2027, 8, 23, 6, 2)], [2028, Date.UTC(2028, 8, 22, 11, 45)], [2031, Date.UTC(2031, 8, 23, 5, 15)]]) {
    assert.ok(Math.abs(box.firstOfFall(y).getTime() - when) < 25 * 60000, `${y}: ${box.firstOfFall(y).toISOString()}`);
  }
  assert.equal(box.dayName(at(2026, 9, 22, 0, 0), 'fall-aspen-grove'), 'first-fall');
  assert.equal(box.dayName(at(2026, 9, 22, 23, 59), 'fall-aspen-grove'), 'first-fall');
  assert.equal(box.dayName(at(2026, 9, 21, 23, 59), 'fall-aspen-grove'), '');
  assert.equal(box.dayName(at(2026, 9, 23, 0, 0), 'fall-aspen-grove'), '');
});

test('Halloween night starts at five and ends with the day', () => {
  const { box } = hub();
  const l = 'halloween-pumpkin-porch';
  assert.deepEqual([at(2026, 10, 31, 16, 59), at(2026, 10, 31, 17), at(2026, 10, 31, 23, 59), at(2026, 11, 1, 0), at(2026, 10, 30, 20)].map((t) => box.dayName(t, l)),
    ['', 'halloween-night', 'halloween-night', '', '']);
});

test('Thanksgiving is the fourth Thursday of November, whatever date that is', () => {
  const { box } = hub();
  for (const [y, day] of [[2026, 26], [2027, 25], [2028, 23], [2029, 22], [2030, 28]]) {
    const on = [];
    for (let d = 1; d <= 30; d++) if (box.dayName(at(y, 11, d), 'thanksgiving-pie-window') === 'thanksgiving') on.push(d);
    assert.deepEqual(on, [day], String(y));
  }
});

test('a day only counts while a look of its own season paints', () => {
  const { box } = hub();
  assert.equal(box.dayName(at(2026, 11, 26), 'christmas-santa-moon'), '');
  assert.equal(box.dayName(at(2026, 10, 31, 20), 'fall-aspen-grove'), '');
  assert.equal(box.dayName(at(2026, 11, 26), null), '');
  const h = hub({ look: 'halloween-treehouse' });
  h.box.dayTick(at(2026, 10, 31, 20));
  assert.equal(h.attrs['data-day'], 'halloween-night');
  h.attrs['data-look'] = 'none';
  h.box.dayTick(at(2026, 10, 31, 20) + 1000);
  assert.ok(!('data-day' in h.attrs), 'turning the look off ends it');
});

test('the pie takes the column with the most room, shrinks to fit, or stays away', () => {
  const { box } = hub();
  const spot = (...a) => { const s = box.cornerSpot(...a); if (s) assert.equal(s.y, 0); return s && { x: s.x, k: +s.k.toFixed(2) }; };
  const col = (left, right, bottom) => ({ left, right, bottom });
  assert.deepEqual(spot([col(24, 384, 750), col(408, 808, 1004), col(832, 1452, 1300)], 1080), { x: 204, k: 1 });
  assert.deepEqual(spot([col(24, 384, 900)], 1080), { x: 204, k: 0.61 });
  for (const cols of [[col(24, 384, 900), col(408, 808, 860)], [col(408, 808, 860), col(24, 384, 900)]]) assert.equal(spot(cols, 1080).x, 608, 'the roomier one, in any order');
  assert.equal(spot([col(24, 384, 930), col(408, 808, 1075)], 1080), null, 'too tight to stand in');
  assert.equal(spot([col(24, 84, 200)], 1080), null, 'too narrow');
  assert.equal(spot([], 1080), null);
});

test('on Thanksgiving Day the wall measures its columns now and then, and stacked sections are one column', () => {
  const chores = [rect(24, 100, 384, 750), rect(0, 0, 0, 0)], cal =   /* one card hidden */ [rect(408, 100, 808, 560)], todo = [rect(408, 600, 808, 1004)], cams = [rect(832, 100, 1452, 1300)];
  const h = hub({ columns: [cal, todo, chores, cams, []] });
  const t = at(2026, 11, 26);
  h.box.dayTick(t);
  assert.ok(h.classes.has('on'));
  assert.deepEqual([h.style['--cx'], h.style['--ck']], ['204px', '1.00']);
  for (let s = 1; s < 5; s++) h.box.dayTick(t + s * 1000);
  assert.equal(h.box.asked, 1, 'not every second');
  h.box.columns = [cal, todo, [rect(24, 100, 384, 1060)], cams];
  h.box.dayTick(t + 5000);
  assert.deepEqual([h.style['--cx'], h.style['--ck']], ['608px', '0.80'], 'the calendar ends high, but the to-dos stand under it: only a peek');
  h.box.columns = [chores, rect(408, 100, 1052, 1060)];   // the far view's card is a column itself
  h.box.dayTick(t - 3600000);
  assert.equal(h.style['--cx'], '204px');
  assert.ok(h.classes.has('on'), 'a clock set back measures again at once');
  h.box.columns = [rect(408, 100, 1052, 700)];
  h.box.dayTick(t);
  assert.equal(h.style['--cx'], '730px');
  h.box.columns = null;
  for (const s of [5, 6]) assert.throws(() => h.box.dayTick(t + s * 1000), 'a broken step keeps failing, so the header can say so');
});

test('a day\'s own piece peeks over the edge when every column is full; a season\'s stays away', () => {
  const { box } = hub();
  const peek = (cols, top) => { const s = box.cornerSpot(cols, 1080, top); return s && { ...s }; };
  const full = [{ left: 24, right: 384, bottom: 1066 }, { left: 408, right: 808, bottom: 1012 }, { left: 832, right: 1452, bottom: 1700 }];
  assert.equal(peek(full), null);
  assert.deepEqual(peek(full, 228), { x: 608, k: 0.8, y: 122 }, '60 of its 182 pixels show, 8 clear of the card');
  assert.deepEqual(peek([{ left: 0, right: 400, bottom: 1032 }], 228), { x: 200, k: 0.8, y: 142 });
  assert.equal(peek([{ left: 0, right: 400, bottom: 1033 }], 228), null, 'a sliver is not a cake');
  assert.equal(peek([{ left: 0, right: 239, bottom: 1012 }], 228), null, 'too narrow');
  assert.equal(peek([full[1], { left: 24, right: 384, bottom: 900 }], 228).y, 0, 'room to stand beats a peek');
  for (const cols of [[[24, 1025], [408, 1000]], [[408, 1000], [24, 1025]]]) assert.equal(peek(cols.map(([l, b]) => ({ left: l, right: l + 360, bottom: b })), 228).x, 588, 'the roomier gap, in any order');
  assert.equal(peek([{ left: 0, right: 400, bottom: 930 }], 150).y, 0, 'it never floats above the edge');
  const h = hub({ columns: [[rect(408, 100, 808, 1012)]] });
  h.box.dayTick(at(2026, 11, 26));
  assert.deepEqual([h.style['data-piece'], h.style['--ck'], h.style['--cy']], ['pie', '0.80', '60px']);
  h.box.dayTick(at(2026, 11, 27));
  assert.ok(!h.classes.has('on'), 'the wheat waits for room');
});

test('each season has its piece, and a day or a birthday brings its own', () => {
  const { box } = hub();
  assert.deepEqual(['fall-aspen-grove', 'halloween-treehouse', 'thanksgiving-pie-window', 'christmas-santa-moon', 'winter-x', 'valentine-x', 'spring-x', 'easter-x', 'summer-x', 'july-x', 'newyear-x', 'none', '', null]
    .map((l) => box.cornerPiece(l, '', false)), ['pumpkins', 'lantern', 'wheat', 'gifts', 'pine', 'roses', 'tulips', 'eggs', 'lemonade', 'lemonade', 'hats', '', '', '']);
  assert.equal(box.cornerPiece('thanksgiving-pie-window', 'thanksgiving', false), 'pie');
  assert.equal(box.cornerPiece('thanksgiving-pie-window', 'thanksgiving', true), 'cake');
  assert.equal(box.cornerPiece('newyear-x', '', true), 'cake');
  assert.equal(box.cornerPiece('birthday-candle-glow', '', false), 'cake', 'kept all year');
  assert.equal(box.cornerPiece('none', '', true), '', 'looks off means nothing extra');
});

test('the piece changes the moment its reason does, not at the next measuring', () => {
  const h = hub({ columns: [[rect(24, 100, 384, 500)]], look: 'fall-aspen-grove' });
  const t = at(2026, 10, 5);
  h.box.dayTick(t);
  assert.equal(h.style['data-piece'], 'pumpkins');
  h.box.birthday = 'Happy birthday, Ava';
  h.box.dayTick(t + 1000);
  assert.equal(h.style['data-piece'], 'cake');
  h.attrs['data-look'] = 'none';
  h.box.dayTick(t + 2000);
  assert.ok(!h.classes.has('on'));
  assert.equal(h.box.asked, 2, 'nothing to place, nothing to measure');
  delete h.box.bdayGreeting;
  h.attrs['data-look'] = 'fall-aspen-grove';
  h.box.dayTick(t + 3000);
  assert.equal(h.style['data-piece'], 'pumpkins', 'days.js works without bday.js');
});

test('the far view and a new window size place the piece again at once', () => {
  const h = hub({ columns: [[rect(24, 100, 384, 500)]], look: 'fall-aspen-grove' });
  const t = at(2026, 10, 5);
  h.box.dayTick(t);
  h.box.columns = [[rect(1066, 100, 1896, 500)]];
  h.box.far = true;
  h.box.dayTick(t + 1000);
  assert.equal(h.style['--cx'], '1481px');
  for (const [i, k] of ['innerWidth', 'innerHeight'].entries()) {
    h.box.window[k] -= 100;
    h.box.dayTick(t + 2000 + i * 1000);
    assert.equal(h.box.asked, 3 + i, k);
  }
  h.box.dayTick(t + 4000);
  assert.equal(h.box.asked, 4, 'and then it rests');
});

test('no piece on a phone, and the pie only on its day', () => {
  const chores = [[rect(24, 100, 384, 500)]];
  const p = hub({ columns: chores, phone: true });
  p.box.dayTick(at(2026, 11, 26));
  assert.ok(!p.classes.has('on') && p.box.asked === 0);
  const h = hub({ columns: chores });
  h.box.dayTick(at(2026, 11, 26) - 1000 * 43201);
  h.box.dayTick(at(2026, 11, 26, 0, 0));
  assert.equal(h.style['data-piece'], 'pie', 'there the moment the day starts');
  h.box.dayTick(at(2026, 11, 27, 0, 0) - 1000);
  h.box.dayTick(at(2026, 11, 27, 0, 0));
  assert.equal(h.style['data-piece'], 'wheat', 'gone the moment the day is');
});
