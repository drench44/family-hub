// Executable tests for theme.js — run with `node --test`.
//
// theme.js runs synchronously from <head> BEFORE any other script: it reads the
// persisted preferences (localStorage fh.theme/fh.accent/fh.cols, then a
// window.FH_THEME config default, then hardcoded grey/green/none) and stamps
// data-theme/data-accent/data-cols on <html>, and exposes setters (which
// persist) plus stamp-only appliers (which do NOT persist).
//
// Same no-dependency approach as hub-dom.test.mjs: this repo ships no
// package.json / node_modules, so theme.js (a classic <script>, no exports) is
// loaded into a vm sandbox holding a tiny fake `document.documentElement`
// (attribute bag) and a fake `window.localStorage`. Its window.* assignments
// surface on the sandbox's window; everything else stays in the IIFE closure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const staticDir = join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'src', 'family_hub', 'web', 'static');
const themeSrc = readFileSync(join(staticDir, 'theme.js'), 'utf8');

function makeRoot() {
  const attrs = {};
  return {
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
  };
}

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    _map: map,
  };
}

// Load theme.js fresh (mirrors a page reload) with the given pre-seeded storage
// and optional window.FH_THEME config default.
// `now` pins "today" for theme.js's own new Date() calls (the seasonal look is
// date-derived), so no assertion depends on the day the suite runs.
function loadTheme({ storage = {}, fhTheme, now, houseLooks, head } = {}) {
  const root = makeRoot();
  const localStorage = makeStorage(storage);
  const win = { localStorage };
  if (fhTheme !== undefined) win.FH_THEME = fhTheme;
  if (houseLooks !== undefined) win.FH_HOUSE_LOOKS = houseLooks;
  const document = { documentElement: root };
  if (head) {
    document.head = head;
    document.createElement = (tag) => ({ tag, id: '', textContent: '' });
  }
  const sandbox = { window: win, document, console: { ...console, warn: (...a) => (win.warned = (win.warned || []).concat(a.join(' '))) } };
  if (now) {
    sandbox.Date = class extends Date {
      constructor(...a) { if (a.length) super(...a); else super(now.getTime()); }
    };
  }
  vm.createContext(sandbox);
  vm.runInContext(themeSrc, sandbox);
  return { root, localStorage, win };
}

test('fresh device with no prefs stamps the hardcoded grey/green/none default', () => {
  const { root, localStorage } = loadTheme();
  assert.equal(root.getAttribute('data-theme'), 'grey');
  assert.equal(root.getAttribute('data-accent'), 'green');
  assert.equal(root.getAttribute('data-cols'), 'none');
  // the default is a fallback, NOT a stored choice — nothing was persisted
  assert.equal(localStorage.getItem('fh.theme'), null);
  assert.equal(localStorage.getItem('fh.accent'), null);
});

test('setAccent(violet) stamps data-accent and persists fh.accent', () => {
  const { root, localStorage, win } = loadTheme();
  win.setAccent('violet');
  assert.equal(root.getAttribute('data-accent'), 'violet');
  assert.equal(localStorage.getItem('fh.accent'), 'violet');
});

test('setTheme(light) stamps data-theme and persists fh.theme', () => {
  const { root, localStorage, win } = loadTheme();
  win.setTheme('light');
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(localStorage.getItem('fh.theme'), 'light');
});

test('all five theme modes are accepted, stamped, and persisted', () => {
  // The wall offers five modes; "dark" is the legacy blue-navy value (labelled
  // "Blue" in the UI), joined by soft/grey/black. Each must stamp + persist.
  for (const mode of ['light', 'soft', 'dark', 'grey', 'black']) {
    const { root, localStorage, win } = loadTheme();
    win.setTheme(mode);
    assert.equal(root.getAttribute('data-theme'), mode);
    assert.equal(localStorage.getItem('fh.theme'), mode);
  }
});

test('an invalid theme is rejected: no stamp, no persist', () => {
  // Guards the THEMES whitelist now that it has five entries.
  const { root, localStorage, win } = loadTheme();
  win.setTheme('rainbow');   // not one of the five
  assert.equal(root.getAttribute('data-theme'), 'grey');   // still the default
  assert.equal(localStorage.getItem('fh.theme'), null);
});

test('setColumns(wells) stamps data-cols and persists fh.cols', () => {
  // PT1: the accept path for columns (only the reject path was covered before).
  const { root, localStorage, win } = loadTheme();
  win.setColumns('wells');
  assert.equal(root.getAttribute('data-cols'), 'wells');
  assert.equal(localStorage.getItem('fh.cols'), 'wells');
});

test('setColumns(lines) stamps data-cols and persists fh.cols', () => {
  // Lines is the third, mockup-parity separation option (added on request).
  const { root, localStorage, win } = loadTheme();
  win.setColumns('lines');
  assert.equal(root.getAttribute('data-cols'), 'lines');
  assert.equal(localStorage.getItem('fh.cols'), 'lines');
});

test('an invalid value is rejected: no stamp, no persist', () => {
  const { root, localStorage, win } = loadTheme();
  win.setColumns('stripes');   // not one of none/wells/lines
  assert.equal(root.getAttribute('data-cols'), 'none');   // still the default
  assert.equal(localStorage.getItem('fh.cols'), null);
});

test('a reload reads a persisted choice back (violet survives)', () => {
  // second page load: fh.accent already saved on this device
  const { root } = loadTheme({ storage: { 'fh.accent': 'violet' } });
  assert.equal(root.getAttribute('data-accent'), 'violet');
});

test('stampAccent applies the look WITHOUT persisting (house-default path)', () => {
  const { root, localStorage, win } = loadTheme();
  win.stampAccent('green');
  assert.equal(root.getAttribute('data-accent'), 'green');   // look changed
  assert.equal(localStorage.getItem('fh.accent'), null);     // but NOT stored
});

test('stampColumns applies the look WITHOUT persisting (house-default path)', () => {
  // PT3: only stampAccent was covered; prove stampColumns stamps but never writes.
  const { root, localStorage, win } = loadTheme();
  win.stampColumns('wells');
  assert.equal(root.getAttribute('data-cols'), 'wells');   // look changed
  assert.equal(localStorage.getItem('fh.cols'), null);     // but NOT stored
});

test('stampTheme applies the look WITHOUT persisting (house-default path)', () => {
  // PT3: prove stampTheme stamps the mode but never writes fh.theme.
  const { root, localStorage, win } = loadTheme();
  win.stampTheme('light');
  assert.equal(root.getAttribute('data-theme'), 'light');   // look changed
  assert.equal(localStorage.getItem('fh.theme'), null);     // but NOT stored
});

test('window.FH_THEME is the fallback when no localStorage override exists', () => {
  const { root, localStorage } = loadTheme({ fhTheme: { mode: 'light', accent: 'amber', columns: 'wells' } });
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.getAttribute('data-accent'), 'amber');
  assert.equal(root.getAttribute('data-cols'), 'wells');
  // a config default is not a per-device choice — nothing persisted
  assert.equal(localStorage.getItem('fh.theme'), null);
});

test('a stored override beats the FH_THEME config default', () => {
  const { root } = loadTheme({
    storage: { 'fh.accent': 'violet' },
    fhTheme: { mode: 'light', accent: 'amber', columns: 'wells' },
  });
  assert.equal(root.getAttribute('data-accent'), 'violet');   // device choice wins
  assert.equal(root.getAttribute('data-theme'), 'light');     // config fills the rest
});

// ---- Layout choice (data-layout) ----
// data-layout is the per-device CHOICE: "auto" (the phone/wall split is decided
// by a pure-CSS width media query — no JS needed) or "desktop" (force the full
// wall at any width, the escape hatch for a TV that mis-reports a phone-narrow
// width). theme.js stamps ONLY this attribute; the CSS keys off it plus the
// media query. There is deliberately no JS-computed "mode" and no matchMedia —
// the layout must survive theme.js not running.

test('fresh device defaults to layout=auto and persists nothing', () => {
  const { root, localStorage } = loadTheme();
  assert.equal(root.getAttribute('data-layout'), 'auto');
  assert.equal(localStorage.getItem('fh.layout'), null);   // a default, not a choice
});

test('setLayout(desktop) stamps data-layout=desktop and persists (Firestick TV)', () => {
  // The driving case: a TV browser reports a phone-narrow width, so the CSS
  // media query would pick the phone shell. Forcing desktop suppresses it.
  const { root, localStorage, win } = loadTheme();
  win.setLayout('desktop');
  assert.equal(root.getAttribute('data-layout'), 'desktop');
  assert.equal(localStorage.getItem('fh.layout'), 'desktop');
});

test('setLayout(auto) hands control back to the width media query', () => {
  const { root, localStorage, win } = loadTheme({ storage: { 'fh.layout': 'desktop' } });
  assert.equal(root.getAttribute('data-layout'), 'desktop');   // started forced-desktop
  win.setLayout('auto');
  assert.equal(root.getAttribute('data-layout'), 'auto');
  assert.equal(localStorage.getItem('fh.layout'), 'auto');
});

test('an invalid layout is rejected: no stamp change, no persist', () => {
  // "mobile" is no longer a valid value (Auto/Desktop only); neither is garbage.
  const { root, localStorage, win } = loadTheme();
  win.setLayout('mobile');
  win.setLayout('sideways');
  assert.equal(root.getAttribute('data-layout'), 'auto');    // unchanged
  assert.equal(localStorage.getItem('fh.layout'), null);
});

test('a persisted fh.layout=desktop survives a reload (the Firestick keeps its choice)', () => {
  const { root } = loadTheme({ storage: { 'fh.layout': 'desktop' } });
  assert.equal(root.getAttribute('data-layout'), 'desktop');
});

test('window.FH_THEME.layout is the fallback when no localStorage override exists', () => {
  const { root, localStorage } = loadTheme({
    fhTheme: { mode: 'grey', accent: 'green', columns: 'none', layout: 'desktop' },
  });
  assert.equal(root.getAttribute('data-layout'), 'desktop');
  assert.equal(localStorage.getItem('fh.layout'), null);     // config default, not stored
});

test('a stored fh.layout beats the FH_THEME.layout config default', () => {
  const { root } = loadTheme({
    storage: { 'fh.layout': 'auto' },
    fhTheme: { layout: 'desktop' },
  });
  assert.equal(root.getAttribute('data-layout'), 'auto');   // device choice wins
});

test('stampLayout applies the choice WITHOUT persisting (house-default path)', () => {
  const { root, localStorage, win } = loadTheme();
  win.stampLayout('desktop');
  assert.equal(root.getAttribute('data-layout'), 'desktop');
  assert.equal(localStorage.getItem('fh.layout'), null);     // but NOT stored
});

// ---- Idle auto-return choice (data-idle-return) ----
// A per-device toggle: "on" (default — the shared wall drifts back to the home
// dashboard after an idle timeout) vs "off" (a personal phone / TV stays on the
// page you opened). Behavioral only (hub.js's armIdle reads the attribute), but
// managed exactly like the other device prefs so it persists + has a house
// default. Default ON so the wall keeps its existing behavior untouched.
test('fresh device defaults to idle-return=on and persists nothing', () => {
  const { root, localStorage } = loadTheme();
  assert.equal(root.getAttribute('data-idle-return'), 'on');
  assert.equal(localStorage.getItem('fh.idleReturn'), null);   // a default, not a choice
});

test('setIdleReturn(off) stamps data-idle-return=off and persists (personal device)', () => {
  const { root, localStorage, win } = loadTheme();
  win.setIdleReturn('off');
  assert.equal(root.getAttribute('data-idle-return'), 'off');
  assert.equal(localStorage.getItem('fh.idleReturn'), 'off');
});

test('setIdleReturn(on) restores auto-return', () => {
  const { root, localStorage, win } = loadTheme({ storage: { 'fh.idleReturn': 'off' } });
  assert.equal(root.getAttribute('data-idle-return'), 'off');   // started opted-out
  win.setIdleReturn('on');
  assert.equal(root.getAttribute('data-idle-return'), 'on');
  assert.equal(localStorage.getItem('fh.idleReturn'), 'on');
});

test('an invalid idle-return value is rejected: no stamp change, no persist', () => {
  const { root, localStorage, win } = loadTheme();
  win.setIdleReturn('sometimes');
  win.setIdleReturn('');
  assert.equal(root.getAttribute('data-idle-return'), 'on');    // unchanged
  assert.equal(localStorage.getItem('fh.idleReturn'), null);
});

test('a persisted fh.idleReturn=off survives a reload', () => {
  const { root } = loadTheme({ storage: { 'fh.idleReturn': 'off' } });
  assert.equal(root.getAttribute('data-idle-return'), 'off');
});

test('window.FH_THEME.idleReturn is the fallback when no localStorage override exists', () => {
  const { root, localStorage } = loadTheme({ fhTheme: { idleReturn: 'off' } });
  assert.equal(root.getAttribute('data-idle-return'), 'off');
  assert.equal(localStorage.getItem('fh.idleReturn'), null);     // config default, not stored
});

test('a stored fh.idleReturn beats the FH_THEME.idleReturn config default', () => {
  const { root } = loadTheme({
    storage: { 'fh.idleReturn': 'on' },
    fhTheme: { idleReturn: 'off' },
  });
  assert.equal(root.getAttribute('data-idle-return'), 'on');     // device choice wins
});

test('stampIdleReturn applies the choice WITHOUT persisting (house-default path)', () => {
  const { root, localStorage, win } = loadTheme();
  win.stampIdleReturn('off');
  assert.equal(root.getAttribute('data-idle-return'), 'off');
  assert.equal(localStorage.getItem('fh.idleReturn'), null);     // but NOT stored
});

// ---------------------------------------------------------------- seasonal looks
// data-season (on|off) is the per-device choice; data-look is DERIVED from it
// and the date through theme.js's SEASONS registry. Dates are built from local
// components (new Date(y, m, d)) so these hold under TZ=UTC as well.
const day = (m, d) => new Date(2026, m - 1, d, 12, 0, 0);

test('fresh device: seasonal looks default off, paint nothing, persist nothing', () => {
  const { root, localStorage } = loadTheme();
  assert.equal(root.getAttribute('data-season'), 'off');
  assert.equal(root.getAttribute('data-look'), 'none');
  assert.equal(localStorage.getItem('fh.season'), null);
});

test('setSeason(on) persists and paints the season\'s default look inside its window', () => {
  const { root, localStorage, win } = loadTheme();
  win.setSeason('on');
  assert.equal(localStorage.getItem('fh.season'), 'on');
  assert.equal(win.refreshLook(day(9, 15)), 'fall-aspen-grove');
  assert.equal(root.getAttribute('data-look'), 'fall-aspen-grove');
});

// The calendar has a season for every day now. A gap (a season taken out, or a
// house with its own shorter list) must still paint plainly.
const noSummer = (win) => {
  for (const id of ['july', 'summer']) win.FH_SEASONS.splice(win.FH_SEASONS.findIndex((s) => s.id === id), 1);
};

test('every day of the year has a look', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  for (const year of [2027, 2028]) {
    for (let d = new Date(year, 0, 1, 12); d.getFullYear() === year; d.setDate(d.getDate() + 1)) {
      assert.notEqual(win.refreshLook(d), 'none', d.toDateString());
    }
  }
});

test('outside every season window the look is none even with seasons on', () => {
  const { root, win } = loadTheme({ storage: { 'fh.season': 'on' } });
  noSummer(win);
  win.refreshLook(day(6, 1));
  assert.equal(root.getAttribute('data-look'), 'none');
  win.refreshLook(day(7, 4));
  assert.equal(root.getAttribute('data-look'), 'none');
});

test('windows are inclusive at both ends, and each season hands over to the next', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  assert.equal(win.refreshLook(new Date(2027, 7, 31, 23, 59, 59)), 'summer-lake-dock');
  assert.equal(win.refreshLook(day(9, 1)), 'fall-aspen-grove');
  assert.equal(win.refreshLook(day(11, 1)), 'thanksgiving-harvest-table');
  assert.equal(win.refreshLook(day(11, 30)), 'thanksgiving-harvest-table');
  assert.equal(win.refreshLook(day(12, 1)), 'christmas-santa-moon', 'Thanksgiving hands over to Christmas');
  assert.equal(win.refreshLook(day(12, 26)), 'christmas-santa-moon');
  assert.equal(win.refreshLook(day(12, 27)), 'newyear-mountain-village', 'Christmas hands over to New Year\'s');
  assert.equal(win.refreshLook(day(12, 31)), 'newyear-mountain-village');
  assert.equal(win.refreshLook(new Date(2027, 0, 1, 0, 0, 1)), 'newyear-mountain-village', 'it carries across midnight');
  assert.equal(win.refreshLook(new Date(2027, 0, 2, 23, 59, 0)), 'newyear-mountain-village');
  assert.equal(win.refreshLook(new Date(2027, 0, 3, 0, 0, 0)), 'winter-moonlit-forest', 'New Year\'s hands over to winter');
  assert.equal(win.refreshLook(new Date(2027, 1, 13, 23, 59, 59)), 'winter-moonlit-forest');
  assert.equal(win.refreshLook(new Date(2027, 1, 14, 0, 0, 0)), 'valentine-pink-lake', 'Valentine\'s Day has the one day');
  assert.equal(win.refreshLook(new Date(2027, 1, 14, 23, 59, 59)), 'valentine-pink-lake');
  assert.equal(win.refreshLook(new Date(2027, 1, 15, 0, 0, 0)), 'winter-moonlit-forest', 'and winter comes back');
  assert.equal(win.refreshLook(new Date(2027, 1, 28, 23, 59, 0)), 'winter-moonlit-forest');
  assert.equal(win.refreshLook(new Date(2028, 1, 29, 12, 0, 0)), 'winter-moonlit-forest', 'a leap day too');
  assert.equal(win.refreshLook(new Date(2027, 2, 1, 0, 0, 0)), 'spring-blossom-lane', 'winter hands over to spring');
  assert.equal(win.refreshLook(new Date(2027, 2, 24, 23, 59, 59)), 'spring-blossom-lane');
  assert.equal(win.refreshLook(new Date(2027, 2, 25, 0, 0, 0)), 'easter-bunny-garden', 'Easter 2027 is March 28, from the Thursday');
  assert.equal(win.refreshLook(new Date(2027, 2, 28, 23, 59, 59)), 'easter-bunny-garden');
  assert.equal(win.refreshLook(new Date(2027, 2, 29, 0, 0, 0)), 'spring-blossom-lane', 'and spring comes back');
  assert.equal(win.refreshLook(new Date(2028, 2, 28, 12, 0, 0)), 'spring-blossom-lane', 'the next year it moves');
  assert.equal(win.refreshLook(new Date(2028, 3, 16, 12, 0, 0)), 'easter-bunny-garden');
  assert.equal(win.refreshLook(new Date(2027, 4, 31, 23, 59, 59)), 'spring-blossom-lane');
  assert.equal(win.refreshLook(new Date(2027, 5, 1, 0, 0, 0)), 'summer-lake-dock', 'spring hands over to summer');
  assert.equal(win.refreshLook(new Date(2027, 5, 30, 23, 59, 59)), 'summer-lake-dock');
  assert.equal(win.refreshLook(new Date(2027, 6, 1, 0, 0, 0)), 'july-lake-fireworks', 'the Fourth has five days');
  assert.equal(win.refreshLook(new Date(2027, 6, 5, 23, 59, 59)), 'july-lake-fireworks');
  assert.equal(win.refreshLook(new Date(2027, 6, 6, 0, 0, 0)), 'summer-lake-dock', 'and summer comes back');
});

test('setSeason(off) takes the look down immediately', () => {
  const { root, win } = loadTheme({ storage: { 'fh.season': 'on' } });
  win.refreshLook(day(9, 1));
  win.setSeason('off');
  assert.equal(root.getAttribute('data-look'), 'none');
});

test('setSeasonLook stores the favourite for ITS season and turns seasons on', () => {
  const { root, localStorage, win } = loadTheme();
  win.setSeasonLook('fall-maple-sky');
  assert.equal(localStorage.getItem('fh.look.fall'), 'fall-maple-sky');
  assert.equal(localStorage.getItem('fh.season'), 'on');
  assert.equal(root.getAttribute('data-season'), 'on');
  assert.equal(win.refreshLook(day(9, 20)), 'fall-maple-sky');
  assert.equal(win.seasonLook('fall'), 'fall-maple-sky');
});

test('a stored favourite survives a reload', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on', 'fh.look.fall': 'fall-aspen-grove' } });
  assert.equal(win.refreshLook(day(9, 30)), 'fall-aspen-grove');
});

test('an unknown stored favourite falls back to the season\'s default look', () => {
  // e.g. a look renamed or removed in a later release
  const { win } = loadTheme({ storage: { 'fh.season': 'on', 'fh.look.fall': 'fall-gone' } });
  assert.equal(win.refreshLook(day(9, 5)), 'fall-aspen-grove');
});

test('invalid season values and unknown look ids are rejected: no stamp, no persist', () => {
  const { root, localStorage, win } = loadTheme();
  win.setSeason('sometimes');
  assert.equal(root.getAttribute('data-season'), 'off');
  assert.equal(localStorage.getItem('fh.season'), null);
  win.setSeasonLook('winter-nope');
  assert.equal(root.getAttribute('data-season'), 'off');
  assert.equal(localStorage._map.size, 0, 'nothing written for an unknown look');
});

test('FH_THEME.season is the house fallback; a stored choice beats it; stampSeason never persists', () => {
  const house = loadTheme({ fhTheme: { season: 'on' } });
  assert.equal(house.root.getAttribute('data-season'), 'on');
  assert.equal(house.localStorage.getItem('fh.season'), null);

  const mine = loadTheme({ storage: { 'fh.season': 'off' }, fhTheme: { season: 'on' } });
  assert.equal(mine.root.getAttribute('data-season'), 'off');

  const fresh = loadTheme();
  fresh.win.stampSeason('on');
  assert.equal(fresh.root.getAttribute('data-season'), 'on');
  assert.equal(fresh.localStorage.getItem('fh.season'), null, 'house path must not persist');
  fresh.win.stampSeason('bogus');
  assert.equal(fresh.root.getAttribute('data-season'), 'on', 'invalid house value ignored');
});

test('a window may wrap the new year, and the FIRST matching season wins', () => {
  // Pins the two rules the registry comment promises future seasons: a
  // Dec->Feb window works, and a short holiday listed before its broad
  // season takes precedence inside it.
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  win.FH_SEASONS.splice(win.FH_SEASONS.findIndex((s) => s.id === 'winter'), 1);
  win.FH_SEASONS.push({ id: 'winter', name: 'Winter', from: [12, 1], to: [2, 28],
    looks: [{ id: 'winter-snow', name: 'Snow' }] });
  win.FH_SEASONS.unshift({ id: 'harvest', name: 'Harvest', from: [9, 20], to: [9, 27],
    looks: [{ id: 'harvest-table', name: 'Table' }] });
  assert.equal(win.refreshLook(day(12, 25)), 'christmas-santa-moon',
    'Christmas is listed before a later winter, so it keeps December');
  assert.equal(win.refreshLook(day(1, 10)), 'winter-snow');
  assert.equal(win.refreshLook(day(3, 1)), 'spring-blossom-lane', 'the wrapped window is over');
  assert.equal(win.refreshLook(day(9, 25)), 'harvest-table');
  assert.equal(win.refreshLook(day(9, 19)), 'fall-aspen-grove');
  assert.equal(win.activeSeason(day(9, 25)), 'harvest');
});

test('a look kept on after it moved to another season stays on, and a retired one hands back to the calendar', () => {
  const kept = loadTheme({ storage: { 'fh.season': 'on', 'fh.lookPin': 'fall-wheat-stacks' } });
  assert.equal(kept.win.refreshLook(day(1, 10)), 'thanksgiving-wheat-stacks');
  assert.equal(kept.win.pinnedLook(), 'thanksgiving-wheat-stacks');
  const gone = loadTheme({ storage: { 'fh.season': 'on', 'fh.lookPin': 'fall-golden-light', 'fh.look.fall': 'fall-golden-light' } });
  assert.equal(gone.win.pinnedLook(), null);
  assert.equal(gone.win.refreshLook(day(9, 15)), 'fall-aspen-grove');
});

test('Halloween owns October and Thanksgiving owns November from inside fall', () => {
  // The registry comment's rule, now with real seasons: Halloween is listed
  // BEFORE fall and its window sits inside fall's, so October paints
  // Halloween and the days on either side paint fall.
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  assert.equal(win.activeSeason(day(9, 30)), 'fall');
  assert.equal(win.activeSeason(day(10, 1)), 'halloween');
  assert.equal(win.activeSeason(day(10, 31)), 'halloween');
  assert.equal(win.activeSeason(day(11, 1)), 'thanksgiving');
  assert.equal(win.activeSeason(day(11, 30)), 'thanksgiving');
  assert.equal(win.refreshLook(day(10, 15)), 'halloween-pumpkin-porch',
    'the marked default is what a fresh device paints all October');
  assert.equal(win.refreshLook(day(11, 15)), 'thanksgiving-harvest-table');
  assert.equal(win.refreshLook(day(9, 15)), 'fall-aspen-grove', 'fall keeps September');
  const ids = win.FH_SEASONS.map((season) => season.id);
  assert.ok(ids.indexOf('thanksgiving') < ids.indexOf('fall'),
    'Thanksgiving sits inside fall, so it is listed first');
  assert.ok(ids.indexOf('halloween') < ids.indexOf('fall'),
    'a short holiday must be listed before the season it sits inside');
});

test('a season inside another season is always listed first', () => {
  // The rule the registry comment promises, checked against whatever is
  // actually registered rather than against today's two: the first matching
  // window wins, so a holiday inside a broad season must come before it or
  // it can never paint. Thanksgiving inside fall is next.
  const { win } = loadTheme();
  // 2035 and 2038 are near the earliest and latest Easter can be
  for (const year of [2027, 2035, 2038]) {
    const span = (s) => {
      const s2 = win.seasonWindow(s, new Date(year, 0, 1));
      const from = s2.from[0] * 100 + s2.from[1];
      const to = s2.to[0] * 100 + s2.to[1];
      return { from, to, wraps: to < from };
    };
    const seasons = win.FH_SEASONS.map((s2, i) => ({ s2, i })).filter(({ s2 }) => !s2.birthday).map(({ s2, i }) => ({ id: s2.id, i, ...span(s2) }));
    for (const a of seasons) {
      for (const b of seasons) {
        if (a === b || a.wraps || b.wraps) continue;
        const aInsideB = a.from >= b.from && a.to <= b.to;
        if (aInsideB) {
          assert.ok(a.i < b.i,
            `${a.id}'s window sits inside ${b.id}'s, so it must be listed first or it never paints`);
        }
      }
    }
  }
});

test('the season registry is well formed', () => {
  const { win } = loadTheme();
  const ids = new Set();
  assert.ok(win.FH_SEASONS.length >= 1);
  for (const s of win.FH_SEASONS) {
    assert.match(s.id, /^[a-z]+$/);
    const dates = s.birthday ? null : win.seasonWindow(s, new Date(2027, 0, 1));   // a birthday has none
    for (const [m, d] of dates ? [dates.from, dates.to] : []) {
      assert.ok(m >= 1 && m <= 12 && d >= 1 && d <= 31, `${s.id} has a real date`);
    }
    assert.ok(s.looks.length >= 1, `${s.id} has at least one look`);
    // test_static.py's _look_ids() finds look ids as the hyphenated ids in the
    // registry; a look id without a hyphen would drop out of its CSS guards
    for (const l of s.looks) assert.match(l.id, /^[a-z]+-[a-z0-9-]+$/);
    for (const l of s.looks) {
      assert.ok(l.id.startsWith(s.id + '-'), `${l.id} is prefixed by its season`);
      assert.ok(!ids.has(l.id), `${l.id} is unique`);
      ids.add(l.id);
      assert.ok(l.name && l.blurb, `${l.id} has a name and a blurb for its tile`);
    }
  }
});

test('a look pick repaints NOW even when storage refuses the write (kiosk WebView)', () => {
  // a NON-default look: with the default, a lost write would fall back to the
  // same answer and this test would pass without the in-memory fix
  const { root, win, localStorage } = loadTheme({ storage: { 'fh.season': 'on' } });
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  win.setSeasonLook('fall-maple-sky');
  assert.equal(win.refreshLook(day(9, 2)), 'fall-maple-sky', 'held in memory for this session');
  assert.equal(root.getAttribute('data-look'), 'fall-maple-sky');
  assert.equal(win.seasonLook('fall'), 'fall-maple-sky', 'the tile marks what paints');
});

test('seasonChoiceMade: false until someone on this device picks, then true', () => {
  const { win, localStorage } = loadTheme();
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(win.seasonChoiceMade(), false);
  win.setSeason('on');
  assert.equal(win.seasonChoiceMade(), true, 'remembered even though storage refused the write');
  const other = loadTheme();
  other.win.setSeasonLook('fall-misty-road');
  assert.equal(other.win.seasonChoiceMade(), true);
  const house = loadTheme();
  house.win.stampSeason('on');
  assert.equal(house.win.seasonChoiceMade(), false, 'a house default is not a choice');
});

test('Easter is worked out for every year, across a month end too', () => {
  const { win } = loadTheme();
  const easter = win.FH_SEASONS.find((s) => s.id === 'easter');
  const plain = (y, m = 0, d = 1) => JSON.parse(JSON.stringify(win.seasonWindow(easter, new Date(y, m, d))));
  // published Easter Sundays: the earliest and latest there can be, and years around a century
  for (const [y, m, d] of [[2024, 3, 31], [2025, 4, 20], [2026, 4, 5], [2027, 3, 28], [2028, 4, 16], [2029, 4, 1],
    [2030, 4, 21], [2035, 3, 25], [2038, 4, 25], [2049, 4, 18], [2076, 4, 19], [2100, 3, 28], [1818, 3, 22]]) {
    assert.deepEqual(plain(y).to, [m, d], `${y}`);
  }
  assert.deepEqual(plain(2029), { from: [3, 29], to: [4, 1] }, 'the Thursday can be in March');
  assert.deepEqual(plain(2027, 2, 28).to, [3, 28], 'on the day it is still this one');
  assert.deepEqual(plain(2027, 2, 29).to, [4, 16], 'the day after, next year\'s');
  assert.equal(win.nextSeason(day(3, 5)).id, 'easter');
  assert.equal(win.nextSeason(new Date(2027, 2, 29)).id, 'summer', 'next year\'s Easter is a year away, not two weeks');
  assert.equal(win.nextSeason(new Date(2027, 11, 28)).id, 'winter', 'across the new year');
  const spring = win.FH_SEASONS.find((s) => s.id === 'spring');
  assert.deepEqual(JSON.parse(JSON.stringify(win.seasonWindow(spring, new Date(2027, 7, 1)))).from, [3, 1]);
});

test('nextSeason names the season that opens soonest, wrapping the year', () => {
  const { win } = loadTheme();
  assert.equal(win.nextSeason(day(1, 15)).id, 'valentine');
  assert.equal(win.nextSeason(day(2, 15)).id, 'spring');
  assert.equal(win.nextSeason(day(6, 1)).id, 'july');
  assert.equal(win.nextSeason(day(7, 4)).id, 'fall');
  assert.equal(win.nextSeason(day(12, 20)).id, 'newyear');
  assert.equal(win.nextSeason(day(12, 28)).id, 'winter');
  win.FH_SEASONS.push({ id: 'snowy', name: 'Snowy', from: [12, 1], to: [2, 28], looks: [{ id: 'winter-snow', name: 'Snow' }] });
  assert.equal(win.nextSeason(day(11, 30)).id, 'christmas', 'on a tie the season listed first opens');
  assert.equal(win.nextSeason(day(5, 1)).id, 'summer');
});

test('picking a look saves "on" as this device\'s own choice, even under a house "on"', () => {
  // a house default stamps "on" without persisting; a later house "off" must
  // not undo a look the family deliberately picked on this device
  const { localStorage, win } = loadTheme({ fhTheme: { season: 'on' } });
  assert.equal(localStorage.getItem('fh.season'), null);
  win.setSeasonLook('fall-maple-sky');
  assert.equal(localStorage.getItem('fh.season'), 'on');
});

// ---- every setter repaints on the spot (no refreshLook call from the test) ----
// Without these, deleting refreshLook() from a setter would leave a tap doing
// nothing visible until midnight and every other test green.
test('setSeason(on) repaints immediately in season, and stays none out of season', () => {
  const inFall = loadTheme({ now: day(9, 15) });
  inFall.win.setSeason('on');
  assert.equal(inFall.root.getAttribute('data-look'), 'fall-aspen-grove');
  const inJuly = loadTheme({ now: day(7, 4) });
  noSummer(inJuly.win);
  inJuly.win.setSeason('on');
  assert.equal(inJuly.root.getAttribute('data-look'), 'none');
});

test('setSeasonLook repaints immediately with the picked look', () => {
  const { root, win } = loadTheme({ now: day(9, 15) });
  win.setSeasonLook('fall-maple-sky');
  assert.equal(root.getAttribute('data-look'), 'fall-maple-sky');
  win.setSeasonLook('fall-aspen-grove');
  assert.equal(root.getAttribute('data-look'), 'fall-aspen-grove');
});

test('the house stampSeason repaints immediately too (applyHouseTheme runs after first paint)', () => {
  const { root, win } = loadTheme({ now: day(9, 15) });
  assert.equal(root.getAttribute('data-look'), 'none');
  win.stampSeason('on');
  assert.equal(root.getAttribute('data-look'), 'fall-aspen-grove');
});

test('first paint derives the look from a stored "on" and today', () => {
  const { root } = loadTheme({ storage: { 'fh.season': 'on', 'fh.look.fall': 'fall-maple-sky' }, now: day(9, 1) });
  assert.equal(root.getAttribute('data-look'), 'fall-maple-sky');
});

test('refreshLook with a missing or invalid date falls back to now', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on' }, now: day(9, 15) });
  assert.equal(win.refreshLook(new Date('garbage')), 'fall-aspen-grove');
  assert.equal(win.refreshLook(), 'fall-aspen-grove');
  assert.equal(win.refreshLook('2026-01-01'), 'fall-aspen-grove', 'a string is not a Date');
});

test('a birthday takes the look for that day only, and gives it back at midnight', () => {
  const { win, root } = loadTheme({ storage: { 'fh.season': 'on' } });
  const at = (y, m, d, h = 12) => win.refreshLook(new Date(y, m - 1, d, h));
  const usual = at(2026, 10, 5);
  win.setBirthday('2026-10-05');
  assert.equal(at(2026, 10, 5, 0), 'birthday-confetti-table');
  assert.equal(at(2026, 10, 5, 23), 'birthday-confetti-table');
  assert.equal(win.activeSeason(new Date(2026, 9, 5)), 'birthday');
  assert.equal(at(2026, 10, 6, 0), usual, 'over at midnight, even if nobody clears it');
  assert.equal(at(2026, 10, 4), usual);
  assert.equal(at(2027, 10, 5), usual, 'the same date in another year is another birthday');
  win.setBirthday('');
  assert.equal(at(2026, 10, 5), usual);
  assert.notEqual(win.nextSeason(new Date(2026, 5, 1)).id, 'birthday', 'it has no start to announce');
  // and it repaints by itself: no poll or midnight may be near
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  win.refreshLook(d);
  win.setBirthday(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
  assert.equal(root.getAttribute('data-look'), 'birthday-confetti-table');
  win.setBirthday('');
  assert.notEqual(root.getAttribute('data-look'), 'birthday-confetti-table');
});

test('a birthday never overrules looks switched off or a look somebody keeps', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  const noon = new Date(2026, 9, 5, 12);
  win.setBirthday('2026-10-05');
  win.setSeasonLook('fall-aspen-grove');
  assert.equal(win.refreshLook(noon), 'fall-aspen-grove');
  win.followCalendar();
  assert.equal(win.refreshLook(noon), 'birthday-confetti-table');
  win.setSeason('off');
  assert.equal(win.refreshLook(noon), 'none');
});

test('each season marks exactly one default look', () => {
  const { win } = loadTheme();
  for (const s of win.FH_SEASONS) {
    assert.equal(s.looks.filter((l) => l.default).length, 1, `${s.id} marks exactly one default`);
  }
});

test('the default flag, not list order, picks the look a fresh device gets', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on' } });
  win.FH_SEASONS.unshift({ id: 'spring', name: 'Spring', from: [3, 1], to: [5, 31], looks: [
    { id: 'spring-a', name: 'A', blurb: 'a', credit: 'x' },
    { id: 'spring-b', name: 'B', blurb: 'b', credit: 'y', default: true },
  ] });
  assert.equal(win.refreshLook(day(4, 10)), 'spring-b');
  win.FH_SEASONS[0].looks[1].default = false;
  assert.equal(win.refreshLook(day(4, 11)), 'spring-a', 'no default marked: the first look');
});

// ---- the house default before first paint (audit) ----
// Nothing injects window.FH_THEME before theme.js runs; the house default
// only arrived with the first /api/hub, so a fresh device painted the
// hardcoded grey first and then flashed to the house theme. theme.js now
// keeps the last house default hub.js handed it (rememberHouseTheme) under
// its own key and paints from that at startup; the next poll corrects it.

test('rememberHouseTheme caches the house default under fh.house, and a reload paints from it', () => {
  const first = loadTheme();
  first.win.rememberHouseTheme({ mode: 'dark', accent: 'amber', columns: 'wells', season: 'on' });
  const cached = first.localStorage.getItem('fh.house');
  assert.ok(cached, 'the house default was cached');
  // the cache is NOT a device choice: the per-device keys stay empty
  assert.equal(first.localStorage.getItem('fh.theme'), null);
  assert.equal(first.localStorage.getItem('fh.season'), null);

  const { root } = loadTheme({ storage: { 'fh.house': cached } });
  assert.equal(root.getAttribute('data-theme'), 'dark', 'first paint uses the cached house theme');
  assert.equal(root.getAttribute('data-accent'), 'amber');
  assert.equal(root.getAttribute('data-cols'), 'wells');
  assert.equal(root.getAttribute('data-season'), 'on');
});

test('a device choice still beats the cached house default', () => {
  const { root } = loadTheme({ storage: {
    'fh.theme': 'light', 'fh.house': JSON.stringify({ mode: 'dark', accent: 'amber' }),
  } });
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.getAttribute('data-accent'), 'amber', 'the cache fills what the device left open');
});

test('a corrupt or invalid cached house default falls back to the hardcoded default', () => {
  assert.equal(loadTheme({ storage: { 'fh.house': '{not json' } }).root.getAttribute('data-theme'), 'grey');
  assert.equal(loadTheme({ storage: { 'fh.house': '"dark"' } }).root.getAttribute('data-theme'), 'grey');
  assert.equal(loadTheme({ storage: { 'fh.house': JSON.stringify({ mode: 'neon' }) } })
    .root.getAttribute('data-theme'), 'grey');
});

test('storage that throws never breaks first paint or rememberHouseTheme', () => {
  const root = makeRoot();
  const boom = () => { throw new Error('storage blocked'); };
  const win = { localStorage: { getItem: boom, setItem: boom } };
  const sandbox = { window: win, document: { documentElement: root }, console: { warn() {} } };
  vm.createContext(sandbox);
  vm.runInContext(themeSrc, sandbox);
  assert.equal(root.getAttribute('data-theme'), 'grey');
  assert.doesNotThrow(() => win.rememberHouseTheme({ mode: 'dark' }));
});

// ---- looks are not locked to their dates (a tapped look is pinned) ----

test('a tapped look paints every day of the year, out of its season too', () => {
  const { root, localStorage, win } = loadTheme();
  win.setSeasonLook('halloween-moonrise');
  assert.equal(localStorage.getItem('fh.lookPin'), 'halloween-moonrise');
  assert.equal(localStorage.getItem('fh.look.halloween'), 'halloween-moonrise', 'it is also the season favourite');
  for (const d of [day(1, 15), day(7, 4), day(9, 15), day(10, 15), day(12, 25)]) {
    assert.equal(win.refreshLook(d), 'halloween-moonrise');
  }
  assert.equal(root.getAttribute('data-look'), 'halloween-moonrise');
  assert.equal(win.pinnedLook(), 'halloween-moonrise');
});

test('a pin survives a reload, and Off still takes it down without forgetting it', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on', 'fh.lookPin': 'fall-misty-road' } });
  assert.equal(win.refreshLook(day(3, 3)), 'fall-misty-road');
  win.setSeason('off');
  assert.equal(win.refreshLook(day(3, 3)), 'none');
  win.setSeason('on');
  assert.equal(win.refreshLook(day(3, 3)), 'fall-misty-road', 'On brings the pinned look back');
});

test('followCalendar drops the pin and goes back to the dates', () => {
  const { root, localStorage, win } = loadTheme({ storage: { 'fh.season': 'off', 'fh.lookPin': 'halloween-moonrise' } });
  win.followCalendar();
  assert.equal(localStorage.getItem('fh.lookPin'), null);
  assert.equal(localStorage.getItem('fh.season'), 'on');
  assert.equal(root.getAttribute('data-season'), 'on');
  assert.equal(win.pinnedLook(), null);
  assert.equal(win.refreshLook(day(7, 4)), 'july-lake-fireworks');
  assert.equal(win.refreshLook(day(9, 15)), 'fall-aspen-grove');
  assert.equal(win.seasonChoiceMade(), true, 'a house default must not undo it');
});

test('an unknown pinned look is ignored and the calendar takes over', () => {
  const { win } = loadTheme({ storage: { 'fh.season': 'on', 'fh.lookPin': 'winter-gone' } });
  assert.equal(win.pinnedLook(), null);
  assert.equal(win.refreshLook(day(9, 15)), 'fall-aspen-grove');
});

test('on a kiosk that refuses storage a pin and a return to the calendar still apply now', () => {
  const { root, win } = loadTheme();
  win.localStorage.setItem = () => { throw new Error('denied'); };
  win.localStorage.removeItem = () => { throw new Error('denied'); };
  win.setSeasonLook('halloween-branches');
  assert.equal(win.refreshLook(day(7, 2)), 'halloween-branches');
  win.followCalendar();
  assert.equal(win.refreshLook(day(7, 2)), 'july-lake-fireworks');
  assert.equal(root.getAttribute('data-season'), 'on');
});

test('a house default never clears a pin', () => {
  const { win } = loadTheme();
  win.setSeasonLook('halloween-moonrise');
  win.stampSeason('off');
  assert.equal(win.pinnedLook(), 'halloween-moonrise', 'Off from the house hides it but keeps the pick');
  win.stampSeason('on');
  assert.equal(win.refreshLook(day(7, 4)), 'halloween-moonrise');
});

test('every season\'s light points are fractions of the photo, and window panes are real boxes', () => {
  const { win } = loadTheme();
  const xmas = win.FH_SEASONS.find((s) => s.id === 'christmas');
  assert.ok(xmas, 'Christmas is registered');
  assert.equal(JSON.stringify([xmas.from, xmas.to]), "[[12,1],[12,26]]");
  assert.equal(xmas.looks.filter((l) => l.default).length, 1, 'one default look');
  const frac = (v) => typeof v === 'number' && v >= 0 && v <= 1;
  const newyear = win.FH_SEASONS.find((s) => s.id === 'newyear');
  assert.equal(newyear.looks.filter((l) => l.default).length, 1);
  assert.ok(newyear.looks.every((l) => l.light), 'every New Year\'s look has lights to glow');
  const winter = win.FH_SEASONS.find((s) => s.id === 'winter');
  assert.equal(JSON.stringify([winter.from, winter.to]), "[[1,3],[2,29]]");
  assert.equal(winter.looks.filter((l) => l.default).map((l) => l.id).join(), 'winter-moonlit-forest');
  assert.equal(winter.looks.find((l) => l.id === 'winter-cozy-cabin').light.lamps.length, 2, 'both cabin windows glow');
  const frosted = winter.looks.find((l) => l.id === 'winter-frosted-window').light;
  assert.ok(frosted.indoor && frosted.panes.length === 3 && frosted.lamps.length === 2, 'Frosted Window is a room: snow in the glass around the little tree');
  const valentine = win.FH_SEASONS.find((s) => s.id === 'valentine');
  assert.equal(valentine.looks.filter((l) => l.default).length, 1);
  assert.ok(valentine.looks.every((l) => l.light), 'every Valentine\'s look has lights to glow');
  const spring = win.FH_SEASONS.find((s) => s.id === 'spring');
  assert.equal(spring.looks.filter((l) => l.default).map((l) => l.id).join(), 'spring-blossom-lane');
  const rain = spring.looks.find((l) => l.id === 'spring-rain-window').light;
  assert.ok(rain.indoor && rain.panes.length === 1, 'the rain stays outside the window');
  for (const look of win.FH_SEASONS.flatMap((s) => s.looks)) {
    const light = look.light;
    assert.equal(Object.keys(look).filter((k) => !['id', 'name', 'blurb', 'credit', 'default', 'light'].includes(k)).join(), '', `${look.id}: unknown key`);
    if (!light) continue;
    assert.equal(Object.keys(light).filter((k) => !['indoor', 'panes', 'lamps', 'fire', 'twinkle', 'size'].includes(k)).join(), '', `${look.id}: unknown light key`);
    for (const key of ['lamps', 'fire']) {
      for (const p of light[key] || []) {
        assert.equal(p.length, 3, `${look.id} ${key}: x, y and a size`);
        assert.ok(p.every(frac) && p[2] > 0, `${look.id} ${key} ${p}`);
      }
    }
    for (const p of light.twinkle || []) assert.ok(p.length === 2 && p.every(frac), `${look.id} twinkle ${p}`);
    if (light.size !== undefined) assert.ok(frac(light.size) && light.size > 0);
    for (const b of light.panes || []) {
      assert.ok(b.length === 4 && b.every(frac) && b[0] < b[2] && b[1] < b[3], `${look.id} pane ${b}`);
    }
    if (light.panes) assert.ok(light.indoor, `${look.id}: panes only mean something indoors`);
  }
});

// ---- house looks (a private overlay's own photos) ----
const HOUSE = (over = {}) => ({ id: 'christmas-house-cabin', season: 'christmas', name: 'Cabin Night',
  blurb: 'A lit cabin under the moon', credit: 'Photo from Pixabay', file: 'christmas-house-cabin.webp',
  pos: 'center 55%', accent: ['#F2C46B', '#2A1C00', '#866013'], ...over });

test('house looks join their season first, and one can be the default', () => {
  const head = { children: [], appendChild(el) { this.children.push(el); } };
  const { win } = loadTheme({ storage: { 'fh.season': 'on' }, head,
    houseLooks: [HOUSE({ default: true }), HOUSE({ id: 'christmas-house-room', name: 'Cozy Room', file: 'christmas-house-room.webp' })] });
  const xmas = win.FH_SEASONS.find((s) => s.id === 'christmas');
  assert.equal(xmas.looks[0].id, 'christmas-house-cabin');
  assert.equal(xmas.looks[1].id, 'christmas-house-room', 'in the order the house listed them');
  assert.equal(xmas.looks.filter((l) => l.default).length, 1, 'still exactly one default');
  assert.equal(xmas.looks[0].default, true);
  assert.equal(win.refreshLook(new Date(2026, 11, 10, 12)), 'christmas-house-cabin', 'December paints the house default');
  const css = win.houseLooksCss();
  assert.match(css, /:root\[data-look="christmas-house-cabin"\]\[data-theme\]\[data-accent\],\n\.look-swatch\[data-look="christmas-house-cabin"\]/);
  assert.match(css, /--sn-scene:url\("seasons\/house\/christmas-house-cabin\.webp"\); --sn-glass:url\("seasons\/house\/glass\/christmas-house-cabin\.webp"\); --sn-pos:center 55%;/);
  assert.match(css, /--accent:#866013; --accent-ink:#FFFFFF; --accent-soft:rgba\(134,96,19,\.13\)/, 'the light-theme accent');
  assert.equal(head.children.length, 1, 'one style element for all of them');
  assert.equal(head.children[0].id, 'fh-house-looks');
  assert.equal(head.children[0].textContent, css);
});

test('a malformed house look is skipped with a warning, and nothing it carries reaches CSS', () => {
  const bad = [
    HOUSE({ id: 'fall-house-x' }),                                   // wrong prefix for its season
    HOUSE({ id: 'christmas-cabin-eve' }),                        // id already used
    HOUSE({ id: 'christmas-house-a', season: 'easter' }),            // no such season
    HOUSE({ id: 'christmas-house-b', file: 'x.webp"); background:red; ("' }),
    HOUSE({ id: 'christmas-house-c', pos: 'center; color:red' }),
    HOUSE({ id: 'christmas-house-d', accent: ['red', '#000000', '#FFFFFF'] }),
    HOUSE({ id: 'christmas-house-e', file: 'photo.jpg' }),
    HOUSE({ id: 'christmas-house-f', name: '' }),
    null,
  ];
  const { win } = loadTheme({ houseLooks: bad });
  const ids = win.FH_SEASONS.flatMap((s) => s.looks.map((l) => l.id));
  for (const id of ['fall-house-x', 'christmas-house-a', 'christmas-house-b', 'christmas-house-c', 'christmas-house-d', 'christmas-house-e', 'christmas-house-f']) {
    assert.ok(!ids.includes(id), `${id} must be skipped`);
  }
  assert.equal(ids.filter((id) => id === 'christmas-cabin-eve').length, 1, 'a duplicate id never doubles a look');
  assert.equal(win.houseLooksCss(), '', 'no CSS from any of them');
  assert.equal((win.warned || []).length, bad.length, 'each one says why it was skipped');
});

test('no house looks (the engine default) changes nothing', () => {
  const plain = loadTheme().win.FH_SEASONS.map((s) => s.looks.map((l) => l.id).join()).join('|');
  const empty = loadTheme({ houseLooks: [] }).win.FH_SEASONS.map((s) => s.looks.map((l) => l.id).join()).join('|');
  const junk = loadTheme({ houseLooks: 'not a list' }).win.FH_SEASONS.map((s) => s.looks.map((l) => l.id).join()).join('|');
  assert.equal(empty, plain);
  assert.equal(junk, plain);
});

test('house looks: bad light points are dropped, a second default warns, a non-list warns', () => {
  const { win } = loadTheme({ houseLooks: [
    HOUSE({ id: 'christmas-house-a', default: true, light: { lamps: [[0.5, 1.5, 0.1]] } }),
    HOUSE({ id: 'christmas-house-b', file: 'christmas-house-b.webp', default: true, light: { indoor: true, panes: [[0.2, 0.2, 0.4, 0.6]] } }),
    HOUSE({ id: 'christmas-house-c', file: 'christmas-house-c.webp', default: 'true' }),
  ] });
  const xmas = win.FH_SEASONS.find((s) => s.id === 'christmas');
  const a = xmas.looks.find((l) => l.id === 'christmas-house-a');
  const b = xmas.looks.find((l) => l.id === 'christmas-house-b');
  assert.equal(a.light, undefined, 'a lamp off the photo is not passed on');
  assert.equal(b.light.indoor, true, 'good light data is kept');
  assert.equal(xmas.looks.filter((l) => l.default).map((l) => l.id).join(), 'christmas-house-b', 'the last default wins');
  const w = (win.warned || []).join('\n');
  assert.match(w, /not fractions of the photo/);
  assert.match(w, /both marked default/);
  assert.match(w, /default must be true or left out/);
  const junk = loadTheme({ houseLooks: { id: 'x' } });
  assert.match((junk.win.warned || []).join(), /not a list/);
});

test('house looks: hostile ids, files, positions and every accent slot are refused', () => {
  const good = HOUSE({ id: 'christmas-house-ok', file: 'christmas-house-ok.webp' });
  const bad = [
    HOUSE({ id: 'christmas-x"]{color:red}' }),
    HOUSE({ id: 'christmas-house-p1', file: '../x.webp' }),
    HOUSE({ id: 'christmas-house-p2', file: 'a/b.webp' }),
    HOUSE({ id: 'christmas-house-p3', file: 'Photo.webp' }),
    HOUSE({ id: 'christmas-house-p4', file: 'x.webp.webp"' }),
    HOUSE({ id: 'christmas-house-p5', pos: '1000% 10%' }),
    HOUSE({ id: 'christmas-house-p6', pos: 'url(x)' }),
    HOUSE({ id: 'christmas-house-p7', accent: ['#000000', 'red', '#000000'] }),
    HOUSE({ id: 'christmas-house-p8', accent: ['#000000', '#000000', '#0000'] }),
    HOUSE({ id: 'christmas-house-p9', accent: ['#000000', '#000000'] }),
    HOUSE({ id: 'christmas-house-ok' }),   // the same id twice in the house list
  ];
  const head = { children: [], appendChild(el) { this.children.push(el); } };
  const { win } = loadTheme({ houseLooks: [good, ...bad], head });
  const ids = win.FH_SEASONS.flatMap((s) => s.looks.map((l) => l.id));
  assert.equal(ids.filter((id) => id.startsWith('christmas-house')).join(), 'christmas-house-ok', 'only the good one joins');
  const css = win.houseLooksCss();
  assert.doesNotMatch(css, /color:red|\.\.\/|url\(x\)/);
  assert.match(css, /^[\s\S]*$/);
  assert.ok(/^[-a-z0-9:#,.;%()"=\[\]{}\s_/^*]+$/i.test(css), 'only the characters a token block needs');
});

test('house looks: none valid means no style element, and no head is fine', () => {
  const head = { children: [], appendChild(el) { this.children.push(el); } };
  loadTheme({ houseLooks: [HOUSE({ id: 'nope' })], head });
  assert.equal(head.children.length, 0);
  assert.doesNotThrow(() => loadTheme({ houseLooks: [HOUSE()] }));
});

test('house looks: a house look without default leaves the built-in default', () => {
  const { win } = loadTheme({ houseLooks: [HOUSE()] });
  const xmas = win.FH_SEASONS.find((s) => s.id === 'christmas');
  assert.equal(xmas.looks.filter((l) => l.default).map((l) => l.id).join(), 'christmas-santa-moon');
  assert.equal(xmas.looks[0].id, 'christmas-house-cabin', 'still listed first');
});

test('house looks: a pale light accent warns', () => {
  const { win } = loadTheme({ houseLooks: [HOUSE({ accent: ['#F2C46B', '#2A1C00', '#F2E6C0'] })] });
  assert.match((win.warned || []).join(), /pale for white text/);
});

test('the picture moment is on until this screen turns it off, and Start over forgets it', () => {
  const fresh = loadTheme();
  assert.equal(fresh.root.getAttribute('data-picture'), 'on');
  fresh.win.setPicture('maybe');
  assert.equal(fresh.localStorage.getItem('fh.picture'), null);
  fresh.win.setPicture('off');
  assert.equal(fresh.root.getAttribute('data-picture'), 'off');
  assert.equal(loadTheme({ storage: { 'fh.picture': 'off' } }).root.getAttribute('data-picture'), 'off');
  fresh.win.startScreenOver();
  assert.equal(fresh.root.getAttribute('data-picture'), 'on');
  assert.equal(fresh.localStorage.getItem('fh.picture'), null);
});

test('the far view is off until this screen turns it on, and Start over forgets it', () => {
  const fresh = loadTheme();
  assert.equal(fresh.root.getAttribute('data-far-view'), 'off');
  assert.equal(fresh.localStorage.getItem('fh.farView'), null);
  fresh.win.setFarView('maybe');
  assert.equal(fresh.root.getAttribute('data-far-view'), 'off');
  fresh.win.setFarView('on');
  assert.equal(fresh.root.getAttribute('data-far-view'), 'on');
  assert.equal(fresh.localStorage.getItem('fh.farView'), 'on');
  fresh.win.startScreenOver();
  assert.equal(fresh.root.getAttribute('data-far-view'), 'off');
  assert.equal(fresh.localStorage.getItem('fh.farView'), null);
  assert.equal(loadTheme({ storage: { 'fh.farView': 'on' } }).root.getAttribute('data-far-view'), 'on');
});

/* ------------------------------------------------------- Day and night */

const at = (h, m = 0) => new Date(2026, 5, 10, h, m);

test('Day and night paints Light while the sun is up and Gray while it is down', () => {
  const { win, root, localStorage } = loadTheme({ now: at(12) });
  win.setTheme('daynight');
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.getAttribute('data-theme-choice'), 'daynight');
  assert.equal(localStorage.getItem('fh.theme'), 'daynight', 'the choice is what is kept, not the color');
  win.rememberSun(5.5, 20.75);
  const seen = [[5, 29], [5, 30], [12, 0], [20, 44], [20, 45], [23, 59], [0, 0]].map(([h, m]) => {
    win.refreshTheme(at(h, m));
    return root.getAttribute('data-theme');
  });
  assert.deepEqual(seen, ['grey', 'light', 'light', 'light', 'grey', 'grey', 'grey']);
});

test('the clock leaves the page alone until the sun changes it', () => {
  // everything that follows the theme wakes on a write, and the clock ticks every second
  const { win, root } = loadTheme({ now: at(12) });
  win.setTheme('daynight');
  const writes = [], real = root.setAttribute;
  root.setAttribute = function (k, v) { if (k === 'data-theme') writes.push(v); return real.call(this, k, v); };
  win.refreshTheme(at(12, 1));
  win.refreshTheme(at(12, 2));
  assert.deepEqual(writes, []);
  win.refreshTheme(at(23));
  assert.deepEqual(writes, ['grey']);
});

test('a reload paints by the last sunrise and sunset heard, and 7 to 7 before any', () => {
  const stored = (sun, h, m) => loadTheme({ now: at(h, m), storage: { 'fh.theme': 'daynight', ...(sun === null ? {} : { 'fh.sun': sun }) } }).root.getAttribute('data-theme');
  assert.equal(stored('5.5,20.75', 6), 'light');
  assert.equal(stored('5.5,20.75', 20, 30), 'light');
  assert.equal(stored(null, 6, 59), 'grey');
  assert.equal(stored(null, 7), 'light');
  assert.equal(stored(null, 18, 59), 'light');
  assert.equal(stored(null, 19), 'grey');
  for (const junk of ['', ',', '5', '5,', ',20', 'a,b', '20,5', '5,99', '-1,20', '5,20,3']) {
    assert.equal(stored(junk, 6), 'grey', `junk ${junk}`);
    assert.equal(stored(junk, 12), 'light', `junk ${junk}`);
  }
});

test('a sunrise and sunset that make no sense are ignored, and a repeat is not written again', () => {
  const { win, localStorage } = loadTheme({ now: at(12) });
  win.rememberSun(6, 20);
  assert.equal(localStorage.getItem('fh.sun'), '6,20');
  for (const [up, down] of [[null, 20], [6, null], [20, 6], [6, 6], [NaN, 20], ['6', '20'], [undefined, undefined], [6, 25], [-1, 20]]) win.rememberSun(up, down);
  assert.equal(localStorage.getItem('fh.sun'), '6,20');
  let writes = 0;
  localStorage.setItem = () => { writes += 1; };
  win.rememberSun(6, 20);
  assert.equal(writes, 0);
});

test('the sun still counts on a screen whose storage refuses writes', () => {
  const { win, root, localStorage } = loadTheme({ now: at(12) });
  localStorage.setItem = () => { throw new Error('blocked'); };
  win.rememberSun(5, 21);
  win.setTheme('daynight');
  win.refreshTheme(at(20));
  assert.equal(root.getAttribute('data-theme'), 'light');
});

test('the clock never touches a theme that was picked by name', () => {
  const { win, root } = loadTheme({ now: at(12) });
  win.setTheme('black');
  win.refreshTheme(at(12));
  win.refreshTheme(at(23));
  assert.equal(root.getAttribute('data-theme'), 'black');
  assert.equal(root.getAttribute('data-theme-choice'), 'black');
});

test('Day and night can be the house default, and starting over goes back to it', () => {
  const { win, root, localStorage } = loadTheme({ now: at(23), fhTheme: { mode: 'daynight' } });
  assert.equal(root.getAttribute('data-theme'), 'grey');
  win.setTheme('soft');
  win.startScreenOver();
  assert.equal(root.getAttribute('data-theme-choice'), 'daynight');
  assert.equal(localStorage.getItem('fh.theme'), null);
});

test('the new accents and column styles are kept, and Amber still is', () => {
  const { win, root } = loadTheme({ storage: { 'fh.accent': 'amber' } });
  assert.equal(root.getAttribute('data-accent'), 'amber');
  for (const a of ['orchid', 'slate']) { win.setAccent(a); assert.equal(root.getAttribute('data-accent'), a); }
  for (const c of ['spotlight', 'sheets', 'banners']) { win.setColumns(c); assert.equal(root.getAttribute('data-cols'), c); }
});
