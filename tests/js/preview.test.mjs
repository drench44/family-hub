// The live picture in Settings (preview.js). A small fake page is enough: what
// matters is what goes into the frame, what follows a tap, and what is let go.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const src = readFileSync(join(root, 'src/family_hub/web/static/preview.js'), 'utf8');

function attrsOf(init) {
  const m = new Map(Object.entries(init));
  return {
    get attributes() { return [...m].map(([name, value]) => ({ name, value })); },
    hasAttribute: (k) => m.has(k),
    getAttribute: (k) => (m.has(k) ? m.get(k) : null),
    setAttribute: (k, v) => { m.set(k, String(v)); },
    removeAttribute: (k) => { m.delete(k); },
  };
}

function page({ look = { 'data-theme': 'grey', 'data-look': 'fall-maple', 'data-odd': 'a"b' } } = {}) {
  const win = {}, timers = [], watchers = [], sizers = [], cameras = [], stripped = [], removed = [], stills = [];
  const html = attrsOf(look);
  const part = (name) => ({ name, cloneNode() { return { copyOf: name, outerHTML: `<i class="${name}"></i>`, querySelectorAll: (sel) => (sel === '.tile-camera' ? (name === 'wrap' ? cameras : [])
    : [{ remove: () => stripped.push([name, sel]) }]) }; },
    querySelectorAll: () => cameras.map((c) => c.real) });
  const parts = { 'body > .season': part('season'), '.wrap': part('wrap'), 'body > .season-fx': part('fx'), 'body > .tabbar': part('tabbar'),
    'body > .season-fx .sn-lights': { isLights: true }, '.hub-grid > .cal': part('cal'), '.season': part('season'), '.topbar': part('topbar'), '.season-fx': part('fx') };
  const document = {
    documentElement: html,
    head: { querySelectorAll: () => [{ outerHTML: '<link rel="stylesheet" href="styles.css">' }] },
    body: { cloneNode: () => { const kids = []; return { classList: { remove: (c) => removed.push(c) }, removeAttribute: (a) => removed.push(a), appendChild: (k) => kids.push(k), get outerHTML() { return `<body>${kids.map((k) => k.outerHTML).join('')}</body>`; } }; } },
    querySelector: (sel) => parts[sel] || null,
    createElement: (tag) => ({ tag, ...attrsOf({}), on: {}, addEventListener(t, f) { this.on[t] = f; } }),
  };
  class Watch { constructor(fn) { this.fn = fn; this.live = false; watchers.push(this); } observe(target, opts) { this.live = true; this.target = target; this.opts = opts; } disconnect() { this.live = false; } }
  class Size { constructor(fn) { this.fn = fn; this.live = false; sizers.push(this); } observe() { this.live = true; } disconnect() { this.live = false; } }
  const sandbox = { document, MutationObserver: Watch, ResizeObserver: Size, encodeURIComponent, Array,
    escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;'),
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].off = true; },
    window: { innerWidth: 1920, innerHeight: 1080, addEventListener: (t, f) => { win[t] = f; } } };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const mkBox = () => ({ isConnected: true, clientWidth: 0, css: {}, classes: new Set(),
    style: { setProperty(k, v) { this[k] = v; } }, classList: { add(c) { this.has = c; } },
    replaceChildren(f) { this.frame = f; f.parentNode = this; f.isConnected = true; } });
  const swapped = [], same = new Set();   // same: parts the picture already shows as they are
  const inner = attrsOf({ 'data-theme': 'grey', 'data-gone': '1' });
  const load = (box) => { box.frame.contentDocument = { documentElement: inner, importNode: (n) => n, querySelectorAll: () => stills,
    querySelector: (sel) => ({ outerHTML: same.has(sel) ? parts[sel].cloneNode().outerHTML : 'old', replaceWith: (n) => swapped.push([sel, n.copyOf]) }) }; box.frame.on.load(); };
  const run = () => { timers.filter((t) => !t.off && !t.ran).forEach((t) => { t.ran = true; t.fn(); }); };
  return { sandbox, html, inner, mkBox, load, run, swapped, same, watchers, sizers, cameras, stripped, stills, removed, win };
}

test('the frame runs no scripts, takes no focus, and is the size of this screen', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  assert.equal(box.frame.getAttribute('sandbox'), 'allow-same-origin');
  assert.equal(box.frame.getAttribute('tabindex'), '-1');
  assert.equal(box.style['--pv-w'], 1920);
  assert.equal(box.style['--pv-h'], 1080);
  box.clientWidth = 960;
  p.sizers[0].fn();
  assert.equal(box.style['--pv-k'], 0.5);
});

test('the picture is sized before it shows, without waiting for the observer', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  box.clientWidth = 480;
  let whenShown = null;
  box.classList.add = () => { whenShown = box.style['--pv-k']; };
  p.load(box);
  assert.equal(whenShown, 0.25);
});

test('the copy holds the look, the styles and the page, and none of the passing states', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  const doc = box.frame.srcdoc;
  assert.match(doc, /<html data-theme="grey" data-look="fall-maple" data-odd="a&quot;b">/);
  assert.match(doc, /href="styles\.css"/);
  assert.match(doc, /class="season".*class="wrap".*class="tabbar".*class="fx"/);
  assert.match(doc, /\.season, \.season-fx, \.wrap \*[^{]*\{ animation: none !important; \}/);
  assert.match(doc, /animation-play-state: paused/);
  assert.match(doc, /html \{ overflow: hidden !important; \}/);
  assert.deepEqual(p.removed, ['is-night', 'overlay-open', 'look-page-open', 'far', 'pic', 'style']);
  assert.deepEqual(p.stripped.map(([name]) => name), ['season', 'wrap', 'tabbar', 'fx']);
  assert.ok(p.stripped.every(([, sel]) => sel === 'iframe, video, canvas, script'), 'nothing that plays is copied');
});

test('a live camera on show becomes one still; an offline one or one out of sight is never asked for', () => {
  const p = page(), box = p.mkBox();
  const cam = (id, off, shown = true) => { const live = { replaceWith(n) { this.now = n; } }; return { live, dataset: { cam: id }, classList: { contains: () => off }, querySelector: () => live, real: { offsetParent: shown ? {} : null } }; };
  const on = cam('back yard', false), off = cam('gate', true), away = cam('page grid', false, false);
  p.cameras.push(on, off, away);
  p.sandbox.pvMount(box);
  assert.equal(on.live.now.tag, 'img');
  assert.equal(on.live.now.getAttribute('data-still'), '/api/tiles/camera.jpg?src=back%20yard');
  assert.equal(on.live.now.getAttribute('src'), null, 'a slow camera never holds the picture back');
  assert.equal(off.live.now, undefined);
  assert.equal(away.live.now, undefined);
  p.stills.push(on.live.now);
  p.load(box);
  assert.equal(on.live.now.getAttribute('src'), '/api/tiles/camera.jpg?src=back%20yard');
  assert.equal(on.live.now.getAttribute('alt'), 'No picture', 'a camera that fails says so');
});

test('a new look shows at once, then the parts the page redraws for it follow', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  p.load(box);
  assert.equal(box.classList.has, 'is-ready');
  assert.equal(p.inner.getAttribute('data-gone'), null, 'an attribute the page dropped is dropped');
  assert.equal(p.watchers[0].target, p.html);
  assert.equal(p.watchers[0].opts.attributes, true);
  p.html.setAttribute('data-theme', 'light');
  p.watchers[0].fn();
  assert.equal(p.inner.getAttribute('data-theme'), 'light');
  assert.deepEqual(p.swapped, []);
  p.run();
  assert.deepEqual(p.swapped, [['.season', 'season'], ['.topbar', 'topbar'], ['.hub-grid > .cal', 'cal'], ['.season-fx', 'fx']]);
});

test('lights that come on long after the tap reach the picture too', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  p.load(box);
  p.run();
  p.swapped.length = 0;
  const lights = p.watchers.find((w) => w.target.isLights);
  assert.equal(lights.opts.childList, true);
  lights.fn();
  p.run();
  assert.ok(p.swapped.some(([sel]) => sel === '.season-fx'));
  p.sandbox.pvMount(null);
  assert.equal(lights.live, false);
});

test('a part that did not change is left alone, so its photo never blinks', () => {
  const p = page(), box = p.mkBox();
  p.same.add('.season');
  p.sandbox.pvMount(box);
  p.load(box);
  p.run();
  assert.deepEqual(p.swapped.map(([sel]) => sel), ['.topbar', '.hub-grid > .cal', '.season-fx']);
});

test('a repaint keeps the picture; leaving the page lets it go', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  const first = box.frame;
  p.sandbox.pvMount(box);
  assert.equal(box.frame, first);
  p.sandbox.pvMount(null);
  assert.equal(p.watchers[0].live, false);
  assert.equal(p.sizers[0].live, false);
});

test('a page that closed around it is noticed on the next change', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  p.load(box);
  box.frame.isConnected = false;
  p.watchers[0].fn();
  assert.equal(p.watchers[0].live, false);
});

test('a new width draws it again; only a new height does not', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.pvMount(box);
  const first = box.frame;
  p.sandbox.window.innerHeight = 900;
  p.win.resize(); p.run();
  assert.equal(box.frame, first);
  p.sandbox.window.innerWidth = 1280;
  p.win.resize(); p.run();
  assert.notEqual(box.frame, first);
  assert.equal(box.style['--pv-w'], 1280);
});

test('a turn while Settings was closed still counts', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.window.innerWidth = 844;
  p.win.resize();
  p.sandbox.pvMount(box);
  const first = box.frame;
  p.sandbox.window.innerWidth = 1920;   // back to the width the page loaded at
  p.win.resize(); p.run();
  assert.notEqual(box.frame, first);
});

test('a browser that cannot watch the page says so', () => {
  const p = page(), box = p.mkBox();
  p.sandbox.ResizeObserver = undefined;
  assert.equal(p.sandbox.pvMount(box), false);
  assert.equal(box.frame, undefined);
});
