// Winter (winter.js): the drip, the cardinal, the frost, the wind, and the
// twinkle on every strand of lights. Run with `node --test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'family_hub', 'web', 'static');
const at = (h = 12, m = 0, s = 0) => new Date(2027, 0, 12, h, m, s).getTime();
const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
const classes = (...names) => ({ contains: (c) => names.includes(c) });

// one title row: a title, a button on the right, and the card under it
function row({ x = 0, w = 400, y = 100, cams = false, title = 100, button = 100 } = {}) {
  const r = {
    kids: [], getBoundingClientRect: () => rect(x, y, x + w, y + 30),
    children: [{ classList: classes('tick'), getBoundingClientRect: () => rect(x, y, x, y) },
      { classList: classes(), getBoundingClientRect: () => rect(x, y, x + title, y + 30) },
      { classList: classes('act'), getBoundingClientRect: () => rect(x + w - button, y, x + w, y + 30) }],
    parentElement: null,
    closest: (q) => (q === '.tiles' && cams ? {} : null),
    appendChild: (el) => { el.isConnected = true; r.kids.push(el); },
  };
  r.parentElement = { querySelector: () => ({ getBoundingClientRect: () => rect(x, y + 36, x + w, y + 300) }) };
  return r;
}

function hub({ look = 'winter-aurora', open = false, hidden = false, far = false, bar = rect(24, 10, 1896, 68), rows = [row()], width = 5, wx = { available: true, temp: 40, unit: '°F' }, zoom = '' } = {}) {
  const watchers = [];
  const plays = [], props = {};
  const piece = (name) => ({ offsetWidth: width, animate: (frames, o) => plays.push({ name, frames, o }) });
  const pieces = { 'body > .season-fx .wn-wink': piece('wink'), 'body > .season-fx .wn-drop': piece('drop'), 'body > .season-fx .sn-eyes': piece('eyes'), 'body > .season-fx .sn-leaves': piece('leaves') };
  const paces = [], timers = [];
  const leaves = [0, 1].map(() => ({ ...piece('leaves'), getAnimations: (o) => [...(o?.subtree ? [{ animationName: 'sn-fall', updatePlaybackRate: (r) => paces.push(r) }] : []), { updatePlaybackRate: () => paces.push('the lean itself') }] }));
  const snow = [piece('snow'), piece('snow')];
  const box = {
    setTimeout: (f, ms) => timers.push([f, ms]), open, Date, Math, String, Number, weatherData: wx, look, pieces, width,
    window: { innerHeight: 1080 },
    MutationObserver: class { constructor(f) { this.f = f; } observe(host) { this.host = host; watchers.push(this); } disconnect() { watchers.splice(watchers.indexOf(this), 1); } },
    document: {
      hidden, body: { classList: classes(far ? 'far' : '') },
      documentElement: { getAttribute: () => box.look, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } },
      querySelector: (q) => (q === '.wrap' ? { style: { zoom } } : q === '.topbar' ? { getBoundingClientRect: () => bar } : q === '.wn-bird' ? rows.flatMap((r) => r.kids).find((k) => !k.gone) || null : pieces[q] || null),
      querySelectorAll: (q) => (q === '.wrap .shead' ? rows : q === 'body > .season .sn-snow.back, body > .season-fx .sn-snow.front, body > .season .sn-petals, body > .season .sn-seeds' ? snow : q === 'body > .season .sn-leaves, body > .season-fx .sn-leaves' ? leaves : []),
      createElement: () => {
        const el = { style: {}, kids: [], setAttribute() {}, appendChild: (k) => el.kids.push(k), remove: () => { el.gone = true; } };
        el.animate = (frames, o) => { const a = { name: 'bird', frames, o, cancel: () => a.oncancel() }; plays.push(a); return a; };
        return el;
      },
    },
    surfaceOpen: () => box.open,
  };
  vm.createContext(box);
  vm.runInContext(readFileSync(join(dir, 'winter.js'), 'utf8'), box);
  // a card painted afresh: its title row is a new one under the same parent
  const repaint = (i, opts) => {
    const old = rows[i], fresh = row(opts);
    fresh.parentElement = Object.assign(old.parentElement, fresh.parentElement);
    for (const k of old.kids) k.isConnected = false;
    rows[i] = fresh;
    for (const w of [...watchers]) if (w.host === fresh.parentElement) w.f();
    return fresh;
  };
  return { box, plays, props, rows, watchers, repaint, paces, timers, leaves };
}
const run = (h, from, to) => {
  const out = [];
  for (let t = from; t < to; t += 1000) {
    const n = h.plays.length;
    h.box.winterTick(t);
    for (const p of h.plays.slice(n)) {
      out.push([p.name, t]);
      if (p.name === 'bird') p.onfinish();
    }
  }
  return out;
};
const spot = (f) => f.transform.match(/translate3d\((-?[\d.]+)px, (-?[\d.]+)px/).slice(1).map(Number);

test('the lower frost grows in the evening and melts by noon', () => {
  const { box } = hub();
  assert.deepEqual([12, 15, 17, 20, 23, 2, 6, 9].map((h) => box.wnFrost(at(h))), [150, 150, 150, 175, 200, 200, 200, 175]);
  const h = hub();
  h.box.winterTick(at(23));
  assert.equal(h.props['--sn-frost-br'], '200px');
  h.box.look = 'christmas-cabin';
  h.box.winterTick(at(23, 0, 1));
  assert.ok(!('--sn-frost-br' in h.props), 'the next season starts at its own size');
});

test('ice drips only when it is known to be thawing', () => {
  const { box } = hub();
  const w = (temp, unit = '°F', more = {}) => box.wnIcyDrip({ available: true, temp, unit, ...more });
  assert.deepEqual([w(33), w(32), w(31), w(1, '°C'), w(0, 'C'), w('41.2')], [true, false, false, true, false, true]);
  for (const bad of [null, undefined, '', 'x']) assert.equal(w(bad), false);
  assert.equal(w(50, '°F', { available: false }), false);
  assert.equal(w(50, '°F', { stale: true }), false);
  assert.equal(box.wnIcyDrip(null), false);
});

test('a strip of repeated tiles puts its points where the browser draws them', () => {
  const { box } = hub();
  const pts = box.wnTilePoints({ x: 40, y: 63, w: 1840, h: 42 }, { w: 230, h: 42, at: [[29, 19.5]] });
  assert.equal(pts.length, 8);
  assert.deepEqual(Array.from(pts[1], Math.round), [299, 83]);
  // the ice's tips are fractions; a narrow phone still gets one whole tile
  const one = box.wnTilePoints({ x: 30, y: 0, w: 150, h: 34 }, { w: 400, h: 34, at: [[0.5, 1]] });
  assert.deepEqual(JSON.parse(JSON.stringify(one)), [[105, 34]]);
});

test('an hour of winter is a few small things, and nothing the moment it loads', () => {
  const h = hub();
  const seen = run(h, at(14), at(15)), n = (name) => seen.filter(([k]) => k === name).length;
  assert.ok(seen[0][1] > at(14));
  assert.ok(n('drop') >= 50 && n('drop') <= 52, String(n('drop')));
  assert.ok(n('snow') >= 28 && n('snow') <= 30, 'two layers of snow, every four minutes');
  assert.equal(n('bird'), 0);
});

test('freezing weather, another season, a page on top or a hidden layer stop it', () => {
  const names = (o) => new Set(run(hub(o), at(14), at(14, 30)).map(([k]) => k));
  assert.ok(!names({ wx: { available: true, temp: 20, unit: '°F' } }).has('drop'));
  assert.ok(!names({ wx: null }).has('drop'));
  const xmas = names({ look: 'christmas-cabin' });
  assert.deepEqual([...xmas], ['wink'], 'the holidays only get the twinkle');
  for (const o of [{ open: true }, { hidden: true }, { width: 0 }]) assert.equal(names(o).size, 0);
});

test('the twinkle sits on a bulb, on the wall and on the bigger far view strand', () => {
  for (const [o, y] of [[{ width: 46 }, [82.5, 87.3]], [{ width: 46, far: true }, [22.9, 29.6]]]) {
    const h = hub({ look: 'christmas-cabin', ...o });
    h.box.wnTwinkle(5);
    const [, top] = spot(h.plays[0].frames[0]);
    assert.ok(y.some((v) => Math.abs(top + 23 - v) < 1), `${top + 23}`);
    assert.equal(h.plays[0].frames.at(-1).opacity, 0);
  }
  const gone = hub({ look: 'christmas-cabin', bar: rect(0, -200, 390, -40) });
  gone.box.wnTwinkle(5);
  assert.equal(gone.plays.length, 0, 'scrolled off a phone');
});

test('a drop falls only in the empty stretch between a title and its button', () => {
  for (let slot = 0; slot < 40; slot += 1) {
    const h = hub();
    h.box.wnDrip(slot);
    const [x, y] = spot(h.plays[0].frames.at(-1));
    assert.ok(x > 100 && x < 300, `${x}`);
    assert.ok(y < 136, 'and stops at the card');
  }
  const full = hub({ rows: [row({ title: 250, button: 150 })] });
  full.box.wnDrip(1);
  const far = hub({ far: true });
  far.box.wnDrip(1);
  assert.equal(full.plays.length + far.plays.length, 0);
});

test('the cardinal comes four times a day', () => {
  const seen = run(hub(), at(0), at(23, 59)).filter(([k]) => k === 'bird').map(([, t]) => new Date(t).toTimeString().slice(0, 5));
  assert.deepEqual(seen, ['08:20', '10:50', '13:35', '16:10']);
  assert.equal(run(hub({ look: 'christmas-cabin' }), at(8), at(9)).filter(([k]) => k === 'bird').length, 0);
});

test('spring keeps the visits and the wind, and leaves the ice and the frost to winter', () => {
  const h = hub({ look: 'spring-blossom-lane' });
  const seen = run(h, at(8), at(9)).map(([k]) => k);
  assert.equal(seen.filter((k) => k === 'bird').length, 1);
  assert.ok(seen.includes('snow'), 'the petals lean');
  assert.ok(!seen.includes('drop'));
  assert.ok(!('--sn-frost-br' in h.props));
  assert.equal(run(hub({ look: 'easter-egg-tree' }), at(8), at(9)).filter(([k]) => k === 'bird').length, 1, 'Easter has its rabbit');
  const summer = run(hub({ look: 'summer-lake-dock' }), at(8), at(9)).map(([k]) => k);
  assert.equal(summer.filter((k) => k === 'bird').length, 1, 'summer has its finch');
  assert.ok(summer.includes('snow') && !summer.includes('drop'), 'the seeds lean, no ice drips');
  assert.equal(run(hub({ look: 'july-porch-bunting' }), at(8), at(9)).filter(([k]) => k === 'bird').length, 0);
  const low = hub({ look: 'spring-blossom-lane' });
  low.box.wnBird('a');
  assert.equal(low.rows[0].kids[0].style.top, '-21px', 'no snow on the edge to stand in');
  const snowy = hub();
  snowy.box.wnBird('a');
  assert.equal(snowy.rows[0].kids[0].style.top, '-19px', 'in winter it stands in the snow');
});

test('a visit nobody could see waits two minutes, then is skipped', () => {
  const h = hub({ open: true });
  h.box.winterTick(at(8, 20, 5));
  h.box.open = false;
  h.box.winterTick(at(8, 21, 50));
  assert.equal(h.plays.filter((p) => p.name === 'bird').length, 1);
  const late = hub();
  late.box.winterTick(at(8, 22));
  assert.equal(late.plays.length, 0);
});

test('the cardinal never lands on a camera, on words, off the screen or beside another', () => {
  const bird = (o) => { const h = hub(o); return [h.box.wnBird('a'), h]; };
  for (const o of [{ rows: [row({ cams: true })] }, { rows: [row({ title: 200, button: 160 })] }, { rows: [row({ y: 1000 })] }, { rows: [row({ y: 10 })] }, { far: true }, { rows: [] }]) {
    assert.equal(bird(o)[0], false, JSON.stringify(o));
  }
  for (const name of ['a', 'Tue Jan 12 2027 8:20', 'Wed Jan 13 2027 16:10', 'zz', 'q']) {
    const h = hub({ rows: [row({ cams: true }), row({ x: 500 })] });
    assert.equal(h.box.wnBird(name), true);
    assert.equal(h.rows[0].kids.length, 0);
    const box = h.rows[1].kids[0], left = parseFloat(box.style.left);
    assert.ok(left >= 100 && left + 46 + 12 <= 300, 'clear of both, hops included');
    assert.equal(h.box.wnBird(name), false, 'one at a time');
    h.plays[0].oncancel();
    assert.ok(box.gone, 'and nothing is left behind');
  }
});

test('its steps run in order, starting and ending behind the card', () => {
  const h = hub();
  h.box.wnBird('a');
  const { frames } = h.plays[0], offs = Array.from(frames, (f) => f.offset);
  assert.deepEqual(offs, [...offs].sort((a, b) => a - b), 'a browser refuses frames out of order');
  assert.deepEqual([offs[0], offs.at(-1)], [0, 1]);
  assert.ok(spot(frames[0])[1] >= 46 && spot(frames.at(-1))[1] >= 46);
});

test('a card painted afresh mid visit keeps its bird, and a finished visit lets go', () => {
  const h = hub();
  h.box.wnBird('a');
  const bird = h.rows[0].kids[0], left = bird.style.left;
  const fresh = h.repaint(0, {});
  assert.equal(fresh.kids[0], bird, 'the same bird, its visit still running');
  assert.ok(!bird.gone);
  assert.equal(bird.style.left, left);
  assert.equal(h.plays.length, 1);
  h.plays[0].onfinish();
  assert.ok(bird.gone);
  assert.equal(h.watchers.length, 0);
  const tight = hub();
  tight.box.wnBird('a');
  const was = tight.rows[0].kids[0];
  assert.equal(tight.repaint(0, { title: 250 }).kids.length, 0, 'the new title is too long');
  assert.ok(was.gone);
  assert.equal(tight.watchers.length, 0);
});

test('a bird whose steps the browser refuses leaves nothing behind', () => {
  const h = hub(), make = h.box.document.createElement;
  h.box.document.createElement = () => ({ ...make(), animate: () => { throw new TypeError('no'); } });
  assert.throws(() => h.box.wnBird('a'));
  assert.equal(h.rows[0].kids.length, 0);
});

test('it stands at the card edge, clear of the words in the tightest room', () => {
  const h = hub({ rows: [row({ title: 160, button: 150 })] });
  assert.equal(h.box.wnBird('a'), true);
  const { left, top } = h.rows[0].kids[0].style;
  assert.equal(top, '-19px');
  assert.ok(parseFloat(left) >= 170 && parseFloat(left) + 58 <= 250, left);
});

test('a wall shrunk to fit a smaller screen keeps every piece in place', () => {
  const z = 0.75;
  const h = hub({ zoom: String(z), rows: [row({ x: 600 })] });
  h.box.wnBird('a');
  const { left, top } = h.rows[0].kids[0].style;
  const x = 600 + parseFloat(left) * z;
  assert.ok(x >= 710 && x + 58 * z <= 890, `${x}`);
  assert.equal(top, '-7px', '36 screen px are 48 of the wall\'s own, less 58, plus 3');
  const s = h.box.wnStrip(34);
  assert.deepEqual([s.x, s.y, s.w, s.h], [36, 64.25, 1848, 25.5]);
  // as many tiles as the style draws: 1848 / .75 / 400
  assert.equal(h.box.wnTilePoints(s, { w: 400, h: 34, at: [[0.5, 1]] }).length, 6);
  const far = hub({ zoom: String(z), far: true }).box.wnStrip(34);
  assert.deepEqual([far.y, far.h], [-0.5, 43.5]);
});

test('no drop falls far down the page or onto a card right under the ice', () => {
  for (const y of [500, 60]) {
    const h = hub({ rows: [row({ y })] });
    h.box.wnDrip(1);
    assert.equal(h.plays.length, 0, `${y}`);
  }
});

test('the wind leans the snow one way, then the other, and lets it stand up again', () => {
  const lean = [1, 2].map((slot) => {
    const h = hub();
    h.box.wnGust(slot);
    const { frames } = h.plays[0];
    // on top of a windy day's steady lean (sky.js), never instead of it
    assert.equal(JSON.parse(JSON.stringify(h.plays[0])).o.composite, 'add');
    assert.match(frames[0].transform, /^skewX\(-?0deg\)$/);
    assert.match(frames.at(-1).transform, /^skewX\(-?0deg\)$/);
    return parseFloat(frames[3].transform.slice(6));
  });
  assert.equal(lean[0], 11);
  assert.equal(lean[1], -11);
});

test('every ten minutes a gust catches the falling leaves for three seconds, then lets go', () => {
  for (const look of ['fall-aspen-grove', 'thanksgiving-harvest-table']) {
    const n = run(hub({ look }), at(14), at(15)).filter(([k]) => k === 'leaves').length;
    assert.ok(n >= 10 && n <= 12, `${look}: ${n}, two layers of leaves each time`);
  }
  assert.ok(!run(hub({ look: 'halloween-treehouse' }), at(14), at(15)).some(([k]) => k === 'leaves'));
  const h = hub({ look: 'fall-aspen-grove' });
  h.box.wnLeafGust(1);
  assert.equal(h.plays[0].o.composite, 'add');
  assert.ok(h.plays[0].frames.some((f) => /skewX\(-?1[0-9]deg\)/.test(f.transform)), 'they lean');
  assert.match(h.plays[0].frames.at(-1).transform, /^skewX\(-?0deg\)$/);
  assert.deepEqual(h.paces, [2.6, 2.6], 'the leaves hurry, the lean keeps its own time');
  assert.deepEqual(h.timers.map(([, ms]) => ms), [3000, 3000]);
  for (const [f] of h.timers) f();
  assert.deepEqual(h.paces.slice(2), [1, 1], 'and settle back');
  const room = hub({ look: 'fall-reading-nook' });
  room.leaves[0].offsetWidth = 0;
  room.box.wnLeafGust(1);
  assert.deepEqual([room.plays.length, room.paces.length], [1, 1], 'a room in the photo has no far leaves to blow');
  const hidden = hub({ look: 'fall-aspen-grove', width: 0 });
  hidden.box.wnLeafGust(1);
  assert.equal(hidden.plays.length + hidden.paces.length, 0, 'rain, a dim wall and reduced motion have none to blow');
});

test('a pair of eyes blinks once in an empty title row, on Halloween only', () => {
  const n = (o) => run(hub(o), at(14), at(16)).filter(([k]) => k === 'eyes').length;
  assert.ok([9, 10].includes(n({ look: 'halloween-treehouse' })), 'every twelve minutes, not counting the one a page opens in');
  assert.equal(n({ look: 'fall-aspen-grove' }), 0);
  for (const o of [{ open: true }, { hidden: true }, { width: 0 }, { far: true }, { rows: [row({ cams: true })] }, { rows: [row({ w: 270 })] }, { rows: [row({ y: -20 })] }, { rows: [row({ y: 1060 })] }]) {
    assert.equal(n({ look: 'halloween-treehouse', ...o }), 0, JSON.stringify(o));
  }
  for (let slot = 0; slot < 6; slot++) {
    const h = hub({ look: 'halloween-treehouse' });
    h.box.wnEyes(slot);
    const { frames, o } = h.plays[0];
    const [x, y] = spot(frames[1]);
    assert.ok(x >= 110 && x + 52 <= 290, `between the title and its button: ${x}`);
    assert.ok(y + 23 <= 136, 'above the card, never over it');
    assert.equal(frames[0].opacity + frames.at(-1).opacity, 0);
    assert.equal(frames.filter((f) => f.opacity === 1 && f.transform.endsWith('scaleY(0.06)')).length, 1, 'one blink');
    assert.ok(o.duration < 6000);
  }
});
