// Executable DOM tests for the glue in hub.js — run with `node --test`.
// Sibling to hub.test.mjs (which covers the PURE helpers in common.js); this
// file exercises the DOM-touching functions that hub.test.mjs can't reach:
//   - showToast:      builds the .hub-toast element (textContent, no innerHTML)
//   - toggleChore:    on a FAILED write, surfaces the "couldn't save" toast
//   - renderCalendar: maps /api/hub event fields into the calendar DOM
//
// Why a hand-rolled DOM and not jsdom/linkedom/happy-dom: this repo ships NO
// package.json and installs NO node_modules — the box runs this suite inside a
// read-only `node:20-alpine` mount (see tests/test_js.py) and CI runs a bare
// `node --test tests/js/*.mjs` with no `npm install`. A devDependency would go
// unresolved in both. So, mirroring the existing hub.test.mjs pattern, hub.js
// (a classic <script>, no exports) is loaded into a vm context alongside a
// minimal fake `document`/`window` seeded with the real ids from index.html.
// hub.js's functions are function *declarations*, so they surface as sandbox
// globals; its load-time side effects (tickClock, the click listener, the
// setInterval poll loop, the initial poll()) run harmlessly against the stub —
// timers are no-ops and `fetch` rejects straight into poll()'s offline path.
// No behaviour-changing refactor of hub.js was needed to make this work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const staticDir = join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'src', 'family_hub', 'web', 'static');
const commonSrc = readFileSync(join(staticDir, 'common.js'), 'utf8');
const hubSrc = readFileSync(join(staticDir, 'hub.js'), 'utf8');
const settingsSrc = readFileSync(join(staticDir, 'settings.js'), 'utf8');
const previewSrc = readFileSync(join(staticDir, 'preview.js'), 'utf8');
const farSrc = readFileSync(join(staticDir, 'far.js'), 'utf8');
const picSrc = readFileSync(join(staticDir, 'picture.js'), 'utf8');
const nySrc = readFileSync(join(staticDir, 'newyear.js'), 'utf8');
const xmasSrc = readFileSync(join(staticDir, 'xmas.js'), 'utf8');
const camZoomSrc = readFileSync(join(staticDir, 'camzoom.js'), 'utf8');
const personSrc = readFileSync(join(staticDir, 'person.js'), 'utf8');

// The elements that genuinely exist in index.html. getElementById returns null
// for anything else (e.g. 'toast'), so hub.js's create-if-missing branches run
// for real — that's the whole point of the showToast assertions below.
const SEEDED_IDS = [
  'conn-word', 'clock-date', 'clock-time', 'cal', 'people', 'todo-slot', 'tiles',
  'camgrid',
  'panels', 'tabbar', 'overlay', 'overlay-home', 'overlay-content', 'ev-modal',
  'ev-card',
  'chore-modal', 'chore-card', 'chore-editor',
  'confirm-modal', 'confirm-card', 'confirm-msg', 'confirm-sub',
  'settings-version',
];

// A Map-backed Web Storage stub (localStorage / sessionStorage) — just the
// getItem/setItem/removeItem the self-heal uses, with string coercion like the
// real thing. Seeded from an optional {key: value} object.
function makeWebStore(init) {
  const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, String(v)]));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _map: m,
  };
}

function makeClassList() {
  const s = new Set();
  return {
    add: (...c) => c.forEach((x) => s.add(x)),
    remove: (...c) => c.forEach((x) => s.delete(x)),
    toggle: (c, force) => {
      const on = force === undefined ? !s.has(c) : force;
      if (on) s.add(c); else s.delete(c);
      return on;
    },
    contains: (c) => s.has(c),
  };
}

// A DOM node thin enough to satisfy exactly what hub.js touches: text/markup
// sinks, a classList, a dataset, a style with setProperty, and a tree so an
// appended element becomes findable by id (as it would once in the document).
//
// buildChoreForm (moved to common.js in Task 2, shared with hub.js) renders by
// assigning a full HTML string to `host.innerHTML` and then re-finding its own
// pieces via `host.querySelector('.f-title')` etc. To exercise it for real
// (not just assert it doesn't throw), `innerHTML` below parses the assigned
// markup into a tiny live tree — good enough for the class/attribute selectors
// this codebase actually uses — while the getter still returns the exact
// string that was set, so every existing `assert.match(el.innerHTML, /re/)`
// in this file keeps reading raw HTML, unaffected by the new parsing.
const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link']);

// focus() on any fake node records it as the CURRENT sandbox document's
// activeElement (newHub points this at its document), so the dialog focus
// tests can see where focus went without a real focus model.
let focusDoc = null;
function fakeFocus(node) { if (focusDoc) focusDoc.activeElement = node; }

// A browser decodes character references in attribute values, so a value
// escapeHtml wrote as front&quot;yard reads back as front"yard. Decode the
// ones escapeHtml emits (plus numeric ones); &amp; last, so &amp;quot; stays
// a literal &quot;.
function decodeAttr(v) {
  return v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

function parseTagAttrs(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|[^\s"'=<>`]+))?/g;
  let m;
  while ((m = re.exec(attrStr))) {
    const val = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : (m[2] || ''));
    attrs[m[1].toLowerCase()] = decodeAttr(val);
  }
  return attrs;
}

function datasetFromAttrs(attrs) {
  const ds = {};
  Object.keys(attrs).forEach((k) => {
    if (k.startsWith('data-')) {
      ds[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attrs[k];
    }
  });
  return ds;
}

// A selector matcher covering the subset this codebase's `$(sel)` helpers
// actually issue: one COMPOUND simple selector — an optional tag name followed
// by any mix of classes and bare/valued attributes ('.f-title',
// '[data-submit]', '[data-repeat="daily"]', '.tile-camera[data-cam="cam1"]').
// A selector OUTSIDE this grammar throws instead of silently matching
// nothing: a silent miss would send tests down the "element not found" branch
// while the real browser takes the found branch. TWO KNOWN GAPS, both
// deliberate: (1) descendant combinators ('#settings-full .st') match NOTHING
// here; closest() walks the parent links with one compound selector at a time. (2) attributes reflect only what was in the PARSED MARKUP;
// property writes like hub.js's `recent.open = true` are not mirrored into
// attrs, so `[open]`-style selectors can only match markup-authored
// attributes.
function selectorMatches(node, sel) {
  sel = sel.trim();
  if (sel === '*') return true;        // any node (the fake contains() walks with it)
  // a comma list, but not a comma inside [attr="6,7"]
  const list = sel.split(/,(?![^\[]*\])/);
  if (list.length > 1) return list.some((one) => selectorMatches(node, one));
  if (/\s/.test(sel)) return false;   // gap (1): combinator selectors never match
  const m = /^([a-zA-Z][a-zA-Z0-9]*)?((?:[.#][a-zA-Z0-9_-]+|\[[a-zA-Z0-9_-]+(?:="[^"]*")?\])*)$/.exec(sel);
  if (!m || (!m[1] && !m[2])) throw new Error(`unsupported selector in fake DOM: ${sel}`);
  if (m[1] && node._tag !== m[1].toLowerCase()) return false;
  const partRe = /([.#])([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
  let p;
  while ((p = partRe.exec(m[2] || ''))) {
    if (p[1] === '.') {
      if (!node.classList.contains(p[2])) return false;
    } else if (p[1] === '#') {
      if (node.attrs.id !== p[2]) return false;
    } else {
      if (!(p[3] in node.attrs)) return false;
      if (p[4] !== undefined && node.attrs[p[3]] !== p[4]) return false;
    }
  }
  return true;
}

function queryFirst(nodes, sel) {
  for (const n of nodes) {
    if (selectorMatches(n, sel)) return n;
    const found = queryFirst(n.children, sel);
    if (found) return found;
  }
  return null;
}

function queryAll(nodes, sel, out = []) {
  for (const n of nodes) {
    if (selectorMatches(n, sel)) out.push(n);
    queryAll(n.children, sel, out);
  }
  return out;
}

// Element.closest over the parsed tree. A FakeEl carries no attribute bag, so
// its id and classes stand in for one.
function closestFrom(node, sel) {
  for (let n = node; n; n = n.parentNode) {
    const view = n.attrs ? n : { _tag: n._tag, attrs: { id: n._id }, classList: n.classList };
    if (selectorMatches(view, sel)) return n;
  }
  return null;
}

// Remove a node from whichever child list its parent holds it in.
function detach(node) {
  const p = node.parentNode;
  if (!p) return;
  [p.children, p._queryChildren].forEach((list) => {
    const i = list ? list.indexOf(node) : -1;
    if (i >= 0) list.splice(i, 1);
  });
}

// A single parser drives both the outer FakeEl.innerHTML and every inner
// QueryNode.innerHTML: it walks open/close tags with a stack, treating the
// handful of void tags (input, etc.) as self-closing.
function parseFragment(html) {
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  const root = [];
  const stack = [{ tag: null, children: root }];
  let m;
  while ((m = tagRe.exec(html))) {
    const full = m[0];
    const tag = m[1].toLowerCase();
    if (full[1] === '/') {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const node = new QueryNode(tag, parseTagAttrs(m[2] || ''));
    stack[stack.length - 1].children.push(node);
    node.parentNode = stack[stack.length - 1].node || null;
    if (!VOID_TAGS.has(tag) && !full.endsWith('/>')) {
      stack.push({ tag, children: node.children, node });
    }
  }
  return root;
}

// A rendered descendant inside a FakeEl's parsed innerHTML — everything
// buildChoreForm's `$(sel)` results touch: value, classList, dataset, a
// settable innerHTML (re-parsed, so nested re-renders like paintDays() work),
// an inert onclick slot, and scoped querySelector(All) for `$('.f-repeat')
// .querySelectorAll('.seg-btn')`-style lookups.
class QueryNode {
  constructor(tag, attrs) {
    this._tag = tag;
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.classList = makeClassList();
    (attrs.class || '').split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c));
    this.dataset = datasetFromAttrs(attrs);
    this.value = attrs.value !== undefined ? attrs.value : '';
    this.children = [];
    this._innerHTML = '';
    this.textContent = '';
    this.onclick = null;
    // Plain style bag (mirrors FakeEl's) so code that mutates parsed-markup
    // nodes' inline style (e.g. applyWallLayout's grid.style.gridTemplate*
    // and setDisp's el.style.display) has somewhere real to write/read.
    this.style = { setProperty() {} };
    // ...and it starts with what the markup's own style="" says (camelCased;
    // custom properties are left out), so code that compares or copies an
    // inline style between two renders (skyPlateSync) sees real values
    String(attrs.style || '').split(';').forEach((decl) => {
      const i = decl.indexOf(':');
      const k = decl.slice(0, i).trim();
      if (i > 0 && !k.startsWith('--')) this.style[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = decl.slice(i + 1).trim();
    });
    // Parsed nodes are VISIBLE by default — the OPPOSITE of FakeEl's
    // hidden-by-default. Tests that need a hidden tile/panel set
    // `offsetParent = null` explicitly (that's how display:none reads).
    this.offsetParent = {};
    this.parentNode = null;
    if ('disabled' in attrs) this.disabled = true;
    if (attrs.type) this.type = attrs.type;
  }

  closest(sel) { return closestFrom(this, sel); }

  remove() { detach(this); }

  // moving parsed elements about, as a real page can (skyPlateSync puts the
  // already-painted sky picture back into a rebuilt card)
  replaceChild(node, was) {
    const i = this.children.indexOf(was);
    if (i < 0) throw new Error('replaceChild: not a child');
    if (node.parentNode) detach(node);
    this.children[this.children.indexOf(was)] = node;
    node.parentNode = this;
    was.parentNode = null;
    return was;
  }

  insertBefore(node, before) {
    if (node.parentNode) detach(node);
    const i = before ? this.children.indexOf(before) : -1;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    node.parentNode = this;
    return node;
  }

  removeChild(node) { detach(node); node.parentNode = null; return node; }

  get nextSibling() {
    const sibs = this.parentNode ? (this.parentNode.attrs ? this.parentNode.children : this.parentNode._queryChildren) : [];
    return sibs[sibs.indexOf(this) + 1] || null;
  }

  // a created element (FakeEl) becomes findable by its class once appended
  appendChild(child) {
    if (!child.attrs) {
      child.attrs = {};
      String(child.className || '').split(/\s+/).filter(Boolean).forEach((c) => child.classList.add(c));
      child.children = child._queryChildren;
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  get innerHTML() { return this._innerHTML; }

  set innerHTML(html) {
    this._innerHTML = String(html);
    try { this.children = parseFragment(this._innerHTML); } catch (e) { this.children = []; }
    this.children.forEach((c) => { c.parentNode = this; });
  }

  addEventListener() {}

  focus() { fakeFocus(this); }

  contains(n) { return n === this || queryAll(this.children, '*').includes(n); }

  // Real attribute access backed by the parsed `attrs` bag (FakeEl's
  // setAttribute is an inert stub; here laundryTick genuinely reads back
  // what it wrote — the timer arc's stroke-dasharray).
  getAttribute(name) {
    const v = this.attrs[String(name).toLowerCase()];
    return v === undefined ? null : v;
  }

  setAttribute(name, v) { this.attrs[String(name).toLowerCase()] = String(v); }

  querySelector(sel) { return queryFirst(this.children, sel); }

  querySelectorAll(sel) { return queryAll(this.children, sel); }
}

class FakeEl {
  constructor(registry, tag = 'div') {
    this._registry = registry;
    this._tag = String(tag).toLowerCase();
    this.tagName = String(tag).toUpperCase();
    this._id = '';
    this.className = '';
    this.textContent = '';
    this._innerHTML = '';
    this._queryChildren = [];
    this.children = [];
    this.dataset = {};
    this.value = '';
    this.style = { setProperty() {} };
    this.classList = makeClassList();
    this.offsetParent = null;   // hidden by default; guards camera/panel wiring
    this.parentNode = null;
  }

  get id() { return this._id; }

  set id(v) { this._id = v; }   // registration happens on insertion, not naming

  // The getter still returns exactly the string that was set (existing tests
  // regex-match on it); the setter additionally parses it into `_queryChildren`
  // so `querySelector`/`querySelectorAll` — needed by buildChoreForm's `$(sel)`
  // helper — can find real nodes. A parse failure never breaks the plain-string
  // behaviour existing tests depend on.
  get innerHTML() { return this._innerHTML; }

  set innerHTML(html) {
    this._innerHTML = String(html);
    try { this._queryChildren = parseFragment(this._innerHTML); } catch (e) { this._queryChildren = []; }
    this._queryChildren.forEach((c) => { c.parentNode = this; });
  }

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
    if (child._id) this._registry[child._id] = child;  // now findable by id
    return child;
  }

  remove() {
    if (this.parentNode) {
      const i = this.parentNode.children.indexOf(this);
      if (i >= 0) this.parentNode.children.splice(i, 1);
    }
    if (this._id && this._registry[this._id] === this) delete this._registry[this._id];
  }

  closest(sel) { return closestFrom(this, sel); }

  querySelector(sel) { return queryFirst(this._queryChildren, sel); }

  querySelectorAll(sel) { return queryAll(this._queryChildren, sel); }

  addEventListener() {}

  setAttribute() {}

  focus() { fakeFocus(this); }

  // Appended children and parsed-markup descendants both count as inside.
  contains(n) {
    if (n === this) return true;
    if (queryAll(this._queryChildren, '*').includes(n)) return true;
    return this.children.some((c) => c === n || (c.contains && c.contains(n)));
  }
}

// A fresh sandbox per test: hub.js's load-time side effects run once per load,
// and each test gets its own isolated document tree + registry.
function newHub(opts = {}) {
  const registry = {};
  // Captured lifecycle listeners so a test can fire pageshow/visibilitychange/
  // resize/orientationchange and observe the effect (iOS wake paths). A
  // plain object of type -> [fn]; fire() below dispatches to both maps.
  const winListeners = {};
  const docListeners = {};
  // document.querySelector(All) searches every registered element's parsed
  // innerHTML — enough for hub.js's document-wide lookups (probeCamera's
  // '.tile-camera[data-cam="..."]', renderPeople's '.person-card[...]').
  const document = {
    // parsed markup is findable by id too, as in a real page
    getElementById: (id) => registry[id]
      || Object.values(registry).map((el) => queryFirst(el._queryChildren || [], `#${id}`)).find(Boolean) || null,
    createElement: (tag) => new FakeEl(registry, tag),
    addEventListener: (type, fn) => { (docListeners[type] || (docListeners[type] = [])).push(fn); },
    visibilityState: 'visible',
    querySelector: (sel) => {
      for (const el of Object.values(registry)) {
        const hit = queryFirst(el._queryChildren || [], sel);
        if (hit) return hit;
      }
      return null;
    },
    querySelectorAll: (sel) => {
      const out = [];
      Object.values(registry).forEach((el) => queryAll(el._queryChildren || [], sel, out));
      return out;
    },
  };
  SEEDED_IDS.forEach((id) => {
    const el = new FakeEl(registry);
    el._id = id;
    registry[id] = el;
  });
  document.body = new FakeEl(registry, 'body');
  focusDoc = document;
  // Scroll targets scrollPageToTop() zeroes on iOS (besides window.scrollTo);
  // seeded non-zero so a test can prove each one gets reset to the top.
  document.scrollingElement = { scrollTop: 0 };
  // documentElement carries a style recorder so the
  // documentElement style writes are observable, and a
  // tiny attribute bag so reflectThemeControls() can read the live data-theme/
  // data-accent/data-cols/data-layout the way it does off the real <html>.
  document.documentElement = {
    scrollTop: 0,
    _attrs: {},
    getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    style: {
      _props: {},
      setProperty(k, v) { this._props[k] = String(v); },
      getPropertyValue(k) { return this._props[k]; },
    },
  };
  // The phone scroll container. scrollPageToTop() resets document.querySelector
  // ('.wrap'); expose a stand-in so the reset is observable in tests.
  const wrapEl = new FakeEl(registry, 'div');
  wrapEl.scrollTop = 0;
  const _qs = document.querySelector;
  document.querySelector = (sel) => (sel === '.wrap' ? wrapEl : _qs(sel));

  // Timers are inert: no callback ever fires on its own, so the poll loop and
  // the toast auto-hide don't run — the toast stays put for us to assert on.
  // Each scheduled timeout IS recorded ({fn, ms, done}) so a test can hand-fire
  // timer-driven paths (camera HD probes, settles). `done` means
  // consumed — cancelled by clearTimeout OR already fired by runTimers — the
  // same field captureTimers() (camera HD tests) has always used. timerTaps:
  // captureTimers() pushes a view array here; every later-armed timer object is
  // shared into it, so global 1-based clearTimeout ids stay coherent while a
  // tap sees only the timers armed after it was created.
  const scrollCalls = [];
  const timers = [];
  const timerTaps = [];
  const innerHeight = opts.innerHeight ?? 800;
  const innerWidth = opts.innerWidth ?? 1280;
  // The tab-bar-gap self-heal reads a set of browser globals (matchMedia,
  // localStorage, sessionStorage, navigator, visualViewport, location.reload).
  // They are seeded ONLY when a test opts in by passing `mobile` — off by
  // default, so the base sandbox is byte-for-byte what it was (the
  // calDefaultMode "no matchMedia" test still sees a bare window). The other
  // capture arrays (reloadCalls/beacons) are always returned; they simply stay
  // empty for tests that never wire the globals.
  const wantBrowser = 'mobile' in opts;
  const localStore = makeWebStore(opts.store);
  const sessionStore = makeWebStore(opts.session);
  const reloadCalls = [];
  const beacons = [];
  const navigator = {
    standalone: !!opts.standalone,
    sendBeacon: (url, blob) => { beacons.push({ url, blob }); return true; },
  };
  const location = { reload: () => { reloadCalls.push(Date.now()); } };
  const visualViewport = { height: opts.vvHeight ?? innerHeight };
  const matchMedia = (q) => ({
    matches: /max-width:\s*1000px/.test(q) ? !!opts.mobile
      : /display-mode:\s*standalone/.test(q) ? !!opts.standalone
      : false,
    media: q,
    addEventListener() {}, removeEventListener() {},
  });
  // sendBeacon wraps the body in a Blob; a real-enough stub so the beacon path
  // runs (and captures the JSON) instead of throwing into the diagnostics catch.
  const BlobStub = class { constructor(parts, opt) { this.parts = parts; this.type = opt && opt.type; } };
  const browserWin = wantBrowser ? { matchMedia, navigator, visualViewport, location } : {};
  const browserBare = wantBrowser ? {
    localStorage: localStore, sessionStorage: sessionStore, Blob: BlobStub,
    navigator, location, visualViewport, matchMedia,
  } : {};
  const sandbox = {
    document,
    window: {
      addEventListener: (type, fn) => { (winListeners[type] || (winListeners[type] = [])).push(fn); },
      removeEventListener: (type, fn) => {
        const l = winListeners[type];
        if (l && l.indexOf(fn) >= 0) l.splice(l.indexOf(fn), 1);
      },
      innerWidth,
      innerHeight,
      screen: { width: innerWidth, height: opts.screenHeight ?? 800 },
      navigator: { standalone: false },   // every browser has one
      ...browserWin,
    },
    innerWidth,
    innerHeight,
    ...browserBare,
    scrollTo: (x, y) => { scrollCalls.push([x, y]); },
    scrollCalls,
    reloadCalls,
    beacons,
    localStore,
    sessionStore,
    __timerTaps: timerTaps,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, done: false };
      timers.push(t);
      timerTaps.forEach((tap) => tap.push(t));
      return timers.length;
    },
    setInterval: () => 0,
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].done = true; },
    clearInterval: () => {},
    // Default: no network. Load-time poll() and any poll() a test triggers take
    // the offline branch deterministically instead of hitting a real server.
    fetch: async () => { throw new Error('offline in test'); },
  };
  vm.createContext(sandbox);
  vm.runInContext(commonSrc, sandbox);
  vm.runInContext(settingsSrc, sandbox);
  vm.runInContext(previewSrc, sandbox);
  vm.runInContext(nySrc, sandbox);
  vm.runInContext(xmasSrc, sandbox);
  vm.runInContext(farSrc, sandbox);
  vm.runInContext(picSrc, sandbox);
  vm.runInContext(camZoomSrc, sandbox);
  vm.runInContext(personSrc, sandbox);
  vm.runInContext(hubSrc, sandbox);
  // Dispatch a captured lifecycle event to both window- and document-level
  // listeners (real code registers pageshow/resize/orientationchange on window,
  // visibilitychange on document).
  const fire = (type, ev = {}) => {
    [...(winListeners[type] || []), ...(docListeners[type] || [])].forEach((fn) => fn(ev));
  };
  // Hand-fire pending timeouts. Fired timers are marked done (consumed), so a
  // second call never re-fires them.
  const runTimers = (predicate = () => true) => {
    timers.filter((t) => !t.done && predicate(t)).forEach((t) => { t.done = true; t.fn(); });
  };
  return { document, sandbox, fire, runTimers, timers, winListeners, docListeners,
    reloadCalls, beacons, localStore, sessionStore };
}

test('showToast builds the .hub-toast element with textContent (no innerHTML/XSS)', () => {
  const { document, sandbox } = newHub();
  // index.html has no #toast, so hub.js must create it on first call.
  assert.equal(document.getElementById('toast'), null);

  const msg = 'Save failed <img src=x onerror=alert(1)>';
  sandbox.showToast(msg);

  const el = document.getElementById('toast');
  assert.ok(el, 'toast element was created and inserted');
  assert.equal(el.parentNode, document.body, 'appended to <body>');
  assert.equal(el.className, 'hub-toast');
  assert.ok(el.classList.contains('hub-toast-visible'), 'shown');
  // The message is written via textContent, verbatim — never through innerHTML,
  // so an event title/description can't inject markup into the toast.
  assert.equal(el.textContent, msg);
  assert.equal(el.innerHTML, '', 'innerHTML never touched');
});

test('setTab scrolls the page back to the top on every tab tap', () => {
  const { document, sandbox } = newHub();
  // Pretend the page is scrolled down on every target scrollPageToTop() resets.
  sandbox.scrollCalls.length = 0;   // ignore any load-time scroll
  document.scrollingElement.scrollTop = 900;
  document.documentElement.scrollTop = 900;
  document.body.scrollTop = 900;
  document.querySelector('.wrap').scrollTop = 900;
  sandbox.setTab('cal');
  assert.deepEqual(sandbox.scrollCalls.at(-1), [0, 0],
    'switching tabs must call window.scrollTo(0,0)');
  // every scroll target lands at the top — window (desktop) AND the .wrap
  // app-shell content region (phone), plus the iOS belt-and-suspenders roots
  assert.equal(document.scrollingElement.scrollTop, 0, 'scrollingElement reset');
  assert.equal(document.documentElement.scrollTop, 0, 'documentElement reset');
  assert.equal(document.body.scrollTop, 0, 'body reset');
  assert.equal(document.querySelector('.wrap').scrollTop, 0, '.wrap content region reset');
  // tapping the tab you are already on scrolls to the top too (iOS pattern)
  sandbox.scrollCalls.length = 0;
  document.scrollingElement.scrollTop = 500;
  sandbox.setTab('cal');
  assert.deepEqual(sandbox.scrollCalls.at(-1), [0, 0],
    're-tapping the active tab must still scroll to the top');
  assert.equal(document.scrollingElement.scrollTop, 0,
    're-tap also resets the scrolling element');
});

// ---- updateTabVisibility: hide/fall-back/all-off empty state (Task 4) ----

// Injects the real tab bar markup into the already-registered #tabbar element
// (document.querySelectorAll('.tab-btn') below finds these through the
// registry-wide search over each element's parsed _queryChildren — the same
// pattern seedLayoutButtons uses for '[data-layout-set]').
function seedTabbar(document) {
  const bar = document.getElementById('tabbar');
  bar.innerHTML =
    '<button class="tab-btn active" data-tab="chores">Chores</button>' +
    '<button class="tab-btn" data-tab="todos">To-Dos</button>' +
    '<button class="tab-btn" data-tab="cal">Calendar</button>' +
    '<button class="tab-btn" data-tab="cams">Cameras</button>' +
    '<button class="tab-btn" data-tab="weather">Weather</button>' +
    '<button class="tab-btn" data-tab="laundry">Laundry</button>';
  return bar;
}

test('updateTabVisibility: an off feature hides its tab', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  document.body.dataset.tab = 'todos';
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
    { id: 'weather', enabled: true, group: 'integration' },
  ] });
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('todos').hidden, true, 'todos tab hidden when off');
  assert.equal(byTab('chores').hidden, false, 'chores tab stays');
  // active tab (todos) was hidden -> fell back to the first visible tab
  assert.equal(document.body.dataset.tab, 'chores');
  assert.equal(document.body.classList.contains('hub-empty'), false);
});

test('updateTabVisibility: every feature off -> hub-empty, all tabs hidden', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: false, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
  ] });
  assert.equal(document.body.classList.contains('hub-empty'), true);
  assert.ok(document.querySelectorAll('.tab-btn').every((b) => b.hidden));
});

test('updateTabVisibility: chores/todos ABSENT from a non-empty payload fail OPEN (stay visible), a configurable integration ABSENT fails CLOSED', () => {
  // A non-empty payload that omits the always-on features must not read as
  // "chores/todos are off" — only a genuinely-configurable integration
  // (calendar here, absent entirely from this payload) legitimately reflows
  // away when absent. Both contracts are exercised in the same scenario so
  // the asymmetry between them (fail-open ids vs. on.has-membership ids) is
  // pinned in one place: this test must fail if either `cal` were changed to
  // fail-open (it would stop being hidden) or chores/todos were changed to
  // plain on.has membership (they'd start being hidden).
  const { sandbox, document } = newHub();
  seedTabbar(document);
  document.body.dataset.tab = 'chores';
  sandbox.renderIntegrations({ integrations: [
    { id: 'cameras', enabled: true, group: 'integration' },
  ] });
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('chores').hidden, false, 'chores tab stays visible (fail-open)');
  assert.equal(byTab('todos').hidden, false, 'todos tab stays visible (fail-open)');
  assert.equal(byTab('cams').hidden, false, 'cameras tab visible (explicitly on)');
  assert.equal(byTab('cal').hidden, true,
    'calendar tab hidden: absent + configurable => fail CLOSED (unconfigured => reflow away)');
  assert.equal(document.body.classList.contains('hub-empty'), false,
    'must not stamp hub-empty when the always-on tabs are actually showing');
});

test('updateTabVisibility + applyWallLayout: off -> on round-trip restores the tab and the wall column', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  seedWallGrid(document);
  document.body.dataset.tab = 'chores';
  // Flip todos off: tab hides, wall column drops.
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
  ] });
  const todosTab = () => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === 'todos');
  assert.equal(todosTab().hidden, true, 'todos tab hidden while off');
  assert.equal(document.querySelector('.todo-slot').style.display, 'none',
    'wall column dropped while off');
  // Flip todos back on: both surfaces must return.
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
  ] });
  assert.equal(todosTab().hidden, false, 'todos tab restored on re-enable');
  assert.equal(document.querySelector('.todo-slot').style.display, '',
    'wall column restored on re-enable');
});

test('updateTabVisibility: weather+climate OFF but a custom dashboard panel exists -> weather tab stays visible, hub-empty NOT stamped', () => {
  // Mirrors the applyWallLayout custom-panel rescue below (finding L): a
  // links.panels entry whose id isn't weather/climate has no toggle of its
  // own, so the phone's Weather tab (which shows the .panels column) must
  // stay reachable, and the wall's live panel must not be hidden behind the
  // hub-empty "all features off" state.
  const { sandbox, document } = newHub();
  seedTabbar(document);
  // Pre-select the weather tab so updateTabVisibility's "active tab got
  // hidden, fall back to the first visible one" branch doesn't fire setTab
  // (which would run fitPanels against panel DOM this fixture doesn't seed —
  // irrelevant to what this test is pinning).
  document.body.dataset.tab = 'weather';
  vm.runInContext("links = { panels: [{ id: 'custom1' }] };", sandbox);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: false, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
  ] });
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('weather').hidden, false,
    'weather tab stays visible so the custom panel is reachable on the phone');
  assert.equal(document.body.classList.contains('hub-empty'), false,
    'hub-empty must not hide a live custom panel');
});

test('updateTabVisibility: weather+climate OFF and no custom panels -> weather tab hidden', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  vm.runInContext('links = { panels: [] };', sandbox);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
  ] });
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('weather').hidden, true,
    'weather tab hidden: both backing features off and no custom panel to rescue it');
});

// ---- applyWallLayout: reflow the wall grid when a column is off (Task 6) ----

// index.html's `.hub-grid` (and its `.people-col`/`.cal`/`.todo-slot`/`.tiles`/
// `.panels` children) has no single seeded container id to piggyback on the
// way seedTabbar reuses #tabbar, and document.querySelector only searches
// registered elements' PARSED innerHTML children (never a registered element
// itself) — so a raw SEEDED_IDS entry for 'cal'/'todo-slot'/'tiles'/'panels'
// is reachable via getElementById but invisible to class selectors. Mirror
// seedTabbar's approach instead: build the real subtree as markup, register a
// fresh host via createElement + appendChild (which registers by id), then
// assign it as innerHTML so the parsed nodes become findable by class — the
// same nodes applyWallLayout itself will read/mutate via document.querySelector.
function seedWallGrid(document) {
  const host = document.createElement('div');
  host.id = 'wall-grid-fixture';
  document.body.appendChild(host);
  host.innerHTML =
    '<div class="hub-grid">' +
      '<section class="cal" id="cal" aria-label="Calendar"></section>' +
      '<section class="todo-slot" id="todo-slot" aria-label="To-dos"></section>' +
      '<section class="people-col" aria-label="Chores">' +
        '<div id="people" class="people-list"></div>' +
      '</section>' +
      '<div class="tiles" id="tiles"></div>' +
      '<section class="panels" id="panels" aria-label="Dashboards"></section>' +
    '</div>';
  return document.querySelector('.hub-grid');
}

test('applyWallLayout: chores off drops the leftmost column and reflows left', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: false, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
    { id: 'cameras', enabled: true, group: 'integration' },
    { id: 'weather', enabled: true, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  // 'people' track and area are gone; the other three columns remain, in order
  assert.ok(!grid.style.gridTemplateAreas.includes('people'),
    'people area dropped');
  assert.equal(grid.style.gridTemplateColumns, 'minmax(0, 1fr) 620px 420px');
  assert.equal(document.querySelector('.people-col').style.display, 'none',
    'hidden section removed so it cannot auto-place');
});

test('applyWallLayout: calendar off, todos on -> to-dos fill the calendar column', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: false, group: 'integration' },
    { id: 'ics_calendar', enabled: false, group: 'integration' },
    { id: 'icloud_caldav', enabled: false, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  // both rows of the second column are 'todo' (to-dos filled up), no 'cal'
  assert.ok(grid.style.gridTemplateAreas.includes('todo'), 'todo present');
  assert.ok(!grid.style.gridTemplateAreas.includes('cal'), 'cal dropped');
  assert.equal(document.querySelector('.cal').style.display, 'none');
});

test('applyWallLayout: todos off, calendar on -> calendar fills BOTH rows (symmetric to the todos case above)', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  // both rows of the middle column are 'cal' (calendar filled up), no 'todo'
  assert.ok(grid.style.gridTemplateAreas.includes('cal'), 'cal present');
  assert.ok(!grid.style.gridTemplateAreas.includes('todo'), 'todo dropped');
  // both template rows literally read 'cal' in the middle slot
  const rows = grid.style.gridTemplateAreas.split('" "').map((r) => r.replace(/"/g, ''));
  assert.equal(rows.length, 2);
  rows.forEach((r) => assert.ok(r.split(' ').includes('cal'),
    `row "${r}" should include the cal area (both rows filled by calendar)`));
  assert.equal(document.querySelector('.todo-slot').style.display, 'none');
});

test('applyWallLayout: chores/todos ABSENT from a non-empty payload fail OPEN (columns stay shown)', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'cameras', enabled: true, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  assert.equal(document.querySelector('.people-col').style.display, '',
    'chores column stays shown (fail-open)');
  assert.equal(document.querySelector('.todo-slot').style.display, '',
    'todo-slot stays shown (fail-open)');
  assert.ok(grid.style.gridTemplateAreas.includes('people'), 'people area present');
  assert.ok(grid.style.gridTemplateAreas.includes('todo'), 'todo area present');
});

test('applyWallLayout: weather+climate OFF but a custom dashboard panel exists -> panels column stays', () => {
  // buildPanels renders any links.panels entry whose id isn't weather/climate
  // as an always-on custom panel (no toggle of its own) — the .panels column
  // must survive even with both weather and climate off, or a custom panel
  // silently loses its column.
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  vm.runInContext("links = { panels: [{ id: 'custom1' }] };", sandbox);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  assert.ok(grid.style.gridTemplateAreas.includes('panels'),
    'panels area kept for the custom panel');
  assert.equal(document.querySelector('.panels').style.display, '',
    'panels column stays shown');
});

test('applyWallLayout: weather+climate OFF and no custom panels -> panels column drops', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  vm.runInContext('links = { panels: [] };', sandbox);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  assert.ok(!grid.style.gridTemplateAreas.includes('panels'),
    'panels area dropped with no custom panel to keep it alive');
  assert.equal(document.querySelector('.panels').style.display, 'none',
    'panels column hidden');
});

test('applyWallLayout: all on -> the default four-column template', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
    { id: 'google_calendar', enabled: true, group: 'integration' },
    { id: 'cameras', enabled: true, group: 'integration' },
    { id: 'weather', enabled: true, group: 'integration' },
    { id: 'climate', enabled: true, group: 'integration' },
  ] });
  const grid = document.querySelector('.hub-grid');
  assert.equal(grid.style.gridTemplateColumns, '360px minmax(0, 1fr) 620px 420px');
});

test('applyWallLayout + updateTabVisibility: empty list is a no-op (fail-open)', () => {
  const { sandbox, document } = newHub();
  seedWallGrid(document);
  seedTabbar(document);                             // helper added in Task 4
  document.body.dataset.tab = 'chores';
  const grid = document.querySelector('.hub-grid');
  grid.style.gridTemplateColumns = 'SENTINEL';      // must be left untouched
  sandbox.renderIntegrations({ integrations: [] });
  assert.equal(grid.style.gridTemplateColumns, 'SENTINEL',
    'empty payload must not rewrite the grid');
  assert.equal(document.body.classList.contains('hub-empty'), false,
    'empty payload must not trip hub-empty');
  assert.ok(document.querySelectorAll('.tab-btn').every((b) => !b.hidden),
    'empty payload must not hide tabs');
});

// ---- Layout control reflection in the display popover ----
// The popover carries an Auto/Desktop segmented control (data-layout-set).
// reflectThemeControls() must mark exactly the button matching the live
// <html data-layout> as .on, the same way it does Theme/Accent/Columns.
// Buttons are wrapped in .theme-ctl, matching the real markup shape both
// surfaces use — reflectThemeControls scopes its query to that container.

function seedLayoutButtons(document) {
  const host = document.createElement('div');
  host._id = 'settings-full';
  host.innerHTML = '<button type="button" data-layout-set="auto">Auto</button>'
    + '<button type="button" data-layout-set="desktop">Desktop</button>';
  document.body.appendChild(host);
  return host;
}

test('reflectThemeControls marks the active layout button .on (desktop)', () => {
  const { document, sandbox } = newHub();
  const pop = seedLayoutButtons(document);
  document.documentElement.setAttribute('data-layout', 'desktop');

  sandbox.reflectThemeControls();

  const btns = pop.querySelectorAll('[data-layout-set]');
  const on = btns.filter((b) => b.classList.contains('on')).map((b) => b.dataset.layoutSet);
  assert.deepEqual(on, ['desktop'], 'only the desktop layout button is marked on');
});

test('Day and night stays the marked theme whichever one it is painting', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  host._id = 'settings-full';
  host.innerHTML = ['light', 'grey', 'daynight'].map((t) => `<button type="button" data-theme-set="${t}">${t}</button>`).join('');
  document.body.appendChild(host);
  const el = document.documentElement;
  const on = () => { sandbox.reflectThemeControls(); return host.querySelectorAll('[data-theme-set]').filter((b) => b.classList.contains('on')).map((b) => b.dataset.themeSet); };
  el.setAttribute('data-theme-choice', 'daynight');
  for (const paint of ['light', 'grey']) {
    el.setAttribute('data-theme', paint);
    assert.deepEqual(on(), ['daynight']);
    assert.match(sandbox.stLookVal(), /^Day and night/);
  }
  el.setAttribute('data-theme-choice', 'grey');
  assert.deepEqual(on(), ['grey']);
  assert.match(sandbox.stLookVal(), /^Gray/);
});

test('reflectThemeControls clears the old .on when the layout choice changes', () => {
  // Genuinely exercise the toggle-OFF branch: pre-mark Desktop as active, then
  // reflect with data-layout=auto and assert Desktop lost .on and Auto gained it.
  const { document, sandbox } = newHub();
  const pop = seedLayoutButtons(document);
  pop.querySelectorAll('[data-layout-set]')
    .find((b) => b.dataset.layoutSet === 'desktop').classList.add('on');
  document.documentElement.setAttribute('data-layout', 'auto');

  sandbox.reflectThemeControls();

  const btns = pop.querySelectorAll('[data-layout-set]');
  const on = btns.filter((b) => b.classList.contains('on')).map((b) => b.dataset.layoutSet);
  assert.deepEqual(on, ['auto'], 'the desktop button was cleared and auto marked on');
});

test('toggleChore surfaces the "couldn’t save" toast when the write fails', async () => {
  const { document, sandbox } = newHub();
  // Force a persistent write failure (full disk / read-only SD on the kiosk).
  sandbox.attemptToggle = async () => false;

  await sandbox.toggleChore(42, false);   // poll() inside also takes offline path

  const el = document.getElementById('toast');
  assert.ok(el, 'a toast is shown on failed save');
  assert.match(el.textContent, /Couldn.t save/);   // tolerant of the curly apostrophe
  assert.match(el.textContent, /tap again/);
});

test('toggleChore sends the date the wall is showing, not the server\'s', async () => {
  const { sandbox } = newHub();
  const seen = [];
  sandbox.attemptToggle = async (id, done, date) => { seen.push([id, done, date]); return true; };
  vm.runInContext("data_date = '2026-09-21';", sandbox);

  await sandbox.toggleChore(42, false);

  assert.deepEqual(seen[0], [42, false, '2026-09-21']);
});

test('toggleChore says the day has ended when a refused tap crossed midnight', async () => {
  const { document, sandbox } = newHub();
  sandbox.attemptToggle = async () => false;
  vm.runInContext("data_date = '2026-09-21';", sandbox);
  // the refresh after the tap finds the server already on the next day
  sandbox.poll = async () => { vm.runInContext("data_date = '2026-09-22';", sandbox); };

  await sandbox.toggleChore(42, false);

  const el = document.getElementById('toast');
  assert.ok(el, 'a toast is shown');
  assert.match(el.textContent, /day has ended/);
  assert.doesNotMatch(el.textContent, /tap again/, 'a retry can never work here');
});

test('toggleChore shows NO toast when the write succeeds', async () => {
  const { document, sandbox } = newHub();
  sandbox.attemptToggle = async () => true;

  await sandbox.toggleChore(42, true);

  // Proves the toast is tied to failure, not fired on every check-off.
  assert.equal(document.getElementById('toast'), null, 'no toast on a good save');
});

test('shieldChoice posts the answer, refreshes, and toasts only on a refusal', async () => {
  const { document, sandbox } = newHub();
  const sent = [];
  let polls = 0;
  sandbox.j = async (url, opts) => { sent.push([url, JSON.parse(opts.body)]); return {}; };
  sandbox.poll = async () => { polls += 1; };

  await sandbox.shieldChoice('3', '2026-12-06', 'give_back');

  assert.deepEqual(sent, [['/api/rewards/shield/3', { day: '2026-12-06', choice: 'give_back' }]]);
  assert.equal(polls, 1, 'the card repaints from the server');
  assert.equal(document.getElementById('toast'), null, 'no toast on a good answer');

  sandbox.j = async () => { const e = new Error('ended'); e.status = 422; throw e; };
  await sandbox.shieldChoice('3', '2026-12-06', 'undo');
  assert.match(document.getElementById('toast').textContent, /day has ended/);
  assert.equal(polls, 2, 'a refusal still repaints the card as it stands');
});

test('shieldChoice sends one answer per card at a time', async () => {
  const { sandbox } = newHub();
  let calls = 0;
  let release;
  // the first answer hangs until released; later ones come back at once
  sandbox.j = () => { calls += 1; return calls === 1 ? new Promise((r) => { release = r; }) : Promise.resolve({}); };
  sandbox.poll = async () => {};
  const first = sandbox.shieldChoice('3', '2026-12-06', 'give_back');
  await sandbox.shieldChoice('3', '2026-12-06', 'keep');   // a double tap
  assert.equal(calls, 1);
  release({});
  await first;
  await sandbox.shieldChoice('3', '2026-12-06', 'undo');   // the next tap goes
  assert.equal(calls, 2);
  // a number and its string name the same card
  const held = sandbox.shieldChoice(4, '2026-12-06', 'give_back');
  await sandbox.shieldChoice('4', '2026-12-06', 'keep');
  await held;
  assert.equal(calls, 3);
});

test('a card with a saved day draws the shield line, and a tap answers it', async () => {
  const { sandbox } = newHub();
  const html = sandbox.personCardHtml({
    person: { id: 3, name: 'Ava', color: '#4a8' }, chores: [], week: ['done', 'done', 'done', 'done', 'done', 'none', 'none'],
    reward: { streak: 2, goal: 100, shields: 0, shield_max: 2, wallet_cents: 0, earns: true,
      outcomes7: ['kept', 'kept', 'kept', 'kept', 'kept', 'saved', 'open'],
      shield_offer: { day: '2026-12-06', state: 'saved', streak: 2 } },
  });
  assert.match(html, /class="shield-offer"/);
  const past = sandbox.personCardHtml({
    person: { id: 3, name: 'Ava', color: '#4a8' }, chores: [], week: [],
    reward: { streak: 2, shield_offer: { day: '2026-12-06', state: 'saved', streak: 2 } },
  }, { readonly: true });
  assert.doesNotMatch(past, /shield-offer/, 'a past day only looks');
  // the wall's one click listener routes a shield button to shieldChoice
  // with the button's own person, day and answer
  assert.match(hubSrc, /closest\('\[data-shield-choice\]'\)[\s\S]{0,160}shieldChoice\(d\.shieldPid, d\.shieldDay, d\.shieldChoice\)/);
});

test('renderCalendar maps event title/time/all-day into the calendar DOM', () => {
  const { document, sandbox } = newHub();
  const data = {
    date: '2026-08-14',
    calendar: {
      status: { ok: true },
      events: [
        {
          id: 'e1', title: 'Dentist', all_day: 0,
          start_ts: '2026-08-14T09:30:00-07:00',
          end_ts: '2026-08-14T10:30:00-07:00',
          color: '#5BC9F0',
        },
        {
          id: 'e2', title: 'Camp <b>all week</b>', all_day: 1,
          start_ts: '2026-08-14', end_ts: '2026-08-15',
        },
      ],
    },
  };

  sandbox.renderCalendar(data);
  const html = document.getElementById('cal').innerHTML;

  // Title read from ev.title, placed in .cal-title (the "wrong key" guard).
  assert.match(html, /class="cal-title">Dentist</);
  // Time read from ev.start_ts, formatted in the household tz into .cal-time.
  assert.match(html, /class="cal-time num">9:30am</);
  // The tap target carries the event id, so a tapped row can be re-found.
  assert.match(html, /data-eid="e1"/);
  // An all-day event renders as a filled bar (no clock time), carrying the
  // event color / matching ink as CSS vars the bar reads.
  assert.match(html, /class="cal-ev cal-ev-allday" data-eid="e2"/);
  assert.doesNotMatch(html.match(/data-eid="e2"[^>]*>/)[0], /cal-time/);
  // A title containing markup is escaped — not rendered as live HTML.
  assert.match(html, /Camp &lt;b&gt;all week&lt;\/b&gt;/);
  assert.ok(!html.includes('<b>all week</b>'), 'event title markup is inert');
});

test('renderCalendar keeps an in-progress timed event on today, marked with its end time', () => {
  // Started yesterday, still running now: the backend keeps the row (its span
  // overlaps today) and the home feed must actually SHOW it on today — the
  // old start-day-only bucketing silently dropped exactly these events.
  const { document, sandbox } = newHub();
  sandbox.renderCalendar({
    date: '2026-08-14',
    calendar: { status: { ok: true }, events: [
      {
        id: 'trip', title: 'Overnighter', all_day: 0,
        start_ts: '2026-08-13T22:00:00-07:00',
        end_ts: '2026-08-14T06:00:00-07:00',
        color: '#5BC9F0',
      },
    ] },
  });
  const html = document.getElementById('cal').innerHTML;
  assert.match(html, /class="cal-title">Overnighter</, 'the running event is on the feed');
  // On a continuation day the time cell shows when it ENDS, not a stale start
  assert.match(html, /class="cal-time num">→ 6am</);
});

test('the day list: a multi-day TIMED event shows start / all-day / end across its span', () => {
  const { sandbox } = newHub();
  const ev = { id: 'x', title: 'Conference', all_day: 0,
    start_ts: '2026-08-10T22:00:00-07:00', end_ts: '2026-08-12T06:00:00-07:00' };
  // start day: its start time
  assert.match(sandbox.agendaHtml([ev], '2026-08-10', '', 1), /class="cal-time num">10pm</);
  // middle day: the event owns the whole day — the all-day bar tagged with its
  // place in the run, NOT a stale "→ <final end time>" that reads as if it
  // ended that day
  const mid = sandbox.agendaHtml([ev], '2026-08-11', '', 1);
  assert.match(mid, /class="cal-ev cal-ev-allday"/);
  assert.match(mid, /class="cal-spantag num">Day 2 of 3</);
  assert.doesNotMatch(mid, /6am/, 'a middle day must not show the final end time');
  // end day: the end time, marked as a continuation
  assert.match(sandbox.agendaHtml([ev], '2026-08-12', '', 1), /class="cal-time num">→ 6am</);
});

test('safeColor is applied at the color sinks: a hostile color can NOT inject extra CSS', () => {
  // Guards the WIRING, not just the helper: reverting any sink from safeColor()
  // back to escapeHtml() (which passes ;/: through) would re-open CSS injection
  // and this test would fail — the isolated safeColor unit test would not catch it.
  const { document, sandbox } = newHub();
  const hostile = 'red;background:url(https://evil/x)';
  sandbox.renderCalendar({
    date: '2026-08-14',
    calendar: { status: { ok: true }, events: [
      { id: 'e1', title: 'Picnic', all_day: 1, start_ts: '2026-08-14', end_ts: '2026-08-15', color: hostile },
    ] },
  });
  const cal = document.getElementById('cal').innerHTML;
  assert.doesNotMatch(cal, /background:url/, 'no injected declaration at the event color sink');
  assert.match(cal, /--evc:transparent/, 'malformed color falls back to transparent');
  // person --pc / name color sink
  const card = sandbox.personCardHtml(
    { person: { id: 1, name: 'Bo', color: hostile }, chores: [], week: [], streak: 0, total: 0, done_count: 0 },
    { readonly: true });
  assert.doesNotMatch(card, /background:url/, 'no injected declaration at the person color sink');
  assert.match(card, /--pc:transparent/);
  // CalDAV calendar-list dot sink: `color` comes straight from the
  // iCloud server's response, an untrusted-input sink like the two above.
  const picker = sandbox.caldavCollectionsHtml(
    [{ id: 'a', name: 'Hostile', color: hostile, comp_type: 'VEVENT', enabled: true }]);
  assert.doesNotMatch(picker, /background:url/, 'no injected declaration at the calendar dot color sink');
  assert.match(picker, /--pc:transparent/);
});

test('scheduledPoll: skips a second tick while a poll is still in flight (no stacked requests)', async () => {
  const { sandbox } = newHub();
  await flush();   // let the load-time poll settle first (it uses poll(), not scheduledPoll)
  let hubCalls = 0;
  sandbox.fetch = (url) => { if (url === '/api/hub') hubCalls++; return new Promise(() => {}); }; // hangs
  sandbox.scheduledPoll();           // starts a poll that never resolves
  const afterFirst = hubCalls;
  assert.ok(afterFirst >= 1, 'the first scheduled tick issued a poll');
  sandbox.scheduledPoll();           // in-flight -> must NOT start another
  assert.equal(hubCalls, afterFirst, 'no second /api/hub request while one is in flight');
});

test('fetchCalWindow: a failed refresh keeps cached events but downgrades ok:true so the stale banner fires', async () => {
  const { sandbox } = newHub();
  await flush();
  sandbox.fetch = async () => okResp({ status: { ok: true },
    events: [{ id: 'x', title: 'Picnic', all_day: 1, start_ts: '2026-08-14', end_ts: '2026-08-15' }] });
  await sandbox.fetchCalWindow();
  assert.equal(vm.runInContext('calWin.status.ok', sandbox), true);
  assert.equal(vm.runInContext('calWin.events.length', sandbox), 1);
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchCalWindow();
  assert.equal(vm.runInContext('calWin.events.length', sandbox), 1, 'cached events retained on failure');
  assert.equal(vm.runInContext('calWin.status.ok', sandbox), false, 'stale ok:true downgraded, banner will fire');
});

test('pruneEvIndex: rebuilds from live sources once the index grows past the cap', () => {
  const { sandbox } = newHub();
  // stuff the index past the 4000-key cap with stale ids from old windows
  const stale = Array.from({ length: 4001 }, (_, i) =>
    ({ id: 'old' + i, all_day: 1, start_ts: '2020-01-01', end_ts: '2020-01-02' }));
  sandbox.indexEvents(stale);
  // the two live sources hold a small current set
  vm.runInContext(
    "hubData = { calendar: { events: [{ id: 'live1', all_day: 1, start_ts: '2026-08-14', end_ts: '2026-08-15' }] } };"
    + " calWin = { events: [{ id: 'win1', all_day: 1, start_ts: '2026-08-14', end_ts: '2026-08-15' }] };",
    sandbox);
  sandbox.pruneEvIndex();
  assert.equal(vm.runInContext('Object.keys(evIndex).length', sandbox), 2, 'rebuilt to just the live events');
  assert.ok(vm.runInContext('!!evIndex.live1 && !!evIndex.win1', sandbox), 'on-screen events stay tappable');
  assert.ok(vm.runInContext('!evIndex.old0', sandbox), 'stale ids evicted');
});

test('renderCalendar reads calendar.status and shows the auth banner', () => {
  const { document, sandbox } = newHub();
  sandbox.renderCalendar({
    date: '2026-08-14',
    calendar: { status: { ok: false, needs_auth: true }, events: [] },
  });

  const html = document.getElementById('cal').innerHTML;
  // status is read under the right key and routed through calStatusMessage.
  assert.match(html, /cal-note/);
  assert.match(html, /sign-in expired/);
});

/* ------------------------------------------ calendar sync-window marking */
// issue #37: the month/agenda views can page past the range the backend
// actually caches (calWin.window); a day out there must read as "not synced",
// not as a confident empty day. isDayOutsideWindow itself (common.js, pure)
// is unit-tested in hub.test.mjs; these exercise the markup it drives.

test('monthHtml marks a day past the sync window as not-synced, not falsely-empty', () => {
  const { sandbox } = newHub();
  const win = { from: '2026-08-01', to: '2026-08-28' };   // Aug 2026 grid tails into Sept
  const html = sandbox.monthHtml(2026, 8, [], '2026-08-14', win);

  const cellHtml = (date) => {
    const m = html.match(new RegExp(`<div class="[^"]*"[^>]*data-date="${date}"[\\s\\S]*?<\\/div>`));
    assert.ok(m, `cell for ${date} rendered`);
    return m[0];
  };

  const inside = cellHtml('2026-08-14');
  assert.doesNotMatch(inside, /mg-unsynced/, 'a day inside the synced window is not marked');
  assert.doesNotMatch(inside, /not synced/);

  const beyond = cellHtml('2026-08-29');   // one day past win.to, still in-month
  assert.match(beyond, /class="[^"]*\bmg-unsynced\b/, 'a day past the synced window IS marked');
  assert.match(beyond, /not synced/i, 'a visible caption explains the empty cell');
});

test('monthHtml marks nothing when no sync window is known yet (boot / fetch-failure race)', () => {
  const { sandbox } = newHub();
  const html = sandbox.monthHtml(2026, 8, [], '2026-08-14', undefined);
  assert.doesNotMatch(html, /mg-unsynced/, 'fails open with no window data, matching isDayOutsideWindow');
});

test('monthHtml: an event on the day wins over the unsynced marking (defensive, should never co-occur)', () => {
  const { sandbox } = newHub();
  const win = { from: '2026-08-01', to: '2026-08-15' };
  const ev = { id: 'e1', title: 'Somehow cached', all_day: 1,
    start_ts: '2026-08-29', end_ts: '2026-08-30' };
  const html = sandbox.monthHtml(2026, 8, [ev], '2026-08-14', win);
  const cellHtml = html.match(/<div class="[^"]*"[^>]*data-date="2026-08-29"[\s\S]*?<\/div>/)[0];
  assert.doesNotMatch(cellHtml, /mg-unsynced/, 'a cell with an event to show is never marked unsynced');
  // the event itself is drawn as a bar in that cell's week row (a sibling of the cell, not a child)
  const weeks = html.split('<div class="mg-week">');
  const week = weeks.find((w) => w.includes('data-date="2026-08-29"'));
  assert.match(week, /class="mg-bar"[^>]*>[\s\S]*?Somehow cached/);
});

test('monthHtml never marks an out-of-month padding cell (.mg-out) as unsynced, even when it falls outside the window', () => {
  // .mg-out is already opacity-dimmed (0.38); stacking .mg-unsynced's hatch +
  // caption under that opacity would render them nearly illegible right on the
  // grid's own filler cells, which the family isn't reading as "this page".
  const { sandbox } = newHub();
  const win = { from: '2026-08-01', to: '2026-08-05' };   // most of the grid falls outside this
  const html = sandbox.monthHtml(2026, 8, [], '2026-08-14', win);

  const cellHtml = (date) => {
    const m = html.match(new RegExp(`<div class="[^"]*"[^>]*data-date="${date}"[\\s\\S]*?<\\/div>`));
    assert.ok(m, `cell for ${date} rendered`);
    return m[0];
  };

  const julyPadding = cellHtml('2026-07-26');   // grid start: the Sunday before Aug 1 (mg-out)
  assert.match(julyPadding, /\bmg-out\b/, 'sanity: this is an adjacent-month padding cell');
  assert.doesNotMatch(julyPadding, /mg-unsynced/, 'a padding cell is never also marked unsynced');

  const inMonth = cellHtml('2026-08-14');   // in-month, past the tiny window
  assert.match(inMonth, /\bmg-unsynced\b/, 'an in-month day past the window is still marked');
});

test('agendaHtml: a day past the sync window reads "not synced", not "nothing scheduled"', () => {
  const { sandbox } = newHub();
  const win = { from: '2026-08-01', to: '2026-08-15' };
  // One day of the list, landing one day past the window.
  const beyond = sandbox.agendaHtml([], '2026-08-16', '2026-08-14', 1, null, win);
  assert.match(beyond, /cal-day-unsynced/);
  assert.match(beyond, /not synced/i);
  assert.doesNotMatch(beyond, /Nothing planned/);

  const inside = sandbox.agendaHtml([], '2026-08-10', '2026-08-14', 1, null, win);
  assert.doesNotMatch(inside, /cal-day-unsynced/);
  assert.match(inside, /Nothing planned/);
  // the day pane beside the month says the same of a day nobody fetched
  const pane = (day) => sandbox.calPaneHtml(day, [], '2026-08-14', Date.now(), win, {});
  assert.match(pane('2026-08-16'), /Not synced yet/);
  assert.doesNotMatch(pane('2026-08-16'), /Nothing planned/);
  assert.match(pane('2026-08-10'), /Nothing planned/);
});

test('agendaHtml: an event on the day wins over the unsynced marking (defensive, should never co-occur)', () => {
  const { sandbox } = newHub();
  const win = { from: '2026-08-01', to: '2026-08-15' };
  const ev = { id: 'e1', title: 'Somehow cached', all_day: 0,
    start_ts: '2026-08-20T10:00:00-07:00', end_ts: '2026-08-20T11:00:00-07:00' };
  const html = sandbox.agendaHtml([ev], '2026-08-20', '2026-08-14', 1, null, win);
  assert.doesNotMatch(html, /cal-day-unsynced/, 'a day with an event to show is never marked unsynced');
  assert.match(html, /Somehow cached/);
});

test('renderCalFull passes calWin.window through to the month grid', () => {
  const { document, sandbox } = newHub();
  // #cal-full is normally created by openOverlay('calendar'); build it
  // directly so renderCalFull can be driven without the overlay/fetch
  // machinery, and without depending on the real wall-clock date (which
  // calGoToday()'s fallback would otherwise pull in via openOverlay).
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  vm.runInContext(
    "data_date = '2026-08-14';"
    + "calState.mode = 'month'; calState.y = 2026; calState.m = 8;"
    + "calWin = { status: { ok: true }, events: [], "
    + "window: { from: '2026-08-01', to: '2026-08-05' } };",
    sandbox);

  sandbox.renderCalFull();

  const html = document.getElementById('cal-full').innerHTML;
  assert.match(html, /mg-unsynced/, 'a day beyond the fixture window is marked, via the real render path');
});

// calDefaultMode picks the opening view: the month, on every screen. A phone
// used to open on the Week list because its month had no words; now the
// tapped day's list sits under the month there (today's to begin with).
test('calDefaultMode: a phone opens on the month too', () => {
  const { document, sandbox } = newHub();
  document.documentElement.setAttribute('data-layout', 'auto');
  sandbox.window.matchMedia = (q) => ({ matches: q === '(max-width: 1000px)' });
  assert.equal(sandbox.calDefaultMode(), 'month');
});

test('calDefaultMode: a wall (wide viewport) opens on the month grid', () => {
  const { document, sandbox } = newHub();
  document.documentElement.setAttribute('data-layout', 'auto');
  sandbox.window.matchMedia = () => ({ matches: false });
  assert.equal(sandbox.calDefaultMode(), 'month');
});

test('calDefaultMode: data-layout=desktop forces the month grid even at phone width (Firestick escape hatch)', () => {
  const { document, sandbox } = newHub();
  document.documentElement.setAttribute('data-layout', 'desktop');
  sandbox.window.matchMedia = () => ({ matches: true });   // narrow, but forced desktop wins
  assert.equal(sandbox.calDefaultMode(), 'month');
});

test('calDefaultMode: no matchMedia (e.g. a bare environment) fails safe to the month grid', () => {
  const { document, sandbox } = newHub();
  document.documentElement.setAttribute('data-layout', 'auto');
  assert.equal(sandbox.window.matchMedia, undefined);   // harness seeds none
  assert.equal(sandbox.calDefaultMode(), 'month');
});

test('calGoToday falls back to LOCAL today, never the UTC toISOString date', () => {
  const { sandbox } = newHub();
  // With no server date the fallback must use local-midnight math like the rest
  // of the calendar. Stub Date to a US-evening instant where the LOCAL date
  // (Aug 31) and the UTC date (Sep 1) genuinely differ, so this assertion catches
  // the toISOString bug regardless of the CI runner's own timezone — a plain
  // `=== todayISO()` check would pass with the bug still in place on a UTC box.
  vm.runInContext(
    "data_date = '';"
    + "const _fake = { getFullYear: () => 2026, getMonth: () => 7, getDate: () => 31,"
    + "  toISOString: () => '2026-09-01T01:00:00.000Z' };"
    + "globalThis.__RealDate = Date; Date = function () { return _fake; };"
    + "try { calGoToday(); } finally { Date = globalThis.__RealDate; }",
    sandbox);
  const day = vm.runInContext('calState.day', sandbox);
  const month = vm.runInContext('calState.m', sandbox);
  assert.equal(day, '2026-08-31', 'seeds the LOCAL date, not the 2026-09-01 UTC slice');
  assert.equal(month, 8, 'opens the local month (August), not September');
});

test('a day opened from a TRAILING padding cell shows beside the month, and the month does not move', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  // Grid is on September; the user tapped the trailing "Oct 1" padding cell, so
  // day = October while y/m still hold September. The month stays where it is
  // (a grid that jumped under the finger was the old day page's whole problem)
  // and the pane says which day it is.
  vm.runInContext(
    "data_date = '2026-09-15';"
    + "calState.mode = 'day'; calState.y = 2026; calState.m = 9; calState.day = '2026-10-01';"
    + "calWin = { status: { ok: true }, events: [] };",
    sandbox);

  sandbox.renderCalFull();

  const html = document.getElementById('cal-full').innerHTML;
  assert.match(html, /class="cal-nav-title">September 2026</, 'the month on screen keeps its title');
  assert.match(html, /data-pane-day="2026-10-01"/, 'the tapped day is the one open');
  assert.match(html, /<em>October 1<\/em>/, 'and the pane names its month');
  assert.match(html, /class="mg-day mg-out[^"]*is-sel[^"]*"[^>]*data-date="2026-10-01"[^>]*aria-pressed="true"/, 'the cell is marked as the open one');
});

test('a day opened from a LEADING padding cell (previous month) shows beside the month too', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  // Grid on October; user tapped the leading "Sep 30" padding cell — the other
  // slice direction from the trailing-cell test above.
  vm.runInContext(
    "data_date = '2026-10-15';"
    + "calState.mode = 'day'; calState.y = 2026; calState.m = 10; calState.day = '2026-09-30';"
    + "calWin = { status: { ok: true }, events: [] };",
    sandbox);
  sandbox.renderCalFull();
  const html = document.getElementById('cal-full').innerHTML;
  assert.match(html, /class="cal-nav-title">October 2026</);
  assert.match(html, /data-pane-day="2026-09-30"/);
  assert.match(html, /<em>September 30<\/em>/);
});

// Counts the "not synced" marks the month grid renders on the overlay's FIRST
// paint, driven through the real entry point with no fetch. Comparing two
// renders (rather than pinning a count) survives grid markup changes.
function _firstPaintHatchedDays(hub) {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  document.documentElement.setAttribute('data-layout', 'auto');
  sandbox.window.matchMedia = () => ({ matches: false });   // the wall: month grid
  vm.runInContext("data_date = '2026-08-14'; calWin = null; hubData = "
    + JSON.stringify(hub) + ';', sandbox);
  sandbox.openOverlay('calendar');
  const html = document.getElementById('cal-full').innerHTML;
  return (html.match(/mg-unsynced/g) || []).length;
}

test('openOverlay("calendar"): the first paint never renders an unknown month as free', () => {
  // A source-string guard cannot see this: moving the seed BELOW the paint, or
  // renaming the fallback variable, keeps every string intact while restoring
  // the confident-lie behavior. Drive the real entry point and count instead.
  const noWindow = _firstPaintHatchedDays({ calendar: { status: { ok: true }, events: [] } });
  assert.ok(noWindow > 0,
    'with no window known, an empty month must hatch, not read as free');

  const withWindow = _firstPaintHatchedDays({
    calendar: { status: { ok: true }, events: [],
      window: { from: '2026-08-14', to: '2026-08-28' } },
  });
  assert.ok(withWindow < noWindow,
    'a real window from the hub payload must narrow what gets marked');
  assert.ok(withWindow > 0,
    'the home feed window is narrower than the month, so some days still hatch');
});

test('openOverlay("calendar") opens on the month on a phone, with today listed under it', () => {
  const { document, sandbox } = newHub();
  // Pre-register #cal-full so the overlay's internal renderCalFull() renders into
  // an observable host (getElementById is registry-backed; the innerHTML the
  // overlay assigns isn't registered, so the existing tests use this same trick).
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  document.documentElement.setAttribute('data-layout', 'auto');
  sandbox.window.matchMedia = (q) => ({ matches: q === '(max-width: 1000px)' });
  vm.runInContext("data_date = '2026-08-14';", sandbox);

  sandbox.openOverlay('calendar');

  assert.equal(vm.runInContext('calState.mode', sandbox), 'month');
  const html = document.getElementById('cal-full').innerHTML;
  assert.match(html, /mg-week/, 'the month grid');
  assert.match(html, /data-pane-day="2026-08-14"/, 'today is listed under it without a tap');
  assert.doesNotMatch(html, /cp-close/, 'a phone always shows a day, so there is nothing to close');
  // a month that does not hold today asks for a tap instead of showing a stale day
  vm.runInContext('calState.m = 11;', sandbox);
  sandbox.renderCalFull();
  assert.match(document.getElementById('cal-full').innerHTML, /cal-pane-hint">Tap a day/);
  assert.doesNotMatch(document.getElementById('cal-full').innerHTML, /data-pane-day/);
});

test('openOverlay("calendar") opens on the month grid on the wall (wide viewport)', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  document.documentElement.setAttribute('data-layout', 'auto');
  sandbox.window.matchMedia = () => ({ matches: false });
  vm.runInContext("data_date = '2026-08-14';", sandbox);

  sandbox.openOverlay('calendar');

  assert.equal(vm.runInContext('calState.mode', sandbox), 'month',
    'the wall entry point selects the month grid');
  assert.match(document.getElementById('cal-full').innerHTML, /mg-week/, 'the month grid rendered');
});

test('buildChoreForm is shared via common.js (usable from the hub context)', () => {
  const { document, sandbox } = newHub();
  assert.equal(typeof sandbox.buildChoreForm, 'function');
  assert.equal(typeof sandbox.freshChoreModel, 'function');

  // buildChoreForm took a `people` parameter in the move (Task 2): it used to
  // read admin.js's module-level `people` array as a free variable, which
  // doesn't exist in hub.js's context. Passing an active + an inactive person
  // here doubles as proof the active-only filtering still works post-move.
  const people = [
    { id: 1, name: 'Sam', color: '#5BC9F0', active: 1 },
    { id: 2, name: 'Alex', color: '#8AE0AD', active: 0 },
  ];
  const host = document.createElement('div');
  sandbox.buildChoreForm(host, sandbox.freshChoreModel(), 'Add chore', () => {}, people);

  assert.ok(host.querySelector('.f-title'), 'the title input rendered');
  const personSelect = host.querySelector('.f-person');
  assert.ok(personSelect, 'the person picker rendered');
  assert.match(personSelect.innerHTML, /Sam/, 'active person listed');
  assert.doesNotMatch(personSelect.innerHTML, /Alex/, 'inactive person excluded');
  assert.match(host.innerHTML, /Add chore/, 'submit button carries the given label');
});

test('buildChoreForm: a one-time chore shows the date field and hides rotation', () => {
  const { document, sandbox } = newHub();
  const people = [{ id: 1, name: 'Sam', color: '#5BC9F0', active: 1 }];
  const host = document.createElement('div');
  const model = { ...sandbox.freshChoreModel(), repeat: 'once', date: '2026-08-20' };
  sandbox.buildChoreForm(host, model, 'Add chore', () => {}, people);

  const dateInput = host.querySelector('.f-date');
  assert.ok(dateInput, 'the date input rendered');
  assert.equal(dateInput.value, '2026-08-20', 'seeded with the model date');
  assert.ok(!dateInput.classList.contains('hidden'), 'date shown for a once chore');
  assert.ok(host.querySelector('.f-days').classList.contains('hidden'),
    'weekly day chips hidden for a once chore');
  const rotBtn = host.querySelector('[data-assign="rotation"]');
  assert.ok(rotBtn.classList.contains('hidden'),
    'the Rotation choice is hidden — a one-time chore is one person');
  assert.ok(!host.querySelector('.f-person').classList.contains('hidden'),
    'the single-person picker stays visible');
});

test('buildChoreForm: clicking "Once" from a rotation model coerces to fixed and seeds today', () => {
  const { document, sandbox } = newHub();
  const people = [
    { id: 1, name: 'Sam', color: '#5BC9F0', active: 1 },
    { id: 2, name: 'Alex', color: '#8AE0AD', active: 1 },
  ];
  const host = document.createElement('div');
  // start rotation-capable, no date — the real add-flow starting point
  const model = { ...sandbox.freshChoreModel(), title: 'Dishes', fixed_person_id: 1, repeat: 'weekly', assign: 'rotation', rot: [1, 2] };
  let captured = null;
  sandbox.buildChoreForm(host, model, 'Add chore', (body) => { captured = body; }, people);

  // click the "Once" repeat button (the reactive handler, not a pre-seeded
  // model): fire the .f-repeat onclick with a target that answers .closest()
  // the way a real tap on that button would.
  const onceBtn = host.querySelector('[data-repeat="once"]');
  onceBtn.closest = (s) => (selectorMatches(onceBtn, s) ? onceBtn : null);
  host.querySelector('.f-repeat').onclick({ target: onceBtn });

  const dateInput = host.querySelector('.f-date');
  assert.ok(!dateInput.classList.contains('hidden'), 'date shown after switching to Once');
  assert.match(dateInput.value, /^\d{4}-\d{2}-\d{2}$/, 'date seeded with a valid YYYY-MM-DD (todayISO)');
  assert.ok(host.querySelector('[data-assign="rotation"]').classList.contains('hidden'),
    'rotation choice hidden after switching to Once');

  // submitting now yields a once/fixed payload carrying the seeded date
  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.schedule_kind, 'once');
  assert.equal(captured.assign_kind, 'fixed');
  assert.match(captured.date, /^\d{4}-\d{2}-\d{2}$/, 'payload carries the seeded date, not empty');
});

test('buildChoreForm: a once model with no date renders the date input seeded to today', () => {
  const { document, sandbox } = newHub();
  const people = [{ id: 1, name: 'Sam', color: '#5BC9F0', active: 1 }];
  const host = document.createElement('div');
  // repeat:'once' but date:'' — the todayISO() fallback branch on first render
  const model = { ...sandbox.freshChoreModel(), repeat: 'once', date: '' };
  sandbox.buildChoreForm(host, model, 'Add chore', () => {}, people);
  assert.match(host.querySelector('.f-date').value, /^\d{4}-\d{2}-\d{2}$/,
    'empty once date falls back to a valid todayISO string');
});

// --- routine-type + reminder-times editor (P1). A delegated control reads
// e.target.closest(sel); shim closest() on the tapped node the way a real tap
// resolves it (same pattern as the "Once" test above).
function tapDelegated(host, delegateSel, btnSel) {
  const btn = host.querySelector(btnSel);
  btn.closest = (s) => (selectorMatches(btn, s) ? btn : null);
  host.querySelector(delegateSel).onclick({ target: btn });
  return btn;
}

const P2 = [
  { id: 1, name: 'Sam', color: '#5BC9F0', active: 1 },
  { id: 2, name: 'Alex', color: '#8AE0AD', active: 1 },
];

// A fresh model with what the form now asks for before it saves: a name and
// a person (it used to POST blank ones and let the server 422).
function readyModel(sandbox) {
  return { ...sandbox.freshChoreModel(), title: 'Chore', fixed_person_id: 1 };
}

test('buildChoreForm: choosing "Every N days" reveals the stepper, seeds a default, hides days/date', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  sandbox.buildChoreForm(host, readyModel(sandbox), 'Add chore', (b) => { captured = b; }, P2);

  tapDelegated(host, '.f-repeat', '[data-repeat="interval"]');
  assert.ok(!host.querySelector('.f-interval').classList.contains('hidden'), 'interval stepper shown');
  assert.ok(host.querySelector('.f-days').classList.contains('hidden'), 'weekly day chips hidden');
  assert.ok(host.querySelector('.f-date').classList.contains('hidden'), 'once date hidden');
  assert.equal(host.querySelector('.f-intervaldays').value, '2', 'a default cadence is seeded');

  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.schedule_kind, 'interval');
  assert.equal(captured.interval_days, 2);
});

test('buildChoreForm: an interval chore edit populates the stepper and round-trips its value', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = sandbox.choreToModel({
    title: 'Water plants', icon: '🪴', schedule_kind: 'interval', days_mask: 0,
    interval_days: 4, week_interval: 1, due_times: [],
    assign_kind: 'fixed', fixed_person_id: 1, rotation_order: [],
  });
  let captured = null;
  sandbox.buildChoreForm(host, model, 'Save', (b) => { captured = b; }, P2);
  assert.ok(host.querySelector('[data-repeat="interval"]').classList.contains('active'),
    'the Every-N-days segment is active on an interval chore');
  assert.equal(host.querySelector('.f-intervaldays').value, '4', 'stepper seeded from interval_days');
  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.interval_days, 4);
});

test('buildChoreForm: interval with a blank field blocks submit with an inline error', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = { ...readyModel(sandbox), repeat: 'interval', intervalDays: '' };
  let called = false;
  sandbox.buildChoreForm(host, model, 'Save', () => { called = true; }, P2);
  host.querySelector('.f-intervaldays').value = '';   // user cleared it
  host.querySelector('[data-submit]').onclick();
  assert.equal(called, false, 'submit is blocked when the interval is empty');
  const err = host.querySelector('.f-error');
  assert.ok(!err.classList.contains('hidden'), 'the inline error is shown');
  assert.match(err.textContent, /1.*365/, 'the error names the 1–365 range');
});

test('buildChoreForm: the week-cadence toggle round-trips biweekly (week_interval 2)', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = { ...readyModel(sandbox), repeat: 'weekly', days: new Set([2]) };
  let captured = null;
  sandbox.buildChoreForm(host, model, 'Add chore', (b) => { captured = b; }, P2);
  assert.ok(!host.querySelector('.f-weekfreq').classList.contains('hidden'),
    'the cadence toggle shows for a weekly chore');

  tapDelegated(host, '.f-weekfreq', '[data-weekfreq="2"]');
  assert.ok(host.querySelector('[data-weekfreq="2"]').classList.contains('active'),
    'Every 2 weeks is marked active');
  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.schedule_kind, 'days');
  assert.equal(captured.week_interval, 2);

  // toggling back to weekly restores week_interval 1
  tapDelegated(host, '.f-weekfreq', '[data-weekfreq="1"]');
  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.week_interval, 1);
});

test('buildChoreForm: a biweekly chore edit pre-selects the Every-2-weeks toggle', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = sandbox.choreToModel({
    title: 'Bins', icon: '', schedule_kind: 'days', days_mask: 4,
    week_interval: 2, interval_days: null, due_times: [],
    assign_kind: 'fixed', fixed_person_id: 1, rotation_order: [],
  });
  sandbox.buildChoreForm(host, model, 'Save', () => {}, P2);
  assert.ok(host.querySelector('[data-weekfreq="2"]').classList.contains('active'),
    'the biweekly cadence is pre-selected on edit');
  assert.ok(!host.querySelector('[data-weekfreq="1"]').classList.contains('active'),
    'the weekly cadence is not also active');
});

test('buildChoreForm: adding a reminder time renders a chip and round-trips due_times', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  sandbox.buildChoreForm(host, readyModel(sandbox), 'Add chore', (b) => { captured = b; }, P2);
  // empty starts with no chips, and the folded section says "none"
  assert.doesNotMatch(host.querySelector('.f-times').innerHTML, /data-remtime/);
  assert.equal(host.querySelector('.f-remindcount').textContent, 'none');

  host.querySelector('.f-timeinput').value = '08:00';
  host.querySelector('.f-timeadd').onclick();
  assert.match(host.querySelector('.f-times').innerHTML, /data-remtime="0"/, 'a chip is rendered');
  assert.match(host.querySelector('.f-times').innerHTML, /8am/, 'the chip shows the fmtTime label');
  assert.equal(host.querySelector('.f-timeinput').value, '', 'the add input is cleared after adding');

  host.querySelector('[data-submit]').onclick();
  assert.deepEqual([...captured.due_times], ['08:00']);
});

test('buildChoreForm: reminder times de-dupe and sort; removing a chip drops it', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  sandbox.buildChoreForm(host, readyModel(sandbox), 'Add chore', (b) => { captured = b; }, P2);

  const add = (v) => { host.querySelector('.f-timeinput').value = v; host.querySelector('.f-timeadd').onclick(); };
  add('20:00'); add('07:30'); add('20:00');   // last is a duplicate -> ignored
  host.querySelector('[data-submit]').onclick();
  assert.deepEqual([...captured.due_times], ['07:30', '20:00'], 'sorted, de-duped');

  // remove the first chip (07:30) via the delegated list handler
  tapDelegated(host, '.f-times', '[data-remtime="0"]');
  host.querySelector('[data-submit]').onclick();
  assert.deepEqual([...captured.due_times], ['20:00']);
});

test('buildChoreForm: a timed chore edit populates its reminder chips', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = sandbox.choreToModel({
    title: 'Meds', icon: '💊', schedule_kind: 'daily', days_mask: 0,
    week_interval: 1, interval_days: null, due_times: ['09:00', '21:00'],
    assign_kind: 'fixed', fixed_person_id: 1, rotation_order: [],
  });
  sandbox.buildChoreForm(host, model, 'Save', () => {}, P2);
  const html = host.querySelector('.f-times').innerHTML;
  assert.match(html, /9am/);
  assert.match(html, /9pm/);
  assert.match(html, /data-remtime="1"/, 'both chips rendered');
});

test('buildChoreForm: the add-time row hides once six times are set', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const model = { ...sandbox.freshChoreModel(),
    times: ['06:00', '07:00', '08:00', '09:00', '10:00', '11:00'] };   // already 6
  sandbox.buildChoreForm(host, model, 'Add chore', () => {}, P2);
  assert.ok(host.querySelector('.time-add').classList.contains('hidden'),
    'the add row is hidden at the 6-time cap');
  // removing one brings the add row back
  tapDelegated(host, '.f-times', '[data-remtime="0"]');
  assert.ok(!host.querySelector('.time-add').classList.contains('hidden'),
    'the add row returns below the cap');
});

// --- person editor: the iCloud chore-list picker (buildPersonForm opts). The
// live PATCH wiring is covered end to end below (mountChoresFull); these pin the
// form's own rendering + revert/hint behaviour at the unit boundary.
const LISTS2 = [{ id: 'caldav:a', name: 'Ada' }, { id: 'caldav:b', name: 'Bee' }];

test('buildPersonForm: add mode (no opts) shows name + color but NO iCloud picker', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, sandbox.freshPersonModel(), 'Add person', () => {});
  assert.ok(host.querySelector('[data-pname]'), 'name input present');
  assert.equal(host.querySelector('[data-plist]'), null, 'no list picker before the person exists');
  assert.equal(host.querySelector('[data-plist-empty]'), null, 'no mapping field at all in add mode');
});

test('birthdayFrom: month and day, the year only if given, and never half a birthday', () => {
  const { sandbox } = newHub();
  const from = (...a) => ({ ...sandbox.birthdayFrom(...a) });
  assert.deepEqual(from('03', '22', ''), { value: '03-22' });
  assert.deepEqual(from('03', '22', ' 2015 '), { value: '2015-03-22' });
  assert.deepEqual(from('', '', ''), { value: '' });
  for (const half of [['03', '', ''], ['', '22', ''], ['', '', '2015']]) assert.match(from(...half).error, /month and a day/);
  for (const year of ['15', 'abcd', '20155']) assert.match(from('03', '22', year).error, /four digits/);
});

test('the small words sit straight inside .chore-body, where the All chores styles look for them', () => {
  const { sandbox } = newHub();
  const html = sandbox.choreRowHtml({ id: 1, title: 'Trash', done: false, rot: true, covering_for: 9 },
    'Kai', { editing: true, nameById: new Map([[9, 'Sam']]) });
  assert.match(html, /class="chore-row is-editing"/);
  assert.match(html, /<span class="chore-body"><span class="chore-title"><span>Trash<\/span><\/span><span class="chore-rot">[^<]*<\/span><span class="chore-covering">/);
});

test("a birthday puts a balloon by today's name, and says so aloud", () => {
  const { sandbox } = newHub();
  const p = { person: { id: 1, name: 'Ava', color: '#EC6DA9' }, chores: [], done_count: 0, total: 0, streak: 0, week: [] };
  const card = (more) => sandbox.personCardHtml({ ...p, ...more }, { live: true });
  assert.doesNotMatch(card({}), /bday-balloon|birthday/);
  assert.match(card({ birthday: { turns: null } }), /aria-label="Ava, birthday today, open their day"><span><i class="bday-balloon" aria-hidden="true"><\/i>Ava<\/span>/);
});

test('the person form sends a birthday only when it changed, and holds back half of one', () => {
  const run = (stored, [m, d, y]) => {
    const { document, sandbox } = newHub();
    const host = document.createElement('div'), sent = [];
    sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0', birthday: stored }, 'Save', (b) => { sent.push(b); });
    const set = (k, v) => { host.querySelector(k).value = v; };
    set('[data-bmonth]', m); set('[data-bday]', d); set('[data-byear]', y);
    host.querySelector('[data-psubmit]').onclick();
    return { sent, says: host.querySelector('[data-perror]').textContent };
  };
  const half = run(null, ['03', '', '']);
  assert.equal(half.sent.length, 0);
  assert.match(half.says, /month and a day/);
  assert.equal(run(null, ['03', '22', '']).sent[0].birthday, '03-22');
  assert.equal(run('03-22', ['03', '22', '2015']).sent[0].birthday, '2015-03-22');
  assert.equal(run('2015-03-22', ['', '', '']).sent[0].birthday, null, 'emptied means cleared');
  for (const same of [run('2015-03-22', ['03', '22', '2015']), run(null, ['', '', ''])]) assert.ok(!('birthday' in same.sent[0]));
});

test('opening the person editor hands the form the stored birthday', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE, { ...SAMPLE_ADMIN, people: [{ ...SAMPLE_ADMIN.people[0], birthday: '2015-03-22' }] });
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="1"]');
  const html = ctx.registry['chore-editor'].innerHTML;
  assert.match(html, /<option value="03" selected>/);
  assert.match(html, /2015/);
});

test('Settings shows each birthday, asks again every visit, and never gives birthdays dates', async () => {
  const st = WALLET();
  const people = [{ id: 1, name: 'Ava', color: '#4a8', active: 1, birthday: '2015-03-22' }];
  const s = await openPerson(st, { 'GET /api/admin/state': { people, chores: [], away_periods: [] } });
  assert.match(s.html(), /Birthday Mar 22/);
  assert.doesNotMatch(s.html(), /2015/);
  assert.equal(s.sandbox.stBirthday('12-01'), 'Birthday Dec 1');
  assert.equal(s.sandbox.stBirthday(null), 'No birthday yet');
  const asked = () => s.sent('GET', '/api/admin/state').length;
  const before = asked();
  s.sandbox.stGo('people');
  await flush();
  assert.equal(asked(), before + 1);
  assert.match(s.sandbox.seasonRuns({ id: 'birthday', name: 'Birthday', birthday: true, looks: [] }), /Add birthdays under People and chores/);
  assert.equal(s.sandbox.seasonRuns({ name: 'Fall', from: [9, 1], to: [11, 30] }), 'Fall runs Sep 1 to Nov 30');
});

test('a birthday\'s balloons: seeded, far only, and only its own tiles carry them', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonBalloonsHtml('back');
  assert.equal(back, sandbox.seasonBalloonsHtml('back'), 'the same scatter every load');
  assert.doesNotMatch(back, /NaN|undefined/);
  assert.ok(sandbox.seasonFxHtml('back').includes('sn-balloons back'));
  assert.doesNotMatch(sandbox.seasonFxHtml('front'), /sn-balloon/, 'never over the cards');
  assert.match(sandbox.seasonSceneHtml('birthday-balloon-sky'), /sn-balloons still/);
  assert.doesNotMatch(sandbox.seasonSceneHtml('winter-birch-lane'), /sn-balloon/);
});

test('birthdayFieldHtml: shows what is stored, with or without a year', () => {
  const { sandbox } = newHub();
  const on = (stored) => [...sandbox.birthdayFieldHtml(stored).matchAll(/value="(\d+)" selected/g)].map((m) => m[1]);
  assert.deepEqual(on('2015-03-22'), ['03', '22']);
  assert.match(sandbox.birthdayFieldHtml('2015-03-22'), /data-byear[^>]*value="2015"/);
  assert.deepEqual(on('03-22'), ['03', '22']);
  assert.match(sandbox.birthdayFieldHtml('03-22'), /data-byear[^>]*value=""/);
  for (const none of [null, undefined, '', '"><b>']) {
    assert.deepEqual(on(none), []);
    assert.doesNotMatch(sandbox.birthdayFieldHtml(none), /<b>/);
  }
});

test('buildPersonForm: edit mode renders the picker with lists + the current selection', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: LISTS2, reminderListId: 'caldav:b', twoWay: true, onListChange: () => true });
  assert.ok(host.querySelector('[data-plist]'), 'the picker rendered');
  assert.match(host.innerHTML, /— none —/, 'a clear option is offered');
  assert.match(host.innerHTML, /value="caldav:b" selected/, 'the current list is preselected');
  assert.ok(host.querySelector('[data-plist-share]'), 'the one-time sharing note is shown');
});

test('buildPersonForm: changing the picker fires onListChange with the id, and "" for none', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const seen = [];
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: LISTS2, reminderListId: '', twoWay: true, onListChange: (v) => { seen.push(v); return true; } });
  const sel = host.querySelector('[data-plist]');
  sel.value = 'caldav:a'; await sel.onchange();
  sel.value = ''; await sel.onchange();
  assert.deepEqual(seen, ['caldav:a', '']);
});

test('buildPersonForm: a failed list PATCH reverts the selection and shows an inline error', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: LISTS2, reminderListId: 'caldav:a', twoWay: true, onListChange: () => false });
  const sel = host.querySelector('[data-plist]');
  sel.value = 'caldav:b'; await sel.onchange();
  assert.equal(sel.value, 'caldav:a', 'the visible selection reverts to the last saved list');
  assert.ok(!host.querySelector('[data-plist-err]').classList.contains('hidden'), 'an inline error shows');
});

test('buildPersonForm: the two-way-off note shows only when mapped AND sync is off', () => {
  const { document, sandbox } = newHub();
  const mk = (reminderListId, twoWay) => {
    const host = document.createElement('div');
    sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
      { edit: true, reminderLists: LISTS2, reminderListId, twoWay, onListChange: () => true });
    return host.querySelector('[data-plist-readonly]');
  };
  assert.ok(!mk('caldav:a', false).classList.contains('hidden'), 'mapped + sync off -> note shown');
  assert.ok(mk('caldav:a', true).classList.contains('hidden'), 'mapped + sync on -> hidden');
  assert.ok(mk('', false).classList.contains('hidden'), 'unmapped -> hidden even when sync is off');
});

test('buildPersonForm: a mapped list that is gone says so instead of an empty-looking picker', () => {
  const { document, sandbox } = newHub();
  const mk = (reminderListId, listGone = false) => {
    const host = document.createElement('div');
    sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
      { edit: true, reminderLists: LISTS2, reminderListId, listGone, twoWay: true, onListChange: () => true });
    return host;
  };
  const gone = mk('caldav:deleted', true);
  assert.ok(gone.querySelector('[data-plist-gone]'), 'a gone-list note is shown');
  assert.match(gone.innerHTML, /data-plist-gone>This person’s iCloud chore list is gone; pick a new one\.</);
  assert.ok(gone.querySelector('[data-plist]'), 'the picker is still there to pick a new one');
  assert.equal(mk('caldav:a').querySelector('[data-plist-gone]'), null, 'a live list: no note');
  assert.equal(mk('').querySelector('[data-plist-gone]'), null, 'unmapped: no note');
  // the server decides: an id missing from the array is not "gone" on its own
  assert.equal(mk('caldav:deleted', false).querySelector('[data-plist-gone]'), null,
    'the server says the list is fine: no note');
  assert.match(mk('caldav:deleted', false).innerHTML,
    /<option value="caldav:deleted" selected disabled>\(current list\)<\/option>/,
    'but the saved id still holds the selection, so choosing none stays a real change');
});

test('buildPersonForm: every list gone still says gone, not "connect iCloud"', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: [], reminderListId: 'caldav:deleted', listGone: true, twoWay: true, onListChange: () => true });
  assert.ok(host.querySelector('[data-plist-gone]'), 'the gone note is shown');
  assert.equal(host.querySelector('[data-plist-empty]'), null, 'no connect-iCloud line: iCloud is connected');
  assert.doesNotMatch(host.innerHTML, /Connect iCloud in Settings/);
  assert.ok(host.querySelector('[data-plist]'), 'the picker stays so the mapping can be cleared');
});

// A real browser shows the SELECTED option and fires change only when the
// choice differs. If nothing matched the gone id, the none option would show as
// already chosen and picking it would never save. The fake <select> can't
// reflect options, so the markup is asserted: the gone list holds the
// selection, the none option does not.
test('buildPersonForm: a gone list holds the selection so choosing none is a real change', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: [], reminderListId: 'caldav:<gone>', listGone: true, twoWay: true, onListChange: () => true });
  const html = host.innerHTML;
  assert.match(html, /<option value="caldav:&lt;gone&gt;" selected disabled>\(list gone\)<\/option>/,
    'the gone list is the selected, unpickable option (value escaped)');
  assert.match(html, /<option value="">\u2014 none \u2014<\/option>/, 'the none option is not preselected');
  assert.ok(html.indexOf('(list gone)') < html.indexOf('\u2014 none \u2014'), 'the gone option comes first');
});

test('buildPersonForm: with every list gone, choosing none saves and clears', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  const calls = [];
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: [], reminderListId: 'caldav:deleted', listGone: true, twoWay: true,
      onListChange: (v) => { calls.push(v); return true; } });
  const sel = host.querySelector('[data-plist]');
  sel.value = ''; await sel.onchange();
  assert.deepEqual(calls, [''], 'the clear was sent');
  assert.equal(sandbox.reminderListBody(calls[0]).reminder_list_id, null, 'and it clears to null');
  assert.ok(host.querySelector('[data-plist-gone]').classList.contains('hidden'), 'the gone note goes');
});

test('buildPersonForm: a failed clear of a gone list puts the gone option back, not a blank', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: [], reminderListId: 'caldav:deleted', listGone: true, twoWay: true, onListChange: () => false });
  const sel = host.querySelector('[data-plist]');
  sel.value = ''; await sel.onchange();
  assert.equal(sel.value, 'caldav:deleted', 'reverted to the saved (gone) id');
  assert.match(host.innerHTML, /<option value="caldav:deleted" selected disabled>\(list gone\)<\/option>/,
    'an option for that id exists, so the picker reads "(list gone)", not blank');
  assert.ok(!host.querySelector('[data-plist-gone]').classList.contains('hidden'), 'the gone note stays');
  assert.ok(!host.querySelector('[data-plist-err]').classList.contains('hidden'), 'the error shows');
});

test('buildPersonForm: the gone note goes away once a new list is saved, and stays on a failed save', async () => {
  const { document, sandbox } = newHub();
  const mk = (ok) => {
    const host = document.createElement('div');
    sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
      { edit: true, reminderLists: LISTS2, reminderListId: 'caldav:deleted', listGone: true, twoWay: true, onListChange: () => ok });
    return host;
  };
  const good = mk(true);
  const sel = good.querySelector('[data-plist]');
  sel.value = 'caldav:a'; await sel.onchange();
  assert.ok(good.querySelector('[data-plist-gone]').classList.contains('hidden'), 'hidden after a good save');
  const bad = mk(false);
  const sel2 = bad.querySelector('[data-plist]');
  sel2.value = 'caldav:a'; await sel2.onchange();
  assert.ok(!bad.querySelector('[data-plist-gone]').classList.contains('hidden'), 'still shown: nothing was saved');
});

test('buildPersonForm: no lists -> the connect-iCloud empty state, no dropdown', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  sandbox.buildPersonForm(host, { name: 'Ada', color: '#5BC9F0' }, 'Save', () => {},
    { edit: true, reminderLists: [], reminderListId: '', twoWay: false, onListChange: () => true });
  assert.equal(host.querySelector('[data-plist]'), null);
  assert.ok(host.querySelector('[data-plist-empty]'), 'the connect hint replaces the dropdown');
});

// Build a #chores-full host, seed hub.js's state as if the chores overlay were
// open on today, render it, and return helpers to inspect + tap the result.
//
// hub.js keeps choreState/data_date/hubData as module-lexical bindings (const/
// let), so they are NOT properties of the vm sandbox and can't be poked via
// `sandbox.foo = …`. A follow-up runInContext in the SAME context, however,
// shares that lexical scope — so `seed()` assigns them and `read()` reads them
// straight from the running module, exactly what the real code sees.
function mountChoresFull(people, adminState = SAMPLE_ADMIN) {
  const registry = {};
  const clickHandlers = [];
  const document = {
    getElementById: (id) => registry[id] || null,
    createElement: (tag) => new FakeEl(registry, tag),
    addEventListener: (type, fn) => { if (type === 'click') clickHandlers.push(fn); },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  SEEDED_IDS.forEach((id) => {
    const el = new FakeEl(registry);
    el._id = id;
    registry[id] = el;
  });
  document.body = new FakeEl(registry, 'body');
  // hub.js touches documentElement at load (scrollTop, data-* reads); give it one.
  document.documentElement = { scrollTop: 0, style: { setProperty() {} }, getAttribute() { return null; } };
  // openOverlay('chores') writes #chores-full via innerHTML; our fake parser
  // doesn't register parsed nodes by id, so pre-register a real host FakeEl.
  const choresFull = new FakeEl(registry);
  choresFull._id = 'chores-full';
  registry['chores-full'] = choresFull;

  const completeCalls = [];
  const adminChoreCalls = [];   // POST/PATCH /api/admin/chores writes from the editor
  const adminPeopleCalls = [];  // POST/PATCH/DELETE /api/admin/people from the people editor
  const adminAwayCalls = [];    // POST /api/admin/away(/{id}/back) and /api/trip(/end) from away + trip controls
  const okJson = (v) => ({ ok: true, status: 200, json: async () => v });
  const sandbox = {
    document,
    window: { addEventListener: () => {}, innerWidth: 1280, innerHeight: 800 },
    innerWidth: 1280, innerHeight: 800,
    // Generic host (never a real house IP) for any code that reads location.
    location: { host: 'hub.example:8138', protocol: 'http:' },
    scrollTo: () => {},
    setTimeout: () => 0, setInterval: () => 0,
    clearTimeout: () => {}, clearInterval: () => {},
    _people: people,   // handed to the module via seed() below
    // Record chore mutations so tests can assert what the editor sent. The
    // editor pulls /api/admin/state (flat people + full chore records) before
    // opening. A completion POST is recorded separately so an edit-mode test can
    // prove /complete is NEVER hit. Any other fetch (a stray poll) takes offline.
    fetch: async (url, opts) => {
      if (typeof url === 'string') {
        if (/\/api\/chores\/\d+\/complete/.test(url)) {
          completeCalls.push({ url, opts });
          return okJson({});
        }
        if (url === '/api/admin/state') {
          return okJson({
            people: adminState.people, chores: adminState.chores,
            away_periods: adminState.away_periods || [],
            reminder_lists: adminState.reminder_lists || [],
          });
        }
        if (/\/api\/admin\/chores(\/\d+)?$/.test(url)) {
          adminChoreCalls.push({
            url,
            method: (opts && opts.method) || 'GET',
            body: opts && opts.body ? JSON.parse(opts.body) : null,
          });
          return okJson({ id: 99 });
        }
        if (/\/api\/admin\/people(\/\d+)?$/.test(url)) {
          adminPeopleCalls.push({
            url,
            method: (opts && opts.method) || 'GET',
            body: opts && opts.body ? JSON.parse(opts.body) : null,
          });
          return okJson({ id: 99 });
        }
        if (/\/api\/admin\/away(\/\d+)?(\/back|\/everyone)?$/.test(url)
            || /^\/api\/trip(\/end)?$/.test(url)) {
          adminAwayCalls.push({
            url,
            method: (opts && opts.method) || 'GET',
            body: opts && opts.body ? JSON.parse(opts.body) : null,
          });
          return okJson({ id: 99 });
        }
      }
      throw new Error('offline in test');
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(commonSrc, sandbox);
  vm.runInContext(settingsSrc, sandbox);
  vm.runInContext(previewSrc, sandbox);
  vm.runInContext(nySrc, sandbox);
  vm.runInContext(xmasSrc, sandbox);
  vm.runInContext(farSrc, sandbox);
  vm.runInContext(picSrc, sandbox);
  vm.runInContext(camZoomSrc, sandbox);
  vm.runInContext(personSrc, sandbox);
  vm.runInContext(hubSrc, sandbox);

  // Seed the module's lexical state to "chores overlay open on today", then
  // render the full view exactly as openOverlay('chores') would.
  vm.runInContext(
    'data_date = "2026-08-14"; hubData = { people: _people };'
    + ' openView = "chores"; choreState.day = "2026-08-14"; choreState.editing = false;',
    sandbox);
  sandbox.renderChoresFull(people);

  const fireClick = (target) => clickHandlers.forEach((fn) => fn({ target }));
  // Drive the real delegated click handler: find the node the tap lands on and
  // give it the .closest(sel) the handler calls (self-match by selector — every
  // tap target here carries its own hook attribute/class).
  const tap = (sel) => {
    const node = queryFirst(choresFull._queryChildren, sel);
    assert.ok(node, `a node matching ${sel} exists to tap`);
    node.closest = (s) => (selectorMatches(node, s) ? node : null);
    fireClick(node);
  };
  const read = (expr) => vm.runInContext(expr, sandbox);
  // The delete confirm lives in index.html (#confirm-modal), NOT inside
  // #chores-full, so `tap` (which searches the chores tree) can't reach its
  // buttons. Fire the delegated handler with a synthetic target that answers
  // .closest() for exactly the selectors that button carries — same shape a
  // real tap on Cancel / Delete inside .confirm-card / .confirm-modal presents.
  const tapConfirm = (matches) => {
    const node = { closest: (s) => (matches.includes(s) ? node : null) };
    fireClick(node);
  };
  return {
    sandbox, document, registry, choresFull, completeCalls, adminChoreCalls,
    adminPeopleCalls, adminAwayCalls, tap, tapConfirm, read, fire: fireClick,
  };
}

const SAMPLE_PEOPLE = [{
  person: { id: 1, name: 'Sam Rivera', color: '#5BC9F0' },
  chores: [{ id: 10, title: 'Feed cat', icon: '🐈', rot: false, done: false }],
  streak: 0,
  week: ['done', 'done', 'miss', 'today'],
  total: 1, done_count: 0,
}];

// What /api/admin/state returns: FLAT people (with active flags) + FULL chore
// records. The editor pulls this because the wall's /api/hub payload lacks both
// (its chore rows are minimal; its people are nested under .person).
const SAMPLE_ADMIN = {
  people: [
    { id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: 1 },
    { id: 2, name: 'Alex Kim', color: '#8AE0AD', active: 1 },
  ],
  chores: [
    {
      id: 10, title: 'Feed cat', icon: '🐈', schedule_kind: 'daily', days_mask: 0,
      assign_kind: 'fixed', fixed_person_id: 1, rotation_order: [],
    },
  ],
};

const flush = () => new Promise((r) => setImmediate(r));
// Long enough for a reload's hub check (j() on /api/version) to answer.
const settleReload = async () => { for (let i = 0; i < 6; i++) await flush(); };

// Fake fetch responses in the exact shape j() reads: a non-2xx `failResp` makes
// j() throw `new Error(detail)` (its `.json().detail` branch), which is what the
// editor/delete flows catch and surface as a toast. `okResp` mirrors the harness
// helper for the one route a failure test still needs to succeed (opening the
// editor pulls /api/admin/state before the write it's about to fail).
const okResp = (v) => ({ ok: true, status: 200, json: async () => v });
const failResp = (status, detail) => ({ ok: false, status, json: async () => ({ detail }) });

test('chores overlay: default (view) mode shows check-off rows, no Edit affordances', () => {
  const { choresFull, read } = mountChoresFull(SAMPLE_PEOPLE);
  assert.equal(read('choreState.editing'), false, 'opens in check-off mode');
  const html = choresFull.innerHTML;
  // check-off rows carry data-chore; the toggle offers "Edit"
  assert.match(html, /data-chore="10"/);
  assert.ok(!html.includes('data-edit-chore'), 'no edit-chore rows in view mode');
  assert.ok(!html.includes('data-add-chore'), 'no add rows in view mode');
  assert.match(html, /data-chedit="1"[^>]*>Edit chores</);
});

test('chores overlay: tapping Edit enters edit mode (state, add rows, edit-chore rows)', () => {
  const { choresFull, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');

  assert.equal(read('choreState.editing'), true, 'choreState.editing flipped on');
  const html = choresFull.innerHTML;
  // a "+ Add chore" row per person, carrying the person id
  assert.match(html, /data-add-chore="1"/);
  assert.match(html, /Add chore/);
  // chore rows now open the editor (data-edit-chore), NOT complete (data-chore)
  assert.match(html, /data-edit-chore="10"/);
  assert.ok(!html.includes('data-chore="10"'), 'no completion rows while editing');
  // the toggle now reads "Done" and is active
  assert.match(html, /data-chedit="1"[^>]*class="[^"]*active[^"]*"|class="[^"]*active[^"]*"[^>]*data-chedit/);
  assert.match(html, />Done</);
});

test('chores overlay: tapping a chore row in edit mode does NOT complete it', async () => {
  const { completeCalls, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  assert.equal(read('choreState.editing'), true);

  // Tap the edit-mode chore row: it must open the editor (Task 5), never POST
  // the completion endpoint.
  tap('[data-edit-chore="10"]');
  // let any (erroneous) async completion settle before asserting
  await new Promise((r) => setImmediate(r));
  assert.equal(completeCalls.length, 0, 'the /complete endpoint was never called in edit mode');
});

test('chores overlay: tapping a chore row in VIEW mode DOES complete it (positive control)', async () => {
  // The paired positive control for the edit-mode "does NOT complete" test above:
  // in the default (view) mode a data-chore tap must hit /complete exactly once.
  const { completeCalls, tap } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chore="10"]');            // check-off row (view mode, not editing)
  await flush();                       // toggleChore awaits attemptToggle + poll()

  assert.equal(completeCalls.length, 1, 'the /complete endpoint was called exactly once');
  assert.match(completeCalls[0].url, /\/api\/chores\/10\/complete/, 'targets the tapped chore id');
});

test('chores overlay: tapping Done returns to check-off (data-chore, no add rows)', () => {
  const { choresFull, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');            // -> editing
  assert.equal(read('choreState.editing'), true);
  tap('[data-chedit="1"]');            // -> back to view
  assert.equal(read('choreState.editing'), false, 'choreState.editing flipped off');

  const html = choresFull.innerHTML;
  assert.match(html, /data-chore="10"/, 'check-off rows are back');
  assert.ok(!html.includes('data-edit-chore'), 'edit-chore rows gone');
  assert.ok(!html.includes('data-add-chore'), 'add rows gone');
  assert.match(html, />Edit chores</, 'toggle reads Edit chores again');
});

test('chores overlay edit mode: "+ Add chore" opens the shared form with that person preselected', async () => {
  const { document, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');            // enter edit mode
  tap('[data-add-chore="1"]');         // tap Sam's add row (person id 1)
  await flush();                       // openChoreEditor awaits /api/admin/state

  assert.ok(!document.getElementById('chore-modal').classList.contains('hidden'),
    'the chore editor modal is shown above the overlay');
  const host = document.getElementById('chore-editor');
  assert.ok(host.querySelector('.f-title'), 'the shared chore form rendered (one form, reused)');
  // add seeds fixed_person_id -> that person's name button is selected
  assert.match(host.querySelector('.f-person').innerHTML, /person-chip selected" type="button" data-pick="1"/,
    'the tapped person is preselected');
  assert.equal(read('choreState.editing'), true, 'still in edit mode with the editor open');
});

test('chores overlay edit mode: a FAILED /api/admin/state fetch shows a toast and does NOT open the editor', async () => {
  // openChoreEditor pulls /api/admin/state before it can build the form. If that
  // fetch fails, it must surface a toast and leave the modal shut — never open an
  // empty/half-built editor.
  const { document, sandbox, tap } = mountChoresFull(SAMPLE_PEOPLE);
  document.getElementById('chore-modal').classList.add('hidden');   // index.html's initial state
  sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') return failResp(503, 'hub down (test)');
    throw new Error('offline in test');
  };
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');          // openChoreEditor -> state fetch rejects
  await flush();

  assert.match(document.getElementById('toast').textContent, /Couldn.t open the editor/,
    'a toast explains the editor could not open');
  assert.ok(document.getElementById('chore-modal').classList.contains('hidden'),
    'the editor modal stayed hidden');
  assert.equal(document.getElementById('chore-editor').innerHTML, '',
    'no form was rendered');
});

test('openChoreEditor does not reopen the modal if the wall went home while /api/admin/state was still in flight', async () => {
  // openChoreEditor's fetch can outlive the overlay it was opened from: the
  // idle timer or a #overlay-home tap can run closeAllOverlays() mid-await.
  // When the fetch then resolves, it must not resurrect a modal over a wall
  // the user (or the idle return) already left.
  const { document, sandbox, tap } = mountChoresFull(SAMPLE_PEOPLE);
  document.getElementById('chore-modal').classList.add('hidden');   // index.html's initial state
  let resolveState;
  sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') {
      return new Promise((res) => { resolveState = res; });   // held open until we resolve it below
    }
    throw new Error('offline in test');
  };
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');   // openChoreEditor starts; its /api/admin/state fetch is now pending

  sandbox.closeAllOverlays();    // the wall goes home WHILE that fetch is still in flight

  resolveState({ ok: true, status: 200,
    json: async () => ({ people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores }) });
  await flush();

  assert.ok(document.getElementById('chore-modal').classList.contains('hidden'),
    'the editor must NOT reopen after the wall already went home');
  assert.equal(document.getElementById('chore-editor').innerHTML, '',
    'no stale form got built into the editor host');
});

test('chores overlay edit mode: submitting the add form POSTs the right body and re-renders in edit mode', async () => {
  const { document, choresFull, adminChoreCalls, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');
  await flush();

  const host = document.getElementById('chore-editor');
  // Simulate the operator: type a title. The fake <select> can't reflect its
  // selected <option>'s value the way a real browser does, so mirror the browser
  // by setting the picker's value to the preselected person.
  host.querySelector('.f-title').value = 'Water plants';
  host.querySelector('.f-person').value = '1';
  host.querySelector('[data-submit]').onclick();
  await flush();

  const posts = adminChoreCalls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1, 'exactly one create POST');
  assert.equal(posts[0].url, '/api/admin/chores', 'create hits the admin chores route');
  assert.equal(posts[0].body.title, 'Water plants');
  assert.equal(posts[0].body.assign_kind, 'fixed');
  assert.equal(posts[0].body.fixed_person_id, 1, 'the preselected person rode along in the body');

  assert.ok(document.getElementById('chore-modal').classList.contains('hidden'),
    'the editor closes after a successful save');
  assert.equal(read('choreState.editing'), true, 'stayed in edit mode after the refresh');
  assert.match(choresFull.innerHTML, /data-add-chore="1"/, 'the chores view re-rendered in edit mode');
});

test('chores overlay edit mode: a FAILED add save shows a toast, keeps the editor open, and does not refresh', async () => {
  // detect-don't-swallow: when the POST fails, submitChore surfaces the reason as
  // a toast, leaves the editor OPEN (typed input isn't lost), and never runs the
  // success path (close + refresh). /api/admin/state still succeeds so the editor
  // can open; only the write is failed.
  const { document, sandbox, tap } = mountChoresFull(SAMPLE_PEOPLE);
  sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') return okResp({ people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores });
    if (/\/api\/admin\/chores(\/\d+)?$/.test(url)) return failResp(500, 'Disk full (test)');
    throw new Error('offline in test');
  };
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');
  await flush();                       // editor opens (state fetch succeeded)

  const host = document.getElementById('chore-editor');
  host.querySelector('.f-title').value = 'Water plants';
  host.querySelector('.f-person').value = '1';
  host.querySelector('[data-submit]').onclick();   // POST -> rejects
  await flush();

  // (a) the failure reason surfaces as a toast (j()'s detail rides through)
  assert.match(document.getElementById('toast').textContent, /Disk full/,
    'the write failure surfaces as a toast');
  // (b) the editor stays OPEN so the typed input isn't lost
  assert.ok(!document.getElementById('chore-modal').classList.contains('hidden'),
    'the editor modal is still open after a failed save');
  assert.equal(host.querySelector('.f-title').value, 'Water plants',
    'the typed title is still in the form');
  // (c) no success refresh — the editor form was NOT cleared (refreshChoresAfterEdit
  // closes the editor by wiping #chore-editor.innerHTML; a failed save must not)
  assert.ok(host.querySelector('.f-title'), 'the form was not torn down by a refresh');
});

test('chores overlay edit mode: tapping a chore row seeds the form from choreToModel and saves via PATCH', async () => {
  const { document, adminChoreCalls, tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  tap('[data-edit-chore="10"]');       // edit "Feed cat" (chore id 10)
  await flush();

  assert.ok(!document.getElementById('chore-modal').classList.contains('hidden'), 'editor shown');
  const host = document.getElementById('chore-editor');
  // seeded from choreToModel(the FULL record fetched via /api/admin/state)
  assert.equal(host.querySelector('.f-title').value, 'Feed cat', 'title seeded from the chore');
  assert.match(host.querySelector('.f-person').innerHTML, /person-chip selected" type="button" data-pick="1"/,
    'the assigned person is seeded');

  // rename and save
  host.querySelector('.f-title').value = 'Feed the cat';
  host.querySelector('[data-submit]').onclick();
  await flush();

  const patches = adminChoreCalls.filter((c) => c.method === 'PATCH');
  assert.equal(patches.length, 1, 'exactly one PATCH');
  assert.equal(patches[0].url, '/api/admin/chores/10', 'PATCH targets the edited chore id');
  assert.equal(patches[0].body.title, 'Feed the cat', 'the rename is sent');
  assert.equal(read('choreState.editing'), true, 'stayed in edit mode');
});

test('chores overlay edit mode: each chore row grows a delete control; view mode has none', () => {
  const { choresFull, tap } = mountChoresFull(SAMPLE_PEOPLE);
  // view mode: no delete affordance
  assert.ok(!choresFull.innerHTML.includes('data-del-chore'), 'no delete control in view mode');
  tap('[data-chedit="1"]');   // enter edit mode
  // the delete control rides INSIDE the data-edit-chore row, carrying the cid
  assert.match(choresFull.innerHTML, /data-del-chore="10"/, 'edit rows carry a delete control');
});

test('chores overlay edit mode: tapping delete shows a custom confirm naming the chore, fires NO delete yet', () => {
  const { document, choresFull, adminChoreCalls, tap } = mountChoresFull(SAMPLE_PEOPLE);
  const modal = document.getElementById('confirm-modal');
  modal.classList.add('hidden');   // mirror index.html's initial hidden state
  tap('[data-chedit="1"]');
  tap('[data-del-chore="10"]');

  // a CUSTOM confirm appears (not window.confirm), naming the chore by title
  assert.ok(!modal.classList.contains('hidden'), 'the confirm modal is shown above the overlay');
  assert.match(document.getElementById('confirm-msg').textContent, /Delete/);
  assert.match(document.getElementById('confirm-msg').textContent, /Feed cat/, 'names the chore');
  // nothing deleted yet — the write waits for an explicit Delete tap
  assert.equal(adminChoreCalls.filter((c) => c.method === 'DELETE').length, 0,
    'no DELETE fired on the first tap');
  // and it did NOT re-render the chores view away from edit mode
  assert.match(choresFull.innerHTML, /data-edit-chore="10"/, 'still in edit mode');
});

test('chores overlay edit mode: tapping delete does NOT also open the editor (del before edit)', () => {
  const { document, tap } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  tap('[data-del-chore="10"]');
  // precedence: the tap opened the confirm, never the shared chore editor.
  assert.equal(document.getElementById('chore-editor').innerHTML, '',
    'the editor form was NOT rendered by a delete tap');
});

test('chores overlay edit mode: Cancel dismisses the confirm with no fetch', () => {
  const { document, adminChoreCalls, tap, tapConfirm } = mountChoresFull(SAMPLE_PEOPLE);
  const modal = document.getElementById('confirm-modal');
  modal.classList.add('hidden');
  tap('[data-chedit="1"]');
  tap('[data-del-chore="10"]');
  assert.ok(!modal.classList.contains('hidden'), 'confirm is up');

  tapConfirm(['[data-confirm-cancel]', '.confirm-modal', '.confirm-card', '.confirm-cancel']);
  assert.ok(modal.classList.contains('hidden'), 'Cancel hides the confirm');
  assert.equal(adminChoreCalls.filter((c) => c.method === 'DELETE').length, 0,
    'Cancel never calls the delete endpoint');
});

test('chores overlay edit mode: Delete calls DELETE with the cid and re-renders in edit mode', async () => {
  const { document, choresFull, adminChoreCalls, tap, tapConfirm, read } =
    mountChoresFull(SAMPLE_PEOPLE);
  const modal = document.getElementById('confirm-modal');
  modal.classList.add('hidden');
  tap('[data-chedit="1"]');
  tap('[data-del-chore="10"]');

  // confirm the delete
  tapConfirm(['[data-confirm-del]', '.confirm-modal', '.confirm-card', '.confirm-del']);
  await flush();   // confirmDelete awaits the DELETE, then refreshChoresAfterEdit

  const dels = adminChoreCalls.filter((c) => c.method === 'DELETE');
  assert.equal(dels.length, 1, 'exactly one DELETE');
  assert.equal(dels[0].url, '/api/admin/chores/10', 'DELETE targets the chore id');
  assert.ok(modal.classList.contains('hidden'), 'the confirm closed after deleting');
  assert.equal(read('choreState.editing'), true, 'stayed in edit mode after the delete');
  assert.match(choresFull.innerHTML, /data-add-chore="1"/, 'the chores view re-rendered in edit mode');
});

test('chores overlay edit mode: a FAILED Delete shows a toast and does NOT run the success refresh', async () => {
  // detect-don't-swallow: when the DELETE fails, confirmDelete surfaces the reason
  // as a toast and RETURNS before refreshChoresAfterEdit — so the chore stays on
  // screen instead of vanishing as if it were removed. The load-bearing assertion
  // is that the refresh's poll() (a GET /api/hub) never fired: a "chore still
  // listed" check alone is a false safety net here, because the harness has no
  // /api/hub route, so poll() no-ops and the markup is unchanged whether or not
  // the refresh ran. Counting /api/hub hits after the failed DELETE is the real
  // signal — mirrors how the submitChore-failure test asserts a post-failure
  // side-effect rather than trusting unchanged markup.
  const { document, sandbox, choresFull, tap, tapConfirm } = mountChoresFull(SAMPLE_PEOPLE);
  const modal = document.getElementById('confirm-modal');
  modal.classList.add('hidden');
  let hubPolls = 0;   // GET /api/hub fires only from poll(), i.e. from a refresh
  sandbox.fetch = async (url, opts) => {
    if (typeof url === 'string' && url.startsWith('/api/hub')) hubPolls += 1;
    if (/\/api\/admin\/chores\/\d+$/.test(url) && opts && opts.method === 'DELETE') {
      return failResp(500, 'Delete failed (test)');
    }
    throw new Error('offline in test');
  };
  tap('[data-chedit="1"]');
  tap('[data-del-chore="10"]');
  tapConfirm(['[data-confirm-del]', '.confirm-modal', '.confirm-card', '.confirm-del']);
  await flush();                       // confirmDelete awaits the DELETE (rejects)

  assert.match(document.getElementById('toast').textContent, /Delete failed/,
    'the delete failure surfaces as a toast');
  // the real contract: the failure path returned BEFORE refreshChoresAfterEdit,
  // so its poll() never ran. If confirmDelete swallowed and fell through to the
  // refresh, this count would be 1 and the test would fail.
  assert.equal(hubPolls, 0, 'no success refresh ran after the failed delete (poll never fired)');
  // and the chore is still on screen (the view was never re-rendered to drop it)
  assert.match(choresFull.innerHTML, /data-edit-chore="10"/, 'the chore is still on screen');
});

test('chores overlay: navigating off today clears edit mode (no silent resume beside save controls)', () => {
  const { tap, read } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  assert.equal(read('choreState.editing'), true);
  tap('[data-chnav="prev"]');          // leave today
  assert.equal(read('choreState.editing'), false, 'edit mode is cleared when leaving today');
});

test('chores overlay: no footer link to the retired admin page (all management is inline)', () => {
  const { choresFull, tap } = mountChoresFull(SAMPLE_PEOPLE);
  // admin.html was retired 2026-08-15 — the "Manage on the admin page" footer is
  // gone from BOTH modes; the Edit button + inline People section replace it.
  assert.ok(!choresFull.querySelector('.manage-admin-link'), 'no admin-page link in view mode');
  assert.ok(!choresFull.innerHTML.includes('admin.html'), 'no /admin.html reference in view mode');
  tap('[data-chedit="1"]');
  assert.ok(!choresFull.querySelector('.manage-admin-link'), 'no admin-page link in edit mode');
  assert.ok(!choresFull.innerHTML.includes('admin.html'), 'no /admin.html reference in edit mode');
});

test('renderPeople: the empty-people state points at Chores → Edit, not the retired admin page', () => {
  const { document, sandbox } = newHub();
  sandbox.renderPeople({ people: [] });
  const html = document.getElementById('people').innerHTML;
  // With no household yet, the wall's only on-screen instruction for adding
  // people must route to the live path (Chores → Edit), never the dead
  // /admin.html the retirement removed.
  assert.match(html, /empty-hub/, 'the empty-people tile rendered');
  assert.match(html, /tap Chores, then Edit/, 'directs the user to the chores overlay');
  assert.match(html, /<button[^>]*data-overlay="chores"/, 'and the button it names is there');
  assert.match(html, /Edit/, 'and to its Edit mode, where people are added');
  assert.ok(!html.includes('admin.html'), 'no reference to the retired admin page');
});

// --- inline people admin on the Chores page (edit mode) ------------------

// Enter edit mode and let ensurePeopleThenRerender's /api/admin/state fetch
// resolve + repaint, so the people-editor section is present in the DOM.
async function enterEditWithPeople(ctx) {
  ctx.tap('[data-chedit="1"]');
  await flush();               // ensurePeopleThenRerender fetch + re-render
}

// hub.js's showToast creates #toast on <body> and writes the message as
// textContent (see the showToast test above).
const readToast = (ctx) => {
  const el = ctx.document.getElementById('toast');
  return el ? el.textContent : '';
};

test('people admin: edit mode renders a People section with a row + controls per person', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  assert.ok(!ctx.choresFull.innerHTML.includes('padmin'), 'no people editor in view mode');
  await enterEditWithPeople(ctx);
  const html = ctx.choresFull.innerHTML;
  assert.match(html, /class="padmin page-glass"/, 'the people section rendered');
  assert.match(html, /Sam Rivera/);
  assert.match(html, /Alex Kim/);
  // per-person controls + the add-person affordance
  assert.ok(ctx.choresFull.querySelector('[data-pedit="1"]'), 'Edit control');
  assert.ok(ctx.choresFull.querySelector('[data-ptoggle="1"]'), 'Deactivate control');
  assert.ok(ctx.choresFull.querySelector('[data-pdel="1"]'), 'Delete control');
  assert.ok(ctx.choresFull.querySelector('[data-padd="1"]'), 'Add person control');
});

test('people admin: tapping "Add person" opens the shared person form; submit POSTs {name,color}', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-padd="1"]');
  const editor = ctx.registry['chore-editor'];
  assert.ok(editor.querySelector('[data-pname]'), 'the person name field opened in the modal');
  assert.ok(!ctx.registry['chore-modal'].classList.contains('hidden'), 'the modal is shown');
  // fill the name and submit (color defaults to the first swatch)
  editor.querySelector('[data-pname]').value = 'Jordan';
  editor.querySelector('[data-psubmit]').onclick();
  await flush();
  const post = ctx.adminPeopleCalls.find((c) => c.method === 'POST');
  assert.ok(post, 'a POST /api/admin/people fired');
  assert.equal(post.url, '/api/admin/people');
  assert.equal(post.body.name, 'Jordan');
  assert.match(post.body.color, /^#[0-9A-Fa-f]{6}$/, 'a palette color was sent');
});

test('people admin: tapping Edit seeds the form and saves via PATCH', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="1"]');
  const editor = ctx.registry['chore-editor'];
  assert.equal(editor.querySelector('[data-pname]').value, 'Sam Rivera', 'seeded with the name');
  editor.querySelector('[data-pname]').value = 'Samuel';
  editor.querySelector('[data-psubmit]').onclick();
  await flush();
  const patch = ctx.adminPeopleCalls.find((c) => c.method === 'PATCH');
  assert.ok(!('birthday' in patch.body), 'untouched, so not sent: another screen may have added one');
  assert.ok(patch, 'a PATCH fired');
  assert.equal(patch.url, '/api/admin/people/1');
  assert.equal(patch.body.name, 'Samuel');
});

// The iCloud chore-list mapping is a live PATCH on the picker's change, separate
// from the name/color Save. Drive it end to end: open a person's editor, change
// the list, and assert the right body reached /api/admin/people/{id} — including
// the "— none —" null-clear.
// A FRESH admin state per call: onListChange mutates the cached person's
// reminder_list_id in place (choreAdminPeople is this .people array), so a
// shared object would leak a mapping change from one test into the next.
const adminWithLists = () => ({
  people: [
    { id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: 1, reminder_list_id: 'caldav:sam' },
    { id: 2, name: 'Alex Kim', color: '#8AE0AD', active: 1, reminder_list_id: null },
  ],
  chores: SAMPLE_ADMIN.chores,
  reminder_lists: [{ id: 'caldav:sam', name: 'Sam’s chores' }, { id: 'caldav:home', name: 'Home' }],
});

test('people admin: mapping a person to an iCloud list PATCHes reminder_list_id', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminWithLists());
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="2"]');                 // Alex, currently unmapped
  const editor = ctx.registry['chore-editor'];
  const sel = editor.querySelector('[data-plist]');
  assert.ok(sel, 'the iCloud-list picker rendered in edit mode');
  assert.match(editor.innerHTML, /caldav:home/, 'the available lists populate the options');
  sel.value = 'caldav:home';
  await sel.onchange();
  const patch = ctx.adminPeopleCalls.find((c) => c.url === '/api/admin/people/2' && c.method === 'PATCH');
  assert.ok(patch, 'a PATCH fired for the mapped person');
  assert.equal(patch.body.reminder_list_id, 'caldav:home');
});

test('people admin: choosing "— none —" clears the mapping to null', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminWithLists());
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="1"]');                 // Sam, mapped to caldav:sam
  const editor = ctx.registry['chore-editor'];
  const sel = editor.querySelector('[data-plist]');
  sel.value = '';                              // the "— none —" option
  await sel.onchange();
  const patch = ctx.adminPeopleCalls.find((c) => c.url === '/api/admin/people/1' && c.method === 'PATCH');
  assert.ok(patch, 'a PATCH fired');
  assert.equal(patch.body.reminder_list_id, null, 'null-clears the mapping');
});

test('people admin: a mapped person shows the "iCloud ✓" badge in the list', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminWithLists());
  await enterEditWithPeople(ctx);
  const row1 = ctx.choresFull.querySelector('[data-padmin="1"]');   // Sam (mapped)
  const row2 = ctx.choresFull.querySelector('[data-padmin="2"]');   // Alex (unmapped)
  assert.ok(row1.querySelector('.padmin-badge'), 'the mapped person is badged');
  assert.equal(row2.querySelector('.padmin-badge'), null, 'the unmapped person is not');
});

test('people admin: a person whose iCloud list is gone is badged "list gone", not "iCloud ✓"', async () => {
  const admin = adminWithLists();
  admin.reminder_lists = [{ id: 'caldav:home', name: 'Home' }];   // Sam's list is gone
  admin.people[0].list_gone = true;                               // and the server says so
  const ctx = mountChoresFull(SAMPLE_PEOPLE, admin);
  await enterEditWithPeople(ctx);
  const row = ctx.choresFull.querySelector('[data-padmin="1"]');
  assert.ok(row.querySelector('.padmin-badge-warn'), 'badged as a warning');
  // parsed children keep no markup of their own; read Sam's row off the host
  const html = ctx.choresFull.innerHTML;
  const samRow = html.slice(html.indexOf('data-padmin="1"'), html.indexOf('data-padmin="2"'));
  assert.match(samRow, />iCloud list gone</);
  assert.doesNotMatch(samRow, /iCloud ✓/);
});

test('people admin: every iCloud list gone still badges "list gone" and the editor says so', async () => {
  const admin = adminWithLists();
  admin.reminder_lists = [];                   // iCloud connected, but every list is gone
  admin.people[0].list_gone = true;
  const ctx = mountChoresFull(SAMPLE_PEOPLE, admin);
  await enterEditWithPeople(ctx);
  const html = ctx.choresFull.innerHTML;
  const samRow = html.slice(html.indexOf('data-padmin="1"'), html.indexOf('data-padmin="2"'));
  assert.match(samRow, />iCloud list gone</);
  assert.doesNotMatch(samRow, /iCloud ✓/);
  ctx.tap('[data-pedit="1"]');
  const editor = ctx.registry['chore-editor'];
  assert.ok(editor.querySelector('[data-plist-gone]'), 'the editor says the list is gone');
  assert.equal(editor.querySelector('[data-plist-empty]'), null, 'not "connect iCloud"');
});

test('people admin: picking a new list for a person whose list is gone clears "list gone" everywhere', async () => {
  const admin = adminWithLists();
  admin.reminder_lists = [{ id: 'caldav:home', name: 'Home' }];   // Sam's list is gone
  admin.people[0].list_gone = true;
  const ctx = mountChoresFull(SAMPLE_PEOPLE, admin);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="1"]');
  const sel = ctx.registry['chore-editor'].querySelector('[data-plist]');
  sel.value = 'caldav:home';
  await sel.onchange();
  const patch = ctx.adminPeopleCalls.find((c) => c.url === '/api/admin/people/1' && c.method === 'PATCH');
  assert.equal(patch.body.reminder_list_id, 'caldav:home', 'the new list was saved');
  const html = ctx.choresFull.innerHTML;
  const samRow = html.slice(html.indexOf('data-padmin="1"'), html.indexOf('data-padmin="2"'));
  assert.match(samRow, /iCloud ✓/, 'the badge is back to a tick');
  assert.doesNotMatch(samRow, /iCloud list gone/);
  ctx.tap('[data-pedit="1"]');                 // reopen the editor
  assert.equal(ctx.registry['chore-editor'].querySelector('[data-plist-gone]'), null,
    'the reopened editor no longer says the list is gone');
});

test('people admin: a mapped person the server calls fine keeps "iCloud ✓" even if the list is not in the array', async () => {
  const admin = adminWithLists();
  admin.reminder_lists = [{ id: 'caldav:home', name: 'Home' }];
  admin.people[0].list_gone = false;
  const ctx = mountChoresFull(SAMPLE_PEOPLE, admin);
  await enterEditWithPeople(ctx);
  const html = ctx.choresFull.innerHTML;
  const samRow = html.slice(html.indexOf('data-padmin="1"'), html.indexOf('data-padmin="2"'));
  assert.match(samRow, /iCloud ✓/);
});

test('people admin: with no iCloud lists, the editor shows a connect hint, not a dead dropdown', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);   // SAMPLE_ADMIN has no reminder_lists
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pedit="1"]');
  const editor = ctx.registry['chore-editor'];
  assert.equal(editor.querySelector('[data-plist]'), null, 'no dropdown when there are no lists');
  assert.ok(editor.querySelector('[data-plist-empty]'), 'the connect-iCloud hint is shown instead');
});

test('people admin: Deactivate PATCHes the active flag off', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-ptoggle="1"]');
  await flush();
  const patch = ctx.adminPeopleCalls.find((c) => c.url === '/api/admin/people/1' && c.method === 'PATCH');
  assert.ok(patch, 'a PATCH fired');
  assert.equal(patch.body.active, 0, 'toggles active off (Sam starts active)');
});

test('people admin: Delete shows a person confirm (not the chore copy) and fires DELETE only on confirm', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-pdel="1"]');
  const modal = ctx.document.getElementById('confirm-modal');
  assert.ok(!modal.classList.contains('hidden'), 'the confirm is shown');
  assert.match(ctx.document.getElementById('confirm-msg').textContent, /Sam Rivera/, 'names the person');
  assert.match(ctx.document.getElementById('confirm-sub').textContent, /Removed for good/, 'blunt hard-delete warning');
  assert.equal(ctx.adminPeopleCalls.length, 0, 'no DELETE before confirming');
  // confirm
  ctx.tapConfirm(['[data-confirm-del]']);
  await flush();
  const del = ctx.adminPeopleCalls.find((c) => c.method === 'DELETE');
  assert.ok(del, 'a DELETE fired on confirm');
  assert.equal(del.url, '/api/admin/people/1');
});

test('people admin: a FAILED /api/admin/state keeps the cards and shows a visible note (not a silent blank)', async () => {
  // fetch fails for admin/state; the cards still paint and the section explains
  // itself rather than vanishing silently
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  ctx.sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') return failResp(500, 'Disk full (test)');
    throw new Error('offline in test');
  };
  await enterEditWithPeople(ctx);
  assert.match(ctx.choresFull.innerHTML, /Feed cat/, 'chore cards still present');
  assert.ok(!ctx.choresFull.innerHTML.includes('class="padmin'), 'no people editor on fetch failure');
  assert.match(ctx.choresFull.innerHTML, /class="cal-empty page-glass">couldn.t load people/i, 'a visible note explains the failure');
});

test('the chores page puts its lone lines on glass: nobody yet, and a day that did not load', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  const run = (code) => vm.runInContext(code, ctx.sandbox);
  run("data_date = '2026-08-14'; choreState.day = data_date; choreState.editing = false;");
  await ctx.sandbox.renderChoresFull([]);
  assert.match(ctx.choresFull.innerHTML, /<div class="cal-empty page-glass">no people yet</);
  ctx.sandbox.fetch = async () => { throw new Error('offline in test'); };
  run("choreState.day = '2026-08-13';");
  await ctx.sandbox.renderChoresFull(null);
  assert.match(ctx.choresFull.innerHTML, /<div class="cal-empty page-glass">couldn.t load that day/);
});

test('people admin: a FAILED add save shows the error inline and keeps the editor open', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-padd="1"]');
  const editor = ctx.registry['chore-editor'];
  // make the write fail (state still loads so the editor can open)
  ctx.sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') return okResp({ people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores });
    if (url === '/api/admin/people') return failResp(422, 'name must be 1–30 characters');
    throw new Error('offline in test');
  };
  editor.querySelector('[data-pname]').value = '';
  editor.querySelector('[data-psubmit]').onclick();
  await flush();
  assert.ok(!ctx.registry['chore-modal'].classList.contains('hidden'), 'editor stays open on failure');
  const err = editor.querySelector('[data-perror]');
  assert.ok(!err.classList.contains('hidden'), 'the inline error is shown');
  assert.match(err.textContent, /name must be/, 'it carries the server detail');
});

test('people admin: a FAILED Deactivate shows a toast and does not refresh', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  let polls = 0;
  ctx.sandbox.fetch = async (url, opts) => {
    if (/\/api\/hub/.test(url)) { polls++; throw new Error('offline'); }
    if (/\/api\/admin\/people\/\d+$/.test(url) && opts && opts.method === 'PATCH') {
      return failResp(500, 'Disk full (test)');
    }
    throw new Error('offline in test');
  };
  ctx.tap('[data-ptoggle="1"]');
  await flush();
  assert.match(readToast(ctx), /disk full/i, 'a toast surfaces the failure reason');
  assert.equal(polls, 0, 'no refresh poll ran after the failed write');
});

test('people admin: a FAILED person Delete shows a toast and runs no refresh', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  let polls = 0;
  ctx.sandbox.fetch = async (url, opts) => {
    if (/\/api\/hub/.test(url)) { polls++; throw new Error('offline'); }
    if (/\/api\/admin\/people\/\d+$/.test(url) && opts && opts.method === 'DELETE') {
      return failResp(500, 'Disk full (test)');
    }
    throw new Error('offline in test');
  };
  ctx.tap('[data-pdel="1"]');
  ctx.tapConfirm(['[data-confirm-del]']);
  await flush();
  assert.match(readToast(ctx), /disk full/i, 'a toast surfaces the failure reason');
  assert.equal(polls, 0, 'no refresh poll ran after the failed delete');
});

test('people admin: an inactive person shows Activate + .inactive and reactivates (PATCH active:1)', async () => {
  const adminState = {
    people: [{ id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: 0 }],
    chores: [],
  };
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminState);
  await enterEditWithPeople(ctx);
  const row = ctx.choresFull.querySelector('[data-padmin="1"]');
  assert.ok(row.classList.contains('inactive'), 'inactive row carries .inactive');
  assert.match(ctx.choresFull.innerHTML, /Activate/, 'shows the Activate label');
  ctx.tap('[data-ptoggle="1"]');
  await flush();
  const patch = ctx.adminPeopleCalls.find((c) => c.method === 'PATCH');
  assert.equal(patch.body.active, 1, 'reactivates (active 0 -> 1)');
});

test('people admin: a rename invalidates the cache so the re-render shows fresh data', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  // install the stub BEFORE entering edit, so call #1 is the edit-mode load and
  // call #2 is the post-mutation re-fetch (proving the cache was invalidated).
  let stateCalls = 0;
  ctx.sandbox.fetch = async (url, opts) => {
    if (url === '/api/admin/state') {
      stateCalls++;
      const name = stateCalls === 1 ? 'Sam Rivera' : 'Samuel';
      return okResp({ people: [{ id: 1, name, color: '#5BC9F0', active: 1 }], chores: [] });
    }
    if (/\/api\/admin\/people\/\d+$/.test(url) && opts && opts.method === 'PATCH') return okResp({ id: 1 });
    if (/\/api\/hub/.test(url)) throw new Error('offline');   // poll takes offline
    throw new Error('offline in test');
  };
  await enterEditWithPeople(ctx);
  assert.equal(stateCalls, 1, 'edit mode loaded the people once');
  ctx.tap('[data-pedit="1"]');
  const editor = ctx.registry['chore-editor'];
  assert.equal(editor.querySelector('[data-pname]').value, 'Sam Rivera', 'seeded from the first load');
  editor.querySelector('[data-pname]').value = 'Samuel';
  editor.querySelector('[data-psubmit]').onclick();
  await flush(); await flush();   // submit -> refreshPeopleAdmin -> re-fetch -> re-render
  assert.ok(stateCalls >= 2, 'the cache was invalidated and re-fetched');
  assert.match(ctx.choresFull.innerHTML, /Samuel/, 'the re-render shows the fresh name');
});

// --- away controls on the Chores page (edit mode) -------------------------

test('people admin: no open period shows "Going away"; tapping it reveals the sub-form', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  assert.ok(ctx.choresFull.querySelector('[data-paway="1"]'), '"Going away" control for Sam');
  assert.ok(!ctx.choresFull.querySelector('[data-pback]'), 'no "I\'m back" control — nobody is away');
  assert.ok(!ctx.choresFull.querySelector('[data-paway-backup="1"]'), 'sub-form starts closed');
  ctx.tap('[data-paway="1"]');
  assert.ok(ctx.choresFull.querySelector('[data-paway-backup="1"]'), 'backup select revealed');
  assert.ok(ctx.choresFull.querySelector('[data-paway-start="1"]'), 'start date revealed');
  assert.ok(ctx.choresFull.querySelector('[data-paway-submit="1"]'), 'Confirm control revealed');
});

test('people admin: Confirm on the away sub-form POSTs {person_id, backup_person_id, start_date}', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-paway="1"]');
  ctx.choresFull.querySelector('[data-paway-backup="1"]').value = '2';
  ctx.choresFull.querySelector('[data-paway-start="1"]').value = '2026-08-20';
  ctx.tap('[data-paway-submit="1"]');
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.method === 'POST' && c.url === '/api/admin/away');
  assert.ok(post, 'POST /api/admin/away fired');
  assert.deepEqual(post.body, { person_id: 1, backup_person_id: 2, start_date: '2026-08-20' });
});

test('people admin: Confirm with no backup/date picked sends just {person_id}', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-paway="1"]');
  ctx.choresFull.querySelector('[data-paway-start="1"]').value = '';   // clear the default
  ctx.tap('[data-paway-submit="1"]');
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.method === 'POST' && c.url === '/api/admin/away');
  assert.deepEqual(post.body, { person_id: 1 }, 'no optional fields sent when left blank');
});

test('people admin: an open period shows "I\'m back" instead, and the away-now roster names them', async () => {
  const adminState = {
    people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores,
    away_periods: [{ id: 55, person_id: 1, start_date: '2026-08-10', end_date: null, backup_person_id: 2 }],
  };
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminState);
  await enterEditWithPeople(ctx);
  assert.ok(!ctx.choresFull.querySelector('[data-paway="1"]'), 'no "Going away" while already away');
  assert.ok(ctx.choresFull.querySelector('[data-pback="55"]'), '"I\'m back" carries the period id');
  assert.match(ctx.choresFull.innerHTML, /Away now/, 'the away-now roster renders');
  assert.match(ctx.choresFull.innerHTML, /Sam Rivera/, 'names who is away');
  assert.match(ctx.choresFull.innerHTML, /Alex Kim/, 'names the backup');
  ctx.tap('[data-pback="55"]');
  await flush();
  const back = ctx.adminAwayCalls.find((c) => c.method === 'POST' && c.url === '/api/admin/away/55/back');
  assert.ok(back, 'POST /api/admin/away/55/back fired');
});

test('people admin: the backup picker offers only people who can actually cover', async () => {
  // I6: an inactive person, or one who is away themselves, silently paused
  // every covered chore at resolve time — and the server now 422s the write.
  // Keep them out of the picker entirely.
  const adminState = {
    people: [
      { id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: 1 },
      { id: 2, name: 'Alex Kim', color: '#8AE0AD', active: 1 },
      { id: 3, name: 'Gone Kid', color: '#E39A2A', active: 0 },
      { id: 4, name: 'Also Away', color: '#C39BEA', active: 1 },
    ],
    chores: SAMPLE_ADMIN.chores,
    away_periods: [
      { id: 70, person_id: 4, start_date: '2026-08-10', end_date: null, backup_person_id: null },
      { id: 71, person_id: 2, start_date: '2026-08-01', end_date: '2026-08-05', backup_person_id: null },
    ],
  };
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminState);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-paway="1"]');
  // read the <select>'s own markup out of the rendered HTML (the whole card
  // naturally names everyone, so only the options can be asserted on)
  const opts = ctx.choresFull.innerHTML
    .match(/<select[^>]*data-paway-backup="1"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(opts, /value=""[^>]*>No backup/, 'no-backup stays the default');
  assert.match(opts, /Alex Kim/, 'an active, home person is offered (a CLOSED period is fine)');
  assert.ok(!opts.includes('Gone Kid'), 'an inactive person is not offered');
  assert.ok(!opts.includes('Also Away'), 'someone away themselves is not offered');
  assert.ok(!opts.includes('Sam Rivera'), 'never yourself');
  // and the away button itself only shows for active people
  assert.ok(!ctx.choresFull.querySelector('[data-paway="3"]'),
    'no "Going away" on an inactive person (Pause everyone skips them too)');
  assert.ok(ctx.choresFull.querySelector('[data-pback="70"]'),
    'an OPEN period keeps its "I\'m back" control so it can always be closed');
});

// --- trips: the ✈ Trip button, banner and sheet ------------------------------

const TRIP_PEOPLE = [
  { person: { id: 1, name: 'Sam Rivera', color: '#5BC9F0' }, chores: [], streak: 0, week: [], total: 0, done_count: 0 },
  { person: { id: 2, name: 'Alex Kim', color: '#8AE0AD' }, chores: [], streak: 0, week: [], total: 0, done_count: 0 },
];

function mountTrips(trips, tripsOk = true) {
  const ctx = mountChoresFull(TRIP_PEOPLE);
  ctx.sandbox._trips = trips;
  ctx.sandbox._tripsOk = tripsOk;
  ctx.read('hubData = { people: _people, trips: _trips, trips_ok: _tripsOk };');
  ctx.sandbox.renderChoresFull(TRIP_PEOPLE);
  return ctx;
}

const tripEditor = (ctx) => ctx.registry['chore-editor'];
const tapIn = (root, sel) => {
  const node = root.querySelector(sel);
  assert.ok(node, `a node matching ${sel} exists in the sheet`);
  node.closest = (s) => (selectorMatches(node, s) ? node : null);
  return node;
};

test('trips: the chores view shows a ✈ Trip button on today, none on a browsed day', async () => {
  const ctx = mountTrips([]);
  assert.ok(ctx.choresFull.querySelector('[data-trip-open]'), 'Trip button on today');
  assert.ok(!ctx.choresFull.innerHTML.includes('trip-banner'), 'no banner without a trip');
});

test('trips: a running trip shows its back day, who, Back early and Edit', async () => {
  const ctx = mountTrips([{ ids: [6, 7], person_ids: [1, 2], start_date: '2026-08-14',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  const html = ctx.choresFull.innerHTML;
  assert.match(html, /Away, chores resume Thu Aug 20/, 'back day is the day after the last away day');
  assert.match(html, /Everyone/, 'every person on the wall reads as Everyone');
  assert.ok(ctx.choresFull.querySelector('[data-trip-end="6,7"]'), 'Back early carries the ids');
  assert.ok(ctx.choresFull.querySelector('[data-trip-edit="6,7"]'), 'Edit carries the ids');
  ctx.tap('[data-trip-end="6,7"]');
  await flush();
  const end = ctx.adminAwayCalls.find((c) => c.url === '/api/trip/end');
  assert.deepEqual(end.body, { ids: [6, 7] }, 'Back early POSTs exactly the trip drawn');
});

test('trips: a planned trip offers Cancel trip; an open-ended one says no back day', async () => {
  const ctx = mountTrips([
    { ids: [8], person_ids: [1], start_date: '2026-08-14', end_date: null, backup_person_id: null, state: 'now' },
    { ids: [9], person_ids: [2], start_date: '2026-09-01', end_date: '2026-09-04', backup_person_id: 1, state: 'planned' },
  ]);
  const html = ctx.choresFull.innerHTML;
  assert.match(html, /Away, no back day set/);
  assert.match(html, /Trip Tue Sep 1, chores resume Sat Sep 5/);
  assert.match(html, /Cancel trip/);
  assert.match(html, /Alex Kim/, 'a one-person trip names them');
});

test('trips: trips_ok false shows a note instead of hiding a trip', async () => {
  const ctx = mountTrips([], false);
  assert.match(ctx.choresFull.innerHTML, /trip status unavailable/);
});

test('trips: the sheet starts with everyone going from today and needs a back day', async () => {
  const ctx = mountTrips([]);
  ctx.tap('[data-trip-open]');
  const ed = tripEditor(ctx);
  assert.match(ed.innerHTML, /Going out of town/);
  assert.equal(ed.querySelector('[data-trip-start]').value, '2026-08-14');
  assert.equal(ed.querySelectorAll('[data-trip-person]').length, 2);
  assert.ok(!ed.querySelector('[data-trip-people]').innerHTML.includes('aria-pressed="false"'),
    'everyone starts ticked');
  // everyone going: nobody is left to be a backup
  assert.ok(ed.querySelector('[data-trip-backup-field]').classList.contains('hidden'));
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  assert.match(ed.querySelector('[data-trip-error]').textContent, /resume/i);
  assert.ok(!ctx.adminAwayCalls.some((c) => c.url === '/api/trip'), 'nothing sent without a back day');
  ed.querySelector('[data-trip-back]').value = '2026-08-18';
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.url === '/api/trip');
  assert.deepEqual(post.body, { person_ids: [1, 2], start_date: '2026-08-14', end_date: '2026-08-17', backup_person_id: null },
    'the back day is sent as the last away day');
});

test('trips: a new trip leaves anyone already away unticked', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [2], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  ctx.tap('[data-trip-open]');
  const chips = tripEditor(ctx).querySelector('[data-trip-people]').innerHTML;
  assert.match(chips, /data-trip-person="1"\s+aria-pressed="true"/, 'Sam is home: ticked');
  assert.match(chips, /data-trip-person="2"\s+aria-pressed="false"/, 'Alex is away: not ticked');
});

test('trips: taking someone off the trip offers them as the backup', async () => {
  const ctx = mountTrips([]);
  ctx.tap('[data-trip-open]');
  const ed = tripEditor(ctx);
  const alex = tapIn(ed, '[data-trip-person="2"]');
  ed.querySelector('[data-trip-people]').onclick({ target: alex });
  assert.ok(!ed.querySelector('[data-trip-backup-field]').classList.contains('hidden'));
  assert.match(ed.querySelector('[data-trip-backup]').innerHTML, /Alex Kim/);
  assert.ok(!ed.querySelector('[data-trip-backup]').innerHTML.includes('Sam Rivera'),
    'someone going is never their own backup');
});

test('trips: Edit opens the sheet seeded from the trip and saves with its ids', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [1], start_date: '2026-08-14',
    end_date: '2026-08-19', backup_person_id: 2, state: 'now' }]);
  ctx.tap('[data-trip-edit="6"]');
  const ed = tripEditor(ctx);
  assert.match(ed.innerHTML, /Edit trip/);
  assert.equal(ed.querySelector('[data-trip-back]').value, '2026-08-20');
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.url === '/api/trip');
  assert.deepEqual(post.body, { person_ids: [1], start_date: '2026-08-14',
    end_date: '2026-08-19', backup_person_id: 2, ids: [6] });
});

test('trips: a refused save keeps the sheet open with the reason', async () => {
  const ctx = mountTrips([]);
  ctx.tap('[data-trip-open]');
  const ed = tripEditor(ctx);
  ctx.sandbox.fetch = async (url) => {
    if (url === '/api/trip') return failResp(409, 'Alex Kim is already away then');
    throw new Error('offline in test');
  };
  ed.querySelector('[data-trip-back]').value = '2026-08-18';
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  assert.match(ed.querySelector('[data-trip-error]').textContent, /already away/);
  assert.ok(!ctx.registry['chore-modal'].classList.contains('hidden'), 'sheet still open');
});

test('trips: a FAILED Back early shows a toast', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [1], start_date: '2026-08-14',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  ctx.sandbox.fetch = async (url) => {
    if (url === '/api/trip/end') return failResp(500, 'Disk full (test)');
    throw new Error('offline in test');
  };
  ctx.tap('[data-trip-end="6"]');
  await flush();
  assert.match(readToast(ctx), /disk full/i);
});

test('trips: a browsed day shows no Trip button and no banner', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [1], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  ctx.read('choreState.day = "2026-08-13";');
  ctx.sandbox.fetch = async (url) => {
    if (/\/api\/chores\/day\?date=2026-08-13/.test(url)) {
      return { ok: true, status: 200, json: async () => ({ date: '2026-08-13', people: TRIP_PEOPLE, away_ok: true }) };
    }
    throw new Error('offline in test');
  };
  await ctx.sandbox.renderChoresFull();
  assert.ok(!ctx.choresFull.querySelector('[data-trip-open]'), 'no Trip button on another day');
  assert.ok(!ctx.choresFull.innerHTML.includes('trip-banner'), 'no banner on another day');
});

test('trips: the wall card header carries the Trip button beside the title, and a tap opens the sheet', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [1], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  const people = new FakeEl(ctx.registry);
  people._id = 'people';
  ctx.registry.people = people;
  ctx.read('openView = null;');
  ctx.sandbox.renderPeople({ date: '2026-08-14', people: TRIP_PEOPLE,
    trips: ctx.read('hubData.trips'), trips_ok: true });
  const html = people.innerHTML;
  assert.ok(html.indexOf('data-trip-open') > -1, 'Trip button on the wall card');
  assert.ok(html.indexOf('data-trip-open') > html.indexOf('data-overlay="chores"'),
    'it sits after the title');
  assert.match(html, /Away, chores resume Thu Aug 20/, 'the banner shows on the wall card');
  // the tap must open the sheet, not the chores view
  const btn = people.querySelector('[data-trip-open]');
  btn.closest = (sel) => (selectorMatches(btn, sel) ? btn : null);
  ctx.read('globalThis.__ov = 0; openOverlay = () => { globalThis.__ov += 1; };');
  ctx.fire(btn);
  assert.equal(ctx.read('globalThis.__ov'), 0, 'no overlay opened');
  assert.ok(!ctx.registry['chore-modal'].classList.contains('hidden'), 'the trip sheet opened');
  assert.match(ctx.registry['chore-editor'].innerHTML, /Going out of town/);
});

test('trips: Edit on a trip no longer on the card toasts and refreshes', async () => {
  const ctx = mountTrips([{ ids: [6], person_ids: [1], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, state: 'now' }]);
  ctx.read('hubData.trips = [];');   // a poll dropped it after the banner was drawn
  ctx.tap('[data-trip-edit="6"]');
  await flush();
  assert.match(readToast(ctx), /That trip changed/);
});

test('trips: a good save closes the sheet and refreshes', async () => {
  const ctx = mountTrips([]);
  ctx.tap('[data-trip-open]');
  const ed = tripEditor(ctx);
  ed.querySelector('[data-trip-back]').value = '2026-08-18';
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush(); await flush();
  assert.ok(ctx.registry['chore-modal'].classList.contains('hidden'), 'sheet closed');
});

test('trips: a save with no answer says it may have saved', async () => {
  const ctx = mountTrips([]);
  ctx.tap('[data-trip-open]');
  const ed = tripEditor(ctx);
  ctx.sandbox.fetch = async () => { throw new Error('signal is aborted without reason'); };
  ed.querySelector('[data-trip-back]').value = '2026-08-18';
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush(); await flush();
  assert.match(ed.querySelector('[data-trip-error]').textContent, /may or may not have saved/);
});

test('trips: editing a trip with different backups keeps them unless changed', async () => {
  const ctx = mountTrips([{ ids: [6, 7], person_ids: [1, 2], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, backup_mixed: true, state: 'now' }]);
  ctx.tap('[data-trip-edit="6,7"]');
  const ed = tripEditor(ctx);
  assert.match(ed.querySelector('[data-trip-backup]').innerHTML, /Keep each person/);
  assert.ok(!ed.querySelector('[data-trip-backup-field]').classList.contains('hidden'));
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.url === '/api/trip');
  assert.ok(!('backup_person_id' in post.body), 'backups left alone');
});

test('trips: a traveller who has left the wall still shows in the sheet and can be unticked', async () => {
  const ctx = mountTrips([{ ids: [6, 7], person_ids: [1, 9], start_date: '2026-08-12',
    end_date: '2026-08-19', backup_person_id: null, state: 'now',
    people: [{ id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: true },
      { id: 9, name: 'Pat Old', color: '#999999', active: false }] }]);
  assert.match(ctx.choresFull.innerHTML, /Pat Old/, 'the banner names them');
  ctx.tap('[data-trip-edit="6,7"]');
  const ed = tripEditor(ctx);
  const chip = tapIn(ed, '[data-trip-person="9"]');
  ed.querySelector('[data-trip-people]').onclick({ target: chip });
  assert.ok(!ed.querySelector('[data-trip-backup]').innerHTML.includes('Pat Old'),
    'a deactivated traveller taken off the trip is not offered as a backup');
  tapIn(ed, '[data-trip-submit]').onclick();
  await flush();
  const post = ctx.adminAwayCalls.find((c) => c.url === '/api/trip');
  assert.deepEqual(post.body.person_ids, [1], 'they came off the trip');
});

test('people admin: a planned trip is listed as Planned with Cancel trip, not Away now', async () => {
  const adminState = {
    people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores,
    away_periods: [
      { id: 80, person_id: 1, start_date: '2026-09-01', end_date: '2026-09-04', backup_person_id: null },
      { id: 81, person_id: 2, start_date: '2026-08-10', end_date: '2026-08-20', backup_person_id: null },
    ],
  };
  const ctx = mountChoresFull(SAMPLE_PEOPLE, adminState);
  await enterEditWithPeople(ctx);
  const html = ctx.choresFull.innerHTML;
  assert.match(html, /Planned/);
  assert.match(html, /leaves Tue Sep 1, chores resume Sat Sep 5/);
  assert.ok(ctx.choresFull.querySelector('[data-trip-end="80"]'), 'Cancel trip on the planned one');
  assert.match(ctx.choresFull.innerHTML, /Cancel trip/, 'a one-person planned trip is cancelled whole');
  assert.ok(ctx.choresFull.querySelector('[data-pback="81"]'),
    'a DATED trip still running counts as away (I\'m back), not only open-ended ones');
  assert.ok(!ctx.choresFull.querySelector('[data-paway="2"]'), 'no second Going away while on a trip');
  assert.ok(ctx.choresFull.querySelector('[data-trip-open]'), 'Plan a trip replaces Pause everyone');
  assert.ok(!html.includes('data-paway-all'), 'Pause everyone is gone');
});

test('people admin: a FAILED away-open shows a toast and runs no refresh', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-paway="1"]');
  let polls = 0;
  ctx.sandbox.fetch = async (url) => {
    if (/\/api\/hub/.test(url)) { polls++; throw new Error('offline'); }
    if (url === '/api/admin/away') return failResp(422, 'backup cannot be the same person');
    throw new Error('offline in test');
  };
  ctx.tap('[data-paway-submit="1"]');
  await flush();
  assert.match(readToast(ctx), /backup cannot be the same person/i, 'a toast surfaces the failure reason');
  assert.equal(polls, 0, 'no refresh poll ran after the failed write');
});

test('renderChoresFull: away_ok===false shows the same degraded-state note the wall does', async () => {
  // M4/I10: /api/chores/day carries away_ok now. Without the note, a browsed
  // day rendered a genuinely-away person as present, with a full chore list
  // and nothing to say the overlay had failed.
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  ctx.read('choreState.day = "2026-08-13";');          // a browsed (fetched) day
  ctx.sandbox.fetch = async (url) => {
    if (/\/api\/chores\/day\?date=2026-08-13/.test(url)) {
      return okResp({ date: '2026-08-13', people: SAMPLE_PEOPLE, away_ok: false });
    }
    throw new Error('offline in test');
  };
  await ctx.sandbox.renderChoresFull();
  assert.match(ctx.choresFull.innerHTML, /away status unavailable/, 'the note renders');
  assert.match(ctx.choresFull.innerHTML, /Sam Rivera/, 'the cards render alongside it');
});

test('renderChoresFull: a healthy day (and today from the hub payload) shows NO note', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  ctx.read('choreState.day = "2026-08-13";');
  ctx.sandbox.fetch = async () => okResp(
    { date: '2026-08-13', people: SAMPLE_PEOPLE, away_ok: true });
  await ctx.sandbox.renderChoresFull();
  assert.doesNotMatch(ctx.choresFull.innerHTML, /away status unavailable/);
  // today paints from the prefetched hub payload, which carries the flag itself
  ctx.read('choreState.day = data_date; hubData = { people: _people, away_ok: false };');
  await ctx.sandbox.renderChoresFull(SAMPLE_PEOPLE);
  assert.match(ctx.choresFull.innerHTML, /away status unavailable/,
    "today's note comes from the hub payload it was painted from");
});

test('sectionHead: the title itself is the one button, and it opens the overlay', () => {
  const { sandbox } = newHub();
  const html = sandbox.sectionHead('Chores', { overlay: 'chores', opens: 'all chores' });
  assert.match(html, /class="shead"/);
  assert.match(html, /<span class="tick"><\/span>/);
  assert.match(html, /<h2><button class="shead-open" type="button" data-overlay="chores" aria-label="Chores, all chores">Chores<span class="shead-go" aria-hidden="true"><\/span><\/button><\/h2>/);
  assert.equal(html.match(/<button/g).length, 1, 'no second button to choose between');
  assert.ok(!html.includes('class="act"'), 'and no empty slot where it was');
});

test('sectionHead with nothing to open is a plain title, with no arrow', () => {
  const { sandbox } = newHub();
  for (const html of [sandbox.sectionHead('Plain Section'), sandbox.sectionHead('Plain Section', { overlay: 'x' }), sandbox.sectionHead('Plain Section', { opens: 'x' })]) {
    assert.match(html, /<h2>Plain Section<\/h2>/);
    assert.ok(!/<button|shead-go|class="act"/.test(html));
  }
});

test('sectionHead escapes the label, what it opens, and the overlay attribute', () => {
  const { sandbox } = newHub();
  const html = sandbox.sectionHead('A <b>"x"</b>', { overlay: 'panel:"y"', opens: 'Z<i>"' });
  assert.ok(!/<b>|<i>/.test(html), 'markup is inert');
  assert.match(html, />A &lt;b&gt;&quot;x&quot;&lt;\/b&gt;<span/);
  assert.match(html, /data-overlay="panel:&quot;y&quot;"/);
  assert.match(html, /aria-label="A &lt;b&gt;&quot;x&quot;&lt;\/b&gt;, Z&lt;i&gt;&quot;"/);
});

test('every title opens its own view', () => {
  const { document, sandbox } = newHub();
  sandbox.renderCalendar({ date: '2026-08-12', calendar: { status: { ok: true }, events: [] } });
  const opens = (html) => (html.match(/class="shead-open"[^>]*data-overlay="([^"]*)"/) || [])[1];
  assert.equal(opens(document.getElementById('cal').innerHTML), 'calendar');
  assert.equal(opens(sandbox.todoCardHtml([])), 'todos');
  assert.equal(opens(sandbox.panelHtml({ id: 'solar', label: 'Solar', url: 'http://x.invalid/', vw: 100, vh: 100 })), 'panel:solar');
});

test('a tap on a title, or on its arrow, opens that view', () => {
  const ctx = mountTrips([]);
  ctx.read('globalThis.__ov = []; openOverlay = (k) => { globalThis.__ov.push(k); };');
  for (const key of ['calendar', 'panel:weather']) {
    const btn = new FakeEl(ctx.registry);
    btn.dataset.overlay = key;
    // the arrow inside it is what a finger may land on
    ctx.fire({ closest: (sel) => (sel === '.shead-open' ? btn : null) });
  }
  assert.equal(JSON.stringify(ctx.read('globalThis.__ov')), '["calendar","panel:weather"]');
});

test('a name on today\'s card opens that person, and only there', () => {
  const { sandbox, read } = mountTrips([]);
  const p = { ...SAMPLE_PEOPLE[0] };
  const button = /<button type="button" class="person-name pname" data-overlay="person:1"[^>]*aria-label="Sam Rivera, open their day"/;
  assert.match(sandbox.personCardHtml(p, {}), button);
  assert.doesNotMatch(sandbox.personCardHtml(p, { readonly: true }), /data-overlay/, 'another day: just a name');
  assert.doesNotMatch(sandbox.personCardHtml(p, { editing: true }), /data-overlay/, 'the editor: just a name');
  assert.equal(read('personOf("person:12")'), '12');
  for (const view of ['chores', 'panel:x', null]) assert.equal(read(`personOf(${JSON.stringify(view)})`), null);
});

test('a tap anywhere on the card\'s top strip opens what its name opens', () => {
  const ctx = mountTrips([]);
  ctx.read('globalThis.__ov = []; openOverlay = (k) => { globalThis.__ov.push(k); };');
  const strip = (name) => ({ querySelector: (s) => (s === '[data-overlay]' ? name : null) });
  const tap = (head) => ctx.fire({ closest: (sel) => (sel === '.person-head' ? head : null) });
  tap(strip({ dataset: { overlay: 'person:3' } }));
  tap(strip(null));   // another day, or the editor: nothing to open
  assert.equal(JSON.stringify(ctx.read('globalThis.__ov')), '["person:3"]');
});

test('one person\'s screen: opens on them, never with chores off, and lets the celebration play', () => {
  const ctx = mountTrips([]);
  const full = new FakeEl(ctx.registry);
  full._id = 'person-full';
  ctx.registry['person-full'] = full;
  ctx.read('closeOverlay(); hubData = { date: "2026-08-14", people: _people };');
  ctx.read('openOverlay("person:1")');
  assert.equal(ctx.read('openView'), 'person:1');
  assert.match(full.innerHTML, /class="solo" data-person="1"/);
  assert.match(full.innerHTML, /<header class="solo-head page-glass">/, 'the name sits on glass');
  assert.equal(ctx.read('hasClassOn("overlay", "open") && document.body.classList.contains("look-page-open")'), true, 'it wears the look');
  assert.match(ctx.document.getElementById('overlay-content').innerHTML,
    /^<div class="overlay-panel look-page"><span class="page-trim" aria-hidden="true"><\/span><div id="person-full">/);
  ctx.read('modalShown = () => false');   // the fake page has no closed modals
  assert.equal(ctx.read('momentBlocked()'), false);
  assert.equal(ctx.read('openView = "calendar"; momentBlocked()'), true, 'any other view still holds it back');
  ctx.read('closeOverlay(); openOverlay("person:999")');
  assert.equal(ctx.read('openView'), null, 'someone who is gone opens nothing');
  assert.equal(ctx.read('hasClassOn("overlay", "open")'), false, 'and leaves no blank screen up');
  ctx.read('featureEnabled = () => false; openOverlay("person:1")');
  assert.equal(ctx.read('openView'), null, 'chores are off');
});

test('one person\'s screen follows every poll: a tick shows, a failed poll says so, nobody left goes home', async () => {
  const ctx = mountTrips([]);
  const full = new FakeEl(ctx.registry);
  full._id = 'person-full';
  ctx.registry['person-full'] = full;
  ctx.read('closeOverlay(); hubData = { date: "2026-08-14", people: _people }; hubDataAt = Date.now(); openOverlay("person:1");');
  ctx.read('for (const f of Object.keys(RENDER_STEPS)) if (f !== "renderPersonFull" && typeof globalThis[f] === "function") globalThis[f] = () => {};'
    + ' stPolled = stRefresh = nowBeat = paintConnWord = () => {};');
  const answer = async (people) => {
    ctx.sandbox._next = people;
    ctx.read('j = async () => { if (!_next) throw new Error("down"); return { date: "2026-08-14", people: _next }; };');
    await ctx.read('poll()');
  };
  const p = SAMPLE_PEOPLE[0];
  await answer([{ ...p, chores: [{ ...p.chores[0], done: true }] }]);
  assert.match(full.innerHTML, /All done today/);
  assert.equal(ctx.read('renderFailed.has("renderPersonFull")'), false);
  await answer(null);
  assert.match(full.innerHTML, /This may be out of date/);
  await answer([]);
  assert.equal(ctx.read('openView'), null);
});

test('the money that floats up uses the row in front', () => {
  const ctx = mountTrips([]);
  const got = [];
  const row = (name) => ({ querySelector: () => ({ textContent: '+30¢' }), appendChild: () => got.push(name) });
  let open = true;
  ctx.document.querySelector = (s) => (s.startsWith('#overlay-content ') ? (open ? row('screen') : null) : row('card'));
  ctx.sandbox.floatMoney(10);
  open = false;
  ctx.sandbox.floatMoney(10);
  assert.deepEqual(got, ['screen', 'card']);
});

// (The UV/AQI banding contract — color follows the number, category is a label
// — is covered by the weather-card meter tests near the WX_GOOD/WX_WARN fixtures.)

test('renderPeople: the Chores title opens all chores', () => {
  const { document, sandbox } = newHub();
  const people = [{
    person: { id: 1, name: 'Sam', color: '#5BC9F0' },
    chores: [{ id: 10, title: 'Feed cat', icon: '', rot: false, done: false }],
    streak: 0,
    week: ['done', 'done', 'miss', 'today'],
    total: 1,
    done_count: 0,
  }];
  sandbox.renderPeople({ people });

  const host = document.getElementById('people');
  const btn = host.querySelector('[data-overlay="chores"]');
  assert.ok(btn, 'a data-overlay="chores" button rendered in #people');
  assert.ok(btn.classList.contains('shead-open'), 'the title is the button');
  assert.match(host.innerHTML, /class="shead"/, 'the header uses the one section-header system');
  assert.match(host.innerHTML, /aria-label="Chores, all chores"/, 'and says what it opens');
  // The person card itself still rendered alongside the new header.
  assert.match(host.innerHTML, /Sam/);
});

test('renderPeople: away_ok===false shows an "away status unavailable" note', () => {
  const { document, sandbox } = newHub();
  const people = [{
    person: { id: 1, name: 'Sam', color: '#5BC9F0' },
    chores: [{ id: 10, title: 'Feed cat', icon: '', rot: false, done: false }],
    streak: 0, week: ['done', 'today'], total: 1, done_count: 0,
  }];
  sandbox.renderPeople({ people, away_ok: false });
  const host = document.getElementById('people');
  assert.match(host.innerHTML, /away status unavailable/,
    'a degraded-state note renders when the server flags away_ok=false');
  // the cards still render alongside the note (fail-soft, not a blank card)
  assert.match(host.innerHTML, /Sam/);
});

test('renderPeople: away_ok true/omitted shows NO note', () => {
  const { document, sandbox } = newHub();
  const people = [{
    person: { id: 1, name: 'Sam', color: '#5BC9F0' },
    chores: [], streak: 0, week: ['today'], total: 0, done_count: 0,
  }];
  sandbox.renderPeople({ people });                       // away_ok omitted
  assert.doesNotMatch(document.getElementById('people').innerHTML,
    /away status unavailable/, 'no note in the healthy case');
  sandbox.renderPeople({ people, away_ok: true });
  assert.doesNotMatch(document.getElementById('people').innerHTML,
    /away status unavailable/, 'no note when away_ok is true');
});

test('renderTodoSlot: header sits OUTSIDE the .card, the list sits INSIDE it (Task 3 re-box)', () => {
  const { document, sandbox } = newHub();
  const data = {
    todos: {
      now: [{ id: 1, title: 'Call dentist', bucket: 'now', done_at: null }],
      soon: [{ id: 2, title: 'Return the bottles', bucket: 'soon', done_at: null }],
      later: [
        { id: 3, title: 'Order dog food', bucket: 'later', done_at: null },
        { id: 4, title: 'Clean gutters', bucket: 'later', done_at: null },
      ],
    },
  };

  sandbox.renderTodoSlot(data);
  const html = document.getElementById('todo-slot').innerHTML;

  // sectionHead (the .shead header) renders BEFORE — i.e. outside — the
  // .card that boxes the rows + count chips, matching .cal-day/.person-card.
  const headIdx = html.indexOf('class="shead"');
  const cardIdx = html.indexOf('class="card todo"');
  assert.ok(headIdx >= 0, 'the shead header renders');
  assert.ok(cardIdx >= 0, 'the list renders inside a "card todo" box');
  assert.ok(headIdx < cardIdx, 'the header comes before (outside) the card');
  assert.match(html, /Call dentist/);

  // The old unboxed wrapper + plain-text counts line are gone.
  assert.doesNotMatch(html, /class="todo-card"/);
  assert.doesNotMatch(html, /class="todo-counts"/);

  // Row markup/data-attributes are BYTE-FOR-BYTE what they were before the
  // re-box — hub.js's click delegate matches `[data-todo]` and the
  // `.todo-row.done, .todo-row-full.done` combinator directly against this
  // markup, so renaming/restructuring the row itself (as opposed to just its
  // container) would silently break add/check/move.
  assert.match(html,
    /<button class="todo-row" type="button" data-todo="1" aria-label="mark done: Call dentist">/);

  // The card is a digest of Now and Soon: one labelled group per non-empty tier,
  // each head carrying that tier's OPEN count (done items excluded). The old
  // now-only + count-chip footer is gone.
  assert.match(html, />Now<span class="todo-grp-count">1</);
  assert.match(html, />Soon<span class="todo-grp-count">1</);
  assert.match(html, /Return the bottles/, 'the soon tier now shows on the card');
  assert.doesNotMatch(html, /Order dog food/, 'Later waits in the full list');
  assert.match(html.slice(0, cardIdx), /shead-chip">2 later</, 'and the header says how many');
  assert.doesNotMatch(html, /class="foot"/, 'the count-chip footer is gone');
});

test('renderTodoSlot: todos_ok===false shows a "couldn’t load" note, NOT an empty card', () => {
  const { document, sandbox } = newHub();
  // The server fell back to empty buckets on a read error and flagged it. The
  // wall must NOT render this as "nothing on the list" (which reads as "all
  // caught up") — it must say the list couldn't be loaded.
  sandbox.renderTodoSlot({ todos: { now: [], soon: [], later: [] }, todos_ok: false });
  const html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /couldn.t load the list/);
  assert.doesNotMatch(html, /nothing on the list|todo-none/i);
});

test('renderTodoSlot: a genuinely empty list (todos_ok omitted) still reads "nothing on the list"', () => {
  const { document, sandbox } = newHub();
  sandbox.renderTodoSlot({ todos: { now: [], soon: [], later: [] } });
  const html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /<b>Nothing on the list<\/b><span>open To-do to add one<\/span>/);
  assert.doesNotMatch(html, /couldn.t load the list/);
});

test('renderTodoSlot: source=iCloud but iCloud unavailable falls back to the local card', () => {
  const { document, sandbox } = newHub();
  const buckets = { overdue: [], today: [], upcoming: [], no_date: [] };
  // todo_source says iCloud, but no icloud_caldav integration (disconnected
  // out-of-band): must render the LOCAL card, not a reassuring-empty iCloud one.
  sandbox.renderTodoSlot({ todo_source: 'icloud', reminders: buckets,
    todos: { now: [], soon: [], later: [] }, integrations: [] });
  let html = document.getElementById('todo-slot').innerHTML;
  assert.doesNotMatch(html, /shead-chip/);          // no "iCloud" chip -> local card
  assert.doesNotMatch(html, /data-reminder/);

  // with iCloud available it renders the reminder surface (the iCloud chip)
  sandbox.renderTodoSlot({ todo_source: 'icloud', reminders: buckets,
    reminders_writable: true, todos: { now: [], soon: [], later: [] },
    integrations: [{ id: 'icloud_caldav', enabled: true }] });
  html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /shead-chip">iCloud/);
});

test('todosFullHtml: full-screen buckets are boxed like every other section, rows untouched', () => {
  const { sandbox } = newHub();
  vm.runInContext(
    `todoState.data = { buckets: {
       now: [{ id: 1, title: 'Call dentist', bucket: 'now', done_at: null }],
       soon: [], later: [] },
       recent_done: [] };`,
    sandbox);

  const html = sandbox.todosFullHtml();

  // Each Now/Soon/Later column is boxed (Task 3 consistency pass) via the
  // existing bare-.card padding utility.
  const sectionCount = (html.match(/class="card pad todo-section" data-bucket="(now|soon|later)"/g) || []).length;
  assert.equal(sectionCount, 3, 'three boxed bucket columns render, each a drop target');
  assert.match(html, /<div class="todo-sec-head">Now<span class="todo-sec-count">1<\/span><\/div>/);
  // an open item carries the drag grip; the move controls open on a tap
  assert.match(html, /data-todo-grip="1"/);

  // Full-row markup (the check/move/delete data-attributes attemptTodo's
  // handlers key off) is unchanged by the boxing.
  assert.match(html,
    /<button class="todo-row-main" type="button" data-todo="1" aria-label="mark done: Call dentist">/);
  assert.match(html, /data-todo-open="1"/);
});

// ---- iCloud reminders as the To-Do source -------------------------------

const REMINDERS = {
  overdue: [{ id: 'caldav:g/1', title: 'Renew tags', due: '2026-08-11', priority: 1 }],
  today: [{ id: 'caldav:g/2', title: 'Call the vet', due: '2026-08-17' }],
  upcoming: [{ id: 'caldav:g/3', title: 'Book flights', due: '2026-09-01' }],
  no_date: [{ id: 'caldav:g/4', title: 'Someday project' }],
};

test('renderTodoSlot: iCloud source renders the reminders card with a source chip, pressing rows, and count chips', () => {
  const { document, sandbox } = newHub();
  vm.runInContext("data_date = '2026-08-17';", sandbox);
  sandbox.renderTodoSlot({ todo_source: 'icloud', reminders_writable: true, reminders: REMINDERS,
    integrations: [{ id: 'icloud_caldav', enabled: true }] });
  const html = document.getElementById('todo-slot').innerHTML;

  // Header still reads "To-Do", now carrying the quiet iCloud source chip.
  assert.match(html, /<h2><button[^>]*data-overlay="todos"[^>]*>To-Do</);
  assert.match(html, /class="shead-chip">iCloud</);
  // Pressing = overdue + today; a writable row is a tap-to-complete button.
  assert.match(html, /data-reminder="caldav:g\/1"/);
  assert.match(html, /Renew tags/);
  assert.match(html, /Call the vet/);
  // Overdue row shows its date; the high-priority one gets the "!" mark.
  assert.match(html, /class="rem-due">Tue 8\/11</);
  assert.match(html, /class="rem-pri"[^>]*>!</);
  // Three counts: overdue leads (accent chip), then today, then upcoming.
  assert.match(html, /<span class="chip now">1 overdue<\/span>/);
  assert.match(html, /<span class="chip">1 today<\/span>/);
  assert.match(html, /<span class="chip">1 upcoming<\/span>/);
});

test('renderTodoSlot: iCloud read-only renders inert rows — same items, no data-reminder to tap', () => {
  const { document, sandbox } = newHub();
  vm.runInContext("data_date = '2026-08-17';", sandbox);
  sandbox.renderTodoSlot({ todo_source: 'icloud', reminders_writable: false, reminders: REMINDERS,
    integrations: [{ id: 'icloud_caldav', enabled: true }] });
  const html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /Renew tags/);                 // the information is still shown
  assert.doesNotMatch(html, /data-reminder=/);      // but nothing is tappable
});

test('renderTodoSlot: iCloud with no reminders reads "nothing on the list", not a broken card', () => {
  const { document, sandbox } = newHub();
  sandbox.renderTodoSlot({ todo_source: 'icloud', reminders_writable: true,
    reminders: { overdue: [], today: [], upcoming: [], no_date: [] },
    integrations: [{ id: 'icloud_caldav', enabled: true }] });
  const html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /<b>Nothing on the list<\/b><span>open To-do to add one<\/span>/);
  assert.match(html, /class="shead-chip">iCloud</);   // the iCloud card, not the local fallback
});

function mountRemindersFull(reminders, { writable = true, lists = [] } = {}) {
  const { document, sandbox } = newHub();
  vm.runInContext("data_date = '2026-08-17';", sandbox);
  vm.runInContext(`todoState.source = 'icloud';
    todoState.reminders = ${JSON.stringify({ buckets: reminders, configured: true, writable })};
    hubData = { reminder_lists: ${JSON.stringify(lists)} };`, sandbox);
  return { document, sandbox, html: sandbox.todosFullHtml() };
}

test('todosFullHtml (iCloud): buckets stack overdue-first, empty buckets are dropped, rows are writable', () => {
  const { html } = mountRemindersFull({
    overdue: REMINDERS.overdue, today: [], upcoming: REMINDERS.upcoming, no_date: [],
  }, { writable: true, lists: [{ id: 'caldav:g', name: 'Groceries' }] });

  // Only the non-empty buckets render, and Overdue comes before Upcoming.
  assert.match(html, /todo-sec-head">Overdue<\/div>/);
  assert.match(html, /todo-sec-head">Upcoming<\/div>/);
  assert.doesNotMatch(html, /todo-sec-head">Today<\/div>/);
  assert.doesNotMatch(html, /todo-sec-head">No date<\/div>/);
  assert.ok(html.indexOf('Overdue') < html.indexOf('Upcoming'), 'overdue leads');
  // Writable => check button + open/delete affordance.
  assert.match(html, /data-reminder="caldav:g\/1"/);
  assert.match(html, /data-reminder-open="caldav:g\/1"/);
  // Single enabled list => a naming placeholder and NO list picker.
  assert.match(html, /placeholder="Add to Groceries…"/);
  assert.doesNotMatch(html, /id="todo-list-select"/);
});

test('todosFullHtml (iCloud): more than one list adds a compact list picker defaulting to the first', () => {
  const { html } = mountRemindersFull(
    { overdue: [], today: REMINDERS.today, upcoming: [], no_date: [] },
    { writable: true, lists: [{ id: 'caldav:g', name: 'Groceries' }, { id: 'caldav:h', name: 'Home' }] });
  assert.match(html, /placeholder="Add a reminder…"/);
  assert.match(html, /id="todo-list-select"/);
  assert.match(html, /<option value="caldav:g" selected>Groceries<\/option>/);
  assert.match(html, /<option value="caldav:h">Home<\/option>/);
});

test('todosFullHtml (iCloud): read-only shows the reminders but no add form and no check controls', () => {
  const { html } = mountRemindersFull(
    { overdue: [], today: REMINDERS.today, upcoming: [], no_date: [] },
    { writable: false, lists: [{ id: 'caldav:g', name: 'Groceries' }] });
  assert.match(html, /Call the vet/);                 // information is present
  assert.doesNotMatch(html, /id="todo-add-form"/);    // no add control
  assert.doesNotMatch(html, /data-reminder=/);        // no tap-to-complete
  assert.doesNotMatch(html, /data-reminder-open=/);   // no delete affordance
});

test('todosFullHtml (iCloud): an unconfigured account points at Settings rather than faking an empty list', () => {
  const { document, sandbox } = newHub();
  vm.runInContext("todoState.source = 'icloud'; todoState.reminders = { configured: false, buckets: {} };", sandbox);
  assert.match(sandbox.todosFullHtml(), /iCloud isn’t connected\. Add it in Settings/);
});

test('toggleReminder: POSTs the id + completed flag to /api/reminders/toggle', async () => {
  const { sandbox } = newHub();
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, method: opts && opts.method, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/reminders/toggle') return okResp({ id: 'caldav:g/2', completed: true });
    throw new Error('offline in test');   // the refresh's poll/reminders GET — irrelevant here
  };
  await sandbox.toggleReminder('caldav:g/2', true);
  const post = calls.find((c) => c.url === '/api/reminders/toggle');
  assert.equal(post.method, 'POST');
  assert.deepEqual(post.body, { id: 'caldav:g/2', completed: true });
});

test('addReminder: targets the single list directly, and the picked list when there are several', async () => {
  const { document, sandbox } = newHub();
  const input = document.createElement('input'); input._id = 'todo-add-input'; input.value = 'Buy eggs';
  document.body.appendChild(input);
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/reminders/add') return okResp({ id: 'caldav:g/new', title: 'Buy eggs', due: null });
    throw new Error('offline in test');
  };

  // one list, no picker: uses it directly
  vm.runInContext("hubData = { reminder_lists: [{ id: 'caldav:g', name: 'Groceries' }] };", sandbox);
  await sandbox.addReminder();
  assert.deepEqual(calls.find((c) => c.url === '/api/reminders/add').body,
    { list_id: 'caldav:g', title: 'Buy eggs' });
  assert.equal(input.value, '', 'the input clears on success');

  // several lists + a picker: honours the selected list
  calls.length = 0; input.value = 'Fix gate';
  const sel = document.createElement('select'); sel._id = 'todo-list-select'; sel.value = 'caldav:h';
  document.body.appendChild(sel);
  vm.runInContext("hubData = { reminder_lists: [{ id: 'caldav:g', name: 'Groceries' }, { id: 'caldav:h', name: 'Home' }] };", sandbox);
  await sandbox.addReminder();
  assert.deepEqual(calls.find((c) => c.url === '/api/reminders/add').body,
    { list_id: 'caldav:h', title: 'Fix gate' });
});

test('deleteReminder: POSTs the id to /api/reminders/delete', async () => {
  const { sandbox } = newHub();
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/reminders/delete') return okResp({ id: 'caldav:g/2', deleted: true });
    throw new Error('offline in test');
  };
  await sandbox.deleteReminder('caldav:g/2');
  assert.deepEqual(calls.find((c) => c.url === '/api/reminders/delete').body, { id: 'caldav:g/2' });
});

test('a failed reminder write surfaces the right toast: read-only vs already-changed', async () => {
  const { document, sandbox } = newHub();
  sandbox.fetch = async (url) => {
    if (url === '/api/reminders/toggle') return failResp(409, 'iCloud reminders are read-only (enable two-way in settings)');
    throw new Error('offline in test');
  };
  await sandbox.toggleReminder('caldav:g/2', true);
  assert.match(document.getElementById('toast').textContent, /can’t be checked off here yet/);

  sandbox.fetch = async (url) => {
    if (url === '/api/reminders/delete') return failResp(404, 'unknown reminder');
    throw new Error('offline in test');
  };
  await sandbox.deleteReminder('caldav:g/2');
  assert.match(document.getElementById('toast').textContent, /already changed on another device/);
});

test('setTodoSource: PATCHes /api/todo-source and no-ops when the source is unchanged', async () => {
  const { sandbox } = newHub();
  vm.runInContext("hubData = { todo_source: 'local' };", sandbox);
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, method: opts && opts.method, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/todo-source') return okResp({ source: 'icloud' });
    throw new Error('offline in test');   // the follow-up poll() — caught, irrelevant here
  };
  await sandbox.setTodoSource('icloud');
  const patch = calls.find((c) => c.url === '/api/todo-source');
  assert.equal(patch.method, 'PATCH');
  assert.deepEqual(patch.body, { source: 'icloud' });

  // Tapping the already-active source writes nothing.
  calls.length = 0;
  await sandbox.setTodoSource('local');
  assert.equal(calls.length, 0, 'no PATCH when the source is unchanged');
});

// ---- reminders driven through the REAL delegated click/submit handlers ----
// The tests above call toggleReminder/addReminder/deleteReminder directly, which
// skips the optimistic .done flip, the revert-on-failure, and the submit
// routing. This harness captures hub.js's delegated listeners (same pattern as
// mountChoresFull) and taps rendered nodes so those paths run for real.
function mountReminders({ surface = 'full', writable = true, lists = [],
  reminders = REMINDERS, fetch } = {}) {
  const registry = {};
  const clickHandlers = [];
  const submitHandlers = [];
  const document = {
    getElementById: (id) => registry[id] || null,
    createElement: (tag) => new FakeEl(registry, tag),
    addEventListener: (type, fn) => {
      if (type === 'click') clickHandlers.push(fn);
      if (type === 'submit') submitHandlers.push(fn);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  SEEDED_IDS.forEach((id) => { const el = new FakeEl(registry); el._id = id; registry[id] = el; });
  document.body = new FakeEl(registry, 'body');
  // hub.js touches documentElement at load (scrollTop, data-* reads); give it one.
  document.documentElement = { scrollTop: 0, style: { setProperty() {} }, getAttribute() { return null; } };
  // The full view paints into #todos-page (not in SEEDED_IDS); the add flow reads
  // #todo-add-input by id (parsed innerHTML nodes aren't id-registered, so seed a
  // real one). Only the full surface needs these.
  if (surface === 'full') {
    const page = new FakeEl(registry); page._id = 'todos-page'; registry['todos-page'] = page;
    const inp = new FakeEl(registry, 'input'); inp._id = 'todo-add-input'; registry['todo-add-input'] = inp;
  }
  const sandbox = {
    document,
    window: { addEventListener: () => {}, innerWidth: 1280, innerHeight: 800 },
    innerWidth: 1280, innerHeight: 800,
    location: { host: 'hub.example:8138', protocol: 'http:' },
    scrollTo: () => {}, setTimeout: () => 0, setInterval: () => 0,
    clearTimeout: () => {}, clearInterval: () => {},
    fetch: fetch || (async () => { throw new Error('offline in test'); }),
  };
  vm.createContext(sandbox);
  vm.runInContext(commonSrc, sandbox);
  vm.runInContext(settingsSrc, sandbox);
  vm.runInContext(previewSrc, sandbox);
  vm.runInContext(nySrc, sandbox);
  vm.runInContext(xmasSrc, sandbox);
  vm.runInContext(farSrc, sandbox);
  vm.runInContext(picSrc, sandbox);
  vm.runInContext(camZoomSrc, sandbox);
  vm.runInContext(personSrc, sandbox);
  vm.runInContext(hubSrc, sandbox);

  const hub = {
    todo_source: 'icloud', reminders_writable: writable, reminders,
    reminder_lists: lists,
    integrations: [{ id: 'icloud_caldav', enabled: true, readonly: !writable }],
  };
  vm.runInContext(
    "data_date = '2026-08-17';"
    + ` hubData = ${JSON.stringify(hub)};`
    + " todoState.source = 'icloud';"
    + ` todoState.reminders = ${JSON.stringify({ buckets: reminders, configured: true, writable })};`
    + " openView = 'todos'; document.body.dataset.tab = 'todos';",
    sandbox);

  if (surface === 'home') sandbox.renderTodoSlot(hub);
  else sandbox.renderTodosPaint();

  const host = registry[surface === 'home' ? 'todo-slot' : 'todos-page'];
  const fireClick = (target) => clickHandlers.forEach((fn) => fn({ target }));
  const fireSubmit = (target) =>
    submitHandlers.forEach((fn) => fn({ target, preventDefault: () => {} }));
  const tap = (sel) => {
    const node = queryFirst(host._queryChildren, sel);
    assert.ok(node, `a node matching ${sel} exists to tap`);
    node.closest = (s) => (selectorMatches(node, s) ? node : null);
    fireClick(node);
    return node;
  };
  const read = (expr) => vm.runInContext(expr, sandbox);
  return { sandbox, document, registry, host, tap, fireSubmit, read };
}

test('reminder tap (home): the row flips to .done immediately and the write carries completed:true', () => {
  const calls = [];
  const { tap } = mountReminders({ surface: 'home', fetch: async (url, opts) => {
    calls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/reminders/toggle') return okResp({ id: 'caldav:g/1', completed: true });
    throw new Error('offline in test');
  } });
  const row = tap('[data-reminder]');                 // the overdue "Renew car tags" row
  assert.ok(row.classList.contains('done'), 'the tapped row is optimistically marked done');
  const post = calls.find((c) => c.url === '/api/reminders/toggle');
  assert.deepEqual(post.body, { id: 'caldav:g/1', completed: true });
});

test('reminder tap (home): a FAILED toggle reverts the optimistic .done and toasts (no strand offline)', async () => {
  const { tap, host, document } = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return failResp(500, 'boom');
    throw new Error('offline in test');   // the follow-up isn't reached — we revert and return
  } });
  const row = tap('[data-reminder]');
  assert.ok(row.classList.contains('done'), 'optimistic flip happens first');
  await flush();                                       // let toggleReminder settle
  // The home card must repaint from the UNCHANGED cache: re-query the LIVE row
  // (the optimistic flip mutated the node's classList, not the innerHTML string,
  // so a string check wouldn't catch a strand). Without the revert, this is the
  // same stranded node still carrying .done; with it, it's a fresh open row.
  const after = queryFirst(host._queryChildren, '[data-reminder]');
  assert.ok(after && !after.classList.contains('done'), 'the stranded .done is reverted');
  assert.match(document.getElementById('toast').textContent, /Couldn.t save/);
});

test('reminder open (full): tapping the body flips openId and reveals the delete affordance', () => {
  const { tap, host, read } = mountReminders({ surface: 'full',
    lists: [{ id: 'caldav:g', name: 'Groceries' }] });
  assert.doesNotMatch(host.innerHTML, /data-reminder-del=/, 'no delete button until opened');
  tap('[data-reminder-open]');
  assert.equal(read('todoState.openId'), 'caldav:g/1');
  assert.match(host.innerHTML, /data-reminder-del="caldav:g\/1"/, 'delete affordance now shown');
});

test('reminder add (full): submitting #todo-add-form in iCloud mode routes to addReminder, not addTodo', async () => {
  const calls = [];
  const { fireSubmit, registry } = mountReminders({ surface: 'full',
    lists: [{ id: 'caldav:g', name: 'Groceries' }],
    fetch: async (url, opts) => {
      calls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
      if (url === '/api/reminders/add') return okResp({ id: 'caldav:g/new', title: 'Buy milk', due: null });
      throw new Error('offline in test');
    } });
  registry['todo-add-input'].value = 'Buy milk';
  fireSubmit({ id: 'todo-add-form' });
  await flush();
  assert.ok(calls.some((c) => c.url === '/api/reminders/add'), 'routed to the reminders endpoint');
  assert.ok(!calls.some((c) => c.url === '/api/todos'), 'the local todo endpoint is never hit');
  assert.deepEqual(calls.find((c) => c.url === '/api/reminders/add').body,
    { list_id: 'caldav:g', title: 'Buy milk' });
});

test('renderTodosFull: fetches the endpoint that matches the active source', async () => {
  const { sandbox } = newHub();
  const urls = [];
  sandbox.fetch = async (url) => {
    urls.push(url);
    return okResp(url === '/api/reminders'
      ? { buckets: { overdue: [], today: [], upcoming: [], no_date: [] }, configured: true, writable: true }
      : { now: [], soon: [], later: [] });
  };
  vm.runInContext("hubData = { todo_source: 'icloud', integrations: [{ id: 'icloud_caldav', enabled: true }] };", sandbox);
  await sandbox.renderTodosFull();
  assert.ok(urls.includes('/api/reminders') && !urls.includes('/api/todos'), 'iCloud -> /api/reminders');
  urls.length = 0;
  vm.runInContext("hubData = { todo_source: 'local' };", sandbox);
  await sandbox.renderTodosFull();
  assert.ok(urls.includes('/api/todos') && !urls.includes('/api/reminders'), 'local -> /api/todos');
});

test('renderTodosFull: a failed refresh toasts only when data was already loaded (not on first load)', async () => {
  const { document, sandbox } = newHub();
  sandbox.fetch = async () => { throw new Error('down'); };
  vm.runInContext("hubData = { todo_source: 'icloud', integrations: [{ id: 'icloud_caldav', enabled: true }] }; todoState.reminders = null;", sandbox);
  await sandbox.renderTodosFull();
  assert.equal(document.getElementById('toast'), null, 'no toast on the first, empty load');
  vm.runInContext("todoState.reminders = { buckets: { overdue: [], today: [], upcoming: [], no_date: [] }, configured: true, writable: true };", sandbox);
  await sandbox.renderTodosFull();
  assert.match(document.getElementById('toast').textContent, /Couldn.t refresh/, 'a failed REFRESH surfaces');
});

test('reminders (full): zero enabled lists hides the add form AND addReminder posts nothing', async () => {
  const { host, sandbox, registry } = mountReminders({ surface: 'full', writable: true, lists: [] });
  assert.doesNotMatch(host.innerHTML, /id="todo-add-form"/, 'no add form without a target list');
  const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); return okResp({}); };
  registry['todo-add-input'].value = 'Orphan';
  await sandbox.addReminder();
  assert.equal(urls.length, 0, 'addReminder early-returns with no POST when there are no lists');
});

test('reminders (full): iCloud-supplied title and list name are escaped, never live markup', () => {
  const { host } = mountReminders({ surface: 'full', writable: true,
    lists: [{ id: 'caldav:g', name: 'Home <script>' }],
    reminders: { overdue: [], today: [{ id: 'caldav:g/x', title: 'A <b>x</b>', due: '2026-08-17' }], upcoming: [], no_date: [] } });
  assert.match(host.innerHTML, /A &lt;b&gt;x&lt;\/b&gt;/, 'title markup is escaped');
  assert.ok(!host.innerHTML.includes('<b>x</b>'), 'no live <b> tag');
  assert.match(host.innerHTML, /Add to Home &lt;script&gt;/, 'list name in the placeholder is escaped');
  assert.ok(!host.innerHTML.includes('<script>'), 'no live <script> tag');
});

test('reminderPriHtml / reminderDueHtml: the "!" is high-only, the due date is upcoming/overdue-only', () => {
  const { sandbox } = newHub();
  vm.runInContext("data_date = '2026-08-17';", sandbox);
  assert.match(sandbox.reminderPriHtml(4), /rem-pri/, 'priority 1-4 marks high');
  assert.equal(sandbox.reminderPriHtml(5), '', 'priority 5 (medium) is unmarked');
  assert.equal(sandbox.reminderPriHtml(null), '', 'no priority is unmarked');
  assert.match(sandbox.reminderDueHtml('upcoming', '2026-09-01'), /rem-due/, 'upcoming shows the date');
  assert.match(sandbox.reminderDueHtml('overdue', '2026-08-10'), /rem-due/, 'overdue shows the date');
  assert.equal(sandbox.reminderDueHtml('today', '2026-08-17'), '', 'today suppresses the redundant date');
  assert.equal(sandbox.reminderDueHtml('no_date', null), '', 'no_date has nothing to show');
});

// links is module-level `let` state in hub.js, set for real by poll() from
// /api/hub's response. A plain `sandbox.links = ...` from out here would only
// add an own property to the sandbox object — it wouldn't touch the separate
// lexical binding hub.js's functions close over (vm.createContext semantics),
// so we reassign it the same way poll() does: by running an assignment
// statement inside the context. initTiles itself is a function *declaration*,
// so unlike links it IS a real sandbox property and can be called directly.
test('initTiles prepends a Cameras header only when cameras exist', () => {
  const { document, sandbox } = newHub();
  vm.runInContext(
    "links = { cameras: [{ src: 'cam1', label: 'Front Porch', " +
    "tile: 'http://example.invalid/t', full: 'http://example.invalid/f' }] };",
    sandbox,
  );

  sandbox.initTiles();
  const html = document.getElementById('tiles').innerHTML;

  assert.ok(html.startsWith('<div class="shead">'),
    'the shared .shead section header is prepended ahead of the camera tiles');
  assert.match(html, /<h2><button[^>]*>Cameras</, 'the header names the Cameras section');
  // The Cameras title is a button that opens the
  // 2x2 grid full-screen — the wall's only entry point to the camera page.
  assert.match(html, /class="shead-open"[^>]*data-overlay="cameras-page"/,
    'the Cameras title opens the camera page');
  assert.match(html, /data-cam="cam1"/);
});

test('initTiles renders no orphan header with zero cameras', () => {
  const { document, sandbox } = newHub();
  vm.runInContext('links = { cameras: [] };', sandbox);

  sandbox.initTiles();

  assert.equal(document.getElementById('tiles').innerHTML, '',
    'no cameras configured means no "Cameras" header with nothing under it');
});

/* ------------------------------------------------- Cameras-tab 2x2 grid */

test('initCamGrid renders the camera_page cameras into #camgrid (config order, no header)', () => {
  const { document, sandbox } = newHub();
  vm.runInContext(
    "links = { camera_page: [" +
    "{ src: 'a', label: 'Drive', tile:'/t/a', full:'/f/a' }," +
    "{ src: 'b', label: 'Mail', tile:'/t/b', full:'/f/b' } ] };", sandbox);

  sandbox.initCamGrid();
  const html = document.getElementById('camgrid').innerHTML;
  // The grid IS the cameras page — no .shead section header, unlike the column.
  assert.ok(!html.includes('class="shead"'), 'grid carries no section header');
  assert.match(html, /data-cam="a"/);
  assert.match(html, /data-cam="b"/);
  // Row-major order preserved so the 2x2 fills as configured (TL, TR, BL, BR).
  assert.ok(html.indexOf('data-cam="a"') < html.indexOf('data-cam="b"'),
    'camera_page order preserved');
});

test('initCamGrid renders more than four cameras (all six, row-major)', () => {
  // The camera page supports any count, not just the historical four. Six
  // cameras must all render in order, so the CSS two-wide grid gets six cells
  // (a 2x3). Guards the render path the grid-auto-rows CSS change depends on.
  const { document, sandbox } = newHub();
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => (
    { src: s, label: 'C' + i, tile: '/t/' + s, full: '/f/' + s }));
  vm.runInContext('links = { camera_page: ' + JSON.stringify(six) + ' };', sandbox);
  sandbox.initCamGrid();
  const html = document.getElementById('camgrid').innerHTML;
  const cams = [...html.matchAll(/data-cam="([a-f])"/g)].map((m) => m[1]);
  assert.deepEqual(cams, ['a', 'b', 'c', 'd', 'e', 'f'],
    'all six cameras render in config (row-major) order');
});

test('initCamGrid is a no-op until links arrive (does not latch built early)', () => {
  const { document, sandbox } = newHub();
  vm.runInContext('links = {};', sandbox);   // links payload not in yet
  sandbox.initCamGrid();
  assert.equal(document.getElementById('camgrid').innerHTML, '',
    'nothing built before links.camera_page exists');
  vm.runInContext(
    "links = { camera_page: [{ src:'a', label:'A', tile:'/t/a', full:'/f/a' }] };", sandbox);
  sandbox.initCamGrid();
  assert.match(document.getElementById('camgrid').innerHTML, /data-cam="a"/,
    'builds once links arrive');
});

function hubWithGrid(wallCams, gridCams) {
  const { document, sandbox } = newHub();
  vm.runInContext(
    `links = { cameras: ${JSON.stringify(wallCams)}, ` +
    `camera_page: ${JSON.stringify(gridCams)} };`, sandbox);
  sandbox.initTiles();
  sandbox.initCamGrid();
  return { document, sandbox };
}

test('probeCamera dedups by src and drives every tile of a shared camera from one probe', async () => {
  const SHARED = { src: 'drive', label: 'Drive', tile: '/wr/drive', full: '/wr/drive',
                   has_hd: false, hd_src: 'drive' };
  const GRID_ONLY = { src: 'mail', label: 'Mail', tile: '/wr/mail', full: '/wr/mail',
                      has_hd: false, hd_src: 'mail' };
  // 'drive' on the wall column AND the grid; 'mail' only in the grid.
  const { document, sandbox } = hubWithGrid([SHARED], [SHARED, GRID_ONLY]);
  // Capture the probes THIS call issues synchronously (before any await drains
  // the load-time poll().then(probeCamera) microtask), the same isolation the
  // concurrent-probe test above relies on.
  const started = [];
  const resolvers = [];
  sandbox.fetch = (url) => new Promise((res) => { started.push(String(url)); resolvers.push(res); });

  const done = sandbox.probeCamera();

  // The probe set is the UNION of both surfaces, deduped by src: 'drive' is
  // probed once despite two tiles, 'mail' once — no double snapshot.
  const srcs = started.map((u) => u.match(/src=([^&]+)/)[1]).sort();
  assert.deepEqual(srcs, ['drive', 'mail'], 'one probe per camera across both surfaces');

  resolvers.forEach((res) => res({ ok: true }));
  await done;

  // The core new path: a camera that lives ONLY in camera_page must still be
  // probed, or the grid tile would sit permanently offline.
  const mailTiles = document.querySelectorAll('.tile-camera[data-cam="mail"]');
  assert.equal(mailTiles.length, 1, 'mailbox renders only in the grid');
  assert.ok(!mailTiles[0].classList.contains('is-offline'), 'grid-only camera probed live');

  // One probe flips BOTH tiles of the shared src (querySelectorAll, not first-match).
  const driveTiles = document.querySelectorAll('.tile-camera[data-cam="drive"]');
  assert.equal(driveTiles.length, 2, 'shared camera renders on the column AND the grid');
  driveTiles.forEach((t) => {
    assert.ok(!t.classList.contains('is-offline'), 'both tiles of the shared src go live');
    assert.ok(!t.querySelector('.tile-live').classList.contains('hidden'), 'LIVE badge on both');
  });
});

test('a down grid-only camera marks its grid tile offline', async () => {
  const GRID_ONLY = { src: 'mail', label: 'Mail', tile: '/wr/mail', full: '/wr/mail',
                      has_hd: false, hd_src: 'mail' };
  const { document, sandbox } = hubWithGrid([], [GRID_ONLY]);
  sandbox.fetch = async () => { throw new Error('down'); };

  await sandbox.probeCamera();

  const tile = document.querySelector('.tile-camera[data-cam="mail"]');
  assert.ok(tile.classList.contains('is-offline'), 'grid-only camera reflects offline');
  assert.ok(tile.querySelector('.cam-frame').classList.contains('hidden'),
    'frame stays hidden while the camera is down');
});

/* --------------------------------------------------------- camera probes */

const CAM1 = { src: 'cam1', label: 'Drive', tile: '/wr/cam1', full: '/wr/cam1',
               has_hd: false, hd_src: 'cam1' };
const CAM2 = { src: 'cam2', label: 'Yard', tile: '/wr/cam2', full: '/wr/cam2',
               has_hd: false, hd_src: 'cam2' };

function newHubTilesWithTimers(cams) {
  const h = newHub();
  vm.runInContext(`links = { cameras: ${JSON.stringify(cams)} };`, h.sandbox);
  h.sandbox.initTiles();
  return h;
}

function hubWithTiles(cams) {
  const { document, sandbox, fire } = newHub();
  vm.runInContext(`links = { cameras: ${JSON.stringify(cams)} };`, sandbox);
  sandbox.initTiles();
  return { document, sandbox, fire };
}

test('scheduledProbeCamera: skips a second tick while a probe run is still in flight (no stacked requests)', async () => {
  const { sandbox } = hubWithTiles([CAM1]);
  let probeCalls = 0;
  sandbox.fetch = (url) => { probeCalls++; return new Promise(() => {}); };   // hangs forever
  sandbox.scheduledProbeCamera();
  const afterFirst = probeCalls;
  assert.ok(afterFirst >= 1, 'the first scheduled tick issued a probe');
  sandbox.scheduledProbeCamera();   // in-flight -> must NOT start another round
  assert.equal(probeCalls, afterFirst, 'no second round of probes while one is still in flight');
});

test('camera SD probe arms the probeOk timeout (J_TIMEOUT_MS), not a bare unbounded fetch', () => {
  // probeOneCamera was changed from a bare fetch to probeOk so a wedged
  // producer can't stack never-resolving sockets (issue #33). Prove the SD probe
  // arms an abort timer at the default J_TIMEOUT_MS (12s); a bare fetch arms none.
  const { sandbox } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);   // capture only the timers THIS probe arms
  sandbox.AbortController = AbortController;
  sandbox.fetch = () => new Promise(() => {});   // hang forever; only the armed timer matters
  sandbox.probeCamera();   // issues probeOneCamera synchronously up to its probeOk await
  assert.ok(timers.some((t) => t.ms === 12000 && !t.done),
    'the SD probe arms a J_TIMEOUT_MS (12000ms) abort timer via probeOk, not a bare fetch');
});

test('probeCamera probes every camera concurrently — one slow camera never delays the rest', async () => {
  const { document, sandbox } = hubWithTiles([CAM1, CAM2]);
  const started = [];
  const resolvers = [];
  sandbox.fetch = (url) => new Promise((res) => { started.push(String(url)); resolvers.push(res); });

  const done = sandbox.probeCamera();

  // BEFORE any probe answers, both probes must already be in flight. The old
  // serial for-await loop issued cam2's fetch only after cam1's resolved, so a
  // slow first camera (cold snapshot: seconds) delayed every tile after it.
  assert.equal(started.length, 2, 'both probes issued before either answers');
  assert.match(started[0], /src=cam1/);
  assert.match(started[1], /src=cam2/);

  resolvers.forEach((res) => res({ ok: true }));
  await done;
  const tile = document.querySelector('.tile-camera[data-cam="cam2"]');
  assert.ok(!tile.classList.contains('is-offline'), 'probe results still land on the tiles');
  assert.ok(!tile.querySelector('.tile-live').classList.contains('hidden'), 'LIVE badge shown');
});

test('a visible tile starts its stream when the probe is ISSUED, not after it answers', () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  sandbox.fetch = () => new Promise(() => {});   // probe stays in flight forever

  sandbox.probeCamera();

  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  const frame = tile.querySelector('.cam-frame');
  // The WebRTC connect and the snapshot probe share the same go2rtc producer;
  // starting them together means the tile paints as soon as the stream delivers
  // a keyframe instead of queueing the connect behind the probe's round-trip.
  assert.equal(frame.src, '/wr/cam1',
    'stream connect overlaps the probe instead of waiting on it');
  assert.ok(frame.classList.contains('hidden'), 'frame stays hidden until the probe confirms live');
  assert.ok(tile.classList.contains('is-offline'), 'tile stays offline-styled until confirmed');
});

test('a hidden tile (mobile tab, the wall\'s phone grid) is neither streamed nor probed', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  tile.offsetParent = null;   // display:none — how the tab bar hides the cams section
  const probes = [];
  sandbox.fetch = async (url) => { probes.push(String(url)); return { ok: true }; };

  await sandbox.probeCamera();

  const frame = tile.querySelector('.cam-frame');
  assert.ok(!frame.src, 'no stream into a hidden tile even when the camera is live');
  // Probing it anyway woke the camera's Wyze cloud session every 30s for a
  // tile nobody could see (the wall carries the hidden phone grid).
  assert.deepEqual(probes.filter((u) => u.includes('camera.jpg')), [],
    'no snapshot probe for a camera with no tile on screen');
  // ...and opening its tab later (the tile now shows) probes and starts it
  tile.offsetParent = {};
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'stream starts once the tile is shown');
  assert.ok(!tile.classList.contains('is-offline'), 'and the probe marks it live');
});

test('offline-to-online recovery reloads the frame for a deterministic fresh connect', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.probeCamera();   // camera down at first probe — src set, frame hidden

  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  const frame = tile.querySelector('.cam-frame');
  assert.equal(frame.src, '/wr/cam1', 'optimistic src survives the failed probe');
  assert.ok(frame.classList.contains('hidden'));

  sandbox.fetch = async () => ({ ok: true });
  frame.src = '/wr/cam1#stale-dead-session';   // sentinel: what the dead connect left behind
  await sandbox.probeCamera();   // camera recovered on a later 30s cycle

  // A player that connected against a dead producer may never have established
  // its session — recovery must NOT trust its self-reconnect. The probe's
  // offline->live transition reassigns src, forcing a fresh connect.
  assert.equal(frame.src, '/wr/cam1', 'src reassigned on recovery — fresh connect, not player internals');
  assert.ok(!frame.classList.contains('hidden'), 'frame revealed once the probe confirms live');
  assert.ok(!tile.classList.contains('is-offline'));

  // ...and the reload is transition-only: the NEXT healthy cycle leaves it alone
  frame.src = '/wr/cam1#sentinel-untouched';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel-untouched', 'no churn once recovered');
});

test('a live tile\'s stream is started exactly once — later probe cycles never restart it', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  sandbox.fetch = async () => ({ ok: true });
  await sandbox.probeCamera();

  const frame = document.querySelector('.tile-camera[data-cam="cam1"]').querySelector('.cam-frame');
  assert.equal(frame.src, '/wr/cam1');
  // Reassigning src on every ok probe would visibly restart the live stream
  // every CAM_PROBE_MS — pin that the second cycle leaves the iframe alone.
  frame.src = '/wr/cam1#sentinel-untouched';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel-untouched', 'no src churn on a healthy tile');
});

test('a failed probe marks the tile offline and keeps the frame hidden', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  sandbox.fetch = async () => { throw new Error('down'); };

  await sandbox.probeCamera();

  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  const frame = tile.querySelector('.cam-frame');
  assert.ok(frame.classList.contains('hidden'), 'no black dead frame — the offline badge shows');
  assert.ok(tile.classList.contains('is-offline'));
  assert.ok(!tile.querySelector('.tile-offline').classList.contains('hidden'), 'offline badge visible');
});

/* ---- the tile's own player as the second signal (stall / error recovery) */

// A stand-in for go2rtc's player page inside the tile iframe: the
// <video-stream> element with its .mode label and <video>. `frames` is what
// getVideoPlaybackQuality() reports; bump it to "play" the video.
// `moz` stands in for Firefox, which reports 0 there for WebRTC video and
// counts painted frames in mozPaintedFrames instead.
// `decoded` adds go2rtc's WebRTC connection (.pc) whose getStats reports
// that many decoded video frames, the count the wall trusts first.
function fakePlayer(frame, { mode = 'RTC', frames = 0, moz = undefined, decoded = undefined } = {}) {
  const p = { mode, frames, moz, decoded, currentTime: 0 };
  const video = {
    get currentTime() { return p.currentTime; },
    get mozPaintedFrames() { return p.moz; },
    getVideoPlaybackQuality: () => ({ totalVideoFrames: p.frames }),
  };
  const vs = {
    querySelector: (sel) => (sel === '.mode' ? { textContent: p.mode }
      : sel === 'video' ? video : null),
  };
  if (decoded !== undefined) {
    vs.pc = { getStats: async () => new Map([
      ['a', { type: 'inbound-rtp', kind: 'audio', framesDecoded: undefined }],
      ['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: p.decoded }],
    ]) };
  }
  frame.contentDocument = { querySelector: (sel) => (sel === 'video-stream' ? vs : null) };
  return p;
}

// Pretend the last look at a player was a few seconds ago (the real probe
// cycle is >= 3s apart; looks closer than CAM_LOOK_MIN_MS are not judged).
function ageLook(frame, ms = 5000) {
  if (frame._camLook) frame._camLook.at -= ms;
}

function liveTile(sandbox, document, ok = true) {
  sandbox.fetch = async () => ({ ok: typeof ok === 'function' ? ok() : ok });
  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  return { tile, frame: tile.querySelector('.cam-frame') };
}

test('a failed snapshot while the video is playing keeps the tile live (no offline flash, no restart)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();   // first look at the player: a baseline
  frame.src = '/wr/cam1#sentinel-untouched';

  // The live wall's pattern: one Wyze snapshot times out while the stream plays.
  up = false;
  p.frames = 160;
  ageLook(frame);
  await sandbox.probeCamera();

  assert.ok(!tile.classList.contains('is-offline'), 'a moving video is the camera up');
  assert.ok(!frame.classList.contains('hidden'), 'the playing frame stays on screen');
  assert.equal(frame.src, '/wr/cam1#sentinel-untouched', 'the playing stream is not restarted');
  assert.ok(!frame.dataset.reconnect, 'no reconnect queued for a stream that is fine');
});

test('a failed snapshot AND a still video is offline, as before', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();
  up = false;   // frames stay at 100: nothing is moving
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'));
  assert.ok(frame.classList.contains('hidden'));
  assert.equal(frame.dataset.reconnect, '1', 'recovery will reconnect it fresh');
});

test('a player that gave up ("error") under a live probe is reloaded once it has had its chance', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });

  // Within the start window: leave it alone (a cold stream takes seconds).
  frame.src = '/wr/cam1#sentinel';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'no reload inside CAM_ERROR_MS of the start');

  // go2rtc's player never retries after an error message: the wall must,
  // and sooner than for a merely slow start.
  frame._camStartedAt = Date.now() - 6000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'the stuck player is reloaded with a fresh connect');
});

test('a camera that answers but whose player errored reads "connecting", not LIVE over a black frame', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE claim while the player shows an error');
  assert.ok(tile.querySelector('.tile-live').classList.contains('hidden'));
  const badge = tile.querySelector('.tile-offline');
  assert.ok(!badge.classList.contains('hidden'));
  assert.equal(badge.textContent, 'connecting', 'the camera answers: connecting, not offline');
  assert.ok(!frame.classList.contains('hidden'), 'frame kept on screen so a reload can be seen to play');
});

test('a frozen picture under a live probe is not shown as LIVE', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 300 });
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 16000;   // past its start window
  frame.src = '/wr/cam1#x';
  ageLook(frame);
  await sandbox.probeCamera();   // count did not move
  assert.ok(tile.classList.contains('is-offline'));
  assert.equal(tile.querySelector('.tile-offline').textContent, 'connecting');
});

test('a still picture inside the first start window keeps LIVE (no refresh flicker)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 0 });
  await sandbox.probeCamera();   // baseline, just started
  ageLook(frame);
  await sandbox.probeCamera();   // nothing painted yet, 5s in
  assert.ok(!tile.classList.contains('is-offline'), 'cold start: still LIVE');
  // but not once a reload has already failed to play
  frame._camStalls = 1;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'after a failed reload: connecting');
});

test('a camera that does not answer says "offline" and hides its frame', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document, false);
  await sandbox.probeCamera();
  assert.equal(tile.querySelector('.tile-offline').textContent, 'offline');
  assert.ok(frame.classList.contains('hidden'));
});

test('a frozen video under a live probe is reloaded, then the reloads back off', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 300 });
  await sandbox.probeCamera();   // baseline look
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#frozen';
  ageLook(frame);
  await sandbox.probeCamera();   // frame count did not move
  assert.equal(frame.src, '/wr/cam1', 'frozen stream reloaded');

  // Still frozen after the reload, 16s later: the wait has doubled to 30s.
  await sandbox.probeCamera();   // first look after the restart: baseline
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#second';
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#second', 'no second reload before the doubled wait');
  frame._camStartedAt = Date.now() - 31000;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'reloaded once the doubled wait passed');

  // Playing again resets the backoff, but only once it is still playing
  // CAM_SETTLE_MS (60s) after its restart: a stream that plays a few
  // seconds and freezes again does that after every reload.
  await sandbox.probeCamera();   // baseline after the restart
  p.frames = 400;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame._camStalls, 2, 'playing just after a reload does not clear the backoff');
  frame._camLoadedAt = frame._camStartedAt = Date.now() - 61000;
  p.frames = 480;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame._camStalls, 0, 'still playing a minute in: cleared');
});

test('WebRTC decoded frames are the count when there is a connection (Firefox off-screen paints nothing)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  // scrolled out of view in Firefox: painted count stuck at 0, decoding on
  const p = fakePlayer(frame, { frames: 0, moz: 0, decoded: 100 });
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#offscreen';
  up = false;                    // and one snapshot times out
  p.decoded = 160;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'decoding moved: live');
  assert.equal(frame.src, '/wr/cam1#offscreen', 'not reloaded for an unpainted off-screen tile');
});

test('a black WebRTC video whose clock runs is stuck when its decoded count stands at 0', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0, decoded: 0 });
  p.currentTime = 2;
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#black';
  p.currentTime = 9;             // the clock runs on over nothing
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE over a black picture');
  assert.equal(frame.src, '/wr/cam1', 'reloaded');
});

test('a WebRTC connection with no video stats yet counts from 0, so the first frames read as playing', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0, decoded: 0 });
  const vs = frame.contentDocument.querySelector('video-stream');
  const stats = vs.pc.getStats;
  vs.pc.getStats = async () => new Map();   // still negotiating: no inbound-rtp yet
  frame._camStalls = 1;                     // after a reload, LIVE needs a play
  await sandbox.probeCamera();              // baseline at 0
  vs.pc.getStats = stats;
  p.decoded = 45;                           // first frames decoded
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'playing on the very next look');
});

test('a rebuilt WebRTC connection is a new baseline: a jump across it is not proof of life', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { decoded: 0 });
  const vs = frame.contentDocument.querySelector('video-stream');
  p.decoded = 840;
  await sandbox.probeCamera();      // baseline on the old connection
  frame._camStartedAt = Date.now() - 60000;
  up = false;                       // camera stops answering
  const old = vs.pc;
  vs.pc = { getStats: async () => new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: 900 }]]) };
  assert.notEqual(vs.pc, old);
  ageLook(frame);
  await sandbox.probeCamera();      // a new connection whose count differs
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE from a count on a different connection');
  assert.equal(frame.dataset.reconnect, '1', 'the fresh reconnect on recovery is still queued');
});

test('a fallback from decoded frames to the painted count is a new baseline, not a play', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  fakePlayer(frame, { decoded: 500, moz: 77 });
  await sandbox.probeCamera();      // baseline: decoded 500
  up = false;
  frame.contentDocument.querySelector('video-stream').pc.getStats = async () => { throw new Error('closing'); };
  ageLook(frame);
  await sandbox.probeCamera();      // now reads painted 77: a different counter
  assert.ok(tile.classList.contains('is-offline'), 'snapshot failed and nothing comparable moved');
});

test('a look whose frame was reloaded while it read the stats says nothing', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { decoded: 300 });
  const vs = frame.contentDocument.querySelector('video-stream');
  const stats = vs.pc.getStats;
  const startCamFrame = vm.runInContext('startCamFrame', sandbox);
  // another run reloads the frame while this look waits on getStats
  vs.pc.getStats = async () => { startCamFrame(frame, '/wr/cam1'); return stats(); };
  const verdict = await vm.runInContext('camPlayerState', sandbox)(frame);
  assert.equal(verdict, null, 'no verdict from a look that spans a reload');
  assert.equal(frame._camLook, undefined,
    'and the old stream\'s count is not left as the new stream\'s baseline');
});

test('a judging restart keeps the LIVE badge of a tile with past reloads (no "connecting" flash)', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { decoded: 10 });
  frame._camStalls = 2;
  await sandbox.probeCamera();
  p.decoded = 90; ageLook(frame);
  await sandbox.probeCamera();      // seen playing: LIVE
  assert.ok(!tile.classList.contains('is-offline'));
  document.visibilityState = 'hidden'; fire('visibilitychange');
  document.visibilityState = 'visible'; fire('visibilitychange');
  await flush(); await flush();
  await sandbox.probeCamera();      // only baselines so far
  assert.ok(!tile.classList.contains('is-offline'), 'still LIVE across the restart');
  // but a judged frozen picture after it still drops LIVE
  frame._camStartedAt = Date.now() - 16000;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'frozen: connecting');
});

test('after a reload, a tile seen playing keeps LIVE through a cycle with no verdict', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { decoded: 0 });
  frame._camStalls = 1;             // it was reloaded once
  await sandbox.probeCamera();      // baseline
  p.decoded = 50; ageLook(frame);
  await sandbox.probeCamera();      // seen playing: LIVE
  assert.ok(!tile.classList.contains('is-offline'));
  p.decoded = 52;
  await sandbox.probeCamera();      // a quick look right after: too soon to judge
  assert.ok(!tile.classList.contains('is-offline'), 'no "connecting" flash');
});

test('judging restarts do not move the settle clock (only real loads do)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { decoded: 10 });
  frame._camStalls = 2;
  frame._camLoadedAt = Date.now() - 61000;   // loaded over a minute ago
  sandbox.setTab('cams');                    // a judging restart now
  await flush(); await flush();
  await sandbox.probeCamera();
  p.decoded = 80; ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame._camStalls, 0, 'playing a minute after its load: settled');
});

test('a connection rebuilt on every look is judged stuck once a start window passes with no verdict', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { decoded: 0 });
  const vs = frame.contentDocument.querySelector('video-stream');
  const rebuild = () => { vs.pc = { getStats: async () => new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: 0 }]]) }; };
  rebuild();
  await sandbox.probeCamera();      // inside its start window: no verdict, LIVE
  assert.ok(!tile.classList.contains('is-offline'));
  frame._camLook.since -= 16000;    // that run of baselines began a start window ago
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#rebuilding';
  rebuild();
  await sandbox.probeCamera();      // yet another new connection
  assert.ok(tile.classList.contains('is-offline'), 'no verdict for that long: stuck, not LIVE');
  assert.equal(frame.src, '/wr/cam1', 'and reloaded');
});

test('one connection rebuild between 30s beats on a healthy tile is not "stuck" (no reload)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  // the hub's own clock, moved forward for real (every timestamp sees it)
  vm.runInContext('var __rbOff = 0, __rbNow = Date.now; Date.now = () => __rbNow() + __rbOff;', sandbox);
  const later = (ms) => vm.runInContext(`__rbOff += ${ms};`, sandbox);
  try {
    await sandbox.probeCamera();
    const p = fakePlayer(frame, { decoded: 100 });
    later(20000);
    await sandbox.probeCamera();    // baseline
    later(30000);
    p.decoded = 900;
    await sandbox.probeCamera();    // a verdict: playing
    assert.ok(!tile.classList.contains('is-offline'));
    frame.src = '/wr/cam1#healthy';
    const vs = frame.contentDocument.querySelector('video-stream');
    vs.pc = { getStats: async () => new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: 40 }]]) };
    later(30000);                   // next beat: go2rtc rebuilt the connection meanwhile
    await sandbox.probeCamera();
    assert.ok(!tile.classList.contains('is-offline'), 'still LIVE');
    assert.equal(frame.src, '/wr/cam1#healthy', 'a working stream is not reloaded');
  } finally {
    vm.runInContext('Date.now = __rbNow;', sandbox);
  }
});

test('a stats read that never answers is given up on, so camera checks keep running', async () => {
  const { document, sandbox, runTimers } = newHubTilesWithTimers([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 10, decoded: 0 });
  frame.contentDocument.querySelector('video-stream').pc.getStats = () => new Promise(() => {});
  sandbox.scheduledProbeCamera();
  const run = vm.runInContext('scheduledProbeCameraInFlight', sandbox);
  assert.equal(run, true, 'a run is in flight');
  // CAM_STATS_TIMEOUT_MS passes for each look (before and after the probe)
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 4; j++) await flush();
    runTimers((t) => t.ms === 4000);
  }
  for (let i = 0; i < 6; i++) await flush();
  assert.equal(vm.runInContext('scheduledProbeCameraInFlight', sandbox), false,
    'the run finished instead of hanging forever');
});

test('getStats failing falls back to the element\'s own counters', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10, decoded: 0 });
  frame.contentDocument.querySelector('video-stream').pc.getStats = async () => { throw new Error('closed'); };
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#sentinel';
  p.frames = 70;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'getVideoPlaybackQuality saw it play');
});

test('playing for a while (not just two looks) is what clears the backoff', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();
  frame._camStalls = 2;
  frame._camStartedAt = Date.now() - 20000;   // past the start window, under a minute
  for (let i = 0; i < 4; i++) {   // many quick plays (another camera's fast lane drives probes)
    p.frames += 30; ageLook(frame); await sandbox.probeCamera();
  }
  assert.equal(frame._camStalls, 2, 'still under CAM_SETTLE_MS: not cleared');
});

test('after a failed reload a mere baseline is not LIVE (no flash after each reload)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { mode: 'error' });
  frame._camStartedAt = Date.now() - 10 * 60000;
  await sandbox.probeCamera();   // one failed reload
  assert.equal(frame._camStalls, 1);
  p.mode = 'RTC';
  p.frames = 5;
  await sandbox.probeCamera();   // the fresh connect: only a baseline so far
  assert.ok(tile.classList.contains('is-offline'), 'connecting until it is seen to play');
  p.frames = 40;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'seen to play: LIVE');
});

test('a camera that gave up says "no video", not "connecting" forever', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  for (let i = 0; i < 3; i++) { frame._camStartedAt = Date.now() - 10 * 60000; await sandbox.probeCamera(); }
  await sandbox.probeCamera();
  assert.equal(tile.querySelector('.tile-offline').textContent, 'no video');
});

test('a stream that plays briefly after each reload, then freezes, still backs off and gives up', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0 });
  const reloads = [];
  for (let i = 0; i < 4; i++) {
    // after each (re)start: a baseline, one moving look, then frozen
    p.frames += 1;
    await sandbox.probeCamera();   // baseline
    p.frames += 50;
    ageLook(frame);
    await sandbox.probeCamera();   // played for a moment
    ageLook(frame);
    frame._camStartedAt = Date.now() - 30 * 60000;   // long past any backoff
    frame.src = '/wr/cam1#before-reload';
    await sandbox.probeCamera();   // frozen: reloaded
    reloads.push(frame.src === '/wr/cam1');
  }
  assert.deepEqual(reloads, [true, true, true, true], 'each freeze is reloaded');
  assert.equal(frame._camStalls, 4, 'the brief plays never reset the backoff');
  assert.ok(tile.classList.contains('is-offline'), 'and the tile stopped claiming LIVE');
});

test('two looks too close together give no verdict (a fast probe never reads as frozen)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 10 });
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#sentinel';
  await sandbox.probeCamera();   // baseline
  await sandbox.probeCamera();   // same frame count, but milliseconds later
  assert.equal(frame.src, '/wr/cam1#sentinel', 'not reloaded on a too-short interval');
});

test('a tile that went offline but whose video came back by itself is not restarted', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();
  up = false;
  ageLook(frame);
  await sandbox.probeCamera();   // snapshot fails, picture still: offline
  assert.equal(frame.dataset.reconnect, '1');
  frame.src = '/wr/cam1#self-reconnected';
  p.frames = 90;                 // go2rtc's player reconnected on its own
  ageLook(frame);
  await sandbox.probeCamera();   // snapshot still failing, video moving
  assert.ok(!tile.classList.contains('is-offline'), 'moving video: live again');
  assert.equal(frame.src, '/wr/cam1#self-reconnected', 'no restart of a stream that is playing');
  assert.ok(!frame.dataset.reconnect, 'the pending reconnect is dropped');
});

test('a still video on a hidden page is never treated as stuck', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 50 });
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 600000;
  frame.src = '/wr/cam1#sentinel';
  document.visibilityState = 'hidden';   // the player pauses itself while hidden
  await sandbox.probeCamera();
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'no reload while the page is hidden');
  // back on screen: the first look is a fresh baseline, not a verdict
  document.visibilityState = 'visible';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'no reload on the first look after returning');
});

test('a failed first probe (page refresh) re-probes on the fast backoff, not after 30s', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  let up = false;
  const { tile } = liveTile(sandbox, document, () => up);
  const retries = () => timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms));

  await sandbox.probeCamera();
  assert.deepEqual(retries().map((t) => t.ms), [3000], 'first retry in 3s');
  // one timer at a time: another run before it fires does not stack a second
  await sandbox.probeCamera();
  assert.equal(retries().length, 1, 'no stacked retry timers');

  const fire = async () => {
    const t = retries().find((x) => !x.done);
    t.done = true;
    t.fn();
    await flush();
  };
  await fire();
  assert.deepEqual(retries().map((t) => t.ms), [3000, 6000], 'then 6s');
  await fire();
  await fire();
  await fire();
  assert.deepEqual(retries().map((t) => t.ms), [3000, 6000, 12000, 24000],
    'backoff ends after 24s; the 30s beat carries on from there');

  // Camera answers: tile goes live, and once it is settled the backoff resets.
  up = true;
  tile.querySelector('.cam-frame')._camStartedAt = Date.now() - 60000;
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'));
  up = false;
  await sandbox.probeCamera();
  assert.equal(retries().at(-1).ms, 3000, 'a later drop starts again from 3s');
});

test('a healthy wall arms no fast re-probe', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();   // baseline look
  frame._camStartedAt = Date.now() - 60000;   // long since started
  const timers = captureTimers(sandbox);
  p.frames = 80;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.deepEqual(timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms)), [],
    'settled, playing tiles: only the regular CAM_PROBE_MS beat runs');
});

test('a short "still" look never overrules a longer one that saw the video move', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#sentinel';
  p.frames = 50;
  ageLook(frame);
  // the probe itself "takes" a few seconds with no new frame in between
  sandbox.fetch = async () => { ageLook(frame); return { ok: true }; };
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'moving before, still after: no reload');
});

test('back from a hidden page, a reconnecting player gets its start window again', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 10 });
  frame._camStartedAt = Date.now() - 600000;
  frame.src = '/wr/cam1#sentinel';
  document.visibilityState = 'hidden';
  await sandbox.probeCamera();
  document.visibilityState = 'visible';
  await sandbox.probeCamera();   // baseline
  ageLook(frame);
  await sandbox.probeCamera();   // still no frames yet: go2rtc is reconnecting
  assert.equal(frame.src, '/wr/cam1#sentinel', 'no cold restart of its own reconnect');
});

test('a player the wall cannot read (cross-origin: contentDocument is null) leaves the probe in charge, and says so once', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = null;   // what browsers give for a cross-origin page
  const warns = [];
  sandbox.console = { warn: (...a) => warns.push(a.join(' ')), error() {}, log() {} };
  frame._camStartedAt = Date.now() - 600000;
  frame.src = '/wr/cam1#sentinel';
  await sandbox.probeCamera();
  await sandbox.probeCamera();
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'probe ok: live');
  assert.equal(frame.src, '/wr/cam1#sentinel', 'nothing to judge, nothing reloaded');
  assert.equal(warns.filter((w) => w.includes('cannot read its player')).length, 1, 'warned once');
});

test('a count that went down never keeps a tile live against a failed snapshot', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 300 });
  await sandbox.probeCamera();
  up = false;
  p.frames = 20;                 // dropped: a rebuilt player, nothing proven yet
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'no proof of life from a count that fell');
});

test('after a reload, an unreadable player is warned about again', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = null;
  const warns = [];
  sandbox.console = { warn: (...a) => warns.push(a.join(' ')), error() {}, log() {} };
  await sandbox.probeCamera();
  vm.runInContext('startCamFrame', sandbox)(frame, '/wr/cam1');
  await sandbox.probeCamera();
  assert.equal(warns.filter((w) => w.includes('cannot read its player')).length, 2);
});

test('a contentDocument getter that throws is treated the same as null', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  Object.defineProperty(frame, 'contentDocument', {
    get() { throw new Error('SecurityError'); },
  });
  frame._camStartedAt = Date.now() - 600000;
  frame.src = '/wr/cam1#sentinel';
  await assert.doesNotReject(sandbox.probeCamera());
  assert.ok(!tile.classList.contains('is-offline'), 'probe ok: live');
  assert.equal(frame.src, '/wr/cam1#sentinel', 'nothing to judge, nothing reloaded');
});

test('without a frame count, a moving clock keeps a tile live while the snapshot agrees', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0 });   // this browser reports no frames
  p.currentTime = 4;
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#sentinel';
  p.currentTime = 9;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'clock moved and the camera answers: live');
  assert.equal(frame.src, '/wr/cam1#sentinel', 'not reloaded');
});

test('a moving clock alone never overrules a failed snapshot (it runs over a frozen WebRTC picture)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0 });
  p.currentTime = 4;
  await sandbox.probeCamera();
  up = false;
  p.currentTime = 9;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'snapshot failed, only the clock moved: offline');
  assert.equal(frame.dataset.reconnect, '1', 'and it reconnects fresh when the camera answers');
});

test('Firefox: mozPaintedFrames is the frame count when getVideoPlaybackQuality reports none', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0, moz: 100 });
  await sandbox.probeCamera();   // baseline
  up = false;                    // one Wyze snapshot times out...
  p.moz = 160;                   // ...while the picture keeps painting
  p.currentTime = 99;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'painted frames moved: a real frame count, live');
  // and a frozen Firefox picture is caught even though its clock runs on
  up = true;
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#frozen';
  p.currentTime = 140;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'painted count stood still: reloaded despite the clock');
});

test('a camera that answers but never plays stops claiming LIVE after repeated reloads', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { mode: 'error' });
  for (let i = 0; i < 3; i++) {
    frame._camStartedAt = Date.now() - 10 * 60000;
    await sandbox.probeCamera();
  }
  assert.equal(frame._camStalls, 3, 'three reloads that never played');
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE badge over a black frame');
  assert.ok(tile.querySelector('.tile-live').classList.contains('hidden'));
  assert.ok(!frame.classList.contains('hidden'),
    'the frame stays on screen so a later reload can be seen to play');
  // a later reload takes: the tile is live again
  p.mode = 'RTC';
  p.frames = 5;
  await sandbox.probeCamera();   // baseline
  p.frames = 40;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'playing again: LIVE');
});

test('a camera that never plays keeps getting reloaded after it gives up (go2rtc\'s player never retries)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  for (let i = 0; i < 3; i++) {
    frame._camStartedAt = Date.now() - 10 * 60000;
    await sandbox.probeCamera();
  }
  // gave up; 5s x 2^3 = 40s later it is tried again
  frame.src = '/wr/cam1#gave-up';
  frame._camStartedAt = Date.now() - 39000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#gave-up', 'not before the backed-off wait');
  frame._camStartedAt = Date.now() - 41000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'reloaded again after it');
});

test('the reload wait is capped at CAM_STALL_MAX_MS (240s), however many reloads failed', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  frame._camStalls = 10;   // uncapped: 5s x 2^10, about 85 minutes
  frame.src = '/wr/cam1#capped';
  frame._camStartedAt = Date.now() - 241000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'reloaded after 241s');
});

test('a frame count that goes DOWN is a new baseline (a rebuilt connection), not a reload', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 300 });
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 60000;
  frame.src = '/wr/cam1#sentinel';
  p.frames = 20;
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#sentinel', 'no cold restart');
  assert.ok(!tile.classList.contains('is-offline'));
});

test('a tile shown again after being hidden is judged fresh, not taken for frozen', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();   // baseline while playing
  tile.offsetParent = null;      // the tab is switched away; the video pauses
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 10 * 60000;
  ageLook(frame, 20000);         // well inside the stale limit
  frame.src = '/wr/cam1#paused';
  tile.offsetParent = {};        // back on the Cams tab, frames still 100
  await sandbox.probeCamera();
  ageLook(frame);
  await sandbox.probeCamera();   // the paused video has not resumed yet
  assert.equal(frame.src, '/wr/cam1#paused', 'not cold-restarted on return');
  assert.ok(!tile.classList.contains('is-offline'), 'still live inside its fresh start window');
});

test('a look older than CAM_LOOK_STALE_MS is a new baseline, not a frozen verdict', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 10 * 60000;
  frame.src = '/wr/cam1#throttled';
  ageLook(frame, 5 * 60000);     // a throttled tab: five minutes between looks
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#throttled');
});

test('a player page that loaded with no player in it (a 502 while go2rtc restarted) is reloaded', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = { readyState: 'complete', location: { href: 'http://hub/go2rtc/stream.html' },
                            querySelector: () => null };
  frame.src = '/wr/cam1#error-page';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#error-page', 'given its CAM_ERROR_MS first');
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE over an error page');
  frame._camStartedAt = Date.now() - 6000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'then reloaded');
});

test('a fresh iframe (about:blank, still loading) is not mistaken for a page with no player', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = { readyState: 'complete', location: { href: 'about:blank' },
                            querySelector: () => null };
  frame.src = '/wr/cam1#loading';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#loading');
  assert.ok(!tile.classList.contains('is-offline'), 'the probe answers: live');
  // ...but a navigation that never leaves about:blank is stuck once its
  // start window ends, and reloaded
  frame._camStartedAt = Date.now() - 16000;
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 16000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'reloaded after its start window');
});

test('two tiles of one camera keep their own player state', async () => {
  const { document, sandbox } = hubWithGrid([CAM1], [CAM1]);
  sandbox.fetch = async () => ({ ok: true });
  const [wall, grid] = Array.from(document.querySelectorAll('.tile-camera'))
    .filter((t) => t.dataset.cam === 'cam1');
  wall.offsetParent = {}; grid.offsetParent = {};
  await sandbox.probeCamera();
  const wf = wall.querySelector('.cam-frame'); const gf = grid.querySelector('.cam-frame');
  const pw = fakePlayer(wf, { frames: 10 });
  fakePlayer(gf, { frames: 10 });
  await sandbox.probeCamera();   // baselines
  wf._camStartedAt = gf._camStartedAt = Date.now() - 60000;
  wf.src = '/wr/cam1#wall'; gf.src = '/wr/cam1#grid';
  pw.frames = 70;                // the wall's video plays, the grid's froze
  ageLook(wf); ageLook(gf);
  await sandbox.probeCamera();
  assert.equal(wf.src, '/wr/cam1#wall', 'the playing tile is left alone');
  assert.equal(gf.src, '/wr/cam1', 'only the frozen tile is reloaded');
  assert.ok(!wall.classList.contains('is-offline'));
  assert.ok(grid.classList.contains('is-offline'));
});

test('once every tile settles the fast backoff resets, even without a fresh drop', async () => {
  const { document, sandbox } = hubWithTiles([CAM1, CAM2]);
  const timers = captureTimers(sandbox);
  const retries = () => timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms));
  sandbox.fetch = async (url) => ({ ok: !String(url).includes('src=cam2') });
  const t2 = document.querySelector('.tile-camera[data-cam="cam2"]');
  for (let i = 0; i < 6; i++) {   // cam2 down from the start: backoff used up
    retries().forEach((t) => { t.done = true; });
    vm.runInContext('camRetryTimer = null;', sandbox);
    await sandbox.probeCamera();
  }
  // everything settles: cam2 hidden away, cam1 long started and live
  t2.offsetParent = null;
  document.querySelector('.tile-camera[data-cam="cam1"]').querySelector('.cam-frame')._camStartedAt = Date.now() - 60000;
  vm.runInContext('camRetryTimer = null;', sandbox);
  await sandbox.probeCamera();
  const n = retries().length;
  // cam2 shown again, still down: it was offline already (no fresh drop),
  // so only the settle reset can give it the 3s retry
  t2.offsetParent = {};
  await sandbox.probeCamera();
  assert.equal(retries().length, n + 1);
  assert.equal(retries().at(-1).ms, 3000);
});

test('a hidden page arms no fast re-probe, and coming back probes at once', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  const retries = () => timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms));
  const probes = [];
  sandbox.fetch = async (url) => { probes.push(String(url)); return { ok: false }; };
  document.visibilityState = 'hidden';
  await sandbox.probeCamera();
  assert.equal(retries().length, 0, 'nobody is watching: no fast lane');
  const n = probes.length;
  document.visibilityState = 'visible';
  fire('visibilitychange');
  await flush();
  assert.ok(probes.slice(n).some((u) => u.includes('camera.jpg?src=cam1')), 'probed on return');
  assert.deepEqual(retries().map((t) => t.ms), [3000], 'and the backoff starts over');
});

test('coming back to the page restarts each player\'s judging (a paused video is not frozen)', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 10 * 60000;
  frame.src = '/wr/cam1#slept';
  ageLook(frame);
  // the phone slept with no probe running while hidden, then woke
  document.visibilityState = 'hidden'; fire('visibilitychange');
  document.visibilityState = 'visible'; fire('visibilitychange');
  await flush();
  assert.equal(frame.src, '/wr/cam1#slept', 'not reloaded on the first probe back');
});

test('one camera whose tile update throws does not stop the others or the fast lane', async () => {
  const { document, sandbox } = hubWithTiles([CAM1, CAM2]);
  const timers = captureTimers(sandbox);
  sandbox.fetch = async () => ({ ok: true });
  const t1 = document.querySelector('.tile-camera[data-cam="cam1"]');
  t1.querySelector = () => { throw new Error('broken tile'); };   // its update will throw
  await assert.doesNotReject(sandbox.probeCamera());
  const t2 = document.querySelector('.tile-camera[data-cam="cam2"]');
  assert.ok(!t2.classList.contains('is-offline'), 'the other camera still updated');
  assert.ok(timers.some((t) => t.ms === 3000), 'and a retry is armed');
});

test('a player element that never built its <video> is an error once its start window ends', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const vs = { querySelector: (sel) => (sel === '.mode' ? { textContent: '' } : null) };
  frame.contentDocument = { readyState: 'complete', location: { href: 'http://hub/go2rtc/stream.html' },
                            querySelector: (sel) => (sel === 'video-stream' ? vs : null) };
  frame.src = '/wr/cam1#no-video';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#no-video', 'not inside its start window');
  assert.ok(!tile.classList.contains('is-offline'));
  frame._camStartedAt = Date.now() - 16000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1', 'then reloaded');
});

test('opening the Cameras tab starts every tile\'s judging over (its videos painted nothing while hidden)', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();   // baseline
  frame._camStartedAt = Date.now() - 10 * 60000;
  frame.src = '/wr/cam1#tab';
  ageLook(frame);                // left the tab and came back within one beat
  sandbox.setTab('cams');
  await flush();
  ageLook(frame);
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#tab', 'no reload on return to the tab');
});

test('coming back to the page while a probe is in flight queues one follow-up probe', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const held = [];
  let calls = 0;
  sandbox.fetch = (url) => {
    if (!String(url).includes('camera.jpg')) return Promise.resolve({ ok: true });
    calls++;
    return new Promise((r) => held.push(() => r({ ok: true })));
  };
  await flush();
  sandbox.scheduledProbeCamera();   // a run held open (a sleeping phone's fetch)
  await flush();
  const n = calls;
  document.visibilityState = 'visible';
  fire('visibilitychange');
  await flush();
  assert.equal(calls, n, 'not stacked on the run in flight');
  held.splice(0).forEach((r) => r());
  for (let i = 0; i < 6; i++) await flush();
  assert.equal(calls, n + 1, 'the queued probe runs once that one ends');
});

test('a stale look restarts the start window, so the next still look is not reloaded', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 10 * 60000;
  frame.src = '/wr/cam1#throttled';
  ageLook(frame, 5 * 60000);
  await sandbox.probeCamera();      // stale: new baseline
  ageLook(frame);
  await sandbox.probeCamera();      // video has not resumed yet, 5s later
  assert.equal(frame.src, '/wr/cam1#throttled', 'inside the fresh start window: no reload');
  assert.ok(!tile.classList.contains('is-offline'));
});

test('a throwing tile on its own keeps the fast lane armed', async () => {
  const { document, sandbox } = hubWithTiles([CAM1, CAM2]);
  sandbox.fetch = async () => ({ ok: true });
  const t2 = document.querySelector('.tile-camera[data-cam="cam2"]');
  const f2 = t2.querySelector('.cam-frame');
  await sandbox.probeCamera();
  const p = fakePlayer(f2, { frames: 10 });
  await sandbox.probeCamera();
  f2._camStartedAt = Date.now() - 60000;
  p.frames = 50; ageLook(f2);
  const timers = captureTimers(sandbox);
  vm.runInContext('camRetryTimer = null; camRetryStep = 0;', sandbox);
  const t1 = document.querySelector('.tile-camera[data-cam="cam1"]');
  t1.querySelector = () => { throw new Error('broken tile'); };
  await sandbox.probeCamera();
  assert.ok(timers.some((t) => t.ms === 3000), 'only the throw is unsettled, and it arms a retry');
});

test('coming back to the page resets a used-up fast backoff', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  const retries = () => timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms));
  sandbox.fetch = async () => ({ ok: false });
  for (let i = 0; i < 6; i++) {
    retries().forEach((t) => { t.done = true; });
    vm.runInContext('camRetryTimer = null;', sandbox);
    await sandbox.probeCamera();
  }
  const n = retries().length;
  vm.runInContext('camRetryTimer = null;', sandbox);
  document.visibilityState = 'hidden'; fire('visibilitychange');
  document.visibilityState = 'visible'; fire('visibilitychange');
  await flush(); await flush();
  assert.equal(retries().length, n + 1);
  assert.equal(retries().at(-1).ms, 3000);
});

test('a camera back up over a frozen player reloads at once, not after its backoff', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  fakePlayer(frame, { frames: 100 });
  await sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 60000;
  up = false; ageLook(frame);
  await sandbox.probeCamera();          // offline, reconnect queued
  assert.equal(frame.dataset.reconnect, '1');
  frame._camStalls = 3;                 // long backoff: only the reconnect path reloads now
  frame.src = '/wr/cam1#frozen';
  up = true; ageLook(frame);
  await sandbox.probeCamera();          // camera answers, picture still frozen
  assert.equal(frame.src, '/wr/cam1', 'fresh connect on recovery');
  assert.ok(!frame.dataset.reconnect);
});

test('the reload cap is 240s: not reloaded at 239s', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  frame._camStalls = 10;
  frame.src = '/wr/cam1#capped';
  frame._camStartedAt = Date.now() - 239000;
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#capped');
});

test('a player page still loading is not an error', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = { readyState: 'loading', location: { href: 'http://hub/go2rtc/stream.html' }, querySelector: () => null };
  await sandbox.probeCamera();
  assert.ok(!tile.classList.contains('is-offline'), 'still loading: probe answers, LIVE');
});

test('the clock-to-frames switch is a baseline, not a play', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0 });
  p.currentTime = 3;
  await sandbox.probeCamera();         // clock baseline
  frame._camStalls = 2;
  frame._camStartedAt = Date.now() - 10 * 60000;   // a real play now would clear the backoff
  frame.src = '/wr/cam1#switch';
  p.frames = 40; ageLook(frame);
  await sandbox.probeCamera();         // first frame counted: kinds differ
  assert.equal(frame._camStalls, 2, 'the switch itself is not a play');
  assert.equal(frame.src, '/wr/cam1#switch', 'nor a stuck verdict');
});

test('a starting tile whose camera answers is looked at again in 2s until it is seen playing', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  const quick = () => timers.filter((t) => t.ms === 2000 && !t.done);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();   // stream just started
  assert.equal(quick().length, 1, 'a quick look is armed');
  await sandbox.probeCamera();
  assert.equal(quick().length, 1, 'one at a time');
  const p = fakePlayer(frame, { frames: 10 });
  quick().forEach((t) => { t.done = true; t.fn(); });
  await flush(); await flush();
  assert.equal(quick().length, 1, 'still not seen playing: another');
  p.frames = 60;
  ageLook(frame);
  quick().forEach((t) => { t.done = true; t.fn(); });
  await flush(); await flush();
  assert.equal(quick().length, 0, 'seen playing: no more quick looks');
});

test('no quick look for a camera that does not answer, one long started, or on a hidden page', async () => {
  const down = hubWithTiles([CAM1]);
  let timers = captureTimers(down.sandbox);
  liveTile(down.sandbox, down.document, false);
  await down.sandbox.probeCamera();
  assert.equal(timers.filter((t) => t.ms === 2000).length, 0, 'down camera: the fast lane handles it');

  const old = hubWithTiles([CAM1]);
  const { frame } = liveTile(old.sandbox, old.document);
  await old.sandbox.probeCamera();
  frame._camStartedAt = Date.now() - 31000;
  timers = captureTimers(old.sandbox);
  vm.runInContext('if (camStartTimer) clearTimeout(camStartTimer); camStartTimer = null;', old.sandbox);
  await old.sandbox.probeCamera();
  assert.equal(timers.filter((t) => t.ms === 2000).length, 0, 'past CAM_STARTING_MS: none');

  const hid = hubWithTiles([CAM1]);
  timers = captureTimers(hid.sandbox);
  liveTile(hid.sandbox, hid.document);
  hid.document.visibilityState = 'hidden';
  await hid.sandbox.probeCamera();
  assert.equal(timers.filter((t) => t.ms === 2000).length, 0, 'hidden page: none');
});

// Kills: queued flag never cleared (scheduledProbeCamera's finally), which makes
// the follow-up re-queue itself forever: back-to-back snapshot probes nonstop.
test('a queued follow-up probe runs once, then the lane goes quiet (no endless probe loop)', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const held = [];
  let calls = 0;
  sandbox.fetch = (url) => {
    if (!String(url).includes('camera.jpg')) return Promise.resolve({ ok: true });
    calls++;
    return new Promise((r) => held.push(() => r({ ok: true })));
  };
  await flush();
  sandbox.scheduledProbeCamera();   // a run held open
  await flush();
  const n = calls;
  document.visibilityState = 'visible';
  fire('visibilitychange');         // queues one follow-up
  for (let round = 0; round < 8; round++) {
    held.splice(0).forEach((r) => r());   // every probe answers, including follow-ups
    for (let i = 0; i < 4; i++) await flush();
  }
  assert.equal(calls, n + 1, 'exactly one follow-up, not a probe loop');
});

// Kills: queue honoured for every caller (`if (queue)` dropped). A timer-driven
// tick that lands on a run in flight must be dropped, not queued.
test('a timer tick that lands on a run in flight is dropped, not queued', async () => {
  const { sandbox } = hubWithTiles([CAM1]);
  const held = [];
  let calls = 0;
  sandbox.fetch = (url) => {
    if (!String(url).includes('camera.jpg')) return Promise.resolve({ ok: true });
    calls++;
    return new Promise((r) => held.push(() => r({ ok: true })));
  };
  await flush();
  sandbox.scheduledProbeCamera();   // in flight
  await flush();
  const n = calls;
  sandbox.scheduledProbeCamera();   // the fast lane / beat ticking meanwhile
  held.splice(0).forEach((r) => r());
  for (let i = 0; i < 6; i++) await flush();
  assert.equal(calls, n, 'no follow-up for a plain scheduled tick');
});

// Kills: the 2s start check calling probeCamera() directly. It must go through
// scheduledProbeCamera so it never stacks a probe on a run in flight.
test('the 2s start check never stacks a probe on a run in flight', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  liveTile(sandbox, document);
  await sandbox.probeCamera();      // stream just started: quick look armed
  const quick = timers.find((t) => t.ms === 2000 && !t.done);
  assert.ok(quick, 'a quick look is armed');
  const held = [];
  let calls = 0;
  sandbox.fetch = (url) => {
    if (!String(url).includes('camera.jpg')) return Promise.resolve({ ok: true });
    calls++;
    return new Promise((r) => held.push(() => r({ ok: true })));
  };
  sandbox.scheduledProbeCamera();   // a run held open (slow Wyze snapshot)
  await flush();
  const n = calls;
  quick.done = true;
  quick.fn();                       // the quick look fires meanwhile
  await flush();
  assert.equal(calls, n, 'skipped while a run is in flight');
});

// Kills: dropping `typeof r.framesDecoded === 'number'`. A video inbound-rtp
// report can exist before its first decoded frame without the field; summing
// undefined gives NaN, NaN !== NaN reads as "playing" forever: LIVE over black
// and the backoff never builds.
test('a video stats report with no framesDecoded yet counts 0, so a black picture is stuck', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 0, decoded: 0 });
  frame.contentDocument.querySelector('video-stream').pc.getStats = async () => new Map([
    ['v', { type: 'inbound-rtp', kind: 'video' }],   // no framesDecoded field yet
  ]);
  p.currentTime = 2;
  await sandbox.probeCamera();      // baseline
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#black';
  p.currentTime = 9;                // the clock runs on over nothing
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'no LIVE over a black picture');
  assert.equal(frame.src, '/wr/cam1', 'reloaded');
});

// Kills: badge order flipped so "no video" wins over "offline". A camera that
// gave up and then stops answering is offline, which is the more useful word.
test('a gave-up camera that stops answering says "offline", not "no video"', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  fakePlayer(frame, { mode: 'error' });
  for (let i = 0; i < 3; i++) { frame._camStartedAt = Date.now() - 10 * 60000; await sandbox.probeCamera(); }
  await sandbox.probeCamera();
  assert.equal(tile.querySelector('.tile-offline').textContent, 'no video', 'precondition: gave up');
  up = false;
  await sandbox.probeCamera();
  assert.equal(tile.querySelector('.tile-offline').textContent, 'offline');
});

// Kills: pastStart measured against CAM_ERROR_MS (5s) instead of CAM_STALL_MS
// (15s). A player element still building its <video> at 6s is not an error yet;
// a cold Wyze connect takes seconds.
test('a player with no <video> yet, 6s in, is still inside its start window', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const vs = { querySelector: (sel) => (sel === '.mode' ? { textContent: '' } : null) };
  frame.contentDocument = { readyState: 'complete', location: { href: 'http://hub/go2rtc/stream.html' },
                            querySelector: (sel) => (sel === 'video-stream' ? vs : null) };
  frame._camStartedAt = Date.now() - 6000;
  frame.src = '/wr/cam1#building';
  await sandbox.probeCamera();
  assert.equal(frame.src, '/wr/cam1#building', 'not reloaded at 6s');
  assert.ok(!tile.classList.contains('is-offline'), 'still LIVE while it starts');
});

// Kills: the fast-lane `unsettled` argument ignoring `starting`. An unreadable
// player (null contentDocument) 20s after start is not unsettled by any other
// rule, but it is still starting, so the CAM_RETRY_MS lane stays armed.
test('a tile still starting keeps the fast re-probe armed even when its player cannot be read', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  frame.contentDocument = null;
  frame._camStartedAt = Date.now() - 20000;   // past CAM_STALL_MS, inside CAM_STARTING_MS
  vm.runInContext('if (camRetryTimer) clearTimeout(camRetryTimer); camRetryTimer = null; camRetryStep = 0;', sandbox);
  const timers = captureTimers(sandbox);
  await sandbox.probeCamera();
  assert.ok(timers.some((t) => t.ms === 3000), 'fast lane armed while starting');
});

// Kills: resetCamLook not clearing _camPlayedSinceStart. A tile that played,
// froze and was reloaded must get the 2s quick look again after the reload;
// otherwise LIVE (or the next reload) waits on the slow backoff, the exact
// delay CAM_START_CHECK_MS exists to remove.
test('a reloaded tile that had played before gets the 2s quick look again', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();      // baseline
  p.frames = 60; ageLook(frame);
  await sandbox.probeCamera();      // seen playing
  assert.equal(frame._camPlayedSinceStart, true, 'precondition: played');
  frame._camStartedAt = Date.now() - 16000;
  frame.src = '/wr/cam1#frozen';
  ageLook(frame);
  const timers = captureTimers(sandbox);
  vm.runInContext('if (camStartTimer) clearTimeout(camStartTimer); camStartTimer = null;', sandbox);
  await sandbox.probeCamera();      // frozen past its window: reloaded
  assert.equal(frame.src, '/wr/cam1', 'precondition: reloaded');
  assert.ok(timers.some((t) => t.ms === 2000 && !t.done), 'quick look armed for the fresh connect');
});

// Kills: the after-probe look dropped (looks = [before, null]). Every existing
// test passes without it because their probes answer instantly. A slow probe
// is what it is for: the video moved only while the snapshot was failing.
test('a video that moves during a slow, failing probe is seen playing in that same cycle', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 10 });
  await sandbox.probeCamera();      // baseline at 10
  frame._camStartedAt = Date.now() - 60000;
  ageLook(frame);
  sandbox.fetch = async () => {     // snapshot times out after a few seconds...
    await flush();                  // (the before-look has landed by now)
    p.frames = 60; ageLook(frame);  // ...while the stream decodes on
    return { ok: false };
  };
  await sandbox.probeCamera();      // before-look: still 10 (stuck); after-look: 60
  assert.ok(!tile.classList.contains('is-offline'), 'the after-probe look saw it play');
  assert.ok(!frame.dataset.reconnect, 'no reconnect for a playing stream');
});

// Kills: a throwing contentDocument getter returning early (no warning).
// The commit message promises the cross-origin warning for both shapes.
test('a contentDocument getter that throws is warned about once too', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  Object.defineProperty(frame, 'contentDocument', { get() { throw new Error('SecurityError'); } });
  const warns = [];
  sandbox.console = { warn: (...a) => warns.push(a.join(' ')), error() {}, log() {} };
  await sandbox.probeCamera();
  await sandbox.probeCamera();
  assert.equal(warns.filter((w) => w.includes('cannot read its player')).length, 1);
});

// Kills: a demo tile reporting `starting`. Placeholder tiles have no stream
// and must arm no quick look (it would spin every 2s for nothing).
test('demo camera tiles arm no quick look', async () => {
  const { sandbox } = hubWithTiles([{ ...CAM1, demo: true }]);
  const timers = captureTimers(sandbox);
  sandbox.fetch = async () => ({ ok: true });
  await sandbox.probeCamera();
  assert.equal(timers.filter((t) => t.ms === 2000).length, 0);
});

// ---- Drafts from the 4fca41e mutation pass (paste after the camera tests) ----

test('a fallback from one element counter to another is a new baseline, not a play', async () => {
  // quality -> painted: both have no connection, so only the counter's kind
  // tells them apart. A jump across it must not keep a failing camera LIVE.
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { frames: 200 });
  await sandbox.probeCamera();      // baseline: playback quality 200
  up = false;
  p.frames = 0; p.moz = 300;        // quality stops reporting; painted takes over
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'snapshot failed and nothing comparable moved');
});

test('the clock giving way to the first painted frame is a new baseline, not a play', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, {});  // no frame counters yet: the clock
  p.currentTime = 4;
  await sandbox.probeCamera();      // baseline: clock 4
  up = false;
  p.moz = 50;                       // first painted frames
  ageLook(frame);
  await sandbox.probeCamera();
  assert.ok(tile.classList.contains('is-offline'), 'clock -> frame count is not comparable');
});

test('a player torn down mid-read (its counters throw) gives no look and keeps the old baseline', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { moz: 10 });
  await sandbox.probeCamera();      // baseline: painted 10
  const baseline = frame._camLook;
  const video = frame.contentDocument.querySelector('video-stream').querySelector('video');
  Object.defineProperty(video, 'mozPaintedFrames', { get() { throw new Error('dead object'); } });
  ageLook(frame);
  assert.equal(await sandbox.camPlayerState(frame), null, 'no look, and no throw');
  assert.equal(frame._camLook, baseline, 'the old baseline is kept');
  await sandbox.probeCamera();      // the probe carries on
  assert.ok(!tile.classList.contains('is-offline'), 'no verdict and the snapshot answers: still LIVE');
});

test('a judging restart never keeps LIVE for a camera that stopped answering', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  let up = true;
  const { tile, frame } = liveTile(sandbox, document, () => up);
  await sandbox.probeCamera();
  const p = fakePlayer(frame, { decoded: 10 });
  await sandbox.probeCamera();
  p.decoded = 90; ageLook(frame);
  await sandbox.probeCamera();      // seen playing: LIVE
  assert.ok(!tile.classList.contains('is-offline'));
  document.visibilityState = 'hidden'; fire('visibilitychange');
  document.visibilityState = 'visible'; fire('visibilitychange');
  await flush(); await flush();
  up = false;
  await sandbox.probeCamera();      // no verdict yet, and the snapshot fails
  assert.ok(tile.classList.contains('is-offline'), 'not answering: offline, restart or not');
});

test('a judging restart never turns a "connecting" tile with past reloads LIVE', async () => {
  const { document, sandbox, fire } = hubWithTiles([CAM1]);
  const { tile, frame } = liveTile(sandbox, document);
  await sandbox.probeCamera();
  fakePlayer(frame, { decoded: 10 });
  frame._camStalls = 1;             // a reload already failed
  await sandbox.probeCamera();      // baseline only: must be seen playing first
  assert.ok(tile.classList.contains('is-offline'));
  document.visibilityState = 'hidden'; fire('visibilitychange');
  document.visibilityState = 'visible'; fire('visibilitychange');
  await flush(); await flush();
  await sandbox.probeCamera();      // a judging restart, still no verdict
  assert.ok(tile.classList.contains('is-offline'), 'still "connecting" until it is seen to play');
});

test('the settle clock starts at the real load, set by the load itself', async () => {
  // Same story as "judging restarts do not move the settle clock", but the
  // load time comes from startCamFrame, not from the test.
  const { document, sandbox } = hubWithTiles([CAM1]);
  vm.runInContext('var __camOff = 0, __camNow = Date.now; Date.now = () => __camNow() + __camOff;', sandbox);
  const { frame } = liveTile(sandbox, document);
  try {
    await sandbox.probeCamera();      // the real load
    const p = fakePlayer(frame, { decoded: 10 });
    frame._camStalls = 2;
    vm.runInContext('__camOff = 61000;', sandbox);   // a minute later...
    sandbox.setTab('cams');                          // ...a judging restart
    await flush(); await flush();
    await sandbox.probeCamera();
    p.decoded = 80; ageLook(frame);
    await sandbox.probeCamera();
    assert.equal(frame._camStalls, 0, 'playing a minute after its load: settled');
  } finally {
    vm.runInContext('Date.now = __camNow;', sandbox);
  }
});

test('a camera that drops later gets the fast re-probe even after another used it up', async () => {
  const { document, sandbox } = hubWithTiles([CAM1, CAM2]);
  const timers = captureTimers(sandbox);
  const down = new Set(['cam2']);
  sandbox.fetch = async (url) => ({ ok: !down.has(String(url).match(/src=([^&]+)/)[1]) });
  const retries = () => timers.filter((t) => [3000, 6000, 12000, 24000].includes(t.ms));
  for (let i = 0; i < 6; i++) {   // cam2 stays down: the backoff runs out
    retries().forEach((t) => { t.done = true; });
    vm.runInContext('camRetryTimer = null;', sandbox);
    await sandbox.probeCamera();
  }
  const before = retries().length;
  const t1 = document.querySelector('.tile-camera[data-cam="cam1"]');
  t1.querySelector('.cam-frame')._camStartedAt = Date.now() - 60000;
  await sandbox.probeCamera();
  assert.equal(retries().length, before, 'backoff used up while only cam2 is down');
  down.add('cam1');   // a NEW drop
  await sandbox.probeCamera();
  assert.equal(retries().at(-1).ms, 3000, 'the new drop restarts the backoff at 3s');
});

// A camera with a distinct HD twin (Protect-style) vs one without (Wyze-style).
// has_hd is the backend's explicit signal — the tile/full URLs always differ by
// query string, so the frontend must not infer "has HD" from them.
const HD_CAM = { src: 'drive', label: 'Driveway', tile: '/wr/drive',
                 full: '/wr/drive_hd', has_hd: true, hd_src: 'drive_hd' };
const NO_HD_CAM = { src: 'yard', label: 'Yard', tile: '/wr/yard',
                    full: '/wr/yard', has_hd: false, hd_src: 'yard' };
// A few more than hub.js's CAM_HD_TRIES (12), so the give-up path is reached.
const CAM_HD_TRIES_FOR_TEST = 14;

// A scoped view of the sandbox's base timer recorder (newHub): sees only the
// timers armed AFTER this call, so tests can drive the HD-upgrade timers
// deterministically. The view shares the base recorder's timer objects, so
// clearTimeout's global 1-based ids stay coherent and a done-mark (cancelled
// or fired — production armIdle relies on clearTimeout to defuse a pending
// return-home) shows up in the view too.
function captureTimers(sandbox) {
  const view = [];
  sandbox.__timerTaps.push(view);
  return view;
}
const nextTimer = (timers, ms) => timers.find((t) => t.ms === ms && !t.done);

test('camera full-screen shows the warm stream first, HD twin stacked in front (transparent)', () => {
  const { document, sandbox } = newHub();
  captureTimers(sandbox);
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:drive');

  // No cold 4K black wait: the already-warm tile stream is the visible base, and
  // the HD twin is stacked in front, transparent, NOT yet revealed.
  const content = document.getElementById('overlay-content');
  assert.equal(content.children.length, 2, 'warm base stream + HD upgrade layer');
  assert.equal(content.children[0].src, '/wr/drive', 'the warm tile stream shows first (instant)');
  assert.equal(content.children[1].src, '/wr/drive_hd', 'the HD twin loads in front');
  assert.ok(content.children[1].classList.contains('cam-hd-upgrade'), 'HD is the upgrade layer');
  assert.ok(!content.children[1].classList.contains('ready'),
    'HD is NOT revealed until its stream is probed live');
});

test('camera full-screen: the warm stream and its HD twin share one zoom, and a touch restarts the idle timer', () => {
  const { sandbox } = newHub();
  captureTimers(sandbox);
  const zooms = [];
  sandbox.camZoom = (host, onUse) => { const z = { host, onUse, srcs: [], add(f) { this.srcs.push(f.src); return f; } }; zooms.push(z); return z; };
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}, ${JSON.stringify(NO_HD_CAM)}] };`, sandbox);
  sandbox.openOverlay('camera:drive');
  sandbox.openOverlay('camera:yard');
  assert.deepEqual(zooms.map((z) => z.srcs), [['/wr/drive', '/wr/drive_hd'], ['/wr/yard']]);
  assert.equal(zooms[0].onUse, sandbox.armIdle);
});

test('openOverlay("cameras-page") renders the 2x2 grid and probes the streams after open', () => {
  const { document, sandbox } = newHub();
  captureTimers(sandbox);
  const started = [];   // probe fetches issued synchronously by this open
  sandbox.fetch = (url) => { started.push(String(url)); return new Promise(() => {}); };
  vm.runInContext(
    "links = { camera_page: [" +
    "{ src:'a', label:'Drive', tile:'/wr/a', full:'/wr/a', has_hd:false, hd_src:'a' }," +
    "{ src:'b', label:'Mail', tile:'/wr/b', full:'/wr/b', has_hd:false, hd_src:'b' } ] };", sandbox);

  sandbox.openOverlay('cameras-page');

  const content = document.getElementById('overlay-content');
  assert.match(content.innerHTML, /class="camera-page"/, 'renders the full-screen grid container');
  assert.match(content.innerHTML, /data-cam="a"/);
  assert.match(content.innerHTML, /data-cam="b"/);
  // each grid tile still opens that single camera full-screen when tapped
  assert.match(content.innerHTML, /data-overlay="camera:a"/);
  assert.ok(document.getElementById('overlay').classList.contains('open'), 'overlay opened');
  // The streams must be probed once the overlay is open — deleting the probe
  // call would leave every grid tile permanently offline in production.
  const srcs = started.map((u) => u.match(/src=([^&]+)/)[1]).sort();
  assert.deepEqual(srcs, ['a', 'b'], 'probeCamera fired for the grid after open');
});

// ---- openOverlay feature-off guards (Task: chores/todos toggle) ----

test('openOverlay("chores"): feature OFF -> overlay does not open, no half-init state', () => {
  const { document, sandbox } = newHub();
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: false, group: 'feature' },
    { id: 'todos', enabled: true, group: 'feature' },
  ] });

  sandbox.openOverlay('chores');

  const content = document.getElementById('overlay-content');
  assert.equal(content.innerHTML, '', '#overlay-content left untouched');
  assert.ok(!document.getElementById('overlay').classList.contains('open'),
    'overlay never opened');
  assert.ok(!document.body.classList.contains('overlay-open'));
  assert.equal(vm.runInContext('openView', sandbox), null,
    'openView must stay null on a guarded return, or a later refresh path ' +
    '(e.g. openView === "chores") fires against a host that was never opened');
});

test('openOverlay("todos"): feature OFF -> overlay does not open, no half-init state', () => {
  const { document, sandbox } = newHub();
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'todos', enabled: false, group: 'feature' },
  ] });

  sandbox.openOverlay('todos');

  const content = document.getElementById('overlay-content');
  assert.equal(content.innerHTML, '', '#overlay-content left untouched');
  assert.ok(!document.getElementById('overlay').classList.contains('open'),
    'overlay never opened');
  assert.equal(vm.runInContext('openView', sandbox), null);
});

test('openOverlay("chores"): feature ABSENT from a non-empty payload fails OPEN (does open)', () => {
  const { document, sandbox } = newHub();
  sandbox.renderIntegrations({ integrations: [
    { id: 'cameras', enabled: true, group: 'integration' },
  ] });

  sandbox.openOverlay('chores');

  const content = document.getElementById('overlay-content');
  assert.match(content.innerHTML, /id="chores-full"/, 'overlay content painted');
  assert.ok(document.getElementById('overlay').classList.contains('open'), 'overlay opened');
  assert.equal(vm.runInContext('openView', sandbox), 'chores');
});

test('opening an overlay locks page scroll (body.overlay-open); closing unlocks it', () => {
  const { document, sandbox } = newHub();
  captureTimers(sandbox);
  sandbox.fetch = () => new Promise(() => {});   // probe hangs; irrelevant here
  vm.runInContext(
    "links = { camera_page: [{ src:'a', label:'A', tile:'/t', full:'/f' }] };", sandbox);

  sandbox.openOverlay('cameras-page');
  assert.ok(document.body.classList.contains('overlay-open'),
    'page scroll is locked while the overlay is open (no wall scrollbar behind it)');

  sandbox.scrollCalls.length = 0;
  document.scrollingElement.scrollTop = 700;
  sandbox.closeOverlay();
  assert.ok(!document.body.classList.contains('overlay-open'),
    'page scroll is restored when the overlay closes');
  // coming home from an overlay also lands at the top of the page
  assert.deepEqual(sandbox.scrollCalls.at(-1), [0, 0], 'closeOverlay scrolls to top');
  assert.equal(document.scrollingElement.scrollTop, 0, 'closeOverlay resets the scroller');
});

test('idle auto-return closes every modal, not just the overlay (a stranded editor must not block the deploy reload)', () => {
  const { document, sandbox } = newHub();
  const timers = captureTimers(sandbox);

  sandbox.openOverlay('chores');   // arms the idle timer for the 'chores' view

  // Simulate an editor / delete-confirm / event-detail modal left open over
  // the overlay: each is a fixed sibling of #overlay, reachable only while
  // an overlay is open (openChoreEditor/openDeleteConfirm/openEventDetail all
  // gate their own armIdle() on `openView`).
  document.getElementById('chore-modal').classList.remove('hidden');
  document.getElementById('confirm-modal').classList.remove('hidden');
  document.getElementById('ev-modal').classList.remove('hidden');

  const idleMs = sandbox.idleReturnMs('chores');
  const idle = timers.find((t) => t.ms === idleMs && !t.done);
  assert.ok(idle, 'idle timer armed while the overlay is open');
  idle.done = true;
  idle.fn();   // idle fires

  assert.ok(!document.getElementById('overlay').classList.contains('open'), 'overlay closes');
  assert.ok(document.getElementById('chore-modal').classList.contains('hidden'), 'chore editor closes too');
  assert.ok(document.getElementById('confirm-modal').classList.contains('hidden'), 'delete confirm closes too');
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'), 'event detail closes too');
  assert.equal(vm.runInContext('openView', sandbox), null, 'openView cleared');
  assert.ok(!sandbox.wallBusy(),
    'wallBusy() no longer sees a stranded modal, so the deploy auto-reload can proceed');
});

test('idle-return OFF: an opened overlay does NOT arm the auto-return timer', () => {
  // A personal phone / TV that opted out (data-idle-return="off") must stay on
  // the page it opened — armIdle arms no timer, so nothing yanks it home.
  const { document, sandbox } = newHub();
  document.documentElement.setAttribute('data-idle-return', 'off');
  const timers = captureTimers(sandbox);

  sandbox.openOverlay('chores');

  const idleMs = sandbox.idleReturnMs('chores');
  assert.ok(!nextTimer(timers, idleMs),
    'no idle auto-return timer is armed when this device has opted out');
});

test('idle-return default (ON): an opened overlay still arms the auto-return timer', () => {
  // The shared wall keeps its existing behavior when nothing opted out.
  const { document, sandbox } = newHub();
  // no data-idle-return attribute set at all -> defaults to ON
  const timers = captureTimers(sandbox);

  sandbox.openOverlay('chores');

  assert.ok(nextTimer(timers, sandbox.idleReturnMs('chores')),
    'the wall still drifts home by default');
});

test('flipping Auto-return OFF while an overlay is open clears the pending return-home timer', () => {
  // The exact case this feature exists for: someone is READING a full-screen
  // view, then opts this device out. The click handler re-runs armIdle, which
  // must defuse the already-armed timer so it never fires and yanks them home.
  const { document, sandbox } = newHub();
  const timers = captureTimers(sandbox);
  sandbox.openOverlay('chores');                  // ON by default -> timer armed
  const idleMs = sandbox.idleReturnMs('chores');
  assert.ok(nextTimer(timers, idleMs), 'a return-home timer is armed while ON');

  document.documentElement.setAttribute('data-idle-return', 'off');
  sandbox.armIdle();                              // what the toggle's click branch runs

  assert.ok(!nextTimer(timers, idleMs),
    'the pending timer was cleared and none re-armed once opted out');
});

function seedThemePopWithIdle(document) {
  const el = document.createElement('div');
  el._id = 'theme-pop';
  el.innerHTML =
    '<div class="theme-ctl">'
    + '<button type="button" data-idle-set="on">On</button>'
    + '<button type="button" data-idle-set="off">Off</button>'
    + '</div>';
  return el;
}

test('applyHouseTheme stamps the house layout + idle-return on an un-overridden device', () => {
  // The house config can set a default layout / idle auto-return for fresh
  // devices; applyHouseTheme must re-stamp them like it does mode/accent/columns
  // (this was the gap the FH_THEME fallback promised but never delivered).
  const { sandbox } = newHub();
  const stamped = {};
  sandbox.stampLayout = (v) => { stamped.layout = v; };
  sandbox.stampIdleReturn = (v) => { stamped.idle = v; };
  // no sandbox.localStorage -> noOverride fails open to "no local choice"
  sandbox.applyHouseTheme({ layout: 'desktop', idleReturn: 'off' });

  assert.equal(stamped.layout, 'desktop', 'house layout stamped on a fresh device');
  assert.equal(stamped.idle, 'off', 'house idle-return stamped on a fresh device');
});

test('applyHouseTheme does NOT override a device that already chose layout/idle-return', () => {
  const { sandbox } = newHub();
  const stamped = {};
  sandbox.stampLayout = (v) => { stamped.layout = v; };
  sandbox.stampIdleReturn = (v) => { stamped.idle = v; };
  // this device saved its own choices -> the house default must not clobber them
  sandbox.localStorage = {
    getItem: (k) => (k === 'fh.layout' || k === 'fh.idleReturn') ? 'auto' : null,
  };
  sandbox.applyHouseTheme({ layout: 'desktop', idleReturn: 'off' });

  assert.equal(stamped.layout, undefined, 'a device layout choice is left alone');
  assert.equal(stamped.idle, undefined, 'a device idle-return choice is left alone');
});

test('openOverlay("cameras-page") with an empty camera_page shows a note, not a black grid', () => {
  const { document, sandbox } = newHub();
  captureTimers(sandbox);
  const started = [];
  sandbox.fetch = (url) => { started.push(String(url)); return new Promise(() => {}); };
  // Wall has a camera (so the button shows) but the grid list is empty.
  vm.runInContext(
    "links = { cameras: [{ src:'x', label:'X', tile:'/t', full:'/f' }], camera_page: [] };", sandbox);

  sandbox.openOverlay('cameras-page');

  const content = document.getElementById('overlay-content');
  assert.match(content.innerHTML, /camera-page-empty/, 'shows an explicit empty-state note');
  assert.ok(!content.innerHTML.includes('data-cam='), 'no camera tiles rendered');
  assert.ok(document.getElementById('overlay').classList.contains('open'), 'overlay still opens');
  assert.equal(started.length, 0, 'no probe fetches for an empty grid');
});

test('camera full-screen with no HD twin shows a single (already warm) stream, no upgrade', () => {
  const { document, sandbox } = newHub();
  captureTimers(sandbox);
  vm.runInContext(`links = { cameras: [${JSON.stringify(NO_HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:yard');

  const content = document.getElementById('overlay-content');
  assert.equal(content.children.length, 1, 'no distinct HD — one stream, no upgrade layer');
  assert.equal(content.children[0].src, '/wr/yard');
});

test('camera HD upgrade reveals only after the HD stream is probed live, then drops the base', async () => {
  const { document, sandbox } = newHub();
  const timers = captureTimers(sandbox);
  let hdProbes = 0;
  sandbox.fetch = async (url) => {
    if (String(url).includes('src=drive_hd')) hdProbes += 1;
    return { ok: true };   // HD snapshot answers -> stream is live
  };
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:drive');
  const content = document.getElementById('overlay-content');
  const hd = content.children[1];

  // fire the readiness poll — the FIRST check is scheduled immediately (0ms),
  // not a full CAM_HD_POLL_MS out: with a warm producer the HD answers fast,
  // and the old built-in 700ms head start added most of a second to every open
  await nextTimer(timers, 0).fn();
  assert.equal(hdProbes, 1, 'the HD stream (hd_src) was probed for readiness');
  assert.ok(hd.classList.contains('ready'), 'HD revealed once its snapshot answered');
  assert.equal(content.children.length, 2, 'the warm base is still up during the cross-fade');

  // the base is dropped only after the fade completes
  nextTimer(timers, 450).fn();
  assert.equal(content.children.length, 1, 'base removed after the HD faded in');
  assert.equal(content.children[0], hd, 'the HD stream is the one that remains');
});

test('a stale HD-upgrade probe is a no-op if the view changes while the probe is in flight', async () => {
  const { document, sandbox } = newHub();
  const timers = captureTimers(sandbox);
  // The user navigates away DURING the probe — the guard that matters is the
  // re-check AFTER the await, so simulate the switch inside the fetch itself.
  sandbox.fetch = async () => { vm.runInContext(`openView = 'camera:other';`, sandbox); return { ok: true }; };
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:drive');
  const hd = document.getElementById('overlay-content').children[1];

  await nextTimer(timers, 0).fn();   // probe runs; the view flips mid-await

  assert.ok(!hd.classList.contains('ready'),
    'a probe that resolves after the view changed must not reveal HD over the new view');
});

/* ---------------------------------------------------------- weather card */

// Mount a native weather slot and paint it. renderWeather writes into
// #weather-slot (built by buildPanels via innerHTML); the fake parser doesn't
// register parsed nodes by id, so pre-register a real host and paint into it —
// same trick the chores-full mount uses. Returns the slot's rendered markup.
function renderWeatherHtml(payload) {
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'weather-slot';
  document.body.appendChild(slot);   // appendChild registers it by id
  sandbox.renderWeather(payload);
  return { html: slot.innerHTML, document, sandbox };
}

const WX_GOOD = {
  available: true, temp: 74.8, unit: 'F', conditions: 'Clear & sunny', feels: 78,
  low: 59, high: 81, uv: 2, uv_desc: 'Low', aqi: 42, aqi_cat: 'Good',
  humidity: 57, dew_point: 58.5, spark: [70, 71, 73, 75, 78, 80, 79, 77], spark_now: 4, stale: false,
};
// UV 6 (high) + AQI 75 (moderate) both land in the amber 'warn' band.
const WX_WARN = {
  available: true, temp: 90, unit: 'F', conditions: 'Hazy', feels: 98,
  low: 75, high: 95, uv: 6, uv_desc: 'High', aqi: 75, aqi_cat: 'Moderate',
  humidity: 70, dew_point: 74, spark: [], stale: true,
};

test('fetchWeather: keeps the last good card through transient failures, gives up after the limit', async () => {
  const { document, sandbox } = newHub();
  await flush();   // let the load-time fetchWeather() (offline stub) settle first
  const slot = document.createElement('div');
  slot._id = 'weather-slot';
  document.body.appendChild(slot);
  // a good reading paints the card and resets the failure counter
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => WX_GOOD });
  await sandbox.fetchWeather();
  assert.match(slot.innerHTML, /class="temp num">74</, 'good card first');
  // the feed now blips: single failures must NOT blank the card
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchWeather();   // fail 1
  assert.match(slot.innerHTML, /class="temp num">74</, 'last-good retained after 1 fail');
  assert.doesNotMatch(slot.innerHTML, /unavailable/i);
  await sandbox.fetchWeather();   // fail 2
  assert.match(slot.innerHTML, /class="temp num">74</, 'last-good retained after 2 fails');
  // only after TILE_FAIL_LIMIT (3) consecutive misses does it fall back
  await sandbox.fetchWeather();   // fail 3
  assert.match(slot.innerHTML, /unavailable/i, 'gives up after the failure limit');
});

test('weather card renders temp, condition/feels and the five readings', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, wind: 6.4, wind_unit: 'mph', wind_dir: 'NW' });
  // the title opens the almanac
  assert.match(html, /class="shead-open"[^>]*data-overlay="panel:weather"[^>]*>Weather</);
  // big temp split into whole + ".<frac>°<unit>" (74 | .8°F), in the sky scene
  assert.match(html, /class="temp num">74</);
  assert.match(html, /class="deg num">\.8°F</);
  // conditions, then the feels-like reading; the "&" in the conditions string is escaped
  assert.match(html, /<div class="cond">Clear &amp; sunny<span class="feels">Feels 78°<\/span><\/div>/);
  // today's high/low live in the sky scene's corner readout
  assert.match(html, /<span class="hl-k">H<\/span> 81° <span class="hl-k">L<\/span> 59°/);
  // UV + AQI: the number is tinted to its band and the feed's category is the word under it
  assert.match(html, /<div class="rd"><div class="rd-v num st-good">2<\/div><div class="rd-k">UV<\/div><div class="rd-w">Low<\/div><\/div>/);
  assert.match(html, /<div class="rd-v num st-good">42<\/div><div class="rd-k">Air<\/div><div class="rd-w">Good<\/div>/);
  // humidity (no band, no word: outdoor RH carries no comfort scale)
  assert.match(html, /<div class="rd-v num">57%<\/div><div class="rd-k">Humidity<\/div><\/div>/);
  // dew point: rounded reading + its comfort word (58.5 -> Pleasant, no tint)
  assert.match(html, /<div class="rd-v num">59°<\/div><div class="rd-k">Dew point<\/div><div class="rd-w">Pleasant<\/div>/);
  // wind: rounded, with its unit, and where it is from
  assert.match(html, /<div class="rd-v num">6<small> mph<\/small><\/div><div class="rd-k">Wind<\/div><div class="rd-w">From NW<\/div>/);
  // five readings, always: a missing one is a dash, never a gap
  assert.equal((html.match(/<div class="rd">/g) || []).length, 5);
});

test('only the big temperature keeps its tenth: feels, high, low and UV are whole', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, temp: 48.2, feels: 43.3, high: 46.8, low: -0.2, uv: 0.15 });
  assert.match(html, /class="temp num">48</);
  assert.match(html, /Feels 43°</);
  assert.match(html, /<span class="hl-k">H<\/span> 47° <span class="hl-k">L<\/span> 0°</);
  assert.match(html, /<div class="rd-v num st-good">0<\/div><div class="rd-k">UV<\/div>/);
  // the color goes by the number shown, and a true/false is not a reading
  assert.match(renderWeatherHtml({ ...WX_GOOD, uv: 7.6 }).html, /<div class="rd-v num st-crit">8</);
  assert.match(renderWeatherHtml({ ...WX_GOOD, uv: false, uv_desc: '' }).html, /<div class="rd-v num">–<\/div><div class="rd-k">UV</);
  // not a number: escaped, never NaN
  assert.match(renderWeatherHtml({ ...WX_GOOD, feels: '<b>' }).html, /Feels &lt;b&gt;°/);
});

test('a dry-looking day with rain likely wears a sun with rain, not a bare sun', () => {
  const { sandbox } = newHub();
  const day = (cond, pp) => sandbox.wxForecastHtml([{ day: 'Thu', hi: 47, lo: 42, cond, pp }, { day: 'Fri', hi: 49, lo: 41, cond: 'Rain', pp: 90 }], 'F').split('wf-day')[1];
  for (const cond of ['Mainly Clear', 'Partly Cloudy']) {
    assert.match(day(cond, 50), /g-sunrain"[\s\S]*wg-sun[\s\S]*wg-cloud[\s\S]*wg-drop/, cond);
    for (const pp of [49, null, 'x']) assert.doesNotMatch(day(cond, pp), /wg-drop/, `${cond} ${pp}`);
  }
  assert.match(day('Overcast', 80), /g-cloudy/);
  assert.match(day('Snow', 80), /g-snow/);
});

test('the wind reading shows a real gust, else the direction, and never invents either', () => {
  const { sandbox } = newHub();
  const wind = (over) => {
    const m = /<div class="rd-k">Wind<\/div>(?:<div class="rd-w">([^<]*)<\/div>)?<\/div>/.exec(
      sandbox.wxReadingsHtml({ ...WX_GOOD, wind: 10.4, wind_unit: 'mph', wind_dir: 'SE', wind_gust: null, ...over }));
    assert.ok(m, 'the wind reading renders');
    return m[1] === undefined ? null : m[1];
  };
  // the live feed's usual state: the gust is null
  assert.equal(wind({}), 'From SE');
  // a gust well above the steady wind is the news
  assert.equal(wind({ wind_gust: 24.6 }), 'Gusts 25');
  // a gust barely above it is not
  assert.equal(wind({ wind_gust: 13 }), 'From SE');
  // nothing to say: no word at all
  assert.equal(wind({ wind_dir: null }), null);
  assert.equal(wind({ wind_dir: '<b>' }), null, 'a direction that is not a compass point is not shown');
  assert.equal(wind({ wind_dir: 'southeast' }), null);
  assert.equal(wind({ wind: 0.4 }), 'Calm');
  // no wind reading: a dash and no word, whatever else the feed says
  const none = sandbox.wxReadingsHtml({ ...WX_GOOD, wind: null, wind_gust: 30, wind_dir: 'SE' });
  assert.match(none, /<div class="rd-v num">–<\/div><div class="rd-k">Wind<\/div><\/div>/);
  for (const bad of ['fast', NaN, undefined, {}]) {
    const html = sandbox.wxReadingsHtml({ ...WX_GOOD, wind: bad, wind_gust: bad });
    assert.ok(!/NaN|undefined|\[object/.test(html), `wind ${String(bad)} never leaks into the card`);
  }
  // the unit is feed text
  assert.match(sandbox.wxReadingsHtml({ ...WX_GOOD, wind: 5, wind_unit: '<i>kn' }), /<small> &lt;i&gt;kn<\/small>/);
  assert.match(sandbox.wxReadingsHtml({ ...WX_GOOD, wind: 5, wind_unit: null }), /<div class="rd-v num">5<\/div><div class="rd-k">Wind</);
});

test('weather card sky scene follows the local hour and the conditions text', () => {
  const { sandbox } = newHub();
  // day + clear -> day gradient, a sun, no moon/stars/precip
  const day = sandbox.weatherCardHtml(WX_GOOD, 12);
  assert.match(day, /<div class="sky ph-day cn-clear">/);
  assert.ok(day.includes('sky-sun') && !day.includes('sky-moon') && !day.includes('sky-stars'));
  // night + clear -> night gradient, moon + stars, no sun
  const night = sandbox.weatherCardHtml(WX_GOOD, 23);
  assert.match(night, /<div class="sky ph-night cn-clear">/);
  assert.ok(night.includes('sky-moon') && night.includes('sky-stars') && !night.includes('sky-sun'));
  // dawn/dusk boundaries
  assert.match(sandbox.weatherCardHtml(WX_GOOD, 6), /ph-dawn/);
  assert.match(sandbox.weatherCardHtml(WX_GOOD, 19), /ph-dusk/);
  // rain -> rain layer + clouds, and NO celestial body under full cover
  const rain = sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Light rain' }, 12);
  assert.match(rain, /cn-rain/);
  assert.ok(rain.includes('sky-rain') && rain.includes('sky-cloud') && !rain.includes('sky-sun'));
  // storm outranks rain in the conditions text; snow and fog get their layers
  assert.match(sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Thunderstorms with rain' }, 12), /cn-storm/);
  assert.ok(sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Snow flurries' }, 12).includes('sky-snow'));
  assert.ok(sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Dense fog' }, 12).includes('sky-fog'));
  // partly cloudy keeps the sun, adds clouds
  const partly = sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Partly cloudy' }, 12);
  assert.ok(partly.includes('sky-sun') && partly.includes('sky-cloud'));
  // full overcast hides the sun entirely
  const cloudy = sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Overcast' }, 12);
  assert.match(cloudy, /cn-cloudy/);
  assert.ok(cloudy.includes('sky-cloud') && !cloudy.includes('sky-sun'),
    'no bright sun under full cover');
  // an unrecognized conditions string falls back to partly (sun + clouds)
  const unk = sandbox.weatherCardHtml({ ...WX_GOOD, conditions: 'Wintry mix' }, 12);
  assert.match(unk, /cn-partly/);
  assert.ok(unk.includes('sky-sun'), 'the partly fallback keeps a sun by day');
});

const WX_FC = {
  ...WX_GOOD,
  forecast: [
    { day: 'Mon', hi: 81, lo: 59, cond: 'Clear & sunny' },
    { day: 'Tue', hi: 84, lo: 62, cond: 'Partly cloudy' },
    { day: 'Wed', hi: 78, lo: 61, cond: 'Scattered showers' },
    { day: 'Thu', hi: 73, lo: 57, cond: 'Thunderstorms' },
    { day: 'Fri', hi: 79, lo: 58, cond: 'Mostly sunny' },
  ],
};

test('weather card renders the 5-day forecast strip: today anchor, drawn glyphs, unit-less hi/lo', () => {
  const { sandbox } = newHub();
  const html = sandbox.weatherCardHtml(WX_FC, 12);
  assert.match(html, /class="wx-forecast"/, 'the strip renders when the feed carries days');
  // the first column is anchored "Today" (not the feed's weekday), the rest use
  // the feed's day label
  assert.match(html, /class="wf-day wf-today"><div class="wf-lbl">Today</);
  assert.match(html, /class="wf-lbl">Tue</);
  assert.match(html, /class="wf-lbl">Fri</);
  // hi in ink, lo dimmed — and NO °F suffix (the big temp already carries it)
  assert.match(html, /class="wf-hi">81°<\/span><span class="wf-lo">59°<\/span>/);
  assert.ok(!/wf-lo">\d+°F/.test(html), 'no ragged per-column unit in the strip');
  // capped at five columns even if the feed sends more
  const six = sandbox.weatherCardHtml(
    { ...WX_FC, forecast: [...WX_FC.forecast, { day: 'Sat', hi: 80, lo: 60, cond: 'Clear' }] }, 12);
  assert.equal((six.match(/class="wf-day/g) || []).length, 5, 'strip is capped at 5 days');
  // a non-today day label is escaped (defense in depth — the feed is server-
  // normalized, but the label is still an HTML text sink)
  const evil = sandbox.weatherCardHtml({ ...WX_FC, forecast: [
    WX_FC.forecast[0], { day: '<b>x', hi: 70, lo: 50, cond: 'Clear' }] }, 12);
  assert.match(evil, /&lt;b&gt;x/);
  assert.ok(!evil.includes('<b>x'), 'the day label must be escaped, not injected');
});

test('forecast glyphs are drawn (not emoji) and map to the conditions text', () => {
  const { sandbox } = newHub();
  const g = (cond) => sandbox.wxGlyph(cond);
  // each key draws its own SVG mark — a sun disc for clear, cloud+drops for rain,
  // a bolt for storms, flakes for snow, fog lines for fog
  assert.match(g('Clear & sunny'), /class="wx-glyph g-clear"/);
  assert.match(g('Clear & sunny'), /class="wg-sun"/);
  // clear is a bare sun — NOT the sun+cloud of 'partly' (a regression that
  // clouded a clear day would otherwise pass the wg-sun check above)
  assert.ok(!g('Clear & sunny').includes('wg-cloud'), 'a clear day has no cloud');
  assert.match(g('Partly cloudy'), /g-partly"[\s\S]*wg-sun[\s\S]*wg-cloud/);
  assert.match(g('Scattered showers'), /g-rain"[\s\S]*wg-drop/);
  assert.match(g('Thunderstorms'), /g-storm"[\s\S]*wg-bolt/);
  assert.match(g('Snow flurries'), /g-snow"[\s\S]*wg-flake/);
  assert.match(g('Dense fog'), /g-fog"[\s\S]*wg-fog/);
  assert.match(g('Overcast'), /g-cloudy"[\s\S]*wg-cloud/);
  // an unknown condition falls back to the partly mark (same as the sky)
  assert.match(g('Wintry mix'), /g-partly/);
  // drawn, never an emoji codepoint that the wall's Firefox may lack
  assert.ok(!/[☀-➿\u{1F300}-\u{1FAFF}]/u.test(g('Clear & sunny')), 'no emoji in a glyph');
});

test('forecast strip fail-softs: hidden when absent, too short, or all-blank', () => {
  const { sandbox } = newHub();
  // no forecast key at all (an older feed) -> no strip, card still renders
  assert.ok(!sandbox.weatherCardHtml(WX_GOOD, 12).includes('wx-forecast'));
  // a lone day is not a forecast -> hidden (matches the temp chart's < 2 rule)
  assert.ok(!sandbox.weatherCardHtml(
    { ...WX_GOOD, forecast: [{ day: 'Mon', hi: 81, lo: 59, cond: 'Clear' }] }, 12).includes('wx-forecast'));
  // days present but every hi AND lo missing -> nothing to show, hidden
  assert.ok(!sandbox.weatherCardHtml(
    { ...WX_GOOD, forecast: [{ day: 'Mon', cond: 'Clear' }, { day: 'Tue', cond: 'Rain' }] }, 12)
    .includes('wx-forecast'));
  // a malformed (non-array) forecast never throws, just hides
  assert.ok(!sandbox.weatherCardHtml({ ...WX_GOOD, forecast: 'soon' }, 12).includes('wx-forecast'));
  // one end missing still shows the other (dash for the absent end)
  const oneEnd = sandbox.weatherCardHtml(
    { ...WX_GOOD, forecast: [{ day: 'Mon', hi: 81, cond: 'Clear' }, { day: 'Tue', lo: 60, cond: 'Rain' }] }, 12);
  assert.match(oneEnd, /class="wf-hi">81°<\/span><span class="wf-lo">–<\/span>/);
  assert.match(oneEnd, /class="wf-hi">–<\/span><span class="wf-lo">60°<\/span>/);
});

test('room thermometer clamps at the tube edges; a real cold reading still shows a stub', () => {
  const { sandbox } = newHub();
  // 100°F is past the 90° tube ceiling: mercury pins to the full tube, no
  // negative-y overflow outside the viewBox
  assert.match(sandbox.thermoSvg(100, 'crit'),
    /<rect class="t-merc st-crit" x="6" y="3" width="4" height="35" rx="2"\/>/);
  // 48°F is below the 50° tube floor: a crit stub still renders — a freezing
  // room must never draw the same empty tube as a MISSING sensor
  assert.match(sandbox.thermoSvg(48, 'crit'),
    /<rect class="t-merc st-crit" x="6" y="32" width="4" height="6" rx="2"\/>/);
});

test('sky phase follows the feed sunrise/sunset when present, fixed boundaries otherwise', () => {
  const { sandbox } = newHub();
  // parseHmm: the feed's "HH:MM" shape, and nothing else
  assert.equal(sandbox.parseHmm('06:15'), 6.25);
  assert.equal(sandbox.parseHmm('20:15'), 20.25);
  // The feed's 12-hour clock ('6:58\u00a0AM') is NOT parsed here on purpose:
  // tiles._clock_24h turns it into 'HH:MM' server-side before the card sees it.
  for (const bad of ['', null, undefined, '6:15pm', '6:58\u00a0AM', '25:00', '12:60', 'soon', 615]) {
    assert.equal(sandbox.parseHmm(bad), null, `parseHmm(${bad}) must be null`);
  }
  // winter sun (rise 7:30, set 16:45): 7am is DAWN with real times where the
  // fixed boundaries would already call it day-bright at 8
  assert.equal(sandbox.skyPhase(7.0, 7.5, 16.75), 'dawn');
  assert.equal(sandbox.skyPhase(12, 7.5, 16.75), 'day');
  assert.equal(sandbox.skyPhase(16.5, 7.5, 16.75), 'dusk');
  assert.equal(sandbox.skyPhase(18, 7.5, 16.75), 'night');   // fixed rules say dusk
  // summer sun (rise 5:45, set 20:45): 8:30pm still glows dusk
  assert.equal(sandbox.skyPhase(20.5, 5.75, 20.75), 'dusk');
  // no sun times (or a nonsensical pair) -> the fixed civil boundaries stand
  assert.equal(sandbox.skyPhase(7.0), 'dawn');
  assert.equal(sandbox.skyPhase(12), 'day');
  assert.equal(sandbox.skyPhase(19, 20.25, 6.25), 'dusk', 'reversed pair falls back');
  // exact window edges (half-open, built from the same 40/60 the code uses):
  // the last dawn instant is < sr+W, the first day instant is exactly sr+W
  const W = 40 / 60, sr = 7.5, ss = 16.75;
  assert.equal(sandbox.skyPhase(sr - W, sr, ss), 'dawn');
  assert.equal(sandbox.skyPhase(sr + W, sr, ss), 'day');
  assert.equal(sandbox.skyPhase(ss - W, sr, ss), 'dusk');
  assert.equal(sandbox.skyPhase(ss + W, sr, ss), 'night');
  // end to end: real sunset in the payload flips a fixed-boundary "dusk" hour
  // to an honest night sky
  const winter = sandbox.weatherCardHtml(
    { ...WX_GOOD, sunrise: '07:30', sunset: '16:45' }, 19);
  assert.match(winter, /ph-night/);
});

test('a fractional render hour never leaks into the chart tick labels', () => {
  const { sandbox } = newHub();
  // the sky-phase clock runs on minutes; the chart floors it (2:30pm -> "2p"
  // ticks, never "2.5p"/"8.5a")
  const spark = [75, 74, 73, 72, 71, 70, 69, 68, 67, 66, 68, 70,
    72, 74, 76, 78, 77, 76, 75, 74, 73, 72, 71, 70];
  const svg = sandbox.sparkSvg(spark, 12, 14.5);
  assert.match(svg, /class="sp-tick"[^>]*>8a</);
  assert.ok(!/\d\.\d+[ap]</.test(svg), 'no fractional hour in any tick');
  // through the card path too (its default hour is fractional now)
  const card = sandbox.weatherCardHtml({ ...WX_GOOD }, 14.5);
  assert.ok(!/\.\d+[ap]</.test(card), 'no fractional tick through weatherCardHtml');
});

test('the moon renders its real phase from the feed, full disc without data', () => {
  const { sandbox } = newHub();
  // the two-part construction: direction class picks the shadow half-disc's
  // side, --m-term is the centered terminator ellipse's width (34·|1−2f|),
  // m-gibbous flips the ellipse moon-colored past half
  const moonOf = (phase, ill) => {
    const m = /<span class="sky-moon( [^"]*)?"(?: style="--m-term:(-?\d+)px")?><\/span>/.exec(
      sandbox.weatherCardHtml({ ...WX_GOOD, moon_phase: phase, moon_illum: ill }, 23));
    return m && { cls: (m[1] || '').trim(), term: m[2] == null ? null : Number(m[2]) };
  };
  // waxing crescent 29.1%: right limb lit, shadow-colored terminator ellipse
  // bowing inward (34·|1−.582| -> 14px), NOT gibbous
  assert.deepEqual(moonOf('Waxing Crescent', 29.1), { cls: 'm-waxing', term: 14 });
  // the quarters: a STRAIGHT terminator (ellipse width 0); First waxes, Last/
  // Third wane — a regex edit must not silently flip a limb
  assert.deepEqual(moonOf('First Quarter', 50), { cls: 'm-waxing', term: 0 });
  assert.deepEqual(moonOf('Last Quarter', 50), { cls: 'm-waning', term: 0 });
  assert.deepEqual(moonOf('Third Quarter', 50), { cls: 'm-waning', term: 0 });
  // gibbous 68%: the terminator ellipse turns moon-colored (m-gibbous) and
  // bows outward (34·|1−1.36| -> 12px)
  assert.deepEqual(moonOf('Waning Gibbous', 68), { cls: 'm-waning m-gibbous', term: 12 });
  // a new moon is fully shadowed: dark half + full-width dark ellipse
  assert.deepEqual(moonOf('New Moon', 0), { cls: 'm-waxing', term: 34 });
  // an off-scale illum clamps to the full-disc geometry, not past it
  assert.deepEqual(moonOf('Waxing Gibbous', 140), { cls: 'm-waxing m-gibbous', term: 34 });
  // no illum -> the bare moon span (no phase classes = full disc); never NaN
  const bare = sandbox.weatherCardHtml({ ...WX_GOOD, moon_illum: 'soon' }, 23);
  assert.match(bare, /<span class="sky-moon"><\/span>/);
  assert.ok(!bare.includes('NaN'));
  // a phase name OUTSIDE the waxing/waning vocabulary (or missing, or the
  // numeric 0..1 convention) must never confidently light the wrong limb:
  // it renders the bare full-disc fallback, same as missing illum
  for (const odd of [null, 'Gibbous', '0.75', 'Full Moon']) {
    const html = sandbox.weatherCardHtml({ ...WX_GOOD, moon_phase: odd, moon_illum: 50 }, 23);
    assert.match(html, /<span class="sky-moon"><\/span>/,
      `phase ${odd} falls back to the full disc`);
    assert.ok(!html.includes('--m-term'), `no phase geometry guess for phase ${odd}`);
  }
});

test('weather card hides the H/L readout only when BOTH ends are missing', () => {
  const { sandbox } = newHub();
  assert.ok(!sandbox.weatherCardHtml({ ...WX_GOOD, high: null, low: null }, 12).includes('class="hilo'));
  // empty STRINGS are missing too (same emptiness test wxVal uses) — a feed
  // drift to '' must not render a dangling "H – L –" box
  assert.ok(!sandbox.weatherCardHtml({ ...WX_GOOD, high: '', low: '' }, 12).includes('class="hilo'));
  // one missing end still renders, with an en-dash for the absent value
  const oneEnd = sandbox.weatherCardHtml({ ...WX_GOOD, high: null }, 12);
  assert.match(oneEnd, /<span class="hl-k">H<\/span> – <span class="hl-k">L<\/span> 59°/);
});

test('weather card dew point comfort word tints when muggy or worse', () => {
  const { sandbox } = newHub();
  // WX_WARN dew 74 -> Oppressive, crit tint
  assert.match(sandbox.weatherCardHtml(WX_WARN, 12),
    /<div class="rd-k">Dew point<\/div><div class="rd-w st-crit">Oppressive<\/div>/);
  assert.match(sandbox.weatherCardHtml({ ...WX_GOOD, dew_point: 67 }, 12),
    /<div class="rd-w st-warn">Muggy<\/div>/);
  // a missing dew point: dashed value, no comfort word at all
  const none = sandbox.weatherCardHtml({ ...WX_GOOD, dew_point: null }, 12);
  assert.match(none, /<div class="rd-v num">–<\/div><div class="rd-k">Dew point<\/div><\/div>/);
  assert.ok(!none.includes('Pleasant') && !none.includes('Dry'));
  // the comfort scale is °F: a metric feed shows the number but NO word (21°C
  // dew is muggy — a calm "Dry" would be confidently wrong)
  const metric = sandbox.weatherCardHtml({ ...WX_GOOD, unit: '°C', dew_point: 21 }, 12);
  assert.match(metric, /<div class="rd-v num">21°<\/div><div class="rd-k">Dew point<\/div><\/div>/);
  assert.ok(!metric.includes('Dry') && !metric.includes('Pleasant'),
    'no °F comfort word on a non-Fahrenheit feed');
});

test('wxTempParts renders exactly one degree, even when the unit already carries one (no °°F)', () => {
  const { sandbox } = newHub();
  // the live feed sends the unit WITH the degree ("°F") -> must not double it
  const a = sandbox.wxTempParts(74.8, '°F');
  assert.equal(a.whole + a.deg, '74.8°F', 'no doubled degree when unit is "°F"');
  assert.ok(!a.deg.includes('°°'));
  // a unit without a degree still gets exactly one
  const b = sandbox.wxTempParts(61, 'F');
  assert.equal(b.whole + b.deg, '61.0°F');
  // a bare-degree unit ("°") stays a single degree (strip then re-add)
  assert.equal(sandbox.wxTempParts(61, '°').deg, '.0°');
  // non-finite fallback also stays single-degree
  const c = sandbox.wxTempParts(NaN, '°F');
  assert.ok(!c.deg.includes('°°'), 'no doubled degree in the non-finite fallback');
  assert.equal(c.whole, '--');
});

test('the weather card temp shows a single degree with the real feed unit "°F"', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, temp: 72.9, unit: '°F' });
  assert.ok(!html.includes('°°'), 'no doubled degree in the rendered card');
  assert.match(html, /class="deg num">\.9°F</);
});

test('weather card escapes string fields (conditions markup is inert)', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, conditions: 'Sun <script>x</script>', spark: [] });
  assert.ok(!html.includes('<script>'), 'a markup-bearing conditions string is not live HTML');
  assert.match(html, /Sun &lt;script&gt;x&lt;\/script&gt;/, 'conditions rendered escaped');
});

test('weather card tints UV + AQI green (st-good) when air is good / UV is low', () => {
  const { html } = renderWeatherHtml(WX_GOOD);
  // AQI 42 (good) + UV 2 (low) -> st-good number, plain word
  assert.match(html, /<div class="rd-v num st-good">2<\/div><div class="rd-k">UV<\/div><div class="rd-w">Low<\/div>/);
  assert.match(html, /<div class="rd-v num st-good">42<\/div><div class="rd-k">Air<\/div><div class="rd-w">Good<\/div>/);
});

test('weather card tints UV + AQI amber (st-warn) in the moderate/high band', () => {
  const { html } = renderWeatherHtml(WX_WARN);
  // UV 6 (high) + AQI 75 (moderate) -> amber st-warn on the number
  assert.match(html, /<div class="rd-v num st-warn">6<\/div><div class="rd-k">UV<\/div><div class="rd-w">High<\/div>/);
  assert.match(html, /<div class="rd-v num st-warn">75<\/div><div class="rd-k">Air<\/div><div class="rd-w">Moderate<\/div>/);
});

test('weather card tints UV + AQI red (st-crit) when out of range', () => {
  // UV 9 (very high) -> crit; AQI 151 (unhealthy) -> crit.
  const { html } = renderWeatherHtml({
    ...WX_GOOD, uv: 9, uv_desc: 'Very High', aqi: 151, aqi_cat: 'Unhealthy',
  });
  assert.match(html, /<div class="rd-v num st-crit">9<\/div><div class="rd-k">UV<\/div><div class="rd-w">Very High<\/div>/);
  assert.match(html, /<div class="rd-v num st-crit">151<\/div><div class="rd-k">Air<\/div><div class="rd-w">Unhealthy<\/div>/);
});

test('weather card: an off-scale UV/AQI still reads as its own number, in red', () => {
  // UV 13 (past the scale's 11) and AQI 260: the readings row has no ring to
  // overflow any more, so the only thing to hold is that the real number
  // shows, tinted crit, with nothing broken around it.
  const { html } = renderWeatherHtml({
    ...WX_GOOD, uv: 13, uv_desc: 'Extreme', aqi: 260, aqi_cat: 'Hazardous',
  });
  assert.match(html, /<div class="rd-v num st-crit">13<\/div><div class="rd-k">UV<\/div><div class="rd-w">Extreme<\/div>/);
  assert.match(html, /<div class="rd-v num st-crit">260<\/div><div class="rd-k">Air<\/div><div class="rd-w">Hazardous<\/div>/);
  assert.ok(!/NaN|undefined/.test(html));
});

test('weather card: UV/AQI color follow the NUMBER, not the category text', () => {
  // The band is driven by the numeric reading: the standard EPA/
  // AQI scale: while the category string is shown only as the word. So a feed
  // whose text disagrees with its number is colored by the number.
  const { html } = renderWeatherHtml({
    ...WX_GOOD, aqi: 200, aqi_cat: 'Good', uv: 3, uv_desc: 'Extreme',
  });
  // aqi 200 is unhealthy -> red, even though the category says "Good"
  assert.match(html, /<div class="rd-v num st-crit">200<\/div><div class="rd-k">Air<\/div><div class="rd-w">Good<\/div>/);
  // uv 3 is moderate -> neutral (no st- tint), even though the desc says "Extreme"
  assert.match(html, /<div class="rd-v num">3<\/div><div class="rd-k">UV<\/div><div class="rd-w">Extreme<\/div>/);
});

test('weather card: a fully missing UV/AQI reading shows a dash, no color, no word', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, uv: null, uv_desc: '', aqi: null, aqi_cat: '' });
  // no number AND no category -> en-dash, no st- class, no word
  assert.match(html, /<div class="rd-v num">–<\/div><div class="rd-k">UV<\/div><\/div>/);
  assert.match(html, /<div class="rd-v num">–<\/div><div class="rd-k">Air<\/div><\/div>/);
});

test('weather card: a danger CATEGORY with a missing number still colors (regression guard)', () => {
  // The feed sends four independent fields; it can label the air "Unhealthy" /
  // UV "Extreme" but omit the number. The number is authoritative WHEN PRESENT,
  // but when it is missing the category drives the band, so the card never shows
  // a calm grey "Unhealthy": the dash AND its word carry the red tint.
  const { html } = renderWeatherHtml({
    ...WX_GOOD, uv: null, uv_desc: 'Extreme', aqi: null, aqi_cat: 'Unhealthy',
  });
  assert.match(html, /<div class="rd-v num st-crit">–<\/div><div class="rd-k">UV<\/div><div class="rd-w st-crit">Extreme<\/div>/);
  assert.match(html, /<div class="rd-v num st-crit">–<\/div><div class="rd-k">Air<\/div><div class="rd-w st-crit">Unhealthy<\/div>/);
});

test('weather card draws the temp chart with an observed/forecast split and a "now" marker', () => {
  const { html } = renderWeatherHtml(WX_GOOD);   // 8 pts, now at index 4
  assert.ok(html.includes('<svg class="spark"'), 'the temp chart svg is present');
  // drawn as wide as the wall card's inside, so its 12px labels are 12px
  assert.match(html, /viewBox="0 0 390 62"/);
  assert.match(html, /<path class="sp-area" d="M[^"]*Z"\/>/, 'filled area under the curve');
  // the observed-past line is the chart's primary content, so pin it against
  // accidental removal; the forecast-ahead segment draws in its faded class
  assert.match(html, /<path class="sp-past" d="M/, 'solid observed-past line');
  assert.match(html, /<path class="sp-future" d="M/, 'faded forecast segment');
  // now marker: a pulsing dot + a faint vertical guide at the current hour
  // (i=4 of 8 -> x=222.9)
  assert.match(html, /<circle class="sp-dot sp-nowdot" cx="222\.9"/, 'dot on the current hour');
  assert.match(html, /<circle class="sp-halo" cx="222\.9"/, 'pulse halo on the current hour');
  assert.match(html, /<line class="sp-guide" x1="222\.9"/, 'faint "now" guide line');
  // the high/low points carry small value labels (80/70 in this series)
  assert.match(html, /class="sp-hilo"[^>]*>80°</, 'labeled high point');
  assert.match(html, /class="sp-hilo"[^>]*>70°</, 'labeled low point');
  // the anchor tick reads "Now"
  assert.match(html, /class="sp-tick sp-now"[^>]*>Now</, 'the "Now" time tick');
  // WX_GOOD has no sun times and no hourly rain: neither is drawn, nothing breaks
  assert.ok(!html.includes('sp-night') && !html.includes('sp-rain') && !html.includes('sp-pop'));
});

test('temp chart labels real clock times every 6 hours around the now anchor', () => {
  const { sandbox } = newHub();
  // 24 hourly points, min at i=9 and max at i=15 (clear of every tick x), now
  // at i=12, local hour 14 (2pm) -> ticks at i=0/6/12/18 = 2a, 8a, Now, 8p
  const spark = [75, 74, 73, 72, 71, 70, 69, 68, 67, 66, 68, 70,
    72, 74, 76, 78, 77, 76, 75, 74, 73, 72, 71, 70];
  const svg = sandbox.sparkSvg(spark, 12, 14);
  assert.match(svg, /class="sp-tick"[^>]*>2a</);
  assert.match(svg, /class="sp-tick"[^>]*>8a</);
  assert.match(svg, /class="sp-tick sp-now"[^>]*>Now</);
  assert.match(svg, /class="sp-tick"[^>]*>8p</);
  // midnight and noon read 12a / 12p (hour 18 + 6 -> 12a)
  assert.match(sandbox.sparkSvg(spark, 12, 18), /class="sp-tick"[^>]*>12a</);
  // a pre-now tick in the early morning wraps a NEGATIVE hour correctly
  // (hour 2, tick at now-6 -> 8p yesterday, never "-4a")
  assert.match(sandbox.sparkSvg(spark, 12, 2), /class="sp-tick"[^>]*>8p</);
});

test('temp chart drops a time tick that would collide with the low-point label', () => {
  const { sandbox } = newHub();
  // min at i=1: its label goes under the base line, below its point, which is
  // where the leftmost tick would sit. That tick is dropped; the i=6/12/18
  // ticks and "Now" survive
  const spark = [70, 66, 68, 70, 71, 72, 73, 74, 75, 76, 77, 78,
    79, 78, 77, 76, 75, 74, 73, 72, 71, 70, 69, 68];
  const svg = sandbox.sparkSvg(spark, 12, 14);
  assert.match(svg, /class="sp-hilo"[^>]*>66°</, 'the low is labeled');
  assert.ok(!/class="sp-tick"[^>]*>2a</.test(svg), 'the colliding leftmost tick is dropped');
  assert.match(svg, /class="sp-tick"[^>]*>8a</, 'clear ticks still render');
  assert.match(svg, /class="sp-tick sp-now"[^>]*>Now</);
});

test('temp chart falls back to a last-point dot, all solid, when no now index is given', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, spark_now: undefined, sunrise: '06:15', sunset: '20:15',
    rain: [[Math.floor(Date.now() / 3600000) * 3600 + 3600, 90]] });
  assert.match(html, /<circle class="sp-dot sp-nowdot" cx="390"/, 'dot on the last point');
  assert.ok(!html.includes('sp-future'), 'no separate forecast segment when now is unknown');
  // without a real anchor the clock labels would be confidently WRONG (the
  // fallback anchor is the forecast endpoint, ~12h ahead): no ticks at all,
  // and for the same reason no night shading and no rain bars
  assert.ok(!html.includes('sp-tick'), 'no time ticks without a valid now anchor');
  assert.ok(!html.includes('sp-night') && !html.includes('sp-rain'), 'nothing clock-bound without an anchor');
});

test('temp chart with an out-of-range integer now index falls back to the last point (no throw)', () => {
  let out;
  assert.doesNotThrow(() => { out = renderWeatherHtml({ ...WX_GOOD, spark_now: 99 }); });
  assert.match(out.html, /<circle class="sp-dot sp-nowdot" cx="390"/, 'dot on the last point');
  assert.ok(!out.html.includes('sp-future'), 'no forecast segment when now is out of range');
  assert.ok(!out.html.includes('sp-tick'), 'no time ticks on an out-of-range anchor');
});

test('temp chart with now at index 0 renders an all-forecast curve with the dot at the start', () => {
  const { html } = renderWeatherHtml({ ...WX_GOOD, spark_now: 0 });   // 8 pts, now at index 0
  assert.match(html, /<path class="sp-future" d="M/, 'the whole curve is drawn as forecast');
  assert.match(html, /<circle class="sp-dot sp-nowdot" cx="0"/, 'dot at the first point (x=0)');
});

test('weather card HIDES the sparkline when spark is empty (fewer than 2 points)', () => {
  const { html } = renderWeatherHtml(WX_WARN);   // spark: []
  assert.ok(!html.includes('<svg class="spark"'), 'no sparkline with an empty series');
  // the rest of the card still renders
  assert.match(html, /class="temp num">90</);
  assert.match(html, /<div class="rd-v num">70%<\/div><div class="rd-k">Humidity<\/div>/);
});

test('weather card shows a quiet stale mark when stale is truthy', () => {
  assert.match(renderWeatherHtml(WX_WARN).html, /class="wx-stale">stale</);
  assert.ok(!renderWeatherHtml(WX_GOOD).html.includes('wx-stale'), 'no stale mark when fresh');
});

test('weather card: available:false renders no card and does NOT throw', () => {
  let out;
  assert.doesNotThrow(() => { out = renderWeatherHtml({ available: false }); });
  assert.ok(!out.html.includes('class="card wx"'), 'no weather card when unavailable');
  assert.ok(!out.html.includes('<svg class="spark"'), 'no sparkline when unavailable');
  // the column is never blanked: the header (with the almanac hook) still stands
  assert.match(out.html, /data-overlay="panel:weather"/);
  assert.match(out.html, /wx-offline/, 'a slim offline note stands in for the card');
});

test('buildPanels renders native slots for weather + climate, an iframe embed for others', () => {
  const { document, sandbox } = newHub();
  vm.runInContext(
    "links = { panels: ["
    + " { id: 'weather', label: 'Weather', url: 'http://wx.invalid/', vw: 1024, vh: 600, full: 'fit' },"
    + " { id: 'climate', label: 'House Climate', url: 'http://cl.invalid/', vw: 1024, vh: 600, full: 'fit' },"
    + " { id: 'almanac', label: 'Almanac', url: 'http://al.invalid/', vw: 1024, vh: 600 } ] };",
    sandbox);
  sandbox.buildPanels();
  const html = document.getElementById('panels').innerHTML;
  // weather + climate are native card slots, NOT always-on iframe embeds
  assert.match(html, /id="weather-slot"/);
  assert.match(html, /id="climate-slot"/);
  assert.ok(!html.includes('id="frame-weather"'), 'the weather iframe embed is gone');
  assert.ok(!html.includes('id="frame-climate"'), 'the climate iframe embed is gone');
  // any other panel keeps its iframe embed
  assert.match(html, /id="frame-almanac"/);
  // the laundry slot is built UNCONDITIONALLY — hubData is null here, and
  // that's the point: build-time availability gating froze a transient
  // outage into a missing card until manual refresh (live board 2026-08-17)
  assert.match(html, /id="laundry-slot"/);
});

/* ---------------------------------------------------------- climate card */

// Mount a native climate slot and paint it — same pre-register trick the weather
// mount uses (the fake parser doesn't register innerHTML nodes by id).
function renderClimateHtml(payload) {
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'climate-slot';
  document.body.appendChild(slot);   // appendChild registers it by id
  sandbox.renderClimate(payload);
  return { html: slot.innerHTML, document, sandbox };
}

// Generic room names; "Outside" is included (the backend passes it through) and
// MUST be filtered out by the frontend by NAME. Garage is hot (>=80) -> warn;
// Attic is stale -> warn.
const CLIMATE = {
  available: true,
  rooms: [
    { name: 'Living Room', channel: 'ch1', temp_f: 72, humidity: 45, stale: false },
    { name: 'Bedroom', channel: 'ch2', temp_f: 74.4, humidity: 50, stale: false },
    { name: 'Garage', channel: 'ch3', temp_f: 82, humidity: 55, stale: false },
    // Attic is fully comfortable (70°, 45% RH) — ONLY its stale flag warns, so
    // the stale test isolates the stale->warn contribution to roomBand.
    { name: 'Attic', channel: 'ch4', temp_f: 70, humidity: 45, stale: true },
    { name: 'Outside', channel: 'ch0', temp_f: 91, humidity: 30, stale: false },
  ],
  indoor_rh: 48, indoor_dp: 55,
};

test('fetchClimate: keeps the last good rooms through transient failures, gives up after the limit', async () => {
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'climate-slot';
  document.body.appendChild(slot);
  sandbox.fetch = async () => okResp(CLIMATE);
  await sandbox.fetchClimate();
  assert.match(slot.innerHTML, /Living Room/, 'good rooms first');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchClimate();   // fail 1
  assert.match(slot.innerHTML, /Living Room/, 'last-good retained after 1 fail');
  await sandbox.fetchClimate();   // fail 2
  assert.match(slot.innerHTML, /Living Room/, 'last-good retained after 2 fails');
  await sandbox.fetchClimate();   // fail 3
  assert.match(slot.innerHTML, /unavailable/i, 'gives up after TILE_FAIL_LIMIT');
});

test('climate card renders one .room tile per INDOOR room with temp + humidity', () => {
  const { html } = renderClimateHtml(CLIMATE);
  // the title opens the full climate view
  assert.match(html, /class="shead-open"[^>]*data-overlay="panel:climate"[^>]*>House Climate</);
  // one tile per indoor room (Living Room, Bedroom, Garage, Attic) — NOT
  // Outside. (Match the tile class exactly: "roomgrid" must not count.)
  assert.equal((html.match(/<div class="room[" ]/g) || []).length, 4);
  // each tile carries a thermometer whose mercury maps the temperature: the
  // comfortable 72.5° Living Room draws a good-green mercury column
  assert.match(html, /<rect class="t-merc st-good" x="6" y="17" width="4" height="21" rx="2"\/>/);
  // temp rounded to whole degrees, humidity as a percent (name between them)
  assert.match(html, /<div class="rv num">72°<\/div><div class="rk">Living Room<\/div>/);
  assert.match(html, /<div class="rv num">74°<\/div><div class="rk">Bedroom<\/div>/);
  assert.match(html, /Bedroom<\/div><div class="rh num"><svg class="drop"[^]*?<\/svg>50%<\/div>/);
});

test('climate card FILTERS OUT the Outside sensor (its temp lives in Weather)', () => {
  const { html } = renderClimateHtml(CLIMATE);
  assert.ok(!html.includes('Outside'), 'the outdoor sensor never appears in the room list');
  assert.ok(!html.includes('91°'), 'and neither does its outdoor temperature');
});

test('climate card KEEPS a real room whose CHANNEL is outdoor (only NAME filters)', () => {
  // Regression: the live climate feed labels a legitimate indoor room (a
  // crawl space) with an "outdoor" channel. It MUST still appear — channel is
  // not a reliable indoor/outdoor signal. Only a room NAMED outside/outdoor is
  // the redundant outdoor-air sensor (its temp lives in Weather) and is filtered.
  const payload = { available: true, rooms: [
    { name: 'Living Room', channel: 'ch1', temp_f: 72, humidity: 45, stale: false },
    { name: 'Crawl Space', channel: 'outdoor', temp_f: 65, humidity: 78, stale: false },
    { name: 'Outdoor', channel: 'ch0', temp_f: 91, humidity: 30, stale: false },
  ] };
  const { html } = renderClimateHtml(payload);
  assert.equal((html.match(/<div class="room[" ]/g) || []).length, 2);
  assert.ok(html.includes('Crawl Space'), 'a real room on an outdoor channel is kept');
  assert.ok(!html.includes('Outdoor'), 'a room NAMED outdoor is filtered');
  assert.ok(!html.includes('91°'), 'and its redundant outdoor temperature is gone');
});

test('climate card marks a HOT room warn with an amber tile wash + tinted temp cell', () => {
  const { html } = renderClimateHtml(CLIMATE);
  // Garage 82° is in the warm band -> tile warn wash, amber mercury, amber temp
  assert.match(html, /<div class="room warn"><svg class="thermo"[^]*?class="t-merc st-warn"[^]*?<div class="rv num st-warn">82°<\/div><div class="rk">Garage<\/div>/);
  // a comfortable room is NOT washed and draws a calm green mercury, untinted cells
  assert.match(html, /<div class="room"><svg class="thermo"[^]*?class="t-merc st-good"[^]*?<div class="rv num">72°<\/div><div class="rk">Living Room<\/div>/);
});

test('climate card tints a HUMID room red on the humidity cell (mold risk)', () => {
  // 68% RH is over the 60% ceiling -> crit; temp 70 is comfortable -> only the
  // humidity cell reddens, and the worst-of drives a red tile wash.
  const { html } = renderClimateHtml({ available: true, rooms: [
    { name: 'Bathroom', channel: 'ch1', temp_f: 70, humidity: 68, stale: false }] });
  assert.match(html, /<div class="room crit"><svg class="thermo"/);
  assert.match(html, /<div class="rv num">70°<\/div><div class="rk">Bathroom<\/div><div class="rh num st-crit">/);
  assert.match(html, /68%<\/div>/);
});

test('climate card tints a COLD room red on the temp cell', () => {
  const { html } = renderClimateHtml({ available: true, rooms: [
    { name: 'Basement', channel: 'ch1', temp_f: 55, humidity: 45, stale: false }] });
  assert.match(html, /<div class="room crit">/);
  assert.match(html, /<div class="rv num st-crit">55°<\/div>/);
  // the cold room's mercury reddens too
  assert.match(html, /class="t-merc st-crit"/);
});

test('climate card marks a STALE room warn (regardless of temperature)', () => {
  const { html } = renderClimateHtml(CLIMATE);
  // Attic is fully comfortable (70°, 45%) but its sensor is stale -> the tile
  // washes warn AND announces itself with a "stale" tag on the TEMP line
  // (never inside .rk, whose ellipsis would clip it on a long room name)
  assert.match(html, /<div class="room warn">[^]*?70°<span class="rstale">stale<\/span><\/div><div class="rk">Attic<\/div>/);
  // exactly two warn tiles in this fixture: Garage (hot) + Attic (stale)
  assert.equal((html.match(/<div class="room warn">/g) || []).length, 2);
  // fresh rooms never show the tag
  assert.equal((html.match(/class="rstale"/g) || []).length, 1);
});

test('climate card handles missing temp/humidity gracefully (-- / —), never warns on non-finite temp', () => {
  const payload = { available: true, rooms: [
    { name: 'Nursery', channel: 'ch9', temp_f: null, humidity: null, stale: false },
  ] };
  const { html } = renderClimateHtml(payload);
  assert.match(html, /<div class="rv num">--<\/div><div class="rk">Nursery<\/div>/);
  assert.match(html, /—<\/div>/);
  assert.ok(!html.includes('room warn'), 'a missing (non-finite) temp never triggers the hot warn');
  // a room with NO readings gets an empty tube and a neutral bulb — never a
  // false st-good "all fine" green, which would misread as a healthy sensor.
  assert.ok(!html.includes('t-merc'), 'no mercury without a reading');
  assert.match(html, /<circle class="t-bulb t-none"/);
});

test('climate card escapes room names (markup is inert)', () => {
  const payload = { available: true, rooms: [
    { name: 'Den <script>x</script>', channel: 'ch1', temp_f: 72, humidity: 45, stale: false },
  ] };
  const { html } = renderClimateHtml(payload);
  assert.ok(!html.includes('<script>'), 'a markup-bearing room name is not live HTML');
  assert.match(html, /Den &lt;script&gt;x&lt;\/script&gt;/);
});

test('climate card: available:false renders no card and does NOT throw', () => {
  let out;
  assert.doesNotThrow(() => { out = renderClimateHtml({ available: false }); });
  assert.ok(!out.html.includes('class="card rooms"'), 'no climate card when unavailable');
  // the column is never blanked: the header (with the full-climate hook) still stands
  assert.match(out.html, /data-overlay="panel:climate"/);
  assert.match(out.html, /wx-offline/, 'a slim offline note stands in for the card');
});

test('climate card shows the indoor RH + dew aggregate footer (labeled, fail-soft)', () => {
  const { html } = renderClimateHtml(CLIMATE);   // indoor_rh 48, indoor_dp 55
  assert.match(html, /class="rfoot"/, 'the indoor aggregate footer renders');
  assert.match(html, /class="rk">Indoor<\/span>/);
  assert.match(html, /48%<\/b> RH/);
  assert.match(html, /55°<\/b> dew/);
  // the comfort track marks the indoor RH (48% is in range -> neutral marker)
  assert.match(html, /<div class="htrack" aria-hidden="true"><i class="hzone"><\/i><i class="hdot" style="left:48%"><\/i><\/div>/);
  // an out-of-range indoor RH tints the marker (66% > 60 ceiling -> crit)
  const humid = renderClimateHtml({ ...CLIMATE, indoor_rh: 66 });
  assert.match(humid.html, /<i class="hdot st-crit" style="left:66%"><\/i>/);
  // fail-soft: no indoor_rh/indoor_dp -> no footer
  const noAgg = renderClimateHtml({ available: true, rooms: [
    { name: 'Bedroom', channel: 'ch1', temp_f: 70, humidity: 50, stale: false }] });
  assert.ok(!noAgg.html.includes('class="rfoot"'), 'no footer when indoor RH/dew are absent');

  // partial: RH present, dew absent -> footer shows ONLY RH (each value guarded
  // independently, so a collapsed `isFinite(rh) && isFinite(dp)` would regress)
  const rhOnly = renderClimateHtml({ available: true, indoor_rh: 48, indoor_dp: null,
    rooms: [{ name: 'Bedroom', channel: 'ch1', temp_f: 70, humidity: 50, stale: false }] });
  assert.match(rhOnly.html, /class="rfoot"/, 'RH-only still renders the footer');
  assert.match(rhOnly.html, /48%<\/b> RH/);
  assert.ok(!rhOnly.html.includes('dew'), 'no dew segment when indoor_dp is absent');

  // partial: dew present, RH absent -> footer shows ONLY dew
  const dpOnly = renderClimateHtml({ available: true, indoor_rh: null, indoor_dp: 55,
    rooms: [{ name: 'Bedroom', channel: 'ch1', temp_f: 70, humidity: 50, stale: false }] });
  assert.match(dpOnly.html, /class="rfoot"/, 'dew-only still renders the footer');
  assert.match(dpOnly.html, /55°<\/b> dew/);
  assert.ok(!dpOnly.html.includes(' RH'), 'no RH segment when indoor_rh is absent');
});

test('the streak chip shows the fire count with an honest tooltip (no misleading "days in a row" claim)', () => {
  const { sandbox } = newHub();
  const html = sandbox.personCardHtml(
    { person: { id: 'p1', name: 'Ava', color: '#3E9BE8' }, streak: 3, chores: [], week: [] });
  // bare "🔥 3" with no visible sub-label
  assert.match(html, /class="chip-streak"[^>]*>🔥 3<\/span>/);
  assert.ok(!html.includes('chip-streak-lbl') && !html.includes('day streak'),
    'no "day streak" sub-label (it overstated non-daily chores)');
  // the tooltip is honest: rest days neither count nor break the streak
  assert.match(html, /title="3 chore days finished in a row \(a day with no chores neither counts nor breaks it\)"/);
  // exactly at the threshold (=== 2): the chip renders (guards >= vs >)
  const two = sandbox.personCardHtml(
    { person: { id: 'p3', name: 'Kai', color: '#7A5AF8' }, streak: 2, chores: [], week: [] });
  assert.match(two, /class="chip-streak"[^>]*>🔥 2<\/span>/,
    'a 2-day streak (the boundary) still shows the chip');
  // below the threshold (<2): no chip at all
  const none = sandbox.personCardHtml(
    { person: { id: 'p2', name: 'Milo', color: '#E39A2A' }, streak: 1, chores: [], week: [] });
  assert.ok(!none.includes('chip-streak'), 'no streak chip below the threshold');
});

test('an away person: the Away badge replaces the chore list, the streak stays visible, no "0/0" empty state', () => {
  const { sandbox } = newHub();
  const html = sandbox.personCardHtml(
    { person: { id: 'p1', name: 'Ava', color: '#3E9BE8' }, streak: 4, away: true, chores: [], week: [] });
  assert.match(html, /class="away-badge">Away ✈️<\/div>/, 'away badge renders');
  assert.match(html, /class="chip-streak"[^>]*>🔥 4<\/span>/, 'streak chip stays visible while away');
  assert.ok(!html.includes('chore-row'), 'no chore rows (not even the empty state) while away');
  assert.ok(!html.includes('cal-empty'), 'no "nothing this day" text — that would read as a rest day, not away');
  assert.ok(!/\b0\s*\/\s*0\b/.test(html), 'no literal 0/0 anywhere in the markup');
  // edit mode KEEPS the "+ Add chore" row: "Pause everyone" must not lock the
  // chore editor for the whole family until they get home (I8).
  const editing = sandbox.personCardHtml(
    { person: { id: 'p1', name: 'Ava', color: '#3E9BE8' }, streak: 0, away: true, chores: [], week: [] },
    { editing: true });
  assert.match(editing, /data-add-chore="p1"/, 'a paused person stays manageable in edit mode');
  assert.match(editing, /class="away-badge">Away ✈️<\/div>/);
  // an active (not away) person is unaffected: normal empty state, no badge
  const present = sandbox.personCardHtml(
    { person: { id: 'p4', name: 'Rae', color: '#2AAE7A' }, streak: 0, away: false, chores: [], week: [] });
  assert.ok(!present.includes('away-badge'), 'away:false never shows the badge');
  assert.match(present, /cal-empty">nothing this day/, 'away:false keeps the normal empty state');
});

test('an away card still shows the chores that survived the pause (a one-time chore nobody could cover)', () => {
  const { sandbox } = newHub();
  // I3: chores.plan_rows keeps a 'once' chore on its away owner rather than
  // destroying its single dated occurrence, so the card must show both the
  // badge and that row — hiding it would lose the task entirely.
  const p = {
    person: { id: 'p1', name: 'Ava', color: '#3E9BE8' }, streak: 0, away: true,
    week: [],
    chores: [{ id: 42, title: 'Vet appt', icon: '🐕', rot: false, done: false }],
  };
  const html = sandbox.personCardHtml(p);
  assert.match(html, /class="away-badge">Away ✈️<\/div>/, 'the badge still leads');
  assert.match(html, /data-chore="42"/, 'the surviving chore is tappable');
  assert.match(html, /Vet appt/);
  // and in edit mode it is editable alongside the add row
  const editing = sandbox.personCardHtml(p, { editing: true });
  assert.match(editing, /data-edit-chore="42"/);
  assert.match(editing, /data-add-chore="p1"/);
});

test('weekStripHtml maps the "away" week state to its own dim class, distinct from ws-none/ws-rest', () => {
  const { sandbox } = newHub();
  const html = sandbox.weekStripHtml(['done', 'none', 'rest', 'away', 'away', 'partial', 'done']);
  assert.match(html, /<span class="ws-cell ws-away">/, 'away maps to ws-away, no other class mixed in');
  assert.match(html, /ws-cell ws-none"/);
  assert.match(html, /ws-cell ws-rest"/);
});

test('the backup\'s card tags a covering chore with "covering for <name>", resolved via the nameById map and escaped', () => {
  const { sandbox } = newHub();
  const nameById = new Map([[9, 'Sam Rivera']]);
  const html = sandbox.personCardHtml(
    { person: { id: 2, name: 'Kai', color: '#7A5AF8' }, streak: 0, away: false, week: [],
      chores: [{ id: 11, title: 'Take out trash', icon: '🗑️', done: false, rot: false, covering_for: 9 }] },
    { readonly: true, nameById });
  assert.match(html, /class="chore-covering">covering for Sam Rivera<\/span>/);

  // XSS-safety: a hostile resolved name must be escaped, never injected raw
  const hostileById = new Map([[9, '<img src=x onerror=alert(1)>']]);
  const hostile = sandbox.personCardHtml(
    { person: { id: 2, name: 'Kai', color: '#7A5AF8' }, streak: 0, away: false, week: [],
      chores: [{ id: 11, title: 'Take out trash', icon: '🗑️', done: false, rot: false, covering_for: 9 }] },
    { readonly: true, nameById: hostileById });
  assert.ok(!hostile.includes('<img'), 'covering-for name is escaped, not injected raw');

  // no covering_for -> no tag at all
  const plain = sandbox.personCardHtml(
    { person: { id: 2, name: 'Kai', color: '#7A5AF8' }, streak: 0, away: false, week: [],
      chores: [{ id: 12, title: 'Dishes', icon: '🍽️', done: false, rot: false, covering_for: null }] },
    { readonly: true, nameById });
  assert.ok(!plain.includes('chore-covering'), 'no covering tag when covering_for is null');

  // covering_for set but no nameById supplied -> tag omitted, never crashes or
  // leaks a raw numeric id into the row
  const noMap = sandbox.personCardHtml(
    { person: { id: 2, name: 'Kai', color: '#7A5AF8' }, streak: 0, away: false, week: [],
      chores: [{ id: 11, title: 'Take out trash', icon: '🗑️', done: false, rot: false, covering_for: 9 }] },
    { readonly: true });
  assert.ok(!noMap.includes('chore-covering'), 'no crash and no tag when nameById is absent');
});

test('the wall auto-reloads on a build-token change, but not mid-interaction, and never loops', async () => {
  const { document, sandbox } = newHub();
  // seeded modals -> hidden (production initial state) so the wall reads idle
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => {
    const el = document.getElementById(id); if (el) el.classList.add('hidden');
  });
  let reloads = 0;
  sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
  let payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
  sandbox.fetch = async (url) =>
    url === '/api/hub' ? okResp(payload) : { ok: true, status: 200, json: async () => ({}) };

  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 0, 'first poll records the build, no reload');
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 0, 'an UNCHANGED build never reloads (no reload loop)');

  payload = { ...payload, build: 'bbb' };
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 1, 'a changed build reloads the idle wall');

  // mid-interaction (overlay open) -> a further change does NOT yank it away
  let ov = document.getElementById('overlay');
  if (!ov) { ov = document.createElement('div'); ov._id = 'overlay'; document.body.appendChild(ov); }
  ov.classList.add('open');
  payload = { ...payload, build: 'ccc' };
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 1, 'a build change does not reload the wall mid-interaction');
});

test('auto-reload defers for EVERY wallBusy condition (each modal), not just the overlay', async () => {
  const conditions = [
    { name: 'ev-modal shown', setup: (doc) => doc.getElementById('ev-modal').classList.remove('hidden') },
    { name: 'chore-modal shown', setup: (doc) => doc.getElementById('chore-modal').classList.remove('hidden') },
    { name: 'confirm-modal shown', setup: (doc) => doc.getElementById('confirm-modal').classList.remove('hidden') },
  ];
  for (const { name, setup } of conditions) {
    const { document, sandbox } = newHub();
    // idle baseline: hide the three seeded modals and clear any recent interaction
    ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
    sandbox.noteInteraction(0);
    let reloads = 0;
    sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
    let payload = { date: '2026-08-15', people: [], todos: {},
      calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
    sandbox.fetch = async (url) => url === '/api/hub' ? okResp(payload) : okResp({});
    await sandbox.poll();                     // seed the build token while idle
    setup(document);                          // now busy in exactly one way
    payload = { ...payload, build: 'bbb' };
    await sandbox.poll();
    await settleReload();
    assert.equal(reloads, 0, `a build change must not reload while busy: ${name}`);
  }
});

test('auto-reload defers briefly after a direct tap (bare-wall chore taps open no overlay), then fires once idle', async () => {
  const { document, sandbox } = newHub();
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  let reloads = 0;
  sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
  let payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
  sandbox.fetch = async (url) => url === '/api/hub' ? okResp(payload) : okResp({});
  await sandbox.poll();                        // seed build 'aaa'
  sandbox.noteInteraction();                   // a tap JUST happened, no overlay open
  payload = { ...payload, build: 'bbb' };
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 0, 'a deploy does not reload within the quiet window after a tap');
  sandbox.noteInteraction(Date.now() - 60000); // last tap was a minute ago -> wall is idle
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 1, 'once past the interaction quiet window, the deferred reload fires');
});

test('auto-reload stays dormant when the payload carries no build token (no reload, no throw)', async () => {
  const { document, sandbox } = newHub();
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  sandbox.noteInteraction(0);
  let reloads = 0;
  sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
  // NOTE: no `build` key at all
  const payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {} };
  sandbox.fetch = async (url) => url === '/api/hub' ? okResp(payload) : okResp({});
  await sandbox.poll();
  await sandbox.poll();
  assert.equal(reloads, 0, 'a payload with no build token never triggers a reload');
});

test('native cards warn only on genuine misconfig, not the boot race (SF4)', () => {
  // The warn lives in renderWeather/renderClimate's slot-absent branch;
  // #weather-slot / #climate-slot are NOT seeded, so a fresh newHub() exercises
  // the real path. Give the sandbox a console shim so the warn is observable
  // (vm.createContext injects no console).
  const { sandbox } = newHub();
  const warns = [];
  sandbox.console = { warn: (...a) => warns.push(a.join(' ')) };

  // Boot race: links is still the init {} (panels not loaded) -> NO warn, because
  // buildPanels will create the slot once /api/hub returns and render again.
  sandbox.renderWeather({ available: true });
  sandbox.renderClimate({ available: true });
  assert.equal(warns.length, 0, 'no warning during the boot race (links.panels not loaded yet)');

  // Genuinely misconfigured: links loaded, but neither feed has a panel entry.
  vm.runInContext("links = { panels: [{ id: 'chores' }] };", sandbox);
  sandbox.renderWeather({ available: true });
  sandbox.renderClimate({ available: true });
  assert.equal(warns.length, 2, 'each card warns once when its panel is genuinely unconfigured');
  assert.ok(warns.some((w) => /no 'weather' panel is configured/.test(w)), 'weather warns');
  assert.ok(warns.some((w) => /no 'climate' panel is configured/.test(w)), 'climate warns');

  // Latched: further calls stay silent (fires once per feed).
  sandbox.renderWeather({ available: true });
  sandbox.renderClimate({ available: true });
  assert.equal(warns.length, 2, 'each warning is latched');
});

test('camera HD upgrade gives up and keeps the warm stream when the HD never answers', async () => {
  const { document, sandbox } = newHub();
  const timers = captureTimers(sandbox);
  sandbox.fetch = async () => ({ ok: false });   // HD snapshot never answers (dead/slow HD)
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:drive');
  const content = document.getElementById('overlay-content');
  const hd = content.children[1];

  // drive the poll loop to exhaustion — the first check fires immediately (0ms),
  // each not-live probe reschedules another CAM_HD_POLL_MS out
  for (let i = 0; i < CAM_HD_TRIES_FOR_TEST; i++) {
    const poll = nextTimer(timers, i === 0 ? 0 : 700);
    if (!poll) break;
    poll.done = true;
    await poll.fn();
  }

  assert.ok(!hd.classList.contains('ready'), 'HD never revealed — it never answered');
  assert.equal(content.children.length, 1, 'the dead HD layer was dropped');
  assert.equal(content.children[0].src, '/wr/drive', 'the warm working stream is what stays');
});

test('camera HD reveal probe arms a short bounded timeout (CAM_HD_PROBE_TIMEOUT_MS), not the long default', () => {
  // revealHdWhenLive's own give-up budget is ~8s (CAM_HD_TRIES x CAM_HD_POLL_MS).
  // probeOk defaults to the much longer J_TIMEOUT_MS (12s); a wedged HD
  // producer hanging on the default for all 12 tries would balloon the "~8s,
  // then give up" promise into minutes. Prove the HD probe passes its own
  // shorter, explicit timeout instead of falling back to that default.
  const { sandbox } = newHub();
  const timers = captureTimers(sandbox);   // captures every setTimeout, incl. probeOk's abort timer
  sandbox.AbortController = AbortController;
  sandbox.fetch = () => new Promise(() => {});   // hang forever; only the armed timer matters here
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);

  sandbox.openOverlay('camera:drive');
  const first = nextTimer(timers, 0);   // the first HD reveal check fires immediately
  assert.ok(first, 'first HD reveal check scheduled');
  first.done = true;
  first.fn();   // runs synchronously up to the await, which is where probeOk arms its abort timer

  assert.ok(timers.some((t) => t.ms === 3000 && !t.done),
    'the HD probe arms a 3000ms (CAM_HD_PROBE_TIMEOUT_MS) abort timeout');
  assert.ok(!timers.some((t) => t.ms === 12000),
    'never the long J_TIMEOUT_MS default for this probe');
});

test('toggleIntegration: PATCHes the opposite of the current state', async () => {
  const { sandbox } = newHub();
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  sandbox.renderIntegrations({ integrations: [
    { id: 'weather', kind: 'weather', name: 'Weather', enabled: true },
  ] });
  await sandbox.toggleIntegration('weather');
  assert.equal(calls[0].url, '/api/integrations/weather');
  assert.equal(calls[0].method, 'PATCH');
  assert.deepEqual(calls[0].body, { enabled: false });   // was on -> turn off
});

test('toggleIntegration: a failed PATCH surfaces a toast (regression: the check used to be a no-op)', async () => {
  // attemptTodo never throws — it resolves to {ok:false, error}, a truthy
  // object — so a bare `if (!ok)` on that result is always false. Pins the
  // fix: toggleIntegration must check `.ok`, or a failed write silently
  // reverts the switch on the next poll() with no explanation at all.
  const { document, sandbox } = newHub();
  sandbox.renderIntegrations({ integrations: [
    { id: 'weather', kind: 'weather', name: 'Weather', enabled: true },
  ] });
  sandbox.fetch = async () => { throw new Error('offline'); };

  await sandbox.toggleIntegration('weather');

  const toast = document.getElementById('toast');
  assert.ok(toast && toast.classList.contains('hub-toast-visible'),
    'the failure toast fired');
});

// hub.js keeps caldavUi/hubData as module-lexical `let` bindings (same trick
// used throughout this file for choreState/data_date/etc.): a follow-up
// vm.runInContext in the SAME sandbox context shares that lexical scope, so
// it can seed/read them directly.

test('openOverlay("settings") opens the overlay, builds the settings-full skeleton, and clears a stale form error', () => {
  const { document, sandbox } = newHub();
  vm.runInContext("caldavUi.formError = 'stale error from a previous session';", sandbox);

  sandbox.openOverlay('settings');

  const content = document.getElementById('overlay-content');
  assert.match(content.innerHTML, /id="settings-full"/);
  assert.ok(document.getElementById('overlay').classList.contains('open'));
  assert.equal(vm.runInContext('caldavUi.formError', sandbox), '');
});

test('help: Settings (and the gear\'s How it works) give five minutes before auto-return', () => {
  for (const open of [(sb) => sb.openOverlay('settings'), (sb) => sb.openHelp()]) {
    const { sandbox, timers } = newHub();
    open(sandbox);
    assert.ok(nextTimer(timers, 300000), 'a 5-minute idle return is armed');
    assert.ok(!nextTimer(timers, 90000), 'not the default minute and a half');
  }
  const { sandbox, timers } = newHub();
  sandbox.openOverlay('calendar');
  assert.ok(nextTimer(timers, 180000), 'calendar keeps its three minutes');
});

/* ---------------------------------------------------------- laundry card */

// Fixed clock for deterministic copy: mid-afternoon, well clear of midnight.
// Anchored to LOCAL wall-clock components (not an absolute instant): lnTime/
// lnWhen render through the runner's clock, so an -07:00 instant would make
// every "2:23pm" expectation fail on a UTC CI runner.
const LN_NOW = new Date(2026, 7, 17, 14, 0, 0).getTime();
const lnIso = (minutes) => new Date(LN_NOW + minutes * 60000).toISOString();

const LN_WASHER_RUNNING = {
  id: 'washer', label: 'Washer', kind: 'washer', phase: 'running',
  status: 'rinsing', finishes_at: lnIso(23), status_since: lnIso(-8),
  last_done: null,
};
const LN_DRYER_DONE = {
  id: 'dryer', label: 'Dryer', kind: 'dryer', phase: 'done',
  status: 'end', finishes_at: null, status_since: lnIso(-47),
  last_done: lnIso(-47),
};

// Same mount trick as renderWeatherHtml: pre-register a real slot host.
function renderLaundryHtml(payload) {
  const { document, sandbox } = newHub();
  // a CONFIGURED install: the integration is listed in hubData. renderLaundry
  // blanks the slot for UNLISTED installs (the unconfigured-wall case: its
  // own test below), so every configured-semantics test needs this seed.
  vm.runInContext(
    "hubData = { integrations: [{ id: 'laundry', kind: 'laundry', name: 'Laundry', enabled: true }] };",
    sandbox);
  const slot = document.createElement('div');
  slot._id = 'laundry-slot';
  document.body.appendChild(slot);
  sandbox.renderLaundry(payload, LN_NOW);   // paint at the fixed clock
  return { slot, html: slot.innerHTML, document, sandbox };
}

test('lnLines: the countdown copy per phase', () => {
  const { sandbox } = newHub();
  // spread into a local-realm object: assert.deepEqual is strict about
  // prototypes, and sandbox objects carry the vm realm's Object.prototype
  const L = (m) => ({ ...sandbox.lnLines(m, LN_NOW) });
  // running: big minute count + unit, status word + finish time in the sub
  assert.deepEqual(L(LN_WASHER_RUNNING),
    { big: '23', unit: 'min', sub: 'Rinsing · done 2:23pm' });
  // a generic 'running' status collapses to the phase word
  assert.equal(L({ ...LN_WASHER_RUNNING, status: 'running' }).sub,
    'Running · done 2:23pm');
  // 'wrinkle_care' prettifies
  assert.equal(L({ ...LN_WASHER_RUNNING, status: 'wrinkle_care' }).sub,
    'Wrinkle care · done 2:23pm');
  // finish moment slipped past -> 'Any minute', never a negative count
  assert.deepEqual(L({ ...LN_WASHER_RUNNING, finishes_at: lnIso(-2) }),
    { big: 'Any minute', sub: 'Rinsing' });
  // running with no usable finish time stays honest
  assert.deepEqual(L({ ...LN_WASHER_RUNNING, finishes_at: null }),
    { big: 'Rinsing', sub: 'time unknown' });
  // done: WHEN it finished
  assert.deepEqual(L(LN_DRYER_DONE), { big: 'Done', sub: 'at 1:13pm' });
  // a done stamp from before today carries its weekday (Sun 8/16 here)
  assert.equal(L({ ...LN_DRYER_DONE, status_since: lnIso(-24 * 60) }).sub,
    'at Sun 2:00pm');
  // idle remembers the last load; offline and error say so plainly
  assert.equal(L({ id: 'w', phase: 'idle', last_done: lnIso(-47) }).sub,
    'last load 1:13pm');
  assert.deepEqual(L({ id: 'w', phase: 'idle', last_done: null }),
    { big: 'Idle', sub: '' });
  assert.deepEqual(L({ id: 'w', phase: 'offline' }),
    { big: '\u2014', sub: 'not reporting' });
  assert.deepEqual(L({ id: 'w', phase: 'error' }),
    { big: 'Error', sub: 'check the machine' });
  assert.equal(L({ id: 'w', phase: 'paused', finishes_at: lnIso(31) }).sub,
    'about 31 min left');
});

test('lnMinutesLeft: ceil, zero floor, null on garbage', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.lnMinutesLeft(lnIso(23), LN_NOW), 23);
  assert.equal(sandbox.lnMinutesLeft(lnIso(0.5), LN_NOW), 1);   // ceil
  assert.equal(sandbox.lnMinutesLeft(lnIso(-5), LN_NOW), 0);    // floor
  assert.equal(sandbox.lnMinutesLeft(null, LN_NOW), null);
  assert.equal(sandbox.lnMinutesLeft('nope', LN_NOW), null);
});

test('laundry card: portholes render running + done machines with the timer arc', () => {
  const { sandbox } = newHub();
  const html = sandbox.laundryCardHtml(
    { available: true, machines: [LN_WASHER_RUNNING, LN_DRYER_DONE] }, LN_NOW);
  // washer: running phase class, cool-kind class, tumbling drum, timer arc
  assert.match(html, /class="ln-m ln-washer ln-ph-running" id="ln-m-washer"/);
  assert.match(html, /ln-tumble/);
  // 23 of 60 minutes on the dial: arc length = 23/60 of the circumference
  const arc = /class="ln-arc"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/.exec(html);
  assert.ok(arc, 'running machine draws the timer arc');
  assert.ok(Math.abs(arc[1] / arc[2] - 23 / 60) < 0.01, 'arc is minutes-on-the-dial');
  // dryer: done phase, warm kind, check mark, full ring, no tumble
  assert.match(html, /class="ln-m ln-dryer ln-ph-done" id="ln-m-dryer"/);
  assert.match(html, /ln-check/);
  const dryerHtml = html.slice(html.indexOf('ln-m-dryer'));
  assert.doesNotMatch(dryerHtml, /ln-tumble/);
  const full = /class="ln-arc"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/.exec(dryerHtml);
  assert.ok(Math.abs(full[1] / full[2] - 1) < 0.01, 'done ring is full');
  // string-built SVG that no browser validates: the group tree must balance
  // (a truncated/duplicated <g> ships silently otherwise — caught for real
  // on this branch: a doubled ln-heap put the water on the slosh) and each
  // machine renders exactly ONE heap
  assert.equal((html.match(/<g[\s>]/g) || []).length,
    (html.match(/<\/g>/g) || []).length, 'unbalanced <g> groups');
  assert.equal((html.match(/class="ln-heap"/g) || []).length, 2,
    'exactly one heap per machine');
  // per-machine SVG ids: gradients/clips must not collide across machines
  // (duplicate SVG ids silently resolve to the first)
  assert.match(html, /id="lnbz-washer"/);
  assert.match(html, /id="lnbz-dryer"/);
  assert.match(html, /url\(#lngl-washer\)/);
  assert.match(html, /url\(#lngl-dryer\)/);
  // the glanceable lines
  assert.match(html, /<span class="num">23<\/span><span class="ln-unit">min<\/span>/);
  assert.match(html, /Rinsing · done 2:23pm/);
  assert.match(html, />Done</);
  assert.match(html, /at 1:13pm/);
});

test('renderLaundry: loading placeholder, offline note, and label escaping', () => {
  // boot (null): neutral placeholder, never a flash of "unavailable"
  let r = renderLaundryHtml(null);
  assert.match(r.html, /wx-loading/);
  assert.doesNotMatch(r.html, /unavailable/i);
  // offline: header + slim note, column never blanked
  r = renderLaundryHtml({ available: false });
  assert.match(r.html, /Laundry/);
  assert.match(r.html, /Laundry unavailable/);
  // a hostile config label renders inert
  r = renderLaundryHtml({ available: true, machines: [
    { ...LN_WASHER_RUNNING, label: '<img src=x onerror=alert(1)>' }] });
  assert.doesNotMatch(r.html, /<img/);
});

test('renderLaundry: unlisted integration blanks the slot; the card returns by itself', () => {
  // the 2026-08-17 live-board regression: the slot div used to be built only
  // when the integration was listed at page-build time, so a wall that
  // reloaded during a transient server-side outage lost the card until a
  // manual refresh. Now the slot always exists and listing is re-checked
  // per render — vanish blanks it, reappearance restores it, no refresh.
  const { slot, sandbox } = renderLaundryHtml(null);
  vm.runInContext('hubData = { integrations: [] };', sandbox);
  sandbox.renderLaundry({ available: false }, LN_NOW);
  assert.equal(slot.innerHTML, '', 'unlisted + unavailable renders nothing');
  // deliberate asymmetry: a GOOD payload keeps rendering even while
  // unlisted — an /api/hub hiccup must not blank a live mid-cycle card
  // (same keep-last-good philosophy as fetchLaundry's failure counter)
  sandbox.renderLaundry({ available: true, machines: [LN_WASHER_RUNNING] }, LN_NOW);
  assert.match(slot.innerHTML, /ln-m ln-washer/,
    'a good payload renders even while unlisted');
  vm.runInContext(
    "hubData = { integrations: [{ id: 'laundry', enabled: true }] };", sandbox);
  sandbox.renderLaundry({ available: true, machines: [LN_WASHER_RUNNING] }, LN_NOW);
  assert.match(slot.innerHTML, /ln-m ln-washer/, 'card returns on reappearance');
});

test('a laundry listing flip repaints the slot even when the tile payload is unchanged', async () => {
  // fetchLaundry's payload-diff cannot see a LISTING change: across a token
  // outage the tile stays byte-identical ({"available": false}), so only
  // renderIntegrations noticing the flip keeps the slot honest — without it
  // the wall sticks blank where "Laundry unavailable" is owed (silent-
  // failure review, 2026-08-17).
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'laundry-slot';
  document.body.appendChild(slot);
  const down = { available: false };
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => down });
  // boot unlisted (token outage): blank slot
  vm.runInContext('hubData = { integrations: [] };', sandbox);
  await sandbox.fetchLaundry();
  sandbox.renderIntegrations({ integrations: [] });
  assert.equal(slot.innerHTML, '', 'unlisted + unavailable: blank');
  // the token returns (relist) while HA itself is still down — the tile
  // payload has not changed a byte, but the honest line must appear
  vm.runInContext(
    "hubData = { integrations: [{ id: 'laundry', enabled: true }] };", sandbox);
  sandbox.renderIntegrations({ integrations: [{ id: 'laundry', enabled: true }] });
  assert.match(slot.innerHTML, /Laundry unavailable/,
    'relisting repaints the honest unavailable line');
  // ...and unlisting again blanks it, same identical payload
  vm.runInContext('hubData = { integrations: [] };', sandbox);
  sandbox.renderIntegrations({ integrations: [] });
  assert.equal(slot.innerHTML, '', 'unlisting repaints back to blank');
});

test('laundryTick: countdown + arc update in place without rebuilding the drum', async () => {
  const payload = { available: true, machines: [LN_WASHER_RUNNING, LN_DRYER_DONE] };
  const { slot, document, sandbox } = renderLaundryHtml(payload);
  // laundryTick reads the module-scope laundryData binding, which only
  // fetchLaundry sets — deliver the payload through a stubbed fetch, then
  // repaint at the fixed clock (fetchLaundry rendered with the real one).
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => payload });
  await sandbox.fetchLaundry();
  sandbox.renderLaundry(payload, LN_NOW);
  // the washer is the first .ln-m block (payload order; the fake DOM does
  // not register innerHTML-parsed nodes by id, so walk the slot like
  // laundryTick itself does)
  const washer = () => slot.querySelectorAll('.ln-m')[0];
  const before = washer();
  // five minutes later the tick rewrites the text + arc, not the elements
  sandbox.laundryTick(LN_NOW + 5 * 60000);
  const after = washer();
  assert.equal(after, before, 'machine element identity preserved (no re-render)');
  assert.equal(after.querySelector('.num').textContent, '18');
  assert.equal(after.querySelector('.ln-sub').textContent, 'Rinsing · done 2:23pm');
  const arcEl = after.querySelector('.ln-arc');
  const dash = arcEl.getAttribute('stroke-dasharray');
  const [len, circ] = dash.split(' ').map(Number);
  assert.ok(Math.abs(len / circ - 18 / 60) < 0.01, 'arc drained to 18 min');
  // the tick's circumference must match the RENDERED ring's radius — the
  // two writers (render + tick) once diverged silently (44 vs 47.5) and a
  // ratio-only assertion was blind to it
  const ringR = Number(arcEl.getAttribute('r'));
  assert.ok(Math.abs(circ - 2 * Math.PI * ringR) < 0.1,
    `tick circumference ${circ} must equal 2πr of the rendered ring (r=${ringR})`);
  // count -> word shape change (finish slips past) rebuilds just the big line
  sandbox.laundryTick(LN_NOW + 40 * 60000);
  assert.match(washer().querySelector('.ln-big').innerHTML, /Any minute/);
});

test('updateTabVisibility + applyWallLayout: laundry has its own tab; alone it keeps the panels column', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
    { id: 'laundry', enabled: true, group: 'integration' },
  ] });
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('laundry').hidden, false, 'laundry gets its own tab');
  assert.equal(byTab('weather').hidden, true,
    'weather tab no longer survives on laundry alone (laundry moved out)');
  const grid = document.querySelector('.hub-grid');
  assert.match(grid.style.gridTemplateAreas || '', /panels/,
    'the WALL panels column still hosts the laundry slot, so it survives');
  // ...and laundry off drops its tab + the column (no custom panels here)
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'weather', enabled: false, group: 'integration' },
    { id: 'climate', enabled: false, group: 'integration' },
    { id: 'laundry', enabled: false, group: 'integration' },
  ] });
  assert.equal(byTab('laundry').hidden, true);
  assert.doesNotMatch(grid.style.gridTemplateAreas || '', /panels/);
  assert.equal(document.body.classList.contains('integ-off-laundry'), true,
    'the CSS hook that hides #laundry-slot is stamped');
  // active-tab fallback: parked on the laundry tab when it goes away
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'laundry', enabled: true, group: 'integration' },
  ] });
  sandbox.setTab('laundry');
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'laundry', enabled: false, group: 'integration' },
  ] });
  assert.equal(document.body.dataset.tab, 'chores',
    'hiding the active laundry tab falls back to the first visible tab');
});

test('fetchLaundry: keeps the last good card through transient failures, gives up after the limit', async () => {
  const { document, sandbox } = newHub();
  await flush();   // let the load-time fetchLaundry() (offline stub) settle first
  // configured install: the integration is listed (see renderLaundryHtml)
  vm.runInContext(
    "hubData = { integrations: [{ id: 'laundry', enabled: true }] };", sandbox);
  const slot = document.createElement('div');
  slot._id = 'laundry-slot';
  document.body.appendChild(slot);
  const good = { available: true, machines: [LN_WASHER_RUNNING] };
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => good });
  await sandbox.fetchLaundry();
  assert.match(slot.innerHTML, /ln-m ln-washer/, 'good card first');
  // the feed now blips: single failures must NOT blank the card
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchLaundry();   // fail 1
  assert.match(slot.innerHTML, /ln-m ln-washer/, 'last-good retained after 1 fail');
  assert.doesNotMatch(slot.innerHTML, /unavailable/i);
  await sandbox.fetchLaundry();   // fail 2
  assert.match(slot.innerHTML, /ln-m ln-washer/, 'last-good retained after 2 fails');
  // only after TILE_FAIL_LIMIT (3) consecutive misses does it fall back
  await sandbox.fetchLaundry();   // fail 3
  assert.match(slot.innerHTML, /Laundry unavailable/, 'gives up after the failure limit');
  // recovery: one good poll restores the card AND resets the counter
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => good });
  await sandbox.fetchLaundry();
  assert.match(slot.innerHTML, /ln-m ln-washer/, 'recovers on the next good poll');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchLaundry();   // a single new blip after recovery
  assert.match(slot.innerHTML, /ln-m ln-washer/,
    'counter was reset by the good poll (not a lifetime tally)');
});

test('lnLines reserved phase + a >60-minute cycle clamps the dial full', () => {
  const { sandbox } = newHub();
  const L = (m) => ({ ...sandbox.lnLines(m, LN_NOW) });
  // reserved (delayed start): no time claim either way — what the remaining
  // sensor holds during a delayed start is unverified
  assert.deepEqual(L({ id: 'w', phase: 'reserved', finishes_at: lnIso(90) }),
    { big: 'Scheduled', sub: 'delayed start' });
  assert.deepEqual(L({ id: 'w', phase: 'reserved', finishes_at: null }),
    { big: 'Scheduled', sub: 'delayed start' });
  // a 90-minute cycle: the 60-minute dial pins at a full ring
  const html = sandbox.laundryCardHtml({ available: true, machines: [
    { ...LN_WASHER_RUNNING, finishes_at: lnIso(90) }] }, LN_NOW);
  const arc = /class="ln-arc"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/.exec(html);
  assert.ok(Math.abs(arc[1] / arc[2] - 1) < 0.01, 'ring clamps full past 60 min');
  assert.match(html, /<span class="num">90<\/span>/, 'count still shows the real minutes');
});

test('lnWhen: weekday inside a week, a real date beyond it', () => {
  const { sandbox } = newHub();
  // Aug 16 2pm local, one day back -> weekday form (Sunday)
  assert.equal(sandbox.lnWhen(new Date(2026, 7, 16, 14, 0, 0).toISOString(), LN_NOW),
    'Sun 2:00pm');
  // 16 days back -> a date, never a this-week-looking weekday
  assert.equal(sandbox.lnWhen(new Date(2026, 7, 1, 14, 0, 0).toISOString(), LN_NOW),
    'Aug 1');
});

test('fetchLaundry: an unchanged payload does not repaint (tumble never restarts)', async () => {
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'laundry-slot';
  document.body.appendChild(slot);
  const good = { available: true, machines: [LN_WASHER_RUNNING] };
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(good)) });
  await sandbox.fetchLaundry();
  const el1 = slot.querySelectorAll('.ln-m')[0];
  assert.ok(el1, 'first poll painted the card');
  await sandbox.fetchLaundry();   // identical payload
  const el2 = slot.querySelectorAll('.ln-m')[0];
  assert.equal(el2, el1, 'identical poll skipped the innerHTML rebuild');
  // a changed payload DOES repaint
  const done = { available: true, machines: [{ ...LN_WASHER_RUNNING, phase: 'done', status: 'end', finishes_at: null }] };
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => done });
  await sandbox.fetchLaundry();
  assert.notEqual(slot.querySelectorAll('.ln-m')[0], el1, 'changed payload repainted');
});

// ---------------------------------------------------------------------------
// Fleet card: system health (gauntlet Task 4; the printer moved to its own
// card below it on 2026-11-15, see the printer tests further down). Rides the
// panels column under the laundry slot; no tab of its own — it shares the
// Weather tab (customPanelExists()-style rescue) since fleet has nowhere
// else to live on a phone.
// ---------------------------------------------------------------------------

const FLEET_HEALTHY = {
  available: true,
  fleet: { health: 'ok', hostsUp: 3, hostsTotal: 3, worstProblem: null,
    alerts: 0, cpuPercent: 17, memPercent: 44,
    storageUsedBytes: 3.8e12, storageTotalBytes: 8e12, hottestTempF: 121 },
  internet: { up: true, downMbps: 2358, upMbps: 2086 },
  printer: { health: 'ok', state: 'printing', job: 'Bracket_v3.gcode',
    progressPercent: 42, remainingMinutes: 96,
    nozzleF: 410, bedF: 140, online: true },
};

function renderFleetHtml(payload) {
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'fleet-slot';
  document.body.appendChild(slot);
  sandbox.renderFleet(payload);
  return { slot, html: slot.innerHTML, document, sandbox };
}

test('fleetCardHtml: healthy fleet: vitals and internet, and no printer readout (it has its own card)', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml(FLEET_HEALTHY);
  assert.match(html, /3 of 3 hosts up/);
  assert.doesNotMatch(html, /fleet-problem/, 'no problem line on a healthy fleet');
  assert.doesNotMatch(html, /printing|Bracket_v3|nozzle|42%/i, 'the printer lives on its own card now');
  // the enriched vitals grid + internet line
  assert.match(html, /fleet-vitals/);
  assert.match(html, /CPU<\/span><span class="fleet-vit-v num">17%/);
  assert.match(html, /RAM<\/span><span class="fleet-vit-v num">44%/);
  assert.match(html, /Storage<\/span><span class="fleet-vit-v num">3\.8 TB \/ 8 TB/);
  assert.match(html, /Hottest<\/span><span class="fleet-vit-v num">121°F/);
  assert.match(html, /Internet up/);
  assert.match(html, /2358 \/ 2086 Mbps link/);
  assert.doesNotMatch(html, /n\/a/, 'a fully-reported fleet shows no n/a');
});

test('fleetCardHtml: null vitals render "n/a", never a fabricated 0', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'ok', hostsUp: 3, hostsTotal: 3, worstProblem: null,
      alerts: null, cpuPercent: null, memPercent: null,
      storageUsedBytes: null, storageTotalBytes: null, hottestTempF: null },
    internet: { up: null, downMbps: null, upMbps: null },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  // every vital is "n/a", NOT 0
  assert.match(html, /CPU<\/span><span class="fleet-vit-v num">n\/a/);
  assert.match(html, /RAM<\/span><span class="fleet-vit-v num">n\/a/);
  assert.match(html, /Storage<\/span><span class="fleet-vit-v num">n\/a/);
  assert.match(html, /Hottest<\/span><span class="fleet-vit-v num">n\/a/);
  assert.doesNotMatch(html, /0%/, 'a null CPU/RAM is n/a, never 0%');
  assert.doesNotMatch(html, /0°F/, 'a null hottest temp is n/a, never 0°F');
  // internet up unknown (null) -> the line is omitted, never fabricated as up
  assert.doesNotMatch(html, /fleet-net/);
  assert.doesNotMatch(html, /Internet/);
  // no alerts badge when alerts is null/0
  assert.doesNotMatch(html, /fleet-alerts/);
});

test('fleetCardHtml: a degraded fleet shows the worst problem prominently, severity-coloured, with an alerts badge', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'crit', hostsUp: 4, hostsTotal: 5,
      worstProblem: 'OMEN Server /mnt/bulk full 100%',
      alerts: 3, cpuPercent: 62, memPercent: 88,
      storageUsedBytes: 8e12, storageTotalBytes: 8e12, hottestTempF: 189 },
    internet: { up: true, downMbps: 2358, upMbps: 2086 },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /fleet-problem st-crit">OMEN Server \/mnt\/bulk full 100%/);
  assert.match(html, /class="fleet-dot st-crit"/);
  assert.match(html, /fleet-alerts">3 alerts</);
  // vitals still render alongside the problem
  assert.match(html, /Hottest<\/span><span class="fleet-vit-v num">189°F/);
});

test('fleetCardHtml: internet down renders a red "Internet DOWN", no capacity numbers', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'warn', hostsUp: 3, hostsTotal: 3,
      worstProblem: 'ISP link down', alerts: 1, cpuPercent: 12, memPercent: 30,
      storageUsedBytes: 1e12, storageTotalBytes: 8e12, hottestTempF: 110 },
    internet: { up: false, downMbps: null, upMbps: null },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /fleet-net st-crit">.*Internet DOWN/s);
  assert.doesNotMatch(html, /Mbps/);
  assert.doesNotMatch(html, /Internet up/);
});

test('fleetCardHtml: one storage end missing -> Storage is n/a (never a half-ratio)', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'ok', hostsUp: 3, hostsTotal: 3, worstProblem: null,
      alerts: 0, cpuPercent: 17, memPercent: 44,
      storageUsedBytes: 3.8e12, storageTotalBytes: null, hottestTempF: 121 },
    internet: { up: true, downMbps: 900, upMbps: null },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /Storage<\/span><span class="fleet-vit-v num">n\/a/);
  // a lone downMbps still labels as link capacity
  assert.match(html, /900 Mbps link/);
});

test('fleetBytesStr/fleetPctStr: unit thresholds and n/a for non-finite', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.fleetBytesStr(8e12), '8 TB');
  assert.equal(sandbox.fleetBytesStr(3.8e12), '3.8 TB');
  assert.equal(sandbox.fleetBytesStr(500e9), '500 GB');
  assert.equal(sandbox.fleetBytesStr(2.5e9), '2.5 GB');
  assert.equal(sandbox.fleetBytesStr(null), null);
  assert.equal(sandbox.fleetBytesStr(-5), null);
  assert.equal(sandbox.fleetPctStr(0), '0%');   // a real 0 IS shown
  assert.equal(sandbox.fleetPctStr(17), '17%');
  assert.equal(sandbox.fleetPctStr(null), 'n/a');
  assert.equal(sandbox.fleetPctStr('nope'), 'n/a');
});

test('fleetCardHtml: unhealthy fleet shows the worst problem, escaped', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'crit', hostsUp: 2, hostsTotal: 3,
      worstProblem: '<script>alert(1)</script> nas offline' },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /2 of 3 hosts up/);
  assert.match(html, /class="fleet-dot st-crit"/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /nas offline/);
});

test('fleetCardHtml: a down host maps to the crit tier (no separate visual tier for "down")', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'down', hostsUp: 2, hostsTotal: 3, worstProblem: 'omen down' },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /class="fleet-dot st-crit"/);
});

test('renderFleet: loading placeholder, offline note, and when its title opens the console', () => {
  // boot (null): neutral placeholder, never a flash of "unavailable"
  let r = renderFleetHtml(null);
  assert.match(r.html, /wx-loading/);
  assert.doesNotMatch(r.html, /unavailable/i);

  // unavailable (integration off / proxy down): honest note, header intact
  r = renderFleetHtml({ available: false });
  assert.match(r.html, /Fleet unavailable/);
  assert.doesNotMatch(r.html, /data-overlay="panel:fleet"/);
  assert.match(r.html, />Fleet</, 'the header stands even when unavailable');

  // the title opens the console ONLY when a 'fleet' links.panels entry exists
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'fleet-slot';
  document.body.appendChild(slot);
  sandbox.renderFleet(FLEET_HEALTHY);
  assert.doesNotMatch(slot.innerHTML, /data-overlay="panel:fleet"/,
    'no panel configured -> a plain title');
  vm.runInContext(
    "links = { panels: [{ id: 'fleet', label: 'Fleet Console', "
    + "url: 'http://fleet.invalid/', vw: 1920, vh: 1080, full: 'fit' }] };",
    sandbox);
  sandbox.renderFleet(FLEET_HEALTHY);
  assert.match(slot.innerHTML, /data-overlay="panel:fleet"/);
  assert.match(slot.innerHTML, /aria-label="[^"]+, console"/);
});

test('buildPanels: a configured fleet panels entry is full-screen-only (no always-on iframe embed)', () => {
  const { document, sandbox } = newHub();
  vm.runInContext(
    "links = { panels: [ { id: 'fleet', label: 'Fleet Console', "
    + "url: 'http://fleet.invalid/', vw: 1920, vh: 1080, full: 'fit' } ] };",
    sandbox);
  sandbox.buildPanels();
  const html = document.getElementById('panels').innerHTML;
  assert.match(html, /id="fleet-slot"/, 'the native card slot exists');
  assert.ok(!html.includes('id="frame-fleet"'), 'no iframe embed for fleet');
  // the fleet slot is built UNCONDITIONALLY, same as laundry, even with no
  // links.panels entry at all
  const { document: d2, sandbox: s2 } = newHub();
  vm.runInContext("links = { panels: [] };", s2);
  s2.buildPanels();
  assert.match(d2.getElementById('panels').innerHTML, /id="fleet-slot"/);
});

test('fetchFleet: keeps the last good card through a transient failure, gives up after the limit', async () => {
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'fleet-slot';
  document.body.appendChild(slot);
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => FLEET_HEALTHY });
  await sandbox.fetchFleet();
  assert.match(slot.innerHTML, /3 of 3 hosts up/, 'good card first');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchFleet();   // fail 1
  assert.match(slot.innerHTML, /3 of 3 hosts up/, 'last-good retained after 1 fail');
  await sandbox.fetchFleet();   // fail 2
  assert.match(slot.innerHTML, /3 of 3 hosts up/, 'last-good retained after 2 fails');
  await sandbox.fetchFleet();   // fail 3 -> gives up
  assert.match(slot.innerHTML, /Fleet unavailable/, 'gives up after the failure limit');
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => FLEET_HEALTHY });
  await sandbox.fetchFleet();
  assert.match(slot.innerHTML, /3 of 3 hosts up/, 'recovers on the next good poll');
});

test('toggle off hides #fleet-slot via the registry CSS hook and reflows the wall/tab', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  seedWallGrid(document);
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'fleet', enabled: true, group: 'integration' },
  ] });
  assert.equal(document.body.classList.contains('integ-off-fleet'), false);
  const byTab = (t) => document.querySelectorAll('.tab-btn')
    .find((b) => b.dataset.tab === t);
  assert.equal(byTab('weather').hidden, false,
    'fleet alone (no weather/climate) keeps the Weather tab reachable');
  const grid = document.querySelector('.hub-grid');
  assert.match(grid.style.gridTemplateAreas || '', /panels/,
    'the wall panels column survives on fleet alone');
  // toggle off: the CSS hook is stamped, and with nothing else backing the
  // panels column or the weather tab, both reflow away
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'fleet', enabled: false, group: 'integration' },
  ] });
  assert.equal(document.body.classList.contains('integ-off-fleet'), true,
    'the CSS hook that hides #fleet-slot is stamped');
  assert.equal(byTab('weather').hidden, true, 'weather tab reflows away with fleet off');
  assert.doesNotMatch(grid.style.gridTemplateAreas || '', /panels/,
    'the panels column reflows away with nothing left to show');
  // toggle back on: instant return, no refetch gap
  sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'fleet', enabled: true, group: 'integration' },
  ] });
  assert.equal(document.body.classList.contains('integ-off-fleet'), false);
  assert.equal(byTab('weather').hidden, false);
});

// --- three-agent review fixes (MUST-FIX 1/4/5/6, FIX 3, gap tests) -------

test('fleetHealthCls: null/missing/unrecognized health is neutral st-unknown, never green', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.fleetHealthCls(null), ' st-unknown');
  assert.equal(sandbox.fleetHealthCls(undefined), ' st-unknown');
  assert.equal(sandbox.fleetHealthCls('wat'), ' st-unknown');
  assert.notEqual(sandbox.fleetHealthCls(null), ' st-good');
  assert.notEqual(sandbox.fleetHealthCls('wat'), ' st-good');
  assert.equal(sandbox.fleetHealthCls('ok'), ' st-good');
  assert.equal(sandbox.fleetHealthCls('warn'), ' st-warn');
  assert.equal(sandbox.fleetHealthCls('crit'), ' st-crit');
  assert.equal(sandbox.fleetHealthCls('down'), ' st-crit');
});

test('fleetCardHtml: a fleet with null health renders the neutral st-unknown dot, not st-good', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: null, hostsUp: 3, hostsTotal: 3, worstProblem: null },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /class="fleet-dot st-unknown"/);
  assert.doesNotMatch(html, /class="fleet-dot st-good"/);
});

test('fleetCardHtml: health "warn" renders the st-warn tier', () => {
  const { sandbox } = newHub();
  const html = sandbox.fleetCardHtml({
    available: true,
    fleet: { health: 'warn', hostsUp: 2, hostsTotal: 3, worstProblem: 'disk 91% full' },
    printer: { health: 'ok', state: 'idle', job: null, progressPercent: null,
      remainingMinutes: null, nozzleF: null, bedF: null, online: true },
  });
  assert.match(html, /class="fleet-dot st-warn"/);
  assert.match(html, /disk 91% full/);
});

test('fleetRemainStr: under 60 minutes omits the hour part ("~Xm left")', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.fleetRemainStr(45), '~45m left');
  assert.equal(sandbox.fleetRemainStr(0), '~0m left');
  assert.equal(sandbox.fleetRemainStr(59), '~59m left');
});

test('renderFleet: a custom fleet.label rides the card header, falling back to "Fleet"', () => {
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'fleet-slot';
  document.body.appendChild(slot);
  sandbox.renderFleet({ ...FLEET_HEALTHY, label: 'Print Farm' });
  assert.match(slot.innerHTML, />Print Farm</);
  sandbox.renderFleet(FLEET_HEALTHY);   // no label configured
  assert.match(slot.innerHTML, />Fleet</);
  assert.doesNotMatch(slot.innerHTML, />Print Farm</);
});

test('fetchFleet: a stale last-good card is visibly marked from the FIRST failure, not just at give-up', async () => {
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'fleet-slot';
  document.body.appendChild(slot);
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => FLEET_HEALTHY });
  await sandbox.fetchFleet();
  assert.doesNotMatch(slot.innerHTML, /is-stale|fleet-stale/, 'a fresh good card is never marked stale');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchFleet();   // fail 1 — still last-good, but now stale
  assert.match(slot.innerHTML, /3 of 3 hosts up/, 'still showing the last-good card');
  assert.match(slot.innerHTML, /class="card fleet is-stale"/, 'stale affordance from the first failure');
  assert.match(slot.innerHTML, /fleet-stale">stale</, 'a visible stale badge, not just a class');
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => FLEET_HEALTHY });
  await sandbox.fetchFleet();   // recovers
  assert.doesNotMatch(slot.innerHTML, /is-stale|fleet-stale/, 'stale affordance clears on the next good poll');
});

test('fleetCardHtml/printerCardHtml: a wrong-typed/partial proxy payload renders "status unknown" and never throws', () => {
  const { sandbox } = newHub();
  // Exactly the shapes the fail-soft proxy can legitimately hand back on a
  // flaky upstream: numeric state, non-numeric progress, missing hostsUp/health.
  assert.doesNotThrow(() => {
    const html = sandbox.fleetCardHtml({
      available: true,
      fleet: { worstProblem: null },   // health, hostsUp, hostsTotal all missing
      printer: { health: 'ok', state: 12345, job: null,
        progressPercent: 'not-a-number', remainingMinutes: null,
        nozzleF: null, bedF: null, online: true },
    });
    assert.match(html, /status unknown/);
    assert.match(html, /class="fleet-dot st-unknown"/);
    const pr = sandbox.printerCardHtml({
      available: true,
      printer: { health: 'ok', state: 12345, job: 99, progressPercent: 'not-a-number',
        remainingMinutes: 'x', nozzleF: 'hot', bedF: null, online: true,
        layerCurrent: 'a', layerTotal: 0, speed: 3, stage: {}, ams: 'nope' },
    });
    assert.match(pr, /pr-ring-none/, 'a non-number progress is no ring, not 0%');
    assert.doesNotMatch(pr, /pr-temp"|pr-ams"|Layer|done /);
  });
});

// ---------------------------------------------------------------------------
// Printer card (2026-11-15): its own card above Fleet, fed by the same
// /api/tiles/fleet payload. Progress ring, finish time, layers, temps, the AMS
// spools in their real filament colors, stage / error / speed lines.
// ---------------------------------------------------------------------------

const PR_TRAY = (slot, type, color, extra = {}) => ({ slot, loaded: true, type, color,
  name: null, remainPercent: null, active: false, ...extra });
const PRINTER_LIVE = {
  available: true,
  fleet: FLEET_HEALTHY.fleet,
  printer: { health: 'ok', state: 'RUNNING', online: true,
    job: 'holiday-ornaments_4_colors.gcode.3mf', progressPercent: 45,
    remainingMinutes: 96, nozzleF: 428, bedF: 149, chamberF: 88,
    nozzleTargetF: 428, bedTargetF: 149, layerCurrent: 187, layerTotal: 412,
    speed: 'Standard', stage: null, errorCode: null,
    ams: [
      { id: 0, humidityPercent: 21, trays: [
        PR_TRAY(0, 'PLA', '#1F8A5B'),
        PR_TRAY(1, 'PLA', '#F4F1EA', { name: 'PLA Basic', remainPercent: 62, active: true }),
        { slot: 2, loaded: false, type: null, color: null, name: null, remainPercent: null, active: false },
        PR_TRAY(3, 'PETG', '#2C6BD1', { remainPercent: 88 }),
      ] },
      { id: 128, humidityPercent: 12, trays: [PR_TRAY(0, 'PA', '#1B1B1F')] },
    ] },
};
const prWith = (over) => ({ ...PRINTER_LIVE, printer: { ...PRINTER_LIVE.printer, ...over } });

test('printerCardHtml: printing: ring at the percent, finish time, layers, temps', () => {
  const { sandbox } = newHub();
  const now = new Date(2026, 10, 15, 14, 0).getTime();
  const html = sandbox.printerCardHtml(PRINTER_LIVE, false, now);
  assert.match(html, /class="card printer tone-run"/);
  assert.match(html, /<div class="pr-state">Printing</);
  const dash = (2 * Math.PI * 34 * 0.45).toFixed(2);
  assert.match(html, new RegExp(`stroke-dasharray="${dash} `), 'arc length is 45% of the ring');
  assert.match(html, />45<small>%<\/small>/);
  assert.match(html, /done 3:36pm\u00A0· 1h 36m left/);
  assert.match(html, /Layer 187 of 412/);
  assert.match(html, /holiday ornaments 4 colors</, 'file name reads as words');
  assert.match(html, /Nozzle<\/span><span class="pr-temp-v num">428°<small>F/);
  assert.match(html, /Chamber<\/span><span class="pr-temp-v num">88°/);
  assert.doesNotMatch(html, /heating to/, 'at target: no heating line');
  assert.match(html, /Printing with White PLA Basic · Standard speed/);
});

test('printerCardHtml: AMS spools in their colors, the feeding one lit, empty slots dashed', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(PRINTER_LIVE);
  assert.match(html, /AMS 1<\/span>/);
  assert.match(html, /AMS HT<\/span>/, 'an id of 128+ is an AMS HT, not "AMS 2"');
  assert.match(html, /21% RH/);
  assert.match(html, /style="fill:#1F8A5B"/);
  assert.equal((html.match(/pr-spool is-active/g) || []).length, 1);
  assert.match(html, /pr-spool is-empty/);
  assert.match(html, /PLA <b class="num">62%<\/b>/, 'a tagged spool shows what is left');
  const left = (2 * Math.PI * 18.5 * 0.88).toFixed(2);
  assert.match(html, new RegExp(`pr-spool-left"[^>]*stroke-dasharray="${left} `));
});

test('printerCardHtml: a spool color is only ever a #RRGGBB in the style attribute', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(prWith({ ams: [{ id: 0, humidityPercent: null, trays: [
    PR_TRAY(0, 'PLA', 'red;background:url(x)'), PR_TRAY(1, '<b>x</b>', '#12345'),
  ] }] }));
  assert.doesNotMatch(html, /style="fill:/, 'no unchecked color reaches the style');
  assert.match(html, /pr-spool no-color/);
  assert.doesNotMatch(html, /<b>x<\/b>/, 'type is escaped');
  assert.doesNotMatch(html, /RH/, 'unknown humidity is left out');
});

test('printerCardHtml: getting ready shows the stage and the heaters climbing', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(prWith({ state: 'PREPARE', progressPercent: 0,
    stage: 'Heating the bed', bedF: 92, nozzleF: 300 }));
  assert.match(html, /Getting ready/);
  assert.match(html, /<div class="pr-stage">Heating the bed</);
  assert.match(html, /heating to 149°/);
  assert.match(html, /heating to 428°/);
  assert.doesNotMatch(html, /pr-ring-arc/, 'a 0% arc is not drawn (its round cap is a dot)');
  // getting ready can still carry the LAST job's progress and time left
  const prep = sandbox.printerCardHtml(prWith({ state: 'PREPARE', stage: 'Leveling the bed' }));
  assert.match(prep, /pr-ring-none/, 'no ring percent while getting ready');
  assert.doesNotMatch(prep, /m left|done /, 'no time left while getting ready');
});

test('printerCardHtml: paused shows time left but no finish clock; failed shows neither', () => {
  const { sandbox } = newHub();
  const paused = sandbox.printerCardHtml(prWith({ state: 'PAUSE', remainingMinutes: 250,
    stage: 'Changing filament' }));
  assert.match(paused, /tone-warn/);
  assert.match(paused, /4h 10m left/);
  assert.doesNotMatch(paused, /done /, 'a paused finish time slides every minute');
  assert.match(paused, /Paused on White PLA Basic/);
  const failed = sandbox.printerCardHtml(prWith({ state: 'FAILED', errorCode: '03008001' }));
  assert.match(failed, /tone-crit/);
  assert.match(failed, /Error 0300-8001 · check the printer/);
  assert.doesNotMatch(failed, /m left|done |speed/);
});

test('printerCardHtml: an error turns the card red but a paused print keeps its details', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(prWith({ errorCode: '0500C010' }));
  assert.match(html, /class="card printer tone-crit"/);
  assert.match(html, /Error 0500-C010/);
  const paused = sandbox.printerCardHtml(prWith({ state: 'PAUSE', errorCode: '03008001',
    stage: 'Paused: nozzle clog' }));
  assert.match(paused, /tone-crit/);
  assert.match(paused, /pr-state">Paused</);
  assert.match(paused, /1h 36m left/, 'time left stays on a print paused by an error');
  assert.match(paused, /Layer 187 of 412/);
  assert.match(paused, /pr-spool is-active/, 'the loaded spool stays lit');
  assert.match(paused, /Paused on White PLA Basic · Standard speed/);
  // a code in an unexpected shape is shown as sent, never dropped
  assert.match(sandbox.printerCardHtml(prWith({ errorCode: 'E-12' })), /Error E-12 ·/);
});

test('printerCardHtml: finished and idle never claim heating, a finish time or a 0%', () => {
  const { sandbox } = newHub();
  const done = sandbox.printerCardHtml(prWith({ state: 'FINISH', progressPercent: 100,
    remainingMinutes: 0, nozzleF: 95, bedF: 88 }));
  assert.match(done, /Finished/);
  assert.match(done, /Last print · /);
  assert.doesNotMatch(done, /heating to|done |Layer|speed/);
  const idle = sandbox.printerCardHtml(prWith({ state: 'IDLE', job: null, progressPercent: 0,
    remainingMinutes: 0, nozzleF: 72, bedF: 70 }));
  assert.match(idle, /<div class="pr-state">Idle</);
  assert.match(idle, /pr-ring-none/);
  assert.doesNotMatch(idle, /0<small>%|heating to|pr-job/);
});

test('printerCardHtml: offline says offline; missing `online` or no state is unknown, never a reading', () => {
  const { sandbox } = newHub();
  const off = sandbox.printerCardHtml(prWith({ online: false, state: 'offline' }));
  assert.match(off, /Printer offline/);
  for (const over of [{ online: undefined }, { online: 'true' }, { state: null }]) {
    const html = sandbox.printerCardHtml(prWith(over));
    assert.match(html, /Printer status unknown/, JSON.stringify(over));
    assert.doesNotMatch(html, /pr-temp|pr-ring|Printer offline/);
  }
});

test('printerCardHtml: a finish after midnight names the day; a stale card drops the clock time', () => {
  const { sandbox } = newHub();
  const now = new Date(2026, 10, 15, 23, 30).getTime();   // Sun 11:30pm local
  const html = sandbox.printerCardHtml(prWith({ remainingMinutes: 120 }), false, now);
  assert.match(html, /done Mon 1:30am\u00A0· 2h 0m left/);
  const stale = sandbox.printerCardHtml(prWith({ remainingMinutes: 120 }), true, now);
  assert.doesNotMatch(stale, /done |m left/,
    'a stale card shows no time: it would not count down, and now + left would slide');
  assert.match(stale, /Layer 187 of 412/, 'the rest of the last-good card stays');
  assert.doesNotMatch(stale, /is-active|Printing with/, 'no live "feeding" claim on stale data');
  const staleWarm = sandbox.printerCardHtml(prWith({ state: 'PREPARE', bedF: 92 }), true, now);
  assert.doesNotMatch(staleWarm, /heating to/, 'no live "heating" claim on stale data');
});

test('printerCardHtml: an absurd time left is ignored, never a crash or a far-future date', () => {
  const { sandbox } = newHub();
  for (const state of ['RUNNING', 'PAUSE']) {
    for (const mins of [2e11, 1e300, 14 * 24 * 60 + 1]) {
      let html;
      assert.doesNotThrow(() => { html = sandbox.printerCardHtml(prWith({ state, remainingMinutes: mins })); });
      assert.doesNotMatch(html, /done |m left|d left/, `${state} ${mins}`);
    }
  }
  // the two-week edge itself still shows
  assert.match(sandbox.printerCardHtml(prWith({ remainingMinutes: 14 * 24 * 60 })), /336h 0m left/);
});

test('printerCardHtml: unknown, non-string and prototype-named states read as words, never undefined', () => {
  const { sandbox } = newHub();
  const odd = sandbox.printerCardHtml(prWith({ state: 'SOMETHING_NEW' }));
  assert.match(odd, /<div class="pr-state">Something new</);
  assert.match(odd, /tone-idle/);
  for (const state of ['constructor', 'toString', '__proto__']) {
    const html = sandbox.printerCardHtml(prWith({ state }));
    assert.doesNotMatch(html, /undefined/, state);
  }
  const five = sandbox.printerCardHtml(prWith({ state: 5 }));
  assert.match(five, /pr-state">Unknown</);
  assert.match(five, /pr-ring-none/, 'an unknown state shows no progress');
  assert.match(sandbox.printerCardHtml(prWith({ state: '__proto__' })), /pr-state">Proto</);
  assert.match(sandbox.printerCardHtml(prWith({ state: ' Running ' })), /pr-state">Printing</);
});

test('printerCardHtml: the loaded spool glows only while a print is under way', () => {
  const { sandbox } = newHub();
  assert.match(sandbox.printerCardHtml(PRINTER_LIVE), /pr-spool is-active/);
  assert.match(sandbox.printerCardHtml(prWith({ state: 'PAUSE' })), /pr-spool is-active/);
  for (const state of ['FINISH', 'IDLE', 'FAILED', 'PREPARE']) {
    assert.doesNotMatch(sandbox.printerCardHtml(prWith({ state })), /is-active|Printing with|Loaded/, state);
  }
});

test('printerCardHtml: an impossible layer count is left out', () => {
  const { sandbox } = newHub();
  for (const over of [{ layerCurrent: 500, layerTotal: 100 }, { layerCurrent: -3 },
    { layerCurrent: 1.5 }, { layerTotal: 0 }]) {
    assert.doesNotMatch(sandbox.printerCardHtml(prWith(over)), /Layer/, JSON.stringify(over));
  }
});

test('printerAmsHtml: units are named from their own id, so a bad one never renumbers the rest', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerAmsHtml([
    { id: 0, humidityPercent: 20, trays: [] },            // no trays: not drawn
    { id: 'x', humidityPercent: 20, trays: [PR_TRAY(0, 'PLA', '#FFFFFF')] },
    { id: 1, humidityPercent: 20, trays: [PR_TRAY(0, 'PLA', '#FFFFFF')] },
  ]);
  assert.match(html, /AMS 2<\/span>/);
  assert.doesNotMatch(html, /AMS 1</);
});

test('toggle: printer alone keeps the panels column and Weather tab; off hides only its slot; back on returns', () => {
  const { sandbox, document } = newHub();
  seedTabbar(document);
  seedWallGrid(document);
  const byTab = (t) => document.querySelectorAll('.tab-btn').find((b) => b.dataset.tab === t);
  const grid = document.querySelector('.hub-grid');
  const set = (fleet, printer) => sandbox.renderIntegrations({ integrations: [
    { id: 'chores', enabled: true, group: 'feature' },
    { id: 'fleet', enabled: fleet, group: 'integration' },
    { id: 'printer', enabled: printer, group: 'integration' },
  ] });
  set(false, true);
  assert.equal(byTab('weather').hidden, false, 'printer alone keeps the Weather tab');
  assert.match(grid.style.gridTemplateAreas || '', /panels/, 'printer alone keeps the panels column');
  assert.equal(document.body.classList.contains('integ-off-printer'), false);
  set(true, false);
  assert.equal(document.body.classList.contains('integ-off-printer'), true);
  assert.equal(document.body.classList.contains('integ-off-fleet'), false);
  assert.equal(byTab('weather').hidden, false);
  set(false, false);
  assert.equal(byTab('weather').hidden, true, 'nothing left on the Weather tab: it reflows away');
  assert.doesNotMatch(grid.style.gridTemplateAreas || '', /panels/);
  set(false, true);
  assert.equal(document.body.classList.contains('integ-off-printer'), false, 'instant return');
  assert.equal(byTab('weather').hidden, false);
});

test('printerCardHtml: missing readings are left out, never shown as 0', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(prWith({ nozzleF: null, chamberF: undefined,
    layerCurrent: null, remainingMinutes: null, ams: [], speed: null }));
  assert.doesNotMatch(html, /Nozzle|Chamber|Layer|done |pr-ams|pr-foot/);
  assert.match(html, /Bed<\/span>/);
  assert.doesNotMatch(html, /0°/);
});

test('printerCardHtml: state, stage, job, filament name and error code are escaped', () => {
  const { sandbox } = newHub();
  const html = sandbox.printerCardHtml(prWith({ state: '<img src=x onerror=alert(1)>',
    stage: '<script>a()</script>', job: '<script>b()</script>.3mf', errorCode: '<i>',
    ams: [{ id: 0, humidityPercent: 1, trays: [PR_TRAY(0, 'PLA', '#FFFFFF',
      { name: '<script>c()</script>', active: true })] }] }));
  assert.doesNotMatch(html, /<script>|<img|<i>/);
});

test('printerColorName: plain color words from the filament hex', () => {
  const { sandbox } = newHub();
  const cases = { '#FFFFFF': 'White', '#F4F1EA': 'White', '#161616': 'Black',
    '#808080': 'Gray', '#D6372E': 'Red', '#057748': 'Green', '#2C6BD1': 'Blue',
    '#688197': 'Blue', '#F2B33D': 'Orange', '#F5E642': 'Yellow', '#8E5BD0': 'Purple',
    '#E86FB0': 'Pink', '#6B3F1F': 'Brown' };
  for (const [hex, name] of Object.entries(cases)) {
    assert.equal(sandbox.printerColorName(hex), name, hex);
  }
  for (const bad of ['', 'red', '#12345', null, 7]) assert.equal(sandbox.printerColorName(bad), '');
});

test('printerJobName: slicer file names read as words', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.printerJobName('Bracket_v3.gcode'), 'Bracket v3');
  assert.equal(sandbox.printerJobName('a--b__c.gcode.3mf'), 'a b c');
  assert.equal(sandbox.printerJobName('plate.3mf'), 'plate');
  assert.equal(sandbox.printerJobName(null), '');
});

test('renderPrinter: header, loading placeholder, unavailable note, and the stale mark', async () => {
  const { document, sandbox } = newHub();
  await flush();
  const slot = document.createElement('div');
  slot._id = 'printer-slot';
  document.body.appendChild(slot);
  sandbox.renderPrinter(null);
  assert.match(slot.innerHTML, />3D Printer</);
  assert.match(slot.innerHTML, /wx-loading/, 'boot: placeholder, not "unavailable"');
  sandbox.renderPrinter({ available: false });
  assert.match(slot.innerHTML, /Printer unavailable/);
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => PRINTER_LIVE });
  await sandbox.fetchFleet();
  assert.match(slot.innerHTML, /pr-state">Printing/, 'every fleet poll repaints the printer card');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.fetchFleet();
  assert.match(slot.innerHTML, /class="card printer tone-run is-stale"/);
  assert.match(slot.innerHTML, /fleet-stale">stale</);
  await sandbox.fetchFleet();
  await sandbox.fetchFleet();   // past the failure limit: gives up honestly
  assert.match(slot.innerHTML, /Printer unavailable/);
});

// ---------------------------------------------------------------------------
// To-Do wall card: the 3-tier digest (Now / Soon / Later). The compact card
// used to show ONLY the `now` bucket plus three count chips; it now surfaces
// all three tiers, bounded by a fixed row budget, with a "+N more" control per
// tier that opens the full list. todoDigest() is the pure allocator; the markup
// tests pin todoCardHtml()'s rendering of it.
// ---------------------------------------------------------------------------
function tItem(id, bucket, { done = false } = {}) {
  return {
    id, title: `t${id}`, bucket,
    created_at: `2026-08-17T0${id % 9}:00:00Z`,
    done_at: done ? '2026-08-17T09:00:00Z' : null,
    done_date: done ? '2026-08-17' : null,
  };
}
const tOpen = (n, bucket) => Array.from({ length: n }, (_, i) => tItem(i + 1, bucket));
const tDone = (n, bucket) => Array.from({ length: n }, (_, i) => tItem(100 + i, bucket, { done: true }));
const DIGEST_BUDGET = 9;

test('todoDigest: fills all three tiers when they fit the budget', () => {
  const { sandbox } = newHub();
  // [...g] rehomes the sandbox-realm array so deepEqual doesn't trip on the
  // vm's separate Array.prototype (same reason other tests JSON-normalize).
  const g = [...sandbox.todoDigest({ now: tOpen(2, 'now'), soon: tOpen(3, 'soon'), later: tOpen(2, 'later') }, DIGEST_BUDGET)];
  assert.equal(g.length, 3);
  assert.deepEqual(g.map((x) => x.bucket), ['now', 'soon', 'later']);
  assert.deepEqual(g.map((x) => x.rows.length), [2, 3, 2]);
  assert.deepEqual(g.map((x) => x.openCount), [2, 3, 2]);
  assert.deepEqual(g.map((x) => x.moreOpen), [0, 0, 0]);
});

test('todoDigest: omits tiers that have no items', () => {
  const { sandbox } = newHub();
  const g = sandbox.todoDigest({ now: tOpen(1, 'now'), soon: [], later: [] }, DIGEST_BUDGET);
  assert.equal(g.length, 1);
  assert.equal(g[0].bucket, 'now');
});

test('todoDigest: bounds a long tier to the budget and reports hidden open as moreOpen', () => {
  const { sandbox } = newHub();
  const g = sandbox.todoDigest({ now: tOpen(12, 'now'), soon: [], later: [] }, DIGEST_BUDGET);
  assert.equal(g.length, 1);
  assert.equal(g[0].rows.length, DIGEST_BUDGET);
  assert.equal(g[0].moreOpen, 3);
});

test('todoDigest: guarantees soon and later each show >=1 row behind a long now list', () => {
  const { sandbox } = newHub();
  const g = sandbox.todoDigest({ now: tOpen(20, 'now'), soon: tOpen(5, 'soon'), later: tOpen(5, 'later') }, DIGEST_BUDGET);
  const by = Object.fromEntries(g.map((x) => [x.bucket, x]));
  assert.ok(by.soon.rows.length >= 1, 'soon keeps at least one visible row');
  assert.ok(by.later.rows.length >= 1, 'later keeps at least one visible row');
  const total = g.reduce((n, x) => n + x.rows.length, 0);
  assert.equal(total, DIGEST_BUDGET, 'never exceeds the budget');
  assert.equal(by.soon.moreOpen, 4);
  assert.equal(by.later.moreOpen, 4);
});

test('todoDigest: just-checked lingerers fill only leftover budget and are never counted as more', () => {
  const { sandbox } = newHub();
  const g = sandbox.todoDigest({ now: [...tOpen(2, 'now'), ...tDone(3, 'now')], soon: [], later: [] }, DIGEST_BUDGET);
  assert.equal(g.length, 1);
  assert.equal(g[0].rows.length, 5, 'shows the 2 open + 3 just-checked rows');
  assert.equal(g[0].openCount, 2, 'the header count is open items only');
  assert.equal(g[0].moreOpen, 0, 'a hidden done item is not advertised as more');
  assert.equal(g[0].rows.filter((t) => t.done_at).length, 3, 'the done rows linger');
});

test('todoDigest: open items win the budget over another tier\'s just-checked lingerers', () => {
  const { sandbox } = newHub();
  const g = sandbox.todoDigest(
    { now: [...tOpen(2, 'now'), ...tDone(7, 'now')], soon: tOpen(5, 'soon'), later: [] },
    DIGEST_BUDGET,
  );
  const by = Object.fromEntries(g.map((x) => [x.bucket, x]));
  assert.equal(by.soon.rows.length, 5, 'all 5 actionable soon items stay visible');
  assert.equal(by.soon.moreOpen, 0);
  assert.equal(by.now.moreOpen, 0, 'no open now item is hidden');
  const total = g.reduce((n, x) => n + x.rows.length, 0);
  assert.equal(total, DIGEST_BUDGET);
});

test('todoCardHtml: renders labeled tier groups with open counts and drops the old chip footer', () => {
  const { sandbox } = newHub();
  const html = sandbox.todoCardHtml({ now: tOpen(2, 'now'), soon: tOpen(3, 'soon'), later: tOpen(2, 'later') });
  assert.equal((html.match(/todo-grp-head/g) || []).length, 2, 'a head per non-empty tier');
  assert.match(html, />Now<span class="todo-grp-count">2</);
  assert.match(html, />Soon<span class="todo-grp-count">3</);
  assert.match(html, /shead-chip">2 later</);
  assert.match(html, /data-todo="1"/, 'rows are tap-to-complete');
  assert.ok(!/class="foot"/.test(html), 'the count-chip footer is gone');
});

test('todoCardHtml: an over-budget tier shows a "+N more" control that opens the full list', () => {
  const { sandbox } = newHub();
  const html = sandbox.todoCardHtml({ now: tOpen(12, 'now'), soon: [], later: [] });
  assert.match(html, /class="todo-more"[^>]*data-overlay="todos"/);
  assert.match(html, /\+6 more/);
  assert.doesNotMatch(html, /shead-chip/, 'nothing under Later, nothing said');
});

test('todoCardHtml: an empty list shows the empty note and no tier groups', () => {
  const { sandbox } = newHub();
  const html = sandbox.todoCardHtml({ now: [], soon: [], later: [] });
  assert.match(html, /<div class="card todo is-none"><div class="todo-none"><svg class="todo-none-art"[^]*<b>Nothing on the list<\/b>/);
  assert.ok(!/todo-grp/.test(html));
});

test('todoCardHtml: with items only under Later the card does not read as an empty list', () => {
  const { sandbox } = newHub();
  const html = sandbox.todoCardHtml({ now: [], soon: [], later: [...tOpen(4, 'later'), ...tDone(1, 'later')] });
  assert.match(html, /<b>Nothing for now or soon<\/b><span>the rest is in Later<\/span>/);
  assert.match(html, /shead-chip">4 later</, 'open ones only');
});

test('todoCardHtml: a read error (ok=false) shows the load-failed note and no groups', () => {
  const { sandbox } = newHub();
  const html = sandbox.todoCardHtml({}, false);
  assert.match(html, /couldn.t load the list/);
  assert.ok(!/todo-grp/.test(html));
});

test('todoCardHtml: tapping a tier\'s "+N more" opens the todos full list', () => {
  // The tap-through is the whole point of folding items behind "+N more"; pin
  // that the delegated click actually reaches openOverlay('todos'), not just
  // that the button's markup exists. openOverlay is a hub.js global, so a
  // sandbox stub captures the call; `fire('click', ...)` drives the real
  // document click listener hub.js registered at load.
  const { document, sandbox, fire } = newHub();
  const opened = [];
  sandbox.openOverlay = (v) => opened.push(v);
  sandbox.renderTodoSlot({ todos: { now: tOpen(12, 'now'), soon: [], later: [] } });
  const more = document.getElementById('todo-slot').querySelector('.todo-more');
  assert.ok(more, 'the "+N more" control rendered');
  more.closest = (s) => (s === '.todo-more' ? more : null);
  fire('click', { target: more });
  assert.deepEqual(opened, ['todos']);
});

test('todoDigest: a missing/empty payload yields no groups (never throws)', () => {
  const { sandbox } = newHub();
  assert.deepEqual([...sandbox.todoDigest(undefined, DIGEST_BUDGET)], []);
  assert.deepEqual([...sandbox.todoDigest({}, DIGEST_BUDGET)], []);
});

test('todoDigest: "+N more" counts only hidden OPEN items even when a tier also has just-checked rows', () => {
  const { sandbox } = newHub();
  // now alone, over budget, with open AND done items in the same tier. Open
  // items sort first, so the budget shows 9 open and folds the rest; the done
  // lingerers get no room and are NOT part of the overflow count.
  const g = sandbox.todoDigest({ now: [...tOpen(12, 'now'), ...tDone(4, 'now')], soon: [], later: [] }, DIGEST_BUDGET);
  assert.equal(g.length, 1);
  assert.equal(g[0].rows.length, DIGEST_BUDGET, 'the budget is spent on open items');
  assert.equal(g[0].rows.filter((t) => t.done_at).length, 0, 'no done row is shown when open items fill the budget');
  assert.equal(g[0].moreOpen, 3, 'overflow = 12 open - 9 shown, done items excluded');
});

test('todoCardHtml: a tier that is only just-checked lingerers shows its label without a "0" count', () => {
  const { sandbox } = newHub();
  // now has no open work left today, just one completed item lingering; soon/
  // later empty so the budget has room to show the lingerer (phase 2).
  const html = sandbox.todoCardHtml({ now: tDone(1, 'now'), soon: [], later: [] });
  assert.match(html, /todo-grp-head">Now<\/div>/, 'the label shows, with no count badge');
  assert.ok(!/todo-grp-count/.test(html), 'no "0" count badge on a done-only tier');
  assert.match(html, /todo-row done/, 'the completed row still lingers, struck through');
});

// --- version readout (debug/ops) -------------------------------------------
// initVersion() fetches /api/version and paintVersion() writes a quiet
// "family-hub v<version>" line into the Settings overlay. No panel, no dot.

test('initVersion + paintVersion write the version into the Settings line', async () => {
  const { sandbox, document } = newHub();
  sandbox.fetch = async () => ({ ok: true, json: async () => ({ version: '2.3.1', build: 'abc123def456' }) });
  await sandbox.initVersion();
  sandbox.paintVersion();
  assert.equal(document.getElementById('settings-version').textContent, 'family-hub v2.3.1');
});

test('a non-ok response does not clobber an already-painted version', async () => {
  // Paint a real version first, THEN a non-ok fetch: the line must not be
  // leaked-into or blanked by the failure (proves the ok-guard, not just the
  // seeded-blank default).
  const { sandbox, document } = newHub();
  sandbox.fetch = async () => ({ ok: true, json: async () => ({ version: '2.3.1', build: 'abc123def456' }) });
  await sandbox.initVersion();
  sandbox.fetch = async () => ({ ok: false, json: async () => ({ version: 'LEAK' }) });
  await sandbox.initVersion();
  sandbox.paintVersion();
  assert.equal(document.getElementById('settings-version').textContent, 'family-hub v2.3.1');
});

test('a rejected fetch leaves the line blank and does not throw (offline wall)', async () => {
  const { sandbox, document } = newHub();
  sandbox.fetch = async () => { throw new Error('offline'); };
  await sandbox.initVersion();   // resolves rather than rejecting
  sandbox.paintVersion();
  assert.equal(document.getElementById('settings-version').textContent, '');
});

test('renderSettingsFull emits the version line and paints the fetched version into it', async () => {
  // Guards the integration: renderSettingsFull must both EMIT #settings-version
  // and CALL paintVersion(). Delete either and this fails (the earlier tests use
  // the seeded stand-in and would still pass).
  const { sandbox, document } = newHub();
  const host = document.createElement('div');
  host._id = 'settings-full';
  document.body.appendChild(host);
  sandbox.fetch = async () => ({ ok: true, json: async () => ({ version: '4.5.6', build: 'abcabcabcabc' }) });
  await sandbox.initVersion();
  sandbox.renderSettingsFull('about');
  assert.match(host.querySelector('[data-st="pane"]').innerHTML, /id="settings-version"/, 'About includes the version line');
  assert.equal(document.getElementById('settings-version').textContent, 'family-hub v4.5.6',
    'renderSettingsFull calls paintVersion(), so the line shows the fetched version');
});

test('skySceneHtml nests the drift clouds INSIDE .sky, so the drift keyframe 100cqw resolves against the sky width', () => {
  // The CSS fix ties the cloud drift's off-screen exit to `100cqw`, resolved
  // against the nearest query container — meant to be `.sky`
  // (container-type:inline-size). That resolution needs the cloud spans to be
  // DESCENDANTS of .sky, which a static CSS guard can't see. This pins it: move
  // the clouds OUT of .sky and 100cqw resolves against the wrong ancestor, the
  // off-screen reset silently re-breaks, and the static guard stays green — this
  // test goes red. (It guards descendancy only; it does NOT catch a nearer
  // container wrapped *inside* .sky — the fake DOM has no parent links or
  // computed style to express "no nearer container".)
  const { sandbox } = newHub();
  const html = sandbox.skySceneHtml(
    { conditions: 'cloudy', temp: 60, unit: 'F', sunrise: '06:00', sunset: '20:00', high: 70, low: 50 },
    12);
  const roots = parseFragment(html);
  const sky = queryFirst(roots, '.sky');
  assert.ok(sky, 'skySceneHtml must render a .sky container');
  const insideSky = queryAll(sky.children, '.sky-cloud');
  assert.ok(insideSky.length >= 1, 'a cloudy sky must render drift clouds');
  const anywhere = queryAll(roots, '.sky-cloud');
  assert.equal(anywhere.length, insideSky.length,
    'every .sky-cloud must live inside .sky (the container-type query container) — '
    + 'a cloud outside .sky would make its drift 100cqw resolve against the wrong ancestor');
});

// Every looping sky element with the phase it was stamped with, keyed by the
// SKY_LOOPS key it uses. Pseudo-element loops come from their --ph-a/--ph-b vars.
function skyPhases(html) {
  const out = {};
  const grab = (key, re) => { const m = re.exec(html); if (m) out[key] = Number(m[1]); };
  const delay = 'animation-delay:-([\\d.]+)s';
  grab('pan', new RegExp(`class="sky-plate"[^>]*${delay}`));
  for (const c of ['c1', 'c2', 'c3']) grab(c, new RegExp(`class="sky-cloud ${c}[^"]*"[^>]*${delay}`));
  grab('sun', new RegExp(`class="sky-sun" style="${delay}`));
  grab('stars', new RegExp(`class="sky-stars" style="${delay}`));
  grab('starsB', new RegExp(`class="sky-stars s2" style="${delay}`));
  grab('fog', new RegExp(`class="sky-fog"[^>]*${delay}`));
  grab('fogB', new RegExp(`class="sky-fog m2"[^>]*${delay}`));
  grab('snowSway', new RegExp(`class="sky-snow[^"]*" style="${delay}`));
  grab('flash', new RegExp(`class="sky-flash" style="${delay}`));
  grab('flashB', new RegExp(`class="sky-flash f2" style="${delay}`));
  for (const [pre, cls] of [['rain', 'sky-rain'], ['snow', 'sky-snow']]) {
    grab(`${pre}A`, new RegExp(`class="${cls}[^"]*" style="[^"]*--ph-a:-([\\d.]+)s`));
    grab(`${pre}B`, new RegExp(`class="${cls}[^"]*" style="[^"]*--ph-b:-([\\d.]+)s`));
    grab(`${pre}C`, new RegExp(`class="${cls}[^"]*" style="[^"]*"><i style="${delay}`));
  }
  return out;
}

const SKY_WX = (conditions) => ({ conditions, temp: 60, unit: 'F', sunrise: '06:00',
  sunset: '20:00', high: 70, low: 50 });

// Parses SKY_LOOPS straight out of hub.js (a top-level const isn't on the vm
// sandbox), so the tests below use the real table, not a copy.
function skyLoopsFromSource() {
  const block = /const SKY_LOOPS = \{([\s\S]*?)\n\};/.exec(hubSrc);
  assert.ok(block, 'hub.js must define const SKY_LOOPS');
  const loops = {};
  for (const m of block[1].matchAll(/(\w+):\s*\{\s*period:\s*([\d.]+),\s*offset:\s*([\d.]+)\s*\}/g)) {
    loops[m[1]] = { period: Number(m[2]), offset: Number(m[3]) };
  }
  // the pattern only reads `key: { period: N, offset: N }`; an entry written any
  // other way would be dropped silently, so every period: line must have parsed
  const entries = (block[1].match(/period:/g) || []).length;
  assert.equal(Object.keys(loops).length, entries,
    'every SKY_LOOPS entry must read as `key: { period: N, offset: N }` (one failed to parse)');
  return loops;
}

test('sky loops keep their phase across a re-render, so clouds drift continuously instead of snapping back each poll', () => {
  // The bug: renderWeather rebuilds the card with innerHTML every 60s poll, and
  // a fixed CSS animation-delay restarted every cloud at the same spot on each
  // rebuild, so the clouds drifted for a minute, jumped back, and drifted again.
  // The stamped delay must advance with the clock: a render dt seconds later
  // shows each loop exactly dt further along (mod its period).
  const { sandbox } = newHub();
  const loops = skyLoopsFromSource();
  const t0 = 1757950000123;
  const seen = new Set();
  // day: the plate, clouds + sun + rain/snow/fog, a storm's third rain layer and lightning; night: stars
  const scenes = [['cloudy', 12], ['partly', 12], ['rain', 12], ['thunderstorms', 12], ['snow', 12], ['fog', 12], ['partly', 23]];
  for (const [cond, hour] of scenes) {
    for (const dt of [0.25, 60, 60 * 7 + 13]) {
      const a = skyPhases(sandbox.skySceneHtml(SKY_WX(cond), hour, t0));
      const b = skyPhases(sandbox.skySceneHtml(SKY_WX(cond), hour, t0 + dt * 1000));
      for (const key of Object.keys(a)) {
        seen.add(key);
        const { period } = loops[key];
        assert.ok(a[key] != null && a[key] >= 0 && a[key] < period,
          `${cond}/${key}: stamped phase ${a[key]} must fall inside its ${period}s loop`);
        const advanced = ((b[key] - a[key]) % period + period) % period;
        const want = dt % period;
        const gap = Math.min(Math.abs(advanced - want), period - Math.abs(advanced - want));
        assert.ok(gap < 0.002,
          `${cond}/${key}: ${dt}s later the loop must be ${want.toFixed(3)}s further on, got ${advanced.toFixed(3)}s`);
      }
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(loops).sort(),
    'every SKY_LOOPS entry must be stamped onto some rendered sky element');
  // the de-sync offsets must survive, so the clouds don't all enter together
  // (their unequal periods still line two up by chance now and then; that's fine)
  assert.equal(new Set([loops.c1.offset, loops.c2.offset, loops.c3.offset]).size, 3,
    'the three clouds must keep distinct phase offsets');
});

test('renderWeather re-renders a minute apart land the clouds a minute further on (the real poll path)', () => {
  // The other sky tests hand skySceneHtml a clock; this drives the actual
  // caller, so a render path that pinned or dropped the clock (bringing back
  // the once-a-minute snap) fails here. Stubs the sandbox's Date.now only;
  // `new Date()` stays real, and a cloudy sky draws clouds by day or night.
  const { document, sandbox } = newHub();
  const slot = document.createElement('div');
  slot._id = 'weather-slot';
  document.body.appendChild(slot);
  const loops = skyLoopsFromSource();
  const wx = { ...WX_GOOD, conditions: 'Mostly cloudy' };
  const renderAt = (ms) => {
    vm.runInContext(`globalThis.__realNow = Date.now; Date.now = () => ${ms};`, sandbox);
    try { sandbox.renderWeather(wx); } finally { vm.runInContext('Date.now = globalThis.__realNow;', sandbox); }
    return skyPhases(slot.innerHTML);
  };
  const t0 = 1757950000123;
  const a = renderAt(t0);
  const b = renderAt(t0 + 60000);
  // The three clouds must be there; the sky may legitimately stamp OTHER
  // layers alongside them ('stars' after dark), and `new Date()` here is real,
  // so an exact key list made this test pass or fail on the wall clock of
  // whoever ran it. CI runs in UTC and failed every evening.
  for (const key of ['c1', 'c2', 'c3']) {
    assert.ok(key in a, `a cloudy card must stamp ${key}`);
  }
  for (const key of ['c1', 'c2', 'c3']) {
    const { period } = loops[key];
    const advanced = ((b[key] - a[key]) % period + period) % period;
    assert.ok(Math.abs(advanced - 60 % period) < 0.002,
      `${key}: a render 60s later must be 60s further along its loop, got ${advanced.toFixed(3)}s`);
  }
});

test('SKY_LOOPS periods match the CSS animation durations they phase', () => {
  // A period out of step with its CSS duration would make every re-render land
  // on the wrong frame, bringing the once-a-minute jump back.
  const css = readFileSync(join(staticDir, 'styles.css'), 'utf8');
  const loops = skyLoopsFromSource();
  const dur = (sel, name) => {
    const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = new RegExp(`${esc}\\s*\\{[^{}]*animation:\\s*${name}\\s+([\\d.]+)s([^;]*);`).exec(css);
    assert.ok(rule, `styles.css must animate ${sel} with ${name}`);
    return Number(rule[1]) * (/\balternate\b/.test(rule[2]) ? 2 : 1);
  };
  const want = {
    pan: dur('.sky-plate', 'sky-pan'),
    c1: dur('.sky-cloud.c1', 'drift'), c2: dur('.sky-cloud.c2', 'drift'), c3: dur('.sky-cloud.c3', 'drift'),
    sun: dur('.sky-sun', 'sun-breathe'),
    stars: dur('.sky-stars', 'twinkle'), starsB: dur('.sky-stars.s2', 'twinkle-b'),
    rainA: dur('.sky-rain::before', 'rain-fall-a'), rainB: dur('.sky-rain::after', 'rain-fall-b'),
    rainC: dur('.sky-rain i', 'rain-fall-c'),
    snowSway: dur('.sky-snow', 'snow-sway'),
    snowA: dur('.sky-snow::before', 'snow-fall-a'), snowB: dur('.sky-snow::after', 'snow-fall-b'),
    snowC: dur('.sky-snow i', 'snow-fall-c'),
    fog: dur('.sky-fog', 'fog-drift'), fogB: dur('.sky-fog.m2', 'fog-drift-b'),
    flash: dur('.sky-flash', 'sky-flash'), flashB: dur('.sky-flash.f2', 'sky-flash-b'),
  };
  for (const [key, period] of Object.entries(want)) {
    assert.ok(loops[key], `SKY_LOOPS is missing ${key}`);
    assert.equal(loops[key].period, period, `SKY_LOOPS.${key}.period must equal the CSS loop (${period}s)`);
  }
  assert.deepEqual(Object.keys(loops).sort(), Object.keys(want).sort(),
    'every SKY_LOOPS entry is checked against its CSS loop here');
  // the bolt shares the near flash's stamp, so it must share its loop length
  assert.equal(dur('.sky-bolt', 'sky-bolt'), loops.flash.period, 'the bolt must keep time with its flash');
});

/* ---- month grid: overflow, placement, clicks ---- */
const allday = (id, s, e) => ({ id, title: id, all_day: 1, start_ts: s, end_ts: e });

test('monthHtml: what does not fit a week is not drawn and each day shows its own "+N more"', () => {
  const { sandbox } = newHub();
  const evs = [];
  for (let i = 0; i < 6; i++) evs.push(allday(`one${i}`, '2026-08-26', '2026-08-27'));
  evs.push(allday('two', '2026-08-26', '2026-08-28'));   // 2-day, sorts first (longest)
  // August 2026 touches six weeks. 684px is room for three rows in each.
  const tight = 6 * 36 + 18 * 26;   // MONTH_HEAD and MONTH_LANE (common.js)
  const html = sandbox.monthHtml(2026, 8, evs, '2026-08-14', undefined, { room: tight });
  const week = html.split('<div class="mg-week"').find((w) => w.includes('data-date="2026-08-26"'));
  assert.match(week, /^ style="--lanes:3;/);
  assert.equal((week.match(/data-eid=/g) || []).length, 2, 'two rows of events, and the third row is the chip');
  assert.match(week, /data-eid="two"/, 'the longest bar always makes the cut');
  assert.match(week, /class="mg-more num" data-date="2026-08-26" role="button" tabindex="0" style="grid-column:4;grid-row:4">\+5<span class="mg-more-w"> more</);
  assert.doesNotMatch(week, /class="mg-more num" data-date="2026-08-27"/, 'the 2-day bar is drawn, so the 27th has nothing hidden');
  assert.doesNotMatch(week, /class="mg-more num" data-date="2026-08-25"/);
  const hidden = evs.filter((e) => !week.includes(`data-eid="${e.id}"`));
  assert.equal(hidden.length, 5);
  hidden.forEach((e) => assert.doesNotMatch(html, new RegExp(`data-eid="${e.id}"`), 'a hidden event is not drawn anywhere'));
});

test('monthHtml: a crowded week grows to hold its events, at the cost of no other week going under three rows', () => {
  const { sandbox } = newHub();
  const evs = [];
  for (let i = 0; i < 7; i++) evs.push(allday(`e${i}`, '2026-08-26', '2026-08-27'));
  const html = sandbox.monthHtml(2026, 8, evs, '2026-08-14', undefined, { room: 860 });
  const lanes = [...html.matchAll(/class="mg-week" style="--lanes:(\d+);/g)].map((m) => Number(m[1]));
  assert.deepEqual(lanes, [4, 4, 3, 3, 7, 3], 'what the busy week does not need is shared out');
  assert.doesNotMatch(html, /mg-more/, 'nothing is hidden when the week can simply be taller');
  assert.equal((html.match(/data-eid=/g) || []).length, 7);
  // a quiet month shares the room evenly, and a five week month gets more of it
  assert.deepEqual([...sandbox.monthHtml(2026, 8, [], '2026-08-14', undefined, { room: 860 }).matchAll(/--lanes:(\d+)/g)].map((m) => Number(m[1])), [4, 4, 4, 4, 4, 4]);
  assert.equal((sandbox.monthHtml(2026, 12, [], '2026-12-14', undefined, { room: 860 }).match(/class="mg-week"/g) || []).length, 5);
  // a phone: three thin rows a week whatever the month holds
  assert.deepEqual([...sandbox.monthHtml(2026, 8, evs, '2026-08-14', undefined, { phone: true }).matchAll(/--lanes:(\d+)/g)].map((m) => Number(m[1])), [3, 3, 3, 3, 3, 3]);
});

test('monthHtml: bars land on the right columns/lanes and carry continuation classes across the week edge', () => {
  const { sandbox } = newHub();
  const fair = allday('fair', '2099-08-26', '2099-09-01');
  const dentist = { id: 'd', title: 'Dentist', all_day: 0, start_ts: '2099-08-26T08:00:00', end_ts: '2099-08-26T09:00:00' };
  const html = sandbox.monthHtml(2099, 8, [fair, dentist], '2099-08-14', undefined);
  const weeks = html.split('<div class="mg-week"');
  const w1 = weeks.find((w) => w.includes('data-date="2099-08-26"'));
  const w2 = weeks.find((w) => w.includes('data-date="2099-08-30"'));
  assert.match(w1, /class="mg-bar mg-bar-contr" data-eid="fair" role="button" tabindex="0" style="grid-column:4 \/ 8;grid-row:2;/);
  assert.match(w2, /class="mg-bar mg-bar-contl" data-eid="fair" role="button" tabindex="0" style="grid-column:1 \/ 3;grid-row:2;/);
  assert.match(w1, /class="mg-ev" data-eid="d" role="button" tabindex="0" style="grid-column:4 \/ 5;grid-row:3"/, 'timed event sits in the lane under the bar');
  assert.match(w1, /class="mg-ev-time num">8am</);
  assert.equal((html.match(/data-eid="fair"/g) || []).length, 2, 'once per week it touches');
  // A timed event whose end is in the past carries the `ended` class (it dims);
  // the 2099 fixtures above are deliberately future so they must NOT carry it.
  const past = { id: 'p', title: 'Old', all_day: 0, start_ts: '2000-08-23T08:00:00', end_ts: '2000-08-23T09:00:00' };
  const old = sandbox.monthHtml(2000, 8, [past], '2000-08-14', undefined);
  assert.match(old, /class="mg-ev ended" data-eid="p"/, 'a past timed event is marked ended');
});

test('month grid clicks: "+N more" and the day cell open that day; a bar opens the event card', () => {
  const { document, sandbox, fire } = newHub();
  const evs = [];
  for (let i = 0; i < 12; i++) evs.push(allday(`e${i}`, '2026-08-26', '2026-08-27'));   // more than the week can grow to hold
  const host = document.createElement('div');
  host._id = 'cal-full';
  document.body.appendChild(host);
  ['ev-modal', 'ev-card'].forEach((id) => {   // the detail card's mounts
    const el = document.createElement('div'); el._id = id; el.classList.add('hidden'); document.body.appendChild(el);
  });
  vm.runInContext(
    "data_date = '2026-08-14'; calState.mode = 'month'; calState.y = 2026; calState.m = 8;"
    + `calWin = { status: { ok: true }, events: ${JSON.stringify(evs)} }; indexEvents(calWin.events);`,
    sandbox);
  sandbox.renderCalFull();
  // the delegated document click handler reads e.target.closest(sel); shim
  // closest() on the tapped node the way a real tap resolves it
  const tap = (sel) => {
    const node = host.querySelector(sel);
    assert.ok(node, `${sel} rendered`);
    node.closest = (s) => (selectorMatches(node, s) ? node : null);
    fire('click', { target: node, preventDefault() {} });
  };
  tap('.mg-more');
  assert.equal(vm.runInContext('calState.mode', sandbox), 'day');
  assert.equal(vm.runInContext('calState.day', sandbox), '2026-08-26');
  vm.runInContext("calState.mode = 'month'", sandbox); sandbox.renderCalFull();
  tap('.mg-day[data-date="2026-08-27"]');
  assert.equal(vm.runInContext('calState.day', sandbox), '2026-08-27');
  assert.match(host.innerHTML, /data-pane-day="2026-08-27"/, 'the day opened beside the month');
  assert.match(host.innerHTML, /class="cal-body cal-month"><div class="mgrid/, 'and the month is still there');
  tap('.mg-day[data-date="2026-08-27"]');
  assert.equal(vm.runInContext('calState.mode', sandbox), 'month', 'a second tap on the open day shuts it');
  assert.doesNotMatch(host.innerHTML, /cal-pane/);
  tap('.mg-bar[data-eid="e0"]');
  assert.equal(vm.runInContext('calState.mode', sandbox), 'month', 'a bar tap does not change the view');
  assert.equal(document.getElementById('ev-modal').classList.contains('hidden'), false, 'the event detail card opened');
  assert.match(document.getElementById('ev-card').innerHTML, /e0/);
});

test('the day list: an all-day run tags "day N of M" on each day; a one-day all-day event carries no tag', () => {
  const { sandbox } = newHub();
  const fair = allday('fair', '2026-08-26', '2026-09-01');
  assert.match(sandbox.agendaHtml([fair], '2026-08-26', '', 1), /class="cal-spantag num">Day 1 of 6</);
  assert.match(sandbox.agendaHtml([fair], '2026-08-31', '', 1), /class="cal-spantag num">Day 6 of 6</);
  assert.doesNotMatch(sandbox.agendaHtml([allday('b', '2026-08-26', '2026-08-27')], '2026-08-26', '', 1), /cal-spantag/);
});

test('month bars: a hostile color fails closed and a dark calendar color gets light ink', () => {
  const { sandbox } = newHub();
  const hostile = { ...allday('h', '2026-08-26', '2026-08-28'), color: 'red;background:url(https://evil/x)' };
  const navy = { ...allday('n', '2026-08-26', '2026-08-28'), color: '#1F3A93' };
  const html = sandbox.monthHtml(2026, 8, [hostile, navy], '2026-08-14', undefined);
  assert.doesNotMatch(html, /background:url/);
  assert.match(html, /data-eid="h"[^>]*--evc:transparent;--evi:var\(--ink\)/, 'unmeasurable color → page ink, so the title stays readable');
  assert.match(html, /data-eid="n"[^>]*--evc:#1F3A93;--evi:#FFFFFF/);
  const sun = { ...allday('s', '2026-08-26', '2026-08-28'), color: '#F4D35E' };
  assert.match(sandbox.monthHtml(2026, 8, [sun], '2026-08-14', undefined), /data-eid="s"[^>]*--evc:#F4D35E;--evi:#000000/, 'and a light one gets dark ink');
});

// ---- iOS Chrome tab-bar gap: self-heal reload + diagnostics -------------
//
// The bug lives in Chrome's per-tab toolbar-inset bookkeeping, not the page —
// so the ONLY safe lever is a bounded reload when the wake comes back short,
// plus telemetry to the box. These tests pin the decision table: it heals the
// real stuck state exactly once, never loops, never yanks the page from under
// a typing user, and (critically) never reloads for the ~44px a normal Chrome
// toolbar adds/removes on scroll. A phone portrait shell is innerWidth 390,
// a healthy tall innerHeight ~780, screen.height ~852; the stuck state is
// ~700 (≈80px short).
// The hub answers its /api/version check (a reload goes ahead) unless the
// test passes hubDown; every other fetch stays offline, as in newHub.
function phone(opts = {}) {
  const h = newHub({ mobile: true, innerWidth: 390, innerHeight: 780,
    screenHeight: 852, ...opts });
  h.sandbox.fetch = async (url) => {
    if (url === '/api/version' && !opts.hubDown) return okResp({ version: 'test' });
    throw new Error('offline in test');
  };
  return h;
}

test('self-heal: healthy phone learns the tall baseline and does NOT reload', async () => {
  const { sandbox, reloadCalls } = phone({ innerHeight: 780 });
  sandbox.selfhealLearnMax('portrait', 780);
  assert.equal(sandbox.selfhealEvaluate(), 'ok:height-normal');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
  assert.equal(sandbox.localStorage.getItem('fh-vh-max:portrait'), '780');
});

test('self-heal: a stuck-short wake (≈80px gap) reloads exactly once', async () => {
  const { sandbox, reloadCalls, beacons } = phone({
    innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(reloadCalls.length, 1);
  assert.equal(sandbox.sessionStorage.getItem('fh-selfheal-tried'), '700');
  // The interesting event is reported to the box.
  const last = JSON.parse(beacons.at(-1).blob.parts[0]);
  assert.equal(last.reason, 'reload');
  assert.equal(last.shortfall, 80);
});

test('self-heal: one-shot, a second short wake at the same height does NOT reload again', async () => {
  const { sandbox, reloadCalls, runTimers } = phone({
    innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(sandbox.selfhealEvaluate(), 'reload');
  await settleReload();   // the reload fired (in a real browser the page is gone)
  runTimers((t) => t.ms === 20000);
  assert.equal(sandbox.selfhealEvaluate(), 'hold:already-tried');
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'no reload loop: at most one reload per stuck height');
});

test('self-heal: a normal ~40px toolbar show/hide never triggers a reload', async () => {
  const { sandbox, reloadCalls } = phone({
    innerHeight: 740, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(sandbox.selfhealEvaluate(), 'ok:height-normal');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
});

test('self-heal: never reloads while a field is focused', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  h.document.activeElement = { tagName: 'INPUT', isContentEditable: false };
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:input-active');
  await settleReload();
  assert.equal(h.reloadCalls.length, 0);
});

test('self-heal: standalone (home-screen app) is left alone (no toolbar to go stale)', async () => {
  const { sandbox, reloadCalls } = phone({
    innerHeight: 700, standalone: true, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(sandbox.selfhealEvaluate(), 'skip:standalone');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
});

test('self-heal: the wall / desktop layout never reloads', async () => {
  const { sandbox, reloadCalls } = newHub({ mobile: false, innerWidth: 1280,
    innerHeight: 700, store: { 'fh-vh-max:landscape': '900' } });
  assert.equal(sandbox.selfhealEvaluate(), 'skip:not-mobile');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
});

test('self-heal: the kill switch disables the reload without a deploy', async () => {
  const { sandbox, reloadCalls } = phone({
    innerHeight: 700,
    store: { 'fh-vh-max:portrait': '780', 'fh-selfheal-off': '1' } });
  assert.equal(sandbox.selfhealEvaluate(), 'hold:disabled');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
});

test('self-heal: learnMax only grows and is capped at screen.height', async () => {
  const { sandbox } = phone({ innerHeight: 780 });
  sandbox.selfhealLearnMax('portrait', 780);
  sandbox.selfhealLearnMax('portrait', 700);   // a stuck reading must not lower it
  assert.equal(sandbox.localStorage.getItem('fh-vh-max:portrait'), '780');
  sandbox.selfhealLearnMax('portrait', 99999);  // absurd reading capped at screen
  assert.equal(sandbox.localStorage.getItem('fh-vh-max:portrait'), '852');
});

test('self-heal: notable outcomes report to the box, steady healthy ones stay quiet', async () => {
  // A notable hold (kill switch) IS reported so the box can see it.
  const held = phone({ innerHeight: 700,
    store: { 'fh-vh-max:portrait': '780', 'fh-selfheal-off': '1' } });
  const beforeHeld = held.beacons.length;
  held.sandbox.selfhealEvaluate();
  assert.equal(held.beacons.length, beforeHeld + 1);
  assert.equal(JSON.parse(held.beacons.at(-1).blob.parts[0]).reason, 'hold:disabled');

  // A steady healthy settle is NOT reported — it would flood the bounded buffer
  // and bury the real events (every scroll fires one of these).
  const ok = phone({ innerHeight: 780, store: { 'fh-vh-max:portrait': '780' } });
  const beforeOk = ok.beacons.length;
  assert.equal(ok.sandbox.selfhealEvaluate(), 'ok:height-normal');
  assert.equal(ok.beacons.length, beforeOk, 'ok:height-normal must not report');
});

test('self-heal: two reloads cannot fire within the minimum gap (kills a tight loop)', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');   // count 1, timestamp set
  await settleReload();
  h.runTimers((t) => t.ms === 20000);
  // a DIFFERENT stuck height (jitter across a 5px bucket) must still not loop
  h.sandbox.window.innerHeight = 690;
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:too-soon');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1);
});

test('self-heal: a hard per-session cap stops even a slow flap', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  // simulate many spaced-out stuck episodes (reset the time gap + one-shot each)
  let reason;
  for (let i = 0; i < 12; i++) {
    h.sessionStore.setItem('fh-selfheal-last', '0');       // enough time has passed
    h.sessionStore.removeItem('fh-selfheal-tried');         // a fresh stuck height
    h.sandbox.window.innerHeight = 700 - i;                 // vary it so one-shot never matches
    h.sandbox.localStorage.setItem('fh-vh-max:portrait', '820');
    reason = h.sandbox.selfhealEvaluate();
    await settleReload();
    h.runTimers((t) => t.ms === 20000);   // each reload is a new page in real life
  }
  assert.equal(reason, 'hold:reload-cap');
  await settleReload();
  assert.equal(h.reloadCalls.length, 8, 'reloads are capped at SELFHEAL_MAX_RELOADS');
});

test('self-heal: when a reload does not cure the height, it adopts the new normal', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');            // still 780 baseline
  await settleReload();
  h.runTimers((t) => t.ms === 20000);
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:already-tried'); // same height, reload didn't help
  // the baseline is lowered to the real glass, so a FRESH session reads it as normal
  assert.equal(h.sandbox.localStorage.getItem('fh-vh-max:portrait'), '700');
  const fresh = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '700' } });
  assert.equal(fresh.sandbox.selfhealEvaluate(), 'ok:height-normal');
  await settleReload();
  assert.equal(fresh.reloadCalls.length, 0);
});

test('self-heal: a report falls back to fetch when sendBeacon refuses (returns false)', async () => {
  const h = phone({ innerHeight: 700,
    store: { 'fh-vh-max:portrait': '780', 'fh-selfheal-off': '1' } });
  h.sandbox.navigator.sendBeacon = () => false;   // queue full
  const fetches = [];
  h.sandbox.fetch = (url, opts) => { fetches.push({ url, opts }); return Promise.resolve(); };
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:disabled');
  assert.equal(fetches.length, 1, 'refused beacon must fall back to fetch');
  assert.equal(fetches[0].url, '/api/diag/viewport');
});

test('self-heal: with no baseline yet, it holds (never reloads on first-ever load)', async () => {
  const { sandbox, reloadCalls } = phone({ innerHeight: 700 });
  assert.equal(sandbox.selfhealEvaluate(), 'skip:no-baseline');
  await settleReload();
  assert.equal(reloadCalls.length, 0);
});

test('self-heal: viewportDiag reports the numbers the readout and box need', async () => {
  const { sandbox } = phone({ innerHeight: 700, vvHeight: 700,
    store: { 'fh-vh-max:portrait': '780' } });
  const d = sandbox.viewportDiag();
  assert.equal(d.inner, 700);
  assert.equal(d.learnedMax, 780);
  assert.equal(d.shortfall, 80);
  assert.equal(d.orient, 'portrait');
  assert.equal(d.mobile, true);
  assert.equal(d.standalone, false);
});

test('self-heal: a pre-filled date/checkbox does NOT block the reload (only text does)', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  // the away admin's date picker defaults to today — a non-text value that must
  // not wedge the self-heal permanently off
  h.document.querySelectorAll = () => [
    { tagName: 'INPUT', type: 'date', value: '2026-08-31' },
    { tagName: 'INPUT', type: 'checkbox', value: 'on' },
  ];
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1);
});

test('self-heal: unsaved text in a real text field DOES block the reload', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  h.document.querySelectorAll = () => [{ tagName: 'INPUT', type: 'text', value: 'buy milk' }];
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:input-active');
  await settleReload();
  assert.equal(h.reloadCalls.length, 0);
});

test('self-heal: shortfall exactly at the threshold reloads; one px below holds', async () => {
  const at = phone({ innerHeight: 720, store: { 'fh-vh-max:portrait': '780' } });   // 60 short
  assert.equal(at.sandbox.selfhealEvaluate(), 'reload');
  const below = phone({ innerHeight: 721, store: { 'fh-vh-max:portrait': '780' } }); // 59 short
  assert.equal(below.sandbox.selfhealEvaluate(), 'ok:height-normal');
});

test('self-heal: a landscape wake never reloads off a portrait baseline (per-orientation)', async () => {
  const h = newHub({ mobile: true, innerWidth: 780, innerHeight: 390,
    screenHeight: 852, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(h.sandbox.selfhealEvaluate(), 'skip:no-baseline');
  await settleReload();
  assert.equal(h.reloadCalls.length, 0);
});

test('self-heal: data-layout=desktop is treated as the wall even at phone width', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  h.document.documentElement.setAttribute('data-layout', 'desktop');
  assert.equal(h.sandbox.selfhealEvaluate(), 'skip:not-mobile');
  await settleReload();
  assert.equal(h.reloadCalls.length, 0);
});

test('self-heal: heals once per EPISODE: a later healthy wake re-arms the one-shot', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  h.timers.forEach((t) => { t.done = true; });   // drop the load-time settle timer
  // episode 1: stuck short -> reload once, one-shot marker set
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1);
  assert.equal(h.sessionStore.getItem('fh-selfheal-tried'), '700');
  // a healthy tall wake settles (after the 1.5s timer) and clears the one-shot
  h.sandbox.window.innerHeight = 780;
  h.sandbox.selfhealOnWake();
  h.runTimers();
  assert.equal(h.sessionStore.getItem('fh-selfheal-tried'), null,
    'a tall wake must clear the one-shot so a new episode can heal');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1, 'the tall settle must not itself reload');
  // episode 2 happens later (the reload time-gap has elapsed): stuck again ->
  // heals again (not wedged once-per-tab-lifetime)
  h.sessionStore.setItem('fh-selfheal-last', '0');
  h.sandbox.window.innerHeight = 700;
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.reloadCalls.length, 2);
});

test('self-heal: the settle timer, not the wake instant, drives the decision', async () => {
  // kill switch on + stuck, so the settle produces a REPORTED hold (a healthy
  // ok would be steady and stay quiet)
  const h = phone({ innerHeight: 700,
    store: { 'fh-vh-max:portrait': '780', 'fh-selfheal-off': '1' } });
  h.timers.forEach((t) => { t.done = true; });
  h.sandbox.selfhealOnWake();
  // nothing decided yet — the 1.5s settle timer is still pending
  assert.equal(h.beacons.length, 0);
  h.runTimers();
  // now it has evaluated (and reported) exactly once
  assert.equal(h.beacons.length, 1);
  assert.equal(JSON.parse(h.beacons.at(-1).blob.parts[0]).reason, 'hold:disabled');
});

// ------------------------------------------------------------ seasonal looks
// theme.js owns the registry + prefs (tested in theme.test.mjs); hub.js paints
// the scene and the Settings picker. These stub theme.js's globals on the
// sandbox, the way the house-theme tests stub stampLayout.
const FALL = [{ id: 'fall', name: 'Fall', from: [9, 1], to: [11, 30], looks: [
  { id: 'fall-harvest', name: 'Harvest', blurb: 'Rolling hills' },
  { id: 'fall-maple', name: 'Maple', blurb: 'Leaves <drifting>', credit: 'Photo by <NPS>' },
] }];

function seasonHub() {
  const env = newHub();
  const calls = [];
  Object.assign(env.sandbox, {
    FH_SEASONS: FALL,
    seasonLook: () => 'fall-maple',
    activeSeason: () => 'fall',
    setSeason: (v) => calls.push(['setSeason', v]),
    setSeasonLook: (v) => calls.push(['setSeasonLook', v]),
  });
  return { ...env, calls };
}

test('seasonSceneHtml: balanced spans, the leaf layer, six falling leaves', () => {
  const { sandbox } = newHub();
  const html = sandbox.seasonSceneHtml();
  const opens = (html.match(/<span\b/g) || []).length;
  const closes = (html.match(/<\/span>/g) || []).length;
  assert.equal(opens, closes, 'every span closes (a stray one would re-parent the next tile)');
  assert.match(html, /^<span class="season" aria-hidden="true">/, 'hidden from assistive tech');
  // the photo is the .season background (the look's --sn-scene); the
  // markup only carries the leaf layer
  assert.match(html, /class="sn-leaves front"/, 'a preview shows the near leaves');
  assert.doesNotMatch(html, /sn-ridge|sn-glow|sn-grain/, 'no leftovers from the old layered scene');
  assert.equal((html.match(/class="sn-leaf fall/g) || []).length, 6);
  assert.doesNotMatch(html, /sn-leaf near/, 'no blurred foreground leaves: over a photo they read as smudges');
  // the nth-child placement rules count leaves; any other child in .sn-leaves
  // would shift every leaf's position and speed
  const leaves = html.slice(html.indexOf('sn-leaves'));
  assert.equal((leaves.match(/<span class="sn-leaf/g) || []).length, 6);
  assert.doesNotMatch(html, /<div/, 'spans only: the same markup sits inside a <button> tile');
});

test('mountSeasonScene: photo + far leaves first in <body>, near leaves last (over the cards), once', () => {
  const { document, sandbox } = newHub();
  const inserted = [];
  document.body.insertAdjacentHTML = (where, html) => inserted.push([where, html]);
  vm.runInContext('seasonMounted = false;', sandbox);
  sandbox.mountSeasonScene();
  sandbox.mountSeasonScene();
  assert.equal(inserted.length, 2, 'two layers, mounted once');
  const [photo, fx] = inserted;
  assert.equal(photo[0], 'afterbegin', 'the photo sits under everything');
  // depth: far leaves fall inside the photo layer (behind the glass, blurred
  // by the cards), near leaves in their own layer over the cards
  assert.match(photo[1], /^<span class="season" aria-hidden="true"><span class="sn-leaves back">/, 'the far leaves ride in the photo layer');
  assert.equal((photo[1].match(/class="sn-leaf fall/g) || []).length, 6);
  assert.equal(fx[0], 'beforeend', 'the near leaves come after the wall, so they drift over the cards');
  assert.match(fx[1], /^<span class="season-fx" aria-hidden="true"><span class="sn-leaves front">/);
  assert.equal((fx[1].match(/class="sn-leaf fall/g) || []).length, 6);
  for (const layer of [photo[1], fx[1]]) {   // three more of each for a special day (days.js), after the usual ones
    assert.match(layer, /<span class="sn-leaf fall"><b><\/b><\/span>(<span class="sn-leaf extra fall( slender)?"><b><\/b><\/span>){3}<\/span>/);
    assert.match(layer, /(<span class="sn-bat extra"><i><b><\/b><\/i><\/span>){3}<\/span>/);
  }
  // both layers also carry Halloween's creatures; CSS shows only the set
  // that belongs to the look being painted
  assert.match(photo[1], /<span class="sn-haunt back">/, 'the far layer carries the webs and far bats');
  assert.equal((photo[1].match(/class="sn-web"/g) || []).length, 2, 'two corner webs');
  assert.match(fx[1], /<span class="sn-haunt front">/);
  assert.match(photo[1], /<span class="sn-corner"><i><\/i><b><\/b><\/span>/, 'days.js looks for the pie behind the cards');
  assert.doesNotMatch(fx[1], /sn-corner/);
  assert.equal((fx[1].match(/class="sn-web"/g) || []).length, 0, 'the webs stay behind the glass');
  assert.match(fx[1], /<span class="sn-dangle"><i><b><\/b><\/i><\/span>/,
    'the thread and the spider hang inside one box, so they swing together');
  assert.match(fx[1], /<span class="sn-crawl"><b><\/b><\/span>/);
});

test('the clock runs the special days step every second, even while it fails', () => {
  const { sandbox } = newHub();
  let ticks = 0;
  sandbox.dayTick = () => { ticks += 1; throw new Error('boom'); };
  sandbox.tickClock();
  sandbox.tickClock();
  assert.equal(ticks, 2);
});

test('seasonHauntHtml: the creatures each layer carries, spans only, balanced', () => {
  const { sandbox } = newHub();
  for (const depth of ['front', 'back']) {
    const html = sandbox.seasonHauntHtml(depth);
    assert.equal((html.match(/<span\b/g) || []).length, (html.match(/<\/span>/g) || []).length,
      `${depth}: every span closes`);
    assert.doesNotMatch(html, /<div/, 'spans only: the same markup sits inside a <button> tile');
    assert.match(html, new RegExp(`^<span class="sn-haunt ${depth}">`));
  }
  const front = sandbox.seasonHauntHtml('front');
  const back = sandbox.seasonHauntHtml('back');
  // the nth-child rules place every bat: the count is load-bearing
  assert.equal((front.match(/class="sn-bat"/g) || []).length, 4, 'four bats cross in front');
  assert.equal((back.match(/class="sn-bat"/g) || []).length, 3, 'three smaller bats fly behind the glass');
  assert.equal((front.match(/class="sn-dangle"/g) || []).length, 1);
  assert.equal((front.match(/class="sn-crawl"/g) || []).length, 1);
  assert.equal((back.match(/sn-dangle|sn-crawl/g) || []).length, 0, 'the spiders belong over the cards');
  assert.doesNotMatch(front + back + sandbox.seasonLeavesHtml(), /extra/, 'a Settings tile never gets the special day extras');
  assert.match(front, /<span class="sn-bat"><i><b><\/b><\/i><\/span>/, 'a bat is travel, bob and wingbeat');
});

// ---- the two JS-walked spiders ----
// mulberry32: a small seeded PRNG in [0, 1), the same sequence every run
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Seed 15 is chosen on purpose: its crawler walk makes a turn printed as
// 5.7e-14deg (exponent form), the path that used to flake, so it runs every time.
const SPIDER_SEED = 15;

// A fake creature: one <span class="sn-crawl"> inside .sn-haunt inside
// .season-fx, a sized layer, and whatever animate() the test wants.
function spiderStage(sandbox, document, opts = {}) {
  const layer = document.createElement('span');
  layer._className = 'season-fx';
  const haunt = document.createElement('span');
  haunt._className = 'sn-haunt front';
  const el = document.createElement('span');
  el._className = 'sn-crawl';
  haunt.appendChild(el);
  layer.appendChild(haunt);
  document.body.appendChild(layer);
  el.parentElement = haunt;
  haunt.parentElement = layer;
  layer.clientWidth = 1920;
  layer.clientHeight = 1080;
  el.offsetWidth = 58;
  el.offsetHeight = 76;
  el.closest = (sel) => (sel === '.season-fx' ? layer : null);
  const props = {};
  el.style = {
    transform: '',
    left: '',
    setProperty(k, v) { props[k] = String(v); },
    getPropertyValue(k) { return props[k] || ''; },
  };
  el.checkVisibility = () => opts.visible !== false;
  const moves = [];
  if (opts.animate !== false) {
    el.animate = (frames, o) => {
      moves.push(o);
      return { finished: opts.reject ? Promise.reject(new Error('AbortError')) : Promise.resolve(), cancel() {} };
    };
  }
  document.documentElement.setAttribute('data-look', opts.look || 'halloween-two-lanterns');
  document.hidden = Boolean(opts.hiddenTab);
  document.querySelector = (sel) => (sel.includes('sn-crawl') || sel.includes('sn-dangle') ? el : null);
  sandbox.getComputedStyle = () => ({ display: 'block' });
  // A seeded Math.random, so every run walks the same path and a failure is
  // repeatable. With the real one each run drew a fresh path, and a rare one
  // (a turn that lands at 5.7e-14deg, which the transform parser could not
  // read) failed the suite about once in a hundred runs.
  sandbox.Math = Object.create(Math);
  sandbox.Math.random = seededRandom(SPIDER_SEED);
  return { el, layer, moves };
}

const settle = async (times = 12) => { for (let i = 0; i < times; i++) await Promise.resolve(); };

test('with no element.animate the spiders show nothing at all', async () => {
  // A browser without the Web Animations API must leave the CSS park in
  // place — never a spider stranded mid-screen.
  const { document, sandbox } = newHub();
  const { el } = spiderStage(sandbox, document, { animate: false });
  await sandbox.spiderWalk();
  await sandbox.spiderDrop();
  assert.equal(el.style.transform || '', '', 'nothing is positioned: the CSS park stands');
  assert.ok(!el.classList.contains('walking'), 'and no legs cycle');
});

test('a move that fails never leaves the legs cycling, and the walk carries on', async () => {
  // The failure this exists for: one rejected animation used to unwind the
  // whole loop with .walking still on, so a spider sat at one spot on the
  // wall with seven legs cycling at 3Hz until the next reload.
  const { document, sandbox } = newHub();
  const stage = spiderStage(sandbox, document, {});
  let fires = 0;
  sandbox.setTimeout = (fn) => { if (fires++ < 400) Promise.resolve().then(fn); return fires; };
  const moves = [];
  stage.el.animate = () => {
    moves.push(1);
    if (moves.length >= 6) stage.el.checkVisibility = () => false; // then it parks
    return { finished: Promise.reject(new Error('AbortError')), cancel() {} };
  };
  sandbox.spiderWalk();
  await settle(300);
  assert.ok(moves.length >= 4, `the walk must survive a failed move (got ${moves.length})`);
  assert.ok(!stage.el.classList.contains('walking'),
    'and once it stops, the legs stop with it (the finally)');
  assert.match(stage.el.style.transform, /^translate3d\(-?\d+(\.\d+)?px, -?\d+(\.\d+)?px, 0\) rotate\(/,
    'it is left at a known place, not wherever the animation died');
});

test('one move: a rejected animation is caught, and the spider still lands', async () => {
  // Straight at snMotion.go, with real timers, so the rejection wins its
  // race and the catch actually runs (with the fake clock the deadline won
  // and this path was never executed).
  const { document, sandbox } = newHub();
  const { el } = spiderStage(sandbox, document, {});
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms); // real time: the deadline must be able to lose
  el.animate = () => ({ finished: Promise.reject(new Error('AbortError')), cancel() {} });
  const m = sandbox.snMotion(el);
  el.classList.add('walking');
  await m.go({ x: 40, y: 50, deg: 12 }, 30, 'linear'); // must not throw
  assert.equal(el.style.transform, 'translate3d(40px, 50px, 0) rotate(12deg)',
    'a failed move still leaves it where the move was going');
  assert.deepEqual({ ...m.at() }, { x: 40, y: 50, deg: 12 }, 'and the walker agrees where that is');
});

test('one move: an animation that never settles gives up on a deadline', async () => {
  // A stalled document timeline leaves `finished` pending for good. Without
  // a deadline the walk parks inside the await forever and the spider is
  // frozen for the rest of the month.
  const { document, sandbox } = newHub();
  const { el } = spiderStage(sandbox, document, {});
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms); // real time: the deadline must be able to win
  let cancelled = 0;
  el.animate = () => ({ finished: new Promise(() => {}), cancel() { cancelled++; } });
  const m = sandbox.snMotion(el);
  const started = Date.now();
  await m.go({ x: 7, y: 9, deg: 0 }, 20, 'linear');
  assert.ok(Date.now() - started < 3000, 'it must not wait on a promise that never settles');
  assert.equal(el.style.transform, 'translate3d(7px, 9px, 0) rotate(0deg)');
  assert.equal(cancelled, 1, 'and the stalled animation is released');
});

test('nothing to look at means nothing moves: no look painted, or a hidden tab', async () => {
  // checkVisibility covers night and reduced motion (both hide the layer in
  // CSS); data-look covers "no season painted" and a hidden tab covers a
  // backgrounded wall. None of them may walk a spider.
  for (const opts of [{ visible: false }, { look: 'none' }, { hiddenTab: true }]) {
    const { document, sandbox } = newHub();
    const { el, moves } = spiderStage(sandbox, document, opts);
    sandbox.spiderWalk();
    sandbox.spiderDrop();
    await settle();
    assert.equal(moves.length, 0, `nothing moves for ${JSON.stringify(opts)}`);
    assert.ok(!el.classList.contains('walking'), 'and no legs cycle');
    assert.match(el.style.transform || 'translate3d(-120px, -120px, 0) rotate(0deg)',
      /translate3d\(-\d+px, -\d+px, 0\)/, 'it waits off the top-left corner');
  }
});

// Drive the real walk: a recording animate() that resolves at once, a
// layer that is visible, and a stop after N moves so the endless loop ends.
function walkRecorder(sandbox, document, opts = {}) {
  const stage = spiderStage(sandbox, document, opts);
  // the walker sleeps between moves; let those sleeps resolve at once so a
  // whole tour runs inside the test, with a cap so nothing can spin
  let fires = 0;
  sandbox.setTimeout = (fn) => { if (fires++ < 400) Promise.resolve().then(fn); return fires; };
  const moves = [];
  stage.el.animate = (frames, o) => {
    moves.push({ frames, opts: o, walkMs: stage.el.style.getPropertyValue('--walk-ms'), walking: stage.el.classList.contains('walking') });
    let cancelled = 0;
    const handle = { finished: Promise.resolve(), cancel() { cancelled++; handle.cancelled = cancelled; } };
    if (moves.length >= (opts.stopAfter || 8)) stage.el.checkVisibility = () => false;
    return handle;
  };
  return { ...stage, moves };
}

const xy = (m) => {
  // numbers as JS prints them, exponents included: a rotation that rounds
  // to -2.8e-14 deg made this parser flake on CI (main, 2026-09-22)
  const n = '(-?[\\d.]+(?:e[-+]?\\d+)?)';
  const t = m.frames[1].transform.match(
    new RegExp(`translate3d\\(${n}px, ${n}px, 0\\) rotate\\(${n}deg\\)`));
  assert.ok(t, `unreadable transform: ${m.frames[1].transform}`);
  return { x: +t[1], y: +t[2], deg: +t[3] };
};

test('the crawler walks: legs tied to its pace, turns the short way, stays on screen', async () => {
  const { document, sandbox } = newHub();
  const { el, moves } = walkRecorder(sandbox, document, { stopAfter: 24 });
  sandbox.spiderWalk();
  await settle(400);
  assert.ok(moves.length >= 6, `the loop must actually move it (got ${moves.length})`);

  for (const m of moves) {
    assert.ok(m.walking, 'every move happens with the legs cycling');
    // one step covers about a stride, so the cycle time follows the speed:
    // stride 32px at 50-100px/s is 320-640ms. A fixed cycle is the skating
    // the .walking class exists to prevent.
    const ms = parseInt(m.walkMs, 10);
    assert.ok(ms >= 300 && ms <= 660, `leg cycle ${ms}ms is not tied to the speed`);
    const to = xy(m);
    // the layer clips: a sliced spider looks broken, so it keeps its whole
    // 58x76 box inside a 1920x1080 layer
    assert.ok(to.x >= 0 && to.x <= 1920 - 40, `x ${to.x} leaves the layer`);
    assert.ok(to.y >= 0 && to.y <= 1080 - 50, `y ${to.y} leaves the layer`);
  }
  // a turn is always the short way round: never more than half a circle
  for (let i = 1; i < moves.length; i++) {
    const delta = Math.abs(xy(moves[i]).deg - xy(moves[i - 1]).deg);
    assert.ok(delta <= 180.001, `turned ${delta.toFixed(0)}deg the long way round`);
  }
  // ...and the pace is drawn fresh each time, so the cycle time varies: a
  // fixed cycle is exactly the skating the class exists to prevent
  // SPIDER_SEED is picked so this walk hits a turn printed in exponent form;
  // if a change to the walker moves the seed off that path, pick a new one
  assert.ok(moves.some((m) => /e-\d+deg/.test(m.frames[1].transform)),
    'the seeded walk no longer covers a turn printed in exponent form');
  const cycles = new Set(moves.map((m) => m.walkMs));
  assert.ok(cycles.size >= 2, `the leg cycle never changed (${[...cycles].join()}), so it is not tied to the pace`);
  assert.ok(!el.classList.contains('walking'), 'and it ends up still');
});

test('the dangler drops with its legs still and climbs back hand over hand', async () => {
  // A spider on silk lets the thread pay out: its legs do nothing on the way
  // down. Only the climb back is leg work. (It used to "walk" down the air.)
  const { document, sandbox } = newHub();
  const { el, moves } = walkRecorder(sandbox, document, { stopAfter: 40 });
  sandbox.spiderDrop();
  await settle(600);
  const y = (t) => +t.match(/translate3d\(-?[\d.]+px, (-?[\d.]+)px/)[1];
  // the silk moves (the bounce on the thread has its own easings)
  const silk = moves.filter((m) => m.opts.easing === 'cubic-bezier(.4, 0, .5, 1)');
  const down = silk.filter((m) => y(m.frames[1].transform) > y(m.frames[0].transform));
  const up = silk.filter((m) => y(m.frames[1].transform) < y(m.frames[0].transform));
  assert.ok(down.length >= 2 && up.length >= 1, `a whole visit must run (down ${down.length}, up ${up.length})`);
  for (const m of down) assert.ok(!m.walking, 'no legs cycle while the silk pays out');
  for (const m of up) assert.ok(m.walking, 'the climb back is leg work');
  assert.ok(!el.classList.contains('walking'), 'and it ends up still');
});

test('the crawler keeps its whole self on screen even when it wants to go far', async () => {
  // every hop as long as the code allows, in every direction: the layer
  // clips, so a spider walked past the edge comes back sliced
  const { document, sandbox } = newHub();
  const { moves } = walkRecorder(sandbox, document, { stopAfter: 40 });
  let i = 0;
  sandbox.Math = Object.create(Math);
  sandbox.Math.random = () => [0.99, 0.01, 0.5, 0.75][i++ % 4];
  sandbox.spiderWalk();
  await settle(500);
  assert.ok(moves.length >= 8, 'it moved');
  for (const m of moves) {
    const to = xy(m);
    assert.ok(to.x >= 0 && to.x <= 1920 - 40, `x ${to.x.toFixed(0)} leaves the layer`);
    assert.ok(to.y >= 0 && to.y <= 1080 - 50, `y ${to.y.toFixed(0)} leaves the layer`);
  }
});

// cameras under the spider layer, as [left, top, width, height] on screen
function stageCameras(document, layer, cams) {
  const rect = ([left, top, width, height]) => ({ left, top, width, height, right: left + width, bottom: top + height });
  layer.getBoundingClientRect = () => rect([0, 0, 1920, 1080]);
  const real = document.querySelectorAll;
  document.querySelectorAll = (sel) => (sel === '.tile-camera'
    ? cams.map((c) => ({ getBoundingClientRect: () => rect(c) })) : real.call(document, sel));
}
const CAMS = [[840, 140, 620, 380], [840, 540, 620, 380]];
// Does any of a w x h box at p, turned by deg about its middle, reach a camera?
const reaches = (p, w, h, cams = CAMS) => {
  const a = (p.deg || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  for (let i = 0; i <= 8; i++) {
    for (let k = 0; k <= 8; k++) {
      const dx = (i / 8 - 0.5) * w, dy = (k / 8 - 0.5) * h;
      const x = p.x + w / 2 + dx * c - dy * s, y = p.y + h / 2 + dx * s + dy * c;
      if (cams.some(([l, t, cw, ch]) => x > l && x < l + cw && y > t && y < t + ch)) return true;
    }
  }
  return false;
};

test('no part of the crawler ever reaches a camera, from where it appears on', async () => {
  // it sat on the back yard camera, where it reads as something in the yard
  let total = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { document, sandbox } = newHub();
    const { layer, moves } = walkRecorder(sandbox, document, { stopAfter: 80 });
    sandbox.Math.random = seededRandom(seed);
    stageCameras(document, layer, CAMS);
    sandbox.spiderWalk();
    await settle(2500);
    total += moves.length;
    const at = (t) => xy({ frames: [null, { transform: t }] });
    for (const m of moves) {
      const from = at(m.frames[0].transform), to = at(m.frames[1].transform);
      for (let k = 0; k <= 30; k++) {
        const p = {};
        for (const f of ['x', 'y', 'deg']) p[f] = from[f] + (to[f] - from[f]) * k / 30;
        assert.ok(!reaches(p, 58, 76), `seed ${seed}: over a camera at ${p.x.toFixed(0)}, ${p.y.toFixed(0)}`);
      }
    }
  }
  assert.ok(total >= 600, `it keeps wandering (got ${total})`);
});

test('spiderPathClear: around a camera, never through it, and always off one', () => {
  const { sandbox } = newHub();
  const box = [{ l: 100, r: 200, t: 100, b: 200 }];
  const clear = (a, b) => sandbox.spiderPathClear({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, box);
  assert.equal(clear([0, 0], [300, 0]), true, 'past it');
  assert.equal(clear([0, 150], [300, 150]), false, 'through it');
  assert.equal(clear([0, 150], [150, 150]), false, 'onto it');
  assert.equal(clear([150, 150], [300, 150]), true, 'off one that opened under it');
  assert.equal(clear([150, 150], [160, 150]), false, 'but not to stay on it');
});

test('a camera opened under the crawler sends it somewhere clear', async () => {
  const { document, sandbox } = newHub();
  const { el, layer, moves } = walkRecorder(sandbox, document, { stopAfter: 40 });
  const cams = [];
  stageCameras(document, layer, cams);
  const real = el.animate;
  el.animate = (...a) => { if (moves.length === 6) cams.push([300, 0, 1620, 1080]); return real(...a); };
  sandbox.spiderWalk();
  await settle(3000);
  assert.ok(moves.length >= 20, `it carries on (got ${moves.length})`);
  assert.ok(moves.slice(-10).map(xy).every((p) => p.x <= 300), 'and lives in the clear strip from then on');
});

test('cameras filling the screen keep the crawler away, with nothing cycling', async () => {
  const { document, sandbox } = newHub();
  const { el, layer, moves } = walkRecorder(sandbox, document, {});
  stageCameras(document, layer, [[0, 0, 1920, 1080]]);
  sandbox.spiderWalk();
  await settle(1500);
  assert.equal(moves.length, 0);
  assert.ok(!el.classList.contains('walking'));
  assert.match(el.style.transform, /translate3d\(-\d+px, -\d+px, 0\)/, 'parked off-screen');
});

test('a crawler with no way off in reach goes, and comes back somewhere clear', async () => {
  const { document, sandbox } = newHub();
  const { el, layer, moves } = walkRecorder(sandbox, document, { stopAfter: 30 });
  const cams = [];
  stageCameras(document, layer, cams);
  const real = el.animate;
  // everything but a far corner strip becomes camera, 700px or more from it
  el.animate = (...a) => {
    if (moves.length === 4 && !cams.length) {
      const here = +el.style.transform.match(/translate3d\((-?[\d.]+)px/)[1];
      cams.push(here < 960 ? [0, 0, 1700, 1080] : [220, 0, 1700, 1080]);
    }
    return real(...a);
  };
  sandbox.spiderWalk();
  await settle(4000);
  assert.ok(moves.length >= 12, `it comes back (got ${moves.length})`);
  for (const m of moves.slice(6)) assert.ok(!reaches(xy(m), 58, 76, cams), 'somewhere clear');
});

test('the dangler comes down beside the cameras, its sway included', async () => {
  const layouts = [CAMS, [[840, 430, 620, 380]], [[840, 610, 620, 380]], [[700, 200, 300, 300], [1100, 200, 300, 300]]];
  for (const cams of layouts) {
    for (let seed = 1; seed <= 20; seed++) {
      const { document, sandbox } = newHub();
      const { el, layer, moves } = walkRecorder(sandbox, document, { stopAfter: 3 });
      el.offsetWidth = 34; el.offsetHeight = 44;
      sandbox.Math.random = seededRandom(seed);
      stageCameras(document, layer, cams);
      sandbox.spiderDrop();
      await settle(400);
      assert.ok(moves.length >= 1, 'it visits');
      const x = parseInt(el.style.left, 10);
      for (const [l, , w] of cams) {
        assert.ok(x + 34 + 30 <= l || x - 30 >= l + w, `seed ${seed}: the thread at ${x} swings over a camera`);
      }
    }
  }
});

test('a camera that opens behind a hanging dangler sends it off in under a second', async () => {
  const { document, sandbox } = newHub();
  const { el, layer, moves } = walkRecorder(sandbox, document, { stopAfter: 60 });
  sandbox.Math.random = seededRandom(3);
  const cams = [], after = [];
  stageCameras(document, layer, cams);
  const run = sandbox.setTimeout;
  let hung = 0;
  sandbox.setTimeout = (fn, ms) => {
    if (cams.length && el.classList.contains('visiting')) after.push(ms);
    // the second wait of the long hang: a phone switches to its Cameras tab
    if (ms === 700 && ++hung === 2) cams.push([0, 0, 1920, 1080]);
    return run(fn, ms);
  };
  sandbox.spiderDrop();
  await settle(1500);
  assert.equal(cams.length, 1, 'it hung long enough to be caught');
  assert.ok(!el.classList.contains('visiting'), 'it left');
  assert.equal(after.length, 0, 'without waiting out the rest of its hang');
  assert.ok(moves.length > 0);
});

test('cameras across the whole screen: no thread comes down, and one that is out leaves', async () => {
  const { document, sandbox } = newHub();
  const { el, layer, moves } = walkRecorder(sandbox, document, {});
  stageCameras(document, layer, [[0, 0, 1920, 1080]]);
  sandbox.spiderDrop();
  await settle(1500);
  assert.equal(moves.length, 0);
  assert.ok(!el.classList.contains('visiting'));

  const two = newHub();
  const s2 = walkRecorder(two.sandbox, two.document, { stopAfter: 40 });
  const cams = [];
  stageCameras(two.document, s2.layer, cams);
  const real = s2.el.animate;
  s2.el.animate = (...a) => { cams.push([0, 0, 1920, 1080]); return real(...a); };
  two.sandbox.spiderDrop();
  await settle(1500);
  assert.equal(s2.moves.length, 1, 'the move under way is its last');
  assert.ok(!s2.el.classList.contains('visiting'), 'and it is gone');
});

test('the crawler stops walking the moment its layer goes', async () => {
  // night, reduced motion or the look going away all hide the layer; the
  // walker must notice between moves rather than finishing a tour of a
  // dimmed wall
  const { document, sandbox } = newHub();
  const { el, moves } = walkRecorder(sandbox, document, { stopAfter: 3 });
  sandbox.spiderWalk();
  await settle(400);
  const seen = moves.length;
  await settle(200);
  assert.equal(moves.length, seen, 'no further moves once the layer is hidden');
  assert.ok(!el.classList.contains('walking'));
  assert.match(el.style.transform, /translate3d\(-\d+px, -\d+px, 0\)/, 'it parks off-screen');
});

test('each finished move is cancelled, so a wall running for months keeps none', async () => {
  const { document, sandbox } = newHub();
  const kept = [];
  const stage = spiderStage(sandbox, document, {});
  let fires = 0;
  sandbox.setTimeout = (fn) => { if (fires++ < 400) Promise.resolve().then(fn); return fires; };
  let n = 0;
  stage.el.animate = () => {
    const h = { finished: Promise.resolve(), cancelled: false, cancel() { h.cancelled = true; } };
    kept.push(h);
    if (++n >= 6) stage.el.checkVisibility = () => false;
    return h;
  };
  sandbox.spiderWalk();
  await settle(400);
  assert.ok(kept.length >= 4, 'it moved');
  assert.ok(kept.every((h) => h.cancelled), 'every animation is released when its move ends');
});

// A second season: Christmas.
const XMAS = { id: 'christmas', name: 'Christmas', from: [12, 1], to: [12, 31], looks: [
  { id: 'christmas-tree', name: 'Tree <lit>', blurb: 'Lights' },
] };

test('seasonFxHtml: the skein has seven birds over the cards and five far ones behind the glass', () => {
  const { sandbox } = newHub();
  const flock = (html, depth) => {
    const at = html.indexOf(`class="sn-flock ${depth}"`);
    assert.ok(at >= 0, `the ${depth} layer carries a flock`);
    return (html.slice(at).match(/class="sn-goose"/g) || []).length;
  };
  const front = sandbox.seasonFxHtml('front');
  const back = sandbox.seasonFxHtml('back');
  // styles.css places birds 1 to 7 by nth-child: an eighth would sit at 0,0
  assert.equal(flock(front, 'front'), 7);
  assert.equal(flock(back, 'back'), 5);
  assert.match(sandbox.seasonSceneHtml(), /class="sn-flock back"/, 'a preview tile shows a still skein');
  for (const html of [front, back]) {
    assert.equal((html.match(/<span\b/g) || []).length, (html.match(/<\/span>/g) || []).length, 'balanced spans');
  }
});

// A pin from another season: only the pinned tile is marked, Pick one is
// lit, and the note says what shows (never "nothing is in season").
test('reflectThemeControls with a pin from another season marks only the pinned tile', () => {
  const { document, sandbox } = seasonHub();
  sandbox.FH_SEASONS = [...FALL, { id: 'halloween', name: 'Halloween', from: [10, 1], to: [10, 31], looks: [
    { id: 'halloween-moonrise', name: 'Moonrise' }, { id: 'halloween-pines', name: 'Pines' }] }];
  sandbox.seasonLook = (id) => (id === 'fall' ? 'fall-maple' : 'halloween-pines');
  sandbox.pinnedLook = () => 'halloween-moonrise';
  sandbox.activeSeason = () => null;   // July: nothing on the calendar
  sandbox.nextSeason = () => sandbox.FH_SEASONS[0];
  const host = document.createElement('div');
  host._id = 'settings-full';
  document.body.appendChild(host);
  document.documentElement.setAttribute('data-season', 'on');
  sandbox.renderSettingsFull();
  vm.runInContext('stLooksOpen = true; stPaint(true);', sandbox);
  const marked = host.querySelectorAll('[data-look-pick]').filter((b) => b.classList.contains('on'));
  assert.deepEqual(marked.map((b) => b.dataset.lookPick), ['halloween-moonrise'],
    'the season favourites are not marked while a pin shows');
  const lit = host.querySelectorAll('[data-season-mode]').filter((b) => b.classList.contains('on'));
  assert.deepEqual(lit.map((b) => b.dataset.seasonMode), ['pick']);
  const note = host.querySelector('.season-idle-note');
  assert.equal(note.textContent, 'Showing Moonrise every day.');
  assert.equal(note.hidden, false);
});

test('applyHouseTheme stamps the house season on a fresh device only', () => {
  const fresh = newHub();
  const stamped = [];
  fresh.sandbox.stampSeason = (v) => stamped.push(v);
  fresh.sandbox.applyHouseTheme({ season: 'on' });
  assert.deepEqual(stamped, ['on']);

  const chosen = newHub();
  const stamped2 = [];
  chosen.sandbox.stampSeason = (v) => stamped2.push(v);
  chosen.sandbox.localStorage = { getItem: (k) => (k === 'fh.season' ? 'off' : null) };
  chosen.sandbox.applyHouseTheme({ season: 'on' });
  assert.deepEqual(stamped2, [], 'a device that chose Off keeps it');
});

test('tickClock re-derives the look once per calendar date: midnight yes, a new hour no', () => {
  const { sandbox } = newHub();
  const seen = [];
  sandbox.refreshLook = (d) => seen.push(d);
  // drive tickClock's own new Date() through a settable clock
  vm.runInContext(
    'globalThis.__RealDate = Date; globalThis.__now = 0;'
    + 'Date = class extends __RealDate { constructor(...a) { if (a.length) super(...a); else super(__now); } };'
    + 'lookCheckedDay = null;', sandbox);
  const at = (y, m, d, hh, mm, ss) => {
    vm.runInContext(`__now = new __RealDate(${y}, ${m - 1}, ${d}, ${hh}, ${mm}, ${ss}).getTime();`, sandbox);
    sandbox.tickClock();
  };
  try {
    at(2026, 10, 14, 9, 0, 0);
    at(2026, 10, 14, 13, 30, 0);       // later the same day
    at(2026, 10, 14, 23, 59, 59);
    assert.equal(seen.length, 1, 'one refresh for the whole day');
    at(2026, 10, 15, 0, 0, 0);         // midnight
    assert.equal(seen.length, 2, 'the date turning refreshes');
    assert.equal(seen[1].getDate(), 15, 'refreshLook gets the tick\'s own Date');
    at(2026, 11, 15, 12, 0, 0);        // asleep a month: same day-of-month
    assert.equal(seen.length, 3, 'a month later on the same day-of-month still refreshes');
  } finally {
    vm.runInContext('Date = globalThis.__RealDate;', sandbox);
  }
});

test('applyHouseTheme never undoes a season tap made this session, even with storage dead', () => {
  // kiosk WebView: storage refuses writes, so fh.season stays empty and the
  // house default would stamp over the tap on the next poll
  const { sandbox } = newHub();
  const stamped = [];
  sandbox.stampSeason = (v) => stamped.push(v);
  sandbox.seasonChoiceMade = () => true;
  sandbox.applyHouseTheme({ season: 'off' });
  assert.deepEqual(stamped, [], 'the tap stands');
  sandbox.seasonChoiceMade = () => false;
  sandbox.applyHouseTheme({ season: 'off' });
  assert.deepEqual(stamped, ['off'], 'a device that never chose still follows the house');
});

/* ------------------------------ to-do archive + source + idle refresh (2026-09-22) */

test('todoSourceOf: iCloud counts only while its integration is listed AND on', () => {
  const { sandbox } = newHub();
  const src = (d) => sandbox.todoSourceOf(d);
  assert.equal(src(null), 'local');
  assert.equal(src({ todo_source: 'local' }), 'local');
  assert.equal(src({ todo_source: 'icloud', integrations: [] }), 'local', 'not configured');
  assert.equal(src({ todo_source: 'icloud', integrations: [{ id: 'icloud_caldav', enabled: false }] }),
    'local', 'switched off in Settings: never strand on an empty iCloud card');
  assert.equal(src({ todo_source: 'icloud', integrations: [{ id: 'icloud_caldav', enabled: true }] }),
    'icloud');
});

test('renderTodoSlot: iCloud switched off shows the LOCAL list, not an empty iCloud card', () => {
  const { document, sandbox } = newHub();
  sandbox.renderTodoSlot({
    todo_source: 'icloud', todos_ok: true,
    integrations: [{ id: 'icloud_caldav', enabled: false }],
    todos: { now: [{ id: 1, title: 'Fix the chairs', bucket: 'now', created_at: 'x', done_at: null }], soon: [], later: [] },
    reminders: { overdue: [], today: [], upcoming: [], no_date: [] },
  });
  const html = document.getElementById('todo-slot').innerHTML;
  assert.match(html, /Fix the chairs/, 'the real local list shows');
  assert.doesNotMatch(html, /iCloud/, 'no iCloud chip');
});

test('toggleTodo: checking an item off schedules ONE refresh for when its grace ends', async () => {
  const { sandbox } = newHub();
  const timers = captureTimers(sandbox);
  const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); return okResp(url === '/api/todos' ? { buckets: {}, recent_done: [] } : { ok: true }); };
  await sandbox.toggleTodo(7, false);
  const grace = timers.filter((t) => t.ms === 5 * 60000 + 2000);
  assert.equal(grace.length, 1, 'one archive refresh armed');
  urls.length = 0;
  grace[0].fn();
  await flush();
  assert.ok(urls.includes('/api/hub'), 'the refresh re-reads the wall payload');
});

test('toggleTodo: an undo, or a failed check, arms no archive refresh', async () => {
  const { sandbox } = newHub();
  const timers = captureTimers(sandbox);
  sandbox.fetch = async () => okResp({ ok: true });
  await sandbox.toggleTodo(7, true);            // un-check
  assert.equal(timers.filter((t) => t.ms === 5 * 60000 + 2000).length, 0, 'undo: none');
  sandbox.fetch = async () => { throw new Error('offline'); };
  await sandbox.toggleTodo(7, false);           // check that fails
  assert.equal(timers.filter((t) => t.ms === 5 * 60000 + 2000).length, 0, 'failed write: none');
});

test('refreshIdleTodosView: an open, idle full view refetches on the beat', async () => {
  const { document, sandbox } = newHub();
  const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); return okResp({ buckets: { now: [], soon: [], later: [] }, recent_done: [] }); };
  vm.runInContext("hubData = { todo_source: 'local' }; openView = 'todos'; todoState.openId = null;", sandbox);
  document.body.dataset.conn = 'up';
  await sandbox.refreshIdleTodosView();
  assert.deepEqual(urls, ['/api/todos'], 'a phone parked on the list sees wall check-offs');
});

test('refreshIdleTodosView: never repaints over someone using the view, or while offline', async () => {
  const { document, sandbox } = newHub();
  const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); return okResp({ buckets: { now: [], soon: [], later: [] }, recent_done: [] }); };
  vm.runInContext("hubData = { todo_source: 'local' }; openView = 'todos'; todoState.openId = null;", sandbox);
  document.body.dataset.conn = 'down';
  await sandbox.refreshIdleTodosView();
  assert.deepEqual(urls, [], 'offline: no toast-per-beat refetch');
  document.body.dataset.conn = 'up';
  vm.runInContext('todoState.openId = 3;', sandbox);
  await sandbox.refreshIdleTodosView();
  assert.deepEqual(urls, [], 'a row action strip is open');
  vm.runInContext('todoState.openId = null;', sandbox);
  const inp = document.createElement('input');
  inp.id = 'todo-add-input'; inp.value = 'half typed';
  document.body.appendChild(inp);
  await sandbox.refreshIdleTodosView();
  assert.deepEqual(urls, [], 'a draft in the add box');
  vm.runInContext("openView = null;", sandbox);
  inp.value = '';
  await sandbox.refreshIdleTodosView();
  assert.deepEqual(urls, [], 'no full view showing');
});

/* ------------------------ laundry: real-data refinements (2026-09-22) */

test('lnLines: waiting names when the wash finished; the new status words read plainly', () => {
  const { sandbox } = newHub();
  const L = (m) => ({ ...sandbox.lnLines(m, LN_NOW) });
  assert.deepEqual(L({ id: 'w', phase: 'waiting', status_since: lnIso(-95) }),
    { big: 'Waiting', sub: 'done 12:25pm' });
  assert.deepEqual(L({ id: 'w', phase: 'waiting', status_since: null }),
    { big: 'Waiting', sub: 'load inside' });
  // load sensing: no number (its time is the course default, 15-20 min long)
  assert.deepEqual(L({ ...LN_WASHER_RUNNING, status: 'detecting' }),
    { big: 'Starting', sub: 'sensing the load' });
  // sensor-dry end game: "1 min" held while cooling reads as what it is
  assert.deepEqual(L({ ...LN_WASHER_RUNNING, status: 'cooling', finishes_at: lnIso(1) }),
    { big: 'Cooling', sub: 'almost done' });
  assert.deepEqual(L({ ...LN_WASHER_RUNNING, status: 'cooling', finishes_at: lnIso(-3) }),
    { big: 'Cooling', sub: 'almost done' });
  // cooling with real time left still counts down, in words
  assert.equal(L({ ...LN_WASHER_RUNNING, status: 'cooling', finishes_at: lnIso(8) }).sub,
    'Cooling down · done 2:08pm');
  assert.equal(L({ ...LN_WASHER_RUNNING, status: 'add_drain' }).sub, 'Draining · done 2:23pm');
});

test('lnLines: error names the fault when the machine said which; delayed start says when', () => {
  const { sandbox } = newHub();
  const L = (m) => ({ ...sandbox.lnLines(m, LN_NOW) });
  assert.deepEqual(L({ id: 'w', phase: 'error', error: 'water_drain_error' }),
    { big: 'Error', sub: 'won’t drain' });
  assert.deepEqual(L({ id: 'w', phase: 'error', error: 'out_of_balance_error' }),
    { big: 'Error', sub: 'load is unbalanced' });
  assert.deepEqual(L({ id: 'w', phase: 'error', error: 'something_new_error' }),
    { big: 'Error', sub: 'check the machine' }, 'unknown code: no guessing');
  assert.deepEqual(L({ id: 'w', phase: 'reserved', starts_at: lnIso(120) }),
    { big: 'Scheduled', sub: 'starts 4:00pm' });
  assert.deepEqual(L({ id: 'w', phase: 'reserved', starts_at: lnIso(-5) }),
    { big: 'Scheduled', sub: 'delayed start' }, 'a past start time makes no claim');
});

test('lnRingFrac: share of the cycle left when HA knows the length, else the 60-min dial', () => {
  const { sandbox } = newHub();
  const F = (m) => sandbox.lnRingFrac(m, LN_NOW);
  // a 110-min wash, 90 left: 82% lit (the old 60-min dial sat frozen at 100%)
  assert.ok(Math.abs(F({ ...LN_WASHER_RUNNING, finishes_at: lnIso(90), total_min: 110 }) - 90 / 110) < 0.01);
  assert.ok(Math.abs(F({ ...LN_WASHER_RUNNING, finishes_at: lnIso(30), total_min: null }) - 0.5) < 0.01);
  assert.equal(F({ ...LN_WASHER_RUNNING, finishes_at: lnIso(90), total_min: 0 }), 1, 'bad length: dial');
  assert.equal(F({ ...LN_WASHER_RUNNING, finishes_at: lnIso(70), total_min: 60 }), 1, 'clamped');
  assert.equal(F({ id: 'w', phase: 'waiting' }), 1);
  assert.equal(F({ id: 'w', phase: 'done' }), 1);
  assert.equal(F({ id: 'w', phase: 'idle' }), 0);
});

test('laundry card: a waiting washer shows the still, wet load with an amber ring and no check', () => {
  const { sandbox } = newHub();
  const html = sandbox.laundryCardHtml({ available: true, machines: [
    { id: 'washer', label: 'Washer', kind: 'washer', phase: 'waiting',
      status: 'power_off', finishes_at: null, status_since: lnIso(-95) }] }, LN_NOW);
  assert.match(html, /ln-m ln-washer ln-ph-waiting/);
  assert.match(html, /class="ln-heap"/, 'the load is still in the drum');
  assert.doesNotMatch(html, /ln-check/, 'not "done" in the way that matters');
  assert.doesNotMatch(html, /ln-tumble|ln-halo/, 'still, and no breathing glow');
  assert.match(html, /class="ln-arc"/, 'full ring');
  assert.equal((html.match(/<g[\s>]/g) || []).length,
    (html.match(/<\/g>/g) || []).length, 'unbalanced <g> groups');
  assert.equal((html.match(/class="ln-heap"/g) || []).length, 1, 'exactly one heap');
});

test('laundryTick: the ring drains against the cycle length between polls', async () => {
  const running = { ...LN_WASHER_RUNNING, finishes_at: lnIso(100), total_min: 110 };
  const payload = { available: true, machines: [running] };
  const { slot, sandbox } = renderLaundryHtml(payload);
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => payload });
  await sandbox.fetchLaundry();
  sandbox.renderLaundry(payload, LN_NOW);
  sandbox.laundryTick(LN_NOW + 45 * 60000);
  const [len, circ] = slot.querySelectorAll('.ln-m')[0].querySelector('.ln-arc')
    .getAttribute('stroke-dasharray').split(' ').map(Number);
  assert.ok(Math.abs(len / circ - 55 / 110) < 0.01, 'half the cycle left, half the ring');
});

// ---- stale replies (frontend audit 2026-09-22) ----
//
// Each test below parks a request in flight with a hand-resolved promise, lets
// a NEWER request (or a newer stream event) land first, then resolves the old
// one, and proves the old reply is dropped instead of repainting stale state.
// `deferredFetch` records every call and hands back its resolver by URL.
function deferredFetch() {
  const pending = [];
  const fetch = (url, opts) => new Promise((resolve, reject) => {
    pending.push({ url: String(url), opts, resolve, reject });
  });
  const take = (re) => {
    const i = pending.findIndex((p) => re.test(p.url));
    assert.ok(i >= 0, `a request matching ${re} is in flight`);
    return pending.splice(i, 1)[0];
  };
  return { fetch, pending, take };
}

const OTHER_DAY_PEOPLE = [{
  person: { id: 1, name: 'Sam Rivera', color: '#5BC9F0' },
  chores: [{ id: 77, title: 'Mow lawn', icon: '', rot: false, done: false }],
  streak: 0, week: [], total: 1, done_count: 0,
}];

test('chores day browser: a slow reply for a day the user already left never paints over today', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  const net = deferredFetch();
  ctx.sandbox.fetch = net.fetch;
  ctx.tap('[data-chnav="prev"]');                 // asks for 2026-08-13 (slow)
  ctx.tap('[data-chnav="today"]');                // back on today: painted at once
  const todayHtml = ctx.choresFull.innerHTML;
  assert.match(todayHtml, /data-chore="10"/, 'today is showing, with tappable rows');
  net.take(/date=2026-08-13/).resolve(okResp(
    { date: '2026-08-13', people: OTHER_DAY_PEOPLE, away_ok: true }));
  await flush();
  assert.equal(ctx.choresFull.innerHTML, todayHtml,
    "yesterday's late reply must not repaint today's view (its rows would write to today)");
  assert.doesNotMatch(ctx.choresFull.innerHTML, /Mow lawn/);
});

test('chores day browser: two days in flight, only the day on screen paints', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  const net = deferredFetch();
  ctx.sandbox.fetch = net.fetch;
  ctx.tap('[data-chnav="prev"]');                 // 08-13 in flight
  ctx.tap('[data-chnav="prev"]');                 // 08-12 in flight
  net.take(/date=2026-08-12/).resolve(okResp(
    { date: '2026-08-12', people: SAMPLE_PEOPLE, away_ok: true }));
  await flush();
  assert.match(ctx.choresFull.innerHTML, /2026-08-12/, 'the day on screen painted');
  const shown = ctx.choresFull.innerHTML;
  net.take(/date=2026-08-13/).reject(new Error('down'));   // a stale FAILURE
  await flush();
  assert.equal(ctx.choresFull.innerHTML, shown,
    'a stale failure for a day already left must not paint its error either');
  // and a stale success lands no better
  ctx.tap('[data-chnav="prev"]');                 // 08-11 in flight
  ctx.tap('[data-chnav="next"]');                 // back to 08-12 in flight
  net.take(/date=2026-08-12/).resolve(okResp(
    { date: '2026-08-12', people: SAMPLE_PEOPLE, away_ok: true }));
  await flush();
  net.take(/date=2026-08-11/).resolve(okResp(
    { date: '2026-08-11', people: OTHER_DAY_PEOPLE, away_ok: true }));
  await flush();
  assert.match(ctx.choresFull.innerHTML, /2026-08-12/);
  assert.doesNotMatch(ctx.choresFull.innerHTML, /Mow lawn/, "08-11's late reply is dropped");
});

function hubPayload(done, build = 'aaa') {
  return {
    date: '2026-08-14', build, links: {}, todos: {}, integrations: [],
    calendar: { status: 'ok', events: [] },
    people: [{
      person: { id: 1, name: 'Sam Rivera', color: '#5BC9F0' },
      chores: [{ id: 10, title: 'Feed cat', icon: '', rot: false, done }],
      streak: 0, week: [], total: 1, done_count: done ? 1 : 0,
    }],
  };
}

test('poll: an older in-flight reply never overwrites a newer one (no undone flash, no double confetti)', async () => {
  const { document, sandbox } = newHub();
  let confetti = 0;
  sandbox.celebrate = () => { confetti++; };
  sandbox.fetch = async () => okResp(hubPayload(false));
  await sandbox.poll();                           // the wall at rest: chore open
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const older = sandbox.poll();                   // the 60s beat, started before the tap
  const newer = sandbox.poll();                   // the post-tap refresh
  const [a, b] = [net.take(/\/api\/hub/), net.take(/\/api\/hub/)];
  b.resolve(okResp(hubPayload(true)));            // the newer answer lands first
  await newer;
  assert.match(document.getElementById('people').innerHTML, /chore-row done/, 'shows done');
  assert.equal(confetti, 1, 'finishing the last chore celebrates once');
  a.resolve(okResp(hubPayload(false)));           // then the stale one
  await older;
  assert.match(document.getElementById('people').innerHTML, /chore-row done/,
    'the stale reply is dropped: the chore stays done');
  assert.equal(vm.runInContext('hubData.people[0].done_count', sandbox), 1);
  sandbox.fetch = async () => okResp(hubPayload(true));
  await sandbox.poll();                           // the next beat
  assert.equal(confetti, 1, 'no second celebration for the same finish');
});

test('poll: a stale FAILURE does not flip a live wall to offline', async () => {
  const { document, sandbox } = newHub();
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const older = sandbox.poll();
  const newer = sandbox.poll();
  const [a, b] = [net.take(/\/api\/hub/), net.take(/\/api\/hub/)];
  b.resolve(okResp(hubPayload(false)));
  await newer;
  a.reject(new Error('timed out'));
  await older;
  assert.equal(document.body.dataset.conn, 'up', 'the newer success stands');
});

test('renderTodosFull: an older /api/todos reply never repaints over a newer one', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div'); host._id = 'todos-full'; document.body.appendChild(host);
  vm.runInContext("hubData = { todo_source: 'local' }; openView = 'todos';", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const list = (title) => ({
    buckets: { now: [{ id: 1, title, bucket: 'now', done_at: null }], soon: [], later: [] },
    recent_done: [],
  });
  const older = sandbox.renderTodosFull();
  const newer = sandbox.renderTodosFull();
  const [a, b] = [net.take(/\/api\/todos/), net.take(/\/api\/todos/)];
  b.resolve(okResp(list('Fresh')));
  await newer;
  a.resolve(okResp(list('Stale')));
  await older;
  assert.match(host.innerHTML, /Fresh/);
  assert.doesNotMatch(host.innerHTML, /Stale/, 'the stale list is dropped');
  assert.equal(vm.runInContext('todoState.data.buckets.now[0].title', sandbox), 'Fresh',
    'and the cache keeps the newer list too');
});

test('laundry: a poll reply that was in flight when a stream update landed is dropped', async () => {
  const { sandbox } = newHub();
  class FakeES {
    constructor(url) { this.url = url; this.readyState = 1; FakeES.last = this; }
  }
  FakeES.CLOSED = 2;
  sandbox.window.EventSource = FakeES;
  sandbox.EventSource = FakeES;
  sandbox.lnConnect();
  assert.ok(FakeES.last, 'the stream opened');
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const poll = sandbox.fetchLaundry();            // the 60s fallback, slow
  const newer = { available: true, machines: [{ id: 'w', status: 'done' }] };
  FakeES.last.onmessage({ data: JSON.stringify(newer) });   // the stream is newer
  net.take(/\/api\/tiles\/laundry/).resolve(okResp(
    { available: true, machines: [{ id: 'w', status: 'running' }] }));
  await poll;
  assert.equal(vm.runInContext('laundryData.machines[0].status', sandbox), 'done',
    'the older poll reply must not repaint over the stream update');
});

test('laundry: of two polls in flight, the older reply is dropped', async () => {
  const { sandbox } = newHub();
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const older = sandbox.fetchLaundry();
  const newer = sandbox.fetchLaundry();
  const [a, b] = [net.take(/laundry/), net.take(/laundry/)];
  b.resolve(okResp({ available: true, machines: [{ id: 'w', status: 'done' }] }));
  await newer;
  a.resolve(okResp({ available: true, machines: [{ id: 'w', status: 'running' }] }));
  await older;
  assert.equal(vm.runInContext('laundryData.machines[0].status', sandbox), 'done');
});

test('addTodo: a second Done while the add is in flight adds nothing, and the live input clears', async () => {
  const { document, sandbox } = newHub();
  const first = document.createElement('input'); first._id = 'todo-add-input'; first.value = 'Milk';
  document.body.appendChild(first);
  vm.runInContext("hubData = { todo_source: 'local' }; todoState.source = 'local';", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const adding = sandbox.addTodo();
  // A redraw lands mid-add (renderTodosPaint carries the draft into a NEW input).
  first.remove();
  const second = document.createElement('input'); second._id = 'todo-add-input'; second.value = 'Milk';
  document.body.appendChild(second);
  sandbox.addTodo();                              // the second Done (not awaited:
  await flush();                                  // unguarded it would hang on its POST)
  const posts = net.pending.filter((p) => p.url === '/api/todos' && p.opts && p.opts.method === 'POST');
  assert.equal(posts.length, 1, 'only one POST: the second Done is ignored while the first is in flight');
  // the refresh after it: let the poll + GET fail fast, they are not under test
  const post = net.take(/\/api\/todos$/);
  sandbox.fetch = async () => { throw new Error('offline in test'); };
  post.resolve(okResp({ id: 5 }));
  await adding;
  assert.equal(second.value, '', 'the input on screen clears, not just the detached one');
  second.value = 'Eggs';
  let posted = 0;
  sandbox.fetch = async (url, opts) => {
    if (opts && opts.method === 'POST') { posted++; return okResp({ id: 6 }); }
    throw new Error('offline in test');
  };
  await sandbox.addTodo();
  assert.equal(posted, 1, 'the guard released: the next add goes through');
  assert.equal(second.value, '');
});

test('addTodo: text typed during the in-flight add is kept, not wiped', async () => {
  const { document, sandbox } = newHub();
  const input = document.createElement('input'); input._id = 'todo-add-input'; input.value = 'Milk';
  document.body.appendChild(input);
  vm.runInContext("hubData = { todo_source: 'local' }; todoState.source = 'local';", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const adding = sandbox.addTodo();
  input.value = 'Bread';                          // typed the next one already
  const post = net.take(/\/api\/todos$/);
  sandbox.fetch = async () => { throw new Error('offline in test'); };
  post.resolve(okResp({ id: 5 }));
  await adding;
  assert.equal(input.value, 'Bread', 'only the text that was added is cleared');
});

test('addTodo: different text submitted during an in-flight add says so instead of vanishing', async () => {
  const { document, sandbox } = newHub();
  const input = document.createElement('input'); input._id = 'todo-add-input'; input.value = 'Milk';
  document.body.appendChild(input);
  vm.runInContext("hubData = { todo_source: 'local' }; todoState.source = 'local';", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  sandbox.addTodo();
  input.value = 'Bread';
  sandbox.addTodo();
  await flush();
  assert.equal(net.pending.filter((p) => p.opts && p.opts.method === 'POST').length, 1);
  const toast = document.getElementById('toast');
  assert.ok(toast && /Still adding/.test(toast.textContent), 'a toast explains the dropped tap');
  assert.equal(input.value, 'Bread', 'the new text stays in the box');
});

test('chores view: a chore tap finishing after the user paged away does not paint today under that day', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  const net = deferredFetch();
  ctx.sandbox.fetch = net.fetch;
  ctx.tap('[data-chore="10"]');                   // toggle write in flight
  ctx.tap('[data-chnav="prev"]');                 // pages to 08-13 meanwhile
  net.take(/\/complete/).resolve(okResp({}));
  await flush();
  net.take(/\/api\/hub/).reject(new Error('slow poll gave up'));
  await flush();
  // toggleChore's repaint must fetch the day on screen, not paint today's rows
  const reqs = net.pending.filter((p) => /date=2026-08-13/.test(p.url));
  assert.ok(reqs.length >= 1, 'the repaint asks for the day on screen');
  reqs.forEach((r) => r.resolve(okResp({ date: '2026-08-13', people: OTHER_DAY_PEOPLE, away_ok: true })));
  net.pending.length = 0;
  await flush();
  assert.match(ctx.choresFull.innerHTML, /Mow lawn/, "yesterday's reply paints");
  assert.doesNotMatch(ctx.choresFull.innerHTML, /Feed cat/,
    "today's rows never sit under yesterday's date");
});

test('laundry: an unparseable stream event does not throw away a good poll reply', async () => {
  const { sandbox } = newHub();
  class FakeES {
    constructor(url) { this.url = url; this.readyState = 1; FakeES.last = this; }
  }
  FakeES.CLOSED = 2;
  sandbox.window.EventSource = FakeES;
  sandbox.EventSource = FakeES;
  sandbox.console = { warn() {} };
  sandbox.lnConnect();
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const poll = sandbox.fetchLaundry();
  FakeES.last.onmessage({ data: '{not json' });
  net.take(/laundry/).resolve(okResp({ available: true, machines: [{ id: 'w', status: 'done' }] }));
  await poll;
  assert.equal(vm.runInContext('laundryData.machines[0].status', sandbox), 'done');
});

test('addReminder: a second Done while the add is in flight adds nothing', async () => {
  const { document, sandbox } = newHub();
  const input = document.createElement('input'); input._id = 'todo-add-input'; input.value = 'Eggs';
  document.body.appendChild(input);
  vm.runInContext("hubData = { todo_source: 'icloud', reminder_lists: [{ id: 'caldav:g', name: 'G' }] };"
    + " todoState.source = 'icloud';", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const adding = sandbox.addReminder();
  sandbox.addReminder();
  await flush();
  assert.equal(net.pending.filter((p) => p.url === '/api/reminders/add').length, 1);
  const post = net.take(/\/api\/reminders\/add/);
  sandbox.fetch = async () => { throw new Error('offline in test'); };
  post.resolve(okResp({ id: 'caldav:g/1' }));
  await adding;
  assert.equal(input.value, '');
});

// ---- idle return covers every modal + the gear popover (frontend audit) ----
//
// The idle auto-return only ran with a full-screen overlay open, so an event
// card opened from the home feed, or the gear popover, left open on the wall
// never closed, and wallBusy() counted them as busy forever: the deploy
// auto-reload never happened.

function idleWall() {
  const h = newHub();
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) =>
    h.document.getElementById(id).classList.add('hidden'));
  h.sandbox.noteInteraction(0);
  h.timers = captureTimers(h.sandbox);
  vm.runInContext("evIndex.e1 = { id: 'e1', title: 'Dentist', all_day: false,"
    + " start_ts: '2026-08-14T09:00:00', end_ts: '2026-08-14T10:00:00' };", h.sandbox);
  return h;
}

test('idle return: an event card opened from the home wall (no overlay) closes on idle', () => {
  const { document, sandbox, timers } = idleWall();
  sandbox.openEventDetail('e1');
  assert.ok(!document.getElementById('ev-modal').classList.contains('hidden'), 'card is up');
  assert.ok(sandbox.wallBusy(), 'the open card holds off a deploy reload');
  const idle = nextTimer(timers, sandbox.idleReturnMs(null));
  assert.ok(idle, 'the idle return is armed with no overlay open');
  idle.done = true; idle.fn();
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'), 'the card closed');
  assert.ok(!sandbox.wallBusy(), 'nothing left open, so the deploy reload can proceed');
});

test('idle return: a touch while only an event card is open re-arms the timer', () => {
  const { sandbox, timers, fire } = idleWall();
  sandbox.openEventDetail('e1');
  const first = nextTimer(timers, sandbox.idleReturnMs(null));
  fire('pointerdown');
  assert.ok(first.done, 'the old countdown was cleared');
  assert.ok(nextTimer(timers, sandbox.idleReturnMs(null)), 'and a fresh one armed');
});

test('idle return: a timer outliving a hand-closed card does nothing (no scroll yank)', () => {
  const { sandbox, timers } = idleWall();
  sandbox.openEventDetail('e1');
  const idle = nextTimer(timers, sandbox.idleReturnMs(null));
  sandbox.closeEventDetail();                     // closed by hand
  sandbox.scrollCalls.length = 0;
  if (!idle.done) { idle.done = true; idle.fn(); }
  assert.equal(sandbox.scrollCalls.length, 0,
    'nothing was open, so the return home must not scroll the page to the top');
});

test('idle return: closing a home event card on idle keeps the page scroll', () => {
  // Only a full-screen overlay coming home scrolls to the top. A phone
  // scrolled down its Calendar tab keeps its place when a card closes.
  const { document, sandbox, timers } = idleWall();
  sandbox.openEventDetail('e1');
  sandbox.scrollCalls.length = 0;
  const idle = nextTimer(timers, sandbox.idleReturnMs(null));
  idle.done = true; idle.fn();
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'), 'card closed');
  assert.equal(sandbox.scrollCalls.length, 0, 'no scroll-to-top without an overlay');
});

test('idle return OFF still leaves a hand-opened card alone', () => {
  const { document, sandbox, timers } = idleWall();
  document.documentElement.setAttribute('data-idle-return', 'off');
  sandbox.openEventDetail('e1');
  assert.ok(!nextTimer(timers, sandbox.idleReturnMs(null)), 'an opted-out device arms nothing');
});

// ---- keyboard + dialog semantics (frontend audit) ----

function keyTarget(node) {
  let clicks = 0;
  node.click = () => { clicks++; };
  node.matches = (sel) => sel.split(',').some((s) => selectorMatches(node, s));
  node.tagName = node.tagName || node._tag.toUpperCase();
  return { node, clicks: () => clicks };
}

function keyEvent(key, target) {
  let prevented = false;
  return { ev: { key, target, preventDefault: () => { prevented = true; } }, prevented: () => prevented };
}

test('calendar rows and day cells are buttons to assistive tech, reachable by Tab', () => {
  const { sandbox } = newHub();
  const ev = { id: 'e1', title: 'Dentist', all_day: false, start_ts: '2026-08-14T09:00:00',
    end_ts: '2026-08-14T10:00:00' };
  const allDay = { id: 'e2', title: 'Fair', all_day: true, start_ts: '2026-08-14', end_ts: '2026-08-15' };
  for (const html of [sandbox.agendaHtml([ev], '2026-08-14', '', 1), sandbox.agendaHtml([allDay], '2026-08-14', '', 1)]) {
    assert.match(html, /role="button"[^>]*tabindex="0"|tabindex="0"[^>]*role="button"/);
  }
  const month = sandbox.monthHtml(2026, 8, [ev, allDay], '2026-08-14', null);
  const cells = month.match(/<div class="mg-day[^>]*>/g);
  assert.ok(cells.length >= 28);
  cells.forEach((c) => assert.match(c, /role="button"/, 'every day cell is a button'));
  assert.match(month, /class="mg-ev[^"]*"[^>]*role="button"/);
  assert.match(month, /class="mg-bar[^"]*"[^>]*role="button"/);
});

test('Enter and Space activate a focused calendar row or day cell', () => {
  const { sandbox, fire } = newHub();
  const holder = new QueryNode('div', {});
  holder.innerHTML = sandbox.agendaHtml([{ id: 'e1', title: 'Dentist', all_day: false,
    start_ts: '2026-08-14T09:00:00', end_ts: '2026-08-14T10:00:00' }], '2026-08-14', '', 1);
  const row = keyTarget(holder.querySelector('.cal-ev'));
  const enter = keyEvent('Enter', row.node);
  fire('keydown', enter.ev);
  assert.equal(row.clicks(), 1, 'Enter activates the row like a tap');
  const space = keyEvent(' ', row.node);
  fire('keydown', space.ev);
  assert.equal(row.clicks(), 1, 'Space waits for keyup, like a native button');
  assert.ok(space.prevented(), 'and Space does not scroll the page');
  fire('keyup', keyEvent(' ', row.node).ev);
  assert.equal(row.clicks(), 2, 'Space activates on keyup');
  // Space pressed on the row but released elsewhere (focus moved) does nothing
  fire('keydown', keyEvent(' ', row.node).ev);
  fire('keyup', keyEvent(' ', { tagName: 'BUTTON' }).ev);
  assert.equal(row.clicks(), 2, 'a keyup somewhere else is not a click');
  const day = keyTarget(new QueryNode('div', { class: 'mg-day', 'data-date': '2026-08-14', tabindex: '0' }));
  fire('keydown', keyEvent('Enter', day.node).ev);
  fire('keyup', keyEvent('Enter', day.node).ev);
  assert.equal(day.clicks(), 1, 'a month day cell opens on Enter');
  fire('keydown', keyEvent('a', row.node).ev);
  assert.equal(row.clicks(), 2, 'other keys do nothing');
  const btn = keyTarget(new QueryNode('button', { class: 'mg-more', 'data-eid': 'x' }));
  fire('keydown', keyEvent('Enter', btn.node).ev);
  fire('keydown', keyEvent(' ', btn.node).ev);
  fire('keyup', keyEvent(' ', btn.node).ev);
  assert.equal(btn.clicks(), 0, 'a real button is left to the browser (no double activation)');
  const more = keyTarget(new QueryNode('span', { class: 'mg-more', 'data-date': '2026-08-14', tabindex: '0' }));
  fire('keydown', keyEvent('Enter', more.node).ev);
  assert.equal(more.clicks(), 1, 'a "+N more" chip opens on Enter');
});

test('Escape closes the topmost dialog first, then the next', () => {
  const { document, sandbox, fire } = idleWall();
  sandbox.openOverlay('chores');
  document.getElementById('chore-modal').classList.remove('hidden');
  document.getElementById('confirm-modal').classList.remove('hidden');
  fire('keydown', { key: 'Escape', target: document.body });
  assert.ok(document.getElementById('confirm-modal').classList.contains('hidden'), 'confirm closes first');
  assert.ok(!document.getElementById('chore-modal').classList.contains('hidden'), 'editor stays');
  fire('keydown', { key: 'Escape', target: document.body });
  assert.ok(document.getElementById('chore-modal').classList.contains('hidden'), 'then the editor');
  assert.ok(document.getElementById('overlay').classList.contains('open'), 'overlay still up');
  fire('keydown', { key: 'Escape', target: document.body });
  assert.ok(!document.getElementById('overlay').classList.contains('open'), 'then the overlay');
});

test('Escape closes an event card opened from the home wall', () => {
  const { document, sandbox, fire } = idleWall();
  sandbox.openEventDetail('e1');
  fire('keydown', { key: 'Escape', target: document.body });
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
});

test('opening a dialog moves focus into it; closing returns focus to what opened it', () => {
  const { document, sandbox } = idleWall();
  document.getElementById('ev-modal').appendChild(document.getElementById('ev-card'));
  const row = document.createElement('div');
  let restored = 0;
  row.focus = () => { restored++; document.activeElement = row; };
  document.activeElement = row;                   // the row that was tapped / Entered
  sandbox.openEventDetail('e1');
  const close = document.getElementById('ev-card').querySelector('.ev-close');
  assert.equal(document.activeElement, close, 'focus lands on the card close button');
  sandbox.closeEventDetail();
  assert.equal(restored, 1, 'focus goes back to the row');
  assert.equal(document.activeElement, row);

  // index.html nests the home button inside #overlay; mirror that nesting
  document.getElementById('overlay').appendChild(document.getElementById('overlay-home'));
  const expand = document.createElement('button');
  document.activeElement = expand;
  sandbox.openOverlay('chores');
  assert.equal(document.activeElement, document.getElementById('overlay-home'),
    'a full-screen overlay focuses its home button');
  sandbox.closeOverlay();
  assert.equal(document.activeElement, expand, 'and closing returns focus to the expand button');
});

test('closing a dialog never re-focuses a text field (no keyboard pops up after an idle close)', () => {
  const { document, sandbox } = idleWall();
  document.getElementById('ev-modal').appendChild(document.getElementById('ev-card'));
  const field = document.createElement('input');
  document.activeElement = field;
  sandbox.openEventDetail('e1');
  sandbox.closeEventDetail();
  assert.notEqual(document.activeElement, field);
});

// ---- review follow-ups: the remaining branches of the fixes above ----

test('chores day browser: two loads of the SAME day, the older reply is dropped', async () => {
  // The day check alone can't catch this: both replies are for the day on
  // screen, only the request number tells the pre-tap one apart.
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  ctx.read('choreState.day = "2026-08-13";');
  const net = deferredFetch();
  ctx.sandbox.fetch = net.fetch;
  const older = ctx.sandbox.renderChoresFull();
  const newer = ctx.sandbox.renderChoresFull();
  const [a, b] = [net.take(/date=2026-08-13/), net.take(/date=2026-08-13/)];
  b.resolve(okResp({ date: '2026-08-13', people: OTHER_DAY_PEOPLE, away_ok: true }));
  await newer;
  a.resolve(okResp({ date: '2026-08-13', people: SAMPLE_PEOPLE, away_ok: true }));
  await older;
  assert.match(ctx.choresFull.innerHTML, /Mow lawn/);
  assert.doesNotMatch(ctx.choresFull.innerHTML, /Feed cat/, 'the older reply never paints');
});

test('renderTodosFull: an older load FAILING after a newer success shows no error', async () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div'); host._id = 'todos-full'; document.body.appendChild(host);
  vm.runInContext("hubData = { todo_source: 'local' }; openView = 'todos';"
    + " todoState.data = { buckets: { now: [], soon: [], later: [] }, recent_done: [] };", sandbox);
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const older = sandbox.renderTodosFull();
  const newer = sandbox.renderTodosFull();
  const [a, b] = [net.take(/\/api\/todos/), net.take(/\/api\/todos/)];
  b.resolve(okResp({ buckets: { now: [{ id: 1, title: 'Fresh', bucket: 'now', done_at: null }],
    soon: [], later: [] }, recent_done: [] }));
  await newer;
  a.reject(new Error('timed out'));
  await older;
  assert.equal(document.getElementById('toast'), null, 'no "couldn\u2019t refresh" toast');
  assert.match(host.innerHTML, /Fresh/);
});

test('laundry: a stale poll FAILURE does not count toward blanking a good card', async () => {
  const { sandbox } = newHub();
  const net = deferredFetch();
  sandbox.fetch = net.fetch;
  const older = sandbox.fetchLaundry();
  const newer = sandbox.fetchLaundry();
  const [a, b] = [net.take(/laundry/), net.take(/laundry/)];
  b.resolve(okResp({ available: true, machines: [] }));
  await newer;
  a.reject(new Error('timed out'));
  await older;
  assert.equal(vm.runInContext('laundryFails', sandbox), 0);
});

test('stacked dialogs hand focus back layer by layer (overlay, editor, confirm)', async () => {
  const { document, sandbox } = idleWall();
  const card = document.getElementById('chore-card');
  document.getElementById('chore-modal').appendChild(card);
  card.innerHTML = '<button class="chore-close" type="button">x</button>';
  const confirmCard = document.getElementById('confirm-card');
  document.getElementById('confirm-modal').appendChild(confirmCard);
  confirmCard.innerHTML = '<button class="confirm-cancel" data-confirm-cancel="1">Cancel</button>';
  sandbox.openOverlay('chores');
  const trigger = document.createElement('button');
  document.activeElement = trigger;               // the "+ Add person" row
  sandbox.openPersonEditor({ mode: 'add' });
  const close = card.querySelector('.chore-close');
  assert.equal(document.activeElement, close, 'focus in the editor');
  sandbox.openDeleteConfirm(10);
  assert.equal(document.activeElement, confirmCard.querySelector('[data-confirm-cancel]'),
    'the confirm focuses Cancel, the safe choice');
  sandbox.closeDeleteConfirm();
  assert.equal(document.activeElement, close, 'closing the confirm returns to the editor');
  sandbox.closeChoreEditor();
  assert.equal(document.activeElement, trigger, 'closing the editor returns to what opened it');
});

test('closing a dialog leaves focus alone once the user has moved it elsewhere', () => {
  const { document, sandbox } = idleWall();
  document.getElementById('ev-modal').appendChild(document.getElementById('ev-card'));
  const row = document.createElement('div');
  document.activeElement = row;
  sandbox.openEventDetail('e1');
  const elsewhere = document.createElement('button');
  document.activeElement = elsewhere;             // focus left the card already
  sandbox.closeEventDetail();
  assert.equal(document.activeElement, elsewhere, 'focus is not pulled back');
});

test('idle return: the editor and the delete confirm arm the timer, a bare-wall touch does not', () => {
  const { document, sandbox, timers, fire } = idleWall();
  fire('pointerdown');
  assert.ok(!nextTimer(timers, sandbox.idleReturnMs(null)), 'nothing open: no countdown');
  sandbox.openPersonEditor({ mode: 'add' });
  assert.ok(nextTimer(timers, sandbox.idleReturnMs(null)), 'the editor arms it');
  sandbox.closeChoreEditor();
  sandbox.openDeleteConfirm(10);
  assert.ok(nextTimer(timers, sandbox.idleReturnMs(null)), 'the delete confirm arms it');
});

test('Enter on a real calendar row opens its event card (end to end, no stubbed handler)', () => {
  const { document, sandbox, fire } = idleWall();
  const holder = new QueryNode('div', {});
  holder.innerHTML = sandbox.agendaHtml([{ id: 'e1', title: 'Dentist', all_day: false,
    start_ts: '2026-08-14T09:00:00', end_ts: '2026-08-14T10:00:00' }], '2026-08-14', '', 1);
  const row = holder.querySelector('.cal-ev');
  row.closest = (sel) => (selectorMatches(row, sel) ? row : null);
  row.matches = (sel) => sel.split(',').some((x) => selectorMatches(row, x));
  // click() dispatches to the real delegated click handlers, as a browser would
  row.click = () => fire('click', { target: row });
  fire('keydown', { key: 'Enter', target: row, preventDefault() {} });
  assert.ok(!document.getElementById('ev-modal').classList.contains('hidden'), 'the card opened');
  assert.match(document.getElementById('ev-card').innerHTML, /Dentist/);
});

/* review 2026-09-22: a chore whose owner was deleted or turned off appeared on
   no card, so it could not be found or fixed from the wall */
test('chores edit mode lists chores nobody can do, and Reassign opens that chore', async () => {
  const admin = {
    people: [
      { id: 1, name: 'Sam Rivera', color: '#5BC9F0', active: 1 },
      { id: 2, name: 'Alex Kim', color: '#8AE0AD', active: 0 },
    ],
    chores: [
      { id: 10, title: 'Feed cat', icon: '🐈', schedule_kind: 'daily', days_mask: 0, active: 1,
        assign_kind: 'fixed', fixed_person_id: 1, rotation_order: [] },
      { id: 11, title: 'Walk dog', icon: '', schedule_kind: 'daily', days_mask: 0, active: 1,
        assign_kind: 'fixed', fixed_person_id: 2, rotation_order: [] },
    ],
  };
  const ctx = mountChoresFull(SAMPLE_PEOPLE, admin);
  await enterEditWithPeople(ctx);
  const html = ctx.choresFull.innerHTML;
  assert.match(html, /No one to do these/);
  assert.match(html, /Walk dog/);
  // the "No one to do these" block alone (the "Every chore" list after it
  // names every chore, assigned or not)
  assert.match(html, /class="padmin padmin-unassigned page-glass"/);
  const start = html.indexOf('padmin-unassigned');
  const unassigned = html.slice(start, html.indexOf('class="padmin', start + 1));
  assert.ok(!/Feed cat/.test(unassigned), 'an assigned chore is not listed');
  assert.match(html, /class="padmin allch page-glass"[\s\S]*Feed cat[\s\S]*Walk dog/, 'every chore is in the full list');
  ctx.tap('[data-edit-chore="11"]');
  await flush();                       // openChoreEditor awaits /api/admin/state
  assert.ok(!ctx.document.getElementById('chore-modal').classList.contains('hidden'),
    'the chore editor opened');
  assert.match(ctx.document.getElementById('chore-editor').querySelector('.f-title').value || '',
    /Walk dog/, 'for the chore that was tapped');
  // after a save the list is re-read, so a reassigned chore leaves it
  admin.chores[1].fixed_person_id = 1;
  await ctx.read('refreshChoresAfterEdit()');
  await flush();
  await flush();
  assert.doesNotMatch(ctx.choresFull.innerHTML, /No one to do these/, 'the reassigned chore left the list');
});

test('choreRowHtml: a locked (finished, then taken off the plan) row is shown done and not tappable', () => {
  const { sandbox } = newHub();
  const html = sandbox.choreRowHtml({ id: 7, title: 'Dishes', done: true, locked: true }, 'Ana');
  assert.match(html, /class="chore-row done locked"/);
  assert.doesNotMatch(html, /data-chore=/, 'no toggle on a locked row');
  // edit mode still opens the editor for it
  assert.match(sandbox.choreRowHtml({ id: 7, title: 'Dishes', done: true, locked: true }, 'Ana', { editing: true }),
    /data-edit-chore="7"/);
});

// ---- one save at a time (audit): a double tap on Save used to POST twice
// and create two chores / two people. The OSK Done key clicks the same
// button, so the guard lives on the button itself.

test('chore editor: a double tap on Save sends ONE create and disables the button until it settles', async () => {
  const { document, adminChoreCalls, tap } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');
  await flush();
  const host = document.getElementById('chore-editor');
  host.querySelector('.f-title').value = 'Water plants';
  host.querySelector('.f-person').value = '1';
  const save = host.querySelector('[data-submit]');
  save.onclick();
  assert.equal(save.disabled, true, 'Save is disabled while the write is in flight');
  save.onclick();                      // the second tap of a double tap
  await flush();
  assert.equal(adminChoreCalls.filter((c) => c.method === 'POST').length, 1, 'exactly one create');
});

test('chore editor: a FAILED save re-enables Save so the user can try again', async () => {
  const { document, sandbox, tap } = mountChoresFull(SAMPLE_PEOPLE);
  let posts = 0;
  sandbox.fetch = async (url) => {
    if (url === '/api/admin/state') return okResp({ people: SAMPLE_ADMIN.people, chores: SAMPLE_ADMIN.chores });
    if (url === '/api/admin/chores') { posts += 1; return failResp(500, 'Disk full (test)'); }
    throw new Error('offline in test');
  };
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');
  await flush();
  const host = document.getElementById('chore-editor');
  host.querySelector('.f-title').value = 'Water plants';
  host.querySelector('.f-person').value = '1';
  const save = host.querySelector('[data-submit]');
  save.onclick();
  await flush();
  assert.equal(save.disabled, false, 'Save is usable again after a failure');
  save.onclick();
  await flush();
  assert.equal(posts, 2, 'the retry went out');
});

test('person editor: a double tap on Save sends ONE create; a failure re-enables it', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  await enterEditWithPeople(ctx);
  ctx.tap('[data-padd="1"]');
  const editor = ctx.registry['chore-editor'];
  editor.querySelector('[data-pname]').value = 'Jordan';
  const save = editor.querySelector('[data-psubmit]');
  let posts = 0;
  ctx.sandbox.fetch = async (url) => {
    if (url === '/api/admin/people') { posts += 1; return failResp(500, 'Disk full (test)'); }
    throw new Error('offline in test');
  };
  save.onclick();
  assert.equal(save.disabled, true, 'Save is disabled while the write is in flight');
  save.onclick();
  await flush();
  assert.equal(posts, 1, 'the second tap did not send a second create');
  assert.equal(save.disabled, false, 'the failure re-enabled Save');
  save.onclick();
  await flush();
  assert.equal(posts, 2, 'the retry went out');
});

// ---- a chore tap writes to the day that is SHOWN (audit). The All chores
// overlay paints choreState.day, but toggleChore sent data_date, which a
// poll moves at midnight while the overlay still shows yesterday's rows.

test('choreRowHtml: a tappable row carries the day it was drawn for', () => {
  const { sandbox } = newHub();
  const html = sandbox.choreRowHtml({ id: 7, title: 'Dishes', done: false }, 'Ana', { day: '2026-09-21' });
  assert.match(html, /data-chore="7" data-date="2026-09-21"/);
});

// Same-day control, not coverage of the midnight fix: the row's day and
// data_date agree here, so this only pins that a normal tap still writes, with
// a date. The stale-day case is the repaint test below.
test('chores overlay: a normal same-day tap still writes, with the date', async () => {
  const { completeCalls, tap } = mountChoresFull(SAMPLE_PEOPLE);
  tap('[data-chore="10"]');
  await flush();
  assert.equal(completeCalls.length, 1);
  assert.equal(JSON.parse(completeCalls[0].opts.body).date, '2026-08-14');
});

test('chores overlay: a tap on a day that is no longer today repaints instead of writing', async () => {
  const { completeCalls, tap, read, choresFull, document } = mountChoresFull(SAMPLE_PEOPLE);
  // a poll crossed midnight while the overlay still shows the old day's rows
  read("data_date = '2026-08-15';");
  tap('[data-chore="10"]');
  await flush();
  assert.equal(completeCalls.length, 0, 'nothing was written to either day');
  assert.match(document.getElementById('toast').textContent, /day has ended/);
  await flush();
  assert.doesNotMatch(choresFull.innerHTML, /data-chore="10"/,
    'the old day repainted as look-only rows');
});

// Same-day control too: the drawn day equals data_date, so this only pins that
// toggleChore passes its date through to the write.
test('home wall: toggleChore passes its date through to the write (same day)', async () => {
  const { sandbox } = newHub();
  const seen = [];
  sandbox.attemptToggle = async (id, done, date) => { seen.push(date); return true; };
  vm.runInContext("data_date = '2026-09-21';", sandbox);
  await sandbox.toggleChore(42, false, '2026-09-21');
  assert.deepEqual(seen, ['2026-09-21']);
});

// ---- open overlays refresh on the poll beat while nobody is using them
// (audit): the full calendar and All chores views fetched only on open.

function idleOverlayHub() {
  const ctx = newHub();
  const calls = { cal: 0, calPaint: 0, chores: [] };
  ctx.sandbox.fetchCalWindow = async () => { calls.cal += 1; };
  ctx.sandbox.renderCalFull = () => { calls.calPaint += 1; };
  ctx.sandbox.renderChoresFull = (people) => { calls.chores.push(people); };
  ctx.document.body.dataset.conn = 'up';
  vm.runInContext("data_date = '2026-09-22'; lastInteraction = 0;", ctx.sandbox);
  return { ...ctx, calls };
}

test('refreshIdleOverlay: an open calendar refetches and repaints', async () => {
  const { sandbox, calls } = idleOverlayHub();
  vm.runInContext("openView = 'calendar';", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-22');
  assert.equal(calls.cal, 1, 'fetched the calendar window');
  assert.equal(calls.calPaint, 1, 'and repainted it');
});

test('refreshIdleOverlay: an open All chores view repaints, and follows midnight when it showed today', async () => {
  const { sandbox, calls } = idleOverlayHub();
  vm.runInContext("openView = 'chores'; choreState.day = '2026-09-21'; choreState.editing = false;"
    + " hubData = { people: [] };", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-21');   // the poll moved 09-21 -> 09-22
  assert.equal(vm.runInContext('choreState.day', sandbox), '2026-09-22', 'moved on to the new today');
  assert.equal(calls.chores.length, 1, 'repainted');
  assert.equal(calls.chores[0], vm.runInContext('hubData.people', sandbox), 'from the fresh hub payload');
});

test('refreshIdleOverlay: a chores view paged to another day stays on that day', async () => {
  const { sandbox, calls } = idleOverlayHub();
  vm.runInContext("openView = 'chores'; choreState.day = '2026-09-19'; choreState.editing = false;", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-22');
  assert.equal(vm.runInContext('choreState.day', sandbox), '2026-09-19');
  assert.equal(calls.chores.length, 1);
  assert.equal(calls.chores[0], null, 'a past day is fetched, not painted from today');
});

test('refreshIdleOverlay: a calendar repaint keeps the month paged to, the day drilled into, and the scroll', async () => {
  // Real fetchCalWindow + renderCalFull (not the stubs above): the beat must
  // not snap a family member's paged view back to today or to the top.
  const { document, sandbox } = newHub();
  await flush();   // let the load-time poll settle first
  const panel = document.createElement('div');
  panel.className = 'overlay-panel';          // the overlay's scroll container
  const host = document.createElement('div');
  host._id = 'cal-full';
  panel.appendChild(host);
  document.body.appendChild(panel);
  document.body.dataset.conn = 'up';
  let fetches = 0;
  sandbox.fetch = async () => {
    fetches += 1;
    return { ok: true, status: 200, json: async () => ({
      status: { ok: true },
      window: { from: '2026-08-08', to: '2027-10-27' },
      events: [{ id: 'e1', title: 'Dentist', calendar_id: 'c', all_day: 1,
        start_ts: '2026-11-05', end_ts: '2026-11-06' }] }) };
  };
  vm.runInContext("data_date = '2026-09-22'; lastInteraction = 0; openView = 'calendar';"
    + " calState.mode = 'month'; calState.y = 2026; calState.m = 11;"
    + " calState.weekStart = '2026-09-22'; calState.day = '2026-09-22';", sandbox);
  panel.scrollTop = 640;
  // the beat after midnight (the poll moved 09-21 -> 09-22): still stays put
  await sandbox.refreshIdleOverlay('2026-09-21');
  assert.equal(fetches, 1, 'the window was refetched');
  assert.deepEqual([vm.runInContext('calState.mode', sandbox), vm.runInContext('calState.y', sandbox),
    vm.runInContext('calState.m', sandbox)], ['month', 2026, 11], 'still on the month paged to');
  assert.match(host.innerHTML, /November 2026/, 'repainted on that month');
  assert.match(host.innerHTML, /Dentist/, 'with the fresh events');
  assert.equal(panel.scrollTop, 640, 'scroll kept');
  assert.equal(document.getElementById('cal-full'), host, 'the scroll container was not rebuilt');

  vm.runInContext("calState.mode = 'day'; calState.day = '2026-11-05';", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-22');
  assert.equal(vm.runInContext('calState.mode', sandbox), 'day', 'still drilled into the day');
  assert.equal(vm.runInContext('calState.day', sandbox), '2026-11-05', 'the same day');
  assert.match(host.innerHTML, /data-pane-day="2026-11-05"/, 'the day is still open beside the month');
  assert.match(host.innerHTML, /class="cal-nav-title">November 2026</);
  assert.match(host.innerHTML, /Dentist/);
  assert.equal(panel.scrollTop, 640);
});

test('refreshIdleOverlay: leaves the view alone mid-use (edit mode, a recent tap, or offline)', async () => {
  const { sandbox, calls, document } = idleOverlayHub();
  vm.runInContext("openView = 'chores'; choreState.day = '2026-09-22'; choreState.editing = true;", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-22');
  vm.runInContext("choreState.editing = false; lastInteraction = Date.now();", sandbox);
  await sandbox.refreshIdleOverlay('2026-09-22');
  vm.runInContext("lastInteraction = 0; openView = 'calendar';", sandbox);
  document.body.dataset.conn = 'down';
  await sandbox.refreshIdleOverlay('2026-09-22');
  assert.equal(calls.chores.length, 0, 'no chores repaint while editing or just tapped');
  assert.equal(calls.cal, 0, 'no calendar refetch while offline');
});

test('applyHouseTheme hands the house default to theme.js to cache for the next first paint', () => {
  const { sandbox } = newHub();
  const seen = [];
  sandbox.rememberHouseTheme = (t) => { seen.push(t); };
  const theme = { season: 'on' };   // season only: stampSeason is typeof-guarded here
  sandbox.applyHouseTheme(theme);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], theme);
});

test('applyHouseTheme still works where theme.js never loaded (no rememberHouseTheme)', () => {
  const { sandbox } = newHub();
  assert.doesNotThrow(() => sandbox.applyHouseTheme({ season: 'on' }));
});

// ---- camera probes (audit): the 30s probe downloaded a whole snapshot and
// never read or cancelled the body, and its abort timer was cleared once the
// headers arrived. probeOk reads .ok, cancels the body, and keeps the timer
// armed until that is done.

function probeResponse(ok, cancel) {
  return { ok, body: { cancel } };
}

test('camera probe: cancels the snapshot body after reading .ok', async () => {
  const { sandbox } = hubWithTiles([CAM1]);
  let cancelled = 0;
  let fetched = 0;
  // (the load-time poll().then(probeCamera) may also land here: count both)
  sandbox.fetch = async () => { fetched += 1; return probeResponse(true, async () => { cancelled += 1; }); };
  await sandbox.probeCamera();
  await flush();
  assert.ok(fetched >= 1);
  assert.equal(cancelled, fetched, 'every probe body was cancelled, not left downloading');
});

test('camera HD probe: cancels the snapshot body too', async () => {
  const { sandbox } = newHub();
  const timers = captureTimers(sandbox);
  let cancelled = 0;
  sandbox.fetch = async () => probeResponse(true, async () => { cancelled += 1; });
  vm.runInContext(`links = { cameras: [${JSON.stringify(HD_CAM)}] };`, sandbox);
  sandbox.openOverlay('camera:drive');
  const first = nextTimer(timers, 0);
  first.done = true;
  await first.fn();
  assert.equal(cancelled, 1);
});

test('camera probe: the abort timer stays armed until the body is dealt with', async () => {
  const { sandbox } = hubWithTiles([CAM1]);
  const timers = captureTimers(sandbox);
  sandbox.AbortController = AbortController;
  const pending = [];
  sandbox.fetch = async () => probeResponse(true, () => new Promise((r) => { pending.push(r); }));
  const done = sandbox.probeCamera();
  await flush();
  const aborts = timers.filter((t) => t.ms === 12000);
  assert.ok(aborts.length >= 1, 'an abort timer was armed');
  assert.ok(pending.length >= 1, 'the probe reached the body cancel');
  assert.ok(aborts.every((t) => !t.done), 'still armed while the body is being cancelled');
  pending.forEach((r) => r());
  await done;
  await flush();
  assert.ok(aborts.every((t) => t.done), 'cleared once the probe is fully over');
});

test('camera probe: a probe answer with no body (older engine) still reads .ok', async () => {
  const { document, sandbox } = hubWithTiles([CAM1]);
  sandbox.fetch = async () => ({ ok: true });
  await sandbox.probeCamera();
  const tile = document.querySelector('.tile-camera[data-cam="cam1"]');
  assert.ok(!tile.classList.contains('is-offline'), 'the camera reads live');
});

test('camera probe: a src with a quote in it never builds a broken selector', async () => {
  // cam.src comes from config; it went raw into a querySelector string
  const odd = { ...CAM1, src: 'front"yard' };
  const { document, sandbox } = hubWithTiles([odd]);
  sandbox.fetch = async () => ({ ok: true });
  await assert.doesNotReject(sandbox.probeCamera());
  // and the probe found its tile: it goes live, not left on "offline"
  const tiles = document.querySelectorAll('.tile-camera');
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].dataset.cam, 'front"yard', 'the attribute decodes back to the src');
  assert.ok(!tiles[0].classList.contains('is-offline'), 'the camera reads live');
  assert.ok(!tiles[0].querySelector('.tile-live').classList.contains('hidden'), 'LIVE shows');
});

// ---- one broken render step must not take the wall "offline" (audit): all
// the render steps shared the fetch's try/catch, so one throw marked the hub
// offline and skipped every step after it.

test('poll: a render step that throws is logged, the rest still render, and the wall stays live', async () => {
  const { document, sandbox } = newHub();
  await flush();   // let the load-time poll settle first
  sandbox.fetch = async () => ({ ok: true, status: 200,
    json: async () => ({ date: '2026-09-22', links: {}, people: [] }) });
  const errors = [];
  sandbox.console = { ...console, error: (...a) => { errors.push(a); } };
  const ran = [];
  sandbox.renderCalendar = () => { ran.push('cal'); throw new Error('bad event'); };
  sandbox.renderPeople = () => { ran.push('people'); };
  sandbox.renderTodoSlot = () => { ran.push('todos'); };
  sandbox.renderBackup = () => { ran.push('backup'); };
  await sandbox.poll();
  assert.deepEqual([...ran], ['cal', 'people', 'todos', 'backup'], 'every later step still ran');
  assert.equal(document.body.dataset.conn, 'up', 'a render bug is not an outage');
  assert.equal(document.getElementById('conn-word').textContent, 'live · 1 panel failed',
    'live, but the failed panel is visible, not only in the console');
  assert.equal(errors.length, 1, 'the broken step was logged');
  assert.match(String(errors[0][0]), /renderCalendar|calendar/);
});

test('poll: the failed-panel note counts the latest render and clears when it draws again', async () => {
  const { document, sandbox } = newHub();
  await flush();
  sandbox.fetch = async () => ({ ok: true, status: 200,
    json: async () => ({ date: '2026-09-22', links: {}, people: [] }) });
  sandbox.console = { ...console, error: () => {} };
  const word = () => document.getElementById('conn-word').textContent;
  let calBroken = true;
  let peopleBroken = true;
  sandbox.renderCalendar = () => { if (calBroken) throw new Error('bad event'); };
  sandbox.renderPeople = () => { if (peopleBroken) throw new Error('bad person'); };
  sandbox.renderTodoSlot = () => {};
  sandbox.renderBackup = () => {};
  await sandbox.poll();
  assert.equal(word(), 'live · 2 panels failed');
  assert.equal(document.body.dataset.render, 'partial', 'drives the warn colour');
  assert.equal(document.getElementById('conn-word').title,
    'Could not draw: Calendar, Chores. The rest of the wall is up to date.',
    'the tooltip names what failed in plain words, not code names');
  peopleBroken = false;
  await sandbox.poll();
  assert.equal(word(), 'live · 1 panel failed', 'a step that draws again stops counting');
  calBroken = false;
  await sandbox.poll();
  assert.equal(word(), 'live', 'all clear once every step draws');
  assert.equal(document.body.dataset.render, 'ok');
  assert.equal(document.getElementById('conn-word').title || '', '');
});

test('poll: a step that is not a panel is counted as a part, and named plainly', async () => {
  const { document, sandbox } = newHub();
  await flush();
  sandbox.fetch = async () => ({ ok: true, status: 200,
    json: async () => ({ date: '2026-09-22', links: {}, people: [] }) });
  sandbox.console = { ...console, error: () => {} };
  const el = () => document.getElementById('conn-word');
  let calBroken = false;
  sandbox.renderCalendar = () => { if (calBroken) throw new Error('bad event'); };
  sandbox.renderPeople = () => {};
  sandbox.renderTodoSlot = () => {};
  sandbox.renderBackup = () => {};
  sandbox.pruneEvIndex = () => { throw new Error('bad index'); };
  await sandbox.poll();
  assert.equal(el().textContent, 'live · 1 part failed', 'not called a panel');
  assert.equal(el().title, 'Could not draw: Event cleanup. The rest of the wall is up to date.');
  assert.doesNotMatch(el().title, /pruneEvIndex/);
  calBroken = true;
  await sandbox.poll();
  assert.equal(el().textContent, 'live · 1 panel, 1 part failed', 'panels and parts counted apart');
  assert.equal(el().title, 'Could not draw: Calendar, Event cleanup. The rest of the wall is up to date.');
});

test('poll: a failed step with no plain name is still counted, under its own name', () => {
  const { document, sandbox } = newHub();
  sandbox.console = { ...console, error: () => {} };
  const el = () => document.getElementById('conn-word');
  sandbox.renderStep('renderCalendar', () => { throw new Error('bad event'); });
  sandbox.renderStep('renderMystery', () => { throw new Error('new step, not named yet'); });
  sandbox.paintConnWord();
  assert.equal(el().textContent, 'live · 1 panel, 1 part failed',
    'the unnamed step counts (as a part), not dropped from the count');
  assert.equal(el().title, 'Could not draw: Calendar, renderMystery. The rest of the wall is up to date.',
    'named steps first in step order, then the unnamed one by its raw name');
  assert.equal(document.body.dataset.render, 'partial');
  sandbox.renderStep('renderMystery', () => {});
  sandbox.renderStep('renderCalendar', () => {});
  sandbox.paintConnWord();
  assert.equal(el().textContent, 'live', 'clears once it draws again');
});

test('poll: every render step has a plain name, and every name is a step', () => {
  const { sandbox } = newHub();
  const steps = [...(hubSrc + farSrc).matchAll(/renderStep\('(\w+)'/g)].map((m) => m[1]);
  assert.ok(steps.length >= 10, 'found the render steps');
  const named = vm.runInContext('Object.keys(RENDER_STEPS)', sandbox);
  // a step may run from two places (an answer, and a failed one)
  assert.deepEqual([...new Set(steps)].sort(), [...named].sort(),
    'a step missing here would never show in the header count');
});

test('poll: a failed fetch still marks the wall offline and clears the failed-part tooltip', async () => {
  const { document, sandbox } = newHub();
  await flush();
  sandbox.fetch = async () => ({ ok: true, status: 200,
    json: async () => ({ date: '2026-09-22', links: {}, people: [] }) });
  sandbox.console = { ...console, error: () => {} };
  sandbox.renderCalendar = () => { throw new Error('bad event'); };
  await sandbox.poll();
  assert.notEqual(document.getElementById('conn-word').title, '', 'a tooltip to clear');
  sandbox.fetch = async () => { throw new Error('down'); };
  await sandbox.poll();
  assert.equal(document.body.dataset.conn, 'down');
  assert.equal(document.getElementById('conn-word').textContent, 'offline');
  assert.equal(document.getElementById('conn-word').title, '',
    'offline says nothing about parts it could not draw');
});

// ---- a "fit" full-screen panel re-scales on resize (audit): it was scaled
// once on open, so rotating a phone or resizing a window left it wrong.

function openFitPanel() {
  const ctx = newHub();
  vm.runInContext("links = { panels: [{ id: 'wx', full: 'fit', url: '/wx', vw: 1024, vh: 600 }] };", ctx.sandbox);
  ctx.sandbox.openOverlay('panel:wx');
  const frame = ctx.document.getElementById('overlay-content').children[0];
  return { ...ctx, frame };
}

test('fit panel: resize and orientation change re-scale it while open', () => {
  const { sandbox, fire, frame } = openFitPanel();
  assert.equal(frame.style.transform, 'scale(1.25)');   // min(1280/1024, 800/600)
  sandbox.innerWidth = 2048; sandbox.innerHeight = 1200;
  fire('resize');
  assert.equal(frame.style.transform, 'scale(2)', 'resize re-scaled it');
  assert.equal(frame.style.left, '0px');
  sandbox.innerWidth = 512; sandbox.innerHeight = 900;
  fire('orientationchange');
  assert.equal(frame.style.transform, 'scale(0.5)', 'orientation change re-scaled it');
  assert.equal(frame.style.top, '300px', 'and re-centred it');
});

test('fit panel: closing the overlay drops its resize listeners', () => {
  const { sandbox, fire, frame, winListeners } = openFitPanel();
  const before = (winListeners.resize || []).length;
  sandbox.closeOverlay();
  assert.equal((winListeners.resize || []).length, before - 1, 'the resize listener is gone');
  sandbox.innerWidth = 2048; sandbox.innerHeight = 1200;
  fire('resize');
  fire('orientationchange');
  assert.equal(frame.style.transform, 'scale(1.25)', 'a closed panel is left alone');
});

test('fit panel: opening another view drops the old panel listener too', () => {
  const { sandbox, winListeners } = openFitPanel();
  const before = (winListeners.resize || []).length;
  sandbox.openOverlay('settings');
  assert.equal((winListeners.resize || []).length, before - 1);
});

// ---- a fast double tap on an iCloud reminder (audit) sent two opposite
// writes (complete, then reopen). Taps on a reminder are ignored while its
// write is out.

test('reminder: a second tap while the first write is out sends nothing', async () => {
  const posts = [];
  let answer;
  const { tap } = mountReminders({ surface: 'home', fetch: (url, opts) => {
    if (url === '/api/reminders/toggle') {
      posts.push(JSON.parse(opts.body));
      return new Promise((r) => { answer = r; });
    }
    return Promise.reject(new Error('offline in test'));
  } });
  const row = tap('[data-reminder]');
  tap('[data-reminder]');                      // the double tap
  assert.equal(posts.length, 1, 'one write, not two opposite ones');
  assert.ok(row.classList.contains('done'), 'the row keeps the first tap');
  answer(okResp({ id: 'caldav:g/1', completed: true }));
  await flush();
  tap('[data-reminder]');                      // once settled, taps work again
  assert.equal(posts.length, 2);
});

test('scheduledPoll hands refreshIdleOverlay the day from BEFORE the poll', async () => {
  const { sandbox } = newHub();
  vm.runInContext("data_date = '2026-09-21';", sandbox);
  sandbox.poll = async () => { vm.runInContext("data_date = '2026-09-22';", sandbox); };
  sandbox.refreshIdleTodosView = () => undefined;
  const seen = [];
  sandbox.refreshIdleOverlay = (before) => { seen.push(before); };
  sandbox.scheduledPoll();
  await flush();
  assert.deepEqual(seen, ['2026-09-21']);
});

// ---- Christmas: the snow and the photo's own lights ----
test('seasonSnowHtml: 64 far and 28 near flakes, the same every load, spans only', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonSnowHtml('back');
  const front = sandbox.seasonSnowHtml('front');
  assert.equal((back.match(/class="sn-flake"/g) || []).length, 64);
  assert.equal((front.match(/class="sn-flake"/g) || []).length, 28);
  assert.equal(back, sandbox.seasonSnowHtml('back'), 'seeded: every load gets the same snowfall');
  for (const [depth, html] of [['back', back], ['front', front]]) {
    assert.match(html, new RegExp(`^<span class="sn-snow ${depth}">`));
    assert.equal((html.match(/<span\b/g) || []).length, (html.match(/<\/span>/g) || []).length, `${depth}: balanced`);
    assert.doesNotMatch(html, /<div/, 'spans only: the same markup sits inside a <button> tile');
    const sizes = [...html.matchAll(/--s:([\d.]+)px/g)].map((m) => +m[1]);
    const [lo, hi] = depth === 'back' ? [2, 4.5] : [5, 9];
    assert.ok(sizes.every((s) => s >= lo && s <= hi), `${depth} flake sizes stay ${lo}-${hi}px: ${sizes}`);
    for (const m of html.matchAll(/--d:([\d.]+)s;--dl:-([\d.]+)s/g)) {
      assert.ok(+m[2] <= +m[1], 'a delay inside one fall: it is already snowing when the wall loads');
    }
  }
  const backSpeeds = [...back.matchAll(/--d:([\d.]+)s/g)].map((m) => +m[1]);
  const frontSpeeds = [...front.matchAll(/--d:([\d.]+)s/g)].map((m) => +m[1]);
  assert.ok(Math.min(...backSpeeds) > Math.max(...frontSpeeds), 'far flakes fall slower than every near one');
});

test('mountSeasonScene: snow in both layers, the lights box only over the cards', () => {
  const { document, sandbox } = newHub();
  const inserted = [];
  document.body.insertAdjacentHTML = (where, html) => inserted.push([where, html]);
  vm.runInContext('seasonMounted = false;', sandbox);
  sandbox.mountSeasonScene();
  const [photo, fx] = inserted;
  assert.match(photo[1], /<span class="sn-snow back">/);
  assert.match(fx[1], /<span class="sn-snow front">/);
  assert.doesNotMatch(photo[1], /sn-lights/, 'a glow behind the cards never showed on the wall');
  assert.equal((fx[1].match(/<span class="sn-lights"><\/span>/g) || []).length, 1);
  assert.doesNotMatch(sandbox.seasonSceneHtml(), /sn-lights/, 'a Settings tile holds still: no glows');
});

test('snParsePos reads keywords and percentages in either order', () => {
  const { sandbox } = newHub();
  const p = (v) => [...sandbox.snParsePos(v)];
  assert.deepEqual(p('center 55%'), [0.5, 0.55]);
  assert.deepEqual(p('65% 55%'), [0.65, 0.55]);
  assert.deepEqual(p('35% center'), [0.35, 0.5]);
  assert.deepEqual(p('top left'), [0, 0], 'a vertical keyword first is swapped');
  assert.deepEqual(p('right'), [1, 0.5], 'one value centers the other axis');
  assert.deepEqual(p('top'), [0.5, 0], 'a lone vertical keyword is the y');
  assert.deepEqual(p('bottom'), [0.5, 1]);
  assert.deepEqual(p(''), [0.5, 0.5]);
  assert.deepEqual(p(' center  40% '), [0.5, 0.4]);
});

test('snCoverMap matches CSS cover sizing and background-position', () => {
  const { sandbox } = newHub();
  // a 2560x1708 photo on a 1880x1000 wall: width fits, the height overflows
  const m = sandbox.snCoverMap(1880, 1000, 2560, 1708, 0.5, 0.55);
  assert.equal(m.dw, 1880);
  assert.ok(Math.abs(m.dh - 1708 * 1880 / 2560) < 1e-9);
  assert.equal(m.ox, 0);
  assert.ok(Math.abs(m.oy - (1000 - m.dh) * 0.55) < 1e-9);
  // a phone: the height fits, the sides are cut, the focal point decides where
  const ph = sandbox.snCoverMap(390, 844, 2560, 1708, 0.35, 0.5);
  assert.equal(ph.dh, 844);
  assert.ok(Math.abs(ph.ox - (390 - ph.dw) * 0.35) < 1e-9);
});

// a stage for placeSeasonLights: the lights box, both snow layers, the
// root's look tokens and a photo of a known size
function lightsStage(sandbox, document, opts = {}) {
  const made = [];
  const mk = (cls) => {
    const el = { className: cls, dataset: {}, style: { clipPath: '', cssText: '' }, children: [] };
    el.appendChild = (c) => { (c.children ? el.children.push(...(c.frag ? c.children : [c])) : el.children.push(c)); return c; };
    el.replaceChildren = () => { el.children = []; };
    return el;
  };
  // the lights box itself measures 0 (hidden at night): placement must use the photo layer
  const lights = mk('sn-lights');
  lights.clientWidth = 0;
  lights.clientHeight = 0;
  const farSnow = mk('sn-snow back');
  farSnow.closest = (sel) => (sel === '.season' ? {} : null);
  const nearSnow = mk('sn-snow front');
  nearSnow.closest = () => null;
  const paneSnow = mk('sn-snow pane');
  paneSnow.closest = (sel) => (sel === '.season' ? {} : null);
  paneSnow.style.left = ''; paneSnow.style.width = '';
  lights.children = [{ stale: true }];
  const photo = { clientWidth: opts.w || 1880, clientHeight: opts.h || 1000 };
  document.querySelector = (sel) => (sel === 'body > .season-fx .sn-lights' ? (opts.noLayer ? null : lights)
    : sel === 'body > .season' ? photo : null);
  document.querySelectorAll = (sel) => (sel.includes('.sn-snow') ? [farSnow, nearSnow, paneSnow] : []);
  document.createElement = (tag) => { const el = mk(''); made.push(el); return el; };
  document.createDocumentFragment = () => { const f = mk('frag'); f.frag = true; return f; };
  document.documentElement.setAttribute('data-look', opts.look);
  sandbox.getComputedStyle = () => ({
    getPropertyValue: (k) => ({ '--sn-scene': ` url("seasons/${opts.look}.webp")`, '--sn-pos': opts.pos || ' center 50%' })[k] || '',
  });
  sandbox.Image = class {
    set src(v) {
      this._src = v;
      setTimeout(() => {
        if (opts.fail) { if (this.onerror) this.onerror(); return; }
        this.naturalWidth = 2560; this.naturalHeight = opts.ih || 1600;
        if (this.onload) this.onload();
      }, 0);
    }
  };
  vm.runInContext('snPhotoSizes.clear();', sandbox);
  return { lights, farSnow, nearSnow, paneSnow, made };
}

test('placeSeasonLights: each light lands where the photo shows it, cropped ones are dropped', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-a', light: {
    lamps: [[0.5, 0.5, 0.1]],
    twinkle: [[0.25, 0.75], [0.5, 0.01]],
    fire: [[0.75, 0.5, 0.05]],
  } }] });
  // 2560x1600 on 1880x1000: dw 1880, dh 1175, centered, so 87.5px cut top and bottom
  const st = lightsStage(sandbox, document, { look: 'xmas-test-a' });
  await sandbox.placeSeasonLights();
  const kids = st.lights.children;
  assert.ok(!kids.some((k) => k.stale), 'the last look\'s lights are cleared first');
  const at = (k) => [parseFloat(/left:([-\d.]+)px/.exec(k.style.cssText)[1]), parseFloat(/top:([-\d.]+)px/.exec(k.style.cssText)[1])];
  const lamp = kids.find((k) => k.className === 'sn-glow lamp');
  assert.deepEqual(at(lamp), [940, 500], 'the middle of the photo is the middle of the screen');
  assert.match(lamp.style.cssText, new RegExp(`--g:${(0.1 * 1880 * 2.5).toFixed(1)}px`), 'a lamp glows wide, like light through frosted glass');
  const tw = kids.filter((k) => k.className === 'sn-glow twinkle');
  assert.equal(tw.length, 1, 'a bulb the crop cuts off (y 0.01 sits above the screen) is dropped');
  const [tx, ty] = at(tw[0]);
  assert.equal(tx, 470);
  assert.ok(Math.abs(ty - (0.75 * 1175 - 87.5)) < 0.1);
  assert.equal(kids.filter((k) => /sn-glow fire/.test(k.className)).length, 2, 'a fire is a flicker plus its wider spill');
  assert.equal(st.farSnow.dataset.where, undefined, 'an outdoor look lets the snow fall everywhere');
});

test('placeSeasonLights: indoor looks keep the snow outside, on the window glass or nowhere', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [
    { id: 'xmas-test-window', light: { indoor: true, panes: [[0.25, 0.25, 0.5, 0.75]] } },
    { id: 'xmas-test-room', light: { indoor: true } },
  ] });
  const win = lightsStage(sandbox, document, { look: 'xmas-test-window', ih: 1880 * 2560 / 1880 / 1.88 });
  await sandbox.placeSeasonLights();
  assert.equal(win.farSnow.dataset.where, 'panes');
  assert.equal(win.nearSnow.dataset.where, 'panes', 'no snow drifting over the cards in a room');
  assert.match(win.farSnow.style.clipPath, /^path\("M470\.0 \d+\.\dH940\.0V\d+\.\dH470\.0Z"\)$/, 'the far snow is clipped to the pane');
  assert.equal(win.nearSnow.style.clipPath, '', 'the near layer is hidden by CSS, never clipped');
  const room = lightsStage(sandbox, document, { look: 'xmas-test-room' });
  await sandbox.placeSeasonLights();
  assert.equal(room.farSnow.dataset.where, 'none', 'a room with no window has no snow at all');
  assert.equal(room.farSnow.style.clipPath, '');
});

test('placeSeasonLights: a look with no lights, a missing box, or a photo that will not load all leave a clean wall', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-a', light: { lamps: [[0.5, 0.5, 0.1]] } }] });
  const plain = lightsStage(sandbox, document, { look: 'fall-aspen-grove' });
  plain.farSnow.dataset.where = 'none';
  await sandbox.placeSeasonLights();
  assert.equal(plain.lights.children.length, 0);
  assert.equal(plain.farSnow.dataset.where, undefined, 'a stale indoor rule is lifted');
  const none = lightsStage(sandbox, document, { look: 'xmas-test-a', noLayer: true });
  await sandbox.placeSeasonLights();
  assert.equal(none.made.length, 0, 'no box, nothing built');
  const warned = [];
  sandbox.console = { ...console, warn: (...a) => warned.push(a.join(' ')) };
  const broken = lightsStage(sandbox, document, { look: 'xmas-test-a', fail: true });
  await sandbox.placeSeasonLights();
  assert.equal(broken.lights.children.length, 0);
  assert.ok(warned.some((w) => /did not load/.test(w)), 'a failed photo says so instead of failing quietly');
});

test('placeSeasonLights: a look change mid-load wins over the older one', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [
    { id: 'xmas-test-a', light: { lamps: [[0.5, 0.5, 0.1]] } },
    { id: 'xmas-test-b', light: { lamps: [[0.25, 0.5, 0.1], [0.75, 0.5, 0.1]] } },
  ] });
  const st = lightsStage(sandbox, document, { look: 'xmas-test-a' });
  const first = sandbox.placeSeasonLights();
  document.documentElement.setAttribute('data-look', 'xmas-test-b');
  const second = sandbox.placeSeasonLights();
  await Promise.all([first, second]);
  assert.equal(st.lights.children.length, 2, 'only the newest look\'s lights, never both');
});

test('placeSeasonLights: an outdoor look after a window look lifts the clip and the indoor rule', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-out', light: { lamps: [[0.5, 0.5, 0.1]] } }] });
  const st = lightsStage(sandbox, document, { look: 'xmas-test-out' });
  st.farSnow.style.clipPath = 'path("M0 0H9V9H0Z")';
  st.farSnow.dataset.where = 'panes';
  st.nearSnow.dataset.where = 'panes';
  await sandbox.placeSeasonLights();
  assert.equal(st.farSnow.style.clipPath, '', 'the last window no longer clips the snow');
  assert.equal(st.farSnow.dataset.where, undefined);
  assert.equal(st.nearSnow.dataset.where, undefined);
  assert.equal(st.lights.children.length, 1);
});

test('placeSeasonLights: a photo that failed to load is tried again on the next change, and an indoor look stays dry meanwhile', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-win', light: { indoor: true, panes: [[0.2, 0.2, 0.4, 0.6]], lamps: [[0.5, 0.5, 0.1]] } }] });
  sandbox.console = { ...console, warn: () => {} };
  const bad = lightsStage(sandbox, document, { look: 'xmas-test-win', fail: true });
  await sandbox.placeSeasonLights();
  assert.equal(bad.farSnow.dataset.where, 'none', 'no window clip, so no snow in the room');
  // the stage clears the size cache; a fresh stage with a working photo
  const good = lightsStage(sandbox, document, { look: 'xmas-test-win' });
  await sandbox.placeSeasonLights();
  assert.equal(good.lights.children.length, 1, 'the retry lights it');
  assert.equal(good.farSnow.dataset.where, 'panes');
});

test('snPhotoSize forgets a failed load, so the next call fetches again', async () => {
  const { sandbox } = newHub();
  let fail = true, made = 0;
  sandbox.Image = class { set src(v) { made++; setTimeout(() => (fail ? this.onerror && this.onerror() : (this.naturalWidth = 10, this.naturalHeight = 5, this.onload && this.onload())), 0); } };
  vm.runInContext('snPhotoSizes.clear();', sandbox);
  await assert.rejects(sandbox.snPhotoSize('x.webp'));
  await settle();
  fail = false;
  const size = await sandbox.snPhotoSize('x.webp');
  assert.equal(JSON.stringify(size), '[10,5]');
  assert.equal(made, 2, 'a second Image was made after the failure');
  await sandbox.snPhotoSize('x.webp');
  assert.equal(made, 2, 'a good size is remembered');
});

test('watchSeasonLights: follows the look, theme, layout, night and the window size, debounced', () => {
  const { document, sandbox, timers, runTimers, winListeners } = newHub();
  const observed = [];
  sandbox.MutationObserver = class { constructor(fn) { this.fn = fn; } observe(target, o) { observed.push({ target, o, fn: this.fn }); } };
  vm.runInContext('placeSeasonLights = () => { globalThis.__runs = (globalThis.__runs || 0) + 1; return Promise.resolve(); };', sandbox);
  document.querySelector = () => null;
  document.querySelectorAll = () => [];
  sandbox.watchSeasonLights();
  const runs = () => vm.runInContext('globalThis.__runs || 0', sandbox);
  assert.equal(runs(), 1, 'placed once at start');
  const root = observed.find((x) => x.target === document.documentElement);
  assert.ok(root, 'the root element is watched');
  for (const a of ['data-look', 'data-layout', 'data-theme', 'data-accent']) {
    assert.ok(root.o.attributeFilter.includes(a), `a change to ${a} re-places the lights`);
  }
  const body = observed.find((x) => x.target === document.body);
  assert.ok(body && body.o.attributeFilter.includes('class'), 'night (body.is-night) re-places them too');
  assert.ok((winListeners.resize || []).length, 'and so does a resize');
  const before = timers.length;
  // the wall has other resize listeners; ours is the one just registered
  const ours = winListeners.resize[winListeners.resize.length - 1];
  body.fn();
  assert.equal(timers.slice(before).length, 0, 'a body class that is not night (an overlay) leaves the lights be');
  document.body.classList.add('is-night');
  root.fn(); body.fn(); ours();
  const live = timers.slice(before).filter((t) => !t.done);
  assert.equal(live.length, 1, 'three quick changes leave one pending placement, not three');
  live[0].done = true; live[0].fn();
  assert.equal(runs(), 2);
});

test('streak badge: one seal in the card head, also on read-only cards, gone while editing', () => {
  const { sandbox } = newHub();
  const card = (badges, opts, error) => sandbox.personCardHtml({
    person: { id: 1, name: 'Ava Lee', color: '#5BC9F0' }, chores: [], week: [], streak: 0,
    reward: error ? { error: true, badges } : { streak: 3, goal: 100, shields: 0, shield_max: 0, wallet_cents: 0, earns: true, outcomes7: [], badges },
  }, opts);
  const html = card([{ at: 200, times: 1 }, { at: 100, times: 2 }]);
  assert.equal((html.match(/class="badge"/g) || []).length, 1, 'one seal, however many were earned');
  assert.match(html, /<span aria-hidden="true">200</, 'the longest one');
  assert.match(html, /<i aria-hidden="true">\+2</, 'the other two are counted');
  assert.match(html, /aria-label="Ava’s streak badges: 200 days, 100 days \(2 times\)\."/);
  assert.match(card([{ at: 100, times: 2 }]), /<i aria-hidden="true">×2</, 'the same one twice');
  assert.match(html, /chip-wallet"[^>]*><button[^>]*class="badge"/, 'inside the streak chip, where the flame was');
  assert.doesNotMatch(html, /🔥/);
  assert.match(card([]), /🔥/, 'no badge yet: the flame');
  assert.doesNotMatch(card([{ at: 100, times: 1 }]), /<i aria-hidden/, 'a single badge carries no count');
  assert.match(card([{ at: 1200, times: 1 }]), /class="badge long"/);
  assert.match(card([{ at: 100, times: 1 }], { readonly: true }), /data-badges/);
  assert.doesNotMatch(card([{ at: 100, times: 1 }], { editing: true }), /data-badges/);
  for (const none of [[], undefined, null]) assert.doesNotMatch(card(none), /data-badges/);
  assert.doesNotMatch(card([{ at: 100, times: 1 }], {}, true), /data-badges/);
  assert.doesNotMatch(card([{ at: '<img src=x>', times: '<b>' }]), /<img|<b>/);
  // the count started over at 100: the tap still says the whole run
  const r = { streak: 30, run: 130, badges: [{ at: 100, times: 1 }] };
  assert.equal(sandbox.badgesText('Ava', r), 'Ava’s streak badges: 100 days. 130 days in a row so far.');
  assert.equal(sandbox.badgesText('Ava', { ...r, run: 30 }), 'Ava’s streak badges: 100 days.');
});

test('streak badge: a name can not break out of it, and a tap says it all', () => {
  const { sandbox, document, fire } = newHub();
  const html = sandbox.badgesHtml({ badges: [{ at: 100, times: 1 }] }, '"><img src=x>');
  assert.doesNotMatch(html, /<img/);
  const btn = { dataset: { badges: 'Ava’s streak badges: 100 days.' } };
  fire('click', { target: { closest: (s) => (s === '[data-badges]' ? btn : null) } });
  assert.equal(document.getElementById('toast').textContent, btn.dataset.badges);
});

test('New Year\'s foil: seeded, near pieces in three shapes, and only its own tiles carry it', () => {
  const { sandbox } = newHub();
  const front = sandbox.seasonFoilHtml('front');
  assert.equal(front, sandbox.seasonFoilHtml('front'), 'the same scatter every load');
  assert.equal((front.match(/class="sn-bit"/g) || []).length, 16);
  for (const shape of ['--r:1', '--r:.38', '--round:50%']) assert.ok(front.includes(shape), shape);
  assert.doesNotMatch(front, /NaN|undefined/);
  assert.equal(sandbox.seasonFoilHtml('nope'), '');
  for (const depth of ['front', 'back']) assert.ok(sandbox.seasonFxHtml(depth).includes(`sn-foil ${depth}`));
  assert.match(sandbox.seasonSceneHtml('newyear-harbor'), /sn-foil still/);
  assert.equal((sandbox.seasonFoilHtml('tile').match(/--y:/g) || []).length, 18, 'every tile glint has its own height');
  assert.doesNotMatch(sandbox.seasonSceneHtml('newyear-harbor'), /sn-snow/);
  assert.doesNotMatch(sandbox.seasonSceneHtml('christmas-tree'), /sn-foil/);
});

test('Valentine\'s paper hearts: seeded, far only, and only its own tiles carry them', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonHeartsHtml('back');
  assert.equal(back, sandbox.seasonHeartsHtml('back'), 'the same scatter every load');
  assert.equal((back.match(/class="sn-heart"/g) || []).length, 14);
  assert.doesNotMatch(back, /NaN|undefined/);
  assert.ok(sandbox.seasonFxHtml('back').includes('sn-hearts back'));
  assert.doesNotMatch(sandbox.seasonFxHtml('front'), /sn-heart/, 'never over the cards');
  const tile = sandbox.seasonSceneHtml('valentine-pink-lake');
  assert.match(tile, /sn-hearts still/);
  assert.equal((tile.match(/--y:/g) || []).length, 6, 'every tile heart has its own height');
  assert.doesNotMatch(sandbox.seasonSceneHtml('winter-birch-lane'), /sn-heart/);
});

test('spring\'s petals: seeded, far only, and on every spring tile but the indoor one', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonPetalsHtml('back');
  assert.equal(back, sandbox.seasonPetalsHtml('back'), 'the same scatter every load');
  assert.equal((back.match(/class="sn-petal"/g) || []).length, 20);
  assert.doesNotMatch(back, /NaN|undefined|sn-heart/);
  assert.ok(sandbox.seasonFxHtml('back').includes('sn-petals back'));
  assert.doesNotMatch(sandbox.seasonFxHtml('front'), /sn-petal/, 'never over the cards');
  assert.equal((sandbox.seasonSceneHtml('spring-tulip-fields').match(/--y:/g) || []).length, 6);
  assert.match(sandbox.seasonSceneHtml('easter-egg-meadow'), /sn-petals still/);
  for (const id of ['spring-rain-window', 'valentine-pink-lake', 'winter-birch-lane']) assert.doesNotMatch(sandbox.seasonSceneHtml(id), /sn-petal/, id);
});

test('a season of one day is worded as one day', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.seasonWindowText({ from: [2, 14], to: [2, 14] }), 'Feb 14');
  assert.equal(sandbox.seasonWindowText({ from: [9, 1], to: [11, 30] }), 'Sep 1 to Nov 30');
  sandbox.seasonWindow = () => ({ from: [3, 29], to: [4, 1] });
  assert.equal(sandbox.seasonWindowText({ easter: [-3, 0] }), 'Mar 29 to Apr 1', 'Easter\'s dates come from theme.js');
});

test('Settings tiles carry a still dusting of snow only on Christmas and winter looks', () => {
  const { sandbox } = newHub();
  const xmas = sandbox.seasonSceneHtml('christmas-cabin-eve');
  assert.equal((xmas.match(/class="sn-flake"/g) || []).length, 24);
  assert.match(xmas, /<span class="sn-snow still">/);
  assert.doesNotMatch(sandbox.seasonSceneHtml('fall-aspen-grove'), /sn-snow/, 'no hidden flakes in other tiles');
  assert.doesNotMatch(sandbox.seasonSceneHtml(), /sn-snow/);
  assert.match(sandbox.seasonSceneHtml('winter-birch-lane'), /sn-snow still/);
  assert.doesNotMatch(sandbox.seasonSceneHtml('winterish'), /sn-snow/);
});

test('placeSeasonLights: a look change during the debounce makes an older placement stale', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-a', light: { lamps: [[0.5, 0.5, 0.1]] } }] });
  const st = lightsStage(sandbox, document, { look: 'xmas-test-a' });
  const inFlight = sandbox.placeSeasonLights();
  sandbox.snResetLights();   // what a look change does at once, before its own placement runs
  await inFlight;
  assert.equal(st.lights.children.length, 0, 'the old photo\'s glows never land on the new look');
});

test('the window gets its own heavier snowfall, fitted to the panes', async () => {
  const { document, sandbox } = newHub();
  const pane = sandbox.seasonSnowHtml('pane');
  assert.match(pane, /^<span class="sn-snow pane">/);
  assert.equal((pane.match(/class="sn-flake"/g) || []).length, 90);
  const sizes = [...pane.matchAll(/--s:([\d.]+)px/g)].map((m) => +m[1]);
  assert.ok(Math.min(...sizes) >= 4, 'big enough to read against a bright snowy view');
  assert.match(sandbox.seasonFxHtml('back'), /<span class="sn-snow pane">/, 'it rides in the photo layer');
  assert.doesNotMatch(sandbox.seasonFxHtml('front'), /sn-snow pane/, 'never over the cards');
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [
    { id: 'xmas-test-window', light: { indoor: true, panes: [[0.25, 0.25, 0.4, 0.75], [0.45, 0.25, 0.6, 0.75]] } },
    { id: 'xmas-test-out', light: { lamps: [[0.5, 0.5, 0.1]] } },
  ] });
  // 1880x1175 photo on 1880x1000, centered: x = u * 1880
  const st = lightsStage(sandbox, document, { look: 'xmas-test-window', ih: 1600 });
  await sandbox.placeSeasonLights();
  assert.equal(st.paneSnow.dataset.where, 'panes');
  assert.equal(st.paneSnow.style.left, '470.0px', 'the window snow starts at the left pane');
  assert.equal(st.paneSnow.style.width, `${(0.6 * 1880 - 470).toFixed(1)}px`, 'and ends at the right one');
  assert.match(st.paneSnow.style.clipPath, /^path\("M0\.0 [\d.]+H282\.0V[\d.]+H0\.0ZM376\.0 /, 'its clip is shifted into its own box');
  assert.match(st.farSnow.style.clipPath, /^path\("M470\.0 /, 'the far snow keeps screen coordinates');
  const out = lightsStage(sandbox, document, { look: 'xmas-test-out' });
  out.paneSnow.style.left = '470.0px'; out.paneSnow.style.width = '658.0px'; out.paneSnow.style.clipPath = 'path("M0 0H9V9H0Z")';
  await sandbox.placeSeasonLights();
  assert.equal(out.paneSnow.style.left, '', 'an outdoor look drops the window box');
  assert.equal(out.paneSnow.style.width, '');
  assert.equal(out.paneSnow.style.clipPath, '');
  assert.equal(out.paneSnow.dataset.where, undefined, 'and CSS hides the window snow without data-where="panes"');
});

test('placeSeasonLights: window panes that make no box keep the room dry and say so', async () => {
  const { document, sandbox } = newHub();
  (sandbox.FH_SEASONS = []).unshift({ id: 'xmas-test', looks: [{ id: 'xmas-test-bad', light: { indoor: true, panes: [[NaN, 0.2, 0.4, 0.6]] } }] });
  const warned = [];
  sandbox.console = { ...console, warn: (...a) => warned.push(a.join(' ')) };
  const st = lightsStage(sandbox, document, { look: 'xmas-test-bad' });
  await sandbox.placeSeasonLights();
  assert.equal(st.paneSnow.dataset.where, 'none');
  assert.equal(st.farSnow.dataset.where, 'none');
  assert.equal(st.paneSnow.style.width, '');
  assert.ok(warned.some((w) => /make no box/.test(w)));
});

// ---- the plain-words chore form (2026-10-19 UX pass) ------------------------

test('buildChoreForm: "Take turns" + "Every week" saves rotate_every week', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  sandbox.buildChoreForm(host, readyModel(sandbox), 'Add chore', (b) => { captured = b; }, P2);
  tapDelegated(host, '.f-assign', '[data-assign="rotation"]');
  assert.ok(!host.querySelector('.f-turns').classList.contains('hidden'), 'the turn controls show');
  // switching from one person carries that person into the turns
  assert.match(host.querySelector('.f-rotation').innerHTML, /Sam/);
  tapDelegated(host, '.f-rotadd', '[data-add="2"]');
  tapDelegated(host, '.f-rotevery', '[data-rotevery="week"]');
  assert.ok(host.querySelector('[data-rotevery="week"]').classList.contains('active'));
  assert.match(host.querySelector('.f-summary').textContent, /Sam and Alex take turns, a new person each week/);
  host.querySelector('[data-submit]').onclick();
  assert.equal(captured.assign_kind, 'rotation');
  assert.deepEqual([...captured.rotation_order], [1, 2]);
  assert.equal(captured.rotate_every, 'week');
});

test('buildChoreForm: the turn order moves up and down without retyping it', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  const model = { ...readyModel(sandbox), assign: 'rotation', rot: [1, 2] };
  sandbox.buildChoreForm(host, model, 'Save', (b) => { captured = b; }, P2);
  tapDelegated(host, '.f-rotation', '[data-down="0"]');
  host.querySelector('[data-submit]').onclick();
  assert.deepEqual([...captured.rotation_order], [2, 1]);
  tapDelegated(host, '.f-rotation', '[data-rem="0"]');
  host.querySelector('[data-submit]').onclick();
  assert.deepEqual([...captured.rotation_order], [1]);
});

test('buildChoreForm: "Each of them" (adding only) saves one chore per person', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let captured = null;
  sandbox.buildChoreForm(host, readyModel(sandbox), 'Add chore', (b) => { captured = b; }, P2, { allowEach: true });
  tapDelegated(host, '.f-assign', '[data-assign="each"]');
  tapDelegated(host, '.f-each', '[data-each="2"]');
  host.querySelector('[data-submit]').onclick();
  assert.ok(Array.isArray(captured), 'an array of bodies');
  assert.deepEqual(JSON.parse(JSON.stringify(captured.map((b) => [b.assign_kind, b.fixed_person_id]))),
    [['fixed', 1], ['fixed', 2]]);
  // an edit never offers it: a saved chore is one person's or one rotation's
  const host2 = document.createElement('div');
  sandbox.buildChoreForm(host2, readyModel(sandbox), 'Save', () => {}, P2);
  assert.equal(host2.querySelector('[data-assign="each"]'), null);
});

test('buildChoreForm: it asks for a name and a person before it saves', () => {
  const { document, sandbox } = newHub();
  const host = document.createElement('div');
  let called = false;
  sandbox.buildChoreForm(host, sandbox.freshChoreModel(), 'Add chore', () => { called = true; }, P2);
  host.querySelector('[data-submit]').onclick();
  assert.equal(called, false);
  assert.match(host.querySelector('.f-error').textContent, /name/);
  host.querySelector('.f-title').value = 'Dishes';
  host.querySelector('[data-submit]').onclick();
  assert.equal(called, false);
  assert.match(host.querySelector('.f-error').textContent, /who does it/);
  tapDelegated(host, '.f-person', '[data-pick="2"]');
  host.querySelector('[data-submit]').onclick();
  assert.equal(called, true);
});

test('buildChoreForm: the Coming up strip shows the server\'s preview, and only for a complete draft', async () => {
  const { document, sandbox } = newHub();
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms);   // the strip is debounced on real time
  sandbox.clearTimeout = (id) => clearTimeout(id);
  const host = document.createElement('div');
  const asked = [];
  const preview = async (body) => {
    asked.push(body);
    return { upcoming: [{ date: sandbox.todayISO(), person_id: 2 }], slot: 1 };
  };
  const model = { ...readyModel(sandbox), assign: 'rotation', rot: [1, 2] };
  sandbox.buildChoreForm(host, model, 'Save', () => {}, P2, { preview, choreId: 7 });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.length, 1, 'one (debounced) preview request');
  assert.equal(asked[0].chore_id, 7, 'an edit previews from its own start date');
  assert.ok(!host.querySelector('.f-preview').classList.contains('hidden'));
  assert.match(host.querySelector('.f-cells').innerHTML, /Today[\s\S]*Alex/);
  // "Who goes next?" restarts the cycle on Sam without changing who is in it
  assert.match(host.querySelector('.f-first').innerHTML, /person-chip small selected" type="button" data-first="1"/);
  tapDelegated(host, '.f-first', '[data-first="0"]');
  assert.match(host.querySelector('.f-rotation').innerHTML, /1<\/span><span class="pc-dot" aria-hidden="true"><\/span><span class="rot-name">Alex/);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.length, 2, 'the new order asked again');
  // an incomplete draft (no one taking turns) asks nothing and hides the strip
  tapDelegated(host, '.f-rotation', '[data-rem="0"]');
  tapDelegated(host, '.f-rotation', '[data-rem="0"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.length, 2, 'nothing asked for an empty turn list');
  assert.ok(host.querySelector('.f-preview').classList.contains('hidden'));
});

test('buildChoreForm: an edit keeps whoever is up next, and says so when a turn moves', async () => {
  // The real report: every other Monday -> every Monday quietly moved that
  // day's turn to the other kid, and nothing on the form said so.
  const { document, sandbox } = newHub();
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  const host = document.createElement('div');
  const asked = [];
  let answer = null;
  const preview = async (body) => { asked.push(JSON.parse(JSON.stringify(body))); return answer(body); };
  let saved = null;
  const model = { ...readyModel(sandbox), assign: 'rotation', rot: [1, 2] };
  // the server kept Alex (2) up next by restarting the order
  answer = () => ({ upcoming: [{ date: sandbox.todayISO(), person_id: 2 }], slot: 0,
    rotation_order: [2, 1], before: 2 });
  sandbox.buildChoreForm(host, model, 'Save', (b) => { saved = JSON.parse(JSON.stringify(b)); }, P2,
    { preview, choreId: 7 });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked[0].keep_turn, true, 'an edit asks the server to keep the turn');
  assert.match(host.querySelector('.f-rotation').innerHTML,
    /1<\/span><span class="pc-dot" aria-hidden="true"><\/span><span class="rot-name">Alex/,
    'the turn list shows the order the save will store');
  const note = host.querySelector('.f-turnnote');
  assert.equal(note.textContent, 'Alex keeps the next turn, same as before.');
  assert.ok(!note.classList.contains('hidden') && !note.classList.contains('moved'));
  host.querySelector('[data-submit]').onclick();
  assert.equal(saved.keep_turn, true);
  assert.deepEqual(saved.rotation_order, [2, 1]);

  // picking who goes first is the person's own call: keep_turn stops, and
  // the note names the turn changing hands
  answer = (body) => ({ upcoming: [{ date: sandbox.todayISO(), person_id: body.rotation_order[0] }],
    slot: 0, rotation_order: body.rotation_order, before: 2 });
  tapDelegated(host, '.f-first', '[data-first="1"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.at(-1).keep_turn, false);
  assert.equal(note.textContent, 'This moves the next turn from Alex to Sam.');
  assert.ok(note.classList.contains('moved'));
  host.querySelector('[data-submit]').onclick();
  assert.equal(saved.keep_turn, false);
  assert.deepEqual(saved.rotation_order, [1, 2]);
});

test('buildChoreForm: adding or removing someone keeps the turn; moving someone is the person\'s call', async () => {
  const { document, sandbox } = newHub();
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  const host = document.createElement('div');
  const asked = [];
  // the server changes nothing: same order back, same person as before
  const preview = async (body) => { asked.push(JSON.parse(JSON.stringify(body)));
    return { upcoming: [{ date: sandbox.todayISO(), person_id: body.rotation_order[0] }], slot: 0,
      rotation_order: body.rotation_order, before: body.rotation_order[0] }; };
  const P3 = [...P2, { id: 3, name: 'Kai', color: '#F5A623', active: 1 }];
  sandbox.buildChoreForm(host, { ...readyModel(sandbox), assign: 'rotation', rot: [1, 2] }, 'Save', () => {}, P3,
    { preview, choreId: 7 });
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(host.querySelector('.f-turnnote').classList.contains('hidden'), 'nothing changed: no note');
  tapDelegated(host, '.f-rotadd', '[data-add="3"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.at(-1).keep_turn, true, 'adding someone still keeps the turn');
  tapDelegated(host, '.f-rotation', '[data-rem="2"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.at(-1).keep_turn, true, 'removing someone still keeps the turn');
  tapDelegated(host, '.f-rotation', '[data-down="0"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(asked.at(-1).keep_turn, false, 'a move says who goes when');
});

test('buildChoreForm: a new chore never sends keep_turn and shows no turn note', async () => {
  const { document, sandbox } = newHub();
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  const host = document.createElement('div');
  const asked = [];
  const preview = async (body) => { asked.push(JSON.parse(JSON.stringify(body)));
    return { upcoming: [{ date: sandbox.todayISO(), person_id: 1 }], slot: 0, rotation_order: [1, 2], before: null }; };
  let saved = null;
  sandbox.buildChoreForm(host, { ...readyModel(sandbox), assign: 'rotation', rot: [1, 2] }, 'Add chore',
    (b) => { saved = JSON.parse(JSON.stringify(b)); }, P2, { preview });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal('keep_turn' in asked[0], false);
  assert.ok(host.querySelector('.f-turnnote').classList.contains('hidden'));
  host.querySelector('[data-submit]').onclick();
  assert.equal('keep_turn' in saved, false);
});

test('choreRowHtml: a weekly turn says whose week it is', () => {
  const { sandbox } = newHub();
  assert.match(sandbox.choreRowHtml({ id: 1, title: 'Dishes', rot: true, rot_week: true }, 'Ruby'),
    /<span class="chore-rot">↻&nbsp;Ruby’s week<\/span>/);
  assert.match(sandbox.choreRowHtml({ id: 1, title: 'Dishes', rot: true, rot_week: false }, 'Ruby'),
    /<span class="chore-rot">↻&nbsp;Ruby<\/span>/);
});

// ---- the to-do board: grip taps, keyboard moves, failed writes (review) -----

function mountTodoBoard(buckets) {
  const ctx = newHub();
  const { document, sandbox } = ctx;
  const host = document.createElement('div'); host._id = 'todos-full'; document.body.appendChild(host);
  sandbox.__buckets = buckets;
  vm.runInContext('todoState.source = "local"; todoState.data = { buckets: __buckets, recent_done: [] };', sandbox);
  sandbox.renderTodosPaint();
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, method: (opts && opts.method) || 'GET', body: opts && opts.body ? JSON.parse(opts.body) : null });
    if (url === '/api/todos') return okResp({ buckets: sandbox.__buckets, recent_done: [] });
    return okResp({ ok: true });
  };
  const grip = (id) => {
    const node = document.querySelector(`[data-todo-grip="${id}"]`);
    assert.ok(node, `grip ${id} rendered`);
    node.closest = (s) => (selectorMatches(node, s) ? node : null);
    return node;
  };
  const read = (expr) => vm.runInContext(expr, sandbox);
  return { ...ctx, host, calls, grip, read };
}

const T = (id, bucket, extra = {}) => ({ id, title: `item ${id}`, bucket, done_at: null, ...extra });

test('to-do grip: a press without moving is a tap and opens the item; nothing is sent', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  const g = b.grip(1);
  b.fire('pointerdown', { type: 'pointerdown', target: g, pointerId: 7, button: 0, clientX: 10, clientY: 10, preventDefault() {} });
  b.fire('pointerup', { type: 'pointerup', target: g, pointerId: 7, clientX: 12, clientY: 11 });
  await flush();
  assert.equal(b.read('todoState.openId'), 1, 'the controls opened');
  assert.match(b.host.innerHTML, /data-todo-rename="1"/, 'rename/move/delete panel painted');
  assert.equal(b.calls.filter((c) => c.method === 'POST').length, 0);
});

test('to-do grip: a cancelled press (the browser took it) neither opens nor moves anything', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  const g = b.grip(1);
  b.fire('pointerdown', { type: 'pointerdown', target: g, pointerId: 3, button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  b.fire('pointercancel', { type: 'pointercancel', target: g, pointerId: 3, clientX: 0, clientY: 0 });
  await flush();
  assert.equal(b.read('todoState.openId'), null);
  assert.equal(b.read('todoDrag.id'), null, 'the press is over');
});

test('to-do grip: a second finger on another grip does not hijack the first press', () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  b.fire('pointerdown', { type: 'pointerdown', target: b.grip(1), pointerId: 1, button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  b.fire('pointerdown', { type: 'pointerdown', target: b.grip(2), pointerId: 2, button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  assert.equal(b.read('todoDrag.id'), 1);
  assert.equal(b.read('todoDrag.pointerId'), 1);
});

test('to-do grip: a repaint during a press waits until the press ends', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  const g = b.grip(1);
  b.fire('pointerdown', { type: 'pointerdown', target: g, pointerId: 1, button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  const before = b.host.innerHTML;
  b.read('todoState.data.buckets.now[0].title = "renamed elsewhere"; renderTodosPaint();');
  assert.equal(b.host.innerHTML, before, 'the board under the finger is not rebuilt');
  b.fire('pointerup', { type: 'pointerup', target: g, pointerId: 1, clientX: 0, clientY: 0 });
  assert.match(b.host.innerHTML, /renamed elsewhere/, 'the deferred paint lands when the press ends');
});

test('to-do grip keys: arrow down sends the new order and arrow right moves to the next list', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now'), T(3, 'now')], soon: [T(4, 'soon')], later: [] });
  b.fire('keydown', { key: 'ArrowDown', target: b.grip(1), preventDefault() {} });
  await flush(); await flush();
  let post = b.calls.find((c) => c.url === '/api/todo-order');
  assert.deepEqual(JSON.parse(JSON.stringify(post.body)), { bucket: 'now', ids: [2, 1, 3] });
  b.calls.length = 0;
  b.fire('keydown', { key: 'ArrowRight', target: b.grip(3), preventDefault() {} });
  await flush(); await flush();
  post = b.calls.find((c) => c.url === '/api/todo-order');
  assert.deepEqual(JSON.parse(JSON.stringify(post.body)), { bucket: 'soon', ids: [4, 3] }, 'lands last in Soon');
});

test('to-do grip keys: at an end nothing is sent and the toast says why', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  b.fire('keydown', { key: 'ArrowUp', target: b.grip(1), preventDefault() {} });
  b.fire('keydown', { key: 'ArrowLeft', target: b.grip(1), preventDefault() {} });
  await flush();
  assert.equal(b.calls.filter((c) => c.url === '/api/todo-order').length, 0);
  assert.match(b.document.getElementById('toast').textContent, /Now is the first list/);
});

test('placeTodo: a failed write puts the board back the way it was at once', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  b.sandbox.fetch = async () => { throw new Error('offline in test'); };
  await b.read('placeTodo(2, "soon", [2])');
  await flush();
  const now = JSON.parse(JSON.stringify(b.read('todoState.data.buckets.now'))).map((t) => t.id);
  assert.deepEqual(now, [1, 2], 'the item is back in Now, in its place');
  assert.match(b.host.innerHTML, /data-bucket="now"[\s\S]*item 2[\s\S]*data-bucket="soon"/);
  assert.ok(b.document.getElementById('toast').classList.contains('hub-toast-visible'));
});

test('placeTodo: a just-checked item stays after the open ones and nothing doubles', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(5, 'now', { done_at: '2026-10-19T00:00:00Z' }), T(2, 'now')], soon: [], later: [] });
  b.sandbox.fetch = async () => new Promise(() => {});   // the write never answers
  b.read('placeTodo(2, "now", [2, 1])');
  await flush();
  const now = JSON.parse(JSON.stringify(b.read('todoState.data.buckets.now'))).map((t) => t.id);
  assert.deepEqual(now, [2, 1, 5]);
});

test('to-do panel: Rename sends the new name; a blank one sends nothing', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  b.read('todoState.openId = 1; renderTodosPaint();');
  const input = { value: '  New name  ' };
  const getById = b.document.getElementById;
  b.document.getElementById = (id) => (id === 'todo-rename-1' ? input : getById(id));
  await b.read('renameTodo(1)');
  const patch = b.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.url, '/api/todos/1');
  assert.equal(patch.body.title, 'New name');
  b.calls.length = 0;
  input.value = '   ';
  await b.read('renameTodo(1)');
  assert.equal(b.calls.filter((c) => c.method === 'PATCH').length, 0);
  assert.match(b.document.getElementById('toast').textContent, /Give it a name/);
});

test('todosFullHtml: a just-checked item has no drag grip', () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now', { done_at: '2026-10-19T00:00:00Z' })], soon: [], later: [] });
  assert.match(b.host.innerHTML, /data-todo-grip="1"/);
  assert.doesNotMatch(b.host.innerHTML, /data-todo-grip="2"/);
});

test('ensureGlassPanes: every glass surface gets one pane, first, and only once', () => {
  const { document, sandbox } = newHub();
  const made = [];
  const card = {
    nodeType: 1, children: [], firstElementChild: null, firstChild: null,
    matches: (sel) => sel.split(',').some((s) => s.trim() === '.wrap .card'),
    querySelectorAll: () => [],
    insertBefore(el) { this.children.unshift(el); this.firstElementChild = el; this.firstChild = el; made.push(el); },
  };
  const realCreate = document.createElement;
  document.createElement = (tag) => {
    const el = realCreate(tag);
    el._tagName = tag;
    el.setAttribute = el.setAttribute || (() => {});
    return el;
  };
  sandbox.ensureGlassPanes(card);
  sandbox.ensureGlassPanes(card);
  assert.equal(made.length, 1, 'a second pass adds no second pane');
  assert.equal(made[0]._tagName, 'i', 'an <i>, so no first-of-type rule shifts');
  assert.equal(made[0].className, 'glass-pane');
});

test('ensureGlassPanes: a column keeps its one pane last, so the webs and leaves stay on their cards', () => {
  const { document, sandbox } = newHub();
  const realCreate = document.createElement;
  document.createElement = (tag) => { const el = realCreate(tag); el.setAttribute = el.setAttribute || (() => {}); return el; };
  const card = (name) => ({ className: `card ${name}` });
  const col = {
    nodeType: 1, children: [{ className: 'shead' }, card('a')],
    get firstElementChild() { return this.children[0]; }, get firstChild() { return this.children[0]; },
    get lastElementChild() { return this.children[this.children.length - 1]; },
    matches: (sel) => sel.includes('.hub-grid > :is(.people-col, .cal, .todo-slot, .tiles, .panels)'),
    querySelectorAll: () => [],
    insertBefore(el, before) {
      this.children = this.children.filter((c) => c !== el);
      this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, el);
    },
  };
  const names = () => col.children.map((c) => c.className);
  sandbox.ensureGlassPanes(col);
  sandbox.ensureGlassPanes(col);
  assert.deepEqual(names(), ['shead', 'card a', 'glass-pane']);
  col.children.push(card('b'));
  sandbox.ensureGlassPanes(col);
  assert.deepEqual(names(), ['shead', 'card a', 'card b', 'glass-pane'], 'the same pane moves, no second one');
});

test('chore editor: "Each of them" that saves for some people keeps the form open on just the rest', async () => {
  const ctx = mountChoresFull(SAMPLE_PEOPLE);
  const { document, sandbox, tap } = ctx;
  const posts = [];
  const realFetch = sandbox.fetch;
  sandbox.fetch = async (url, opts) => {
    if (url === '/api/admin/chores' && opts && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      posts.push(body);
      if (body.fixed_person_id === 2) return failResp(503, 'hub busy (test)');
    }
    return realFetch(url, opts);
  };
  tap('[data-chedit="1"]');
  tap('[data-add-chore="1"]');
  await flush();
  const host = document.getElementById('chore-editor');
  host.querySelector('.f-title').value = 'Brush teeth';
  tapDelegated(host, '.f-assign', '[data-assign="each"]');
  tapDelegated(host, '.f-each', '[data-each="2"]');
  host.querySelector('[data-submit]').onclick();
  await flush(); await flush(); await flush();
  assert.deepEqual(posts.map((b) => b.fixed_person_id), [1, 2]);
  assert.ok(!document.getElementById('chore-modal').classList.contains('hidden'), 'the editor stays open');
  assert.match(document.getElementById('toast').textContent, /Saved for Sam Rivera\. Not saved for Alex Kim: hub busy/);
  // a second Save only tries the person still missing: no duplicate for Sam
  posts.length = 0;
  sandbox.fetch = async (url, opts) => {
    if (url === '/api/admin/chores' && opts && opts.method === 'POST') posts.push(JSON.parse(opts.body));
    return realFetch(url, opts);
  };
  host.querySelector('[data-submit]').onclick();
  await flush(); await flush();
  assert.deepEqual(posts.map((b) => b.fixed_person_id), [2]);
});

test('placeTodo: a refused write (an HTTP error, not a dropped line) also puts the board back', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  b.sandbox.fetch = async (url) => (url === '/api/todo-order' ? failResp(422, 'a checked-off item can\'t be moved')
    : okResp({ buckets: { now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] }, recent_done: [] }));
  await b.read('placeTodo(2, "soon", [2])');
  await flush();
  const now = JSON.parse(JSON.stringify(b.read('todoState.data.buckets.now'))).map((t) => t.id);
  assert.deepEqual(now, [1, 2]);
});

test('to-do panel: Move sends the new list and closes the panel', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  await b.read('todoState.openId = 1; moveTodo(1, "later")');
  const patch = b.calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.url, '/api/todos/1');
  assert.deepEqual(JSON.parse(JSON.stringify(patch.body)), { bucket: 'later' });
  assert.equal(b.read('todoState.openId'), null);
});

test('to-do grip: Enter/Space (a click with no pointer) toggles the controls; a mouse click does not', () => {
  const ctx = newHub();
  const { document, sandbox } = ctx;
  const host = document.createElement('div'); host._id = 'todos-full'; document.body.appendChild(host);
  sandbox.__b = { now: [T(1, 'now')], soon: [], later: [] };
  vm.runInContext('todoState.source = "local"; todoState.data = { buckets: __b, recent_done: [] }; openView = "todos";', sandbox);
  sandbox.renderTodosPaint();
  const grip = document.querySelector('[data-todo-grip="1"]');
  grip.closest = (s) => (selectorMatches(grip, s) ? grip : null);
  ctx.fire('click', { target: grip, detail: 1 });
  assert.equal(vm.runInContext('todoState.openId', sandbox), null, 'a pointer click is the drag code\'s job');
  ctx.fire('click', { target: grip, detail: 0 });
  assert.equal(vm.runInContext('todoState.openId', sandbox), 1);
});

test('ensureGlassPanes: a surface that lost its pane to a re-render gets it back', () => {
  const { document, sandbox } = newHub();
  let first = null;
  const card = {
    nodeType: 1, get firstElementChild() { return first; }, get firstChild() { return first; },
    matches: (sel) => sel.split(',').some((s) => s.trim() === '.wrap .card'),
    querySelectorAll: () => [],
    insertBefore(el) { first = el; },
  };
  const realCreate = document.createElement;
  document.createElement = (tag) => { const el = realCreate(tag); el.setAttribute = el.setAttribute || (() => {}); return el; };
  sandbox.ensureGlassPanes(card);
  const pane = first;
  first = { className: 'card-body' };   // innerHTML replaced the card's children
  sandbox.ensureGlassPanes(card);
  assert.notEqual(first, pane);
  assert.equal(first.className, 'glass-pane');
});

test('buildChoreForm: the Coming up strip shows a refusal as the reason, a dropped line as "saving still works"', async () => {
  const { document, sandbox } = newHub();
  sandbox.setTimeout = (fn, ms) => setTimeout(fn, ms);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  let answer;
  const preview = async () => answer();
  const host = document.createElement('div');
  sandbox.buildChoreForm(host, { ...readyModel(sandbox), repeat: 'once', date: '2026-01-01' }, 'Add chore', () => {}, P2, { preview });
  answer = () => { const e = new Error('pick today or a later date for a one-time chore'); e.status = 422; throw e; };
  tapDelegated(host, '.f-person', '[data-pick="2"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.match(host.querySelector('.f-cells').innerHTML, /Pick today or a later date for a one-time chore\./);
  answer = () => { throw new Error('offline'); };
  tapDelegated(host, '.f-person', '[data-pick="1"]');
  await new Promise((r) => setTimeout(r, 250));
  assert.match(host.querySelector('.f-cells').innerHTML, /Saving still works/);
});

test('placeTodo: two quick moves that both fail put the board back to before the first', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now'), T(3, 'now')], soon: [], later: [] });
  const fails = [];
  b.sandbox.fetch = (url) => new Promise((resolve, reject) => {
    if (url === '/api/todo-order') fails.push(() => reject(new Error('offline in test')));
    else reject(new Error('offline in test'));
  });
  const p1 = b.read('placeTodo(3, "soon", [3])');
  const p2 = b.read('placeTodo(2, "later", [2])');
  fails.forEach((f) => f());
  await p1; await p2; await flush();
  const now = JSON.parse(JSON.stringify(b.read('todoState.data.buckets.now'))).map((t) => t.id);
  assert.deepEqual(now, [1, 2, 3], 'both moves undone, not just the last');
});

test('to-do grip: a press whose end never came stops holding the board after a while', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  b.fire('pointerdown', { type: 'pointerdown', target: b.grip(1), pointerId: 1, button: 0, clientX: 0, clientY: 0, preventDefault() {} });
  b.read('todoDrag.t0 = Date.now() - 20000; todoState.data.buckets.now[0].title = "fresh"; renderTodosPaint();');
  assert.equal(b.read('todoDrag.id'), null, 'the stale press is over');
  assert.match(b.host.innerHTML, /fresh/, 'and the board repaints again');
});

// --- the wall's ↻ button syncs the calendars before it reloads ---

// The reload's hub check (/api/version) answers, without passing through the
// test's own fetch stub, so the stub's call counts stay about the sync.
function withHubUp(sandbox) {
  const inner = sandbox.fetch;
  sandbox.fetch = (url, opts) => (url === '/api/version'
    ? Promise.resolve(okResp({ version: 'test' })) : inner(url, opts));
}

function seedRefresh(document) {
  const btn = document.createElement('button'); btn._id = 'wall-refresh'; document.body.appendChild(btn);
  return btn;
}
// Records every value set for one attribute, still passing each call through
// to the element's own setAttribute.
function recordAttr(el, name) {
  const seen = [];
  const own = el.setAttribute.bind(el);
  el.setAttribute = (k, v) => { if (k === name) seen.push(String(v)); return own(k, v); };
  return seen;
}
const tapRefresh = (fire, btn) =>
  fire('click', { target: { closest: (s) => (s === '#wall-refresh' ? btn : null) } });

test('refresh button: asks the hub to sync, THEN reloads the page', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const calls = [];
  sandbox.fetch = async (url, opts) => {
    calls.push({ url, method: opts && opts.method, reloadsSoFar: reloadCalls.length });
    return { ok: true, status: 200, json: async () => ({ synced: true }) };
  };
  withHubUp(sandbox);   // the reload's /api/version check answers
  tapRefresh(fire, btn);
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/calendar/sync');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].reloadsSoFar, 0, 'the sync was asked for before the page reloaded');
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'then the page reloaded');
});

test('refresh button: a failed sync still reloads the page while the hub answers', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  sandbox.fetch = async (url) => {
    if (url === '/api/version') return okResp({ version: 'test' });
    throw new Error('sync failed');
  };
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'the refresh button must never be dead');
});

test('refresh button: with the hub down it keeps the wall, says so, and comes back to life', async () => {
  // 2026-11-22: a reload during a power cut swapped the wall for the browser's
  // error page, which never polls, so the wall stayed blank until a hand reload.
  const { document, sandbox, fire, reloadCalls, runTimers } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const asked = [];
  sandbox.fetch = async (url) => { asked.push(url); throw new Error('hub unreachable'); };
  const warned = [];
  sandbox.console = { ...console, warn: (...a) => warned.push(a) };
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 0, 'no reload onto the error page');
  assert.ok(asked.includes('/api/version'), 'it asked the hub before deciding');
  const toast = document.getElementById('toast');
  assert.ok(toast && /hub isn't answering/.test(toast.textContent), 'the wall says why nothing happened');
  assert.ok(warned.some((a) => /reload \(refresh\) held/.test(String(a[0]))), 'the console says the reload was held');
  runTimers((t) => t.ms === 3000);
  assert.ok(!btn.classList.contains('is-syncing'), 'the button comes back');
  // the hub is back: the next tap reloads
  sandbox.fetch = async () => okResp({ synced: true });
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'a tap once the hub is back reloads');
});

test('refresh button: the reload waits for the hub check to answer', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  let answerVersion;
  sandbox.fetch = (url) => url === '/api/version'
    ? new Promise((res) => { answerVersion = () => res(okResp({ version: 'test' })); })
    : Promise.resolve(okResp({ synced: true }));
  tapRefresh(fire, btn);
  await settleReload();
  assert.ok(answerVersion, 'the hub check was asked');
  assert.equal(reloadCalls.length, 0, 'no reload before the hub answers');
  answerVersion();
  await settleReload();
  assert.equal(reloadCalls.length, 1);
});

test('refresh button: taps while a sync is in flight do not start another', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  let release;
  let fetches = 0;
  sandbox.fetch = () => { fetches++; return new Promise((res) => { release = () => res({ ok: true, status: 200, json: async () => ({}) }); }); };
  withHubUp(sandbox);   // the reload's /api/version check answers
  tapRefresh(fire, btn);
  tapRefresh(fire, btn);
  tapRefresh(fire, btn);
  await settle();
  assert.equal(fetches, 1);
  assert.ok(btn.classList.contains('is-syncing'), 'the button shows it is working');
  release();
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 1);
});

test('refresh button: a hub that never answers is cut off at 10 s and the page reloads anyway', async () => {
  const { document, sandbox, fire, reloadCalls, timers } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  sandbox.AbortController = AbortController;   // the vm sandbox has none by default
  let seenSignal = null;
  sandbox.fetch = (url, opts) => new Promise((_, reject) => {
    seenSignal = opts.signal;
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  withHubUp(sandbox);   // the reload's /api/version check answers
  tapRefresh(fire, btn);
  await settle();
  assert.ok(seenSignal, 'the sync request carries an abort signal');
  await settleReload();
  assert.equal(reloadCalls.length, 0, 'still waiting on the hub');
  const cutoff = timers.find((t) => !t.done && t.ms === 10000);
  assert.ok(cutoff, 'a 10 s cutoff is armed');
  cutoff.done = true; cutoff.fn();
  await settle();
  assert.equal(seenSignal.aborted, true);
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'the page reloaded without waiting for the hub');
});

test('refresh button: the cutoff timer is cleared once the sync answers', async () => {
  const { document, sandbox, fire, timers } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  sandbox.AbortController = AbortController;
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({ synced: true }) });
  tapRefresh(fire, btn);
  await settle();
  const cutoff = timers.find((t) => t.ms === 10000);
  assert.ok(cutoff && cutoff.done, 'the 10 s cutoff was cleared, not left to fire after the reload');
});

test('refresh button: an error answer from the hub still reloads the page', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const warned = [];
  sandbox.console = { ...console, warn: (...a) => warned.push(a) };
  sandbox.fetch = async () => ({ ok: false, status: 500, json: async () => ({ detail: 'boom' }) });
  withHubUp(sandbox);   // the reload's /api/version check answers
  tapRefresh(fire, btn);
  await settle();
  assert.equal(warned.length, 1, 'the failure is left in the console');
  assert.match(String(warned[0][0]), /calendar sync failed; reloading anyway/);
  assert.match(String(warned[0][1] && warned[0][1].message), /boom/);
  await settleReload();
  assert.equal(reloadCalls.length, 1);
});

test('refresh button: if the reload does not navigate, the button comes back to life', async () => {
  const { document, sandbox, fire, reloadCalls, timers, runTimers } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const ariaBusy = recordAttr(btn, 'aria-busy');
  sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({ synced: true }) });
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 1);
  assert.ok(btn.classList.contains('is-syncing'), 'dimmed while the reload is under way');
  assert.equal(ariaBusy.at(-1), 'true');
  runTimers((t) => t.ms === 3000);   // the page is still here: the reload went nowhere (offline, bfcache); the 20 s guard has not run
  assert.ok(!btn.classList.contains('is-syncing'), 'no longer dimmed');
  assert.equal(ariaBusy.at(-1), 'false', 'no longer announced as busy');
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 2, 'a second tap works');
});

test('refresh button: a sync that ran with an error says so in the console (not "did not run"), then reloads', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const warned = [];
  sandbox.console = { ...console, warn: (...a) => warned.push(a) };
  sandbox.fetch = async () => ({ ok: true, status: 200,
    json: async () => ({ synced: false, reason: 'error', needs_auth: true }) });
  tapRefresh(fire, btn);
  await settle();
  assert.equal(warned.length, 1);
  assert.match(warned[0][0], /ran with an error/, 'a partial failure must not read as "did not run"');
  assert.match(warned[0][0], /Google sign-in has expired/);
  assert.equal(warned[0][1].reason, 'error');
  assert.equal(warned[0][1].needs_auth, true);
  await settleReload();
  assert.equal(reloadCalls.length, 1);
});

test('refresh button: says it is busy while it works, and taps during the 10 s wait start nothing new', async () => {
  const { document, sandbox, fire, reloadCalls, timers } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  sandbox.AbortController = AbortController;
  const busy = recordAttr(btn, 'aria-busy');
  let fetches = 0;
  sandbox.fetch = (url, opts) => new Promise((_, reject) => {
    fetches++;
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  withHubUp(sandbox);   // the reload's /api/version check answers
  tapRefresh(fire, btn);
  await settle();
  assert.deepEqual(busy, ['true']);
  tapRefresh(fire, btn);   // a second tap while the hub is still syncing
  await settle();
  assert.equal(fetches, 1, 'the second tap was ignored');
  const cutoff = timers.find((t) => !t.done && t.ms === 10000);
  cutoff.done = true; cutoff.fn();
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'one reload, not two');
});

test('refresh button: the console says why a sync was skipped, in words', async () => {
  for (const [reason, words] of [['busy', /another sync was already running/],
    ['cooldown', /under 15 s ago/], ['demo', /demo mode/]]) {
    const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
    const btn = seedRefresh(document);
    const warned = [];
    sandbox.console = { ...console, warn: (...a) => warned.push(a) };
    sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({ synced: false, reason }) });
    tapRefresh(fire, btn);
    await settle();
    assert.match(warned[0][0], words, reason);
    assert.doesNotMatch(warned[0][0], /sign-in/, reason);
    await settleReload();
    assert.equal(reloadCalls.length, 1, reason);
  }
});

test('refresh button: a tap that lands on the arrow glyph inside the button still refreshes', async () => {
  // The arrow is a <span> inside the <button> (so it can spin on its own); a
  // tap on it targets the span, and the handler must find the button through
  // closest('#wall-refresh').
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  const glyph = { parentNode: btn, id: '' };
  glyph.closest = (sel) => {
    for (let n = glyph; n; n = n.parentNode) {
      if (sel.startsWith('#') && n.id === sel.slice(1)) return n;
    }
    return null;
  };
  let calls = 0;
  sandbox.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ synced: true }) }; };
  withHubUp(sandbox);   // the reload's /api/version check answers
  fire('click', { target: glyph });
  await settle();
  assert.equal(calls, 1, 'the sync was asked for');
  await settleReload();
  assert.equal(reloadCalls.length, 1);
  assert.ok(btn.classList.contains('is-syncing'), 'the button itself shows it is working');
});

// ---- Reloads wait for the hub (2026-11-22) ------------------------------
//
// A reload while the hub is down lands on the browser's own error page, which
// never polls, so the wall stays blank until someone reloads it by hand. Every
// reload asks /api/version first (reloadIfHubAnswers) and holds when it fails.

test('self-heal: with the hub down it holds, records nothing as tried, and heals once the hub is back', async () => {
  const h = phone({ hubDown: true, innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.reloadCalls.length, 0, 'no reload onto the error page');
  assert.equal(h.sessionStore.getItem('fh-selfheal-tried'), null, 'a held reload is not "tried"');
  assert.equal(h.sessionStore.getItem('fh-selfheal-count'), null, 'nor counted against the cap');
  const reasons = h.beacons.map((b) => JSON.parse(b.blob.parts[0]).reason);
  assert.ok(reasons.includes('hold:hub-down'), 'the hold is reported');
  assert.ok(!reasons.includes('reload'), 'never reported as a reload that did not happen');
  assert.equal(h.localStore.getItem('fh-vh-max:portrait'), '780', 'the short height was not adopted');
  // The hub comes back: the next wake at the same height heals.
  h.sandbox.fetch = async (url) => okResp({ version: 'test' });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1);
  assert.equal(h.sessionStore.getItem('fh-selfheal-tried'), '700');
});

test('self-heal: a wake while the hub check is out holds, and never adopts the short height', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  let answer;
  h.sandbox.fetch = (url) => (url === '/api/version'
    ? new Promise((res) => { answer = () => res(okResp({ version: 'test' })); })
    : Promise.reject(new Error('offline in test')));
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await flush();
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:checking-hub');
  assert.equal(h.localStore.getItem('fh-vh-max:portrait'), '780', 'the short height is not the new normal');
  answer();
  await settleReload();
  assert.equal(h.reloadCalls.length, 1, 'exactly one reload');
});

test('two reloads asked at once share one hub check and reload once', async () => {
  const { sandbox, reloadCalls } = newHub({ mobile: false });
  let checks = 0;
  sandbox.fetch = async (url) => { if (url === '/api/version') checks++; return okResp({ version: 'test' }); };
  const [a, b] = await Promise.all([sandbox.reloadIfHubAnswers('one'), sandbox.reloadIfHubAnswers('two')]);
  assert.deepEqual([a, b].sort(), ['reloaded', 'reloading']);
  assert.equal(checks, 1, 'one hub check');
  assert.equal(reloadCalls.length, 1, 'one reload');
});

test('a new build with the hub not answering keeps the wall rendering, and a later poll reloads', async () => {
  const { document, sandbox } = newHub();
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  sandbox.noteInteraction(0);
  let reloads = 0;
  sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
  let payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
  let versionUp = false;
  sandbox.fetch = async (url) => {
    if (url === '/api/hub') return okResp(payload);
    if (url === '/api/version' && !versionUp) throw new Error('hub flapping');
    return okResp({});
  };
  await sandbox.poll();
  payload = { ...payload, date: '2026-08-16', build: 'bbb' };
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 0, 'held while the hub check fails');
  assert.equal(vm.runInContext('data_date', sandbox), '2026-08-16', 'the poll still rendered its good data');
  versionUp = true;
  await sandbox.poll();
  await settleReload();
  assert.equal(reloads, 1, 'a later poll reloads once the hub answers');
});

test('a new build does not reload if the wall became busy while the hub was checked', async () => {
  const { document, sandbox } = newHub();
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  sandbox.noteInteraction(0);
  let reloads = 0;
  sandbox.location = { reload: () => { reloads++; }, host: 'hub.example:8138', protocol: 'http:' };
  let payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
  let answer;
  sandbox.fetch = (url) => (url === '/api/version'
    ? new Promise((res) => { answer = () => res(okResp({ version: 'test' })); })
    : Promise.resolve(okResp(url === '/api/hub' ? payload : {})));
  await sandbox.poll();
  payload = { ...payload, build: 'bbb' };
  await sandbox.poll();
  assert.ok(answer, 'the hub check is out');
  sandbox.noteInteraction();   // someone taps the wall during the check
  answer();
  await settleReload();
  assert.equal(reloads, 0, 'the reload is held, not fired under a tap');
});

test('refresh button: a tap during a deploy reload check still reloads (its own answer, not the poll\'s)', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => document.getElementById(id).classList.add('hidden'));
  sandbox.noteInteraction(0);
  const btn = seedRefresh(document);
  let payload = { date: '2026-08-15', people: [], todos: {},
    calendar: { status: 'ok', events: [] }, links: {}, build: 'aaa' };
  let answer;
  sandbox.fetch = (url) => (url === '/api/version'
    ? new Promise((res) => { answer = () => res(okResp({ version: 'test' })); })
    : Promise.resolve(okResp(url === '/api/hub' ? payload : { synced: true })));
  await sandbox.poll();
  payload = { ...payload, build: 'bbb' };
  await sandbox.poll();                 // the deploy reload's hub check is now out
  assert.ok(answer, 'the check is out');
  sandbox.noteInteraction();            // the tap below makes the wall busy for the poll
  tapRefresh(fire, btn);
  await settleReload();
  answer();
  await settleReload();
  assert.equal(reloadCalls.length, 1, 'the tap reloads; the poll held for busy');
  const toast = document.getElementById('toast');
  assert.ok(!toast || !/hub isn't answering/.test(toast.textContent), 'no false "hub is down" message');
  assert.equal(document.getElementById('toast'), null, 'no toast at all');
});

test('a hub that hangs is cut off by j()\'s timeout and the reload is held, then heals later', async () => {
  const h = phone({ innerHeight: 700, store: { 'fh-vh-max:portrait': '780' } });
  h.sandbox.AbortController = AbortController;   // as in a browser, so j() arms its timeout
  h.sandbox.fetch = (url, opts) => new Promise((_, reject) => {
    if (opts && opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload');
  await settleReload();
  assert.equal(h.sandbox.selfhealEvaluate(), 'hold:checking-hub', 'still checking while the hub hangs');
  const cut = h.timers.find((t) => !t.done && t.ms === vm.runInContext('J_TIMEOUT_MS', h.sandbox));
  assert.ok(cut, "j() armed its timeout on the hub check");
  cut.done = true; cut.fn();
  await settleReload();
  assert.equal(h.reloadCalls.length, 0, 'no reload onto the error page');
  const reasons = h.beacons.map((b) => JSON.parse(b.blob.parts[0]).reason);
  assert.ok(reasons.includes('hold:hub-down'));
  h.sandbox.fetch = async () => okResp({ version: 'test' });
  assert.equal(h.sandbox.selfhealEvaluate(), 'reload', 'the check is no longer out');
  await settleReload();
  assert.equal(h.reloadCalls.length, 1);
});

test('a hub that answers 502 (a proxy while the container restarts) holds the reload', async () => {
  const { document, sandbox, fire, reloadCalls } = newHub({ mobile: false });
  const btn = seedRefresh(document);
  sandbox.fetch = async (url) => (url === '/api/version'
    ? { ok: false, status: 502, json: async () => ({}) }
    : okResp({ synced: true }));
  tapRefresh(fire, btn);
  await settleReload();
  await settleReload();
  assert.equal(reloadCalls.length, 0, 'a 502 is not an answer');
  assert.match(document.getElementById('toast').textContent, /hub isn't answering/);
});

/* ------------------------------------------------------------ chore wallet */

const WALLET_P = {
  person: { id: 1, name: 'Ava', color: '#5BC9F0' }, away: false,
  chores: [
    { id: 10, title: 'Dishes', icon: '', done: true, rot: false, kind: 'house', cents: 30 },
    { id: 11, title: 'Read', icon: '', done: false, rot: false, kind: 'personal', cents: 0 },
  ],
  week: ['done', 'done', 'none', 'done', 'done', 'done', 'partial'], streak: 3,
  total: 2, done_count: 1,
  reward: {
    streak: 47, goal: 100, shields: 1, shield_max: 2, wallet_cents: 1850, rate_cents: 30,
    next_bonus: { at: 100, cents: 10000 }, next_level: null, bonus_today_cents: 0,
    outcomes7: ['kept', 'kept', 'saved', 'kept', 'kept', 'kept', 'open'],
  },
};

test('personCardHtml: the wallet card shows progress, shields, pay and the wallet line', () => {
  const { sandbox } = newHub();
  const card = sandbox.personCardHtml(WALLET_P);
  assert.match(card, /47 \/ 100/);
  assert.match(card, /shield-on/);
  assert.match(card, /\+30¢/);
  assert.match(card, /personal goal/);
  assert.match(card, /Wallet <b class="num">\$18\.50<\/b>/);
  assert.match(card, /next bonus \$100 at 100/);
  // a day a shield saved shows as saved on the week strip
  assert.match(card, /ws-saved/);
  assert.doesNotMatch(card, /🔥 3</, 'the old chore-day count is replaced');
});

test('personCardHtml: without the wallet the card is exactly as before', () => {
  const { sandbox } = newHub();
  const plain = { ...WALLET_P, reward: undefined,
    chores: WALLET_P.chores.map(({ kind, cents, ...rest }) => rest) };
  const card = sandbox.personCardHtml(plain);
  assert.doesNotMatch(card, /wallet-line|chore-money|shield|ws-saved/);
  assert.match(card, /🔥 3<\/span>/);
});

test('personCardHtml: the last week counts down and glows, the milestone card is gold', () => {
  const { sandbox } = newHub();
  const card = (reward, opts) => sandbox.personCardHtml({ ...WALLET_P,
    reward: { ...WALLET_P.reward, ...reward } }, opts);
  const near = card({ streak: 96 });
  assert.match(near, /class="card person-card card-near has-ink"/);
  assert.match(near, /--near:4"/);
  assert.match(near, /4 days to go for \$100/);
  assert.doesNotMatch(card({ streak: 47 }), /card-near|card-gold|--near/);
  const moment = { id: 'b1', day: '2026-12-28', at: 100, cents: 10000, gold: true };
  const gold = card({ streak: 100, bonus_today_cents: 10000, moment });
  assert.match(gold, /person-card card-gold has-ink"/);
  assert.match(gold, /<button type="button" class="moment-replay" data-moment="1">/);
  assert.match(gold, /\+\$100 bonus today/);
  assert.doesNotMatch(gold, /to go for/);
  for (const c of [card({ moment: { ...moment, gold: false } }),
    card({ moment }, { readonly: true }), card({ moment }, { editing: true })]) {
    assert.doesNotMatch(c, /card-gold|data-moment/);
  }
  // finished as well: the ring joins the glow and the gold, never replaces them
  const chores = WALLET_P.chores.map((c) => ({ ...c, done: true }));
  const doneCard = (reward) => sandbox.personCardHtml({ ...WALLET_P, chores, reward: { ...WALLET_P.reward, ...reward } },
    { day: sandbox.todayISO(Date.now()) });
  assert.match(doneCard({ streak: 96 }), /person-card card-done card-near has-ink"/);
  assert.match(doneCard({ streak: 100, bonus_today_cents: 10000, moment }), /person-card card-done card-gold has-ink"/);
});

// The celebration through the real poll, timers, clicks and keys.
function momentHub(people) {
  const h = newHub();
  for (const id of ['streak-moment', 'sm-canvas', 'sm-day', 'sm-words']) {
    const el = h.document.createElement('div');
    el.id = id;
    h.document.body.appendChild(el);
  }
  h.root = h.document.getElementById('streak-moment');
  // index.html ships every modal hidden; the clock may run this at night
  for (const id of ['streak-moment', 'ev-modal', 'chore-modal', 'confirm-modal']) {
    h.document.getElementById(id).classList.add('hidden');
  }
  h.document.body.classList.remove('is-night');
  h.scenes = [];
  h.sandbox.streakScene = (_c, o) => {
    const s = { o, stopped: false };
    h.scenes.push(s);
    return () => { s.stopped = true; };
  };
  h.sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({
    date: '2026-12-28', people, calendar: { events: [] }, integrations: [], todos: null, links: {} }) });
  h.isOpen = () => !h.root.classList.contains('hidden');
  h.tap = (sel, dataset = {}) => h.fire('click', { target: {
    closest: (s) => (s === sel ? { dataset } : null), dataset } });
  h.soon = () => h.runTimers((t) => t.ms <= 1100);
  h.later = () => vm.runInContext('momentOpenedAt = 0', h.sandbox);   // well past the opening
  return h;
}
const goldKid = (id) => ({ ...WALLET_P, person: { id, name: `Kid ${id}`, color: '#5BC9F0' },
  reward: { ...WALLET_P.reward, streak: 100,
    moment: { id: `b${id}`, day: '2026-12-28', at: 100, cents: 10000, gold: true } } });

test('streak celebration: a plain poll opens it, a tap closes it and stops the scene, the next person follows', async () => {
  const h = momentHub([goldKid(1), goldKid(2)]);
  await h.sandbox.poll();
  h.soon();
  assert.equal(h.isOpen(), true, 'nobody touched the wall');
  h.scenes[0].o.onLand();
  assert.ok(h.root.classList.contains('landed'), 'the name and money show');
  h.later();
  h.tap('#streak-moment');
  assert.equal(h.isOpen(), false);
  assert.equal(h.scenes[0].stopped, true);
  h.soon();   // nothing but the close asks for the next one
  assert.equal(h.scenes.length, 2);
  assert.match(h.document.getElementById('sm-words').innerHTML, /Kid 2/);
  assert.equal(h.root.classList.contains('landed'), false, 'the second starts from the dark');
});

test('streak celebration: Escape closes it first, and the card button plays it again', async () => {
  const h = momentHub([goldKid(1)]);
  await h.sandbox.poll();
  h.soon();
  h.document.getElementById('chore-modal').classList.remove('hidden');
  h.scenes[0].o.onLand();
  h.later();
  h.fire('keydown', { key: 'Escape', target: h.document.body });
  assert.equal(h.isOpen(), false);
  assert.equal(h.document.getElementById('chore-modal').classList.contains('hidden'), false, 'one layer per press');
  h.document.getElementById('chore-modal').classList.add('hidden');
  h.tap('[data-moment]', { moment: '1' });
  assert.equal(h.isOpen(), true);
});

test('streak celebration: held behind a full-screen view, it plays when that closes; going idle never cuts it off', async () => {
  const h = momentHub([goldKid(1)]);
  vm.runInContext("openView = 'cameras'", h.sandbox);
  await h.sandbox.poll();
  h.soon();
  assert.equal(h.isOpen(), false);
  h.sandbox.closeOverlay();
  h.soon();
  assert.equal(h.isOpen(), true);
  h.sandbox.idleReturnHome();
  assert.equal(h.isOpen(), true);
});

// Midnight through the real clicks, keys and idle timer; `phase` is the clock.
function newYearHub() {
  const h = momentHub([]);
  for (const id of ['ny-moment', 'ny-canvas', 'ny-words']) {
    const el = h.document.createElement('div');
    el.id = id;
    h.document.body.appendChild(el);
  }
  const root = h.document.getElementById('ny-moment');
  root.classList.add('hidden');
  h.document.documentElement.setAttribute('data-look', 'newyear-castle');
  h.phase = { kind: 'count', left: 30, year: 2027 };
  h.sandbox.nyPhase = () => h.phase;
  h.sandbox.nyScene = () => () => {};
  h.up = () => !root.classList.contains('hidden');
  h.settled = () => vm.runInContext('nyOpenedAt = 0', h.sandbox);
  return h;
}

test('New Year midnight: a tap or Escape closes it for good, and going idle does not', () => {
  for (const close of [(h) => h.tap('#ny-moment'), (h) => h.fire('keydown', { key: 'Escape', target: h.document.body })]) {
    const h = newYearHub();
    h.sandbox.nyTick();
    assert.equal(h.up(), true);
    h.sandbox.idleReturnHome();
    assert.equal(h.up(), true, 'idle leaves it');
    h.settled();
    close(h);
    assert.equal(h.up(), false);
    h.sandbox.nyTick();
    assert.equal(h.up(), false, 'not back a second later');
  }
});

test('New Year greeting: it is in the Right now line, and a tap plays the fireworks again', () => {
  const h = newYearHub();
  h.phase = { kind: 'greet', year: 2027 };
  vm.runInContext(readFileSync(join(staticDir, 'now.js'), 'utf8'), h.sandbox);
  if (!h.document.getElementById('now')) {
    const el = h.document.createElement('div');
    el.id = 'now';
    h.document.body.appendChild(el);
  }
  vm.runInContext("hubData = { date: 'D', people: [], calendar: { events: [] } }", h.sandbox);
  h.sandbox.renderNow();
  assert.match(h.document.getElementById('now').innerHTML, /data-now="newyear"[^]*Happy New Year[^]*2027/);
  h.tap('[data-now]', { now: 'newyear' });
  assert.equal(h.up(), true);
});

test('seasonFxHtml: the New Year firework is behind the cards and its light in front', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonFxHtml('back'), front = sandbox.seasonFxHtml('front');
  assert.ok(back.includes('class="sn-burst"') && !front.includes('class="sn-burst"'));
  assert.ok(front.includes('class="sn-burst-glow"') && !back.includes('sn-burst-glow'));
});

test('summer: the fireflies and the seeds are behind the cards only, and spread out', () => {
  const { sandbox } = newHub();
  const back = sandbox.seasonFxHtml('back'), front = sandbox.seasonFxHtml('front');
  for (const one of ['sn-seeds back', 'sn-flies back']) assert.ok(back.includes(one) && !front.includes(one.split(' ')[0]), one);
  assert.equal(sandbox.seasonFliesHtml('front'), '');
  const flies = back.split('class="sn-fly"').slice(1);
  assert.equal(flies.length, 36);
  assert.ok(flies.every((f) => !/NaN|undefined/.test(f.slice(0, 300))));
  const ys = flies.map((f) => parseFloat(f.match(/--y:([\d.]+)%/)[1]));
  assert.ok(Math.min(...ys) >= 46 && Math.max(...ys) <= 94, 'low in the photo, never in the sky');
  assert.ok(new Set(flies.map((f) => f.match(/--dl:([^;"]+)/)[1])).size > 30, 'each on its own time');
  // a Settings picture gets still ones, and only on its own season
  const tile = sandbox.seasonFliesHtml('tile');
  assert.ok(tile.includes('sn-flies still') && !tile.includes('--d:'));
  const picture = (look) => sandbox.seasonSceneHtml(look);
  assert.match(picture('summer-lavender-sunset'), /sn-flies still[^]*sn-seeds still/);
  assert.match(picture('july-porch-bunting'), /sn-flies still/);
  assert.doesNotMatch(picture('july-porch-bunting'), /sn-seeds/);
  assert.doesNotMatch(picture('winter-birch-lane'), /sn-flies|sn-seeds/);
});

test('toggleChore asks for the parent PIN when an old day needs it, then retries with it', async () => {
  const { sandbox } = newHub();
  const calls = [];
  sandbox.attemptToggle = async (id, done, date, headers) => {
    calls.push(headers || null);
    if (!headers) {
      sandbox.attemptToggle.lastPin = { pin: 'required', wait_s: 0 };
      return false;
    }
    sandbox.attemptToggle.lastPin = null;
    return true;
  };
  const asked = [];
  sandbox.askParentPin = async (msg) => { asked.push(msg); return '2468'; };
  await sandbox.toggleChore(42, false);
  assert.equal(asked.length, 1);
  assert.deepEqual({ ...calls[1] }, { 'X-Parent-Pin': '2468' });
});

test('toggleChore shows the wait when the PIN is locked, and does not ask', async () => {
  const { document, sandbox } = newHub();
  sandbox.attemptToggle = async () => {
    sandbox.attemptToggle.lastPin = { pin: 'locked', wait_s: 240 };
    return false;
  };
  let asked = 0;
  sandbox.askParentPin = async () => { asked++; return null; };
  await sandbox.toggleChore(42, false);
  assert.equal(asked, 0);
  assert.match(document.getElementById('toast').textContent, /Try again in 4 minutes/);
});

test('toggleChore: a cancelled PIN prompt writes nothing more and says why', async () => {
  const { document, sandbox } = newHub();
  let writes = 0;
  sandbox.attemptToggle = async () => {
    writes++;
    sandbox.attemptToggle.lastPin = { pin: 'required', wait_s: 0 };
    return false;
  };
  sandbox.askParentPin = async () => null;
  await sandbox.toggleChore(42, false);
  assert.equal(writes, 1);
  assert.match(document.getElementById('toast').textContent, /needs a parent/);
});

const W_KID = { id: 7, name: 'Ava', color: '#e0a', balance_cents: 1850, earns: true,
  summary: { since: '2026-12-01', chores: 12, chore_cents: 1850, bonus_cents: 0, total_cents: 1850 } };

test('wallet tap: opens Pay <name> with the latest balance, and Not now closes it', async () => {
  const { document, sandbox, fire } = newHub();
  const got = [];
  document.getElementById('ev-modal').classList.add('hidden');   // seeded open
  sandbox.j = async (url) => { got.push(url); return { today: '2026-12-11', people: [W_KID] }; };
  await sandbox.openWalletPay('7');
  assert.deepEqual(got, ['/api/rewards']);
  const modal = document.getElementById('ev-modal');
  assert.equal(modal.classList.contains('hidden'), false);
  assert.match(document.getElementById('ev-card').innerHTML, /Pay Ava/);
  assert.match(document.getElementById('ev-card').innerHTML, /\$18\.50/);
  const cancel = { closest: (s) => (s === '[data-wallet-cancel]' ? cancel : null) };
  fire('click', { target: cancel, preventDefault() {} });
  assert.ok(modal.classList.contains('hidden'), 'Not now closes the box');
});

test('wallet tap: the card amount is routed to openWalletPay before the card tap-through', () => {
  const { sandbox, fire } = newHub();
  const opened = [];
  sandbox.openWalletPay = (pid) => { opened.push(pid); };
  sandbox.openOverlay = () => { throw new Error('the card tap-through must not run'); };
  const btn = { dataset: { walletPay: '7' } };
  btn.closest = (s) => (s === '[data-wallet-pay]' || s === '.tile' ? btn : null);
  fire('click', { target: btn, preventDefault() {} });
  assert.deepEqual(opened, ['7']);
});

test('wallet tap: a failed load says so and opens nothing', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');   // seeded open
  sandbox.j = async () => { throw new Error('offline'); };
  await sandbox.openWalletPay('7');
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
  assert.match(document.getElementById('toast').textContent, /Couldn’t load the wallet\. offline/);
  sandbox.j = async () => ({ today: '2026-12-11', people: [] });
  await sandbox.openWalletPay('7');
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
  assert.match(document.getElementById('toast').textContent, /Couldn’t find that wallet/);
});

test('wallet Paid: asks through the parent PIN, posts the payout, closes and refreshes', async () => {
  const { document, sandbox } = newHub();
  sandbox.j = async () => ({ today: '2026-12-11', people: [W_KID] });
  await sandbox.openWalletPay('7');
  const calls = [];
  let polled = 0;
  sandbox.jParent = async (url, opts, msg) => { calls.push([url, opts.method, msg]); return { paid: { cents: 1850 } }; };
  sandbox.poll = async () => { polled++; };
  const btn = { dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false };
  await sandbox.walletPaid(btn);
  assert.deepEqual(calls[0].slice(0, 2), ['/api/rewards/payout/7?expect=1850', 'POST']);
  assert.match(calls[0][2], /needs a parent/);
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
  assert.match(document.getElementById('toast').textContent, /Paid \$18\.50/);
  assert.equal(polled, 1);
  assert.equal(btn.disabled, true, 'stays disabled: no second payout from the same box');
});

test('wallet Paid: a refused PIN keeps the box open and Paid tappable again', async () => {
  const { document, sandbox } = newHub();
  sandbox.j = async () => ({ today: '2026-12-11', people: [W_KID] });
  await sandbox.openWalletPay('7');
  sandbox.jParent = async () => { throw new Error('That PIN didn’t match. Nothing was changed.'); };
  let polled = 0;
  sandbox.poll = async () => { polled++; };
  const btn = { dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false };
  await sandbox.walletPaid(btn);
  assert.equal(document.getElementById('ev-modal').classList.contains('hidden'), false);
  assert.equal(btn.disabled, false);
  assert.match(document.getElementById('toast').textContent, /PIN didn’t match/);
  assert.equal(polled, 0);
});

test('wallet Paid: a wallet that changed since the box opened pays nothing and shows the new amount', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');
  let kid = W_KID;
  sandbox.j = async () => ({ today: '2026-12-11', people: [kid] });
  await sandbox.openWalletPay('7');
  kid = { ...W_KID, balance_cents: 1880 };            // a chore ticked meanwhile
  sandbox.jParent = async () => {
    const e = new Error('/api/rewards/payout/7 -> HTTP 409');
    e.status = 409; e.detail = { balance_changed: true, balance_cents: 1880 };
    throw e;
  };
  let polled = 0;
  sandbox.poll = async () => { polled++; };
  await sandbox.walletPaid({ dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false });
  assert.equal(document.getElementById('ev-modal').classList.contains('hidden'), false);
  assert.match(document.getElementById('ev-card').innerHTML, /\$18\.80/);
  assert.match(document.getElementById('ev-card').innerHTML, /data-wallet-cents="1880"/);
  assert.match(document.getElementById('toast').textContent, /changed to \$18\.80\. Nothing was paid/);
  assert.equal(polled, 0);
});

test('wallet Paid: a lost reply to a payout that went through says the wallet is paid', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');
  let kid = W_KID;
  sandbox.j = async () => ({ today: '2026-12-11', people: [kid] });
  await sandbox.openWalletPay('7');
  sandbox.jParent = async () => { kid = { ...W_KID, balance_cents: 0 }; throw new Error('/api/rewards/payout/7 -> HTTP 502'); };
  let polled = 0;
  sandbox.poll = async () => { polled++; };
  await sandbox.walletPaid({ dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false });
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
  assert.match(document.getElementById('toast').textContent, /Ava's wallet is already paid\. It’s back to \$0/);
  assert.equal(polled, 1);
});

test('wallet tap: a slow load never lands over another card or after a close', async () => {
  const { document, sandbox } = newHub();
  const modal = document.getElementById('ev-modal');
  modal.classList.add('hidden');
  let release;
  sandbox.j = () => new Promise((r) => { release = () => r({ today: '2026-12-11', people: [W_KID] }); });
  const slow = sandbox.openWalletPay('7');
  sandbox.closeEventDetail();                 // Escape / idle while it loads
  release();
  await slow;
  assert.ok(modal.classList.contains('hidden'), 'a closed shell stays closed');
  // the newest of two taps wins
  const answers = [];
  sandbox.j = () => new Promise((r) => { answers.push(r); });
  const first = sandbox.openWalletPay('7');
  const second = sandbox.openWalletPay('8');
  answers[1]({ today: '2026-12-11', people: [{ ...W_KID, id: 8, name: 'Milo' }] });
  await second;
  answers[0]({ today: '2026-12-11', people: [W_KID] });
  await first;
  assert.match(document.getElementById('ev-card').innerHTML, /Pay Milo/);
});

test('person card: today\'s wallet is tappable, a past or future day only looks', () => {
  const { sandbox } = newHub();
  const p = { person: { id: 3, name: 'Ava', color: '#4a8' }, chores: [], week: [],
    reward: { streak: 2, goal: 100, shields: 0, shield_max: 2, wallet_cents: 390, earns: true, outcomes7: [] } };
  assert.match(sandbox.personCardHtml(p), /data-wallet-pay="3"/);
  assert.doesNotMatch(sandbox.personCardHtml(p, { readonly: true }), /data-wallet-pay/);
});

test('person card: another day whose pay could not be worked out says so', () => {
  const { sandbox } = newHub();
  const p = { person: { id: 3, name: 'Ava', color: '#4a8' }, week: [],
    chores: [{ id: 1, title: 'Dishes', done: false }] };
  assert.doesNotMatch(sandbox.personCardHtml(p, { readonly: true }), /unavailable/);
  const html = sandbox.personCardHtml({ ...p, pay_unknown: true }, { readonly: true });
  assert.match(html, /Pay and goal tags unavailable right now/);
  assert.match(html, /Dishes/);
});

test('wallet Paid: a second tap after a lost reply says the wallet is already paid, not "nothing was paid"', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');
  sandbox.j = async () => ({ today: '2026-12-11', people: [W_KID] });
  await sandbox.openWalletPay('7');
  sandbox.jParent = async () => {
    const e = new Error('409'); e.status = 409; e.detail = { balance_changed: true, balance_cents: 0 }; throw e;
  };
  sandbox.poll = async () => {};
  await sandbox.walletPaid({ dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false });
  assert.ok(document.getElementById('ev-modal').classList.contains('hidden'));
  assert.match(document.getElementById('toast').textContent, /already paid/);
  assert.doesNotMatch(document.getElementById('toast').textContent, /Nothing was paid/);
});

test('wallet Paid: a wrong PIN never says the wallet was paid', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');
  sandbox.j = async () => ({ today: '2026-12-11', people: [W_KID] });   // still $18.50
  await sandbox.openWalletPay('7');
  sandbox.jParent = async () => { throw new Error('That PIN didn’t match. Nothing was changed.'); };
  sandbox.poll = async () => {};
  await sandbox.walletPaid({ dataset: { walletPaid: '7', walletCents: '1850' }, disabled: false });
  assert.doesNotMatch(document.getElementById('toast').textContent, /paid/i);
  assert.equal(document.getElementById('ev-modal').classList.contains('hidden'), false);
});

test('wallet Paid: a slow failure never reopens the box over a card opened meanwhile', async () => {
  const { document, sandbox } = newHub();
  document.getElementById('ev-modal').classList.add('hidden');
  sandbox.j = async () => ({ today: '2026-12-11', people: [{ ...W_KID, balance_cents: 1880 }] });
  await sandbox.openWalletPay('7');
  let fail;
  sandbox.jParent = () => new Promise((_, rej) => { fail = rej; });
  const paying = sandbox.walletPaid({ dataset: { walletPaid: '7', walletCents: '1880' }, disabled: false });
  sandbox.closeEventDetail();                                   // Not now
  document.getElementById('ev-card').innerHTML = 'an event';    // then another card
  document.getElementById('ev-modal').classList.remove('hidden');
  const e = new Error('409'); e.status = 409; e.detail = { balance_changed: true, balance_cents: 1910 };
  fail(e);
  await paying;
  assert.equal(document.getElementById('ev-card').innerHTML, 'an event');
});

/* ---- review fixes (2026-11-26) ---- */

test('personCardHtml: a broken wallet keeps the old streak chip and says it is unavailable', () => {
  const { sandbox } = newHub();
  const card = sandbox.personCardHtml({ ...WALLET_P, reward: { error: true } });
  assert.match(card, /🔥 3<\/span>/);
  assert.match(card, /Wallet unavailable/);
  assert.doesNotMatch(card, /ws-saved|shield-/);
});

test('toggleChore: a wrong PIN on the retry says the PIN did not match', async () => {
  const { document, sandbox } = newHub();
  sandbox.attemptToggle = async (id, done, date, headers) => {
    sandbox.attemptToggle.lastPin = { pin: headers ? 'wrong' : 'required', wait_s: 0 };
    return false;
  };
  sandbox.askParentPin = async () => '0000';
  await sandbox.toggleChore(42, false);
  assert.match(document.getElementById('toast').textContent, /PIN didn’t match/);
});

test('parent PIN memory: kept two minutes, forgotten after, and after a wrong one', () => {
  const { sandbox } = newHub();
  vm.runInContext("parentPinCache = { pin: '2468', until: Date.now() + 60000 };", sandbox);
  assert.deepEqual({ ...sandbox.parentPinHeaders() }, { 'X-Parent-Pin': '2468' });
  vm.runInContext("parentPinCache = { pin: '2468', until: Date.now() - 1 };", sandbox);
  assert.equal(sandbox.parentPinHeaders(), null);
  vm.runInContext("parentPinCache = { pin: '2468', until: Date.now() + 60000 };", sandbox);
  sandbox.forgetParentPin();
  assert.equal(sandbox.parentPinHeaders(), null);
});

test('demo camera tiles show their still photo, full screen too', () => {
  const { sandbox, document } = newHub();
  const html = sandbox.tileCameraDemo({ src: 'demo-drive', label: 'Driveway', demo: true, still: 'driveway' });
  assert.match(html, /class="cam-demo cam-demo-photo" data-still="driveway"/);
  assert.match(html, /Demo view/);
  // an unsafe name falls back to the gradient
  const bad = sandbox.tileCameraDemo({ src: 'x', label: 'X', demo: true, still: 'a"b' });
  assert.ok(!/cam-demo-photo/.test(bad));
  assert.match(bad, /cam-demo-cool/);
  const content = document.createElement('div');
  sandbox.openCameraFull(content, { demo: true, still: 'driveway' }, 'full');
  const ph = content.children[0];
  assert.match(ph.className, /cam-demo-photo/);
  assert.equal(ph.dataset.still, 'driveway');
});

test('jParent: a lost PIN key file says so instead of asking for the PIN again', async () => {
  const { sandbox } = newHub();
  sandbox.j = async () => { const e = new Error('403'); e.status = 403; e.detail = { pin: 'key_missing' }; throw e; };
  let asked = 0;
  sandbox.askParentPin = async () => { asked++; return '1234'; };
  await assert.rejects(sandbox.jParent('/api/rewards/payout/7', { method: 'POST' }, 'needs a parent'),
    /can’t be checked on this hub/);
  assert.equal(asked, 0);
});

test('toggleChore: a lost PIN key on an old-day tick shows the fix, not a retry', async () => {
  const { sandbox, document } = newHub();
  sandbox.withParentPin = async () => ({ ok: false, why: 'key_missing' });
  sandbox.poll = async () => {};
  await sandbox.toggleChore(7, false);
  assert.match(document.getElementById('toast').textContent, /can’t be checked on this hub/);
});

const httpErr = (status, detail) => Object.assign(new Error(typeof detail === 'string' ? detail : `HTTP ${status}`),
  { status, detail });

// --- dim hours and away dimming: the clock, Settings, saving ---------------

const DIM_NIGHT = { on: true, start: '22:00', end: '06:00' };
const atClock = (sandbox, h, m = 0) => vm.runInContext(
  `Date = class extends Date { constructor(...a) { super(...(a.length ? a : [2026, 10, 27, ${h}, ${m}])); } };`,
  sandbox);
const setHub = (sandbox, data) => vm.runInContext(
  `hubData = ${JSON.stringify(data)}; hubDataAt = new Date().getTime();`, sandbox);

test('tickClock runs the Christmas step, and the clock survives it failing', () => {
  const { document, sandbox } = newHub();
  let ticks = 0;
  sandbox.xmasTick = () => { ticks += 1; throw new Error('boom'); };
  document.getElementById('clock-time').textContent = '';
  sandbox.tickClock();
  assert.equal(ticks, 1);
  assert.match(document.getElementById('clock-time').textContent, /\d:\d\d:\d\d[ap]m/);
});

test('tickClock dims by the household dim hours, not a fixed 10pm', () => {
  const { document, sandbox } = newHub();
  setHub(sandbox, { dim: { hours: { on: true, start: '20:00', end: '07:00' }, away: null } });
  atClock(sandbox, 20, 30);
  sandbox.tickClock();
  assert.ok(document.body.classList.contains('is-night'), '8:30pm is inside 8pm to 7am');
  setHub(sandbox, { dim: { hours: { ...DIM_NIGHT, on: false }, away: null } });
  atClock(sandbox, 23);
  sandbox.tickClock();
  assert.ok(!document.body.classList.contains('is-night'), 'dim hours Off: 11pm stays bright');
});

test('tickClock dims the wall at noon while nobody is home, and brightens when someone is', () => {
  const { document, sandbox } = newHub();
  atClock(sandbox, 12);
  setHub(sandbox, { dim: { hours: DIM_NIGHT, away: { enabled: true, state: 'away', home: 0, dim: true } } });
  sandbox.tickClock();
  assert.ok(document.body.classList.contains('is-night'),
    'the same is-night state as night, so everything night calms is calmed too');
  setHub(sandbox, { dim: { hours: DIM_NIGHT, away: { enabled: true, state: 'home', home: 1, dim: false } } });
  sandbox.tickClock();
  assert.ok(!document.body.classList.contains('is-night'));
});

test('tickClock: a phone never dims for nobody home', () => {
  const { document, sandbox } = newHub({ mobile: true });
  atClock(sandbox, 12);
  setHub(sandbox, { dim: { hours: DIM_NIGHT, away: { enabled: true, state: 'away', home: 0, dim: true } } });
  sandbox.tickClock();
  assert.ok(!document.body.classList.contains('is-night'));
});

const awayHub = (away) => ({ integrations: [], dim: { hours: DIM_NIGHT, away } });

test('tickClock: a failed poll lets an old nobody-home answer expire', async () => {
  const { document, sandbox } = newHub();
  atClock(sandbox, 12);
  sandbox.fetch = async (url) => (url === '/api/hub'
    ? okResp(awayHub({ enabled: true, state: 'away', home: 0, dim: true }))
    : Promise.reject(new Error('offline in test')));
  await sandbox.poll();
  sandbox.tickClock();
  assert.ok(document.body.classList.contains('is-night'), 'a fresh nobody-home answer dims');
  // the hub goes away; four minutes on, nothing new has arrived
  sandbox.fetch = async () => { throw new Error('hub down'); };
  atClock(sandbox, 12, 4);
  await sandbox.poll();
  sandbox.tickClock();
  assert.ok(!document.body.classList.contains('is-night'),
    'the wall must not stay dim on an answer it can no longer refresh');
});

test('tickClock: a stale away payload held in memory never dims', () => {
  const { document, sandbox } = newHub();
  atClock(sandbox, 12);
  setHub(sandbox, awayHub({ enabled: true, state: 'away', home: 0, dim: true }));
  atClock(sandbox, 12, 5);
  sandbox.tickClock();
  assert.ok(!document.body.classList.contains('is-night'));
});

// ------------------------------------------------------------ year in review
const YEAR = { year: 2026, total: 2400, since: 8, washed: 128, dried: 1,
  busiest: { day: '2026-10-10', n: 31 },
  months: [{ m: 8, n: 184 }, { m: 9, n: 564 }, { m: 10, n: 685 }],
  people: [{ id: 1, name: 'Ava <b>', color: '#E86AA6', total: 1, best: 1, top: [] },
    { id: 2, name: 'Milo', color: 'red;x', total: 1012, best: 64,
      top: [{ icon: '', title: 'Feed <i>fish', n: 322 }, { icon: '', title: 'Reading', n: 1 }] }] };
function yearHub(reply = async () => ({ ok: true, status: 200, json: async () => YEAR })) {
  const h = newHub();
  vm.runInContext(readFileSync(join(staticDir, 'year.js'), 'utf8'), h.sandbox);
  for (const id of ['year-review', 'yr-bg', 'yr-bars', 'yr-page', 'yr-back', 'yr-next', 'yr-pill']) {
    const el = h.document.createElement('div');
    el.id = id;
    h.document.body.appendChild(el);
  }
  h.el = (id) => h.document.getElementById(id);
  for (const id of ['year-review', 'streak-moment', 'ev-modal', 'chore-modal', 'confirm-modal']) {
    if (h.el(id)) h.el(id).classList.add('hidden');
  }
  h.sandbox.fetch = reply;
  h.sandbox.Image = class {};
  h.isOpen = () => !h.el('year-review').classList.contains('hidden');
  h.at = () => vm.runInContext('yearState.at', h.sandbox);
  h.tap = (sel, x = 900, dataset = {}) => h.fire('click', { clientX: x, target: {
    closest: (s) => (s === sel || (s === '#year-review' && sel.startsWith('[data-yr')) ? { dataset } : null), dataset } });
  return h;
}

test('year in review: the pages say the numbers in plain words, with names and titles escaped', () => {
  const h = yearHub();
  const pages = h.sandbox.yearPages(YEAR);
  assert.equal(pages.length, 5);
  const [fam, months, ava, milo, end] = pages.map((p) => p.html);
  assert.match(fam, /Our family since August/);
  assert.match(fam, />2,400</);
  assert.match(fam, /on October 10, our busiest day/);
  assert.match(fam, /128<\/b><span>loads washed/);
  assert.match(fam, />1<\/b><span>load dried/);
  assert.match(months, /October<\/div>/);
  assert.match(months, /col"><i style="--h:0\.269"/, 'August is drawn at its share of October');
  assert.match(months, /col top"><i style="--h:1\.000"/);
  assert.match(ava, /Ava &lt;b&gt;/);
  assert.match(ava, /1<\/div><div class="yr-u">chore done/);
  assert.doesNotMatch(ava, /in a row|yr-top/, 'nothing to brag about is left out');
  assert.match(milo, /64 days in a row at your best/);
  assert.match(milo, /Feed &lt;i&gt;fish/);
  assert.match(milo, /322 times/);
  assert.match(milo, /1 time</);
  assert.match(end, /to 2027/);
  assert.ok(!pages.some((p) => /red;x/.test(p.html + p.color)), 'a bad color never reaches the page');
  assert.match(h.sandbox.yearPages({ ...YEAR, since: null })[0].html, /Our family in 2026/);
  assert.match(h.sandbox.yearPages({ ...YEAR, laundry_since: 11 })[0].html, /loads washed since November/);
  const small = h.sandbox.yearPages({ ...YEAR, busiest: null, washed: 0, dried: 0, months: YEAR.months.slice(0, 2) });
  assert.equal(small.length, 4, 'two months make no chart');
  assert.doesNotMatch(small[0].html, /yr-stats/);
});

test('year in review: the button shows only while the hub offers a year', () => {
  const h = yearHub();
  h.sandbox.renderYear({ year: 2026 });
  assert.equal(h.el('yr-pill').hidden, false);
  assert.match(h.el('yr-pill').textContent, /Our 2026/);
  h.sandbox.renderYear({});
  assert.equal(h.el('yr-pill').hidden, true);
  assert.match(h.sandbox.yearRowHtml(2026), /data-year-open/);
  assert.equal(h.sandbox.yearRowHtml(undefined), '');
  // a phone's way in is the row over the cards
  h.sandbox.renderPeople({ date: '2026-12-21', year: 2026, people: [WALLET_P] });
  assert.match(h.el('people').innerHTML, /data-year-open/);
  h.sandbox.renderPeople({ date: '2026-12-21', people: [WALLET_P] });
  assert.doesNotMatch(h.el('people').innerHTML, /data-year-open/);
});

test('year in review: opens on a tap, turns by taps, buttons and arrows, and closes at the end', async () => {
  const h = yearHub();
  h.tap('[data-year-open]');
  await new Promise((r) => setImmediate(r));
  assert.equal(h.isOpen(), true);
  assert.equal(h.sandbox.surfaceOpen(), true, 'a deploy reload waits for it');
  assert.ok(vm.runInContext('idleTimer', h.sandbox), 'left alone, the wall goes home');
  h.tap('#year-review', 900);
  assert.equal(h.at(), 1);
  h.tap('#year-review', 10);
  assert.equal(h.at(), 0);
  h.tap('#year-review', 10);
  assert.equal(h.at(), 0, 'nothing before the first page');
  h.tap('[data-yr-step]', 10, { yrStep: '1' });
  assert.equal(h.at(), 1, 'the Next button goes on wherever it sits');
  h.fire('keydown', { key: 'ArrowRight', target: h.document.body });
  h.fire('keydown', { key: 'ArrowRight', target: h.document.body });
  h.fire('keydown', { key: 'ArrowLeft', target: h.document.body });
  assert.equal(h.at(), 2);
  h.tap('#year-review'); h.tap('#year-review');
  assert.equal(h.el('yr-next').textContent, 'Done');
  h.tap('#year-review');
  assert.equal(h.isOpen(), false);
});

test('year in review: the X, Escape and the idle return all close it', async () => {
  for (const close of [(h) => h.tap('[data-yr-close]'),
    (h) => h.fire('keydown', { key: 'Escape', target: h.document.body }),
    (h) => h.sandbox.idleReturnHome()]) {
    const h = yearHub();
    await h.sandbox.openYear();
    assert.equal(h.isOpen(), true);
    close(h);
    assert.equal(h.isOpen(), false);
  }
});

test('year in review: a failed load says so and opens nothing; closing while it loads keeps it closed', async () => {
  const h = yearHub(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  let said = '';
  h.sandbox.showToast = (m) => { said = m; };
  await h.sandbox.openYear();
  assert.equal(h.isOpen(), false);
  assert.match(said, /couldn’t load/);
  const slow = yearHub();
  const p = slow.sandbox.openYear();
  slow.sandbox.closeAllOverlays();
  await p;
  assert.equal(slow.isOpen(), false);
});

test('year in review: past its season it says so; a second tap while loading changes nothing; it never lands on another dialog', async () => {
  const late = yearHub(async () => ({ ok: false, status: 404, json: async () => ({}) }));
  let said = '';
  let polled = 0;
  late.sandbox.showToast = (m) => { said = m; };
  late.sandbox.poll = async () => { polled++; };
  await late.sandbox.openYear();
  assert.match(said, /isn’t open right now/);
  assert.equal(polled, 1, 'the poll takes the button away');

  let calls = 0;
  const twice = yearHub(async () => { calls++; return { ok: true, status: 200, json: async () => YEAR }; });
  await Promise.all([twice.sandbox.openYear(), twice.sandbox.openYear()]);
  assert.equal(calls, 1);
  assert.equal(twice.isOpen(), true);

  const busy = yearHub();
  const p = busy.sandbox.openYear();
  busy.el('chore-modal').classList.remove('hidden');
  await p;
  assert.equal(busy.isOpen(), false);
  busy.el('chore-modal').classList.add('hidden');
  await busy.sandbox.openYear();
  assert.equal(busy.isOpen(), true, 'and it still opens the next time');
});

test('year in review: the big number counts up and lands exactly on its value', () => {
  const h = yearHub();
  let now = 1000;
  let tick = null;
  let cleared = 0;
  h.sandbox.Date = class extends Date { static now() { return now; } };
  h.sandbox.setInterval = (fn) => { tick = fn; return 7; };
  h.sandbox.clearInterval = () => { cleared++; };
  const el = { dataset: { n: '2400' }, textContent: '2,400' };
  h.sandbox.countUpYear(el);
  assert.equal(el.textContent, '0');
  now += 450;
  tick();
  assert.equal(el.textContent, '2,100');
  now += 5000;
  tick();
  assert.equal(el.textContent, '2,400');
  assert.equal(cleared, 1);
});

test('laundry and printer shrink only when nothing is running', () => {
  const { sandbox } = newHub();
  const pair = (a, b) => sandbox.laundryCardHtml({ machines: [
    { id: 'w', kind: 'washer', label: 'Washer', phase: a }, { id: 'd', kind: 'dryer', label: 'Dryer', phase: b }] });
  assert.match(pair('idle', 'idle'), /class="card ln ln-rest"/);
  for (const busy of ['running', 'done', 'waiting', 'error', 'offline', 'paused']) {
    assert.doesNotMatch(pair('idle', busy), /ln-rest/, `${busy} keeps the full card`);
    assert.doesNotMatch(pair(busy, 'idle'), /ln-rest/, `${busy} keeps the full card`);
  }
  const pr = (over) => sandbox.printerCardHtml({ printer: { online: true, state: 'idle', job: 'boat.3mf', ...over } });
  assert.match(pr({}), /pr-rest/);
  assert.match(pr({ nozzleF: 78, bedF: 75 }), /pr-rest/, 'cold');
  assert.match(pr({}), /Last print · <\/span>boat/);
  for (const over of [{ state: 'printing' }, { state: 'finish' }, { state: 'failed' }, { state: 'mystery' }, { errorCode: '0300_0D00' }, { nozzleF: 428 }, { bedF: 140 }]) {
    assert.doesNotMatch(pr(over), /pr-rest/, JSON.stringify(over));
  }
  assert.doesNotMatch(pr({ state: 'printing' }), /Last print/);
});

// ------------------------------------------------------- the painted-sky card
// Boxes of the chart's labels, bars and curve, read back out of the drawn svg,
// so a test can say "no label touches the line or a bar" about any series.
function chartParts(svg) {
  const num = (s, k) => Number(new RegExp(`\\b${k}="(-?[\\d.]+)"`).exec(s)[1]);
  const view = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const W = Number(view[1]), H = Number(view[2]);
  const labels = [...svg.matchAll(/<text class="([^"]+)"([^>]*)>([^<]*)<\/text>/g)].map((m) => {
    const x = num(m[2], 'x'), y = num(m[2], 'y'), w = m[3].length * 7 + 2;
    return { cls: m[1], text: m[3], x0: x - w / 2, x1: x + w / 2, y0: y - 9.5, y1: y + 1.5 };
  });
  const bars = [...svg.matchAll(/<rect class="sp-rain"([^>]*)\/>/g)].map((m) => ({
    x: num(m[1], 'x'), y: num(m[1], 'y'), w: num(m[1], 'width'), h: num(m[1], 'height') }));
  const line = [];
  for (const cls of ['sp-past', 'sp-future']) {
    const d = new RegExp(`<path class="${cls}" d="([^"]*)"`).exec(svg);
    if (d) for (const m of d[1].matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)) line.push([Number(m[1]), Number(m[2])]);
  }
  line.sort((a, b) => a[0] - b[0]);
  const base = num(/<line class="sp-base"[^>]*>/.exec(svg)[0], 'y1');
  const lineY = (x) => {
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, ay] = line[i], [bx, by] = line[i + 1];
      if (x >= ax && x <= bx) return ay + (by - ay) * ((x - ax) / ((bx - ax) || 1));
    }
    return x < line[0][0] ? line[0][1] : line[line.length - 1][1];
  };
  return { W, H, labels, bars, base, lineY };
}

// every label inside the chart, clear of the curve, of every rain bar and of
// every other label
function assertChartLabelsClear(svg, what) {
  const { W, H, labels, bars, base, lineY } = chartParts(svg);
  for (const l of labels) {
    assert.ok(l.x0 >= 0 && l.x1 <= W && l.y0 >= -1 && l.y1 <= H + 0.5, `${what}: "${l.text}" runs off the chart`);
    if (l.y1 < base) {
      for (let x = Math.max(0, l.x0); x <= Math.min(W, l.x1); x += 1) {
        const y = lineY(x);
        assert.ok(y <= l.y0 - 2 || y >= l.y1 + 2, `${what}: "${l.text}" sits on the line at x=${x.toFixed(0)}`);
      }
    }
    for (const b of bars) {
      const hit = l.x0 < b.x + b.w && l.x1 > b.x && l.y0 < b.y + b.h && l.y1 > b.y;
      assert.ok(!hit, `${what}: "${l.text}" sits on a rain bar`);
    }
    for (const o of labels) {
      if (o === l) continue;
      const hit = l.x0 < o.x1 && l.x1 > o.x0 && l.y0 < o.y1 && l.y1 > o.y0;
      assert.ok(!hit, `${what}: "${l.text}" overlaps "${o.text}"`);
    }
  }
  return labels;
}

const CHART_NOW = Date.UTC(2026, 5, 15, 21, 20);                   // twenty past an hour
const hourEnd = (i) => Math.floor(CHART_NOW / 3600000) * 3600 + 3600 * (i + 1);   // end of the i-th hour from now

test('temp chart: no label sits on the line or a rain bar, on either chart size, at the edges too', () => {
  const { sandbox } = newHub();
  const shapes = {
    'evening peak': (i) => 60 + 18 * Math.cos(((i - 11) / 24) * 2 * Math.PI),
    'high at the left edge': (i) => 80 - i * 0.9,
    'high at the right edge': (i) => 55 + i * 0.9,
    'low at now': (i) => 50 + Math.abs(i - 11) * 1.4,
    'high at now': (i) => 78 - Math.abs(i - 11) * 1.4,
    'low one from the left': (i) => (i === 1 ? 40 : 52 + i * 0.5),
    'high one from the right': (i) => (i === 22 ? 90 : 70 - i * 0.4),
    'flat': () => 61,
    'saw': (i) => 60 + (i % 2 ? 9 : -9),
  };
  const rains = {
    none: [],
    'all wet': Array.from({ length: 13 }, (_, i) => [hourEnd(i), 95 - i * 3]),
    'late peak': Array.from({ length: 13 }, (_, i) => [hourEnd(i), 20 + i * 6]),
    'peak at now': Array.from({ length: 13 }, (_, i) => [hourEnd(i), Math.max(0, 100 - i * 20)]),
    'last hour only': [[hourEnd(11), 88]],
  };
  let checked = 0;
  for (const [sname, f] of Object.entries(shapes)) {
    const spark = Array.from({ length: 24 }, (_, i) => Math.round(f(i) * 10) / 10);
    for (const [rname, rain] of Object.entries(rains)) {
      for (const [w, h] of [[390, 62], [326, 84]]) {
        for (const ni of [11, 0, 23]) {
          const svg = sandbox.sparkSvg(spark, ni, 21, { sunrise: 5.4, sunset: 20.9, rain, nowMs: CHART_NOW, w, h });
          const labels = assertChartLabelsClear(svg, `${sname}, rain ${rname}, ${w}x${h}, now at ${ni}`);
          assert.ok(labels.some((l) => l.cls === 'sp-tick sp-now'), '"Now" always shows');
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 9 * 5 * 2 * 3);
  // the case from the mockup: the low and the peak rain chance both labeled, both clear
  const spark = Array.from({ length: 24 }, (_, i) => Math.round(shapes['evening peak'](i)));
  const svg = sandbox.sparkSvg(spark, 11, 21, { rain: rains['all wet'], nowMs: CHART_NOW });
  const texts = chartParts(svg).labels.map((l) => l.text);
  assert.ok(texts.includes('78°') && texts.includes('42°') && texts.includes('95%'), `high, low and peak rain are labeled (${texts})`);
});

test('temp chart: rain bars are placed by their hour, not by their place in the list', () => {
  const { sandbox } = newHub();
  const spark = Array.from({ length: 24 }, (_, i) => 60 + i * 0.3);
  const draw = (rain, o = {}) => chartParts(sandbox.sparkSvg(spark, 11, 21, { rain, nowMs: CHART_NOW, ...o })).bars;
  const step = 390 / 23, nowX = Math.round(11 * step * 10) / 10;
  // the first entry is the hour in progress: its bar starts at the "now" guide
  const full = draw(Array.from({ length: 5 }, (_, i) => [hourEnd(i), 50]));
  assert.equal(full.length, 5);
  assert.ok(Math.abs(full[0].x - (nowX + 1)) < 0.2, `first bar starts at now (${full[0].x} vs ${nowX})`);
  assert.ok(Math.abs(full[1].x - full[0].x - step) < 0.2, 'bars are an hour apart');
  // an hour missing from the feed leaves a GAP; the later bars do not slide left
  const gap = draw([[hourEnd(0), 50], [hourEnd(1), 50], [hourEnd(3), 50], [hourEnd(4), 50]]);
  assert.equal(gap.length, 4);
  assert.ok(Math.abs(gap[2].x - full[3].x) < 0.2, 'the bar after a missing hour keeps its own hour');
  // out of order, the same picture
  const mixed = draw([[hourEnd(4), 50], [hourEnd(0), 50], [hourEnd(3), 50], [hourEnd(1), 50]]);
  assert.deepEqual(mixed.map((b) => b.x).sort((a, b) => a - b), gap.map((b) => b.x));
  // hours already over, and hours past the end of the chart, draw nothing
  assert.equal(draw([[hourEnd(-1), 90], [hourEnd(-5), 90]]).length, 0, 'a past hour has no bar');
  assert.equal(draw([[hourEnd(12), 90], [hourEnd(40), 90]]).length, 0, 'an hour past the chart has no bar');
  // the last hour that fits ends at the chart's right edge, never past it
  const last = draw([[hourEnd(11), 90]]);
  assert.equal(last.length, 1);
  assert.ok(last[0].x + last[0].w <= 390, 'the last bar stays inside the chart');
  // a taller chance is a taller bar; under 20% is not drawn
  const tall = draw([[hourEnd(0), 30], [hourEnd(1), 90], [hourEnd(2), 19], [hourEnd(3), 0]]);
  assert.equal(tall.length, 2);
  assert.ok(tall[1].h > tall[0].h * 2.5);
});

test('temp chart: missing or broken hourly rain means no bars and no error', () => {
  const { sandbox } = newHub();
  const spark = Array.from({ length: 24 }, (_, i) => 60 + i * 0.3);
  const plain = sandbox.sparkSvg(spark, 11, 21, { nowMs: CHART_NOW });
  assert.ok(!plain.includes('sp-rain') && !plain.includes('sp-pop'), 'an older feed (no key) draws no bars');
  const bad = [undefined, null, [], 'rain', 7, {}, [null], [[hourEnd(0)]], [[hourEnd(0), null]], [['x', 50]],
    [[hourEnd(0), '50']], [[hourEnd(0), NaN]], [[Infinity, 50]], [[hourEnd(0), 140]], [[hourEnd(0), -5]],
    [{ t: hourEnd(0), p: 50 }], [[hourEnd(0), 50, 1]]];
  for (const rain of bad) {
    let svg;
    assert.doesNotThrow(() => { svg = sandbox.sparkSvg(spark, 11, 21, { rain, nowMs: CHART_NOW }); }, JSON.stringify(rain));
    assert.ok(!svg.includes('sp-rain') && !/NaN|undefined|Infinity/.test(svg), `no bar and no junk for ${JSON.stringify(rain)}`);
  }
  // one good hour among broken ones still draws
  const some = sandbox.sparkSvg(spark, 11, 21, { rain: [null, [hourEnd(1), 70], ['x', 2]], nowMs: CHART_NOW });
  assert.equal((some.match(/class="sp-rain"/g) || []).length, 1);
  // no clock to place them by: no bars, rather than bars in the wrong hours
  assert.ok(!sandbox.sparkSvg(spark, 11, 21, { rain: [[hourEnd(1), 70]] }).includes('sp-rain'));
  assert.ok(!sandbox.sparkSvg(spark, 11, 21, { rain: [[hourEnd(1), 70]], nowMs: NaN }).includes('sp-rain'));
  // and the whole card takes the tile's `rain` through to the chart
  const card = sandbox.weatherCardHtml({ ...WX_GOOD, spark, spark_now: 11, rain: [[hourEnd(0), 80]] }, 21.3, CHART_NOW);
  assert.equal((card.match(/class="sp-rain"/g) || []).length, 1, 'the card passes hourly rain to its chart');
  // e: ...and the feed's sun times, so the card's chart shades the night
  const sunny = sandbox.weatherCardHtml({ ...WX_GOOD, spark, spark_now: 11, sunrise: '06:00', sunset: '20:00' }, 14, CHART_NOW);
  assert.equal((sunny.match(/class="sp-night"/g) || []).length, 2, 'the card passes sunrise and sunset to its chart');
  assert.equal((sunny.match(/class="sp-sun sp-(rise|set)"/g) || []).length, 2);
  assert.ok(!card.includes('sp-night'), 'no sun times, no night shading');
});

test('temp chart: night is shaded between sunset and sunrise, with the sun marks on the base line', () => {
  const { sandbox } = newHub();
  const spark = Array.from({ length: 24 }, (_, i) => 60 + i * 0.3);
  // now 2pm at i=11: the window runs 3am to 2am; sunrise 6, sunset 20
  const svg = sandbox.sparkSvg(spark, 11, 14, { sunrise: 6, sunset: 20 });
  const nights = [...svg.matchAll(/<rect class="sp-night" x="([\d.]+)" y="0" width="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const step = 390 / 23;
  assert.equal(nights.length, 2, 'the end of last night and the start of tonight');
  assert.ok(Math.abs(nights[0][0]) < 0.2 && Math.abs(nights[0][1] - 3 * step) < 0.3, 'last night: 3am to 6am');
  assert.ok(Math.abs(nights[1][0] - 17 * step) < 0.3 && Math.abs(nights[1][0] + nights[1][1] - 390) < 0.3, 'tonight: 8pm to the edge');
  assert.equal((svg.match(/class="sp-sun sp-rise"/g) || []).length, 1);
  assert.equal((svg.match(/class="sp-sun sp-set"/g) || []).length, 1);
  // sun times that are missing or make no sense: no shading, no error
  for (const [sr, ss] of [[null, 20], [6, null], [NaN, 20], [20, 6], ['6', '20'], [undefined, undefined]]) {
    const out = sandbox.sparkSvg(spark, 11, 14, { sunrise: sr, sunset: ss });
    assert.ok(!out.includes('sp-night') && !out.includes('sp-sun'), `no night for ${sr}/${ss}`);
  }
});

test('forecast strip: a rain chance shows beside the icon only when the feed has a real one', () => {
  const { sandbox } = newHub();
  const days = [
    { day: 'Mon', hi: 81, lo: 59, cond: 'Sunny', pp: 5 },
    { day: 'Tue', hi: 84, lo: 62, cond: 'Rain', pp: 60 },
    { day: 'Wed', hi: 78, lo: 61, cond: 'Rain', pp: null },
    { day: 'Thu', hi: 73, lo: 57, cond: 'Rain' },
    { day: 'Fri', hi: 79, lo: 58, cond: 'Rain', pp: 100 },
  ];
  const html = sandbox.wxForecastHtml(days, 'F');
  const cols = html.split('<div class="wf-day').slice(1);
  assert.equal(cols.length, 5);
  const pct = cols.map((c) => { const m = /<span class="wf-pp num">([^<]*)<\/span>/.exec(c); return m ? m[1] : null; });
  // under 20% is left off (a dry day needs no number); missing or null is never shown as 0%
  assert.deepEqual(pct, [null, '60%', null, null, '100%']);
  // every column has the same parts in the same order, percent or not, so the
  // icon is centered by its box and not pushed left by an empty percent slot
  for (const c of cols) {
    assert.match(c, /<div class="wf-ico"><svg class="wx-glyph[^>]*>.*?<\/svg>(<span class="wf-pp num">\d+%<\/span>)?<\/div>/);
  }
  for (const bad of ['sixty', NaN, -3, 140, {}, [], true, Infinity]) {
    const out = sandbox.wxForecastHtml([{ day: 'Mon', hi: 1, lo: 0, pp: bad }, { day: 'Tue', hi: 1, lo: 0 }], 'F');
    assert.ok(!out.includes('wf-pp'), `a rain chance of ${JSON.stringify(bad)} is not shown`);
    assert.ok(!/NaN|undefined|Infinity/.test(out));
  }
  // the week's range bar: each day's bar sits inside the week's coldest to warmest
  const bars = [...html.matchAll(/<span class="wf-bar"><i style="left:(\d+)%;right:(\d+)%"><\/i><\/span>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(bars.length, 5);
  for (const [l, r] of bars) assert.ok(l >= 0 && r >= 0 && l + r < 100, `a real bar (${l}, ${r})`);
  assert.equal(bars[3][0], 0, 'the coldest low starts the scale');
  assert.equal(bars[1][1], 0, 'the warmest high ends it');
});

test('forecast strip: the icon box is centered in its column whether or not it holds a percent', () => {
  const css = readFileSync(join(staticDir, 'styles.css'), 'utf8');
  const rule = /\.wf-ico\s*\{([^}]*)\}/.exec(css);
  assert.ok(rule, '.wf-ico is styled');
  assert.match(rule[1], /display:\s*flex/);
  assert.match(rule[1], /justify-content:\s*center/, 'icon (and percent) are centered as a group');
});

test('weather alert pill: only a live, known-level alert shows, and its text is escaped', () => {
  const { sandbox } = newHub();
  const T = 1767000000000, later = T / 1000 + 3600;
  const pill = (alert) => sandbox.wxAlertHtml(alert, T);
  assert.equal(pill({ event: 'Wind Advisory', level: 'advisory', until: later }), '<span class="wx-alert al-advisory">Wind Advisory</span>');
  assert.match(pill({ event: 'Flood Watch', level: 'watch', until: null }), /al-watch">Flood Watch</, 'no end time given: still live');
  assert.match(pill({ event: 'Tornado Warning', level: 'warning' }), /al-warning/);
  // ended: gone, even though the page still holds the tile that carried it
  assert.equal(pill({ event: 'Wind Advisory', level: 'advisory', until: T / 1000 - 1 }), '');
  assert.equal(pill({ event: 'Wind Advisory', level: 'advisory', until: T / 1000 }), '', 'ending this second counts as ended');
  // an end time that cannot be read: not shown (it may be long over)
  for (const until of ['soon', NaN, {}, '1767003600', Infinity, true]) {
    assert.equal(pill({ event: 'Wind Advisory', level: 'advisory', until }), '', `until ${JSON.stringify(until)}`);
  }
  // unknown or lesser levels, no name, wrong shapes: nothing
  for (const a of [null, undefined, 'Wind Advisory', 7, [], {}, { event: 'X' }, { level: 'warning' },
    { event: '', level: 'warning' }, { event: '   ', level: 'warning' }, { event: 5, level: 'warning' },
    { event: 'Special Weather Statement', level: 'statement' }, { event: 'Hazardous Weather Outlook', level: 'outlook' },
    { event: 'X', level: 'WARNING' }, { event: 'X', level: 'warning" onload="x' }]) {
    assert.equal(pill(a), '', JSON.stringify(a));
  }
  // feed text never becomes markup
  const out = pill({ event: '<img src=x onerror=alert(1)> & "more"', level: 'warning', until: later });
  assert.ok(!out.includes('<img'), 'no tag from the feed');
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt; &amp; /);
  // in the card: the pill rides in the sky, and a frozen feed's stale pill sits with it
  const card = sandbox.weatherCardHtml({ ...WX_GOOD, stale: true, alert: { event: 'Wind Advisory', level: 'advisory', until: later } }, 12, T);
  assert.match(card, /<div class="sky-pills">.*wx-stale.*wx-alert al-advisory.*<\/div>/s);
  const ended = sandbox.weatherCardHtml({ ...WX_GOOD, alert: { event: 'Wind Advisory', level: 'advisory', until: T / 1000 - 60 } }, 12, T);
  assert.ok(!ended.includes('wx-alert'), 'an alert that ended since the last poll is dropped at the next redraw');
  assert.ok(!sandbox.weatherCardHtml(WX_GOOD, 12, T).includes('sky-pills'), 'no pills row when there is nothing to say');
});

test('wind steps: the sky changes speed only when the wind really changes', () => {
  const { sandbox } = newHub();
  const band = sandbox.wxWindBand;
  assert.deepEqual([0, 2.9, 3, 9.9, 10, 19.9, 20, 60].map((w) => band(w)), [0, 0, 1, 1, 2, 2, 3, 3]);
  // no reading is a light breeze, never calm and never a gale
  for (const w of [null, undefined, 'x', NaN, {}]) assert.equal(band(w), 1, String(w));
  // a wind sitting on a boundary keeps the step it had, both ways
  assert.equal(band(10.4, 1), 1, 'just over the line: stay');
  assert.equal(band(9.6, 2), 2, 'just under the line: stay');
  assert.equal(band(11.6, 1), 2, 'clearly past it: move');
  assert.equal(band(8.4, 2), 1);
  // flapping around the line never flips the step
  let b = band(9.8);
  for (const w of [10.2, 9.7, 10.9, 9.1, 10.4, 9.9]) { const next = band(w, b); assert.equal(next, b, `wind ${w}`); b = next; }
  // a jump of two steps is real however close to a line it lands
  assert.equal(band(20.5, 1), 3);
  assert.equal(band(2.8, 2), 0);
  // a broken previous step is ignored
  for (const prev of [null, undefined, -1, 4, 1.5, 'x']) assert.equal(band(10.4, prev), 2, String(prev));
});

test('sky: wind sets the cloud speed and the lean of the rain, and each step is its own loop', () => {
  const { sandbox } = newHub();
  const NOW = 1757950000123;
  const at = (band, cond = 'Rain') => sandbox.skySceneHtml({ ...WX_GOOD, conditions: cond, sunrise: '06:15', sunset: '20:15' }, 12, NOW, { band });
  const dur = (html, c) => Number(new RegExp(`class="sky-cloud ${c}[^"]*" style="[^"]*animation-duration:([\\d.]+)s`).exec(html)[1]);
  const slant = (html) => Number(/--slant:(-?[\d.]+)deg/.exec(html)[1]);
  const speeds = [0, 1, 2, 3].map((b) => dur(at(b), 'c1'));
  for (let i = 1; i < 4; i++) assert.ok(speeds[i] < speeds[i - 1], `stronger wind, faster cloud (${speeds})`);
  const leans = [0, 1, 2, 3].map((b) => slant(at(b)));
  for (let i = 1; i < 4; i++) assert.ok(leans[i] > leans[i - 1], `stronger wind, more lean (${leans})`);
  assert.ok(leans[3] <= 30, 'rain never lies flat');
  // the slowest cloud still crosses in minutes and the fastest is not a blur
  assert.ok(speeds[0] <= 400 && speeds[3] >= 40, `${speeds}`);
  // the card works its own step out from the wind when not told
  assert.equal(dur(sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Rain', wind: 25 }, 12, NOW), 'c1'), speeds[3]);
  assert.equal(dur(sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Rain', wind: null }, 12, NOW), 'c1'), speeds[1]);
  // a redraw a minute later at the SAME step is a minute further on (no jump)
  for (const b of [0, 1, 2, 3]) {
    const delay = (ms) => Number(/class="sky-cloud c1[^"]*" style="[^"]*animation-delay:-([\d.]+)s/.exec(
      sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Rain' }, 12, ms, { band: b }))[1]);
    const p = speeds[b], moved = ((delay(NOW + 60000) - delay(NOW)) % p + p) % p;
    assert.ok(Math.abs(moved - (60 % p)) < 0.002, `step ${b}: a minute later is a minute further (${moved})`);
  }
});

test('sky: each weather and time of day asks for its own picture, sized for the screen', () => {
  const { sandbox } = newHub();
  const NOW = 1757950000123;
  const plate = (conditions, hour, o) => /class="sky-plate" data-plate="([a-z-]+)" style="background-image:url\(([^)]+)\)/.exec(
    sandbox.skySceneHtml({ ...WX_GOOD, conditions, sunrise: '06:00', sunset: '20:00' }, hour, NOW, o));
  const conds = { Sunny: 'clear', 'Partly cloudy': 'partly', Overcast: 'cloudy', 'Light Rain': 'rain',
    Thunderstorms: 'storm', Snow: 'snow', Fog: 'fog', 'Light Drizzle': 'rain', 'Mainly Clear': 'clear' };
  const hours = { dawn: 6.2, day: 13, dusk: 19.8, night: 23.5 };
  const files = new Set(readdirSync(join(staticDir, 'sky')));
  for (const [text, key] of Object.entries(conds)) {
    for (const [phase, hour] of Object.entries(hours)) {
      const m = plate(text, hour);
      assert.ok(m, `${text} at ${phase} draws a plate`);
      assert.equal(m[1], `${key}-${phase}`);
      assert.equal(m[2], `sky/${key}-${phase}-720.webp`);
      assert.equal(plate(text, hour, { big: true })[2], `sky/${key}-${phase}-1200.webp`);
      assert.ok(files.has(`${key}-${phase}-720.webp`) && files.has(`${key}-${phase}-1200.webp`), `${key}-${phase} ships in both sizes`);
    }
  }
  // weather the page does not know falls back to a sky that exists
  const odd = plate('Volcanic ash <b>', 13);
  assert.ok(files.has(odd[2].replace('sky/', '')), 'an unknown condition still gets a real picture');
  assert.ok(!sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Volcanic ash <b>' }, 13, NOW).includes('<b>'));
  // every sprite the sky lays over the plate ships too
  const all = Object.keys(conds).flatMap((c) => Object.values(hours).map((h) =>
    sandbox.skySceneHtml({ ...WX_GOOD, conditions: c, sunrise: '06:00', sunset: '20:00' }, h, NOW)));
  const used = new Set(all.flatMap((h) => [...h.matchAll(/url\(sky\/([^)]+)\)/g)].map((m) => m[1])));
  for (const f of used) assert.ok(files.has(f), `sky/${f} is used by the card and must ship`);
  assert.ok(used.size > 30, `the sweep found the sprites too (${used.size} files)`);
});

test('storm: lightning is rare and soft, a storm only, and never strobes', () => {
  const { sandbox } = newHub();
  const NOW = 1757950000123;
  const storm = sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Thunderstorms' }, 12, NOW);
  assert.equal((storm.match(/class="sky-flash/g) || []).length, 2, 'a near flash and a far one');
  assert.equal((storm.match(/class="sky-bolt"/g) || []).length, 1);
  for (const c of ['Sunny', 'Overcast', 'Rain', 'Heavy rain', 'Snow', 'Fog']) {
    assert.ok(!sandbox.skySceneHtml({ ...WX_GOOD, conditions: c }, 12, NOW).includes('sky-flash'), `${c} has no lightning`);
  }
  // Photosensitivity: the usual limit is three flashes in any one second. This
  // sky stays far under it: each loop holds ONE soft pulse, the loops are most
  // of a minute long, and the two together never give two flashes in a second.
  const css = readFileSync(join(staticDir, 'styles.css'), 'utf8');
  const loops = skyLoopsFromSource();
  assert.ok(loops.flash.period >= 30 && loops.flashB.period >= 30, 'each flash comes less than twice a minute');
  const frames = (name) => {
    const a = css.indexOf(`@keyframes ${name} {`);
    assert.ok(a >= 0, `@keyframes ${name}`);
    let end = css.indexOf('{', a) + 1;
    for (let depth = 1; depth > 0; end++) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
    const body = css.slice(css.indexOf('{', a) + 1, end - 1);
    return [...body.matchAll(/([\d.,%\s]+)\{\s*opacity:\s*([\d.]+)/g)].flatMap((m) =>
      m[1].split(',').map((p) => [parseFloat(p), Number(m[2])])).sort((x, y) => x[0] - y[0]);
  };
  const lit = {};
  for (const [name, key] of [['sky-flash', 'flash'], ['sky-flash-b', 'flashB'], ['sky-bolt', 'flash']]) {
    const f = frames(name);
    assert.ok(f.length >= 3, `${name} has frames`);
    assert.equal(f[0][1], 0, `${name} starts dark`);
    assert.equal(f[f.length - 1][1], 0, `${name} ends dark`);
    const peak = Math.max(...f.map((x) => x[1]));
    if (name !== 'sky-bolt') assert.ok(peak <= 0.5, `${name} is a soft glow, not a white-out (${peak})`);
    // one pulse: brightness rises once and falls once
    let turns = 0;
    for (let i = 1; i < f.length - 1; i++) if ((f[i][1] - f[i - 1][1]) * (f[i + 1][1] - f[i][1]) < 0) turns++;
    assert.equal(turns, 1, `${name} is a single pulse, no flicker (${JSON.stringify(f)})`);
    const on = f.filter((x) => x[1] > 0);
    const from = f[f.findIndex((x) => x[1] > 0) - 1][0], to = f[f.findIndex((x) => x === on[on.length - 1]) + 1][0];
    const secs = ((to - from) / 100) * loops[key].period;
    assert.ok(secs >= 0.5 && secs <= 3, `${name} swells and fades over ${secs.toFixed(2)}s, not a snap`);
    lit[name] = [(from / 100) * loops[key].period, (to / 100) * loops[key].period, loops[key]];
  }
  // the two loops over a full day: their pulses never start within a second of each other
  const starts = [];
  for (const name of ['sky-flash', 'sky-flash-b']) {
    const [from, , loop] = lit[name];
    for (let t = from - loop.offset; t < 86400; t += loop.period) if (t >= 0) starts.push(t);
  }
  starts.sort((a, b) => a - b);
  let closest = Infinity;
  for (let i = 1; i < starts.length; i++) closest = Math.min(closest, starts[i] - starts[i - 1]);
  assert.ok(closest >= 2, `two flashes are never closer than 2s (closest ${closest.toFixed(2)}s)`);
  // and none of it under reduced motion
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.sky-flash[^{]*\{[^}]*(display:\s*none|animation:\s*none)/s, 'no flash under reduced motion');
  assert.match(reduced, /\.sky-bolt[^{]*\{[^}]*(display:\s*none|animation:\s*none)/s, 'no bolt under reduced motion');
});

// A tiny page for the plate keeper: just enough element to move plates about.
function plateRig() {
  const h = newHub();
  const images = [];
  h.sandbox.Image = class { constructor() { images.push(this); } set src(v) { this._src = v; } get src() { return this._src; } };
  const timers = [];
  h.sandbox.setTimeout = (fn) => { timers.push(fn); return timers.length; };
  const mk = (name, url, delay) => ({
    _attrs: { 'data-plate': name }, style: { backgroundImage: `url(${url})`, animationDelay: delay, opacity: '' },
    classList: makeClassList(), parentNode: null, offsetWidth: 1,
    getAttribute(k) { return this._attrs[k]; },
  });
  const draw = (name, url, delay = '-10s') => {
    const plate = mk(name, url, delay);
    const sky = {
      kids: [plate],
      replaceChild(a, b) { this.kids[this.kids.indexOf(b)] = a; a.parentNode = this; b.parentNode = null; },
      insertBefore(a, before) { const i = before ? this.kids.indexOf(before) : this.kids.length; this.kids.splice(i < 0 ? this.kids.length : i, 0, a); a.parentNode = this; },
      removeChild(a) { this.kids.splice(this.kids.indexOf(a), 1); a.parentNode = null; },
    };
    plate.parentNode = sky;
    Object.defineProperty(plate, 'nextSibling', { get() { const p = this.parentNode; return p ? p.kids[p.kids.indexOf(this) + 1] || null : null; } });
    h.sandbox.skyPlateSync({ querySelector: (sel) => (sel === '.sky-plate' ? sky.kids.find((k) => k === plate) || plate : null) });
    return { plate, sky };
  };
  return Object.assign(h, { images, timers, draw });
}

test('sky picture: a redraw with the same sky keeps the painted picture (no flash each minute)', () => {
  const rig = plateRig();
  const a = rig.draw('rain-day', 'sky/rain-day-720.webp', '-10s');
  assert.deepEqual(a.sky.kids, [a.plate]);
  assert.equal(a.plate.style.opacity, '0', 'a first picture waits, unseen, until it has loaded');
  rig.images[0].onload();
  assert.equal(a.plate.style.opacity, '', 'then it shows');
  const made = rig.images.length;
  // the 60 second redraw: a brand new element arrives for the same picture
  const b = rig.draw('rain-day', 'sky/rain-day-720.webp', '-70s');
  assert.deepEqual(b.sky.kids, [a.plate], 'the already-painted element is put back in place of the new one');
  assert.equal(a.plate.style.animationDelay, '-70s', 'and takes the new stamp, so its slow drift carries on');
  assert.equal(a.plate.style.opacity, '');
  assert.equal(rig.images.length, made, 'nothing is fetched again');
  // and again, many times: still the one element
  for (let i = 0; i < 5; i++) assert.deepEqual(rig.draw('rain-day', 'sky/rain-day-720.webp').sky.kids, [a.plate]);
});

test('sky picture: a change of weather or time of day fades the old picture out over the new one', () => {
  const rig = plateRig();
  const a = rig.draw('rain-day', 'sky/rain-day-720.webp');
  rig.images[0].onload();
  const b = rig.draw('rain-dusk', 'sky/rain-dusk-720.webp');
  assert.deepEqual(b.sky.kids, [b.plate, a.plate], 'the old picture is laid over the new one');
  assert.ok(!a.plate.classList.contains('out'), 'and stays fully shown while the new one loads');
  assert.equal(b.plate.style.opacity, '', 'the new one sits underneath at full strength');
  const probe = rig.images.find((i) => i.src === 'sky/rain-dusk-720.webp' && i.onload);
  probe.onload();
  assert.ok(a.plate.classList.contains('out'), 'once loaded, the old one fades');
  assert.deepEqual(b.sky.kids, [b.plate, a.plate], 'it is still there during the fade');
  rig.timers.forEach((fn) => fn());
  assert.deepEqual(b.sky.kids, [b.plate], 'and is taken away after it');
  // the same weather on a sharper screen is a different file: also a fade, not a pop
  const c = rig.draw('rain-dusk', 'sky/rain-dusk-1200.webp');
  assert.deepEqual(c.sky.kids, [c.plate, b.plate]);
});

test('sky picture: only the picture in use and the next time of day are fetched', () => {
  const rig = plateRig();
  rig.draw('cloudy-dawn', 'sky/cloudy-dawn-720.webp');
  assert.deepEqual(rig.images.map((i) => i.src).sort(), ['sky/cloudy-dawn-720.webp', 'sky/cloudy-day-720.webp']);
  rig.images[0].onload();
  rig.draw('cloudy-dawn', 'sky/cloudy-dawn-720.webp');
  rig.draw('cloudy-dawn', 'sky/cloudy-dawn-720.webp');
  assert.equal(rig.images.length, 2, 'redraws fetch nothing more');
  rig.draw('cloudy-day', 'sky/cloudy-day-720.webp');
  const srcs = rig.images.map((i) => i.src);
  assert.ok(srcs.includes('sky/cloudy-dusk-720.webp'), 'the next one after that is lined up');
  assert.ok(!srcs.some((s) => /night|rain|storm|snow|fog|clear|partly/.test(s)), `nothing else is fetched (${srcs})`);
  // night wraps round to dawn
  rig.draw('fog-night', 'sky/fog-night-1200.webp');
  assert.ok(rig.images.map((i) => i.src).includes('sky/fog-dawn-1200.webp'));
});

test('sky picture: one that will not load leaves a readable sky, is tried again, and is reported once', () => {
  const rig = plateRig();
  const warned = [];
  rig.sandbox.console = { ...rig.sandbox.console, warn: (m) => warned.push(String(m)) };
  const probes = (url) => rig.images.filter((i) => i.src === url && i.onerror);
  const a = rig.draw('snow-day', 'sky/snow-day-720.webp');
  probes('sky/snow-day-720.webp')[0].onerror();
  assert.equal(warned.length, 1);
  assert.match(warned[0], /snow-day-720\.webp/);
  assert.deepEqual(a.sky.kids, [a.plate], 'the card is left standing');
  // the fallback sky is plain CSS under the plate: every weather and time of day has one
  const css = readFileSync(join(staticDir, 'styles.css'), 'utf8');
  for (const k of ['day', 'dawn', 'dusk', 'night']) {
    assert.match(css, new RegExp(`\\.sky\\.ph-${k}\\s*\\{[^}]*background:\\s*linear-gradient`), `.sky.ph-${k} has a sky color of its own`);
    assert.match(rig.sandbox.skySceneHtml({ ...WX_GOOD, sunrise: '06:00', sunset: '20:00' }, { day: 13, dawn: 6.2, dusk: 19.8, night: 23 }[k], 0),
      new RegExp(`class="sky[^"]* ph-${k}[ "]`), `the ${k} sky carries it`);
  }
  // the next redraw (a minute later) asks for the picture again: the failed
  // element is NOT kept as if it were painted
  const a2 = rig.draw('snow-day', 'sky/snow-day-720.webp');
  assert.deepEqual(a2.sky.kids, [a2.plate], 'the fresh element stays; the failed one is not put back');
  assert.equal(probes('sky/snow-day-720.webp').length, 2, 'the picture is asked for again');
  assert.equal(a2.plate.style.opacity, '0', 'and waits unseen, as on a first paint');
  // still failing: no second warning for the same address
  probes('sky/snow-day-720.webp')[1].onerror();
  rig.draw('snow-day', 'sky/snow-day-720.webp');
  probes('sky/snow-day-720.webp')[2].onerror();
  assert.equal(warned.length, 1, 'one warning for each address, not one a minute');
  // a change of sky never dissolves from a failed element (it shows nothing)
  const b = rig.draw('clear-day', 'sky/clear-day-720.webp');
  assert.deepEqual(b.sky.kids, [b.plate], 'the failed picture is not laid over the new one');
  probes('sky/clear-day-720.webp')[0].onerror();
  assert.equal(warned.length, 2, 'a different address is its own warning');
  // once it loads, it is kept like any other, and a later failure is reported again
  const c = rig.draw('clear-day', 'sky/clear-day-720.webp');
  probes('sky/clear-day-720.webp')[1].onload();
  assert.equal(c.plate.style.opacity, '');
  assert.deepEqual(rig.draw('clear-day', 'sky/clear-day-720.webp').sky.kids, [c.plate], 'a loaded picture is kept through redraws');
  // a failed CHANGE from a good picture drops the good one too, so a clear sky never sits under "Snow"
  const d = rig.draw('snow-day', 'sky/snow-day-720.webp');
  assert.deepEqual(d.sky.kids, [d.plate, c.plate]);
  rig.images.filter((i) => i.src === 'sky/snow-day-720.webp' && i.onerror).pop().onerror();
  rig.timers.forEach((fn) => fn());
  assert.deepEqual(d.sky.kids, [d.plate]);
  assert.equal(warned.length, 2, 'snow-day was already reported and has not loaded since');
});

test('sky picture: the outgoing picture keeps its slow pan through the change', () => {
  // It is put back into a rebuilt card, which restarts its pan from its
  // stamp; with last minute's stamp it would jump back by up to a minute.
  const rig = plateRig();
  const a = rig.draw('rain-day', 'sky/rain-day-720.webp', '-100.000s');
  rig.images[0].onload();
  const b = rig.draw('rain-dusk', 'sky/rain-dusk-720.webp', '-160.000s');
  assert.deepEqual(b.sky.kids, [b.plate, a.plate]);
  assert.equal(a.plate.style.animationDelay, '-160.000s', 'the old picture takes this redraw\'s stamp');
});

test('sky picture: a page that cannot move elements, or has no sky, is left alone', () => {
  const { sandbox } = newHub();
  for (const host of [null, undefined, {}, { querySelector: () => null },
    { querySelector: () => ({ parentNode: null }) },
    { querySelector: () => ({ parentNode: {}, getAttribute: () => 'rain-day', style: {} }) },
    { querySelector: () => ({ parentNode: { replaceChild() {}, insertBefore() {} }, style: {} }) }]) {
    assert.doesNotThrow(() => sandbox.skyPlateSync(host));
  }
});

// The real poll path: renderWeather into a weather slot, as the page does.
function weatherRig(setup = () => {}) {
  const h = newHub();
  setup(h);
  const slot = h.document.createElement('div');
  slot._id = 'weather-slot';
  h.document.body.appendChild(slot);
  const renderAt = (wx, ms) => {
    vm.runInContext(`globalThis.__realNow = Date.now; Date.now = () => ${ms};`, h.sandbox);
    try { h.sandbox.renderWeather(wx); } finally { vm.runInContext('Date.now = globalThis.__realNow;', h.sandbox); }
    return slot.innerHTML;
  };
  return Object.assign(h, { slot, renderAt });
}

test('renderWeather: a second draw keeps the painted sky picture element', () => {
  const rig = weatherRig();
  const wx = { ...WX_GOOD, conditions: 'Overcast' };
  const t0 = 1757950000123;
  rig.renderAt(wx, t0);
  const first = rig.slot.querySelector('.sky-plate');
  assert.ok(first, 'the card draws a sky picture');
  const html = rig.renderAt(wx, t0 + 60000);
  const second = rig.slot.querySelector('.sky-plate');
  assert.equal(second, first, 'the redraw puts the painted element back (no flash each minute)');
  assert.equal(rig.slot.querySelectorAll('.sky-plate').length, 1);
  // and it carries the new minute's stamp, so its slow pan carries on
  const stamp = /class="sky-plate"[^>]*animation-delay:(-[\d.]+s)/.exec(html)[1];
  assert.equal(first.style.animationDelay, stamp);
  // a different sky is a different element
  rig.renderAt({ ...wx, conditions: 'Snow' }, t0 + 120000);
  assert.notEqual(rig.slot.querySelector('.sky-plate'), first);
});

test('renderWeather: a wind on a step boundary keeps the clouds at one speed', () => {
  const rig = weatherRig();
  const dur = (html) => /class="sky-cloud c1[^"]*" style="[^"]*animation-duration:([\d.]+)s/.exec(html)[1];
  const wx = (wind) => ({ ...WX_GOOD, conditions: 'Overcast', wind, wind_unit: 'mph' });
  const t0 = 1757950000123;
  const a = dur(rig.renderAt(wx(9.8), t0));
  const b = dur(rig.renderAt(wx(10.4), t0 + 60000));
  assert.equal(b, a, '9.8 then 10.4 mph straddles the 10 mph line: the step in use is kept');
  // (drawn cold, 10.4 is the next step up: this is the remembered step at work)
  assert.notEqual(dur(weatherRig().renderAt(wx(10.4), t0)), a);
  const c = dur(rig.renderAt(wx(14), t0 + 120000));
  assert.ok(Number(c) < Number(a), 'a real rise in the wind does speed them up');
  // the step is forgotten when the feed goes away, not carried into the next weather
  rig.renderAt({ available: false }, t0 + 180000);
  assert.equal(dur(rig.renderAt(wx(10.4), t0 + 240000)), dur(weatherRig().renderAt(wx(10.4), t0)));
});

test('renderWeather: the wall and the phone each get their own chart size and picture size', () => {
  const wx = { ...WX_GOOD, conditions: 'Overcast' };
  const t0 = 1757950000123;
  const parts = (html) => [/viewBox="([^"]+)"/.exec(html)[1], /url\(sky\/[a-z-]+-(\d+)\.webp\)/.exec(html)[1]];
  // the wall: an ordinary screen (one device pixel to a CSS pixel)
  const wall = weatherRig((h) => { h.sandbox.window.devicePixelRatio = 1; });
  assert.deepEqual(parts(wall.renderAt(wx, t0)), ['0 0 390 62', '720']);
  // a phone: the narrow layout, its taller chart and the larger picture
  const phone = weatherRig((h) => { h.sandbox.window.matchMedia = (q) => ({ matches: q === '(max-width: 1000px)' }); });
  assert.deepEqual(parts(phone.renderAt(wx, t0)), ['0 0 326 84', '1200']);
  // a sharp wide screen: the wall's chart, the larger picture
  const sharp = weatherRig((h) => { h.sandbox.window.devicePixelRatio = 2; });
  assert.deepEqual(parts(sharp.renderAt(wx, t0)), ['0 0 390 62', '1200']);
  // no reading of the screen at all: the wall's
  assert.deepEqual(parts(weatherRig().renderAt(wx, t0)), ['0 0 390 62', '720']);
});

test('sky: the sun and the moon ride their arc, and the next turn of the sun is named', () => {
  const { sandbox } = newHub();
  const NOW = 1757950000123;
  const sky = (hour, over = {}) => sandbox.skySceneHtml({ ...WX_GOOD, sunrise: '06:00', sunset: '20:00', ...over }, hour, NOW);
  const at = (html, cls) => { const m = new RegExp(`class="${cls}" style="left:([\\d.]+)%;top:([\\d.]+)%"`).exec(html); return m && [Number(m[1]), Number(m[2])]; };
  const sun = [7, 13, 18].map((h) => at(sky(h), 'sky-sunpos'));
  assert.ok(sun.every(Boolean), 'the sun is drawn through the day');
  assert.ok(sun[0][0] < sun[1][0] && sun[1][0] < sun[2][0], `the sun moves left to right (${sun.map((p) => p[0])})`);
  assert.ok(sun[1][1] < sun[0][1] && sun[1][1] < sun[2][1], 'and is highest at midday');
  const moon = [21, 1, 5].map((h) => at(sky(h), 'sky-moonpos'));
  assert.ok(moon.every(Boolean), 'the moon is drawn through the night');
  assert.ok(moon[0][0] < moon[1][0] && moon[1][0] < moon[2][0], `the moon moves left to right, across midnight (${moon.map((p) => p[0])})`);
  assert.ok(moon[1][1] < moon[0][1] && moon[1][1] < moon[2][1], 'and is highest in the middle of the night');
  for (const p of [...sun, ...moon]) assert.ok(p[0] >= 0 && p[0] <= 100 && p[1] >= 0 && p[1] <= 100, 'inside the sky');
  assert.ok(!sky(13).includes('sky-moonpos') && !sky(1).includes('sky-sunpos'));
  // no disc behind full cloud
  assert.ok(!sky(13, { conditions: 'Overcast' }).includes('sky-sunpos'));
  // the corner names what comes next, from the feed's own times
  assert.match(sky(12), /<div class="sunev num">Sunset 8:00p<\/div>/);
  assert.match(sky(23), /<div class="sunev num">Sunrise 6:00a<\/div>/);
  assert.match(sky(3), /Sunrise 6:00a/);
  // no sun times from the feed: no label (the sun is still placed, from the fixed pair)
  for (const over of [{ sunrise: null, sunset: null }, { sunrise: undefined, sunset: undefined }, { sunrise: '20:00', sunset: '06:00' }, { sunset: null }]) {
    const html = sky(12, over);
    assert.ok(!html.includes('sunev'), `no label for ${JSON.stringify(over)}`);
    assert.ok(at(html, 'sky-sunpos'), 'the sun still has a place');
  }
});

test('sky: light rain thins the rain out, heavy rain and storms do not', () => {
  const { sandbox } = newHub();
  const rain = (conditions) => /<span class="(sky-rain[^"]*)"[^>]*>(<i )?/.exec(
    sandbox.skySceneHtml({ ...WX_GOOD, conditions }, 12, 1757950000123));
  for (const c of ['Light Rain', 'Light Drizzle', 'light rain showers']) {
    const m = rain(c);
    assert.equal(m[1], 'sky-rain light', c);
    assert.equal(m[2], undefined, `${c} has no third, nearer layer`);
  }
  assert.equal(rain('Rain')[1], 'sky-rain');
  assert.equal(rain('Rain')[2], undefined);
  for (const c of ['Heavy rain', 'Thunderstorms', 'Light thunderstorms', 'Heavy Rain Showers']) {
    const m = rain(c);
    assert.equal(m[1], 'sky-rain', `${c} is not thinned`);
    assert.equal(m[2], '<i ', `${c} has the third layer`);
  }
  const snow = (conditions) => /<span class="(sky-snow[^"]*)"/.exec(sandbox.skySceneHtml({ ...WX_GOOD, conditions }, 12, 1757950000123))[1];
  assert.equal(snow('Light snow'), 'sky-snow light');
  assert.equal(snow('Snow'), 'sky-snow');
});

test('wind in another unit is turned into mph for the sky and the gust rule, and shown as the feed gives it', () => {
  const { sandbox } = newHub();
  const band = sandbox.wxWindBand;
  // 30 km/h is 18.6 mph (windy), not a 30 mph gale; 6 m/s is 13.4 mph; 20 kn is 23 mph
  assert.equal(band(30, null, 'km/h'), 2);
  assert.equal(band(30, null, 'mph'), 3);
  assert.equal(band(30), 3, 'no unit given is mph');
  assert.equal(band(6, null, 'm/s'), 2);
  assert.equal(band(20, null, 'kn'), 3);
  assert.equal(band(4, null, 'KM/H'), 0, 'the unit is read in any letter case (2.5 mph is calm)');
  for (const u of ['kph', 'kmh', ' km/h ']) assert.equal(band(30, null, u), 2, u);
  for (const u of [null, undefined, '', 'furlongs', 7, {}]) assert.equal(band(30, null, u), 3, `unit ${String(u)} is taken as mph`);
  assert.equal(sandbox.wxWindMph(null, 'km/h'), null);
  // the sky works it out from the tile's own unit
  const dur = (wx) => /class="sky-cloud c1[^"]*" style="[^"]*animation-duration:([\d.]+)s/.exec(
    sandbox.skySceneHtml({ ...WX_GOOD, conditions: 'Overcast', ...wx }, 12, 1757950000123))[1];
  assert.equal(dur({ wind: 30, wind_unit: 'km/h' }), dur({ wind: 18.6, wind_unit: 'mph' }));
  assert.notEqual(dur({ wind: 30, wind_unit: 'km/h' }), dur({ wind: 30, wind_unit: 'mph' }));
  // the gust rule: 8 mph over the steady wind, whatever the unit
  const word = (over) => /<div class="rd-k">Wind<\/div>(?:<div class="rd-w">([^<]*)<\/div>)?/.exec(
    sandbox.wxReadingsHtml({ ...WX_GOOD, wind_dir: 'SE', ...over }))[1];
  assert.equal(word({ wind: 20, wind_gust: 30, wind_unit: 'km/h' }), 'From SE', '10 km/h over is only 6 mph over');
  assert.equal(word({ wind: 20, wind_gust: 34, wind_unit: 'km/h' }), 'Gusts 34', '14 km/h over is 8.7 mph over; shown in km/h');
  assert.equal(word({ wind: 5, wind_gust: 9, wind_unit: 'm/s' }), 'Gusts 9', '4 m/s over is 8.9 mph over');
  assert.equal(word({ wind: 1.2, wind_unit: 'km/h' }), 'Calm', '1.2 km/h is under 1 mph');
  assert.equal(word({ wind: 1.2, wind_unit: 'mph' }), 'From SE');
  // the number on the card is the feed's own, in its own unit
  assert.match(sandbox.wxReadingsHtml({ ...WX_GOOD, wind: 30, wind_unit: 'km/h' }), /<div class="rd-v num">30<small> km\/h<\/small><\/div>/);
});

test('the card stops its motion while the page is hidden, and redraws when it comes back', () => {
  const css = readFileSync(join(staticDir, 'styles.css'), 'utf8');
  const rule = /\.wx-hidden \.wx \*[^{]*\{([^}]*)\}/.exec(css);
  assert.ok(rule, 'a hidden page has a rule for the card');
  assert.match(rule[1], /animation-play-state:\s*paused/);
  // the page sets it: fire the real listener
  const rig = weatherRig();
  const root = rig.document.documentElement;
  root.classList = makeClassList();
  vm.runInContext(`weatherData = ${JSON.stringify({ ...WX_GOOD, conditions: 'Overcast' })};`, rig.sandbox);
  rig.document.visibilityState = 'hidden';
  rig.fire('visibilitychange');
  assert.ok(root.classList.contains('wx-hidden'), 'hidden: the class goes on');
  assert.equal(rig.slot.innerHTML, '', 'a hidden page is not redrawn');
  rig.document.visibilityState = 'visible';
  rig.fire('visibilitychange');
  assert.ok(!root.classList.contains('wx-hidden'), 'visible again: the class comes off');
  assert.match(rig.slot.innerHTML, /class="card wx"/, 'and the card is drawn fresh, on the clock');
});

// ------------------------------------------------------------ the right now line
function nowHub() {
  const h = newHub();
  vm.runInContext(readFileSync(join(staticDir, 'now.js'), 'utf8'), h.sandbox);
  const T = new Date(2026, 11, 22, 17, 0).getTime();
  const at = (min) => new Date(T + min * 60000).toISOString();
  const chores = (done, open, more = {}) => [
    ...Array.from({ length: done }, () => ({ kind: 'house', done: true })),
    ...Array.from({ length: open }, () => ({ kind: 'house', done: false, ...more }))];
  const who = (name, done, open, over = {}) => ({ person: { id: 1, name }, away: false, chores: chores(done, open), ...over });
  h.say = (src = {}, now = T) => h.sandbox.nowItems({ hub: { date: 'D', people: [], ...src.hub },
    laundry: { available: true, machines: src.machines || [] },
    fleet: { available: true, printer: src.printer }, on: src.on || (() => true), today: src.today || 'D',
    hubStale: src.hubStale, fleetStale: src.fleetStale, down: src.down }, now)
    .map((i) => `${i.title} ${i.text || (i.who || []).map((w) => w.name).join(' and ')}${i.tone ? ` [${i.tone}]` : ''}`);
  return Object.assign(h, { T, at, who, chores });
}
const evs = (...list) => ({ hub: { calendar: { events: list } } });

test('right now: an event shows from 90 minutes out, then until it ends', () => {
  const { say, at } = nowHub();
  const ev = (from, to, over = {}) => ({ id: 'e', title: 'Guitar', start_ts: at(from), end_ts: at(to), ...over });
  assert.deepEqual([...say(evs(ev(91, 120)))], []);
  assert.deepEqual([...say(evs(ev(90, 120)))], ['Guitar in 1h 30m']);
  assert.deepEqual([...say(evs(ev(60, 90)))], ['Guitar in 1h']);
  assert.deepEqual([...say(evs(ev(12, 60)))], ['Guitar in 12 min [warn]']);
  assert.deepEqual([...say(evs(ev(-10, 30)))].map((s) => s.slice(0, 13)), ['Guitar until ']);
  assert.deepEqual([...say(evs(ev(-30, 0)))], [], 'over');
  assert.deepEqual([...say(evs(ev(-60, 420)))], [], 'a work day is not right now');
  assert.deepEqual([...say(evs(ev(10, 20, { all_day: 1 }), { id: 'x' }, null))], []);
  assert.deepEqual([...say(evs(ev(-5, 60, { title: 'On' }), ev(40, 60, { title: 'Later' }), ev(20, 60, { title: 'Next' })))],
    ['Next in 20 min', 'Later in 40 min'], 'soonest first, two at most');
});

test('right now: laundry speaks up when it wants hands, not while it turns', () => {
  const { say, at } = nowHub();
  const m = (phase, over = {}) => say({ machines: [{ kind: 'washer', label: 'Washer', phase, ...over }] })[0];
  assert.equal(m('done'), 'Washer is done [good]');
  assert.equal(m('waiting'), 'Washer has a load waiting [warn]');
  assert.equal(m('error'), 'Washer needs a look [crit]');
  assert.equal(m('running', { finishes_at: at(8) }), 'Washer done in 8 min');
  assert.equal(m('running', { finishes_at: at(11) }), undefined);
  assert.equal(m('running', { finishes_at: at(-1) }), 'Washer done any minute');
  assert.equal(m('running', { finishes_at: at(8), status: 'detecting' }), undefined, 'not a real time yet');
  for (const quiet of ['idle', 'offline', 'paused', 'reserved', 'running']) assert.equal(m(quiet), undefined, quiet);
});

test('right now: the printer speaks up for trouble and the last ten minutes', () => {
  const { say } = nowHub();
  const p = (printer, fleetStale) => say({ printer: printer && { online: true, ...printer }, fleetStale })[0];
  assert.equal(p({ state: 'RUNNING', remainingMinutes: 9 }), 'Print done in 9 min');
  assert.equal(p({ state: 'RUNNING', remainingMinutes: 480 }), undefined);
  assert.equal(p({ state: 'RUNNING', remainingMinutes: null }), undefined);
  assert.equal(p({ state: 'RUNNING', remainingMinutes: 480, errorCode: 'x' }), 'Printer needs a look [crit]');
  assert.equal(p({ state: 'FAILED' }), 'Printer needs a look [crit]');
  assert.equal(p({ state: 'PAUSE' }), 'Print is paused [warn]');
  assert.equal(p({ state: 'FINISH' }), undefined, 'it stays finished for days');
  assert.equal(p({ state: 'FAILED', online: false }), undefined);
  assert.equal(p(null), undefined);
  assert.equal(p({ state: 'RUNNING', remainingMinutes: 5, online: null }), undefined, 'the card says unknown');
  assert.equal(p({ state: 'RUNNING', remainingMinutes: 9 }, true), undefined, 'old minutes do not count down');
  assert.equal(p({ state: 'FAILED' }, true), 'Printer needs a look [crit]');
});

test('right now: chores and personal goals left after 4pm, nobody who is away', () => {
  const { say, T, who, chores } = nowHub();
  const c = (people, now, over) => say({ hub: { people, ...over } }, now)[0];
  assert.equal(c([who('Ava', 1, 2), who('Milo', 3, 0)]), '2 chores left Ava');
  assert.equal(c([who('Ava', 1, 2), who('Milo', 3, 1)]), '3 chores left Ava and Milo');
  assert.equal(c([who('Ava', 0, 1), who('Milo', 0, 1), who('Ruby', 0, 1)]), '3 chores left Ava and Milo and Ruby');
  assert.equal(c([who('Ava', 0, 1), who('Milo', 0, 1), who('Ruby', 0, 1), who('Theo', 0, 1)]), '4 chores left for 4 people');
  assert.equal(c([who('Ava', 0, 1)]), '1 chore left Ava');
  assert.equal(c([who('Ava', 0, 1)], T - 2 * 3600e3), undefined, 'not at 3pm');
  assert.equal(c([who('Ava', 0, 1)], T - 61 * 60e3), undefined, '3:59');
  assert.equal(c([who('Ava', 0, 1)], T - 60 * 60e3), '1 chore left Ava', '4:00');
  assert.equal(c([who('Ava', 2, 0)], T - 8 * 3600e3), 'Chores all done [good]', 'good news any time');
  assert.equal(c([who('Ava', 2, 0), who('Milo', 4, 0, { away: true })]), 'Chores all done [good]');
  assert.equal(c([who('Ava', 2, 0), who('Milo', 0, 1, { away: true })]), undefined, 'one is open on an away card');
  assert.equal(c([who('Ava', 0, 1), who('Milo', 0, 4, { away: true })]), '1 chore left Ava');
  const goal = (done) => ({ personal: true, done });
  assert.equal(c([who('Ava', 1, 0, { chores: [...chores(1, 0), goal(false)] })]), '1 goal left Ava', 'chores done, a goal is not');
  assert.equal(c([who('Ava', 0, 1), who('Milo', 0, 0, { chores: [...chores(1, 1), goal(false), goal(false)] })]), '2 chores, 2 goals left Ava and Milo');
  assert.equal(c([who('Ava', 0, 0, { chores: [goal(false)] }), who('Milo', 0, 0, { chores: [goal(false), goal(false)] })]), '3 goals left Ava and Milo', 'goals add up across people');
  assert.equal(c([who('Ava', 2, 0), who('Milo', 0, 1, { away: true }), who('Ruby', 1, 0, { away: true })]), undefined, 'a second away person does not hide the first');
  assert.equal(c([who('Ava', 1, 0, { chores: [...chores(1, 0), goal(true)] })]), 'Chores all done [good]');
  assert.equal(c([who('Ava', 0, 0, { chores: [goal(true)] })]), 'Chores all done [good]', 'a day of only goals');
  assert.equal(c([who('Ava', 1, 0), who('Milo', 0, 0, { away: true, chores: [goal(false)] })]), 'Chores all done [good]', 'a goal waits while they are away');
  assert.equal(c([who('Ava', 1, 0, { chores: chores(1, 1, { locked: true }) })]), 'Chores all done [good]');
  assert.equal(c([who('Ava', 0, 0)]), undefined, 'a day without chores is not all done');
  assert.equal(c([who('Ava', 0, 1)], T, { date: 'yesterday' }), undefined, 'an answer from yesterday');
  assert.equal(c([who('Ava', 0, 1)], T, { away_ok: false }), undefined, 'who is away is not known');
  assert.deepEqual([...say({ hub: { people: [who('Ava', 0, 1)] }, hubStale: true })], [], 'an old answer');
});

test('right now: the chores count is big, with each person in their own color', () => {
  const { sandbox, who, chores } = nowHub();
  const goal = { personal: true, done: false };
  const people = [who('Milo', 1, 2, { person: { id: 2, name: 'M<i>lo', color: '#3E9BE8' }, chores: [...chores(1, 2), goal] }),
    who('Ava', 0, 1, { person: { id: 1, name: 'Ava', color: 'red;x' } })];
  const [item] = sandbox.nowItems({ hub: { date: 'D', people }, on: () => true, today: 'D' }, new Date(2026, 11, 21, 17).getTime());
  assert.deepEqual([...item.who].map((w) => w.n), [3, 1], 'goals are in a person\'s own number, in the family\'s order');
  const html = sandbox.nowHtml([item]);
  assert.match(html, /<b><i class="now-num">4<\/i> left to do<\/b>/, 'chores and goals are one total');
  assert.equal(html.match(/now-num/g).length, 1, 'and it is the only number in a circle');
  assert.equal(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), '4 left to do M&lt;i&gt;lo 3 Ava 1', 'and nothing else is said');
  assert.match(html, /style="--pc:#3E9BE8">M&lt;i&gt;lo <i>3<\/i><\/span>/, 'the name comes before its share');
  assert.doesNotMatch(html, /red;x/, 'a bad color never reaches the style');
  assert.match(html, /aria-label="3 chores, 1 goal left. M&lt;i&gt;lo 3, Ava 1"/);
  assert.match(html, /<button class="now-item now-count" type="button" data-now="chores"/, 'a tap still opens the chores');
  const many = sandbox.nowHtml([{ ...item, who: [], text: 'for 4 people' }]);
  assert.match(many, /aria-label="3 chores, 1 goal left for 4 people"/);
  assert.match(many, /now-text">for 4 people</);
  const only = (counts, name) => sandbox.nowHtml([{ ...item, counts, who: [{ name, n: counts[0][0] }] }]);
  assert.match(only([[2, 'chores']], 'Ava'), /<i class="now-num">2<\/i> chores left<\/b><span class="now-whos"><span[^>]*>Ava<\/span>/, 'one person is not counted twice');
  assert.match(only([[1, 'goal']], 'Ava'), /<i class="now-num">1<\/i> goal left</);
});

test('right now: offline says since when, ahead of everything', () => {
  const { say, T, who } = nowHub();
  const src = { hub: { people: [who('Ava', 0, 1)] }, printer: { online: true, state: 'FAILED' } };
  assert.deepEqual([...say({ ...src, down: T - 3 * 3600e3 - 2 * 60e3 })].slice(0, 2), ['Offline since 1:58pm [crit]', 'Printer needs a look [crit]']);
  assert.equal(say({ down: T - 20 * 3600e3 })[0], 'Offline since Mon 9:00pm [crit]', 'yesterday names the day');
  assert.equal(say({ down: T - 8 * 86400e3 })[0], 'Offline since Dec 14 5:00pm [crit]', 'last week is not this Monday');
  assert.doesNotMatch([...say({ ...src, down: null })].join(), /Offline/);
  assert.doesNotMatch([...say({ hub: { people: [who('Ava', 2, 0)] }, down: T - 60e3 })].join(), /Chores/, 'chores may have changed since');
});

test('offline: a lost hub puts the time in the top line, and a first load says so in words', async () => {
  const h = nowHub(), run = (code) => vm.runInContext(code, h.sandbox);
  const el = h.document.createElement('div'); el.id = 'now'; el.hidden = true; h.document.body.appendChild(el);
  h.sandbox.fetch = async () => { throw new Error('offline'); };
  run('hubData = null');
  await run('poll()');
  assert.match(h.document.getElementById('people').innerHTML, /Can’t reach the hub\. Trying again\./);
  run('hubDataAt = new Date(2026, 0, 5, 13, 58).getTime(); hubData = { date: "x", people: [] }');
  h.document.getElementById('people').innerHTML = 'chores';
  await run('poll()');
  assert.equal(el.hidden, false);
  assert.match(el.innerHTML, /data-now="offline".*since Jan 5 1:58pm/, 'the last answer, not the failure');
  assert.equal(h.document.getElementById('people').innerHTML, 'chores', 'the last known chores stay up');
  let asked = 0, fail;
  h.sandbox.fetch = () => { asked++; return new Promise((_, no) => { fail = no; }); };
  const tap = () => h.fire('click', { target: { closest: (s) => (s === '[data-now]' ? { dataset: { now: 'offline' } } : null) } });
  tap(); tap();
  assert.equal(asked, 1, 'a tap asks again, once at a time');
  fail(new Error('offline'));
  await new Promise((r) => setTimeout(r, 5));
  tap();
  assert.equal(asked, 2);
});

test('right now: trouble first, three at most, and a switched-off source is silent', () => {
  const { say, at, who } = nowHub();
  const src = { ...evs({ id: 'e', title: 'Guitar', start_ts: at(20), end_ts: at(50) }),
    machines: [{ kind: 'dryer', label: 'Dryer', phase: 'done' }], printer: { online: true, state: 'FAILED' } };
  src.hub.people = [who('Ava', 0, 1)];
  assert.deepEqual([...say(src)], ['Printer needs a look [crit]', 'Guitar in 20 min', 'Dryer is done [good]']);
  assert.deepEqual([...say({ ...src, on: (id) => id === 'chores' })], ['Guitar in 20 min', '1 chore left Ava']);
  assert.deepEqual([...say({ ...src, on: () => false })], ['Guitar in 20 min'], 'chores off too');
});

test('right now: painted, escaped, tappable, and left alone when nothing changed', () => {
  const h = nowHub();
  const el = h.document.createElement('div'); el.id = 'now'; el.hidden = true; h.document.body.appendChild(el);
  const now = Date.now();
  const run = (code) => vm.runInContext(code, h.sandbox);
  run('hubDataAt = Date.now()');
  h.sandbox.testHub = { date: 'x', people: [], calendar: { events: [
    { id: 'a"b', title: '<i>Guitar', start_ts: new Date(now + 20 * 60000).toISOString(), end_ts: new Date(now + 50 * 60000).toISOString() }] } };
  run('hubData = testHub; laundryData = null; fleetData = null; renderNow()');
  assert.equal(el.hidden, false);
  assert.match(el.innerHTML, /data-now="event" data-now-id="a&quot;b"/);
  assert.match(el.innerHTML, /<b>&lt;i&gt;Guitar<\/b>/);
  el.innerHTML = 'untouched';
  run('renderNow()');
  assert.equal(el.innerHTML, 'untouched', 'same words: no repaint under a finger');
  run('hubData = { date: "x", people: [] }; renderNow()');
  assert.equal(el.hidden, true, 'nothing to say: the line is gone');
});

test('right now: the page hands it live laundry, printer and chores, and a tap goes there', () => {
  const h = nowHub();
  const run = (code) => vm.runInContext(code, h.sandbox);
  const add = (id) => { const e = h.document.createElement('div'); e.id = id; h.document.body.appendChild(e); return e; };
  const el = add('now');
  const d = new Date();
  const five = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 17, 0).getTime();
  h.sandbox.five = five;
  h.sandbox.testHub = { date: h.sandbox.todayISO(), people: [h.who('<b>Ava', 0, 2)] };
  run(`hubData = testHub; hubDataAt = five; fleetFails = 0;
    laundryData = { available: true, machines: [{ kind: 'washer', label: 'Washer', phase: 'done' }] };
    fleetData = { available: true, printer: { online: true, state: 'FAILED' } }; renderNow(five)`);
  for (const go of ['printer', 'laundry', 'chores']) assert.match(el.innerHTML, new RegExp(`data-now="${go}"`));
  assert.match(el.innerHTML, /&lt;b&gt;Ava/);
  run('renderNow(five + 6 * 60000)');
  assert.doesNotMatch(el.innerHTML, /data-now="chores"/, 'the hub has not answered for six minutes');

  const went = [];
  for (const id of ['laundry-slot', 'printer-slot']) add(id).scrollIntoView = () => went.push(id);
  Object.assign(h.sandbox, { openEventDetail: (id) => went.push(id), openOverlay: (v) => went.push(v),
    setTab: (t) => went.push(`tab ${t}`), phoneLayoutActive: () => true });
  const tap = (dataset) => h.fire('click', { target: { closest: (s) => (s === '[data-now]' ? { dataset } : null) } });
  for (const x of [{ now: 'event', nowId: 'e1' }, { now: 'chores' }, { now: 'laundry' }, { now: 'printer' }]) tap(x);
  assert.deepEqual(went, ['e1', 'chores', 'tab laundry', 'laundry-slot', 'tab weather', 'printer-slot']);
  went.length = 0;
  h.sandbox.phoneLayoutActive = () => false;
  tap({ now: 'laundry' });
  assert.deepEqual(went, ['laundry-slot'], 'the wall has no tabs');
});

test('right now: a laundry update repaints it at once, and a broken line hides and is reported', () => {
  const h = nowHub();
  const run = (code) => vm.runInContext(code, h.sandbox);
  for (const id of ['now', 'conn-word']) {
    if (!h.document.getElementById(id)) { const e = h.document.createElement('div'); e.id = id; h.document.body.appendChild(e); }
  }
  const el = h.document.getElementById('now');
  run(`document.body.dataset.conn = 'up'; hubData = { date: 'x', people: [] }; hubDataAt = Date.now(); fleetData = null;
    applyLaundry({ available: true, machines: [{ kind: 'dryer', label: 'Dryer', phase: 'done' }] })`);
  assert.match(el.innerHTML, /Dryer/);
  assert.equal(el.hidden, false);
  run('console.error = () => {}; hubData = { date: todayISO(), people: [{}, null] }; nowBeat()');
  assert.equal(el.hidden, true, 'no old words left standing');
  assert.match(h.document.getElementById('conn-word').textContent, /1 part failed/);
});

// ------------------------------------------------------------ the evening view

function eveningHub() {
  const h = newHub();
  const at = (hour, min = 0, day = 22) => new Date(2026, 11, day, hour, min).getTime();
  // the house's own clock, as the hub sends it
  const iso = (hour, min = 0, day = 22) => `2026-12-${day}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`;
  h.sandbox.celebrate = () => {};
  const body = h.document.body;
  const add = (id) => h.document.getElementById(id)
    || (() => { const e = h.document.createElement('div'); e.id = id; body.appendChild(e); return e; })();
  const people = add('people'), cal = add('cal');
  const ev = (title, start, end) => ({ id: title, title, start_ts: start, end_ts: end });
  const data = (chores, events = [], over = {}) => ({ date: '2026-12-22',
    people: [{ person: { id: 1, name: 'Ava', color: '#ff66aa' }, chores, week: [], streak: 0,
      total: chores.length, done_count: chores.filter((c) => c.done).length }],
    calendar: { status: { ok: true }, events, window: { from: '2026-12-01', to: '2027-01-30' } }, ...over });
  const ch = (id, title, done, more = {}) => ({ id, title, icon: '🧺', done, ...more });
  const order = () => [...people.innerHTML.matchAll(/data-chore="(\d+)"|data-fold="chores:1"[^>]*>.*?fold-label">([^<]*)/g)]
    .map((m) => m[1] || m[2]);
  return Object.assign(h, { at, iso, people, cal, ev, data, ch, order });
}

test('evening: from 5pm open chores lead and finished ones fold; before 5pm nothing moves', () => {
  const { sandbox, at, people, data, ch, order } = eveningHub();
  const d = data([ch(1, 'Laundry', true), ch(2, 'Dog', false), ch(3, 'Dishes', true)]);
  sandbox.renderPeople(d, at(16, 59));
  assert.deepEqual(order(), ['1', '2', '3']);
  sandbox.renderPeople(d, at(17));
  assert.deepEqual(order(), ['2', '2 done']);
  assert.doesNotMatch(people.innerHTML, /is-all/, 'one still open');
  assert.match(people.innerHTML, /aria-expanded="false"/);
  sandbox.renderPeople(data([ch(1, 'a', true), ch(2, 'b', true)]), at(18));
  sandbox.renderPeople(data([ch(1, 'a', true), ch(2, 'b', true)]), at(18, 1));
  assert.deepEqual(order(), ['All 2 done']);
  assert.match(people.innerHTML, /fold-row is-all/);
  sandbox.renderPeople(data([ch(7, 'a', false)]), at(18));
  assert.deepEqual(order(), ['7'], 'nothing done, nothing folded');
});

test('evening: a chore just ticked keeps its place until it has stood and the screen is quiet', () => {
  const { sandbox, at, data, ch, order } = eveningHub();
  const t = at(18);
  const show = (a, b, ms) => { sandbox.renderPeople(data([ch(1, 'a', a), ch(2, 'b', b)]), t + ms); return order(); };
  assert.deepEqual(show(false, false, 0), ['1', '2']);
  assert.deepEqual(show(true, false, 1000), ['1', '2'], 'ticked: still first');
  assert.deepEqual(show(true, false, 20999), ['1', '2']);
  sandbox.noteInteraction(t + 15000);
  assert.deepEqual(show(true, false, 34999), ['1', '2'], 'someone is still tapping');
  assert.deepEqual(show(true, false, 35000), ['2', '1 done']);
  assert.deepEqual(show(false, false, 36000), ['1', '2'], 'undone on a phone: back in sight at once');
  assert.deepEqual(show(true, false, 37000), ['1', '2'], 'ticked again: it waits again');
  // a quick tick and untick starts the wait again
  show(false, false, 100000); show(false, true, 105000); show(false, false, 110000);
  assert.deepEqual(show(false, true, 115000), ['1', '2']);
  assert.deepEqual(show(false, true, 134999), ['1', '2']);
  assert.deepEqual(show(false, true, 135000), ['1', '1 done']);
  sandbox.renderPeople({ ...data([ch(3, 'c', false)]), date: '2026-12-23' }, at(9, 0, 23));
  assert.equal(vm.runInContext('choreSettle.size', sandbox), 1, 'yesterday is forgotten');
});

test('evening: a chore unticked inside the open line stays under the finger, uncounted', () => {
  const { sandbox, at, data, ch, order, people } = eveningHub();
  const t = at(18);
  const show = (a, ms) => { sandbox.renderPeople(data([ch(1, 'a', a), ch(2, 'b', true), ch(3, 'c', false)]), t + ms); return order(); };
  assert.deepEqual(show(true, 0), ['3', '2 done']);
  sandbox.at0 = t + 1000;
  vm.runInContext("foldOpen.set('chores:1', at0); noteInteraction(at0)", sandbox);
  assert.deepEqual(show(true, 1000), ['3', '2 done', '1', '2']);
  assert.deepEqual(show(false, 2000), ['3', '1 done', '1', '2']);
  assert.deepEqual(show(true, 3000), ['3', '2 done', '1', '2'], 'and back');
  show(false, 4000);
  assert.deepEqual(show(false, 24000), ['1', '3', '1 done', '2'], 'left alone, it moves up');
  assert.match(people.innerHTML, /fold-row/);
});

test('evening: 5pm does not move rows under a finger, nor a chore ticked just before it', () => {
  const { sandbox, at, data, ch, order } = eveningHub();
  const show = (b, t) => { sandbox.renderPeople(data([ch(1, 'a', true), ch(2, 'b', b), ch(3, 'c', false)]), t); return order(); };
  show(false, at(16, 50));
  sandbox.noteInteraction(at(16, 59) + 50000);
  assert.deepEqual(show(true, at(16, 59) + 50000), ['1', '2', '3']);
  assert.deepEqual(show(true, at(17)), ['1', '2', '3']);
  assert.deepEqual(show(true, at(17) + 10000), ['3', '2 done']);
});

test('evening: today is over only when the calendar can vouch for it, and a no-end event gets an hour', () => {
  const { sandbox, at, iso, cal, ev, data } = eveningHub();
  const paint = (events, over, t) => { const d = data([], events); Object.assign(d.calendar, over); sandbox.renderCalendar(d, t); };
  const old = [ev('Dentist', iso(9), iso(10))];
  paint(old, {}, at(18)); assert.match(cal.innerHTML, /is-over[\s\S]*is-next/);
  for (const over of [{ status: { ok: false } }, { status: { ok: true, degraded: true } }, { status: { ok: true, needs_auth: true } },
    { window: { from: '2026-12-22', to: '2026-12-21' } }]) {
    paint(old, over, at(18));
    assert.match(cal.innerHTML, /is-today[\s\S]*1 earlier today/, JSON.stringify(over));
    assert.doesNotMatch(cal.innerHTML, /is-over|is-next/, JSON.stringify(over));
  }
  paint([ev('Pick up', iso(18), iso(18))], {}, at(18, 59)); assert.match(cal.innerHTML, /is-today[\s\S]*Pick up/);
  paint([ev('Pick up', iso(18), null)], {}, at(18, 59)); assert.match(cal.innerHTML, /is-today[\s\S]*Pick up/);
  paint([ev('Pick up', iso(18), iso(18))], {}, at(19, 1)); assert.doesNotMatch(cal.innerHTML, /Pick up/);
});

test('evening: today folds what is over, and tomorrow is lit only when today has nothing left', () => {
  const { sandbox, at, iso, cal, ev, data } = eveningHub();
  const events = [ev('Dentist', iso(9), iso(10)), ev('Practice', iso(18), iso(19)), ev('Guitar', iso(8, 0, 23), iso(9, 0, 23)),
    ev('Swim', iso(8, 0, 24), iso(9, 0, 24))];
  sandbox.renderCalendar(data([], events), at(16, 59));
  assert.match(cal.innerHTML, /is-today/);
  assert.doesNotMatch(cal.innerHTML, /fold-row|is-next/);
  sandbox.renderCalendar(data([], events), at(17));
  assert.match(cal.innerHTML, /cal-today is-today[\s\S]*Practice[\s\S]*1 earlier today[\s\S]*Guitar/);
  assert.doesNotMatch(cal.innerHTML, /Dentist|is-next/);
  sandbox.renderCalendar(data([], events), at(19, 1));
  assert.match(cal.innerHTML, /cal-today is-over[\s\S]*2 earlier today[\s\S]*cal-row is-next[\s\S]*Guitar/);
  assert.equal(cal.innerHTML.match(/is-next/g).length, 1, 'only tomorrow');
  assert.doesNotMatch(cal.innerHTML, /is-today/);
  sandbox.renderCalendar(data([], []), at(19));
  assert.match(cal.innerHTML, /is-over[\s\S]*Nothing planned today[\s\S]*is-next[\s\S]*Nothing planned/);
  // a day nobody synced is not "over"
  sandbox.renderCalendar(data([], [], { calendar: { status: {}, events: [], window: { from: '2026-12-22', to: '2026-12-21' } } }), at(19));
  assert.doesNotMatch(cal.innerHTML, /is-over|is-next/);
  // an all-day event or a stay still shows, but lets tomorrow take the highlight
  sandbox.renderCalendar(data([], [{ id: 'x', title: 'Fair', all_day: true, start_ts: '2026-12-22', end_ts: '2026-12-23' }]), at(20));
  assert.match(cal.innerHTML, /is-over[\s\S]*Fair[\s\S]*is-next/);
  sandbox.renderCalendar(data([], [{ id: 'x', title: 'Fair', all_day: true, start_ts: '2026-12-22', end_ts: null }]), at(20));
  assert.match(cal.innerHTML, /is-over[\s\S]*Fair[\s\S]*is-next/, 'one day, no end saved');
  sandbox.renderCalendar(data([], [ev('Stay', iso(12, 0, 21), iso(12, 0, 24))]), at(20));
  assert.match(cal.innerHTML, /is-over[\s\S]*Stay[\s\S]*is-next/);
  // tonight's own late event leads before it starts and while it is on
  for (const [end, t] of [[iso(6, 0, 23), at(20)], [iso(1, 0, 23), at(23)], [iso(0, 0, 23), at(23)]]) {
    sandbox.renderCalendar(data([], [ev('Party', iso(22), end)]), t);
    assert.match(cal.innerHTML, /is-today[\s\S]*Party/);
    assert.doesNotMatch(cal.innerHTML, /is-next/);
  }
});

test('evening: off in Settings, on an old answer, and in the full views, nothing folds', () => {
  const { sandbox, at, people, cal, ev, iso, data, ch } = eveningHub();
  const d = data([ch(1, 'a', true), ch(2, 'b', false)], [ev('Dentist', iso(9), iso(10))]);
  const folds = () => /fold-row/.test(people.innerHTML + cal.innerHTML);
  const paint = (x, t) => { sandbox.renderPeople(x, t); sandbox.renderCalendar(x, t); };
  paint(d, at(18)); assert.ok(folds());
  paint({ ...d, date: '2026-12-21' }, at(18)); assert.ok(!folds(), 'yesterday’s answer');
  sandbox.testInts = [{ id: 'evening', enabled: false }];
  vm.runInContext('hubData = { integrations: testInts }', sandbox);
  paint(d, at(18)); assert.ok(!folds(), 'switched off');
  vm.runInContext('hubData = null', sandbox);
  assert.doesNotMatch(sandbox.personCardHtml(d.people[0], { readonly: false, editing: true, day: d.date }), /fold-row/);
  assert.doesNotMatch(sandbox.agendaHtml(d.calendar.events, d.date, d.date, 7, null, null), /fold-row/);
});

test('a person with every chore done stands out: a ring on the card, a banner in the evening', () => {
  const { sandbox } = eveningHub();
  const day = sandbox.todayISO(Date.now());
  const chore = (id, done) => ({ id, title: `c${id}`, icon: '', done });
  const who = (chores, more) => ({ person: { id: 1, name: 'Ava', color: '#ff00aa' }, chores, week: [], streak: 0, ...more });
  const card = (chores, opts, more) => sandbox.personCardHtml(who(chores, more), { day, ...opts });
  const done = [chore(1, true), chore(2, true)];
  assert.match(card(done), /card person-card card-done has-ink slim"/);
  assert.doesNotMatch(card([chore(1, true), chore(2, false)]), /card-done/, 'one still open');
  assert.doesNotMatch(card([]), /card-done/, 'nothing due is not an achievement');
  assert.doesNotMatch(card(done, {}, { away: true }), /card-done/, 'away');
  assert.doesNotMatch(card(done, { readonly: true }), /card-done/, 'another day');
  assert.doesNotMatch(card(done, { editing: true }), /card-done/, 'editing');
  assert.doesNotMatch(card(done, { day: '2020-01-01' }), /card-done/, 'yesterday’s answer still up');
  assert.match(sandbox.foldRowHtml('chores:1', 'All 2 done', '', false, true), /class="fold-row is-all"/);
  assert.match(sandbox.foldRowHtml('events', '1 earlier today', '', false), /class="fold-row"/);
});

test('evening: one unticked inside the open line takes the ring and the banner away', () => {
  const { sandbox, at, people, data, ch, order } = eveningHub();
  sandbox.renderPeople(data([ch(1, 'a', true), ch(2, 'b', true)]), at(18));
  assert.match(people.innerHTML, /card-done[\s\S]*is-all/);
  sandbox.t0 = at(18);
  vm.runInContext("foldOpen.set('chores:1', t0)", sandbox);
  sandbox.renderPeople(data([ch(1, 'a', true), ch(2, 'b', false)]), at(18));
  assert.deepEqual(order(), ['1 done', '1', '2']);
  assert.doesNotMatch(people.innerHTML, /is-all|card-done/);
});

test('evening: a tap opens the line, a second shuts it, and it shuts itself after two minutes', () => {
  const h = eveningHub();
  const { sandbox, at, people, cal, ev, iso, data, ch, order } = h;
  const t = at(18);
  let now = t;
  vm.runInContext('Date.now = () => testNow()', Object.assign(sandbox, { testNow: () => now }));
  sandbox.testHub = data([ch(1, '<b>a', true), ch(2, 'b', false)], [ev('Dentist', iso(9), iso(10))]);
  vm.runInContext('hubData = testHub', sandbox);
  sandbox.renderPeople(sandbox.testHub); sandbox.renderCalendar(sandbox.testHub);
  const tap = (fold) => h.fire('click', { target: { closest: (s) => (s === '[data-fold]' ? { dataset: { fold } }
    : /cal-day/.test(s) ? { dataset: {} } : null) } });
  const opened = [], focused = [];
  sandbox.openOverlay = (v) => opened.push(v);
  const all = h.document.querySelectorAll.bind(h.document);
  h.document.querySelectorAll = (sel) => (sel === '.fold-row'
    ? ['chores:1', 'events'].map((fold) => ({ dataset: { fold }, focus: () => { focused.push(fold); } })) : all(sel));
  tap('chores:1');
  assert.deepEqual(order(), ['2', '1 done', '1']);
  assert.match(people.innerHTML, /aria-expanded="true"/);
  assert.doesNotMatch(people.innerHTML, /<b>a/);
  tap('chores:1');
  assert.deepEqual(order(), ['2', '1 done']);
  focused.length = 0;
  tap('events');
  assert.match(cal.innerHTML, /1 earlier today[\s\S]*Dentist/);
  assert.deepEqual(focused, ['events'], 'the keyboard stays on the line');
  assert.deepEqual(opened, [], 'the day card under it does not open the month');
  tap('chores:1');
  now = t + 119999; sandbox.renderPeople(sandbox.testHub);
  assert.equal(order().length, 3);
  sandbox.noteInteraction(t + 110000);
  now = t + 120000; sandbox.renderPeople(sandbox.testHub);
  assert.equal(order().length, 3, 'not while someone is using it');
  sandbox.noteInteraction(0);
  sandbox.renderPeople(sandbox.testHub); sandbox.renderCalendar(sandbox.testHub);
  assert.deepEqual(order(), ['2', '1 done']);
  assert.doesNotMatch(cal.innerHTML, /Dentist/);
});

test('evening: a chore row keeps its day and its tags, and the folded icons are escaped', () => {
  const { sandbox, at, people, data, ch } = eveningHub();
  const d = data([ch(1, 'Laundry', true, { icon: '<i>' }), ch(2, 'Fish', false, { covering_for: 9 })]);
  d.people.push({ ...d.people[0], person: { id: 9, name: 'Sam', color: '#123456' }, away: true, chores: [] });
  sandbox.renderPeople(d, at(18));
  assert.match(people.innerHTML, /data-chore="2" data-date="2026-12-22"[\s\S]*covering for Sam/);
  assert.match(people.innerHTML, /fold-icons" aria-hidden="true">&lt;i&gt;</);
  sandbox.at0 = at(18);
  vm.runInContext("foldOpen.set('chores:1', at0)", sandbox);
  sandbox.renderPeople(d, at(18));
  assert.doesNotMatch(people.innerHTML, /fold-icons/, 'open: the rows say it');
});

test('evening: the full calendar and the All chores page never fold', async () => {
  const { sandbox, document, at, people, ev, iso, data, ch } = eveningHub();
  Object.assign(sandbox, { testNow: () => at(18) });
  vm.runInContext('Date.now = () => testNow()', sandbox);
  sandbox.testHub = data([ch(1, 'a', true), ch(2, 'b', false)], [ev('Dentist', iso(9), iso(10))]);
  vm.runInContext(`hubData = testHub; data_date = testHub.date;
    calWin = { status: { ok: true }, events: testHub.calendar.events, window: testHub.calendar.window };
    choreState.day = testHub.date; choreState.editing = false;
    calState.mode = 'day'; calState.day = testHub.date; calState.weekStart = testHub.date`, sandbox);
  sandbox.renderPeople(sandbox.testHub);
  assert.match(people.innerHTML, /fold-row/, 'the home feed does, right now');
  const spot = (id) => document.getElementById(id)
    || (() => { const e = document.createElement('div'); e.id = id; document.body.appendChild(e); return e; })();
  const seen = [];
  const paint = async (id, fn, has) => {
    const host = spot(id);
    await fn();
    assert.match(host.innerHTML, has, `${id} was drawn`);
    assert.doesNotMatch(host.innerHTML, /fold-row|is-over|is-next/, id);
    seen.push(id);
  };
  await paint('cal-full', () => sandbox.renderCalFull(), /Dentist/);
  vm.runInContext("calState.mode = 'agenda'", sandbox);
  await paint('cal-full', () => sandbox.renderCalFull(), /Dentist/);
  const ava = sandbox.testHub.people[0], set = {};
  const three = [ava, ...[2, 3].map((id) => ({ ...ava, person: { ...ava.person, id }, chores: [] }))];
  spot('chores-full').style.setProperty = (k, v) => { set[k] = v; };
  await paint('chores-full', () => sandbox.renderChoresFull(three), /data-chore="1"/);
  assert.equal(set['--people'], '3', 'a column each on a wide screen');
  assert.equal(seen.length, 3);
});

// ---- the wall's calendar box -------------------------------------------
// A stand-in for the painted box: real heights need a browser, the rules do not.
function calBoxHub({ daysH = 1000, top = 123, todoH = 320, phone = false, zoom = '', shown = 1 } = {}) {
  const h = newHub();
  const cls = new Set(), btn = { hidden: true, textContent: '' };
  const box = { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) }, querySelector: () => btn };
  const cards = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'].map((day, i) => ({ dataset: { day },
    getBoundingClientRect: () => ({ top: top + (i * 250 - el.scrollTop) * shown, bottom: top + ((i + 1) * 250 - 10 - el.scrollTop) * shown }) }));
  const went = [], how = [];
  const el = { scrollTop: 0, style: {}, parentElement: box, firstElementChild: { getBoundingClientRect: () => ({ height: daysH }) },
    get clientHeight() { return parseInt(el.style.maxHeight, 10) || daysH; }, get scrollHeight() { return daysH + 56; },
    getBoundingClientRect: () => ({ top, height: el.clientHeight * shown, bottom: top + el.clientHeight * shown }),
    querySelectorAll: () => cards, scrollTo: ({ top: t, behavior }) => { went.push(t); how.push(behavior); el.scrollTop = t; } };
  h.sandbox.calScroller = () => el;
  h.sandbox.phoneLayoutActive = () => phone;
  h.sandbox.window.innerHeight = 1080;
  h.sandbox.window.scrollY = 0;
  h.document.getElementById('todo-slot').getBoundingClientRect = () => ({ height: todoH });
  const wrap = { style: { zoom } }, q = h.document.querySelector.bind(h.document);
  h.document.querySelector = (s) => (s === '.wrap' ? wrap : q(s));
  return Object.assign(h, { el, btn, cls, went, how, cards });
}

test('calendar box: takes the height the to-dos leave, on the wall only', () => {
  const a = calBoxHub();
  a.sandbox.fitCalendar();
  assert.equal(a.el.style.maxHeight, '597px', '1080 less the top, the to-dos, the gap and the edge');
  assert.ok(a.cls.has('is-boxed'));
  const off = calBoxHub({ todoH: 0 });
  off.sandbox.fitCalendar();
  assert.equal(off.el.style.maxHeight, '941px', 'to-dos off: down to the edge');
  const long = calBoxHub({ todoH: 900 });
  long.sandbox.fitCalendar();
  assert.equal(long.el.style.maxHeight, '260px', 'a long list never squeezes today out');
  for (const quiet of [calBoxHub({ phone: true }), calBoxHub({ daysH: 400 })]) {
    quiet.sandbox.fitCalendar();
    assert.equal(quiet.el.style.maxHeight, '', 'a phone, or a few short days: no box');
    assert.ok(!quiet.cls.has('is-boxed') && quiet.btn.hidden);
  }
  const small = calBoxHub({ zoom: '0.5', top: 60, todoH: 160 });
  small.sandbox.fitCalendar();
  assert.equal(small.el.style.maxHeight, '1680px', 'a shrunk wall measures small and is set in its own pixels');
});

test('calendar box: opens up as soon as every day fits, pill room and all', () => {
  const { sandbox, el, cls } = calBoxHub({ daysH: 650 });
  sandbox.fitCalendar();
  assert.ok(cls.has('is-boxed'));
  // boxed, the days measure 56 taller; now two to-dos are ticked off
  el.firstElementChild.getBoundingClientRect = () => ({ height: 706 });
  sandbox.document.getElementById('todo-slot').getBoundingClientRect = () => ({ height: 240 });
  sandbox.fitCalendar();
  assert.ok(!cls.has('is-boxed'), '650 of days in 677 of room');
  assert.equal(el.style.maxHeight, '');
});

test('calendar box: refits at once on a look, columns, layout or feature change', () => {
  const { document, sandbox } = newHub();
  const seen = [];
  let fits = 0;
  sandbox.fitCalendar = () => { fits += 1; };
  sandbox.MutationObserver = class { constructor(fn) { this.fn = fn; } observe(target, o) { seen.push({ target, o, fn: this.fn }); } };
  sandbox.watchCalendarRoom();
  assert.equal(seen[0].target, document.documentElement);
  for (const a of ['data-look', 'data-layout', 'data-theme', 'data-cols']) assert.ok(seen[0].o.attributeFilter.includes(a), a);
  seen[0].fn();
  assert.equal(fits, 1);
  sandbox.renderIntegrations({ integrations: [{ id: 'cameras', enabled: true }] });
  assert.equal(fits, 2);
});

test('calendar box: the pill names the days below, moves on, then leads back', () => {
  const { sandbox, el, btn, went } = calBoxHub();
  sandbox.fitCalendar();
  assert.equal(btn.textContent, '▼ More below: Thu, Fri', 'Tue and Wed show whole');
  assert.equal(btn.hidden, false);
  sandbox.calMoreTap();
  assert.deepEqual(went, [490], 'the first day not fully showing comes to the top');
  el.scrollTop = 1056 - 597;
  sandbox.paintCalMore();
  assert.equal(btn.textContent, '▲ Back to today');
  sandbox.calMoreTap();
  assert.equal(went.at(-1), 0);
});

test('calendar box: a day taller than the box still moves on', () => {
  const { sandbox, el, cards, went } = calBoxHub();
  sandbox.fitCalendar();
  cards[0].getBoundingClientRect = () => ({ top: 123 - el.scrollTop, bottom: 1100 - el.scrollTop });
  sandbox.calMoreTap();
  assert.ok(went[0] > 300, `moved ${went[0]}`);
});

test('calendar box: on a shrunk wall the pill still lands on the right day', () => {
  const { sandbox, el, went } = calBoxHub({ shown: 0.7 });
  el.style.maxHeight = '597px';
  sandbox.calMoreTap();
  assert.ok(Math.abs(went[0] - 490) < 1, `went to ${went[0]}`);
});

test('calendar box: glides, or jumps when motion is turned down', () => {
  for (const still of [false, true]) {
    const { sandbox, how } = calBoxHub();
    sandbox.window.matchMedia = () => ({ matches: still });
    sandbox.calScrollTo(100);
    assert.deepEqual(how, [still ? 'auto' : 'smooth']);
  }
});

test('calendar box: each scroll starts the minute again, and today needs no timer', () => {
  const { sandbox, el } = calBoxHub();
  const live = new Map();
  let id = 0;
  sandbox.setTimeout = (fn) => { live.set(++id, fn); return id; };
  sandbox.clearTimeout = (n) => live.delete(n);
  sandbox.idleReturnEnabled = () => true;
  el.scrollTop = 200; sandbox.calScrolled();
  el.scrollTop = 260; sandbox.calScrolled();
  assert.deepEqual([...live.keys()], [2], 'still reading: only the last one counts');
  el.scrollTop = 0; sandbox.calScrolled();
  assert.equal(live.size, 0);
});

test('calendar box: the real page has the box, the pill and a date on every day', () => {
  const { document, sandbox } = newHub();
  sandbox.renderCalendar({ date: '2026-12-22', calendar: { status: { ok: true }, events: [] } }, new Date(2026, 11, 22, 12).getTime());
  const html = document.getElementById('cal').innerHTML;
  assert.match(html, /<div class="cal-box"><div class="cal-scroll"><div class="cal-days"><div class="card cal-day cal-today is-today" data-day="2026-12-22">/);
  assert.match(html, /<\/div><\/div><button class="cal-more" type="button" hidden><\/button><\/div>$/);
  // today is a card of its own; the days after it are rows in ONE card. Every
  // day carries its date: the "More below" pill reads it to name what is hidden.
  assert.equal((html.match(/class="card cal-next"/g) || []).length, 1);
  assert.equal((html.match(/data-day="2026-12-2[23]"/g) || []).length, (html.match(/class="(card )?cal-day /g) || []).length);
  assert.match(html, /class="cal-day cal-row" data-day="2026-12-23"><div class="cal-gut"><b class="cal-daynum num">23<\/b><span class="cal-dayname">Tomorrow</);
});

test('calendar box: listens to its own scroll, refits with the to-dos, and the pill takes a tap', () => {
  const { document, sandbox, fire } = newHub();
  const heard = [];
  let fits = 0, taps = 0;
  sandbox.calScroller = () => ({ scrollTop: 0, addEventListener: (t, fn) => heard.push([t, fn === sandbox.calScrolled]) });
  sandbox.fitCalendar = () => { fits += 1; };
  sandbox.calMoreTap = () => { taps += 1; };
  const day = { date: '2026-12-22', calendar: { status: { ok: true }, events: [] } }, noon = new Date(2026, 11, 22, 12).getTime();
  sandbox.renderCalendar(day, noon);
  assert.deepEqual(heard, [['scroll', true]]);
  const count = (run) => { fits = 0; run(); return fits; };
  assert.ok(count(() => sandbox.renderCalendar(day, noon)) > 0, 'a refresh that changes nothing still refits');
  assert.ok(count(() => sandbox.renderTodoSlot({ todos: { now: [], soon: [], later: [] } })) > 0);
  assert.ok(count(() => sandbox.renderTodoSlot({ todo_source: 'icloud', integrations: [{ id: 'icloud_caldav', enabled: true }],
    reminders: { overdue: [], today: [], upcoming: [], no_date: [] } })) > 0, 'iCloud too');
  const pill = document.createElement('button');
  pill.closest = (s) => (s === '.cal-more' ? pill : null);
  fire('click', { target: pill });
  assert.equal(taps, 1);
});

test('calendar box: goes back to today after a minute, unless this screen stays put', () => {
  for (const stays of [false, true]) {
    const { sandbox, el, went } = calBoxHub();
    const timers = [];
    sandbox.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    sandbox.idleReturnEnabled = () => !stays;
    sandbox.fitCalendar();
    el.scrollTop = 0; sandbox.calScrolled();
    assert.equal(timers.length, 0, 'already at today');
    el.scrollTop = 200; sandbox.calScrolled();
    assert.deepEqual(timers.map((t) => t.ms), stays ? [] : [60000]);
    if (!stays) { timers[0].fn(); assert.deepEqual(went, [0]); }
  }
});

test('calendar box: a refresh keeps the place, a new day starts at the top', () => {
  const { document, sandbox } = newHub();
  const day = (date, title) => ({ date, calendar: { status: { ok: true }, events: [
    { id: 'e', title, start_ts: `${date}T10:00:00`, end_ts: `${date}T11:00:00`, all_day: 0 }] } });
  let el = { scrollTop: 0, addEventListener() {} }, paints = 0;
  sandbox.calScroller = () => el;
  sandbox.fitCalendar = () => {};
  const host = document.getElementById('cal');
  let html = '';
  Object.defineProperty(host, 'innerHTML', { get: () => html, set: (v) => { html = v; paints += 1; el = { scrollTop: 0, addEventListener() {} }; } });
  const noon = new Date(2026, 11, 22, 12).getTime();
  sandbox.renderCalendar(day('2026-12-22', 'Guitar'), noon);
  el.scrollTop = 300;
  sandbox.renderCalendar(day('2026-12-22', 'Guitar'), noon);
  assert.equal(paints, 1, 'same words: not repainted under a finger');
  assert.equal(el.scrollTop, 300);
  sandbox.renderCalendar(day('2026-12-22', 'Piano'), noon);
  assert.equal(paints, 2);
  assert.equal(el.scrollTop, 300, 'a changed event keeps the place');
  sandbox.renderCalendar(day('2026-12-23', 'Piano'), noon + 86400e3);
  assert.equal(el.scrollTop, 0, 'a new day');
});

test('panels: laundry sits right under the weather, or first without one', () => {
  for (const [ids, want] of [[['weather', 'climate'], ['weather', 'laundry', 'climate', 'printer', 'fleet']], [['climate'], ['laundry', 'climate', 'printer', 'fleet']]]) {
    const { document, sandbox } = newHub();
    sandbox.testPanels = ids.map((id) => ({ id, label: id, url: 'http://x' }));
    vm.runInContext('links = { panels: testPanels }; panelsBuilt = false; buildPanels()', sandbox);
    const html = document.getElementById('panels').innerHTML;
    const got = [...html.matchAll(/id="(weather|climate|laundry|printer|fleet)-slot"/g)].map((m) => m[1]);
    assert.deepEqual(got, want);
  }
});

/* ================================================================
   The Settings page (settings.js)
   ================================================================ */

const HUB = (over = {}) => ({ date: '2026-12-21', people: [], todos: { now: [], soon: [], later: [] },
  calendar: { status: { ok: true }, events: [] }, links: {}, integrations: [], ...over });

const INTEG = (id, over = {}) => ({ id, kind: id, name: id, enabled: true, ...over });

const WALLET = (over = {}) => ({
  today: '2026-12-21', pin_set: false, feature_on: true, active: true,
  launch: { day: '2026-12-01', seeds: {} },
  settings: { cents_per_chore: 30, bonus_on: true, milestones: [[100, 10000]], restart_on: true,
    levels_on: false, levels: [], shields_on: true, shield_every: 20, shield_max: 2, fix_cutoff: '09:00' },
  people: [
    { id: 1, name: 'Ava', color: '#5BC9F0', active: true, earns: true, balance_cents: 1850,
      history: { weeks: [{ week_start: '2026-12-07', earned_cents: 420 }],
        ledger: [{ kind: 'payout', cents: 500, day: '2026-12-02' }] } },
    { id: 2, name: 'Milo', color: '#F05B5B', active: false, earns: true, balance_cents: 90,
      history: { weeks: [], ledger: [] } },
  ],
  ...over,
});

const BACKUPS = (over = {}) => ({
  enabled: true, why_off: null, scheduled: true, dir: '/backups', running: false,
  last_ok: { at: new Date(Date.now() - 20 * 60000).toISOString() }, last_error: null,
  counts: null, keep: {}, password_set: false, password_problem: false, settings: null, ...over,
});

const refuse = (status, detail) => ({ __status: status, detail });

/* Settings on a fake hub. `routes` maps 'METHOD url' to an answer, a
   function of the call, or refuse(status, detail); anything else is offline.
   `calls` records every request. */
// page null is Settings opened with no group named
async function mountSettings({ page = 'look', hub = HUB(), routes = {}, env, open = true, looks = true } = {}) {
  const h = env || newHub();
  const { document, sandbox } = h;
  const state = { hub };
  const calls = [];
  const all = { 'GET /api/hub': () => state.hub, ...routes };
  const host = document.createElement('div');
  host._id = 'settings-full';
  document.body.appendChild(host);
  await flush();   // let the load-time poll finish failing first
  sandbox.fetch = async (url, opts) => {
    const method = (opts && opts.method) || 'GET';
    const call = { url: String(url), method, headers: (opts && opts.headers) || {},
      body: opts && opts.body ? JSON.parse(opts.body) : undefined };
    calls.push(call);
    let v = all[`${method} ${url}`];
    if (typeof v === 'function') v = await v(call);
    if (v === undefined) throw new Error('offline in test');
    return v && v.__status ? failResp(v.__status, v.detail) : okResp(v);
  };
  if (hub) vm.runInContext(`hubData = ${JSON.stringify(hub)}; openView = 'settings';`, sandbox);
  else vm.runInContext("hubData = null; lastIntegrations = []; openView = 'settings';", sandbox);
  if (open) { sandbox.renderSettingsFull(page); await settleReload(); }
  // the season pictures sit behind a button; most tests here are about them
  if (open && looks && page === 'look') vm.runInContext('stLooksOpen = true; stPaint(true);', sandbox);
  const part = (name) => host.querySelector(`[data-st="${name}"]`);
  const el = (sel) => host.querySelector(sel);
  const need = (sel) => { const n = el(sel); assert.ok(n, `${sel} is on the page`); return n; };
  return {
    ...h, host, calls, routes: all, state, part, el, need,
    all: (sel) => host.querySelectorAll(sel),
    // the page, and the two parts of Look that are filled in after it
    html: () => ['pane', 'lookrow', 'looks'].map((n) => (part(n) ? part(n).innerHTML : '')).join(''),
    run: (code) => vm.runInContext(code, sandbox),
    // a tap the way the page hears it: through the document listeners
    tap: async (sel) => { const node = need(sel); h.fire('click', { target: node }); await settleReload(); return node; },
    // the same tap, handing back the handler's own promise
    press: (sel) => sandbox.stClick(need(sel)),
    sent: (method, url) => calls.filter((c) => c.method === method && c.url === url),
    fail: () => el('.st-fail'),
    status: () => part('status').innerHTML,
    toast: () => (document.getElementById('toast') ? document.getElementById('toast').textContent : ''),
  };
}

const pinAsks = (s, pin = '2468') => {
  const asked = [];
  s.sandbox.askParentPin = async (msg) => {
    asked.push(msg);
    if (pin) s.run(`parentPinCache = { pin: '${pin}', until: Date.now() + 120000 };`);
    return pin;
  };
  return asked;
};

// ---- saving ----

test('stSave: a good save ticks the row, says so in the top bar, then both clear', async () => {
  const s = await mountSettings({ page: 'dim' });
  assert.equal(await s.sandbox.stSave('dim', async () => {}), true);
  assert.match(s.need('.st-ok').innerHTML, /Saved/);
  assert.match(s.status(), /Saved for the whole family/);
  s.runTimers((t) => t.ms === 2600);
  assert.equal(s.el('.st-ok'), null);
  assert.equal(s.status(), '');
});

test('stSave: a refused save says why under the control, and Try again sends it again', async () => {
  let ok = false;
  const s = await mountSettings({ page: 'dim', routes: {
    'PUT /api/dim-hours': () => (ok ? {} : refuse(422, 'The hub said <no>.')) } });
  await s.press('[data-st-dim]');
  assert.match(s.fail().innerHTML, /The hub said &lt;no&gt;\./);
  assert.doesNotMatch(s.status(), /Saved/);
  assert.equal(s.sent('GET', '/api/hub').length, 1, 'the hub was asked what it really holds');
  ok = true;
  await s.tap('[data-st-retry]');
  assert.deepEqual(s.sent('PUT', '/api/dim-hours').map((c) => c.body), [{ on: false }, { on: false }]);
  assert.equal(s.fail(), null, 'the error is gone');
  assert.ok(s.el('.st-ok'), 'and the row is ticked');
});

test('stSave: a failure for a row that is not on screen is toasted', async () => {
  const s = await mountSettings({ page: 'dim' });
  await s.sandbox.stSave('card:weather', async () => { throw new Error('Nope.'); });
  assert.equal(s.toast(), 'Nope.');
});

test('a choice for this screen says so, sends nothing, and clears', async () => {
  const s = await mountSettings({ page: 'screen' });
  s.sandbox.setLayout = (v) => s.document.documentElement.setAttribute('data-layout', v);
  const before = s.calls.length;
  await s.tap('[data-layout-set="desktop"]');
  assert.match(s.status(), /Saved on this screen/);
  assert.equal(s.calls.length, before, 'nothing went to the hub');
  assert.equal(s.need('[data-layout-set="desktop"]').getAttribute('aria-pressed'), 'true');
  s.runTimers((t) => t.ms === 2600);
  assert.equal(s.status(), '');
});

// ---- the frame: groups, phone list, every page ----

test('a phone opens on the list, goes into one group, and Back returns', async () => {
  const s = await mountSettings({ env: newHub({ mobile: true }), page: null });
  const root = s.need('.st');
  assert.ok(root.classList.contains('is-index'), 'the list first');
  assert.equal(s.part('title').textContent, 'Settings');
  await s.tap('[data-st-go="dim"]');
  assert.ok(!root.classList.contains('is-index'));
  assert.equal(s.part('title').textContent, 'Dimming');
  assert.match(s.html(), /Dim at night/);
  await s.tap('[data-st-up]');
  assert.ok(root.classList.contains('is-index'));
  assert.equal(s.part('title').textContent, 'Settings');
});

test('the wall opens on Look, marks the open group, and ignores a group it does not have', async () => {
  const s = await mountSettings({ page: null });
  assert.equal(s.need('[data-st-go="look"]').getAttribute('aria-current'), 'page');
  s.sandbox.stGo('nothing-by-this-name');
  assert.equal(s.need('[data-st-go="look"]').getAttribute('aria-current'), 'page');
  s.sandbox.stGo('cal');
  assert.equal(s.need('[data-st-go="cal"]').getAttribute('aria-current'), 'page');
  assert.equal(s.need('[data-st-go="look"]').getAttribute('aria-current'), null);
});

async function walkPages(s) {
  const ids = JSON.parse(s.run('JSON.stringify(Object.keys(ST_PAGES))'));
  const banded = JSON.parse(s.run('JSON.stringify(ST_BANDS.flatMap((b) => b.pages))'));
  assert.deepEqual([...banded].sort(), [...ids].sort(), 'every group is listed once');
  for (const id of ids) {
    assert.doesNotThrow(() => s.sandbox.stGo(id), id);
    const name = s.run(`ST_PAGES['${id}'].name`);
    assert.ok(s.html().includes(`<h2>${name}</h2>`), `${id} drew its page`);
    assert.doesNotMatch(s.html(), /undefined|NaN|\[object/, `${id} leaks no junk`);
  }
}

test('every group builds with nothing known yet', async () => {
  const s = await mountSettings({ hub: null });
  s.run('rwState = null; rwError = ""; bkState = null; bkError = "";');
  await walkPages(s);
});

test('every group builds with real-shaped answers', async () => {
  const s = await mountSettings({
    hub: HUB({ people: [{ id: 1, name: 'Ava', color: '#4a8' }], todo_source: 'icloud',
      integrations: [INTEG('chores'), INTEG('rewards'), INTEG('todos'), INTEG('backups'),
        INTEG('icloud_caldav', { account: 'bot@example.com', readonly: true }), INTEG('away_dim'), INTEG('laundry')],
      dim: { hours: { on: true, start: '22:00', end: '06:00' }, away: { enabled: true, state: 'home', home: 2 } },
      backup: { known: true, age_s: 60 } }),
    routes: {
      'GET /api/rewards': WALLET({ pin_set: true }),
      'GET /api/backups': BACKUPS({ password_set: true }),
      'GET /api/integrations': { not_set_up: [{ id: 'cameras', name: 'Cameras' }],
        calendars: [{ name: 'School', color: '#ff0000', kind: 'ics' }] },
      'GET /health/full': { db: { ok: true }, sources: { laundry: { configured: true, enabled: true, ok: true, status: 'ok' } } },
      'GET /api/admin/state': { people: [{ id: 1, name: 'Ava', color: '#4a8', active: 1 }], chores: [], away_periods: [] },
      'GET /api/integrations/icloud_caldav/collections': { collections: [] },
    } });
  await walkPages(s);
  s.sandbox.stGo('people');
  assert.match(s.html(), /Ava/);
  s.sandbox.stGo('cal');
  assert.match(s.html(), /School/);
});

// ---- typing is never painted over ----

test('stRefresh never throws, and waits out any typing', async () => {
  const s = await mountSettings({ page: 'dim' });
  const select = s.need('[name="dim_start"]');
  s.document.activeElement = select;
  s.run("hubData = { integrations: [], dim: { hours: { on: true, start: '21:00', end: '06:00' } } };");
  s.sandbox.stRefresh();
  assert.equal(s.need('[name="dim_start"]'), select, 'an open time picker is left alone');
  s.document.activeElement = null;
  s.sandbox.stRefresh();
  assert.notEqual(s.need('[name="dim_start"]'), select);
  assert.match(s.html(), /from 9pm to 6am/);
  s.sandbox.console = { ...console, error: () => {} };
  s.run('hubData = { get integrations() { throw new Error("broken"); } };');
  assert.doesNotThrow(() => s.sandbox.stRefresh());
});

test('a typed password is not repainted away by a late answer', async () => {
  const s = await mountSettings({ page: 'backups', routes: { 'GET /api/backups': BACKUPS() } });
  const field = s.need('[name="bk_pw"]');
  field.value = 'family hub 2026';
  s.run("bkState = { ...bkState, running: true };");
  s.sandbox.stRefresh();
  assert.equal(s.need('[name="bk_pw"]'), field);
  assert.equal(field.value, 'family hub 2026');
});

// ---- This screen ----

test('Screen: Start this screen over needs a second tap, and Cancel backs out', async () => {
  const s = await mountSettings({ page: 'screen' });
  let resets = 0;
  s.sandbox.startScreenOver = () => { resets++; };
  await s.tap('[data-st-reset="ask"]');
  assert.equal(resets, 0, 'the first tap only asks');
  await s.tap('[data-st-reset="no"]');
  assert.equal(resets, 0);
  assert.equal(s.el('[data-st-reset="yes"]'), null);
  await s.tap('[data-st-reset="ask"]');
  await s.tap('[data-st-reset="yes"]');
  assert.equal(resets, 1);
  assert.match(s.status(), /Saved on this screen/);
});

test('Screen: the idle switch shows the choice (On when unstamped) and flips it', async () => {
  const s = await mountSettings({ page: 'screen' });
  assert.equal(s.need('[data-st-idle]').getAttribute('aria-checked'), 'true');
  const set = [];
  s.sandbox.setIdleReturn = (v) => { set.push(v); s.document.documentElement.setAttribute('data-idle-return', v); };
  await s.tap('[data-st-idle]');
  assert.deepEqual(set, ['off']);
  assert.equal(s.need('[data-st-idle]').getAttribute('aria-checked'), 'false');
});

test('Look: accent taps are ignored while a seasonal look paints, and work again after', async () => {
  const s = await mountSettings();
  const set = [];
  s.sandbox.setAccent = (c) => set.push(c);
  s.document.documentElement.setAttribute('data-look', 'fall-maple');
  await s.tap('[data-c="violet"]');
  assert.deepEqual(set, [], 'no hidden accent change saved under a look');
  assert.doesNotMatch(s.status(), /Saved/);
  assert.match(s.html(), /look-accent-note/);
  s.document.documentElement.setAttribute('data-look', 'none');
  await s.tap('[data-c="violet"]');
  assert.deepEqual(set, ['violet']);
});

test('Look: the live theme is marked on its tile', async () => {
  const env = newHub();
  env.document.documentElement.setAttribute('data-theme', 'grey');
  const s = await mountSettings({ env });
  assert.equal(s.need('[data-theme-set="grey"]').getAttribute('aria-pressed'), 'true');
  assert.equal(s.need('[data-theme-set="light"]').getAttribute('aria-pressed'), 'false');
});

async function seasonSettings({ seasons = 'on', pin = null, looks = true } = {}) {
  const env = seasonHub();
  Object.assign(env.sandbox, {
    nextSeason: () => null,
    FH_SEASONS: [FALL[0], XMAS],
    seasonLook: (id) => (id === 'fall' ? 'fall-maple' : 'christmas-tree'),
    pinnedLook: () => pin,
  });
  env.document.documentElement.setAttribute('data-season', seasons);
  const s = await mountSettings({ env, looks });
  return { ...s, seasonCalls: env.calls };
}

test('Look: the wall offers every column style, a phone only the title styles it can show', async () => {
  const picks = (s) => s.all('[data-cols-set]').map((b) => b.dataset.colsSet);
  const wall = newHub();
  wall.sandbox.phoneLayoutActive = () => false;
  const w = await mountSettings({ env: wall });
  assert.deepEqual(picks(w), ['none', 'wells', 'lines', 'spotlight', 'sheets', 'banners']);
  assert.match(w.html(), /Column style/);
  assert.match(w.html(), /(<b><i><\/i>(<s><\/s>){2,3}<\/b>){4}/, 'each picture is a small wall');
  const phone = newHub();
  phone.sandbox.phoneLayoutActive = () => true;
  phone.document.documentElement.setAttribute('data-cols', 'sheets');
  const p = await mountSettings({ env: phone });
  assert.deepEqual(picks(p), ['none', 'banners']);
  assert.match(p.html(), /Title style/);
  assert.doesNotMatch(p.html(), /Column style/);
  // a style only a wall can show looks like Plain on a phone, and says so
  assert.equal(p.need('[data-cols-set="none"]').getAttribute('aria-pressed'), 'true');
  phone.document.documentElement.setAttribute('data-cols', 'banners');
  phone.sandbox.reflectThemeControls();
  assert.equal(p.need('[data-cols-set="none"]').getAttribute('aria-pressed'), 'false');
  assert.equal(p.need('[data-cols-set="banners"]').getAttribute('aria-pressed'), 'true');
});

test('Look: a one-day season says "is", a longer one "runs"', async () => {
  const env = seasonHub();
  env.sandbox.FH_SEASONS = [{ id: 'valentine', name: 'Hearts', from: [2, 14], to: [2, 14],
    looks: [{ id: 'valentine-a', name: 'A' }] }];
  env.sandbox.activeSeason = () => 'valentine';
  const s = await mountSettings({ env });
  assert.match(s.html(), /Hearts is Feb 14/);
  assert.doesNotMatch(s.html(), /Hearts runs|Feb 14 to Feb 14/);
});

test('Look: a switch of Off, calendar or one look, and a tile for each look of the season shown', async () => {
  const env = seasonHub();
  const s = await mountSettings({ env });
  const html = s.html();
  for (const sel of ['[data-season-set="off"]', '[data-season-mode="calendar"]', '[data-season-mode="pick"]']) s.need(sel);
  assert.equal(s.el('[data-season-set="on"]'), null);
  for (const id of ['fall-harvest', 'fall-maple']) {
    s.need(`[data-look-pick="${id}"]`);
    assert.match(html, new RegExp(`class="look-swatch" data-look="${id}"`), `${id} previews its own look`);
  }
  assert.match(html, /runs Sep 1 to Nov 30/);
  assert.match(html, /<em>in season<\/em>/);
  assert.doesNotMatch(html, /<drifting>|<NPS>/, 'registry text is never markup');
  assert.match(html, /class="look-credit">Photo by &lt;NPS&gt;</, 'the credit is escaped');
  assert.equal((html.match(/class="look-credit"/g) || []).length, 1);
  const count = (re) => (html.match(re) || []).length;
  for (const tag of ['div', 'button', 'span', 'section']) {
    assert.equal(count(new RegExp(`<${tag}\\b`, 'g')), count(new RegExp(`</${tag}>`, 'g')), `balanced ${tag}`);
  }
});

test('Look: the pictures wait behind a button that opens and closes them', async () => {
  const s = await mountSettings({ env: seasonHub(), looks: false });
  assert.equal(s.el('[data-look-pick="fall-maple"]'), null, 'closed to begin with');
  assert.match(s.html(), /Choose pictures/);
  await s.tap('[data-st-looks]');
  s.need('[data-look-pick="fall-maple"]');
  assert.equal(s.need('[data-st-looks]').getAttribute('aria-expanded'), 'true');
  assert.match(s.html(), /Close pictures/);
  await s.tap('[data-st-looks]');
  assert.equal(s.el('[data-look-pick="fall-maple"]'), null);
});

test('Look: opening the pictures or changing season never redraws the live picture', async () => {
  const s = await seasonSettings({ looks: false });
  const live = s.part('live');
  assert.ok(live, 'the live picture has its box');
  await s.tap('[data-st-looks]');
  await s.tap('[data-st-season="christmas"]');
  s.sandbox.stRefresh();
  assert.equal(s.part('live'), live, 'the same box, so the picture in it is not loaded again');
});

test('Look: the live picture gets its box on Look and is let go everywhere else', async () => {
  const env = seasonHub(), boxes = [];
  env.sandbox.pvMount = (box) => { boxes.push(box); return true; };
  const s = await mountSettings({ env, looks: false });
  assert.equal(boxes.at(-1), s.part('live'));
  assert.ok(boxes.at(-1), 'a real box');
  assert.ok(!s.part('livetop').hidden);
  assert.equal(queryAll([s.part('livetop')], 'button, a, input').length, 0, 'it stays in view, so it holds nothing to tap');
  await s.tap('[data-st-go="dim"]');
  assert.equal(boxes.at(-1), null);
});

test('Look: with no picture to show, Settings carries on and no title promises one', async () => {
  for (const pvMount of [undefined, () => false]) {
    const env = seasonHub();
    env.sandbox.pvMount = pvMount;
    const s = await mountSettings({ env, looks: false });
    assert.equal(s.part('livetop').hidden, true);
    await s.tap('[data-st-looks]');
    s.need('[data-look-pick="fall-maple"]');
    s.sandbox.renderSettingsFull('look');
    assert.equal(s.el('[data-look-pick="fall-maple"]'), null, 'opened again, the pictures start closed');
    await s.tap('[data-st-go="dim"]');
  }
});

test('Look: the season row says what shows, and a one-look pin, in words', async () => {
  const env = seasonHub();
  const s = await mountSettings({ env, looks: false });
  const row = () => { s.sandbox.stPaint(true); return s.part('lookrow').innerHTML; };
  env.document.documentElement.setAttribute('data-season', 'off');
  assert.match(row(), /class="s">Off</);
  env.document.documentElement.setAttribute('data-season', 'on');
  assert.match(row(), /Follow the calendar\. .* runs Sep 1 to Nov 30</);
  env.document.documentElement.setAttribute('data-look', 'fall-maple');
  assert.match(row(), /class="look-swatch" data-look="fall-maple"/);
  env.sandbox.pinnedLook = () => 'fall-maple';
  assert.match(row(), /, every day</);
  env.sandbox.pinnedLook = () => null;
  env.sandbox.activeSeason = () => null;
  env.sandbox.nextSeason = () => env.sandbox.FH_SEASONS[0];
  assert.match(row(), / starts Sep 1</);
});

test('Look: one season is listed at a time; a season chip switches it and stays through a repaint', async () => {
  const s = await seasonSettings();
  s.need('[data-look-pick="fall-maple"]');
  assert.equal(s.el('[data-look-pick="christmas-tree"]'), null);
  assert.doesNotMatch(s.html(), /<lit>/, 'look names are escaped');
  await s.tap('[data-st-season="christmas"]');
  s.sandbox.stRefresh();
  s.need('[data-look-pick="christmas-tree"]');
  assert.equal(s.need('[data-st-season="christmas"]').getAttribute('aria-pressed'), 'true');
  assert.equal(s.need('[data-look-pick="christmas-tree"]').dataset.mark, 'Chosen', 'its chosen look is marked');
});

test('Look: the season holding the look kept for every day is the one listed first', async () => {
  const s = await seasonSettings({ pin: 'christmas-tree' });
  assert.equal(s.need('[data-look-pick="christmas-tree"]').getAttribute('aria-pressed'), 'true');
  assert.match(s.need('.season-idle-note').textContent, /Showing Tree <lit> every day/);
});

test('Look: with seasons off nothing is marked and Off is lit', async () => {
  const s = await seasonSettings({ seasons: 'off' });
  assert.equal(s.need('[data-season-set="off"]').getAttribute('aria-pressed'), 'true');
  for (const t of s.all('[data-look-pick]')) {
    assert.equal(t.getAttribute('aria-pressed'), 'false');
    assert.equal(t.dataset.mark, undefined);
  }
});

test('Look: an unstamped season reads as Off, never a blank switch', async () => {
  const s = await mountSettings({ env: seasonHub() });
  assert.equal(s.need('[data-season-set="off"]').getAttribute('aria-pressed'), 'true');
});

test('Look: following the calendar out of season, the note says when the next one starts', async () => {
  const env = seasonHub();
  env.sandbox.activeSeason = () => null;
  env.sandbox.nextSeason = () => FALL[0];
  env.document.documentElement.setAttribute('data-season', 'on');
  const s = await mountSettings({ env });
  assert.doesNotMatch(s.html(), /in season/);
  const note = s.need('.season-idle-note');
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, 'Nothing is in season today. Fall starts Sep 1.');
  s.sandbox.activeSeason = () => 'fall';
  s.sandbox.reflectThemeControls();
  assert.equal(note.hidden, true);
});

test('Look: the season switch and a look tile call theme.js and show the change at once', async () => {
  const env = seasonHub();
  Object.assign(env.sandbox, { nextSeason: () => null, pinnedLook: () => null });
  const s = await mountSettings({ env });
  const calls = env.calls;
  const root = s.document.documentElement;
  let pin = null;
  s.sandbox.setSeason = (v) => { calls.push(['setSeason', v]); root.setAttribute('data-season', v); };
  s.sandbox.followCalendar = () => { calls.push(['followCalendar']); pin = null; root.setAttribute('data-season', 'on'); };
  s.sandbox.setSeasonLook = (v) => { calls.push(['setSeasonLook', v]); pin = v; root.setAttribute('data-season', 'on'); root.setAttribute('data-look', v); };
  s.sandbox.chooseSeasonLook = (v) => calls.push(['chooseSeasonLook', v]);
  s.sandbox.pinnedLook = () => pin;
  const pressed = (sel) => s.need(sel).getAttribute('aria-pressed') === 'true';

  await s.tap('[data-season-set="off"]');
  assert.ok(pressed('[data-season-set="off"]') && !pressed('[data-season-mode="calendar"]'));
  await s.tap('[data-season-mode="calendar"]');
  assert.ok(pressed('[data-season-mode="calendar"]') && !pressed('[data-season-set="off"]'));
  await s.tap('[data-look-pick="fall-harvest"]');
  assert.deepEqual(calls.at(-1), ['chooseSeasonLook', 'fall-harvest'], 'following the calendar: the season takes it');
  root.setAttribute('data-look', 'fall-maple');
  await s.tap('[data-season-mode="pick"]');
  assert.deepEqual(calls.at(-1), ['setSeasonLook', 'fall-maple'], 'Keep one look keeps what shows');
  await s.tap('[data-look-pick="fall-harvest"]');
  assert.deepEqual(calls.at(-1), ['setSeasonLook', 'fall-harvest'], 'kept: a tap keeps the new one');
  assert.ok(pressed('[data-look-pick="fall-harvest"]') && !pressed('[data-look-pick="fall-maple"]'));
});

test('Keep one look: the kept look, else what shows, else this season\'s, else the next one\'s, else nothing', async () => {
  const env = seasonHub();
  Object.assign(env.sandbox, { nextSeason: () => null, pinnedLook: () => null });
  const s = await mountSettings({ env });
  const calls = env.calls;
  s.sandbox.console = { ...console, warn: () => {} };
  const pick = () => s.tap('[data-season-mode="pick"]');
  s.document.documentElement.setAttribute('data-look', 'none');
  s.sandbox.seasonLook = () => 'fall-harvest';
  await pick();
  assert.deepEqual(calls.at(-1), ['setSeasonLook', 'fall-harvest'], 'the season in force gives the look');
  s.sandbox.activeSeason = () => null;
  s.sandbox.nextSeason = () => FALL[0];
  s.sandbox.seasonLook = (id) => (id === 'fall' ? 'fall-maple' : null);
  await pick();
  assert.deepEqual(calls.at(-1), ['setSeasonLook', 'fall-maple'], 'out of season: the coming season\'s');
  s.sandbox.pinnedLook = () => 'fall-harvest';
  s.sandbox.activeSeason = () => 'fall';
  await pick();
  assert.deepEqual(calls.at(-1), ['setSeasonLook', 'fall-harvest'], 'Off hid a kept look: it comes back');
  s.sandbox.pinnedLook = () => null;
  s.sandbox.activeSeason = () => null;
  s.sandbox.nextSeason = () => null;
  s.sandbox.FH_SEASONS = [];
  const before = calls.length;
  await pick();
  assert.equal(calls.length, before, 'nothing to keep, nothing thrown');
});

test('Settings survives theme.js missing: no registry, no setters, no throw', async () => {
  const s = await mountSettings();
  assert.match(s.html(), /Seasonal look/);
  assert.equal(s.el('[data-look-pick]'), null, 'no registry, no tiles');
  s.sandbox.applyHouseTheme({ season: 'on' });
});

// ---- What's on the wall ----

const cardsHub = () => HUB({ integrations: [INTEG('weather', { name: 'Weather' }), INTEG('cameras', { name: 'Cameras', enabled: false })] });

test('cards: one switch per card showing its state; a tap sends the opposite and follows the hub', async () => {
  const s = await mountSettings({ page: 'cards', hub: cardsHub(), routes: {} });
  s.routes['PATCH /api/integrations/cameras'] = () => {
    s.state.hub = HUB({ integrations: [INTEG('cameras', { name: 'Cameras' })] });
    return {};
  };
  assert.equal(s.need('[data-integ-toggle="weather"]').getAttribute('aria-checked'), 'true');
  assert.equal(s.need('[data-integ-toggle="cameras"]').getAttribute('aria-checked'), 'false');
  await s.tap('[data-integ-toggle="cameras"]');
  assert.deepEqual(s.sent('PATCH', '/api/integrations/cameras').map((c) => c.body), [{ enabled: true }]);
  assert.equal(s.need('[data-integ-toggle="cameras"]').getAttribute('aria-checked'), 'true');
});

test('cards: with a PIN set, turning one off asks for it and turning one on does not', async () => {
  const guarded = (call) => (call.body.enabled || call.headers['X-Parent-Pin'] ? {} : refuse(403, { pin: 'required' }));
  const s = await mountSettings({ page: 'cards', hub: cardsHub(), routes: {
    'GET /api/rewards': WALLET({ pin_set: true }),
    'PATCH /api/integrations/weather': guarded, 'PATCH /api/integrations/cameras': guarded } });
  assert.match(s.html(), /Turning a card off asks for the parent PIN/);
  const asked = pinAsks(s);
  await s.press('[data-integ-toggle="cameras"]');
  assert.equal(asked.length, 0, 'on: nothing asked');
  await s.press('[data-integ-toggle="weather"]');
  assert.equal(asked.length, 1, 'off: asked once');
  assert.match(asked[0], /needs a parent/);
  assert.equal(s.sent('PATCH', '/api/integrations/weather').at(-1).headers['X-Parent-Pin'], '2468');
});

test('cards: a parent who cancels leaves the card on, with the reason under it', async () => {
  const s = await mountSettings({ page: 'cards', hub: cardsHub(), routes: {
    'PATCH /api/integrations/weather': refuse(403, { pin: 'required' }) } });
  pinAsks(s, null);
  await s.press('[data-integ-toggle="weather"]');
  assert.equal(s.need('[data-integ-toggle="weather"]').getAttribute('aria-checked'), 'true');
  assert.match(s.fail().innerHTML, /needs a parent/);
});

test('cards: a card the registry adds that Settings does not know still shows', async () => {
  const s = await mountSettings({ page: 'cards', hub: HUB({ integrations: [INTEG('brand_new', { name: 'Brand <New>' })] }) });
  assert.match(s.html(), /Brand &lt;New&gt;/);
  assert.equal(s.need('[data-integ-toggle="brand_new"]').getAttribute('aria-checked'), 'true');
});

test('cards: a broken card says so on its row, a switched-off one does not', async () => {
  const s = await mountSettings({ page: 'cards', hub: HUB({ integrations: [
    INTEG('laundry', { name: 'Laundry', status: 'needs_auth' }),
    INTEG('google_calendar', { name: 'Google calendars', status: 'error' }),
    INTEG('weather', { name: 'Weather' }),
    INTEG('climate', { name: 'House climate', enabled: false, status: 'error' })] }),
  routes: { 'GET /health/full': { sources: { weather: { ok: false, status: 'stale' } } } } });
  const html = s.html();
  assert.match(html, /class="s warn">The sign-in has stopped working</);
  assert.match(html, /class="s warn">Not working</);
  assert.match(html, /class="s warn">Has stopped updating</, 'the health report speaks for a card too');
  assert.equal((html.match(/class="s warn"/g) || []).length, 3);
  assert.match(s.part('rail').innerHTML, /3 need a look/);
});

// ---- About and health ----

test('About: a connection that has not answered yet is "Still checking", not fine and not broken', async () => {
  const s = await mountSettings({ page: 'about', routes: { 'GET /health/full': { db: { ok: true },
    sources: { weather: { configured: true, enabled: true, ok: false, status: 'waiting' } } } } });
  assert.match(s.part('rail').innerHTML, /Still checking/);
  assert.doesNotMatch(s.part('rail').innerHTML, /All connected|need.? a look/);
  assert.match(s.html(), /Waiting for its first answer/);
});

test('About: a health report that does not load says so, and Check again asks again', async () => {
  const s = await mountSettings({ page: 'about' });
  assert.match(s.html(), /Couldn’t check the connections/);
  s.routes['GET /health/full'] = { sources: {} };
  await s.tap('[data-st-reload="health"]');
  assert.match(s.html(), /Nothing outside the hub is connected/);
});

// ---- People and the wallet ----

const walletPage = (state, routes = {}) => mountSettings({ page: 'wallet',
  routes: { 'GET /api/rewards': state, ...routes } });
const CONTROLS = '[data-rw-pay],[data-rw-step],[data-st-wallet],[data-rw-toggle],[data-st-step],[name="cents_per_chore"],[name="fix_cutoff"]';

test('wallet: a locked page disables the money controls; Unlock checks the PIN and enables them', async () => {
  let right = false;
  const s = await walletPage(WALLET({ pin_set: true }), {
    'POST /api/rewards/pin/check': () => (right ? {} : refuse(403, { pin: 'wrong' })) });
  assert.ok(s.all(CONTROLS).length >= 8);
  assert.ok(s.all(CONTROLS).every((c) => c.disabled), 'all locked');
  pinAsks(s);
  await s.press('[data-st-unlock]');
  assert.match(s.html(), /That PIN didn’t match/);
  assert.ok(s.need('[data-rw-pay="1"]').disabled);
  right = true;
  await s.press('[data-st-unlock]');
  assert.equal(s.sent('POST', '/api/rewards/pin/check').at(-1).headers['X-Parent-Pin'], '2468');
  assert.ok(!s.need('[data-rw-pay="1"]').disabled);
  assert.ok(!s.need('[data-rw-step="5"]').disabled);
  await s.tap('[data-st-relock]');
  assert.ok(s.need('[data-rw-pay="1"]').disabled);
});

test('wallet: the page locks itself when the two minutes run out', async () => {
  const s = await walletPage(WALLET({ pin_set: true }));
  s.run("parentPinCache = { pin: '2468', until: Date.now() + 60000 };");
  s.sandbox.stPaint(true);
  s.sandbox.stTick();
  assert.ok(!s.need('[data-rw-pay="1"]').disabled);
  s.run('parentPinCache.until = Date.now() - 1;');
  s.sandbox.stTick();
  assert.ok(s.need('[data-rw-pay="1"]').disabled);
});

test('wallet: on, shows the amounts and each wallet, one who left the wall included', async () => {
  const s = await walletPage(WALLET());
  const html = s.html();
  assert.match(html, /name="cents_per_chore" value="30"/);
  assert.match(html, /name="fix_cutoff" value="09:00"/);
  assert.match(html, /At 100 days in a row, pay \$100/);
  assert.match(html, /\$18\.50/);
  assert.match(html, /Not on the wall[\s\S]*Milo[\s\S]*(90¢|\$0\.90)/);
  assert.match(html, /Ava’s history[\s\S]*paid out \$5\.00/);
});

test('wallet: before the first turn-on it says what happens, and offers no payout', async () => {
  const s = await walletPage(WALLET({ launch: null, active: false }));
  assert.match(s.html(), /everyone keeps the streak they have now/);
  assert.equal(s.el('[data-rw-pay]'), null);
  assert.equal(s.need('[data-st-wallet]').getAttribute('aria-checked'), 'false');
});

test('wallet: a lost PIN key says how to fix it and offers no money controls', async () => {
  const s = await walletPage(WALLET({ pin_set: true, pin_key_missing: true }));
  assert.match(s.html(), /can’t be checked on this hub/);
  assert.equal(s.el(CONTROLS), null);
});

test('wallet: a load that fails says so, offers Try again, and drops the stale copy', async () => {
  const s = await walletPage(WALLET());
  s.routes['GET /api/rewards'] = refuse(500, 'hub broke');
  await s.sandbox.stLoadRewards();
  assert.match(s.html(), /Couldn’t load the chore wallet\. hub broke/);
  assert.equal(s.el(CONTROLS), null);
  s.routes['GET /api/rewards'] = WALLET();
  await s.tap('[data-st-reload="rewards"]');
  s.need('[data-rw-pay="1"]');
});

test('wallet: turning it on the first time switches the feature on and starts the wallets', async () => {
  const s = await walletPage(WALLET({ feature_on: false, launch: null, active: false }), {
    'PATCH /api/integrations/rewards': {}, 'POST /api/rewards/enable': {} });
  await s.press('[data-st-wallet]');
  assert.deepEqual(s.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`),
    ['PATCH /api/integrations/rewards', 'POST /api/rewards/enable']);
});

test('wallet: Paid sends the amount on the page, and a double tap pays once', async () => {
  let release;
  const s = await walletPage(WALLET(), {
    'POST /api/rewards/payout/1?expect=1850': () => new Promise((r) => { release = r; }) });
  const btn = s.need('[data-rw-pay="1"]');
  const first = s.sandbox.stClick(btn);
  s.sandbox.stClick(btn);
  await flush();
  assert.equal(s.sent('POST', '/api/rewards/payout/1?expect=1850').length, 1);
  assert.equal(btn.disabled, true);
  release({ paid: { cents: 1850 } });
  await first;
  assert.match(s.toast(), /Paid \$18\.50/);
});

test('wallet: a refused payout says why and the Paid button works again', async () => {
  const s = await walletPage(WALLET(), {
    'POST /api/rewards/payout/1?expect=1850': refuse(500, 'The hub could not write.') });
  await s.press('[data-rw-pay="1"]');
  assert.match(s.fail().innerHTML, /The hub could not write\./);
  assert.ok(!s.need('[data-rw-pay="1"]').disabled, 'the button is put back');
});

test('wallet: a payout refused because the amount changed says so in words, not a web address', async () => {
  const s = await walletPage(WALLET(), {
    'POST /api/rewards/payout/1?expect=1850': refuse(409, { balance_changed: true, balance_cents: 1880 }) });
  await s.press('[data-rw-pay="1"]');
  assert.doesNotMatch(s.fail().innerHTML, /\/api\/|HTTP/);
});

test('wallet: taps on + settle into one save, and the page shows the new amount at once', async () => {
  const s = await walletPage(WALLET(), { 'PUT /api/rewards/settings': {} });
  await s.press('[data-rw-step="5"]');
  await s.press('[data-rw-step="5"]');
  assert.match(s.html(), /name="cents_per_chore" value="40"/);
  assert.equal(s.sent('PUT', '/api/rewards/settings').length, 0, 'still settling');
  s.runTimers((t) => t.ms === 700);
  await settleReload();
  const sent = s.sent('PUT', '/api/rewards/settings');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.cents_per_chore, 40);
});

test('wallet: a refused rule shows what is really saved, and Try again sends the change', async () => {
  let ok = false;
  const s = await walletPage(WALLET(), {
    'PUT /api/rewards/settings': () => (ok ? {} : refuse(422, 'Not allowed.')) });
  await s.press('[data-rw-toggle="shields_on"]');
  assert.equal(s.need('[data-rw-toggle="shields_on"]').getAttribute('aria-checked'), 'true', 'put back');
  assert.match(s.fail().innerHTML, /Not allowed\./);
  ok = true;
  await s.tap('[data-st-retry]');
  assert.deepEqual(s.sent('PUT', '/api/rewards/settings').map((c) => c.body.shields_on), [false, false]);
});

test('wallet: a typed amount out of range is refused on the spot and the real one put back', async () => {
  const s = await walletPage(WALLET(), { 'PUT /api/rewards/settings': {} });
  const field = s.need('[name="cents_per_chore"]');
  field.value = '900';
  s.sandbox.stChange(field);
  assert.match(s.fail().innerHTML, /from 0 to 500/);
  assert.notEqual(s.need('[name="cents_per_chore"]'), field, 'redrawn');
  assert.equal(s.sent('PUT', '/api/rewards/settings').length, 0);
});

test('wallet: a bonus step is typed in dollars, sent in cents and kept in order', async () => {
  const s = await walletPage(WALLET(), { 'PUT /api/rewards/settings': {} });
  await s.tap('[data-st-step="ms:new"]');
  s.need('[name="st_days"]').value = '25';
  s.need('[name="st_amt"]').value = '7.50';
  await s.press('[data-st-step-save="ms:new"]');
  assert.deepEqual(s.sent('PUT', '/api/rewards/settings')[0].body.milestones, [[25, 750], [100, 10000]]);
});

test('wallet: a bonus step that clashes says why, keeps what was typed and sends nothing', async () => {
  const s = await walletPage(WALLET(), { 'PUT /api/rewards/settings': {} });
  await s.tap('[data-st-step="ms:new"]');
  const days = s.need('[name="st_days"]');
  days.value = '100';
  await s.press('[data-st-step-save="ms:new"]');
  assert.match(s.fail().innerHTML, /already one at 100 days/);
  assert.equal(s.need('[name="st_days"]'), days);
  assert.equal(s.sent('PUT', '/api/rewards/settings').length, 0);
});

test('wallet: only the newest cost question is painted', async () => {
  const s = await walletPage(WALLET());
  const answers = [];
  s.routes['POST /api/rewards/projection'] = () => new Promise((r) => answers.push(r));
  const money = (n) => ({ children: [], total: { perfect: { week: n, month: n, year: n }, usual: { week: n, month: n, year: n } } });
  const older = s.sandbox.stLoadCost();
  const newer = s.sandbox.stLoadCost();
  await flush();
  answers[1](money(2200));
  await newer;
  answers[0](money(9900));
  await older;
  assert.match(s.html(), /About \$22 a month/);
  assert.doesNotMatch(s.html(), /\$99/);
});

const peopleRoutes = (state) => ({ 'GET /api/rewards': state,
  'GET /api/admin/state': { people: [{ id: 1, name: 'Ava', color: '#4a8', active: 1 }, { id: 2, name: 'Milo', color: '#a84', active: 1 }],
    chores: [], away_periods: [] } });

async function openPerson(state, routes = {}) {
  const s = await mountSettings({ page: 'people', routes: { ...peopleRoutes(state), ...routes } });
  await s.tap('[data-st-person="1"]');
  return s;
}

test('people: earns money goes through the parent PIN path, and streak only keeps what was earned', async () => {
  const s = await openPerson(WALLET(), { 'PUT /api/rewards/people/1/earns': {} });
  await s.press('[data-rw-earns="1"]');
  assert.deepEqual(s.sent('PUT', '/api/rewards/people/1/earns')[0].body, { earns: false });
  assert.match(s.toast(), /streak only from now on\. Money already earned stays until Paid\./);
});

test('people: earns money says so when today could not be re-priced', async () => {
  const s = await openPerson(WALLET(), { 'PUT /api/rewards/people/1/earns': { repriced: false } });
  await s.press('[data-rw-earns="1"]');
  assert.equal(s.toast(), 'Saved, but today’s prices could not be updated yet. Check again in a minute.');
});

test('wallet: streak only with money left keeps Paid; a negative wallet cannot be paid', async () => {
  const st = WALLET();
  st.people[0] = { ...st.people[0], earns: false, balance_cents: 90 };
  st.people[1] = { ...st.people[1], active: true, earns: false, balance_cents: -30 };
  const s = await walletPage(st);
  assert.match(s.html(), /Streak only now\. The \$0\.90 earned before stays until you tap Paid\.|Streak only now\. The 90¢ earned before stays until you tap Paid\./);
  assert.match(s.html(), /The wallet still shows -\$0\.30 from before\./);
  assert.ok(!s.need('[data-rw-pay="1"]').disabled);
  assert.ok(s.need('[data-rw-pay="2"]').disabled);
});

// ---- the parent PIN ----

test('PIN: Set a PIN needs it typed twice the same; a mismatch sends nothing', async () => {
  const s = await mountSettings({ page: 'pin', routes: { 'GET /api/rewards': WALLET(), 'POST /api/rewards/pin': {} } });
  assert.equal(s.el('[data-rw-clearpin]'), null);
  const answers = ['2468', '2469'];
  s.sandbox.askParentPin = async () => answers.shift();
  await s.press('[data-rw-setpin]');
  assert.equal(s.sent('POST', '/api/rewards/pin').length, 0);
  assert.match(s.fail().innerHTML, /didn’t match/);
  answers.push('2468', '2468');
  await s.press('[data-rw-setpin]');
  assert.deepEqual(s.sent('POST', '/api/rewards/pin')[0].body, { pin: '2468' });
});

test('PIN: a change asks the old one first and a wrong one says so', async () => {
  const s = await mountSettings({ page: 'pin', routes: {
    'GET /api/rewards': WALLET({ pin_set: true }), 'POST /api/rewards/pin': refuse(403, { pin: 'wrong' }) } });
  const answers = ['1111', '2468', '2468'];
  s.sandbox.askParentPin = async () => answers.shift();
  await s.press('[data-rw-setpin]');
  assert.deepEqual(s.sent('POST', '/api/rewards/pin')[0].body, { pin: '2468', current: '1111' });
  assert.match(s.fail().innerHTML, /The old PIN didn’t match\. Nothing was changed\./);
});

test('PIN: Remove deletes it', async () => {
  const s = await mountSettings({ page: 'pin', routes: {
    'GET /api/rewards': WALLET({ pin_set: true }), 'DELETE /api/rewards/pin': {} } });
  s.routes['DELETE /api/rewards/pin'] = () => { s.routes['GET /api/rewards'] = WALLET(); return {}; };
  await s.press('[data-rw-clearpin]');
  assert.equal(s.sent('DELETE', '/api/rewards/pin').length, 1);
  assert.match(s.html(), /No PIN is set/);
});

test('PIN: Try again after a failed Remove shows the PIN as gone once it works', async () => {
  const s = await mountSettings({ page: 'pin', routes: {
    'GET /api/rewards': WALLET({ pin_set: true }), 'DELETE /api/rewards/pin': refuse(500, 'Busy.') } });
  await s.press('[data-rw-clearpin]');
  s.routes['DELETE /api/rewards/pin'] = () => { s.routes['GET /api/rewards'] = WALLET(); return {}; };
  await s.tap('[data-st-retry]');
  assert.match(s.html(), /No PIN is set/, 'the page follows the hub after the retry');
});

// ---- backups ----

const backupsPage = (state = BACKUPS(), routes = {}) => mountSettings({ page: 'backups',
  routes: { 'GET /api/backups': state, ...routes } });

for (const [sel, url, done] of [['[data-bk-run]', '/api/backups/run', 'Backed up'],
  ['[data-bk-test]', '/api/backups/restore-test', 'The restore test passed']]) {
  test(`backups: ${url} runs once on a double tap, then says how it went`, async () => {
    let release;
    const s = await backupsPage(BACKUPS(), { [`POST ${url}`]: () => new Promise((r) => { release = r; }) });
    const btn = s.need(sel);
    const first = s.sandbox.stClick(btn);
    s.sandbox.stClick(btn);
    await flush();
    assert.equal(s.sent('POST', url).length, 1);
    assert.equal(btn.disabled, true);
    release({ result: { ok: true } });
    await first;
    assert.match(s.status(), new RegExp(done));
    assert.ok(!s.need(sel).disabled, 'usable again');
  });

  test(`backups: ${url} failing or refused says why and leaves the button usable`, async () => {
    const s = await backupsPage(BACKUPS(), { [`POST ${url}`]: { result: { ok: false, error: 'Too small.' } } });
    await s.press(sel);
    assert.match(s.fail().innerHTML, /failed\. Too small\./);
    assert.doesNotMatch(s.status(), new RegExp(done));
    s.routes[`POST ${url}`] = refuse(409, 'A backup is already running.');
    await s.press(sel);
    assert.match(s.fail().innerHTML, /A backup is already running\./);
    assert.ok(!s.need(sel).disabled);
  });
}

test('backups: a mismatched password says so and sends nothing', async () => {
  const s = await backupsPage(BACKUPS(), { 'POST /api/backups/password': {} });
  s.need('[name="bk_pw"]').value = 'family hub 2026';
  s.need('[name="bk_pw2"]').value = 'family hub 2027';
  await s.press('[data-bk-savepw]');
  assert.match(s.fail().innerHTML, /didn’t match/);
  assert.equal(s.sent('POST', '/api/backups/password').length, 0);
  assert.equal(s.need('[name="bk_pw"]').value, 'family hub 2026', 'typed text stays');
});

async function typedPassword(routes) {
  const s = await backupsPage(BACKUPS(), routes);
  s.need('[name="bk_pw"]').value = 'family hub 2026';
  s.need('[name="bk_pw2"]').value = 'family hub 2026';
  return s;
}

test('backups: a good password goes through the parent-PIN path and paints the set state from the reply', async () => {
  const s = await typedPassword({ 'POST /api/backups/password': BACKUPS({ password_set: true }) });
  const loads = s.sent('GET', '/api/backups').length;
  await s.press('[data-bk-savepw]');
  assert.deepEqual(s.sent('POST', '/api/backups/password')[0].body, { password: 'family hub 2026' });
  assert.match(s.html(), /Password set/);
  assert.equal(s.el('[name="bk_pw"]'), null, 'the form folds away');
  assert.match(s.status(), /Write it down/);
  assert.equal(s.sent('GET', '/api/backups').length, loads, 'the reply already is the new state');
});

test('backups: a refused password says why and can be sent again', async () => {
  const s = await typedPassword({ 'POST /api/backups/password': refuse(422, 'The backup password must be 8 to 1024 characters.') });
  await s.press('[data-bk-savepw]');
  assert.match(s.fail().innerHTML, /must be 8 to 1024/);
  await s.press('[data-bk-savepw]');
  assert.equal(s.sent('POST', '/api/backups/password').length, 2);
});

test('backups: Change opens the password form, Cancel folds it, nothing is sent', async () => {
  const s = await backupsPage(BACKUPS({ password_set: true }));
  assert.equal(s.el('[name="bk_pw"]'), null);
  await s.tap('[data-bk-pwform="1"]');
  s.need('[name="bk_pw"]');
  await s.tap('[data-bk-pwform="0"]');
  assert.equal(s.el('[name="bk_pw"]'), null);
  assert.equal(s.calls.filter((c) => c.method !== 'GET' && c.url.startsWith('/api/backups')).length, 0);
});

test('backups: Use this folder goes through the parent-PIN path; a refusal says why', async () => {
  const s = await backupsPage(BACKUPS({ enabled: false, why_off: 'marker_missing' }), { 'POST /api/backups/adopt': {} });
  await s.press('[data-bk-adopt]');
  assert.equal(s.sent('POST', '/api/backups/adopt').length, 1);
  assert.match(s.status(), /this folder/);
  s.routes['POST /api/backups/adopt'] = refuse(409, 'No backup folder is set up.');
  await s.press('[data-bk-adopt]');
  assert.match(s.fail().innerHTML, /No backup folder is set up\./);
});

test('backups: a load that fails says so, and an older reply never paints over a newer one', async () => {
  const s = await backupsPage(refuse(500, 'hub down'));
  assert.match(s.html(), /Couldn’t load the backup status\. hub down/);
  const replies = [];
  s.routes['GET /api/backups'] = () => new Promise((r) => replies.push(r));
  const a = s.sandbox.stLoadBackups();
  const b = s.sandbox.stLoadBackups();
  await flush();
  replies[1](BACKUPS({ dir: 'NEWER' }));
  await b;
  replies[0](BACKUPS({ dir: 'OLDER' }));
  await a;
  assert.match(s.html(), /NEWER/);
  assert.doesNotMatch(s.html(), /OLDER/);
});

// ---- dimming ----

const DIM_HUB = (hours = {}, away = null, integrations = []) =>
  HUB({ integrations, dim: { hours: { on: true, start: '22:00', end: '06:00', ...hours }, away } });

test('dimming: the switch, both times, and the away line only with Home Assistant', async () => {
  const s = await mountSettings({ page: 'dim', hub: DIM_HUB() });
  assert.equal(s.need('[data-st-dim]').getAttribute('aria-checked'), 'true');
  assert.ok(!s.need('[name="dim_start"]').disabled && !s.need('[name="dim_end"]').disabled);
  assert.match(s.html(), /Every screen in the house dims from 10pm to 6am/);
  assert.match(s.html(), /Needs Home Assistant/);
  const off = await mountSettings({ page: 'dim', hub: DIM_HUB({ on: false },
    { enabled: true, state: 'unreadable' }, [INTEG('away_dim')]) });
  assert.equal(off.need('[data-st-dim]').getAttribute('aria-checked'), 'false');
  assert.ok(off.need('[name="dim_start"]').disabled, 'times are kept but locked while off');
  assert.match(off.html(), /No screen dims for the time of day/);
  off.need('[data-integ-toggle="away_dim"]');
  assert.match(off.html(), /couldn&#39;t be read|couldn’t be read/);
});

test('dimming: Off and a new time each save the household setting', async () => {
  const s = await mountSettings({ page: 'dim', hub: DIM_HUB(), routes: { 'PUT /api/dim-hours': {} } });
  await s.press('[data-st-dim]');
  for (const [name, value] of [['dim_start', '21:00'], ['dim_end', '07:30']]) {
    const field = s.need(`[name="${name}"]`);
    field.value = value;
    await s.sandbox.stChange(field);
  }
  assert.deepEqual(s.sent('PUT', '/api/dim-hours').map((c) => c.body),
    [{ on: false }, { start: '21:00' }, { end: '07:30' }]);
});

test('dimming: an accepted time lets go of the picker so the page shows it', async () => {
  const s = await mountSettings({ page: 'dim', hub: DIM_HUB() });
  s.routes['PUT /api/dim-hours'] = () => { s.state.hub = DIM_HUB({ start: '21:00' }); return {}; };
  const field = s.need('[name="dim_start"]');
  field.blur = () => { s.document.activeElement = null; };
  field.value = '21:00';
  s.document.activeElement = field;
  await s.sandbox.stChange(field);
  assert.match(s.html(), /from 9pm to 6am/);
});

test('dimming: a refused time says why and the picker is put back', async () => {
  const s = await mountSettings({ page: 'dim', hub: DIM_HUB(), routes: {
    'PUT /api/dim-hours': refuse(422, "The start and end times can't be the same.") } });
  const field = s.need('[name="dim_start"]');
  field.value = '06:00';
  await s.sandbox.stChange(field);
  assert.match(s.fail().innerHTML, /can&#39;t be the same|can't be the same/);
  assert.notEqual(s.need('[name="dim_start"]'), field, 'redrawn, so it shows the stored time again');
});

// ---- calendars, lists and iCloud ----

const ICLOUD = (over = {}) => INTEG('icloud_caldav', { account: 'bot@example.com', readonly: true, status: null, ...over });
const calHub = (integrations = [ICLOUD()], source = 'local') => HUB({ integrations, todo_source: source });
const COLLS = '/api/integrations/icloud_caldav/collections';
const coll = (enabled = true) => ({ collections: [{ id: 'caldav:ab12', name: 'Family', color: null, comp_type: 'VEVENT', enabled }] });
const calPage = (hub = calHub(), routes = {}) => mountSettings({ page: 'cal', hub, routes });

async function signIn(user, pw, routes) {
  const s = await calPage(calHub([]), routes);
  s.need('#caldav-user-input').value = user;
  s.need('#caldav-pw-input').value = pw;
  return s;
}

test('iCloud: empty fields show a form error, keep the Apple ID and never call the hub', async () => {
  const s = await signIn('me@example.com', '');
  const before = s.calls.length;
  await s.press('[data-caldav-connect]');
  assert.match(s.html(), /Type both the Apple ID and the app-specific password/);
  assert.equal(s.need('#caldav-user-input').value, 'me@example.com');
  assert.equal(s.calls.length, before);
});

test('iCloud: a good sign-in blanks the password, shows the account and tests at once', async () => {
  const s = await signIn('bot@example.com', 'app-specific-pw', {
    'POST /api/integrations/icloud_caldav/test': { ok: true, events: 5, reminders: 1 } });
  const typed = s.need('#caldav-pw-input');
  s.routes['POST /api/integrations/icloud_caldav/credentials'] = () => { s.state.hub = calHub(); return {}; };
  await s.press('[data-caldav-connect]');
  await settleReload();
  assert.equal(typed.value, '');
  const cred = s.sent('POST', '/api/integrations/icloud_caldav/credentials');
  assert.deepEqual(cred[0].body, { user: 'bot@example.com', app_password: 'app-specific-pw' });
  assert.ok(!s.calls.some((c) => c !== cred[0] && JSON.stringify(c).includes('app-specific-pw')));
  assert.match(s.html(), /bot@example\.com/);
  assert.match(s.html(), /Connected - 5 events, 1 reminder\./);
  assert.equal(s.run('caldavUi.user'), '', 'nothing kept to prefill a later form');
});

test('iCloud: a failed sign-in says why, keeps the Apple ID and never the password', async () => {
  const s = await signIn('bot@example.com', 'wrong-pw', {
    'POST /api/integrations/icloud_caldav/credentials': refuse(401, 'Sign-in rejected.') });
  await s.press('[data-caldav-connect]');
  assert.match(s.html(), /Sign-in rejected\./);
  assert.equal(s.need('#caldav-user-input').value, 'bot@example.com');
  assert.equal(s.need('#caldav-pw-input').value, '');
  assert.ok(!s.need('[data-caldav-connect]').disabled, 'not stuck on Connecting');
  assert.doesNotMatch(s.html(), /wrong-pw/);
  assert.doesNotMatch(s.run('JSON.stringify(caldavUi)'), /wrong-pw/);
});

test('iCloud: the Apple ID is kept as it is typed, and dropped on a fresh open', async () => {
  const s = await calPage(calHub([]));
  const field = s.need('#caldav-user-input');
  field.value = 'me@example.com';
  s.fire('input', { target: { id: 'caldav-user-input' } });
  assert.equal(s.run('caldavUi.user'), 'me@example.com');
  s.run("caldavUi.formError = 'stale';");
  s.sandbox.openOverlay('settings');
  assert.equal(s.run('caldavUi.user'), '');
  assert.equal(s.run('caldavUi.formError'), '');
});

test('iCloud: Test shows it is testing, then the result, and refreshes the calendars', async () => {
  let release;
  const s = await calPage(calHub(), { 'GET /api/integrations/icloud_caldav/collections': coll(),
    'POST /api/integrations/icloud_caldav/test': () => new Promise((r) => { release = r; }) });
  const loads = s.sent('GET', COLLS).length;
  const done = s.sandbox.stClick(s.need('[data-caldav-test]'));
  assert.ok(s.need('[data-caldav-test]').disabled);
  assert.match(s.html(), /Testing…/);
  await flush();
  release({ needs_auth: true });
  await done;
  await settleReload();
  assert.match(s.html(), /Sign-in rejected/);
  assert.equal(s.sent('GET', COLLS).length, loads + 1);
});

test('iCloud: a test that cannot reach the hub shows why', async () => {
  const s = await calPage();
  await s.press('[data-caldav-test]');
  assert.match(s.html(), /class="st-note warn">offline in test</);
});

test('iCloud: Sign out deletes the credentials, clears the old results and goes back to the form', async () => {
  const s = await calPage(calHub(), { 'GET /api/integrations/icloud_caldav/collections': coll() });
  s.run('caldavUi.testResult = { ok: true, events: 1, reminders: 0 }; caldavUi.collectionsError = true;');
  s.routes['DELETE /api/integrations/icloud_caldav/credentials'] = () => { s.state.hub = calHub([]); return {}; };
  await s.press('[data-caldav-disconnect]');
  assert.equal(s.sent('DELETE', '/api/integrations/icloud_caldav/credentials').length, 1);
  assert.equal(s.run('caldavUi.testResult'), null);
  assert.equal(s.run('caldavUi.collections.length'), 0);
  assert.equal(s.run('caldavUi.collectionsError'), false);
  s.need('[data-caldav-connect]');
});

test('iCloud: a failed Sign out says so and keeps the account', async () => {
  const s = await calPage();
  await s.press('[data-caldav-disconnect]');
  assert.match(s.fail().innerHTML, /offline in test/);
  s.need('[data-caldav-disconnect]');
});

test('iCloud: the check-off switch sends the new readonly value and follows the hub; a failure says so', async () => {
  const s = await calPage();
  await s.press('[data-caldav-readonly]');
  assert.ok(s.fail());
  assert.equal(s.need('[data-caldav-readonly]').getAttribute('aria-checked'), 'false');
  s.routes['PATCH /api/integrations/icloud_caldav'] = () => { s.state.hub = calHub([ICLOUD({ readonly: false })]); return {}; };
  await s.press('[data-caldav-readonly]');
  assert.deepEqual(s.sent('PATCH', '/api/integrations/icloud_caldav').at(-1).body, { readonly: false });
  assert.equal(s.need('[data-caldav-readonly]').getAttribute('aria-checked'), 'true');
});

test('iCloud calendars: asked for on every open; none asked for when signed out', async () => {
  const s = await calPage(calHub(), { [`GET ${COLLS}`]: coll() });
  assert.equal(s.sent('GET', COLLS).length, 1);
  s.need('[data-caldav-collection-toggle="caldav:ab12"]');
  const out = await calPage(calHub([]));
  assert.equal(out.sent('GET', COLLS).length, 0);
});

test('iCloud calendars: a failed refresh keeps the last list and flags it; a good one clears the flag', async () => {
  const s = await calPage(calHub(), { [`GET ${COLLS}`]: coll() });
  s.routes[`GET ${COLLS}`] = refuse(500, 'boom');
  s.sandbox.console = { ...console, warn: () => {} };
  await s.sandbox.fetchCaldavCollections();
  s.need('[data-caldav-collection-toggle="caldav:ab12"]');
  assert.match(s.html(), /may be out of date/);
  s.routes[`GET ${COLLS}`] = { collections: [] };
  await s.sandbox.fetchCaldavCollections();
  assert.match(s.html(), /No calendars found yet/);
});

test('iCloud calendars: a switch sends the opposite with the id encoded, then refetches', async () => {
  const url = `${COLLS}/caldav%3Aab12`;
  let on = true;
  const s = await calPage(calHub(), { [`GET ${COLLS}`]: () => coll(on) });
  s.routes[`PATCH ${url}`] = () => { on = false; return {}; };
  await s.press('[data-caldav-collection-toggle="caldav:ab12"]');
  assert.deepEqual(s.sent('PATCH', url)[0].body, { enabled: false });
  assert.equal(s.need('[data-caldav-collection-toggle="caldav:ab12"]').getAttribute('aria-checked'), 'false');
});

test('iCloud calendars: a failed switch says so and stays; an unknown id does nothing', async () => {
  const s = await calPage(calHub(), { [`GET ${COLLS}`]: coll() });
  await s.press('[data-caldav-collection-toggle="caldav:ab12"]');
  assert.match(s.fail().innerHTML, /offline in test/);
  assert.equal(s.need('[data-caldav-collection-toggle="caldav:ab12"]').getAttribute('aria-checked'), 'true');
  const before = s.calls.length;
  await s.sandbox.toggleCaldavCollection('nope');
  assert.equal(s.calls.length, before);
});

test('to-do list: the choice shows only with iCloud, with a view-only hint while it is one-way', async () => {
  const none = await calPage(calHub([]));
  assert.equal(none.el('[data-todo-source]'), null);
  const s = await calPage(calHub([ICLOUD()], 'icloud'));
  assert.equal(s.need('[data-todo-source="icloud"]').getAttribute('aria-pressed'), 'true');
  assert.match(s.html(), /To check them off here, turn on the switch under iCloud/);
});

test('to-do list: a new source is sent, shown, and the open view refetched', async () => {
  const s = await calPage(calHub([ICLOUD({ readonly: false })]), {
    'GET /api/reminders': { buckets: { overdue: [], today: [], upcoming: [], no_date: [] }, configured: true, writable: true } });
  s.routes['PATCH /api/todo-source'] = () => { s.state.hub = calHub([ICLOUD({ readonly: false })], 'icloud'); return {}; };
  const done = s.sandbox.stClick(s.need('[data-todo-source="icloud"]'));
  s.run("openView = 'todos';");
  await done;
  assert.deepEqual(s.sent('PATCH', '/api/todo-source')[0].body, { source: 'icloud' });
  assert.equal(s.sent('GET', '/api/reminders').length, 1);
  assert.equal(s.need('[data-todo-source="icloud"]').getAttribute('aria-pressed'), 'true');
});

// ---- How it works ----

const helpHub = () => HUB({ integrations: [INTEG('chores'), INTEG('todos'), INTEG('weather'),
  INTEG('laundry', { enabled: false })], todo_source: 'local', backup: { known: true } });

test('help: lists only the features this wall has on', async () => {
  const s = await mountSettings({ page: 'help', hub: helpHub() });
  const html = s.html();
  for (const id of ['chores', 'trips', 'editing', 'todos', 'weather', 'phone', 'screen', 'backup']) {
    assert.match(html, new RegExp(`data-help="${id}"`), `${id} topic shows`);
  }
  for (const id of ['laundry', 'cameras', 'calendar', 'printer']) {
    assert.ok(!html.includes(`data-help="${id}"`), `${id} topic hidden`);
  }
  assert.match(html, /<details class="help-item"/, 'native tap-to-open rows');
});

test('help: a repaint keeps an open topic open', async () => {
  const s = await mountSettings({ page: 'help', hub: helpHub() });
  const first = s.need('[data-help="trips"]');
  first.open = true;
  s.run("hubData = { integrations: [{ id: 'chores', enabled: true }, { id: 'laundry', enabled: true }] };");
  s.sandbox.stRefresh();
  const again = s.need('[data-help="trips"]');
  assert.notEqual(again, first, 'it did repaint');
  assert.equal(again.open, true);
  assert.notEqual(s.need('[data-help="chores"]').open, true);
});

test('help: says Loading before the first poll, and unreachable once a poll fails', async () => {
  const s = await mountSettings({ page: 'help', hub: null });
  s.document.body.dataset.conn = '';
  s.sandbox.stPaint(true);
  assert.match(s.html(), /Loading what this wall has on\./);
  for (const id of ['chores', 'trips', 'editing', 'todos']) assert.match(s.html(), new RegExp(`data-help="${id}"`));
  s.routes['GET /api/hub'] = undefined;
  await s.sandbox.poll();
  assert.match(s.html(), /The hub could not be reached/);
  assert.doesNotMatch(s.html(), /Loading what this wall has on/);
});

test('help: a failing card says so once the answer is in', async () => {
  const s = await mountSettings({ page: 'help', hub: HUB({ integrations: [INTEG('laundry', { status: 'needs_auth' })] }) });
  assert.match(s.html(), /not connecting right now/);
});

test('help: openHelp opens Settings on How it works', () => {
  const { sandbox } = newHub();
  const opened = [];
  sandbox.openOverlay = (v) => opened.push(v);
  sandbox.stGo = (p) => opened.push(p);
  sandbox.openHelp();
  assert.deepEqual(opened, ['settings', 'help']);
});

test('a switched-off card stamps its body gate, and switching it on clears it', () => {
  const { sandbox, document } = newHub();
  sandbox.renderIntegrations({ integrations: [INTEG('weather'), INTEG('cameras', { enabled: false })] });
  assert.ok(document.body.classList.contains('integ-off-cameras'));
  assert.ok(!document.body.classList.contains('integ-off-weather'));
  sandbox.renderIntegrations({ integrations: [INTEG('cameras')] });
  assert.ok(!document.body.classList.contains('integ-off-cameras'));
});

test('wallet: After the biggest bonus shows the saved side; only the other side sends', async () => {
  const s = await walletPage(WALLET(), { 'PUT /api/rewards/settings': {} });
  const [keep, over] = ['0', '1'].map((v) => `[data-rw-restart="${v}"]`);
  assert.equal(s.need(over).getAttribute('aria-pressed'), 'true');
  assert.equal(s.need(keep).getAttribute('aria-pressed'), 'false');
  await s.press(over);
  assert.equal(s.sent('PUT', '/api/rewards/settings').length, 0, 'already lit');
  await s.press(keep);
  assert.equal(s.sent('PUT', '/api/rewards/settings')[0].body.restart_on, false);
});

test('calendars: a list that will not load says so and can be tried again', async () => {
  const s = await mountSettings({ page: 'cal', routes: { 'GET /api/integrations': undefined } });
  s.sandbox.stLoadSetup && await s.sandbox.stLoadSetup();
  assert.match(s.html(), /Couldn’t load the calendar list\./);
  assert.doesNotMatch(s.html(), /Loading\./);
  s.routes['GET /api/integrations'] = { not_set_up: [], calendars: [{ name: 'Family', kind: 'google', color: '#123456' }] };
  await s.press('[data-st-reload="setup"]');
  assert.match(s.html(), /Family/);
});

test('backups: a repaint while a job runs keeps both buttons off', () => {
  const { sandbox } = newHub();
  const st = { enabled: true, last_ok: { at: '2026-12-01T00:00:00Z' }, keep: {}, password_set: true };
  const off = (html) => Array.from(html.matchAll(/<button[^>]*data-bk-(run|test)="1"[^>]*>([^<]*)/g), (m) => [m[1], m[2], /\bdisabled\b/.test(m[0])]);
  const at = Date.parse('2026-12-01T01:00:00Z');
  assert.deepEqual(off(sandbox.backupsPageHtml(st, '', at, false, '')), [['run', 'Back up now', false], ['test', 'Test now', false]]);
  assert.deepEqual(off(sandbox.backupsPageHtml(st, '', at, false, 'bk_test')), [['run', 'Back up now', true], ['test', 'Testing…', true]]);
  assert.deepEqual(off(sandbox.backupsPageHtml(st, '', at, false, 'bk_run')), [['run', 'Backing up…', true], ['test', 'Test now', true]]);
});

// ---- payouts that go wrong ----

const PAY = '/api/rewards/payout/1?expect=1850';

test('payout: Try again after a failure only looks at the wallet again, and never pays by itself', async () => {
  const s = await walletPage(WALLET(), { [`POST ${PAY}`]: refuse(500, 'The hub could not write.') });
  await s.press('[data-rw-pay="1"]');
  await settleReload();
  const loads = s.sent('GET', '/api/rewards').length;
  await s.tap('[data-st-retry]');
  assert.equal(s.sent('POST', PAY).length, 1, 'still the one payout');
  assert.equal(s.sent('GET', '/api/rewards').length, loads + 1);
  assert.equal(s.fail(), null);
});

test('payout: a changed amount says what the wallet holds now, or that it is already paid', async () => {
  for (const [cents, words] of [[1880, /holds \$18\.80 now, so nothing was paid/], [0, /already paid/]]) {
    const s = await walletPage(WALLET(), {
      [`POST ${PAY}`]: refuse(409, { balance_changed: true, balance_cents: cents }) });
    await s.press('[data-rw-pay="1"]');
    assert.match(s.fail().innerHTML, words, `${cents} cents`);
  }
});

// ---- every write the hub may guard with the parent PIN ----

const PIN_WRITES = [
  { name: 'payout', method: 'POST', url: PAY,
    open: (r) => walletPage(WALLET(), r), act: (s) => s.press('[data-rw-pay="1"]') },
  { name: 'earns money', method: 'PUT', url: '/api/rewards/people/1/earns',
    open: (r) => openPerson(WALLET(), r), act: (s) => s.press('[data-rw-earns="1"]') },
  { name: 'backup password', method: 'POST', url: '/api/backups/password',
    open: (r) => typedPassword(r), act: (s) => s.press('[data-bk-savepw]') },
  { name: 'use this backup folder', method: 'POST', url: '/api/backups/adopt',
    open: (r) => backupsPage(BACKUPS({ enabled: false, why_off: 'marker_missing' }), r),
    act: (s) => s.press('[data-bk-adopt]') },
  { name: 'iCloud sign out', method: 'DELETE', url: '/api/integrations/icloud_caldav/credentials',
    open: (r) => calPage(calHub(), r), act: (s) => s.press('[data-caldav-disconnect]') },
  // the hub asks when a sign-in would replace the account it already holds
  { name: 'replacing the iCloud account', method: 'POST', url: '/api/integrations/icloud_caldav/credentials',
    open: (r) => signIn('bot@example.com', 'app-specific-pw', r), act: (s) => s.press('[data-caldav-connect]') },
  { name: 'deleting a person', method: 'DELETE', url: '/api/admin/people/1',
    open: (r) => openPerson(WALLET(), r),
    act: async (s) => { await s.tap('[data-pdel="1"]'); await s.sandbox.confirmDelete(); } },
  { name: 'turning a card off', method: 'PATCH', url: '/api/integrations/weather',
    open: (r) => mountSettings({ page: 'cards', hub: cardsHub(), routes: r }),
    act: (s) => s.press('[data-integ-toggle="weather"]') },
];

for (const w of PIN_WRITES) {
  test(`parent PIN: ${w.name} asks once, sends the PIN, and saves`, async () => {
    const s = await w.open({ [`${w.method} ${w.url}`]: (call) => (call.headers['X-Parent-Pin']
      ? {} : refuse(403, { pin: 'required' })) });
    const asked = pinAsks(s);
    await w.act(s);
    await settleReload();
    const sent = s.sent(w.method, w.url);
    assert.equal(asked.length, 1);
    assert.deepEqual(sent.map((c) => c.headers['X-Parent-Pin']), [undefined, '2468']);
    assert.deepEqual(sent[1].body, sent[0].body, 'the same change the second time');
    assert.equal(s.fail(), null);
    assert.doesNotMatch(s.toast(), /needs a parent|Couldn’t|HTTP/);
  });
}

// ---- people, changed from Settings ----

const PERSON = (id, name, active = 1) => ({ id, name, color: '#4a8', active });

async function peoplePage() {
  const roster = { people: [PERSON(1, 'Ava'), PERSON(2, 'Milo')], chores: [], away_periods: [] };
  const s = await mountSettings({ page: 'people', routes: {
    'GET /api/rewards': WALLET(), 'GET /api/admin/state': () => ({ ...roster, people: [...roster.people] }) } });
  await s.tap('[data-st-person="1"]');
  return { s, roster };
}

test('people: the On the wall switch sends the change and the row follows', async () => {
  const { s, roster } = await peoplePage();
  s.routes['PATCH /api/admin/people/1'] = () => { roster.people[0] = PERSON(1, 'Ava', 0); return {}; };
  assert.doesNotMatch(s.html(), /Not on the wall/);
  await s.tap('[data-ptoggle="1"]');
  assert.deepEqual(s.sent('PATCH', '/api/admin/people/1')[0].body, { active: 0 });
  assert.match(s.html(), /Not on the wall/);
  assert.equal(s.need('[data-ptoggle="1"]').getAttribute('aria-checked'), 'false');
});

test('people: Delete removes the row from the Settings page', async () => {
  const { s, roster } = await peoplePage();
  s.routes['DELETE /api/admin/people/1'] = () => { roster.people.shift(); return {}; };
  await s.tap('[data-pdel="1"]');
  assert.equal(s.sent('DELETE', '/api/admin/people/1').length, 0, 'only after the confirm');
  await s.sandbox.confirmDelete();
  await settleReload();
  assert.equal(s.el('[data-st-person="1"]'), null);
  s.need('[data-st-person="2"]');
});

test('people: a reload that fails keeps the list and says it may be out of date', async () => {
  const { s } = await peoplePage();
  assert.doesNotMatch(s.html(), /may be out of date/);
  s.routes['GET /api/admin/state'] = refuse(500, 'busy');
  await s.sandbox.ensurePeopleThenRerender();
  assert.match(s.html(), /This list may be out of date/);
  s.need('[data-st-person="2"]');
  s.need('[data-st-people]');
});

// ---- wallet rules ----

const RULES = '/api/rewards/settings';

async function rulesPage(settings = {}) {
  const state = WALLET();
  Object.assign(state.settings, settings);
  const s = await walletPage(() => ({ ...state, settings: { ...state.settings } }), {
    [`PUT ${RULES}`]: (call) => { Object.assign(state.settings, call.body); return {}; } });
  return { s, state };
}
const bodies = (s) => s.sent('PUT', RULES).map((c) => c.body);
const settleSave = async (s) => { s.runTimers((t) => t.ms === 700); await settleReload(); };

test('wallet rules: a pay step is sent in cents as typed, and only that list goes', async () => {
  const { s } = await rulesPage({ levels_on: true, levels: [[10, 35], [25, 50]] });
  await s.tap('[data-st-step="lv:new"]');
  s.need('[name="st_days"]').value = '40';
  s.need('[name="st_amt"]').value = '60';
  await s.press('[data-st-step-save="lv:new"]');
  assert.deepEqual(bodies(s), [{ levels: [[10, 35], [25, 50], [40, 60]] }]);
});

test('wallet rules: Remove drops only that step', async () => {
  const { s } = await rulesPage({ levels_on: true, levels: [[10, 35], [25, 50], [40, 60]] });
  await s.tap('[data-st-step="lv:25"]');
  await s.press('[data-st-step-del="lv:25"]');
  assert.deepEqual(bodies(s), [{ levels: [[10, 35], [40, 60]] }]);
});

test('wallet rules: the cutoff time and a typed amount each send only themselves', async () => {
  const { s } = await rulesPage();
  const time = s.need('[name="fix_cutoff"]');
  time.value = '08:30';
  s.sandbox.stChange(time);
  await settleSave(s);
  const cents = s.need('[name="cents_per_chore"]');
  cents.value = '45';
  await s.sandbox.stChange(cents);
  assert.deepEqual(bodies(s), [{ fix_cutoff: '08:30' }, { cents_per_chore: 45 }]);
});

test('wallet rules: a second + while the first is still saving ends on the newest amount', async () => {
  const { s, state } = await rulesPage();
  let release;
  const save = s.routes[`PUT ${RULES}`];
  s.routes[`PUT ${RULES}`] = (call) => new Promise((r) => { release = () => r(save(call)); });
  await s.press('[data-rw-step="5"]');
  await settleSave(s);
  await s.press('[data-rw-step="5"]');
  await settleSave(s);
  assert.equal(bodies(s).length, 1, 'one save at a time');
  s.routes[`PUT ${RULES}`] = save;
  release();
  await settleReload();
  s.runTimers((t) => t.ms === 300);
  await settleReload();
  assert.deepEqual(bodies(s), [{ cents_per_chore: 35 }, { cents_per_chore: 40 }]);
  assert.equal(state.settings.cents_per_chore, 40);
  assert.match(s.html(), /name="cents_per_chore" value="40"/);
});

test('wallet rules: Try again keeps a change made since the failure', async () => {
  for (const [first, then, want] of [
    ['[data-rw-toggle="shields_on"]', ['[data-rw-step="5"]'], { shields_on: false, cents_per_chore: 35 }],
    // the same rule twice: the newer amount wins over the refused one
    ['[data-rw-step="5"]', ['[data-rw-step="5"]', '[data-rw-step="5"]'], { cents_per_chore: 40 }],
  ]) {
    const { s } = await rulesPage();
    const save = s.routes[`PUT ${RULES}`];
    s.routes[`PUT ${RULES}`] = refuse(500, 'Busy.');
    await s.press(first);
    await settleSave(s);
    s.routes[`PUT ${RULES}`] = save;
    for (const sel of then) await s.press(sel);
    await s.tap('[data-st-retry]');
    await settleReload();
    assert.deepEqual(bodies(s).at(-1), want);
  }
});

test('wallet: the switch turns it off with one card change and starts nothing', async () => {
  const s = await mountSettings({ page: 'wallet', hub: HUB({ integrations: [INTEG('rewards')] }), routes: {
    'GET /api/rewards': WALLET(), 'PATCH /api/integrations/rewards': {} } });
  await s.press('[data-st-wallet]');
  assert.deepEqual(s.sent('PATCH', '/api/integrations/rewards').map((c) => c.body), [{ enabled: false }]);
  assert.equal(s.sent('POST', '/api/rewards/enable').length, 0);
});

// ---- answers that leave the outcome unsure ----

test('save: a hub that took too long is never reported as saved or unchanged', async () => {
  const s = await mountSettings({ page: 'dim', routes: { 'PUT /api/dim-hours': () => {
    const e = new Error('This operation was aborted'); e.name = 'AbortError'; throw e; } } });
  await s.press('[data-st-dim]');
  assert.match(s.fail().innerHTML, /may or may not have saved/);
  assert.doesNotMatch(s.fail().innerHTML, /nothing changed|aborted/);
});

test('save: saved but the screen could not refresh says exactly that', async () => {
  const s = await mountSettings({ page: 'dim', routes: { 'PUT /api/dim-hours': {} } });
  s.routes['GET /api/hub'] = refuse(500, 'down');
  await s.press('[data-st-dim]');
  assert.match(s.status(), /Saved, but this screen couldn’t refresh/);
  assert.match(s.toast(), /Saved, but this screen couldn’t refresh/);
  assert.equal(s.fail(), null);
});

// ---- a half-typed bonus ----

async function typingBonus(open, settings = {}) {
  const state = WALLET({ pin_set: true });
  Object.assign(state.settings, settings);
  const s = await walletPage(() => ({ ...state, people: state.people.map((p) => ({ ...p })) }));
  s.run("parentPinCache = { pin: '2468', until: Date.now() + 90000 };");
  s.sandbox.stPaint(true);
  await s.tap(`[data-st-step="${open}"]`);
  const type = (days, amt) => {
    s.need('[name="st_days"]').value = days;
    s.need('[name="st_amt"]').value = amt;
  };
  const shown = () => ['st_days', 'st_amt'].map((n) => s.need(`[name="${n}"]`).value);
  return { s, state, type, shown };
}

test('bonus typing survives leaving the field, a poll and the unlock clock', async () => {
  const { s, state, type, shown } = await typingBonus('ms:new');
  type('33', '4.5');
  s.fire('focusout', { target: s.need('[name="st_amt"]') });
  s.runTimers((t) => t.ms === 0);
  assert.deepEqual(shown(), ['33', '4.5'], 'after leaving the field');
  state.people[0].balance_cents = 1900;     // something to redraw
  await s.sandbox.poll();
  await settleReload();
  assert.match(s.html(), /\$19\.00/, 'the poll did redraw');
  assert.deepEqual(shown(), ['33', '4.5'], 'after a poll');
  s.run('parentPinCache.until -= 30000;');
  s.sandbox.stTick();
  assert.deepEqual(shown(), ['33', '4.5'], 'after the clock moved');
});

test('bonus typing: opening another bonus shows that bonus’s own numbers', async () => {
  const { s, type, shown } = await typingBonus('ms:25', { milestones: [[25, 500], [100, 500]] });
  type('30', '7');
  await s.tap('[data-st-step="ms:100"]');
  assert.deepEqual(shown(), ['100', '5']);
});

test('bonus typing: a bonus another screen adds does not touch what was typed', async () => {
  const { s, state, type, shown } = await typingBonus('ms:new', { milestones: [[25, 500]] });
  type('60', '15');
  state.settings.milestones = [[25, 500], [50, 700]];     // the suggested days move to 75
  await s.sandbox.stLoadRewards();
  assert.match(s.html(), /At 50 days in a row/, 'it did redraw');
  assert.deepEqual(shown(), ['60', '15']);
});

test('bonus typing: the save goes to the bonus being changed, wherever it sits now', async () => {
  const { s, state, type, shown } = await typingBonus('ms:100', { milestones: [[25, 500], [100, 500]] });
  s.routes[`PUT ${RULES}`] = {};
  type('100', '9');
  state.settings.milestones = [[10, 500], [25, 500], [100, 500]];
  await s.sandbox.stLoadRewards();
  assert.deepEqual(shown(), ['100', '9']);
  await s.press('[data-st-step-save="ms:100"]');
  assert.deepEqual(bodies(s), [{ milestones: [[10, 500], [25, 500], [100, 900]] }]);
});

test('bonus typing: a bonus another screen removed closes and says so, and saves nothing', async () => {
  const { s, state, type } = await typingBonus('ms:25', { milestones: [[25, 500], [100, 500]] });
  type('25', '9');
  state.settings.milestones = [[100, 500]];
  await s.sandbox.stLoadRewards();
  assert.equal(s.el('[name="st_amt"]'), null);
  assert.match(s.fail().innerHTML, /Another screen changed or removed that one/);
  await s.sandbox.stStepSave('ms:25');
  await s.sandbox.stStepDel('ms:25');
  assert.deepEqual(bodies(s), []);
});

// ---- the gear, the cards list and the poll ----

test('the gear opens Settings on Look, and Done closes it', async () => {
  const s = await mountSettings({ open: false });
  const gear = { closest: (sel) => (sel === '#wall-gear' ? gear : null) };
  s.fire('click', { target: gear });
  await settleReload();
  assert.equal(s.run('openView'), 'settings');
  assert.equal(s.need('[data-st-go="look"]').getAttribute('aria-current'), 'page');
  await s.tap('.st-done');
  assert.equal(s.run('openView'), null);
});

test('cards: a set-up list that did not load offers Try again, which loads it', async () => {
  const s = await mountSettings({ page: 'cards', hub: cardsHub(), routes: {
    'GET /api/integrations': refuse(500, 'busy') } });
  assert.match(s.html(), /Couldn’t load what is left to set up/);
  s.routes['GET /api/integrations'] = { not_set_up: [{ id: 'printer', name: 'Printer' }], calendars: [] };
  await s.tap('[data-st-reload="setup"]');
  assert.doesNotMatch(s.html(), /Couldn’t load what is left/);
  assert.match(s.html(), /Not set up yet[\s\S]*Printer/);
});

test('a poll asks for the wallet again only on the pages that show it', async () => {
  const s = await mountSettings({ routes: { 'GET /api/rewards': WALLET() } });
  const ids = JSON.parse(s.run('JSON.stringify(Object.keys(ST_PAGES))'));
  const asked = [];
  for (const id of ids) {
    s.sandbox.stGo(id);
    await settleReload();
    const before = s.sent('GET', '/api/rewards').length;
    await s.sandbox.poll();
    await settleReload();
    if (s.sent('GET', '/api/rewards').length > before) asked.push(id);
  }
  assert.deepEqual(asked.sort(), ['people', 'pin', 'wallet']);
});

test('a poll leaves the wallet alone while a rule is waiting or saving', async () => {
  const { s } = await rulesPage();
  const loads = () => s.sent('GET', '/api/rewards').length;
  let release;
  s.routes[`PUT ${RULES}`] = () => new Promise((r) => { release = r; });
  await s.press('[data-rw-step="5"]');
  let before = loads();
  await s.sandbox.poll();
  await settleReload();
  assert.equal(loads(), before, 'still settling');
  await settleSave(s);
  before = loads();
  await s.sandbox.poll();
  await settleReload();
  assert.equal(loads(), before, 'still saving');
  release({});
  await settleReload();
});

// ---- this screen's keyboard, Edit chores, a locked-out PIN ----

async function keyboardPage({ hubUp = true, store, refuseStore = false } = {}) {
  const env = newHub({ mobile: false, store });
  const addresses = [];
  env.sandbox.URL = URL;
  env.sandbox.history = { replaceState: (a, b, url) => addresses.push(url) };
  env.sandbox.location.href = 'http://hub.example/?kiosk=1&x=2';
  if (refuseStore) env.sandbox.localStorage.setItem = () => { throw new Error('full'); };
  const s = await mountSettings({ env, page: 'screen', routes: hubUp ? { 'GET /api/version': { version: '1' } } : {} });
  s.sandbox.console = { ...console, warn: () => {} };
  return { ...s, addresses };
}

test('keyboard switch: on is remembered, the address is tidied and the page reloads', async () => {
  const s = await keyboardPage();
  assert.equal(s.need('[data-st-kb]').getAttribute('aria-checked'), 'false');
  await s.press('[data-st-kb]');
  assert.equal(s.sandbox.localStorage.getItem('oskKiosk'), '1');
  assert.deepEqual(s.addresses, ['http://hub.example/?x=2']);
  assert.equal(s.reloadCalls.length, 1);
});

test('keyboard switch: off forgets it; with the hub away nothing reloads and it says when it starts', async () => {
  const s = await keyboardPage({ hubUp: false, store: { oskKiosk: '1' } });
  assert.equal(s.need('[data-st-kb]').getAttribute('aria-checked'), 'true');
  await s.press('[data-st-kb]');
  assert.equal(s.sandbox.localStorage.getItem('oskKiosk'), null);
  assert.equal(s.reloadCalls.length, 0);
  assert.match(s.toast(), /starts the next time this page loads/);
});

test('keyboard switch: a browser that will not remember it says so and does not reload', async () => {
  const s = await keyboardPage({ refuseStore: true });
  await s.press('[data-st-kb]');
  assert.match(s.fail().innerHTML, /won’t remember that/);
  assert.equal(s.reloadCalls.length, 0);
});

test('Edit chores opens the editor, and with chores off says where to turn them on', async () => {
  const off = await mountSettings({ page: 'people', hub: HUB({ integrations: [INTEG('chores', { enabled: false })] }) });
  await off.press('[data-st-chores]');
  assert.match(off.toast(), /Chores are off\. Turn them on under What’s on the wall\./);
  assert.equal(off.run('openView'), 'settings');
  assert.equal(off.run('choreState.editing'), false);
  const on = await mountSettings({ page: 'people', hub: HUB({ integrations: [INTEG('chores')] }) });
  await on.press('[data-st-chores]');
  assert.equal(on.run('openView'), 'chores');
  assert.equal(on.run('choreState.editing'), true);
});

test('Unlock while locked out shows the wait and stays locked', async () => {
  const s = await walletPage(WALLET({ pin_set: true }), {
    'POST /api/rewards/pin/check': refuse(429, { pin: 'locked', wait_s: 120 }) });
  pinAsks(s);
  await s.press('[data-st-unlock]');
  assert.match(s.html(), /Too many wrong tries\. Try again in 2 minutes\./);
  assert.ok(s.need('[data-rw-pay="1"]').disabled);
});

test('Screen: the far view starts off, flips here only, and Show me brings it up', async () => {
  const s = await mountSettings({ page: 'screen' });
  const picks = [];
  s.sandbox.setFarView = (v) => { picks.push(v); s.document.documentElement.setAttribute('data-far-view', v); };
  assert.equal(s.el('[data-st-far-now]'), null);
  await s.press('[data-st-far]');
  assert.deepEqual(picks, ['on']);
  await s.press('[data-st-far]');
  await s.press('[data-st-far]');
  assert.deepEqual(picks, ['on', 'off', 'on']);
  let up = 0;
  s.sandbox.farEnter = () => { up += 1; assert.equal(s.run('openView'), null, 'Settings is out of the way first'); };
  await s.press('[data-st-far-now]');
  assert.equal(up, 1);
});

test('Screen: the picture moment starts on, flips here only, and Show me plays it', async () => {
  const s = await mountSettings({ page: 'screen' });
  const picks = [], root = s.document.documentElement;
  s.sandbox.setPicture = (v) => { picks.push(v); root.setAttribute('data-picture', v); };
  s.sandbox.picReady = () => (root.getAttribute('data-look') || 'none') !== 'none';
  root.setAttribute('data-look', 'none');
  await s.press('[data-st-pic]');
  await s.press('[data-st-pic]');
  assert.deepEqual(picks, ['off', 'on']);
  assert.equal(s.el('[data-st-pic-now]'), null, 'no picture to show');
  root.setAttribute('data-look', 'spring-blossom-lane');
  await s.press('[data-st-pic]');
  assert.equal(s.el('[data-st-pic-now]'), null, 'switched off');
  await s.press('[data-st-pic]');
  let asked = null;
  s.sandbox.picEnter = (now, a) => { asked = a; assert.equal(s.run('openView'), null, 'Settings is out of the way first'); };
  await s.press('[data-st-pic-now]');
  assert.equal(asked, true);
});

test('tickClock runs the picture moment once a second, and the clock survives it failing', () => {
  const { sandbox } = newHub();
  let ran = 0;
  sandbox.picTick = () => { ran += 1; };
  sandbox.tickClock();
  assert.equal(ran, 1);
  sandbox.picTick = () => { throw new Error('boom'); };
  assert.doesNotThrow(() => sandbox.tickClock());
});

test('tickClock runs the light and weather step, and the clock survives it failing', () => {
  const { sandbox } = newHub();
  let ran = 0;
  sandbox.skyTick = () => { ran += 1; throw new Error('boom'); };
  assert.doesNotThrow(() => sandbox.tickClock());
  assert.equal(ran, 1);
});

test('the extra snow and the rain are drawn once, in the far layer only', () => {
  const { sandbox } = newHub();
  const far = sandbox.seasonFxHtml('back'), near = sandbox.seasonFxHtml('front'), tile = sandbox.seasonFxHtml('tile');
  assert.equal(far.split('sn-snow back more').length, 2);
  assert.equal(far.split('class="sn-streak"').length - 1, 60);
  for (const other of [near, tile]) assert.doesNotMatch(other, /sn-streak|back more/);
});

// ---- smooth scrolling: the looping motion holds still, and the glass is one picture ----

function fakeTarget(inSeason) {
  const classes = new Set();
  return { classes, closest: (sel) => (inSeason && /\.season\b/.test(sel) ? {} : null),
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } };
}
function cssAnimation({ times = Infinity, season = false, playState = 'running' } = {}) {
  const target = fakeTarget(season);
  return { animationName: 'x', playState, target, effect: { target, getComputedTiming: () => ({ iterations: times }) },
    held: () => target.classes.has('scroll-held'),
    pause() { assert.fail('pause() takes a CSS animation away from the night rules for good'); },
    play() { assert.fail('and so does play()'); } };
}
function scriptedMove({ season = true } = {}) {
  return { playState: 'running', effect: { target: fakeTarget(season), getComputedTiming: () => ({ iterations: 1 }) },
    pause() { this.playState = 'paused'; }, play() { this.playState = 'running'; } };
}

test('a scroll holds every loop and season move still, then lets them go on', () => {
  const { document, fire, runTimers } = newHub();
  const loop = cssAnimation(), tick = cssAnimation({ times: 1 }), leaf = cssAnimation({ times: 1, season: true });
  const resting = cssAnimation({ playState: 'paused' });
  const walk = scriptedMove(), toast = scriptedMove({ season: false }), gone = scriptedMove();
  let asked = 0;
  document.getAnimations = () => { asked += 1; return [loop, tick, leaf, resting, walk, toast, gone]; };
  const held = () => [loop, tick, leaf, resting].map((a) => a.held());
  fire('scroll');
  fire('scroll');
  fire('scroll');
  assert.equal(asked, 1, 'the list is made once for a scroll, not on every scroll event');
  assert.deepEqual(held(), [true, false, true, false], 'a one-off outside the season layers, and what CSS has paused, are left alone');
  assert.deepEqual([walk.playState, toast.playState], ['paused', 'running']);
  gone.playState = 'idle';   // its creature left meanwhile
  runTimers((t) => t.ms === 180);
  assert.deepEqual(held(), [false, false, false, false]);
  assert.deepEqual([walk.playState, gone.playState], ['running', 'idle']);
  fire('scroll');
  assert.equal(asked, 2, 'the next scroll holds again');
  assert.deepEqual(held(), [true, false, true, false]);
});

test('one animation that refuses does not leave the others frozen', () => {
  const { document, fire, runTimers, sandbox } = newHub();
  const warned = [];
  sandbox.console = { warn: (...a) => warned.push(a.join(' ')), log() {}, error() {} };
  const no = () => { throw new Error('gone'); };
  const stuck = Object.assign(scriptedMove(), { pause: no }), limp = Object.assign(scriptedMove(), { play: no });
  const good = scriptedMove();
  document.getAnimations = () => [stuck, limp, good];
  fire('scroll');
  assert.equal(good.playState, 'paused');
  runTimers((t) => t.ms === 180);
  assert.equal(good.playState, 'running');
  assert.equal(warned.length, 2);
});

test('snDeadline: time held still for a scroll does not count, so a spider is not cut short mid-move', async () => {
  const { document, fire, runTimers, sandbox } = newHub();
  let now = 1000000;
  sandbox.Date = class extends Date { static now() { return now; } };
  document.getAnimations = () => [];
  let late = false;
  sandbox.snDeadline(700).then(() => { late = true; });
  fire('scroll');
  now += 700;
  const turn = () => new Promise((r) => setImmediate(r));
  runTimers((t) => t.ms === 700); await turn();
  assert.equal(late, false, 'all of it was spent held');
  assert.match(readFileSync(join(staticDir, 'hub.js'), 'utf8'), /Promise\.race\(\[anim\.finished, snDeadline\(Math\.round\(ms\) \+ 500\)\]\)/, 'and a move waits by it, with half a second to spare');
  runTimers((t) => t.ms === 180);   // the scroll rests
  now += 700;
  runTimers((t) => t.ms === 700); await turn();
  assert.equal(late, true);
});

test('the scroll listener is passive and hears every scroller, and an old browser just scrolls', () => {
  const { document, sandbox, fire } = newHub();
  const src = readFileSync(join(staticDir, 'hub.js'), 'utf8');
  assert.match(src, /document\.addEventListener\('scroll', scrollHold, \{ capture: true, passive: true \}\);/);
  assert.equal(document.getAnimations, undefined);
  fire('scroll');   // no getAnimations: nothing to hold, nothing thrown
  assert.equal(sandbox.scrollHoldList().length, 0);
});

test('glassBakeSvg: the same stack, with the photo inside it, as one SVG picture', () => {
  const { sandbox } = newHub();
  const stack = {
    'background-image': 'linear-gradient(rgba(1, 2, 3, 0.5), rgba(1, 2, 3, 0.5)), url("http://hub/seasons/glass/a.webp")',
    'background-position': '0% 0%, 50% 35%', 'background-size': 'auto, cover', 'background-repeat': 'repeat, no-repeat',
    'background-blend-mode': 'normal, darken', 'background-color': 'rgb(10, 13, 20)',
  };
  const svg = sandbox.glassBakeSvg(stack, { 'http://hub/seasons/glass/a.webp': 'data:image/webp;base64,AAAA' }, { svg: 'svg-names', html: 'html-names' });
  assert.match(svg, /^<svg xmlns="svg-names" width="100%" height="100%"><foreignObject width="100%" height="100%"><div xmlns="html-names" style="/);
  assert.ok(svg.includes('url(&quot;data:image/webp;base64,AAAA&quot;)'), 'the photo travels inside the picture: an SVG image may not load a file');
  assert.ok(!svg.includes('http://hub/'), 'no outside address is left in it');
  for (const part of ['background-blend-mode:normal, darken', 'background-size:auto, cover', 'background-position:0% 0%, 50% 35%',
    'background-repeat:repeat, no-repeat', 'background-color:rgb(10, 13, 20)', 'width:100%;height:100%']) {
    assert.ok(svg.includes(part), part);
  }
  assert.equal(svg.split('"').length % 2, 1, 'every quote inside the style is escaped');
});

// A page that can bake: the probe pane's ::before reports `stack.image`.
function bakery({ fetchOk = true } = {}) {
  const hub = newHub();
  const { sandbox, document } = hub;
  const classes = new Set(['glass-panes']);
  const root = document.documentElement;
  root.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) };
  root.dataset = {};
  const stack = { image: 'linear-gradient(red, red), url("http://hub/seasons/glass/a.webp")' };
  const made = [], fetched = [], warned = [], revoked = [], hold = {}, wide = { on: true };
  sandbox.window.matchMedia = (q) => { assert.equal(q, '(min-width: 1001px)'); return { matches: wide.on }; };
  Object.assign(sandbox, {
    getComputedStyle: (el, pseudo) => {
      assert.equal(pseudo, '::before');
      return { getPropertyValue: (k) => (k === 'background-image' ? stack.image : `value of ${k}`) };
    },
    fetch: async (u) => { fetched.push(u); return { ok: fetchOk, status: fetchOk ? 200 : 404, blob: async () => ({}) }; },
    FileReader: class { readAsDataURL() { this.result = 'data:image/webp;base64,AAAA'; this.onload(); } },
    Blob: class { constructor(parts, o) { this.text = parts.join(''); this.type = o.type; } },
    Image: class { decode() { return hold.decode ? hold.decode() : Promise.resolve(); } },
    URL: { createObjectURL: (b) => { made.push(b); return `blob:picture-${made.length}`; }, revokeObjectURL: (u) => revoked.push(u) },
    console: { warn: (...a) => warned.push(a.join(' ')), log() {}, error() {} },
    glassNames: () => ({ svg: 'svg-names', html: 'html-names' }),   // the fake page parses no markup
  });
  return { ...hub, classes, root, stack, made, fetched, warned, revoked, hold, wide, probe: { className: 'glass-pane glass-probe' } };
}

test('bakeGlass: the panes get one picture of their stack, made once per look', async () => {
  const b = bakery();
  await b.sandbox.bakeGlass(b.probe);
  assert.ok(b.classes.has('glass-baked'));
  assert.equal(b.root.style.getPropertyValue('--sn-baked'), 'url("blob:picture-1")');
  assert.equal(b.made[0].type, 'image/svg+xml');
  assert.ok(b.made[0].text.includes('data:image/webp;base64,AAAA'));
  assert.deepEqual(b.fetched, ['http://hub/seasons/glass/a.webp']);
  await b.sandbox.bakeGlass(b.probe);
  assert.equal(b.made.length, 1, 'nothing changed: not made again');
});

test('bakeGlass: a new look drops the old picture at once and shows the new one only when it is ready', async () => {
  const b = bakery();
  await b.sandbox.bakeGlass(b.probe);
  let ready;
  b.hold.decode = () => new Promise((ok) => { ready = ok; });
  b.stack.image = 'url("http://hub/seasons/glass/b.webp")';
  const second = b.sandbox.bakeGlass(b.probe);
  assert.ok(!b.classes.has('glass-baked'), 'the panes paint the new stack themselves while the picture is made');
  await new Promise((r) => setImmediate(r));
  assert.ok(!b.classes.has('glass-baked'));
  ready();
  await second;
  assert.ok(b.classes.has('glass-baked'));
  assert.equal(b.root.style.getPropertyValue('--sn-baked'), 'url("blob:picture-2")');
});

test('bakeGlass: a picture that arrives after the look changed again is thrown away', async () => {
  const b = bakery();
  let ready;
  b.hold.decode = () => new Promise((ok) => { ready = ok; });
  const first = b.sandbox.bakeGlass(b.probe);
  await new Promise((r) => setImmediate(r));
  b.stack.image = 'none';   // seasons switched off meanwhile
  await b.sandbox.bakeGlass(b.probe);
  ready();
  await first;
  assert.ok(!b.classes.has('glass-baked'), 'a picture of the old look must never cover the new one');
  assert.equal(b.root.style.getPropertyValue('--sn-baked'), undefined);
  assert.deepEqual(b.revoked, ['blob:picture-1']);
});

test('bakeGlass: with no photo (seasons off) or a photo that will not load, the panes keep their own stack', async () => {
  const off = bakery();
  off.stack.image = 'linear-gradient(red, red)';
  await off.sandbox.bakeGlass(off.probe);
  assert.ok(!off.classes.has('glass-baked'));
  assert.deepEqual([off.fetched, off.warned], [[], []]);

  const bad = bakery({ fetchOk: false });
  await bad.sandbox.bakeGlass(bad.probe);
  assert.ok(!bad.classes.has('glass-baked'));
  assert.equal(bad.warned.length, 1, 'said once, in the console');
  assert.match(bad.warned[0], /glass: could not make the still picture/);
  await bad.sandbox.bakeGlass(bad.probe);
  assert.equal(bad.fetched.length, 1, 'not again on every little change of the page');
  const turn = () => new Promise((r) => setImmediate(r));
  bad.runTimers((t) => t.ms === 30000); await turn();
  assert.equal(bad.fetched.length, 2, 'but again after a while');
  bad.runTimers((t) => t.ms === 60000); await turn();
  assert.equal(bad.fetched.length, 3, 'and later each time');
  bad.stack.image = 'url("http://hub/seasons/glass/b.webp")';
  await bad.sandbox.bakeGlass(bad.probe);
  assert.equal(bad.fetched.length, 4);
  bad.runTimers((t) => t.ms === 120000); await turn();
  assert.equal(bad.fetched.length, 4, 'the wait for the old look is off');
  bad.runTimers((t) => t.ms === 30000); await turn();
  assert.equal(bad.fetched.length, 5, 'and a new look starts with the short wait');
});

test('bakeGlass: a phone never loads the photo or makes the picture, and a widened window does', async () => {
  const b = bakery();
  b.wide.on = false;
  await b.sandbox.bakeGlass(b.probe);
  assert.deepEqual([b.fetched, b.made, b.classes.has('glass-baked')], [[], [], false]);
  b.root.dataset.layout = 'desktop';   // the wall layout on a narrow window shows the panes
  await b.sandbox.bakeGlass(b.probe);
  assert.equal(b.made.length, 1);

  const pad = bakery();   // Safari: an iPad is wide, and still keeps the live blur
  pad.sandbox.GestureEvent = class {};
  await pad.sandbox.bakeGlass(pad.probe);
  assert.equal(pad.fetched.length, 0);
  delete pad.sandbox.GestureEvent;
  await pad.sandbox.bakeGlass(pad.probe);
  assert.equal(pad.made.length, 1);
});

test('bakeGlass: a new tint keeps the old picture up and loads nothing; a picture that will not open is let go', async () => {
  const b = bakery();
  await b.sandbox.bakeGlass(b.probe);
  let ready;
  b.hold.decode = () => new Promise((ok) => { ready = ok; });
  b.stack.image = 'linear-gradient(blue, blue), url("http://hub/seasons/glass/a.webp")';
  const tint = b.sandbox.bakeGlass(b.probe, true);
  assert.ok(b.classes.has('glass-baked'), 'dawn must not fall back to the slow stack at every step');
  await new Promise((r) => setImmediate(r));
  ready();
  await tint;
  assert.equal(b.root.style.getPropertyValue('--sn-baked'), 'url("blob:picture-2")');
  assert.equal(b.fetched.length, 1, 'the photo is at hand');
  b.runTimers((t) => t.ms === 5000);
  assert.deepEqual(b.revoked, ['blob:picture-1'], 'the picture it replaced is let go');
  b.hold.decode = () => Promise.reject(new Error('no'));
  b.stack.image = 'url("http://hub/seasons/glass/a.webp")';
  await b.sandbox.bakeGlass(b.probe, true);
  assert.ok(!b.classes.has('glass-baked'), 'an old tint does not stay for good');
  assert.ok(b.revoked.includes('blob:picture-3'), 'and the failed one is not kept in memory');
  b.stack.image = 'none';
  await b.sandbox.bakeGlass(b.probe, true);
  assert.ok(!b.classes.has('glass-baked'));
});

test('watchGlassBake: bakes at once, on a real change of <html>, and when the window gets wide', async () => {
  const b = bakery();
  let seen, opts, turned;
  const asked = [];
  Object.assign(b.sandbox, { bakeGlass: (p, gentle) => asked.push([p.className, gentle]),
    MutationObserver: class { constructor(fn) { seen = fn; } observe(el, o) { opts = o; } } });
  b.sandbox.window.matchMedia = () => ({ matches: true, addEventListener: (t, fn) => { assert.equal(t, 'change'); turned = fn; } });
  const attrs = { 'data-look': 'b', 'data-theme-choice': 'auto', style: '--sn-am: .5' };
  b.root.getAttribute = (k) => attrs[k];
  b.sandbox.document.body.insertBefore = () => {};
  b.sandbox.watchGlassBake();
  assert.deepEqual(asked, [['glass-pane glass-probe', undefined]]);
  assert.equal(opts.attributes && opts.attributeOldValue, true);
  seen([{ attributeName: 'data-theme-choice', oldValue: 'auto' }]);
  assert.equal(asked.length, 1, 'the same value written again, every second, is nothing new');
  seen([{ attributeName: 'style', oldValue: '--sn-am: .4' }, { attributeName: 'data-theme-choice', oldValue: 'auto' }]);
  assert.equal(asked[1][1], true, 'a tint is a gentle change');
  seen([{ attributeName: 'style', oldValue: '--sn-am: .4' }, { attributeName: 'data-look', oldValue: 'a' }]);
  assert.equal(asked[2][1], false, 'a look is not');
  turned();
  assert.equal(asked.length, 4);
  assert.match(readFileSync(join(staticDir, 'hub.js'), 'utf8'), /\nwatchGlassBake\(\);\n/, 'and the page starts it');
});

// ---- the opened pages wear the seasonal look ----

test('openOverlay: chores, to-dos, the calendar and a person are look pages; the other views are not', () => {
  const { document, sandbox } = newHub();
  vm.runInContext("links = { panels: [{ id: 'x', url: '/x' }], camera_page: [] };", sandbox);
  const yes = ['chores', 'todos', 'calendar', 'person:2'];
  const no = ['settings', 'cameras-page', 'camera:drive', 'panel:x'];
  const is = (v) => vm.runInContext(`isLookPage(${JSON.stringify(v)})`, sandbox);
  assert.deepEqual([...yes, ...no].filter(is), yes);
  const on = () => document.body.classList.contains('look-page-open');
  for (const view of ['chores', 'todos', 'calendar']) {
    sandbox.openOverlay(view);
    assert.ok(on(), view);
    assert.match(document.getElementById('overlay-content').innerHTML,
      /^<div class="overlay-panel look-page"><span class="page-trim" aria-hidden="true"><\/span><div id="\w+-full">/, view);
    // straight on to a solid view: nothing of the look page may stay behind
    sandbox.openOverlay('cameras-page');
    assert.ok(!on(), 'the cameras stay as they are');
    sandbox.openOverlay(view);
    sandbox.openOverlay('panel:x');
    assert.ok(!on(), 'and so does a panel');
    sandbox.openOverlay(view);
    sandbox.closeOverlay();
    assert.ok(!on(), `${view} closed`);
  }
});

test('a look page hides the main page after its opener is noted, and shows it before the focus goes back', () => {
  const { document, sandbox } = newHub();
  const hidden = () => document.body.classList.contains('look-page-open');
  const seen = [];
  const watch = (el, name) => { el.focus = () => { seen.push([name, hidden()]); document.activeElement = el; }; };
  const opener = document.createElement('button');
  const home = document.getElementById('overlay-home');
  watch(opener, 'opener');
  watch(home, 'home');
  document.getElementById('overlay').contains = (el) => el === home;
  document.activeElement = opener;
  sandbox.openOverlay('chores');
  assert.ok(hidden());
  sandbox.closeOverlay();
  assert.deepEqual(seen, [['home', false], ['opener', false]]);
});

test('opened pages: words that would sit bare on the photo are marked as glass', () => {
  const { sandbox } = newHub();
  const read = (code) => vm.runInContext(code, sandbox);
  read("data_date = '2026-08-14'; choreState.day = '2026-08-14'; todoState.source = 'local'; todoState.data = null;");
  assert.match(read('todosFullHtml()'), /^<div class="cal-empty page-glass">/, 'the list could not load');
  read('todoState.data = { buckets: { now: [], soon: [], later: [] }, recent_done: [] };');
  const todos = read('todosFullHtml()');
  assert.match(todos, /class="todo-add page-glass"/);
  assert.match(todos, /class="todo-howto page-glass"/);
  // around the <details>, never on it: a closed one hides its pane with the rest
  assert.match(todos, /<div class="todo-recent-box page-glass"><details class="todo-recent">/);
  assert.match(todos, /<\/details><\/div>$/);
  assert.match(read('choresNavHtml()'), /^<div class="cal-nav page-glass">/);
  assert.match(read("calNavHtml('August')"), /^<div class="cal-nav page-glass">/);
  const month = read("monthHtml(2026, 8, [], '2026-08-14', null)");
  assert.match(month, /^<div class="mgrid page-glass">/);
  assert.equal(month.match(/page-glass/g).length, 1, 'one pane for the whole month, not one for each day');
  read("todoState.source = 'icloud'; todoState.reminders = { configured: false };");
  assert.match(read('todosFullHtml()'), /^<div class="cal-empty page-glass">/);
  read('todoState.reminders = { buckets: {} };');
  assert.match(read('todosFullHtml()'), /<div class="todo-none is-big page-glass">[^]*<b>Nothing on the list<\/b>/);
});

// --- chores makeover: today's ring, the all-done band, the opened page ------

const RING_P = (chores, more = {}) => ({ person: { id: 1, name: 'Ava', color: '#E86A9E' }, chores,
  week: [], streak: 0, total: chores.length, done_count: chores.filter((c) => c.done).length, ...more });
const RC = (id, done, more = {}) => ({ id, title: `c${id}`, icon: '', done, ...more });
const contrast = (a, b) => {
  const lum = (hex) => [0, 2, 4].reduce((s, i, k) => {
    const v = parseInt(hex.slice(1 + i, 3 + i), 16) / 255;
    return s + [2126, 7152, 722][k] / 10000 * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

test('inkOn: dark or white words, whichever reads on a person color, 4.5 to 1 on any color', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.inkOn('#E86A9E'), '#000000', 'demo pink takes dark');
  assert.equal(sandbox.inkOn('#1B2A6B'), '#FFFFFF', 'navy takes white');
  assert.equal(sandbox.inkOn('#fff'), '#000000', 'three-digit colors count');
  assert.equal(sandbox.inkOn('tomato'), null, 'a named color cannot be measured');
  assert.equal(sandbox.inkOn('transparent'), null);
  let worst = 99;
  for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
    const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    worst = Math.min(worst, contrast(hex, sandbox.inkOn(hex)));
  }
  assert.ok(worst >= 4.5, `worst custom color reads at ${worst.toFixed(2)} to 1`);
});

test('choreRingHtml: one piece for each chore, no number or letter, hidden from screen readers', () => {
  const { sandbox } = newHub();
  const ring = sandbox.choreRingHtml(2, 5, false);
  assert.match(ring, /^<span class="pring " aria-hidden="true">/);
  assert.doesNotMatch(ring, /<text|>[^<]*[A-Za-z0-9][^<]*</, 'nothing written inside it');
  const seg = Number(/pring-track"[^>]*stroke-dasharray="([\d.]+) 3\.2"/.exec(ring)[1]);
  assert.ok(Math.abs((seg + 3.2) * 5 - 2 * Math.PI * 15) < 0.1, 'five equal pieces go once around');
  assert.equal(/pring-arc"[^>]*stroke-dasharray="([^"]*)"/.exec(ring)[1].split(' ').length, 6, 'two lit, then dark');
  assert.doesNotMatch(sandbox.choreRingHtml(0, 5, false), /pring-arc/, 'nothing lit yet');
  assert.match(sandbox.choreRingHtml(5, 5, false), /class="pring is-all"[^]*pring-disc[^]*pring-tick/);
  assert.doesNotMatch(sandbox.choreRingHtml(4, 5, false), /is-all|pring-disc/);
  assert.match(sandbox.choreRingHtml(0, 1, false), /class="pring "/);
  assert.match(sandbox.choreRingHtml(1, 1, false), /is-all/);
  assert.doesNotMatch(sandbox.choreRingHtml(3, 20, false), /3\.2/, 'too many for pieces: one arc');
  assert.match(sandbox.choreRingHtml(9, 5, false), /is-all/, 'never more than all');
});

test('a day with nothing to do never looks finished: dotted ring, no band, its own words', () => {
  const { sandbox } = newHub();
  const day = sandbox.todayISO(Date.now());
  for (const [ring, why] of [[sandbox.choreRingHtml(0, 0, false), 'no chores'],
    [sandbox.choreRingHtml(2, 2, true), 'away with every chore done'], [sandbox.choreRingHtml(0, 3, true), 'away']]) {
    assert.match(ring, /class="pring is-idle"/, why);
    assert.doesNotMatch(ring, /is-all|pring-disc|pring-tick|pring-arc/, why);
  }
  const none = sandbox.personCardHtml(RING_P([]), { day });
  assert.match(none, /pring is-idle/);
  assert.match(none, /nothing this day/);
  assert.doesNotMatch(none, /card-done|ph-done|All done/);
  assert.match(none, /<span class="sr-only">No chores this day<\/span>/);
  const away = sandbox.personCardHtml(RING_P([RC(1, true)], { away: true }), { day });
  assert.match(away, /pring is-idle/);
  assert.doesNotMatch(away, /card-done|ph-done/);
});

test('the card says how many are done in words for a screen reader', () => {
  const { sandbox } = newHub();
  const day = sandbox.todayISO(Date.now());
  const said = (p, opts) => /<span class="sr-only">([^<]*)<\/span>/.exec(sandbox.personCardHtml(p, { day, ...opts }))[1];
  assert.equal(said(RING_P([RC(1, true), RC(2, true), RC(3, false), RC(4, false), RC(5, false)])), '2 of 5 done');
  assert.equal(said(RING_P([RC(1, false)])), '0 of 1 done');
  assert.equal(said(RING_P([RC(1, true), RC(2, true)])), 'All 2 done');
  assert.equal(said(RING_P([RC(1, true), RC(2, false)], { away: true })), 'Away. 1 of 2 done');
  assert.equal(said(RING_P([], { away: true })), 'Away');
  assert.equal(said(RING_P([RC(1, true), RC(2, false)]), { page: true, readonly: true, day: '2020-01-01' }), '1 of 2 done');
  assert.equal(sandbox.choreCountText('x', null, false), 'No chores this day');
});

test('all done: the head takes the person color with an ink that reads on it, and says so once', () => {
  const { sandbox } = newHub();
  const day = sandbox.todayISO(Date.now());
  const done = sandbox.personCardHtml(RING_P([RC(1, true), RC(2, true)]), { day });
  assert.match(done, /class="card person-card card-done has-ink slim"/);
  assert.match(done, /style="--pc:#E86A9E;--pci:#000000"/);
  assert.equal(done.match(/All done/g).length, 1);
  assert.match(done, /<span class="ph-done" aria-hidden="true"><i>All done<\/i><\/span>/, 'the hidden count already says it');
  const navy = sandbox.personCardHtml(RING_P([RC(1, true)], { person: { id: 1, name: 'Ava', color: '#1B2A6B' } }), { day });
  assert.match(navy, /--pci:#FFFFFF/);
  const named = sandbox.personCardHtml(RING_P([RC(1, true)], { person: { id: 1, name: 'Ava', color: 'tomato' } }), { day });
  assert.match(named, /class="card person-card card-done slim"/, 'no ink, so no band: the plain ring stays');
  assert.doesNotMatch(named, /--pci/);
  const part = sandbox.personCardHtml(RING_P([RC(1, true), RC(2, false)]), { day });
  assert.doesNotMatch(part, /ph-done|card-done/);
  assert.doesNotMatch(part + done, /just-ticked|card-celebrate/, 'motion is never part of the markup');
});

test('the head: ring, then the name with the week, then the streak under it; one line with no wallet', () => {
  const { sandbox } = newHub();
  const card = sandbox.personCardHtml(WALLET_P, { day: sandbox.todayISO(Date.now()) });
  assert.match(card, /<div class="person-head"><span class="pring[^]*<div class="ph-lines"><div class="ph-l1">[^]*person-name[^]*week-strip[^]*<\/div><div class="ph-l2"><span class="chip-streak/);
  assert.doesNotMatch(card, /class="[^"]*\bslim\b/, 'the wallet line gives the ring its height back');
  assert.ok(card.indexOf('wallet-line') > card.indexOf('chore-row'), 'wallet under the rows on the card');
  const plain = sandbox.personCardHtml({ ...WALLET_P, reward: null }, {});
  assert.match(plain, /class="card person-card has-ink slim"/, 'nothing to give the height back');
  const letter = /<span class="pring[^]*?<\/svg><\/span>/.exec(card)[0];
  assert.doesNotMatch(letter, />\s*[A-Za-z0-9]/, 'no initial in the ring: two people can share one');
});

test('main card: rows never change places when one is ticked', () => {
  const { sandbox } = newHub();
  const order = (chores) => [...sandbox.personCardHtml(RING_P(chores), { day: '2026-08-14' }).matchAll(/data-chore="(\d+)"/g)].map((m) => m[1]);
  assert.deepEqual(order([RC(1, false), RC(2, true), RC(3, false)]), ['1', '2', '3']);
  assert.deepEqual(order([RC(1, true), RC(2, true), RC(3, false)]), ['1', '2', '3']);
  assert.doesNotMatch(sandbox.personCardHtml(RING_P([RC(1, true), RC(2, false)]), {}), /chore-sec|sunk/);
});

const pageOrder = (html) => [...html.matchAll(/class="chore-sec">([^<]*)<|class="chore-row([^"]*)"[^>]*data-chore="(\d+)"|<div class="chore-row([^"]*)">[^]*?chore-title"><span>c(\d+)</g)]
  .map((m) => (m[1] ? `[${m[1]}]` : `${m[3] || m[5]}${/ sunk/.test(m[2] || m[4]) ? 'v' : ''}`));

test('opened page: what is left leads, done sinks, and a row moves only once the tick has settled', () => {
  const { sandbox } = newHub();
  const read = (code) => vm.runInContext(code, sandbox);
  read("data_date = '2026-08-14'; lastInteraction = 0;");
  const page = (chores, now, opts) => pageOrder(sandbox.personCardHtml(RING_P(chores), { day: '2026-08-14', page: true, now, ...opts }));
  const t = 1_000_000;
  assert.deepEqual(page([RC(1, true), RC(2, false), RC(3, true), RC(4, false)], t), ['[To do]', '2', '4', '[Done]', '1v', '3v']);
  // ticked: it holds its place under the finger...
  sandbox.t = t + 100; read('lastInteraction = t');
  const ticked = [RC(1, true), RC(2, true), RC(3, true), RC(4, false)];
  assert.deepEqual(page(ticked, t + 100), ['[To do]', '2', '4', '[Done]', '1v', '3v']);
  assert.deepEqual(page(ticked, t + 1900), ['[To do]', '2', '4', '[Done]', '1v', '3v'], 'not yet');
  // ...and someone still tapping keeps it there
  sandbox.t = t + 2000; read('lastInteraction = t');
  assert.deepEqual(page(ticked, t + 2200), ['[To do]', '2', '4', '[Done]', '1v', '3v'], 'a finger is still on the screen');
  assert.deepEqual(page(ticked, t + 4100), ['[To do]', '4', '[Done]', '1v', '2v', '3v'], 'settled');
  // tapped again in Done: unticked where it is, then back up
  const undone = [RC(1, true), RC(2, false), RC(3, true), RC(4, false)];
  sandbox.t = t + 5000; read('lastInteraction = t');
  assert.deepEqual(page(undone, t + 5000), ['[To do]', '4', '[Done]', '1v', '2v', '3v']);
  assert.deepEqual(page(undone, t + 7100), ['[To do]', '2', '4', '[Done]', '1v', '3v']);
  // all done, and nothing left: only the one section
  read('pagePlaceReset()');
  assert.deepEqual(page([RC(1, true), RC(2, true)], t), ['[Done]', '1v', '2v']);
  read('pagePlaceReset()');
  assert.deepEqual(page([RC(1, false)], t), ['[To do]', '1']);
});

test('opened page: opening starts from where things are; other days are sorted; editing is not', () => {
  const { sandbox } = newHub();
  const read = (code) => vm.runInContext(code, sandbox);
  read("data_date = '2026-08-14'; lastInteraction = 0;");
  const page = (chores, opts) => pageOrder(sandbox.personCardHtml(RING_P(chores), { day: '2026-08-14', page: true, now: 5000, ...opts }));
  assert.deepEqual(page([RC(1, false), RC(2, false)]), ['[To do]', '1', '2']);
  assert.deepEqual(page([RC(1, true), RC(2, false)]), ['[To do]', '1', '2'], 'held: just ticked');
  read('pagePlaceReset()');   // what openOverlay does
  assert.deepEqual(page([RC(1, true), RC(2, false)]), ['[To do]', '2', '[Done]', '1v'], 'a page opened later is sorted');
  assert.match(read('openOverlay.toString()'), /pagePlaceReset\(\)/);
  // a past day cannot be ticked: sorted at once, and what was left is not "to do"
  const past = sandbox.personCardHtml(RING_P([RC(1, true), RC(2, false)]), { day: '2026-08-13', page: true, readonly: true });
  assert.deepEqual(pageOrder(past), ['[Not done]', '2', '[Done]', '1v']);
  assert.doesNotMatch(past, /card-done|data-chore=/);
  const next = sandbox.personCardHtml(RING_P([RC(1, false)]), { day: '2026-08-15', page: true, readonly: true });
  assert.deepEqual(pageOrder(next), ['[To do]', '1']);
  const allPast = sandbox.personCardHtml(RING_P([RC(1, true)]), { day: '2026-08-13', page: true, readonly: true });
  assert.doesNotMatch(allPast, /card-done|ph-done/, 'another day is not today’s moment');
  const edit = sandbox.personCardHtml(RING_P([RC(1, true), RC(2, false)]), { day: '2026-08-14', page: true, editing: true });
  assert.doesNotMatch(edit, /chore-sec|sunk/);
  assert.deepEqual([...edit.matchAll(/data-edit-chore="(\d+)"/g)].map((m) => m[1]), ['1', '2']);
});

test('opened page: the wallet moves up under the header and the week joins the streak', () => {
  const { sandbox } = newHub();
  const card = sandbox.personCardHtml(WALLET_P, { day: '2026-08-14', page: true });
  assert.match(card, /class="card person-card has-ink on-page"/);
  assert.ok(card.indexOf('wallet-line') < card.indexOf('chore-sec'), 'wallet above the rows');
  assert.equal(card.match(/class="wallet-line/g).length, 1);
  assert.match(card, /<div class="ph-l2"><span class="chip-streak[^]*<div class="week-strip"/);
  assert.doesNotMatch(/<div class="ph-l1">[^]*?<div class="ph-l2">/.exec(card)[0], /week-strip/);
});

test('opened page: a repaint keeps the keyboard on its row and asks for one more once a tick may settle', () => {
  const ctx = mountChoresFull([RING_P([RC(1, false), RC(2, true)])]);
  const { sandbox, document, choresFull } = ctx;
  const timers = [];
  sandbox.setTimeout = (fn, ms) => { timers.push(ms); return timers.length; };
  sandbox.clearTimeout = () => {};
  const focused = [];
  const find = choresFull.querySelector.bind(choresFull);
  choresFull.querySelector = (sel) => { const el = find(sel); if (el && /chore-row/.test(sel)) el.focus = () => focused.push(sel); return el; };
  choresFull.contains = () => true;
  document.activeElement = { dataset: { chore: '1' } };
  sandbox.renderChoresFull([RING_P([RC(1, true), RC(2, true)])]);
  assert.deepEqual(focused, ['.chore-row[data-chore="1"]']);
  assert.deepEqual(timers.filter((ms) => ms > 2000 && ms < 2200).length, 1, 'one repaint booked for the settle');
  timers.length = 0;
  ctx.read('pagePlaceReset()');
  sandbox.renderChoresFull([RING_P([RC(1, true), RC(2, true)])]);
  assert.deepEqual(timers.filter((ms) => ms > 2000 && ms < 2200), [], 'nothing waiting to move, nothing booked');
});

test('the tick pops once, on the row just ticked, after the repaint; a failed save pops nothing', async () => {
  const { sandbox, document } = newHub();
  const seen = [];
  const order = [];
  const row = () => ({ classList: { add: (c) => { seen.push(`+${c}`); order.push('pop'); }, remove: (c) => seen.push(`-${c}`) } });
  const all = document.querySelectorAll.bind(document);
  document.querySelectorAll = (sel) => (sel === '.chore-row.done[data-chore="42"]' ? [row(), row()] : all(sel));
  const later = [];
  sandbox.setTimeout = (fn, ms) => { later.push([fn, ms]); return later.length; };
  sandbox.poll = async () => { order.push('poll'); };
  sandbox.floatMoney = () => order.push('float');
  sandbox.attemptToggle = async () => { sandbox.attemptToggle.lastPin = null; return true; };
  await sandbox.toggleChore(42, false);
  assert.deepEqual(seen, ['+just-ticked', '+just-ticked'], 'card and opened page both');
  assert.deepEqual(order, ['poll', 'pop', 'pop', 'float'], 'after the repaint, or the new row wipes it');
  later.filter(([, ms]) => ms === 700).forEach(([fn]) => fn());
  assert.deepEqual(seen.slice(2), ['-just-ticked', '-just-ticked']);
  seen.length = 0; order.length = 0;
  await sandbox.toggleChore(42, true);   // unticking is quiet
  assert.deepEqual(seen, []);
  assert.deepEqual(order, ['poll']);
  sandbox.attemptToggle = async () => { sandbox.attemptToggle.lastPin = null; sandbox.attemptToggle.lastError = ''; return false; };
  await sandbox.toggleChore(42, false);
  assert.deepEqual(seen, [], 'nothing was saved');
  assert.match(document.getElementById('toast').textContent, /Couldn’t save/);
});

test('the all-done moment plays once: on the finishing tick, never on load, a poll or a second look', async () => {
  const { sandbox } = newHub();
  const played = [];
  sandbox.celebrate = (card, color) => played.push(color);
  const data = (done) => ({ ...hubPayload(done), people: [RING_P([RC(1, true), RC(2, done)])] });
  const read = (code) => vm.runInContext(code, sandbox);
  sandbox.fetch = async () => okResp(data(true));
  await sandbox.poll();
  assert.deepEqual(played, [], 'a page loaded on a finished day');
  sandbox.fetch = async () => okResp(data(false));
  await sandbox.poll();
  sandbox.fetch = async () => okResp(data(true));
  await sandbox.poll();
  assert.deepEqual(played, ['#E86A9E'], 'the last one ticked while this screen was up');
  await sandbox.poll(); await sandbox.poll();
  assert.equal(played.length, 1, 'not on the next poll');
  sandbox.renderPeople(read('hubData'));
  assert.equal(played.length, 1, 'not on a repaint');
  sandbox.fetch = async () => okResp(data(false));
  await sandbox.poll();
  sandbox.fetch = async () => okResp(data(true));
  await sandbox.poll();
  assert.equal(played.length, 2, 'unticked and finished again: earned again');
});

test('the all-done moment on the opened page: only the card in front, only from its own tap', async () => {
  const ctx = mountChoresFull([RING_P([RC(1, true), RC(2, false)])]);
  const { sandbox, document } = ctx;
  const played = [];
  sandbox.celebrate = (card) => played.push(card.where);
  const one = document.querySelector.bind(document);
  document.querySelector = (sel) => (sel === '#chores-full .person-card[data-person="1"]'
    ? { where: 'page', style: { getPropertyValue: () => '#E86A9E' } }
    : sel === '.person-card[data-person="1"]' ? { where: 'card' } : one(sel));
  const full = [RING_P([RC(1, true), RC(2, true)])];
  sandbox.attemptToggle = async () => { sandbox.attemptToggle.lastPin = null; return true; };
  sandbox.poll = async () => { sandbox._now = full; ctx.read('hubData = { ...hubData, people: _now }; fireCelebrations(_now); lastPeople = _now;'); };
  ctx.read('lastPeople = _people;');
  await sandbox.toggleChore(2, false, '2026-08-14');
  assert.deepEqual(played, ['card', 'page']);
  sandbox.renderChoresFull(full); sandbox.renderChoresFull(full);
  assert.equal(played.length, 2, 'a repaint of the page plays nothing');
  // someone finishes on another screen while this page is open: the page does not start a show
  ctx.read('celebrated.clear(); lastPeople = _people;');
  await sandbox.poll();
  assert.deepEqual(played.slice(2), ['card'], 'only the card behind, as before');
  // and the next tap here does not replay their finish
  sandbox.poll = async () => {};
  await sandbox.toggleChore(1, true, '2026-08-14');
  assert.equal(played.length, 3);
});

// --- review fixes: the settle repaint, forgotten rows, a finish seen early ---

function settlePage(people) {
  const ctx = mountChoresFull(people);
  const timers = [];
  let now = 1_000_000;
  ctx.sandbox.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const cleared = [];
  ctx.sandbox.clearTimeout = (id) => { cleared.push(id); };
  vm.runInContext('Date.now = () => testNow()', Object.assign(ctx.sandbox, { testNow: () => now }));
  ctx.read('lastInteraction = 0; pointerHeld = false; pagePlaceReset();');
  const paint = (p) => { ctx.sandbox._now = p; ctx.read('hubData = { people: _now }; renderChoresFull(_now);'); };
  const settle = () => timers.filter((t) => t.ms === 2060);
  const sunk = () => [...ctx.choresFull.innerHTML.matchAll(/class="chore-row([^"]*)"[^>]*data-chore="(\d+)"/g)]
    .filter((m) => / sunk/.test(m[1])).map((m) => m[2]);
  return Object.assign(ctx, { timers, cleared, paint, settle, sunk, tick: (ms) => { now += ms; }, at: () => now });
}

test('opened page: the booked repaint really moves the row, and waits while the screen is touched', () => {
  const h = settlePage([RING_P([RC(1, false), RC(2, false)])]);
  const ticked = [RING_P([RC(1, true), RC(2, false)])];
  h.paint([RING_P([RC(1, false), RC(2, false)])]);
  h.paint(ticked);
  assert.deepEqual(h.sunk(), [], 'held where it was ticked');
  assert.equal(h.settle().length, 1);
  // someone presses the screen just before the timer: no repaint, booked again
  h.tick(2060);
  h.sandbox.t = h.at() - 300; h.read('lastInteraction = t');
  const html = h.choresFull.innerHTML;
  h.settle()[0].fn();
  assert.equal(h.choresFull.innerHTML, html, 'the page was not redrawn under the finger');
  assert.equal(h.settle().length, 2, 'it asked again');
  // a press still held, however long ago it began
  h.tick(5000); h.read('pointerHeld = true');
  h.settle()[1].fn();
  assert.deepEqual(h.sunk(), [], 'still held');
  assert.equal(h.settle().length, 3);
  // quiet at last: the row sinks, and nothing more is booked
  h.read('pointerHeld = false'); h.tick(2060);
  h.settle()[2].fn();
  assert.deepEqual(h.sunk(), ['1']);
  assert.equal(h.settle().length, 3, 'nothing left waiting');
});

test('opened page: the booked repaint does nothing once the page is closed, edited or on another day', () => {
  for (const [why, code] of [['closed', 'openView = null'], ['editing', 'choreState.editing = true'],
    ['another day', 'choreState.day = "2026-08-13"'], ['no data', 'hubData = null']]) {
    const h = settlePage([RING_P([RC(1, false)])]);
    h.paint([RING_P([RC(1, false)])]);
    h.paint([RING_P([RC(1, true)])]);
    h.read(code); h.tick(9000);
    let painted = 0;
    h.sandbox.renderChoresFull = () => { painted++; };
    h.settle()[0].fn();
    assert.equal(painted, 0, why);
    assert.equal(h.settle().length, 1, `${why}: and it does not book another`);
  }
});

test('opened page: a chore that vanished is forgotten, so the page stops repainting for it', () => {
  const h = settlePage([RING_P([RC(1, false), RC(2, false)])]);
  h.paint([RING_P([RC(1, false), RC(2, false)])]);
  h.paint([RING_P([RC(1, true), RC(2, false)])]);
  assert.equal(h.settle().length, 1, 'chore 1 waits to move');
  // chore 1 is deleted on another screen before it settles
  h.paint([RING_P([RC(2, false)])]);
  assert.equal(h.read('pagePlace.size'), 1);
  assert.equal(h.settle().length, 1, 'nothing waiting any more: no new repaint booked');
  // the same when its person goes away (an away card draws its rows unsorted)
  h.paint([RING_P([RC(2, true)])]);
  assert.equal(h.settle().length, 2);
  h.paint([RING_P([RC(2, true)], { away: true })]);
  assert.equal(h.read('pagePlace.size'), 0);
  assert.equal(h.settle().length, 2);
});

test('opened page: turning to another day or opening the editor forgets where rows sat; reset stops the timer', async () => {
  const h = settlePage([RING_P([RC(1, false)])]);
  h.paint([RING_P([RC(1, false)])]);
  h.paint([RING_P([RC(1, true)])]);
  assert.equal(h.read('pagePlace.size'), 1);
  h.sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({ date: '2026-08-13', people: [RING_P([RC(1, true)])], away_ok: true }) });
  h.read('choreState.day = "2026-08-13"');
  await h.sandbox.renderChoresFull();
  assert.equal(h.read('pagePlace.size'), 0, 'another day');
  h.read('choreState.day = "2026-08-14"');
  h.paint([RING_P([RC(1, true)])]);
  assert.deepEqual(h.sunk(), ['1'], 'back on today it is simply sorted');
  // reset: the map is emptied and the booked repaint is called off
  h.paint([RING_P([RC(1, false)])]);
  const booked = h.settle().length;
  assert.ok(booked >= 1);
  h.cleared.length = 0;
  h.read('pagePlaceReset()');
  assert.equal(h.read('pagePlace.size'), 0);
  assert.deepEqual(h.cleared, [h.timers.length], 'the timer it booked last');
  assert.equal(h.read('pageSettleTimer'), null);
});

test('the all-done moment on the opened page survives a background poll that saw the finish first', async () => {
  const ctx = mountChoresFull([RING_P([RC(1, true), RC(2, false)])]);
  const { sandbox, document } = ctx;
  const played = [];
  sandbox.celebrate = (card) => played.push(card.where);
  const one = document.querySelector.bind(document);
  document.querySelector = (sel) => (sel === '#chores-full .person-card[data-person="1"]'
    ? { where: 'page', style: { getPropertyValue: () => '#E86A9E' } }
    : sel === '.person-card[data-person="1"]' ? { where: 'card' } : one(sel));
  sandbox._full = [RING_P([RC(1, true), RC(2, true)])];
  ctx.read('lastPeople = _people; celebratedNow.push(1);');   // left over from a finish no tap of ours caused
  // the write lands, and the wall's own scheduled poll sees the finish before ours does
  sandbox.attemptToggle = async () => {
    sandbox.attemptToggle.lastPin = null;
    ctx.read('hubData = { ...hubData, people: _full }; fireCelebrations(_full); lastPeople = _full;');
    return true;
  };
  sandbox.poll = async () => { ctx.read('fireCelebrations(_full); lastPeople = _full;'); };   // nothing new for ours
  await sandbox.toggleChore(2, false, '2026-08-14');
  assert.deepEqual(played, ['card', 'page'], 'the card in front still plays, once, and not for the leftover');
  assert.equal(ctx.read('celebratedNow.length'), 0);
  await sandbox.toggleChore(1, true, '2026-08-14');
  assert.deepEqual(played, ['card', 'page'], 'and never again');
});

// ---- the to-dos makeover: the chores check, rows that hold still, paints that wait ----

const TODO_CHECK_HTML = '<span class="chore-check todo-check">✓</span>';
const todoTitles = (html) => [...html.matchAll(/class="todo-title">([^<]+)</g)].map((m) => m[1]);
// What the hub sends for Now: open items in order, the done one last.
const nowWith = (doneId) => ({
  now: [1, 2, 3].filter((i) => i !== doneId).map((i) => tItem(i, 'now'))
    .concat(doneId ? [tItem(doneId, 'now', { done: true })] : []),
  soon: [], later: [],
});
const PRESS = { type: 'pointerdown', target: { closest: () => null }, pointerId: 9, button: 0, clientX: 0, clientY: 0, preventDefault() {} };
const LIFT = { type: 'pointerup', target: { closest: () => null }, pointerId: 9, clientX: 0, clientY: 0 };

test('to-dos: every row that takes a tap draws the chores check, and motion is never in the markup', () => {
  const { sandbox } = newHub();
  const card = sandbox.todoCardHtml(nowWith(1));
  assert.equal(card.split(TODO_CHECK_HTML).length - 1, 3, 'one shared check per row');
  assert.doesNotMatch(card, /just-ticked/);
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now', { done_at: '2026-08-17T09:00:00Z' })], soon: [T(3, 'soon')], later: [] });
  assert.equal(b.host.innerHTML.split(`${TODO_CHECK_HTML}</button>`).length - 1, 3);
  assert.doesNotMatch(b.host.innerHTML, /just-ticked/);
  const rem = mountReminders({ surface: 'home' });
  assert.ok(rem.host.innerHTML.includes(TODO_CHECK_HTML), 'reminders use it too');
  const ro = mountReminders({ surface: 'home', writable: false });
  assert.match(ro.host.innerHTML, /<div class="todo-row readonly"><span class="chore-check todo-check" aria-hidden="true">/);
  assert.doesNotMatch(ro.host.innerHTML, /data-reminder=/, 'a read-only row takes no tap');
});

test('to-do card: a ticked row keeps its place until the tick has stood two seconds on a quiet screen', () => {
  const { sandbox } = newHub();
  const read = (e) => vm.runInContext(e, sandbox);
  const t0 = 1e12;
  read('lastInteraction = 0');
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(nowWith(0), true, t0)), ['t1', 't2', 't3']);
  const held = sandbox.todoCardHtml(nowWith(1), true, t0 + 100);
  assert.deepEqual(todoTitles(held), ['t1', 't2', 't3'], 'nothing moves under the finger');
  assert.match(held, /<button class="todo-row done" type="button" data-todo="1" aria-label="mark not done: t1">/, 'and it is drawn ticked, ready to untick');
  assert.match(held, />Now<span class="todo-grp-count">2</, 'the count is true at once');
  read(`lastInteraction = ${t0 + 2500}`);
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(nowWith(1), true, t0 + 3000)), ['t1', 't2', 't3'], 'a touched screen holds it longer');
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(nowWith(1), true, t0 + 4600)), ['t2', 't3', 't1'], 'then it settles with the done ones');
  // unticked: the hub puts it back on top, and the row waits the same way
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(nowWith(0), true, t0 + 5000)), ['t2', 't3', 't1']);
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(nowWith(0), true, t0 + 8000)), ['t1', 't2', 't3']);
});

test('to-do card: a row still waiting to move keeps its row of the budget', () => {
  const { sandbox } = newHub();
  vm.runInContext('lastInteraction = 0', sandbox);
  const many = (doneId) => ({
    now: [1, 2, 3, 4, 5, 6, 7, 8].filter((i) => i !== doneId).map((i) => tItem(i, 'now'))
      .concat(doneId ? [tItem(doneId, 'now', { done: true })] : []),
    soon: [], later: [],
  });
  const first = todoTitles(sandbox.todoCardHtml(many(0), true, 1e12));
  assert.deepEqual(first, ['t1', 't2', 't3', 't4', 't5', 't6']);
  assert.deepEqual(todoTitles(sandbox.todoCardHtml(many(2), true, 1e12 + 50)), first, 'no row slides up into the gap');
});

test('opened to-do page: a ticked row holds its place, one repaint is booked, and it sinks when that runs', () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now'), T(3, 'now')], soon: [], later: [] });
  const timers = captureTimers(b.sandbox);
  const rows = () => [...b.host.innerHTML.matchAll(/data-row="(\d+)"/g)].map((m) => m[1]);
  b.read('lastInteraction = 0');
  b.sandbox.renderTodosPaint();
  assert.equal(timers.filter((t) => t.ms === 2060).length, 0, 'nothing waiting to move, nothing booked');
  b.sandbox.__buckets = { now: [T(2, 'now'), T(3, 'now'), T(1, 'now', { done_at: '2026-08-17T09:00:00Z' })], soon: [], later: [] };
  b.read('todoState.data = { buckets: __buckets, recent_done: [] }; renderTodosPaint();');
  assert.deepEqual(rows(), ['1', '2', '3']);
  assert.match(b.host.innerHTML, /<div class="todo-row-full done" data-row="1">/);
  const booked = timers.filter((t) => t.ms === 2060);
  assert.equal(booked.length, 1, 'one repaint booked for the settle');
  b.read('todoPlace.get("t:1").at -= 3000');
  booked[0].fn();
  assert.deepEqual(rows(), ['2', '3', '1'], 'the settle repaint moved it down');
  assert.equal(timers.filter((t) => t.ms === 2060).length, 1, 'and booked nothing more');
});

test('to-do settle: while a finger is on the screen the repaint only books itself again', () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  const timers = captureTimers(b.sandbox);
  b.read('lastInteraction = 0');
  b.sandbox.__buckets = { now: [T(2, 'now'), T(1, 'now', { done_at: '2026-08-17T09:00:00Z' })], soon: [], later: [] };
  b.read('todoState.data = { buckets: __buckets, recent_done: [] }; renderTodosPaint();');
  b.read('todoPlace.get("t:1").at -= 3000; lastInteraction = Date.now();');
  const before = b.host.innerHTML;
  timers.filter((t) => t.ms === 2060)[0].fn();
  assert.equal(b.host.innerHTML, before, 'no row moved');
  assert.equal(timers.filter((t) => t.ms === 2060).length, 2, 'it booked itself again');
});

test('to-do card: a poll that changes nothing leaves the card alone', () => {
  const { document, sandbox } = newHub();
  const host = document.getElementById('todo-slot');
  sandbox.renderTodoSlot({ todos: nowWith(0) });
  const drawn = host._queryChildren;
  assert.ok(drawn && drawn.length, 'the card was drawn');
  sandbox.renderTodoSlot({ todos: nowWith(0) });
  assert.equal(host._queryChildren, drawn, 'the same rows are still there, not new ones');
  sandbox.renderTodoSlot({ todos: nowWith(1) });
  assert.notEqual(host._queryChildren, drawn, 'a real change is drawn');
});

test('to-do card: a poll that lands under a finger waits for it to lift, then paints after the click', () => {
  const { document, sandbox, fire } = newHub();
  const timers = captureTimers(sandbox);
  const host = document.getElementById('todo-slot');
  const data = (title) => ({ todos: { now: [{ ...tItem(1, 'now'), title }], soon: [], later: [] } });
  sandbox.renderTodoSlot(data('one'));
  fire('pointerdown', PRESS);
  sandbox.renderTodoSlot(data('two'));
  assert.doesNotMatch(host.innerHTML, /two/, 'the row under the finger is not replaced');
  fire('pointerup', LIFT);
  assert.doesNotMatch(host.innerHTML, /two/, 'not before the click this press may still send');
  const wait = timers.filter((t) => t.ms === 60);
  assert.equal(wait.length, 1);
  wait[0].fn();
  assert.match(host.innerHTML, /two/);
});

test('opened to-do page: a refresh under a finger waits for it to lift', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  const timers = captureTimers(b.sandbox);
  b.fire('pointerdown', PRESS);
  b.read('todoState.data.buckets.now[0].title = "renamed elsewhere"; renderTodosPaint();');
  assert.doesNotMatch(b.host.innerHTML, /renamed elsewhere/);
  b.fire('pointerup', LIFT);
  timers.filter((t) => t.ms === 60).forEach((t) => t.fn());
  assert.match(b.host.innerHTML, /renamed elsewhere/);
});

test('a press whose end never came stops holding the to-do paints after a while', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  b.fire('pointerdown', PRESS);
  b.read('todoPressAt = Date.now() - 20000; todoState.data.buckets.now[0].title = "fresh"; renderTodosPaint();');
  assert.match(b.host.innerHTML, /fresh/);
});

test('opened to-do page: a refresh keeps the name being typed, its caret, and the picked reminder list', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  const real = b.document.getElementById.bind(b.document);
  const old = { value: 'Call the vet', selectionStart: 3, selectionEnd: 5 };
  const fresh = { value: 'item 1', focus() { this.focused = true; }, setSelectionRange(a, z) { this.sel = [a, z]; } };
  const oldPick = { value: 'shop' };
  const newPick = { value: 'home', options: [{ value: 'home' }, { value: 'shop' }] };
  const seen = {};
  b.document.getElementById = (id) => {
    seen[id] = (seen[id] || 0) + 1;
    if (id === 'todo-rename-1') return seen[id] === 1 ? old : fresh;
    if (id === 'todo-list-select') return seen[id] === 1 ? oldPick : newPick;
    return real(id);
  };
  b.document.activeElement = old;
  b.read('todoState.openId = 1; renderTodosPaint();');
  assert.match(b.host.innerHTML, /data-todo-rename="1"/, 'the editor is still open');
  assert.equal(fresh.value, 'Call the vet', 'the typed name is carried into the new box');
  assert.equal(fresh.focused, true);
  assert.deepEqual(fresh.sel, [3, 5]);
  assert.equal(newPick.value, 'shop', 'the picked list is kept');
});

test('to-do tick: the check pops once after the repaint; an untick and a failed save pop nothing', async () => {
  const { sandbox, document } = newHub();
  const seen = [];
  const order = [];
  const row = () => ({ classList: { add: (c) => { seen.push(`+${c}`); order.push('pop'); }, remove: (c) => seen.push(`-${c}`) } });
  const all = document.querySelectorAll.bind(document);
  document.querySelectorAll = (sel) => (sel === '.todo-row.done[data-todo="7"], .todo-row-full.done[data-row="7"]' ? [row(), row()] : all(sel));
  const later = [];
  sandbox.setTimeout = (fn, ms) => { later.push([fn, ms]); return later.length; };
  sandbox.refreshTodos = async () => { order.push('refresh'); };
  sandbox.attemptTodo = async () => ({ ok: true });
  await sandbox.toggleTodo(7, false);
  assert.deepEqual(seen, ['+just-ticked', '+just-ticked'], 'the card and the opened page both');
  assert.deepEqual(order, ['refresh', 'pop', 'pop'], 'after the repaint, or the new row wipes it');
  later.filter(([, ms]) => ms === 700).forEach(([fn]) => fn());
  assert.deepEqual(seen.slice(2), ['-just-ticked', '-just-ticked']);
  seen.length = 0;
  await sandbox.toggleTodo(7, true);
  assert.deepEqual(seen, [], 'unticking is quiet');
  sandbox.attemptTodo = async () => ({ ok: false, error: 'boom' });
  await sandbox.toggleTodo(7, false);
  assert.deepEqual(seen, [], 'a failed save pops nothing');
});

test('to-do tick: a save that fails says so and the row is as it was', async () => {
  const { sandbox, document } = newHub();
  const host = document.getElementById('todo-slot');
  sandbox.renderTodoSlot({ todos: nowWith(0) });
  const before = host.innerHTML;
  await sandbox.toggleTodo(1, false);   // the hub is unreachable in this test
  assert.equal(host.innerHTML, before, 'the row is back as it was: open, in its place');
  assert.doesNotMatch(host.innerHTML, /todo-row done/);
  assert.match(document.getElementById('toast').textContent, /\S/, 'and a toast says the save failed');
});

test('to-do tick: a second tap while the first is still on its way sends nothing', async () => {
  const { sandbox } = newHub();
  let sent = 0;
  let land;
  sandbox.refreshTodos = async () => {};
  sandbox.attemptTodo = () => { sent += 1; return new Promise((r) => { land = r; }); };
  const first = sandbox.toggleTodo(7, false);
  sandbox.toggleTodo(7, false);   // not awaited: without the guard this one would wait on the stub for good
  assert.equal(sent, 1);
  land({ ok: true });
  await first;
  // the stub above never answers by itself; from here each save answers at once
  sandbox.attemptTodo = async () => { sent += 1; throw new Error('the save blew up'); };
  await assert.rejects(sandbox.toggleTodo(7, true));
  assert.equal(sent, 2, 'once it has landed the next tap goes through');
  sandbox.attemptTodo = async () => { sent += 1; return { ok: true }; };
  await sandbox.toggleTodo(7, true);
  assert.equal(sent, 3, 'and a save that blew up does not lock the item for good');
});

test('reminder tick: the row stays up, ticked and in its place, and a second tap unticks it', async () => {
  const calls = [];
  // two overdue ones, so "in its place" means first, ahead of the other
  const two = { ...REMINDERS, overdue: [...REMINDERS.overdue, { id: 'caldav:g/9', title: 'Pay the water bill', due: '2026-08-12' }] };
  const r = mountReminders({ surface: 'home', reminders: two, fetch: async (url, opts) => {
    calls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (url === '/api/reminders/toggle') return okResp({ ok: true });
    throw new Error('offline in test');
  } });
  const hub = JSON.parse(r.read('JSON.stringify(hubData)'));
  const firstId = hub.reminders.overdue[0].id;
  const idsShown = () => [...r.host.innerHTML.matchAll(/data-reminder="([^"]+)"/g)].map((m) => m[1]);
  const shownBefore = idsShown();
  r.tap('[data-reminder]');
  await flush(); await flush();
  // iCloud drops a completed reminder from its answer at once
  const gone = JSON.parse(JSON.stringify(hub));
  gone.reminders.overdue = gone.reminders.overdue.filter((x) => x.id !== firstId);
  r.sandbox.renderTodoSlot(gone);
  assert.deepEqual(idsShown(), shownBefore, 'the ticked reminder is still there, in the same place');
  assert.match(r.host.innerHTML, new RegExp(`<button class="todo-row done" type="button" data-reminder="${firstId}" aria-label="mark not done: `));
  assert.match(r.host.innerHTML, new RegExp(`>${gone.reminders.overdue.length} overdue<`), 'the count is of what is still open');
  calls.length = 0;
  r.tap('[data-reminder]');
  await flush(); await flush();
  assert.deepEqual(calls.find((c) => c.url === '/api/reminders/toggle').body, { id: firstId, completed: false });
  r.sandbox.renderTodoSlot(hub);
  assert.doesNotMatch(r.host.innerHTML, /todo-row done/, 'unticked: an open row again');
});

test('reminder tick: the ticked row leaves when its five minutes are up', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return okResp({ ok: true });
    throw new Error('offline in test');
  } });
  const hub = JSON.parse(r.read('JSON.stringify(hubData)'));
  const firstId = hub.reminders.overdue[0].id;
  r.tap('[data-reminder]');
  await flush(); await flush();
  const gone = JSON.parse(JSON.stringify(hub));
  gone.reminders.overdue = gone.reminders.overdue.filter((x) => x.id !== firstId);
  r.sandbox.renderTodoSlot(gone);
  assert.ok(r.host.innerHTML.includes(`data-reminder="${firstId}"`));
  r.read(`remLinger.get(${JSON.stringify(firstId)}).at -= 5 * 60000 + 1`);
  r.sandbox.renderTodoSlot(gone);
  assert.ok(!r.host.innerHTML.includes(`data-reminder="${firstId}"`), 'gone, as on every other screen');
  assert.equal(r.read('remLinger.size'), 0);
});

test('reminder tick: a failed save keeps nothing up', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return failResp(500, 'boom');
    throw new Error('offline in test');
  } });
  r.tap('[data-reminder]');
  await flush(); await flush();
  assert.equal(r.read('remLinger.size'), 0);
  assert.doesNotMatch(r.host.innerHTML, /todo-row done/, 'the row is back as it was');
});

test('reminders card: nothing pressing is not nothing at all', () => {
  const { sandbox } = newHub();
  const later = sandbox.reminderCardHtml({ overdue: [], today: [], upcoming: [{ id: 'a', title: 'Later one', due: '2026-09-01' }], no_date: [] }, true);
  assert.match(later, /<div class="card todo is-reminders is-none">/);
  assert.match(later, /<b>Nothing due today<\/b><span>the rest is in the full list<\/span>/);
  const none = sandbox.reminderCardHtml({ overdue: [], today: [], upcoming: [], no_date: [] }, false);
  assert.match(none, /<b>Nothing on the list<\/b><span>add one in Reminders<\/span>/);
});

test('opened to-do page: Now leads, the tapped item keeps its three lists together, and the words are plain', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [T(2, 'soon')], later: [] });
  b.read('todoState.data.recent_done = [{ id: 9, title: "Old one" }]; todoState.openId = 2; renderTodosPaint();');
  const html = b.host.innerHTML;
  assert.match(html, /class="card pad todo-section" data-bucket="now" data-lead="1">/);
  assert.equal(html.match(/data-lead=/g).length, 1, 'only Now');
  assert.match(html, /<span class="todo-move"><span class="todo-panel-label">Move to<\/span>(?:<(?:button|span) class="todo-act[^>]*>(?:Now|Soon|Later)<\/(?:button|span)>){3}<\/span><span class="spacer"><\/span><button class="todo-act todo-act-del"/);
  assert.match(html, /<summary>Recently done<\/summary>/);
  assert.match(html, /data-todo-restore="9">Put back<\/button>/);
  assert.ok(b.host.classList.contains('todo-board'), 'the wall lays this page out as the board');
  assert.match(html, /Nothing here\. Drag an item in/, 'an empty Later says how to fill it');
});

test('opened to-do page: an empty Now is drawn, and the reminders page leads with what is late or due', () => {
  const b = mountTodoBoard({ now: [], soon: [T(2, 'soon')], later: [] });
  assert.match(b.host.innerHTML, /<div class="todo-none is-big todo-empty">[^]*<b>Nothing for now<\/b><span>Drag one in, or add it above<\/span>/);
  const { html } = mountRemindersFull(REMINDERS);
  const lead = [...html.matchAll(/class="card pad todo-section"( data-lead="1")?><div class="todo-sec-head">([^<]+)</g)].map((m) => [m[2], !!m[1]]);
  assert.ok(lead.length, 'sections drawn');
  lead.forEach(([name, big]) => assert.equal(big, name === 'Overdue' || name === 'Today', name));
});

// ---- to-dos, review round: what the three reviews found ----

const DONE_AT = '2026-08-17T09:00:00Z';
const mountPhonePage = (ctx) => {
  const page = ctx.document.createElement('section'); page._id = 'todos-page'; ctx.document.body.appendChild(page);
  return page;
};

test('wall: a tick on the to-do card never fills or lays out the hidden phone page', () => {
  const ctx = newHub();
  const { sandbox, document } = ctx;
  const page = mountPhonePage(ctx);
  const timers = captureTimers(sandbox);
  sandbox.__open = { todos: nowWith(0) };
  sandbox.__ticked = { todos: nowWith(1) };
  vm.runInContext('lastInteraction = 0; todoState.data = { buckets: __open.todos, recent_done: [] }; hubData = __open; renderTodoSlot(hubData);', sandbox);
  vm.runInContext('hubData = __ticked; renderTodoSlot(hubData); todoPlace.get("t:1").at -= 3000;', sandbox);
  timers.filter((t) => t.ms === 2060)[0].fn();   // the settle repaint
  assert.equal(page.innerHTML, '', 'nothing is painted into a page nobody opened');
  assert.ok(!page.classList.contains('todo-board'), 'and it is not given the wall board layout');
  // the phone tab really showing: painted, but never as the wall board
  document.body.dataset.tab = 'todos';
  sandbox.renderTodosPaint();
  assert.match(page.innerHTML, /id="todo-add-form"/);
  assert.ok(!page.classList.contains('todo-board'), 'the board class belongs to the opened page only');
});

test('to-do card: after a tick the settle timer runs and the row sinks on the card', () => {
  const { sandbox, document } = newHub();
  const timers = captureTimers(sandbox);
  const host = document.getElementById('todo-slot');
  sandbox.__open = { todos: nowWith(0) };
  sandbox.__ticked = { todos: nowWith(1) };
  vm.runInContext('lastInteraction = 0; hubData = __open; renderTodoSlot(hubData);', sandbox);
  assert.equal(timers.filter((t) => t.ms === 2060).length, 0, 'nothing waiting, nothing booked');
  vm.runInContext('hubData = __ticked; renderTodoSlot(hubData);', sandbox);
  assert.deepEqual(todoTitles(host.innerHTML), ['t1', 't2', 't3'], 'held in place');
  const booked = timers.filter((t) => t.ms === 2060);
  assert.equal(booked.length, 1, 'the card paint booked the settle');
  vm.runInContext('todoPlace.get("t:1").at -= 3000', sandbox);
  booked[0].fn();
  assert.deepEqual(todoTitles(host.innerHTML), ['t2', 't3', 't1'], 'the settle repaint sank it on the card');
});

test('opened to-do page: a drag made while a tick is still settling shows at once', () => {
  // C is ticked and held at the top; A is then dragged below B
  const b = mountTodoBoard({ now: [T(3, 'now'), T(1, 'now'), T(2, 'now')], soon: [], later: [] });
  const rows = () => [...b.host.innerHTML.matchAll(/data-row="(\d+)"/g)].map((m) => m[1]);
  b.read('lastInteraction = 0');
  b.sandbox.__buckets = { now: [T(1, 'now'), T(2, 'now'), T(3, 'now', { done_at: DONE_AT })], soon: [], later: [] };
  b.read('todoState.data = { buckets: __buckets, recent_done: [] }; renderTodosPaint();');
  assert.deepEqual(rows(), ['3', '1', '2'], 'the ticked row holds its place');
  b.sandbox.placeTodo(1, 'now', [2, 1]);   // not awaited: the board is drawn before the save answers
  assert.deepEqual(rows(), ['3', '2', '1'], 'the drag is drawn, and the ticked row still has not moved');
  b.read('todoState.data.buckets.soon.push(todoState.data.buckets.now.shift()); renderTodosPaint();');
  assert.deepEqual(rows(), ['3', '1', '2'], 'a move to another list shows at once too (2 is in Soon now)');
});

test('reminder delete: a ticked reminder that is deleted is not kept up for five minutes', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle' || url === '/api/reminders/delete') return okResp({ ok: true });
    throw new Error('offline in test');
  } });
  const firstId = JSON.parse(r.read('JSON.stringify(hubData)')).reminders.overdue[0].id;
  r.tap('[data-reminder]');
  await flush(); await flush();
  assert.equal(r.read('remLinger.size'), 1);
  await r.sandbox.deleteReminder(firstId);
  assert.equal(r.read('remLinger.size'), 0, 'dropped with the delete');
});

test('reminder delete: a delete that failed keeps the ticked row', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return okResp({ ok: true });
    if (url === '/api/reminders/delete') return failResp(500, 'boom');
    throw new Error('offline in test');
  } });
  const firstId = JSON.parse(r.read('JSON.stringify(hubData)')).reminders.overdue[0].id;
  r.tap('[data-reminder]');
  await flush(); await flush();
  await r.sandbox.deleteReminder(firstId);
  assert.equal(r.read('remLinger.size'), 1);
});

// The rename box as the page finds it before a repaint (`old`) and after (`fresh`).
const renameBoxes = (b, old, fresh) => {
  const real = b.document.getElementById.bind(b.document);
  let seen = 0;
  b.document.getElementById = (id) => {
    if (id !== 'todo-rename-1') return real(id);
    seen += 1;
    return seen === 1 ? old : fresh;
  };
};

test('opened to-do page: an untouched rename box takes the newer name, typed text is kept', () => {
  const b = mountTodoBoard({ now: [T(1, 'now')], soon: [], later: [] });
  b.read('todoState.openId = 1; renderTodosPaint();');   // the box is drawn with "item 1"
  // another screen renames it; this box was never typed in
  const fresh = { value: 'Renamed elsewhere', focus() { this.focused = true; }, setSelectionRange(a, z) { this.sel = [a, z]; } };
  const old = { value: 'item 1', selectionStart: 2, selectionEnd: 2 };
  renameBoxes(b, old, fresh);
  b.document.activeElement = old;
  b.read('todoState.data.buckets.now[0].title = "Renamed elsewhere"; renderTodosPaint();');
  assert.equal(fresh.value, 'Renamed elsewhere', 'the old name is not put back over the new one');
  assert.equal(fresh.focused, true, 'the box keeps its focus all the same');
  // now it is typed in: that text survives the next refresh
  const typed = { value: 'Renamed elsewhere, twice' };
  const fresh2 = { value: 'Renamed elsewhere', focus() { this.focused = true; }, setSelectionRange() {} };
  renameBoxes(b, typed, fresh2);
  b.document.activeElement = null;
  b.read('renderTodosPaint();');
  assert.equal(fresh2.value, 'Renamed elsewhere, twice', 'typed but unfocused text is carried over');
  assert.equal(fresh2.focused, undefined, 'and focus is not taken');
});

test('reminder tick: a later answer that still lists it open unticks it here; an earlier one does not', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return okResp({ ok: true });
    throw new Error('offline in test');
  } });
  const hub = JSON.parse(r.read('JSON.stringify(hubData)'));
  const firstId = hub.reminders.overdue[0].id;
  r.tap('[data-reminder]');
  await flush(); await flush();
  assert.equal(r.read('remLinger.size'), 1);
  // the usual answer after a tick no longer lists it: it stays up, ticked
  const gone = JSON.parse(JSON.stringify(hub));
  gone.reminders.overdue = gone.reminders.overdue.filter((x) => x.id !== firstId);
  r.sandbox.__gone = gone;
  r.read(`hubData = __gone; pollApplied = remLinger.get(${JSON.stringify(firstId)}).poll + 1; renderTodoSlot(hubData);`);
  assert.equal(r.read('remLinger.size'), 1);
  assert.match(r.host.innerHTML, /class="todo-row done"/);
  // an answer begun before the tick still lists it open: no evidence
  r.sandbox.__same = hub;
  r.read(`hubData = __same; pollApplied = remLinger.get(${JSON.stringify(firstId)}).poll; renderTodoSlot(hubData);`);
  assert.equal(r.read('remLinger.size'), 1);
  assert.match(r.host.innerHTML, /class="todo-row done"/, 'still shown ticked');
  // one begun after it does: it was opened again on another screen
  r.read(`pollApplied = remLinger.get(${JSON.stringify(firstId)}).poll + 1; renderTodoSlot(hubData);`);
  assert.equal(r.read('remLinger.size'), 0);
  assert.doesNotMatch(r.host.innerHTML, /class="todo-row done"/, 'open again, and counted');
  assert.match(r.host.innerHTML, new RegExp(`>${hub.reminders.overdue.length} overdue<`));
});

test('opened reminders page: a ticked row stays through a refresh, until a later answer lists it open', () => {
  const r = mountReminders({ surface: 'full' });
  const firstId = REMINDERS.overdue[0].id;
  r.read(`remLingerAdd(${JSON.stringify(firstId)})`);
  // the refresh after the tick: iCloud no longer lists it
  r.sandbox.__gone = { buckets: { ...REMINDERS, overdue: [] }, configured: true, writable: true };
  r.read('todoState.reminders = __gone; renderTodosPaint();');
  assert.match(r.host.innerHTML, new RegExp(`<div class="todo-row-full done"><button class="todo-row-main" type="button" data-reminder="${firstId}"`), 'kept, ticked');
  // a later fetch of the page lists it open again
  r.sandbox.__back = { buckets: REMINDERS, configured: true, writable: true };
  r.read('todoState.reminders = __back; remFullApplied = remFullSeq + 1; renderTodosPaint();');
  assert.equal(r.read('remLinger.size'), 0);
  assert.doesNotMatch(r.host.innerHTML, /todo-row-full done/);
});

test('reminders card: a ticked reminder takes none of the five rows', () => {
  const { sandbox } = newHub();
  vm.runInContext("data_date = '2026-08-17';", sandbox);
  const due = (n, extra = {}) => ({ id: `r${n}`, title: `Due ${n}`, due: '2026-08-17', ...extra });
  const six = { overdue: [], today: [due(1, { done: true }), due(2), due(3), due(4), due(5), due(6)], upcoming: [], no_date: [] };
  assert.deepEqual(todoTitles(sandbox.reminderCardHtml(six, true)), ['Due 1', 'Due 2', 'Due 3', 'Due 4', 'Due 5', 'Due 6'], 'the ticked one and all five open ones');
  const seven = { ...six, today: [due(1), due(2), due(3), due(4), due(5), due(6), due(7)] };
  assert.deepEqual(todoTitles(sandbox.reminderCardHtml(seven, true)), ['Due 1', 'Due 2', 'Due 3', 'Due 4', 'Due 5'], 'five open ones at most');
});

test('read-only reminder rows: the check is a drawing a screen reader skips', () => {
  const ro = mountReminders({ surface: 'home', writable: false });
  assert.match(ro.host.innerHTML, /<div class="todo-row readonly"><span class="chore-check todo-check" aria-hidden="true">/);
  const full = mountRemindersFull(REMINDERS, { writable: false });
  assert.match(full.html, /<div class="todo-row-full readonly"><span class="chore-check todo-check" aria-hidden="true">/);
  assert.equal(full.html.split('<span class="chore-check todo-check">').length, 1, 'no read-only row is left with a spoken mark');
});

test('reminder tick: the row pops once and its five minutes are booked', async () => {
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle') return okResp({ ok: true });
    throw new Error('offline in test');
  } });
  const firstId = JSON.parse(r.read('JSON.stringify(hubData)')).reminders.overdue[0].id;
  const seen = [];
  const fakeRow = (id) => ({
    matches: (s) => s === '[data-reminder]', getAttribute: () => id, querySelector: () => null,
    classList: { add: (c) => seen.push(`+${c} ${id}`), remove: (c) => seen.push(`-${c} ${id}`) },
  });
  r.document.querySelectorAll = (sel) => (sel === '.todo-row.done[data-reminder], .todo-row-full.done' ? [fakeRow(firstId), fakeRow('another')] : []);
  const later = [];
  r.sandbox.setTimeout = (fn, ms) => { later.push([fn, ms]); return later.length; };
  r.tap('[data-reminder]');
  await flush(); await flush(); await flush();
  assert.deepEqual(seen, [`+just-ticked ${firstId}`], 'the ticked row only');
  const leave = later.filter(([, ms]) => ms === 5 * 60000 + 2000);
  assert.equal(leave.length, 1, 'one refresh booked for when its time is up');
  assert.equal(leave[0][0], r.sandbox.refreshTodos);
});

test('a canceled press releases the to-do paints it held, as a lifted one does', () => {
  const { document, sandbox, fire } = newHub();
  const timers = captureTimers(sandbox);
  const host = document.getElementById('todo-slot');
  const data = (title) => ({ todos: { now: [{ ...tItem(1, 'now'), title }], soon: [], later: [] } });
  sandbox.renderTodoSlot(data('one'));
  fire('pointerdown', PRESS);
  sandbox.renderTodoSlot(data('two'));
  assert.doesNotMatch(host.innerHTML, /two/);
  fire('pointercancel', { ...LIFT, type: 'pointercancel' });
  timers.filter((t) => t.ms === 60).forEach((t) => t.fn());
  assert.match(host.innerHTML, /two/, 'the browser took the touch away: the waiting paint still lands');
});

test('chores and to-dos settle by one shared rule', () => {
  const { sandbox } = newHub();
  const read = (e) => vm.runInContext(e, sandbox);
  read('lastInteraction = 0');
  const t0 = 1e12;
  const state = (now, done, held) => JSON.parse(read(`JSON.stringify(settlePlaced(__m, "k", ${done}, ${now}, ${held}))`));
  read('var __m = new Map()');
  assert.deepEqual(state(t0, false, false), { sunk: false, was: false, at: t0 });
  assert.equal(state(t0 + 100, true, false).sunk, false, 'a fresh tick holds');
  assert.equal(read('settleWaiting(__m)'), true);
  assert.equal(state(t0 + 2200, true, true).sunk, false, 'a held finger holds it longer');
  assert.equal(state(t0 + 2200, true, false).sunk, true, 'then it follows the tick');
  assert.equal(read('settleWaiting(__m)'), false);
});

// ---- to-dos, second review round ----

test('opened to-do page: an unticked row dragged before it settles is drawn where it was dropped, and the next drag starts from there', async () => {
  const b = mountTodoBoard({ now: [T(1, 'now'), T(2, 'now'), T(3, 'now', { done_at: DONE_AT })], soon: [], later: [] });
  const open = () => [...b.host.innerHTML.matchAll(/<div class="todo-row-full(?: open)?" data-row="(\d+)"/g)].map((m) => Number(m[1]));
  b.read('lastInteraction = 0');
  // unticked: open again, still drawn last until the untick has settled
  b.sandbox.__buckets = { now: [T(1, 'now'), T(2, 'now'), T(3, 'now')], soon: [], later: [] };
  b.read('todoState.data = { buckets: __buckets, recent_done: [] }; renderTodosPaint();');
  assert.deepEqual(open(), [1, 2, 3]);
  await b.read('placeTodo(3, "now", [3, 1, 2])');
  await flush();
  assert.deepEqual(b.calls.find((c) => c.url === '/api/todo-order').body, { bucket: 'now', ids: [3, 1, 2] });
  assert.deepEqual(open(), [3, 1, 2], 'the screen shows what was saved');
  // a second drag reads the rows on screen (onTodoGripUp): item 1 dropped at the top
  b.calls.length = 0;
  b.sandbox.__next = open().filter((x) => x !== 1);
  await b.read('placeTodo(1, "now", todoDropOrder(__next, 1, 0))');
  assert.deepEqual(JSON.parse(JSON.stringify(b.calls.find((c) => c.url === '/api/todo-order').body)), { bucket: 'now', ids: [1, 3, 2] }, 'so it saves the order the family sees');
});

const goneResp = () => failResp(404, 'unknown reminder (deleted)');
const tickedReminder = async (fetchRest) => {
  let ticked = false;
  const r = mountReminders({ surface: 'home', fetch: async (url) => {
    if (url === '/api/reminders/toggle' && !ticked) { ticked = true; return okResp({ ok: true }); }
    return fetchRest(url);
  } });
  const firstId = JSON.parse(r.read('JSON.stringify(hubData)')).reminders.overdue[0].id;
  r.tap('[data-reminder]');
  await flush(); await flush();
  assert.equal(r.read('remLinger.size'), 1, 'ticked and kept up');
  return { r, firstId };
};
const offline = () => { throw new Error('offline in test'); };

test('reminder delete: one already deleted on another screen stops being shown, and the message still says so', async () => {
  const { r, firstId } = await tickedReminder((url) => (url === '/api/reminders/delete' ? goneResp() : offline()));
  const said = [];
  r.sandbox.showToast = (m) => said.push(m);
  await r.sandbox.deleteReminder(firstId);
  assert.equal(r.read('remLinger.size'), 0, 'not kept struck through for five minutes');
  assert.ok(said.some((m) => /another device/.test(m)), 'the message is still shown');
});

test('reminder untick: one already deleted on another screen stops being shown; any other failure keeps it', async () => {
  const gone = await tickedReminder((url) => (url === '/api/reminders/toggle' ? goneResp() : offline()));
  await gone.r.sandbox.toggleReminder(gone.firstId, false);
  assert.equal(gone.r.read('remLinger.size'), 0);
  assert.match(gone.r.document.getElementById('toast').textContent, /another device/);
  const down = await tickedReminder((url) => (url === '/api/reminders/toggle' ? failResp(500, 'boom') : offline()));
  await down.r.sandbox.toggleReminder(down.firstId, false);
  assert.equal(down.r.read('remLinger.size'), 1, 'the hub being down is no reason to drop it');
  assert.match(down.r.document.getElementById('toast').textContent, /\S/);
  // a list that is gone is a different 404 and says nothing about this reminder
  assert.equal(down.r.read('reminderGone("unknown reminder list")'), false);
  assert.equal(down.r.read('reminderGone("unknown reminder (deleted)")'), true);
});

test('opened reminders page: fetches of the local list never pass as newer reminder answers', async () => {
  const r = mountReminders({ surface: 'full', fetch: async (url) => {
    if (url === '/api/todos') return okResp({ buckets: { now: [], soon: [], later: [] }, recent_done: [] });
    if (url === '/api/reminders') return okResp({ buckets: REMINDERS, configured: true, writable: true });
    throw new Error('offline in test');
  } });
  const firstId = REMINDERS.overdue[0].id;
  // the hub's own list was looked at before, so its fetches are already ahead
  r.read('hubData.todo_source = "local"');
  await r.sandbox.renderTodosFull();
  r.read('hubData.todo_source = "icloud"; todoState.source = "icloud";');
  r.read(`remLingerAdd(${JSON.stringify(firstId)})`);
  // the source is switched to the hub's own list, which is fetched twice, then switched back
  r.read('hubData.todo_source = "local"');
  await r.sandbox.renderTodosFull();
  await r.sandbox.renderTodosFull();
  r.read('hubData.todo_source = "icloud"; todoState.source = "icloud"; renderTodosPaint();');
  assert.equal(r.read('remLinger.size'), 1, 'the old cached reminders are not a later answer');
  assert.match(r.host.innerHTML, /todo-row-full done/, 'still shown ticked');
  // a real fetch of the reminders after the tick does count
  await r.sandbox.renderTodosFull();
  assert.equal(r.read('remLinger.size'), 0, 'it lists the reminder open, so it is open here too');
});

// ---- the calendar makeover: the day list on the home card, the month that
// fills the screen, and the day that opens beside it ------------------------
const CAL_NOW = new Date(2026, 11, 24, 14, 50).getTime();
const calAll = (id, s, e, more = {}) => ({ id, title: id, all_day: 1, start_ts: s, end_ts: e, ...more });
const calTimed = (id, s, e, more = {}) => ({ id, title: id, all_day: 0, start_ts: s, end_ts: e, ...more });
const CAL_DAY = [
  calAll('Christmas Eve', '2026-12-24', '2026-12-25'),
  calAll('Trip', '2026-12-19', '2026-12-28', { color: '#5BC9F0', label: 'Home', location: 'Seaside cabin', description: 'Pack <b>rain</b> jackets.' }),
  calTimed('Swim', '2026-12-24T07:00:00', '2026-12-24T08:00:00', { label: 'Ava', color: '#E86A9E' }),
  calTimed('Pest', '2026-12-24T14:30:00', '2026-12-24T15:15:00'),
  calTimed('Soccer', '2026-12-24T17:30:00', '2026-12-24T18:30:00', { location: 'Field 3' }),
  calAll('Christmas Day', '2026-12-25', '2026-12-26'),
  calAll('Ruby’s birthday', '2026-12-25', '2026-12-26', { kind: 'birthday', calendar_id: 'birthdays', label: 'Birthdays' }),
  calTimed('Christmas dinner', '2026-12-25T16:00:00', '2026-12-25T19:00:00'),
  calAll('Acme Holiday', '2026-12-26', '2026-12-27'),
];
// the opened calendar on the wall, with a host the test can look into
function calOpenPage(events = CAL_DAY, { phone = false, today = '2026-12-24', y = 2026, m = 12 } = {}) {
  const h = newHub();
  const host = h.document.createElement('div');
  host._id = 'cal-full';
  h.document.body.appendChild(host);
  h.document.documentElement.setAttribute('data-layout', 'auto');
  h.sandbox.window.matchMedia = (q) => ({ matches: phone && q === '(max-width: 1000px)' });
  vm.runInContext(`data_date = '${today}'; openView = 'calendar'; calState.mode = 'month'; calState.y = ${y}; calState.m = ${m};`
    + ` calState.day = '${today}'; calState.weekStart = '${today}';`
    + ` calWin = { status: { ok: true }, window: { from: '2026-11-01', to: '2027-12-31' }, events: ${JSON.stringify(events)} }; indexEvents(calWin.events);`, h.sandbox);
  vm.runInContext(`Date.now = () => ${CAL_NOW};`, h.sandbox);   // the page's clock; event times are in the house's own zone
  h.sandbox.renderCalFull();
  const state = (k) => vm.runInContext(`calState.${k}`, h.sandbox);
  const tap = (node) => { node.closest = node.closest || ((s) => (selectorMatches(node, s) ? node : null)); h.fire('click', { target: node, preventDefault() {} }); };
  const cell = (date) => host.querySelectorAll('.mg-day').find((c) => c.dataset.date === date);
  return Object.assign(h, { host, state, tap, cell });
}

test('the card: today is a card of its own, and what is over, on now and still to come each read differently', () => {
  const { sandbox } = newHub();
  const html = sandbox.agendaHtml(CAL_DAY, '2026-12-24', '2026-12-24', 5, 2, undefined, undefined, CAL_NOW);
  const today = html.slice(0, html.indexOf('<div class="card cal-next">'));
  assert.match(today, /^<div class="card cal-day cal-today is-today" data-day="2026-12-24"><div class="cal-dayhead"><span class="cal-daynum num">24<\/span><span class="cal-dayname">Today<\/span><span class="cal-daydate">Thu, Dec 24<\/span><\/div>/);
  // over: marked, small (the stylesheet), never struck through
  assert.match(today, /<div class="cal-ev ended" data-eid="Swim"[^>]*><span class="cal-rail"[^>]*><\/span><span class="cal-time num">7am<\/span><span class="cal-title">Swim<\/span>/);
  // on now: the one plate, "Now" where the time was, and when it ends
  assert.match(today, /<div class="cal-ev is-now is-big" data-eid="Pest"[^>]*>.*?<span class="cal-time num"><b>Now<\/b><\/span><span class="cal-title">Pest<span class="cal-until num">until 3:15pm<\/span><\/span>/);
  assert.equal((today.match(/is-now/g) || []).length, 1);
  // still to come today: the big rows
  assert.match(today, /<div class="cal-ev is-big" data-eid="Soccer"[^>]*>.*?<span class="cal-time num">5:30pm<\/span>/);
  assert.doesNotMatch(today, /ended is-big/, 'what is over is never big');
  // the order: pictures, stays, then the clock
  assert.ok(today.indexOf('Christmas Eve') < today.indexOf('data-eid="Trip"') && today.indexOf('data-eid="Trip"') < today.indexOf('data-eid="Swim"'));
  // the days after: rows in one card, and none of them big
  const rest = html.slice(today.length);
  assert.equal((html.match(/class="card cal-next"/g) || []).length, 1);
  assert.doesNotMatch(rest, /is-big|is-now/);
  assert.match(rest, /<div class="cal-day cal-row" data-day="2026-12-25"><div class="cal-gut"><b class="cal-daynum num">25<\/b><span class="cal-dayname">Tomorrow<\/span><\/div><div class="cal-list">/);
  assert.match(rest, /<span class="cal-dayname">Sat<\/span>/);
});

test('the card: a stay is drawn in full once, then as one slim line on the days after', () => {
  const { sandbox } = newHub();
  const html = sandbox.agendaHtml(CAL_DAY, '2026-12-24', '2026-12-24', 5, 2, undefined, undefined, CAL_NOW);
  const trips = [...html.matchAll(/<div class="cal-ev cal-ev-allday( is-slim)?" data-eid="Trip"[^>]*>.*?<span class="cal-spantag num">(Day \d of \d)</g)].map((m) => [!!m[1], m[2]]);
  assert.deepEqual(trips, [[false, 'Day 6 of 9'], [true, 'Day 7 of 9'], [true, 'Day 8 of 9'], [true, 'Day 9 of 9']]);
  // a list that starts in the middle of a stay (the Week view paged forward) still draws it in full the first time
  const week = sandbox.agendaHtml(CAL_DAY, '2026-12-26', '2026-12-24', 2, null, undefined, undefined, CAL_NOW);
  assert.deepEqual([...week.matchAll(/cal-ev-allday( is-slim)?" data-eid="Trip"/g)].map((m) => !!m[1]), [false, true]);
  // a slim line comes after that day's own events, so the new things lead
  const xmas = html.slice(html.indexOf('data-day="2026-12-25"'), html.indexOf('data-day="2026-12-26"'));
  assert.ok(xmas.indexOf('Christmas dinner') < xmas.indexOf('data-eid="Trip"'));
  // the tint and its edge are the calendar's own color; the words on it stay in the page ink (the stylesheet)
  assert.match(html, /data-eid="Trip" role="button" tabindex="0" style="--evc:#5BC9F0;--evi:#000000"/);
});

test('pictures: a holiday and a birthday get one, a title that only holds the word does not', () => {
  const { sandbox } = newHub();
  const html = sandbox.agendaHtml(CAL_DAY, '2026-12-24', '2026-12-24', 5, 2, undefined, undefined, CAL_NOW);
  assert.match(html, /<div class="cal-ev cal-special" data-eid="Christmas Eve" role="button" tabindex="0"><img class="cal-pic" alt="" width="26" height="26" src="cal\/christmas\.webp" draggable="false"><span class="cal-title">Christmas Eve<\/span><\/div>/);
  assert.match(html, /data-eid="Christmas Day"[^>]*><img class="cal-pic"[^>]*src="cal\/christmas\.webp"/);
  assert.match(html, /data-eid="Ruby’s birthday"[^>]*><img class="cal-pic"[^>]*src="cal\/birthday\.webp"/);
  assert.equal((html.match(/<img /g) || []).length, 3, 'and nothing else');
  assert.match(html, /<div class="cal-ev" data-eid="Christmas dinner"/, 'a dinner is an ordinary timed row');
  assert.match(html, /<div class="cal-ev cal-ev-allday" data-eid="Acme Holiday"/, 'a company day is an ordinary all-day row');
  // from a holidays calendar the company day gets the star, and only then
  const star = sandbox.agendaHtml([{ ...CAL_DAY[8], calendar_id: 'en.usa#holiday@group.v.calendar.google.com' }], '2026-12-26', '2026-12-24', 1, null, undefined, undefined, CAL_NOW);
  assert.match(star, /src="cal\/star\.webp"/);
});

test('the card at midnight and across a day: nothing carries a stale "today" or "now"', () => {
  const { sandbox } = newHub();
  const film = calTimed('Film', '2026-12-24T23:00:00', '2026-12-25T01:00:00');
  const at = (d, h, mi) => new Date(2026, 11, d, h, mi).getTime();
  // 11:59pm on the 24th
  let html = sandbox.agendaHtml([film], '2026-12-24', '2026-12-24', 3, null, undefined, undefined, at(24, 23, 59));
  assert.match(html, /cal-today is-today" data-day="2026-12-24">.*?class="cal-ev is-now is-big" data-eid="Film".*?until 1am/);
  assert.match(html, /data-day="2026-12-25"><div class="cal-gut">.*?<span class="cal-dayname">Tomorrow<\/span>.*?<span class="cal-time num">→ 1am</, 'its tail on tomorrow is not a second "Now"');
  assert.equal((html.match(/is-now/g) || []).length, 1);
  // 12:01am: the 25th is today and the film is still on, read from its last day
  html = sandbox.agendaHtml([film], '2026-12-25', '2026-12-25', 3, null, undefined, undefined, at(25, 0, 1));
  assert.match(html, /^<div class="card cal-day cal-today is-today" data-day="2026-12-25">.*?class="cal-ev is-now is-big" data-eid="Film"/);
  assert.equal((html.match(/cal-today/g) || []).length, 1);
  // 1:01am: over
  html = sandbox.agendaHtml([film], '2026-12-25', '2026-12-25', 3, null, undefined, undefined, at(25, 1, 1));
  assert.match(html, /class="cal-ev ended" data-eid="Film"/);
  assert.doesNotMatch(html, /is-now/);
  // an all-day event ends at the midnight after it: gone from the next day's list
  html = sandbox.agendaHtml([calAll('Picnic', '2026-12-24', '2026-12-25')], '2026-12-25', '2026-12-25', 2, null, undefined, undefined, at(25, 0, 1));
  assert.doesNotMatch(html, /Picnic/);
  assert.match(html, /Nothing planned today/);
});

test('the month: a birthday and a holiday on one day both show their picture', () => {
  const { sandbox } = newHub();
  const html = sandbox.monthHtml(2026, 12, CAL_DAY, '2026-12-24', undefined, { now: CAL_NOW, room: 860 });
  const cell = (d) => html.match(new RegExp(`<div class="mg-day[^>]*data-date="${d}"[^>]*>.*?</div>`))[0];
  const xmas = cell('2026-12-25');
  assert.deepEqual([...xmas.matchAll(/src="cal\/(\w+)\.webp"/g)].map((m) => m[1]).sort(), ['birthday', 'christmas']);
  assert.match(xmas, /<span class="mg-sp-name">(Christmas Day, Ruby’s birthday|Ruby’s birthday, Christmas Day)<\/span>/);
  assert.match(xmas, /aria-label="Friday, December 25, [^"]*Christmas Day[^"]*"/, 'and a screen reader hears both');
  assert.match(xmas, /aria-label="[^"]*Ruby’s birthday/);
  assert.match(cell('2026-12-24'), /class="mg-day mg-today"[^>]*aria-label="Thursday, December 24, today, Christmas Eve".*?<span class="mg-num num">24<\/span><span class="mg-sp"><img class="cal-pic" alt="" width="22" height="22" src="cal\/christmas\.webp"/);
  // a picture day takes no event row: the pictures sit by the number
  assert.doesNotMatch(html, /class="mg-bar[^"]*" data-eid="(Christmas Day|Christmas Eve|Ruby’s birthday)"/);
  // the word alone is no holiday
  assert.doesNotMatch(cell('2026-12-26'), /cal-pic/);
  assert.match(html, /class="mg-bar" data-eid="Acme Holiday"/);
  assert.match(html, /class="mg-ev" data-eid="Christmas dinner"/);
  // days that are over step back, today is marked, and what is on now is told apart
  assert.match(cell('2026-12-23'), /class="mg-day mg-past"/);
  assert.doesNotMatch(cell('2026-12-24'), /mg-past/);
  assert.match(html, /class="mg-ev ended" data-eid="Swim"/);
  assert.match(html, /class="mg-ev is-now" data-eid="Pest"/);
  assert.match(html, /class="mg-ev" data-eid="Soccer"/);
});

test('the month: stays that overlap, cross a week edge, and begin or end off the page', () => {
  const { sandbox } = newHub();
  const evs = [calAll('Trip', '2026-11-25', '2026-12-09'), calAll('Camp', '2026-12-04', '2026-12-08'), calAll('Break', '2026-12-28', '2027-01-09')];
  const html = sandbox.monthHtml(2026, 12, evs, '2026-12-14', undefined, { now: CAL_NOW, room: 860 });
  const bars = (id) => [...html.matchAll(new RegExp(`class="(mg-bar[^"]*)" data-eid="${id}" role="button" tabindex="0" style="grid-column:(\\d) / (\\d);grid-row:(\\d)`, 'g'))]
    .map((m) => [m[1], Number(m[2]), Number(m[3]), Number(m[4])]);
  // began before the first week on the page: it comes in from the left edge, runs out the right, and ends mid-week
  assert.deepEqual(bars('Trip'), [['mg-bar mg-bar-contl mg-bar-contr', 1, 8, 2], ['mg-bar mg-bar-contl', 1, 4, 2]]);
  // the overlapping one takes the next row down in both weeks, never the same row
  assert.deepEqual(bars('Camp'), [['mg-bar mg-bar-contr', 6, 8, 3], ['mg-bar mg-bar-contl', 1, 3, 3]]);
  // runs past the last week on the page: the arrow says it keeps going
  assert.deepEqual(bars('Break'), [['mg-bar mg-bar-contr', 2, 8, 2]]);
  // the next month picks both ends of it up
  const jan = sandbox.monthHtml(2027, 1, evs, '2026-12-14', undefined, { now: CAL_NOW, room: 860 });
  assert.deepEqual([...jan.matchAll(/class="(mg-bar[^"]*)" data-eid="Break"/g)].map((m) => m[1]), ['mg-bar mg-bar-contr', 'mg-bar mg-bar-contl']);
  // a stay longer than the whole page is open at both ends in a middle week
  const long = sandbox.monthHtml(2026, 12, [calAll('Sabbatical', '2026-10-01', '2027-03-01')], '2026-12-14', undefined, { now: CAL_NOW, room: 860 });
  assert.deepEqual([...new Set([...long.matchAll(/class="(mg-bar[^"]*)" data-eid="Sabbatical"/g)].map((m) => m[1]))], ['mg-bar mg-bar-contl mg-bar-contr']);
  assert.equal((long.match(/data-eid="Sabbatical"/g) || []).length, 5, 'one bar a week');
});

test('the month has as many weeks as it touches: four, five or six', () => {
  const { sandbox } = newHub();
  const weeks = (y, m) => (sandbox.monthHtml(y, m, [], '2026-12-14', undefined, { room: 860 }).match(/class="mg-week"/g) || []).length;
  assert.equal(weeks(2026, 2), 4);    // February 2026 starts on a Sunday
  assert.equal(weeks(2026, 12), 5);
  assert.equal(weeks(2026, 8), 6);    // August 2026 starts on a Saturday
  const aug = sandbox.monthHtml(2026, 8, [], '2026-08-14', undefined, { room: 860 });
  assert.equal((aug.match(/class="mg-day/g) || []).length, 42);
  assert.match(aug, /data-date="2026-08-31"/);
  assert.match(aug, /class="mg-day mg-out[^"]*" style="grid-column:7" data-date="2026-09-05"/, 'the last week is filled out with the next month');
});

test('a day opens beside the month: what it holds, and what a screen reader is told', () => {
  const h = calOpenPage();
  h.tap(h.cell('2026-12-24'));
  assert.equal(h.state('mode'), 'day');
  const html = h.host.innerHTML;
  assert.match(html, /<div class="cal-body cal-month"><div class="mgrid page-glass">/, 'the month stays');
  const pane = html.slice(html.indexOf('<aside'));
  assert.match(pane, /^<aside class="card page-glass cal-pane" role="region" aria-label="Thursday, December 24"><div class="cal-pane-in" data-pane-day="2026-12-24">/);
  assert.doesNotMatch(pane, /aria-modal|role="dialog"/, 'it is a part of the page, not a dialog: the month stays in reach');
  assert.match(pane, /<div class="cp-head"><b class="num">24<\/b><span><strong>Thursday<\/strong><em>Today, December 24<\/em><\/span><button class="cp-close" type="button" data-calback="1" aria-label="Close Thursday, December 24">/);
  assert.match(pane, /<div class="cp-special" data-eid="Christmas Eve" role="button" tabindex="0"><img class="cal-pic" alt="" width="44" height="44" src="cal\/christmas\.webp"/);
  // a stay: whose it is, where, the note as plain text, and which day of it this is
  assert.match(pane, /<div class="cp-span" data-eid="Trip"[^>]*style="--evc:#5BC9F0;--evi:#000000"><span class="cp-body"><span class="cp-title">Trip<\/span><span class="cp-who"><i style="background:#5BC9F0"><\/i>Home<\/span><span class="cp-loc">Seaside cabin<\/span><span class="cp-note">Pack rain jackets\.<\/span><\/span><span class="cal-spantag num">Day 6 of 9<\/span>/);
  // timed: from and to, with what is over and what is on told apart
  assert.match(pane, /<div class="cp-ev ended" data-eid="Swim"[^>]*><span class="cp-time num">7am – 8am<\/span>/);
  assert.match(pane, /<div class="cp-ev is-now" data-eid="Pest"[^>]*><span class="cp-time num"><b>Now<\/b>2:30pm – 3:15pm<\/span>/);
  assert.match(pane, /<div class="cp-ev" data-eid="Soccer"[^>]*>.*?<span class="cp-loc">Field 3<\/span>/);
  assert.doesNotMatch(pane, /cp-none|cp-next/);
  assert.match(html, /class="mg-day mg-today is-sel"[^>]*data-date="2026-12-24"[^>]*aria-pressed="true"/);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  assert.equal(h.document.activeElement.dataset.date, '2026-12-24', 'the focus stays on the day that was opened');
});

test('an empty day says so and offers the next thing on the calendar, which can turn the month', () => {
  const far = calTimed('Furnace', '2027-01-18T10:00:00', '2027-01-18T11:00:00');
  const h = calOpenPage([...CAL_DAY, far]);
  h.tap(h.cell('2026-12-30'));
  let pane = h.host.innerHTML.slice(h.host.innerHTML.indexOf('<aside'));
  assert.match(pane, /<div class="cp-none">Nothing planned\.<\/div><div class="cp-next" data-date="2027-01-18" role="button" tabindex="0"><span>Next on the calendar<\/span><strong>Furnace<\/strong><em class="num">Mon, Jan 18, 10am<\/em><\/div>/);
  h.tap(h.host.querySelector('.cp-next'));
  assert.deepEqual([h.state('mode'), h.state('day'), h.state('y'), h.state('m')], ['day', '2027-01-18', 2027, 1], 'it went to January, where that day is');
  assert.match(h.host.innerHTML, /class="cal-nav-title">January 2027</);
  assert.match(h.host.innerHTML, /data-pane-day="2027-01-18"/);
  // nothing after it at all: no line, rather than an empty one
  h.tap(h.cell('2027-01-20'));
  pane = h.host.innerHTML.slice(h.host.innerHTML.indexOf('<aside'));
  assert.match(pane, /cp-none/);
  assert.doesNotMatch(pane, /cp-next/);
  // a day the calendars never sent is not called free, and offers nothing
  vm.runInContext("calWin.window = { from: '2026-11-01', to: '2027-01-10' };", h.sandbox);
  h.tap(h.cell('2027-01-12'));   // past what was sent, with the furnace visit still ahead of it
  pane = h.host.innerHTML.slice(h.host.innerHTML.indexOf('<aside'));
  assert.match(pane, /<div class="cp-none">Not synced yet\./);
  assert.doesNotMatch(pane, /Nothing planned|cp-next/);
});

test('a poll that lands while a day is open leaves it open, where it was read to, with the focus where it was', () => {
  const h = calOpenPage();
  h.tap(h.cell('2026-12-24'));
  const before = h.host.querySelector('.cal-pane-in');
  // the same answer again: nothing is rebuilt at all
  h.sandbox.renderCalFull();
  assert.equal(h.host.querySelector('.cal-pane-in'), before, 'an unchanged calendar is not repainted');
  // a new event arrives while the list is scrolled and a row has the focus
  before.scrollTop = 180;
  const row = h.host.querySelectorAll('.cp-ev').find((r) => r.dataset.eid === 'Soccer');
  row.focus();
  vm.runInContext(`calWin.events.push(${JSON.stringify(calTimed('Late', '2026-12-24T21:00:00', '2026-12-24T22:00:00'))});`, h.sandbox);
  h.sandbox.renderCalFull();
  const after = h.host.querySelector('.cal-pane-in');
  assert.notEqual(after, before, 'it was repainted');
  assert.match(h.host.innerHTML, /data-eid="Late"/);
  assert.equal(h.state('mode'), 'day');
  assert.equal(after.dataset.paneDay, '2026-12-24', 'the same day is open');
  assert.equal(after.scrollTop, 180, 'the list is where it was read to');
  assert.equal(h.document.activeElement.dataset.eid, 'Soccer', 'the focus is on the same event');
  assert.ok(h.host.contains(h.document.activeElement), 'the one on the page now, not the one that was replaced');
  assert.ok(h.document.activeElement.closest('.cal-pane'), 'in the day list, not its twin in the month');
  assert.ok(!after.classList.contains('is-opening'), 'and the opening does not play again');
  // a stale or failing calendar says so above, and still does not shut the day
  vm.runInContext("calWin.status = { ok: false, error: 'boom' };", h.sandbox);
  h.sandbox.renderCalFull();
  assert.match(h.host.innerHTML, /class="cal-note"/);
  assert.match(h.host.innerHTML, /data-pane-day="2026-12-24"/);
  // opening another day starts its list at the top
  h.host.querySelector('.cal-pane-in').scrollTop = 90;
  h.tap(h.cell('2026-12-25'));
  assert.equal(h.host.querySelector('.cal-pane-in').scrollTop, 0);
});

test('the day slides in for a tap only: a class added after the repaint and taken off by a timer', () => {
  const h = calOpenPage();
  const timers = captureTimers(h.sandbox);
  h.tap(h.cell('2026-12-24'));
  const pane = h.host.querySelector('.cal-pane-in');
  assert.ok(pane.classList.contains('is-opening'));
  assert.doesNotMatch(h.host.innerHTML, /is-opening/, 'it is not in the markup, so a repaint cannot replay it');
  const off = timers.filter((t) => t.ms === 260 && !t.done);
  assert.equal(off.length, 1);
  off[0].fn();
  assert.ok(!pane.classList.contains('is-opening'));
});

test('Escape shuts the open day first, then leaves the calendar; the close button and a second tap shut it too', () => {
  const h = calOpenPage();
  h.document.getElementById('overlay').classList.add('open');
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => h.document.getElementById(id).classList.add('hidden'));
  h.tap(h.cell('2026-12-26'));
  assert.equal(h.state('mode'), 'day');
  h.fire('keydown', { key: 'Escape', target: h.document.body });
  assert.equal(h.state('mode'), 'month', 'the day shut');
  assert.equal(vm.runInContext('openView', h.sandbox), 'calendar', 'the calendar is still open');
  assert.doesNotMatch(h.host.innerHTML, /cal-pane/);
  assert.equal(h.document.activeElement.dataset.date, '2026-12-26', 'the focus goes back to the day it came from');
  assert.ok(h.host.contains(h.document.activeElement), 'the cell on the page now, not the one that was replaced');
  h.fire('keydown', { key: 'Escape', target: h.document.body });
  assert.equal(vm.runInContext('openView', h.sandbox), null, 'the next Escape leaves the calendar');
  // the close button
  const again = calOpenPage();
  again.tap(again.cell('2026-12-26'));
  again.host.querySelector('.cp-close').focus();   // a keyboard got here by Tab
  again.tap(again.host.querySelector('.cp-close'));
  assert.equal(again.state('mode'), 'month');
  assert.equal(again.document.activeElement.dataset.date, '2026-12-26');
  assert.ok(again.host.contains(again.document.activeElement));
});

test('on a phone Escape leaves the calendar at once: the day under the month is not something to close', () => {
  const h = calOpenPage(CAL_DAY, { phone: true });
  ['ev-modal', 'chore-modal', 'confirm-modal'].forEach((id) => h.document.getElementById(id).classList.add('hidden'));
  h.tap(h.cell('2026-12-26'));
  assert.match(h.host.innerHTML, /data-pane-day="2026-12-26"/);
  h.tap(h.cell('2026-12-26'));
  assert.match(h.host.innerHTML, /data-pane-day="2026-12-26"/, 'a second tap does not empty the list');
  h.fire('keydown', { key: 'Escape', target: h.document.body });
  assert.equal(vm.runInContext('openView', h.sandbox), null);
});

test('previous, next and Today while a day is open: the month turns and the day shuts', () => {
  const h = calOpenPage();
  const nav = (dir) => h.tap(h.host.querySelectorAll('.cal-nav-btn').find((b) => b.dataset.calnav === dir));
  h.tap(h.cell('2026-12-26'));
  nav('next');
  assert.deepEqual([h.state('mode'), h.state('y'), h.state('m')], ['month', 2027, 1]);
  assert.match(h.host.innerHTML, /class="cal-nav-title">January 2027</);
  assert.doesNotMatch(h.host.innerHTML, /cal-pane|is-sel/, 'no day of another month is left open beside this one');
  h.tap(h.cell('2027-01-05'));
  nav('prev');
  assert.deepEqual([h.state('mode'), h.state('y'), h.state('m')], ['month', 2026, 12]);
  assert.doesNotMatch(h.host.innerHTML, /cal-pane/);
  nav('next');
  h.tap(h.cell('2027-01-05'));
  nav('today');
  assert.deepEqual([h.state('mode'), h.state('y'), h.state('m')], ['month', 2026, 12], 'Today goes back to this month with no day left open');
  assert.doesNotMatch(h.host.innerHTML, /cal-pane/);
  // the Week view is the same list as the home card, for seven days
  h.tap(h.host.querySelectorAll('.seg-btn').find((b) => b.dataset.calview === 'agenda'));
  assert.match(h.host.innerHTML, /<div class="cal-body"><div class="card cal-day cal-today is-today" data-day="2026-12-24">/);
  assert.doesNotMatch(h.host.innerHTML, /mg-week|cal-pane/);
});

test('"Now" moves on with the clock: once a minute both calendars are drawn again, poll or no poll', () => {
  const { sandbox } = newHub();
  let card = 0, full = 0;
  sandbox.renderCalendar = () => { card += 1; };
  sandbox.renderCalFull = () => { full += 1; };
  vm.runInContext("hubData = { calendar: { status: { ok: true }, events: [] } }; openView = 'calendar'; calMinute = null;", sandbox);
  sandbox.tickClock();
  assert.deepEqual([card, full], [1, 1]);
  sandbox.tickClock();
  assert.deepEqual([card, full], [1, 1], 'not again inside the same minute');
  vm.runInContext("calMinute = 0; openView = null;", sandbox);
  sandbox.tickClock();
  assert.deepEqual([card, full], [2, 1], 'the opened page is left alone when it is not open');
  vm.runInContext('calMinute = 0; hubData = null;', sandbox);
  sandbox.tickClock();
  assert.deepEqual([card, full], [2, 1], 'and nothing is drawn before the first answer');
});

test('the home card repaints only when something changed, and the minute that ends an event changes it', () => {
  const { document, sandbox } = newHub();
  const d = { date: '2026-12-24', calendar: { status: { ok: true }, events: [CAL_DAY[3]], window: { from: '2026-12-01', to: '2027-01-30' } } };
  const at = (h, mi) => new Date(2026, 11, 24, h, mi).getTime();
  sandbox.renderCalendar(d, at(14, 29));
  assert.match(document.getElementById('cal').innerHTML, /class="cal-ev is-big" data-eid="Pest"/);
  sandbox.renderCalendar(d, at(14, 30));
  assert.match(document.getElementById('cal').innerHTML, /class="cal-ev is-now is-big" data-eid="Pest"/);
  sandbox.renderCalendar(d, at(15, 16));
  assert.match(document.getElementById('cal').innerHTML, /class="cal-ev ended" data-eid="Pest"/);
});

test('Enter opens a focused row of the day list, and the "next on the calendar" line', () => {
  const h = calOpenPage([...CAL_DAY, calTimed('Furnace', '2027-01-18T10:00:00', '2027-01-18T11:00:00')]);
  h.tap(h.cell('2026-12-24'));
  for (const sel of ['.cp-special', '.cp-span', '.cp-ev']) {
    const row = keyTarget(h.host.querySelector(sel));
    h.fire('keydown', keyEvent('Enter', row.node).ev);
    assert.equal(row.clicks(), 1, sel);
    assert.equal(row.node.attrs.tabindex, '0', `${sel} can be tabbed to`);
  }
  h.tap(h.cell('2026-12-30'));
  const next = keyTarget(h.host.querySelector('.cp-next'));
  h.fire('keydown', keyEvent('Enter', next.node).ev);
  assert.equal(next.clicks(), 1);
});

test('hostile calendar text is escaped on the card, in the month and in the day list', () => {
  const bad = '<img src=x onerror=alert(1)>"\'';
  const evs = [
    calTimed('t', '2026-12-24T09:00:00', '2026-12-24T10:00:00', { title: bad, label: bad, location: bad, description: bad, color: 'red;background:url(x)' }),
    calAll('a', '2026-12-24', '2026-12-27', { title: bad, label: bad, location: bad, color: '#12345' }),
    calAll('b', '2026-12-24', '2026-12-25', { title: bad, kind: 'birthday' }),
    calAll(bad, '2026-12-26', '2026-12-27'),
  ];
  const h = calOpenPage(evs);
  h.tap(h.cell('2026-12-24'));
  const open = h.host.innerHTML;
  assert.equal((open.match(/class="cp-(ev|span|special)/g) || []).length, 3, 'the day list holds all three');
  const card = h.sandbox.agendaHtml(evs, '2026-12-24', '2026-12-24', 5, 2, undefined, undefined, CAL_NOW);
  h.tap(h.cell('2026-12-23'));
  for (const html of [card, open, h.host.innerHTML]) {
    assert.doesNotMatch(html, /<img src=x|onerror=alert\(1\)>"|background:url/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  }
  assert.match(h.host.innerHTML, /<strong>&lt;img src=x/, 'the "next on the calendar" line too');
  assert.equal((card.match(/<img /g) || []).length, 1, "the only picture is the hub's own cake");
});

// ---- review round: birthdays and the synced range, day pictures that do not
// fit, the opened calendar's own step, and guards that passed when broken ----
const calBday = (name, day, more = {}) => calAll(`${name}’s birthday`, day, sandboxAddDays(day, 1), { kind: 'birthday', calendar_id: 'birthdays', label: 'Birthdays', ...more });
function sandboxAddDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
const UNSYNCED = 'Not synced yet. This day is past what the calendars have sent.';

test('a typed birthday never makes an unsynced day look synced: the card', () => {
  const { sandbox } = newHub();
  const evs = [calTimed('Pest', '2026-12-24T14:30:00', '2026-12-24T15:15:00'), calBday('Ruby', '2026-12-28')];
  // the calendars were read up to the 26th; Ruby's birthday on the 28th was typed into Settings
  const win = { from: '2026-12-01', to: '2026-12-26' };
  const html = sandbox.agendaHtml(evs, '2026-12-24', '2026-12-24', 5, 2, win, undefined, CAL_NOW);
  const day = html.slice(html.indexOf('data-day="2026-12-28"') - 60);
  assert.match(day, /<div class="cal-day cal-row cal-day-unsynced" data-day="2026-12-28">/);
  assert.match(day, /data-eid="Ruby’s birthday"[^>]*><img class="cal-pic"[^>]*src="cal\/birthday\.webp"/, 'the cake still shows');
  assert.ok(day.includes(`<div class="cal-empty">${UNSYNCED}</div></div></div>`), 'with the note beside it');
  assert.doesNotMatch(day, /Nothing planned/);
  // never synced at all: today has a birthday and is still not called read
  const none = sandbox.agendaHtml([calBday('Ruby', '2026-12-24')], '2026-12-24', '2026-12-24', 5, 2, sandbox.emptyWindow('2026-12-24'), undefined, CAL_NOW);
  assert.match(none, /^<div class="card cal-day cal-today is-today cal-day-unsynced" data-day="2026-12-24">/);
  assert.match(none, /src="cal\/birthday\.webp"/);
  assert.ok(none.includes(`<div class="cal-empty">${UNSYNCED}</div></div>`));
  // inside the synced range the same birthday is an ordinary day with no note
  const fine = sandbox.agendaHtml(evs, '2026-12-24', '2026-12-24', 5, 2, { from: '2026-12-01', to: '2027-01-30' }, undefined, CAL_NOW);
  assert.doesNotMatch(fine, /cal-day-unsynced|Not synced/);
  // a birthday a calendar sent is something a calendar sent
  const sent = sandbox.agendaHtml([calAll('Ruby’s birthday', '2026-12-28', '2026-12-29')], '2026-12-24', '2026-12-24', 5, 2, win, undefined, CAL_NOW);
  assert.doesNotMatch(sent.slice(sent.indexOf('data-day="2026-12-28"') - 60), /cal-day-unsynced|Not synced/);
});

test('a typed birthday never makes an unsynced day look synced: the month, and what a screen reader is told', () => {
  const { sandbox } = newHub();
  const cell = (html, d) => html.match(new RegExp(`<div class="mg-day[^>]*data-date="${d}"[^>]*>.*?</div>`))[0];
  const evs = [calBday('Ruby', '2026-12-28'), calTimed('Pest', '2026-12-24T14:30:00', '2026-12-24T15:15:00')];
  const html = sandbox.monthHtml(2026, 12, evs, '2026-12-24', { from: '2026-12-01', to: '2026-12-26' }, { now: CAL_NOW, room: 860 });
  const b = cell(html, '2026-12-28');
  assert.match(b, /^<div class="mg-day mg-unsynced"/);
  assert.match(b, /aria-label="Monday, December 28, Ruby’s birthday, not synced"/);
  assert.match(b, /src="cal\/birthday\.webp"/);
  assert.match(b, /<span class="mg-unsynced-mark">not synced<\/span>/);
  // an empty day past the range says so too, and a day inside it does not
  assert.match(cell(html, '2026-12-29'), /class="mg-day mg-unsynced"[^>]*aria-label="Tuesday, December 29, not synced"/);
  assert.match(cell(html, '2026-12-25'), /class="mg-day"[^>]*aria-label="Friday, December 25"/);
  assert.doesNotMatch(cell(html, '2026-12-24'), /not synced/);
  // never synced: every day of the month is marked, the birthday's too
  const none = sandbox.monthHtml(2026, 12, evs, '2026-12-24', sandbox.emptyWindow('2026-12-24'), { now: CAL_NOW, room: 860 });
  assert.match(cell(none, '2026-12-28'), /mg-unsynced"[^>]*aria-label="[^"]*, not synced"/);
  assert.equal((none.match(/class="mg-unsynced-mark"/g) || []).length, 30, 'all of December but the day with something a calendar sent');
});

test('a typed birthday never makes an unsynced day look synced: the opened day, and "next on the calendar"', () => {
  const far = calTimed('Furnace', '2027-01-18T10:00:00', '2027-01-18T11:00:00');
  const h = calOpenPage([calBday('Ruby', '2026-12-28'), calBday('Ava', '2027-01-05'), far]);
  const pane = () => h.host.innerHTML.slice(h.host.innerHTML.indexOf('<aside'));
  vm.runInContext("calWin.window = { from: '2026-11-01', to: '2026-12-26' };", h.sandbox);
  h.tap(h.cell('2026-12-28'));
  assert.match(pane(), /<div class="cp-special" data-eid="Ruby’s birthday"[^>]*><img class="cal-pic"[^>]*src="cal\/birthday\.webp"/);
  assert.ok(pane().includes(`<div class="cp-none">${UNSYNCED}</div>`), 'the cake, and the note that the day was never read');
  assert.doesNotMatch(pane(), /Nothing planned|cp-next/);
  // an empty day inside the range: the next thing named is the next thing a calendar holds, not a typed birthday
  vm.runInContext("calWin.window = { from: '2026-11-01', to: '2027-12-31' };", h.sandbox);
  h.tap(h.cell('2026-12-30'));
  assert.match(pane(), /<div class="cp-next" data-date="2027-01-18"[^>]*><span>Next on the calendar<\/span><strong>Furnace<\/strong>/);
  // and inside the range the birthday's own day carries no note
  h.tap(h.cell('2026-12-28'));
  assert.doesNotMatch(pane(), /cp-none|Not synced/);
  // never synced: a birthday today
  const never = calOpenPage([calBday('Ruby', '2026-12-24')]);
  vm.runInContext("calWin.window = emptyWindow('2026-12-24');", never.sandbox);
  never.tap(never.cell('2026-12-24'));
  const p = never.host.innerHTML.slice(never.host.innerHTML.indexOf('<aside'));
  assert.match(p, /cp-special/);
  assert.ok(p.includes(`<div class="cp-none">${UNSYNCED}</div>`));
});

test('a failed refresh with only typed birthdays in hand has nothing a calendar sent', () => {
  const { sandbox } = newHub();
  const only = sandbox.failedCalWindow({ status: { ok: true }, events: [calBday('Ruby', '2026-12-28')], window: { from: '2026-12-01', to: '2026-12-26' } }, 'down', '2026-12-24');
  assert.equal(only.status.nothing_cached, true);
  const real = sandbox.failedCalWindow({ status: { ok: true }, events: [calBday('Ruby', '2026-12-28'), CAL_DAY[3]], window: {} }, 'down', '2026-12-24');
  assert.equal(real.status.nothing_cached, undefined);
});

test('month day pictures: a birthday is never the one left out, one holiday on two calendars counts once, the rest goes into the count', () => {
  const { sandbox } = newHub();
  const cell = (html, d) => html.match(new RegExp(`<div class="mg-day[^>]*data-date="${d}"[^>]*>.*?</div>`))[0];
  const pics = (html, d) => [...cell(html, d).matchAll(/src="cal\/(\w+)\.webp"/g)].map((m) => m[1]);
  const more = (html, d) => (html.match(new RegExp(`<span class="mg-more num" data-date="${d}"[^>]*>\\+(\\d+)<`)) || [])[1];
  const xmas = (id) => calAll('Christmas Day', '2026-12-25', '2026-12-26', { id, calendar_id: id });
  // a phone has room for two: Christmas from two calendars, then two birthdays
  const evs = [xmas('holidays-us'), xmas('family'), calBday('Ruby', '2026-12-25'), calBday('Ava', '2026-12-25')];
  const phone = sandbox.monthHtml(2026, 12, evs, '2026-12-24', undefined, { now: CAL_NOW, phone: true });
  assert.deepEqual(pics(phone, '2026-12-25'), ['birthday', 'birthday'], 'both people, and the holiday is the one counted');
  assert.equal(more(phone, '2026-12-25'), '1');
  assert.match(cell(phone, '2026-12-25'), /aria-label="Friday, December 25, Ruby’s birthday, Ava’s birthday, Christmas Day"/, 'named once each');
  // the wall has room for three
  const wall = sandbox.monthHtml(2026, 12, evs, '2026-12-24', undefined, { now: CAL_NOW, room: 860 });
  assert.deepEqual(pics(wall, '2026-12-25'), ['birthday', 'birthday', 'christmas']);
  assert.equal(more(wall, '2026-12-25'), undefined, 'one holiday twice is one picture: nothing is left over');
  // four different things on the wall: three show and the fourth is counted with that day's hidden events
  const four = [...evs, calBday('Milo', '2026-12-25')];
  const crowded = sandbox.monthHtml(2026, 12, four, '2026-12-24', undefined, { now: CAL_NOW, room: 860 });
  assert.deepEqual(pics(crowded, '2026-12-25'), ['birthday', 'birthday', 'birthday']);
  assert.equal(more(crowded, '2026-12-25'), '1');
  // the same birthday typed in and on a calendar under the same words is one cake
  const twice = [calBday('Ruby', '2026-12-25'), calAll('Ruby’s Birthday', '2026-12-25', '2026-12-26', { id: 'g1' })];
  assert.deepEqual(pics(sandbox.monthHtml(2026, 12, twice, '2026-12-24', undefined, { now: CAL_NOW, phone: true }), '2026-12-25'), ['birthday']);
});

test('the opened calendar is its own step: its repaint neither hides nor clears a failure of the home card', () => {
  const { sandbox } = newHub();
  const failed = () => JSON.parse(vm.runInContext('JSON.stringify([...renderFailed])', sandbox));
  vm.runInContext("hubData = { calendar: { status: { ok: true }, events: [] } }; openView = 'calendar'; calMinute = null;", sandbox);
  sandbox.renderCalendar = () => { throw new Error('card'); };
  sandbox.renderCalFull = () => {};
  sandbox.tickClock();
  assert.deepEqual(failed(), ['renderCalendar'], 'the opened page painting fine does not clear the card');
  sandbox.renderCalendar = () => {};
  sandbox.renderCalFull = () => { throw new Error('page'); };
  vm.runInContext('calMinute = null;', sandbox);
  sandbox.tickClock();
  assert.deepEqual(failed(), ['renderCalFull']);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(RENDER_STEPS.renderCalFull)', sandbox)), { label: 'Opened calendar', panel: false });
});

test('words on a calendar color are black or white, whichever reads: light on a dark color, page ink when it cannot be measured', () => {
  const { sandbox } = newHub();
  assert.equal(sandbox.calEvStyle({ color: '#F6BF26' }), '--evc:#F6BF26;--evi:#000000');   // Google "banana"
  assert.equal(sandbox.calEvStyle({ color: '#7BC8EE' }), '--evc:#7BC8EE;--evi:#000000');
  assert.equal(sandbox.calEvStyle({ color: '#1F3A93' }), '--evc:#1F3A93;--evi:#FFFFFF');   // navy
  assert.equal(sandbox.calEvStyle({ color: '#333' }), '--evc:#333;--evi:#FFFFFF');         // 3-digit form
  assert.equal(sandbox.calEvStyle({ color: 'red;background:url(x)' }), '--evc:transparent;--evi:var(--ink)', 'never invisible, never injected');
  assert.equal(sandbox.calEvStyle({ color: '#333', event_color: '#F6BF26' }), '--evc:#F6BF26;--evi:#000000', "the event's own color wins");
});

test('calMonthRoom: the height the weeks may take is measured off the page, and is 0 only when it cannot be', () => {
  const { sandbox } = newHub({ innerHeight: 1080, innerWidth: 1920 });
  const hostWith = (body) => ({ querySelector: (s) => (s === '.cal-body' ? body : null) });
  const body = (top, width, offsetWidth) => ({ offsetWidth, getBoundingClientRect: () => ({ top, width }) });
  assert.equal(sandbox.calMonthRoom(hostWith(body(130, 1872, 1872))), 1080 - 130 - 24 - 38);
  assert.equal(sandbox.calMonthRoom(hostWith(body(130, 3744, 1872))), Math.floor((1080 - 130) / 2) - 24 - 38, 'a zoomed page is measured in its own pixels');
  assert.equal(sandbox.calMonthRoom(hostWith(body(0, 1872, 1872))), 0, 'no layout yet');
  assert.equal(sandbox.calMonthRoom(hostWith(null)), 0);
  assert.equal(sandbox.calMonthRoom({}), 0);
  const phone = newHub({ mobile: true, innerHeight: 844, innerWidth: 390 });
  assert.equal(phone.sandbox.calMonthRoom(hostWith(body(130, 390, 390))), 0, 'a phone page scrolls: the default rows');
});

test('the opened month is laid out to the room it measured, and again when the window changes size', () => {
  const h = calOpenPage();
  const timers = captureTimers(h.sandbox);
  let asked = 0, room = 600;
  h.sandbox.calMonthRoom = () => { asked += 1; return room; };
  vm.runInContext('calState.mode = "month";', h.sandbox);
  h.host.calShown = '';
  const props = {};
  h.host.style = { setProperty: (k, v) => { props[k] = v; } };
  h.sandbox.renderCalFull();
  assert.ok(asked >= 1);
  assert.equal(props['--cal-room'], '638px', 'the room plus the row of weekday names');
  const lanes = () => [...h.host.innerHTML.matchAll(/class="mg-week" style="--lanes:(\d+)/g)].map((m) => Number(m[1]));
  const small = lanes();
  room = 1400;
  // a resize: nothing changed in the data, and the month is still drawn again to the new height
  let painted = 0;
  const real = h.sandbox.renderCalFull;
  h.sandbox.renderCalFull = () => { painted += 1; real(); };
  h.fire('resize', {});
  const t = nextTimer(timers, 150);
  assert.ok(t, 'the repaint waits for the resize to settle');
  t.done = true; t.fn();
  assert.equal(painted, 1);
  assert.ok(lanes().reduce((a, b) => a + b, 0) > small.reduce((a, b) => a + b, 0), 'more rows in a taller window');
  // with the calendar shut a resize leaves it alone
  vm.runInContext('openView = null;', h.sandbox);
  h.fire('resize', {});
  const t2 = nextTimer(timers, 150);
  t2.done = true; t2.fn();
  assert.equal(painted, 1);
});

test('calPaneCue: a day longer than the screen is marked until it has been read to the end, at paint and on every scroll', () => {
  const { sandbox } = newHub();
  const flags = {};
  const pane = { scrollHeight: 1000, clientHeight: 400, scrollTop: 0, classList: { toggle: (c, on) => { flags[c] = on; } } };
  sandbox.calPaneCue(pane);
  assert.equal(flags['is-long'], true);
  pane.scrollTop = 596;
  sandbox.calPaneCue(pane);
  assert.equal(flags['is-long'], false, 'read to the end');
  pane.scrollHeight = 400; pane.scrollTop = 0;
  sandbox.calPaneCue(pane);
  assert.equal(flags['is-long'], false, 'a short day never is');
  assert.doesNotThrow(() => sandbox.calPaneCue(null));
  // the opened day asks at paint and listens to its own scrolling
  const heard = [];
  const proto = Object.getPrototypeOf(new QueryNode('div', {}));
  const was = proto.addEventListener;
  proto.addEventListener = function listen(type, fn) { heard.push([this, type, fn]); };
  try {
    const h = calOpenPage();
    const seen = [];
    h.sandbox.calPaneCue = (p) => { seen.push(p); };
    h.tap(h.cell('2026-12-24'));
    const inner = h.host.querySelector('.cal-pane-in');
    assert.ok(seen.includes(inner), 'asked when the day was painted');
    const on = heard.find(([node, type]) => node === inner && type === 'scroll');
    assert.ok(on, 'and wired to the list');
    seen.length = 0;
    on[2]();
    assert.deepEqual(seen, [inner]);
  } finally { proto.addEventListener = was; }
});

test('the day list escapes the note, the title and the place, each on its own, even when the text arrives as entities', () => {
  // descToText turns &lt;img ...&gt; back into a real tag: without escaping after it, the note would run
  const coded = '&lt;img src=x onerror=alert(1)&gt;';
  const raw = '<img src=x onerror=alert(1)>';
  const esc = '&lt;img src=x onerror=alert(1)&gt;';
  const evs = [
    calTimed('note', '2026-12-24T09:00:00', '2026-12-24T10:00:00', { title: 'Note', description: coded }),
    calTimed('title', '2026-12-24T11:00:00', '2026-12-24T12:00:00', { title: raw }),
    calTimed('place', '2026-12-24T13:00:00', '2026-12-24T14:00:00', { title: 'Place', location: raw }),
    calAll('stay', '2026-12-24', '2026-12-27', { title: raw, location: raw, description: coded, label: raw }),
    calAll('cake', '2026-12-24', '2026-12-25', { title: raw, kind: 'birthday' }),
  ];
  const h = calOpenPage(evs);
  h.tap(h.cell('2026-12-24'));
  const pane = h.host.innerHTML.slice(h.host.innerHTML.indexOf('<aside'));
  const row = (id) => pane.match(new RegExp(`data-eid="${id}".*?</div>`))[0];
  assert.ok(row('note').includes(`<span class="cp-note">${esc}</span>`));
  assert.ok(row('title').includes(`<span class="cp-title">${esc}</span>`));
  assert.ok(row('place').includes(`<span class="cp-loc">${esc}</span>`));
  assert.ok(row('stay').includes(`<span class="cp-title">${esc}</span>`));
  assert.ok(row('stay').includes(`</i>${esc}</span><span class="cp-loc">${esc}</span><span class="cp-note">${esc}</span>`));
  assert.ok(row('cake').includes(`<span>${esc}</span>`));
  assert.equal((pane.match(/<img /g) || []).length, 1, "the only tag that draws a picture is the hub's own cake");
  assert.doesNotMatch(pane, /<img src=x/);
  // the card and the month show the title too
  const card = h.sandbox.agendaHtml(evs, '2026-12-24', '2026-12-24', 2, null, undefined, undefined, CAL_NOW);
  assert.equal((card.match(/<span class="cal-title">&lt;img src=x onerror=alert\(1\)&gt;/g) || []).length, 4, 'the timed row, the cake, and the stay on both days');
  assert.doesNotMatch(card + h.host.innerHTML, /<img src=x/);
  assert.match(h.host.innerHTML, /<span class="mg-ev-title">&lt;img src=x/);
  assert.match(h.host.innerHTML, /<span class="mg-bar-title">&lt;img src=x/);
});

/* Run `fn` with the screen in another time zone. */
function inZone(zone, fn) {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try { return fn(); } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
}

test('a screen in another time zone: the card and the month keep the house days and times, and "now" is the same instant', () => {
  // the house is at UTC-8; these screens are 17 and 8 hours away from it
  const evs = [
    calTimed('Late', '2026-12-24T23:30:00-08:00', '2026-12-25T00:30:00-08:00'),
    calTimed('School', '2026-12-24T09:30:00-08:00', '2026-12-24T15:00:00-08:00'),
    calAll('Fair', '2026-12-26', '2026-12-28'),
    calTimed('Supper', '2026-12-24T18:00:00-08:00', '2026-12-24T19:00:00-08:00'),
  ];
  const now = Date.parse('2026-12-24T22:00:00Z');   // 2pm in the house: school is on, the late show is ahead
  for (const zone of ['Asia/Tokyo', 'UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
    inZone(zone, () => {
      const { sandbox } = newHub();
      const card = sandbox.agendaHtml(evs, '2026-12-24', '2026-12-24', 4, null, undefined, undefined, now);
      const day = (d) => card.slice(card.indexOf(`data-day="${d}"`), card.indexOf(`data-day="${sandboxAddDays(d, 1)}"`) > 0 ? card.indexOf(`data-day="${sandboxAddDays(d, 1)}"`) : card.length);
      assert.match(card, /<span class="cal-daydate">Thu, Dec 24<\/span>/, zone);
      assert.match(day('2026-12-24'), /class="cal-ev is-now is-big" data-eid="School".*?until 3pm/, zone);
      assert.match(day('2026-12-24'), /class="cal-ev is-big" data-eid="Late"[^>]*>.*?<span class="cal-time num">11:30pm</, zone);
      assert.match(day('2026-12-25'), /<b class="cal-daynum num">25<\/b><span class="cal-dayname">Tomorrow<\/span>.*?data-eid="Late"[^>]*>.*?→ 12:30am/, zone);
      assert.match(day('2026-12-26'), /<span class="cal-dayname">Sat<\/span>.*?data-eid="Fair".*?Day 1 of 2/, zone);
      assert.doesNotMatch(day('2026-12-24'), /Fair/, zone);
      assert.match(day('2026-12-24'), /class="cal-ev is-big" data-eid="Supper"/, zone + ': four hours off still, wherever the screen is');
      assert.equal((card.match(/is-now/g) || []).length, 1, zone);
      const month = sandbox.monthHtml(2026, 12, evs, '2026-12-24', undefined, { now, room: 860 });
      assert.match(month, /class="mg-day mg-today"[^>]*data-date="2026-12-24"[^>]*aria-label="Thursday, December 24, today"/, zone);
      assert.match(month, /class="mg-ev is-now" data-eid="School" role="button" tabindex="0" style="grid-column:5 \/ 6;[^"]*"><span class="mg-dot"[^>]*><\/span><span class="mg-ev-time num">9:30am</, zone);
      assert.match(month, /class="mg-bar" data-eid="Late"[^>]*style="grid-column:5 \/ 7;/, zone + ': over midnight it is a bar from Thursday into Friday');
      assert.match(month, /class="mg-ev" data-eid="Supper"/, zone + ': not yet on');
      assert.equal((month.match(/is-now/g) || []).length, 1, zone);
      assert.match(month, /class="mg-bar mg-bar-contr" data-eid="Fair"[^>]*style="grid-column:7 \/ 8;/, zone);
      // an hour and a minute later school is over, everywhere at once
      const after = sandbox.monthHtml(2026, 12, evs, '2026-12-24', undefined, { now: Date.parse('2026-12-24T23:01:00Z'), room: 860 });
      assert.match(after, /class="mg-ev ended" data-eid="School"/, zone);
    });
  }
});

test('the days the clocks change: the card lists each day once, in order, and the month keeps seven days a week', () => {
  // US clocks go forward on 2027-03-14 and back on 2026-11-01; a screen in a zone with no such change sees the same
  for (const zone of ['America/Los_Angeles', 'UTC', 'Europe/London']) {
    inZone(zone, () => {
      const { sandbox } = newHub();
      for (const [change, y, mo] of [['2027-03-14', 2027, 3], ['2026-11-01', 2026, 11]]) {
        const before = sandboxAddDays(change, -1), after = sandboxAddDays(change, 1);
        const evs = [calTimed('Early', `${change}T01:30:00`, `${change}T03:30:00`), calTimed('Noon', `${change}T12:00:00`, `${change}T13:00:00`),
          calAll('Stay', before, sandboxAddDays(change, 2)), calTimed('Next', `${after}T09:00:00`, `${after}T10:00:00`)];
        const card = sandbox.agendaHtml(evs, before, before, 4, null, undefined, undefined, Date.parse(`${before}T12:00:00Z`));
        assert.deepEqual([...card.matchAll(/data-day="(\d{4}-\d\d-\d\d)"/g)].map((m) => m[1]), [before, change, after, sandboxAddDays(change, 2)], `${zone} ${change}`);
        const day = card.slice(card.indexOf(`data-day="${change}"`), card.indexOf(`data-day="${after}"`));
        assert.deepEqual([...day.matchAll(/data-eid="(\w+)"/g)].map((m) => m[1]), ['Early', 'Noon', 'Stay'], `${zone} ${change}`);
        assert.match(day, /<span class="cal-time num">1:30am<\/span>.*?<span class="cal-time num">12pm<\/span>.*?Day 2 of 3/, `${zone} ${change}`);
        assert.match(day, new RegExp(`<b class="cal-daynum num">${Number(change.slice(8))}</b><span class="cal-dayname">Tomorrow</span>`), `${zone} ${change}`);
        const month = sandbox.monthHtml(y, mo, evs, before, undefined, { now: Date.parse(`${before}T12:00:00Z`), room: 860 });
        const dates = [...month.matchAll(/class="mg-day[^"]*" style="grid-column:(\d)" data-date="(\d{4}-\d\d-\d\d)"/g)].map((m) => [Number(m[1]), m[2]]);
        assert.equal(dates.length % 7, 0);
        dates.forEach(([col, d], i) => {
          assert.equal(col, (i % 7) + 1, `${zone} ${d} sits in its own column`);
          if (i) assert.equal(d, sandboxAddDays(dates[i - 1][1], 1), `${zone}: ${d} follows the day before it, once`);
        });
        const at = dates.find(([, d]) => d === change)[0];
        assert.match(month, new RegExp(`class="mg-ev[^"]*" data-eid="Early"[^>]*style="grid-column:${at} / ${at + 1};`), `${zone} ${change}`);
        assert.match(month, new RegExp(`class="mg-day[^"]*"[^>]*data-date="${change}"[^>]*aria-label="Sunday, `), `${zone} ${change}`);
      }
    });
  }
});
