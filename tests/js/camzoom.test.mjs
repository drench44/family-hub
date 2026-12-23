// Zoom in the full-screen camera view (camzoom.js): what a pinch, a drag, a
// double tap and the wheel do, and that the picture never leaves the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)),
  '..', '..', 'src', 'family_hub', 'web', 'static', 'camzoom.js'), 'utf8');

// A player page: 1000x500, showing a 16:8 picture that fills it unless told otherwise.
// `firefox`: that browser's rule for a <video controls>, as measured on Firefox
// ESR: a finger landing or lifting on it (and the click) never reaches the
// page, only its moves do. Anything else on the page hears everything.
const KEPT_BY_FIREFOX = ['pointerdown', 'pointerup', 'click', 'dblclick'];
function player({ w = 1000, h = 500, vw = 1600, vh = 800, firefox = false, ios = false } = {}) {
  const heard = {}, props = {}, resize = [], pads = [];
  const video = vw === null ? null : { videoWidth: vw, videoHeight: vh, controls: true };
  const doc = {
    documentElement: { clientWidth: w, clientHeight: h, style: { setProperty: (k, v) => { props[k] = v; } } },
    head: { css: '', appendChild(el) { this.css += el.textContent; } },
    createElement: () => ({}),
    querySelector: (s) => (s === 'video' ? video : null),
    addEventListener: (t, fn, o) => { heard[t] = fn; assert.equal(o.capture, true); assert.equal(o.passive, false); },
    body: { appendChild: (el) => pads.push(el) },
    defaultView: { addEventListener: (t, fn) => { if (t === 'resize') resize.push(fn); } },
  };
  if (firefox) doc.defaultView.mozInnerScreenX = 0;
  doc.defaultView.CSS = { supports: (k, v) => ios && k === '-webkit-touch-callout' && v === 'none' };
  // the pad's own rule says how much of the view it covers
  const padOver = (y) => {
    const m = /\.cam-zoom-pad \{[^}]*inset: 0 0 (\d+)px 0;/.exec(doc.head.css);
    return pads.some((el) => el.className === 'cam-zoom-pad') && !!m && y < h - Number(m[1]);
  };
  const fire = (type, x, y, more = {}) => {
    const e = { pointerId: 1, isPrimary: (more.pointerId || 1) === 1, clientX: x, clientY: y, stopped: 0,
      preventDefault() { this.stopped += 1; }, stopPropagation() {}, ...more };
    if (firefox && KEPT_BY_FIREFOX.includes(type) && video && video.controls && !padOver(y)) return e;
    heard[type](e);
    return e;
  };
  const at = () => {
    const m = /^translate\((.+)px, (.+)px\) scale\((.+)\)$/.exec(props['--cam-zoom']);
    return m ? { x: +m[1], y: +m[2], s: +m[3] } : props['--cam-zoom'];
  };
  return { doc, video, fire, at, resize, pads, tap: (x, y) => { fire('pointerdown', x, y); fire('pointerup', x, y); } };
}

function open(...players) {
  const now = { ms: 1000 };
  const host = { children: [], appendChild(el) { this.children.push(el); el.remove = () => this.children.splice(this.children.indexOf(el), 1); } };
  const warns = [];
  const sandbox = { Math, console: { warn: (m) => warns.push(m) }, Date: { now: () => now.ms },
    document: { createElement: () => ({ addEventListener(t, fn) { this[t] = fn; } }) } };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const used = { n: 0 };
  const zoom = sandbox.camZoom(host, () => { used.n += 1; });
  const load = (frame) => {
    let fn;
    frame.addEventListener = (t, f) => { if (t === 'load') fn = f; };
    zoom.add(frame);
    fn();
  };
  players.forEach((p) => load({ contentDocument: p.doc }));
  return { sandbox, host, used, now, warns, load };
}

const near = (got, want, why) => ['x', 'y', 's'].forEach((k) =>
  assert.ok(Math.abs(got[k] - want[k]) < 0.01, `${why || ''} ${k}: ${got[k]} is not ${want[k]}`));

function pinch(p, from, to) {
  p.fire('pointerdown', ...from[0]);
  p.fire('pointerdown', ...from[1], { pointerId: 2 });
  p.fire('pointermove', ...to[0]);
  p.fire('pointermove', ...to[1], { pointerId: 2 });
  p.fire('pointerup', ...to[1], { pointerId: 2 });
  p.fire('pointerup', ...to[0]);
}

test('a pinch zooms by how far the fingers spread, around the point between them', () => {
  const p = player();
  const { host } = open(p);
  assert.equal(p.at(), 'none', 'starts at the full picture');
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  near(p.at(), { s: 2, x: -500, y: -250 });
  assert.equal(host.children.length, 1);
  assert.equal(host.children[0].textContent, 'Full view');
});

test('a drag looks around and stops at the edge of the picture', () => {
  const p = player();
  open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  p.fire('pointerdown', 500, 250);
  p.fire('pointermove', 600, 200);
  near(p.at(), { s: 2, x: -400, y: -300 });
  p.fire('pointermove', 5000, 5000);
  near(p.at(), { s: 2, x: 0, y: 0 }, 'top left');
  p.fire('pointermove', -9000, -9000);
  near(p.at(), { s: 2, x: -1000, y: -500 }, 'bottom right');
});

test('at full view a drag does nothing', () => {
  const p = player();
  const { host } = open(p);
  p.fire('pointerdown', 500, 250);
  p.fire('pointermove', 700, 250);
  assert.equal(p.at(), 'none');
  assert.equal(host.children.length, 0);
});

test('zoom stops at the limit, and pinching in goes back to the full picture', () => {
  const p = player();
  const { host } = open(p);
  pinch(p, [[495, 250], [505, 250]], [[0, 250], [1000, 250]]);
  assert.equal(p.at().s, 6);
  pinch(p, [[0, 250], [1000, 250]], [[495, 250], [505, 250]]);
  assert.equal(p.at(), 'none');
  assert.equal(host.children.length, 0, 'the button goes away with the zoom');
});

test('a double tap zooms in where it landed, and a second one goes back', () => {
  const p = player();
  const { now } = open(p);
  p.tap(200, 100);
  now.ms += 200;
  p.tap(210, 100);
  near(p.at(), { s: 2.5, x: 210 - 210 * 2.5, y: 100 - 100 * 2.5 });
  now.ms += 1000;
  p.tap(500, 250);
  now.ms += 200;
  p.tap(500, 250);
  assert.equal(p.at(), 'none');
});

test('slow taps, far-apart taps and taps on the video controls are not a double tap', () => {
  const p = player();
  const { now } = open(p);
  p.tap(200, 100); now.ms += 500; p.tap(200, 100);
  now.ms += 1000;
  p.tap(200, 100); now.ms += 100; p.tap(400, 100);
  now.ms += 1000;
  p.tap(200, 480); now.ms += 100; p.tap(200, 480);
  assert.equal(p.at(), 'none');
});

test('two fingers put down and lifted twice are not a double tap', () => {
  const p = player();
  const { now } = open(p);
  for (let i = 0; i < 2; i += 1) { pinch(p, [[450, 250], [550, 250]], [[450, 250], [550, 250]]); now.ms += 100; }
  assert.equal(p.at(), 'none');
});

test('the click after a drag never reaches the player, a plain tap does', () => {
  const p = player();
  open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  assert.equal(p.fire('click', 400, 250).stopped, 1);
  p.tap(500, 250);
  assert.equal(p.fire('click', 500, 250).stopped, 0);
});

test('a finger whose lift was lost does not turn the next drag into a pinch', () => {
  const p = player();
  open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  p.fire('pointerdown', 500, 250);
  p.fire('pointerdown', 600, 250, { pointerId: 2 });   // neither is ever lifted
  p.fire('pointerdown', 500, 250);
  p.fire('pointermove', 550, 250);
  near(p.at(), { s: 2, x: -450, y: -250 });
});

test('a third finger is ignored', () => {
  const p = player();
  open(p);
  p.fire('pointerdown', 450, 250);
  p.fire('pointerdown', 550, 250, { pointerId: 2 });
  p.fire('pointerdown', 10, 10, { pointerId: 3 });
  p.fire('pointermove', 900, 10, { pointerId: 3 });
  assert.equal(p.at(), 'none');
});

test('a wide picture on a tall phone stays centered until it is taller than the screen', () => {
  const p = player({ w: 400, h: 800, vw: 1600, vh: 900 });   // picture 400x225 at y 287.5
  open(p);
  pinch(p, [[150, 400], [250, 400]], [[100, 400], [300, 400]]);
  near(p.at(), { s: 2, x: -200, y: -400 });
  p.fire('pointerdown', 200, 400);
  p.fire('pointermove', 200, 700);
  near(p.at(), { s: 2, x: -200, y: -400 }, 'no dragging it into the black bars');
});

test('the sharper stream takes over at the same spot', () => {
  const warm = player(), hd = player();
  const { load } = open(warm);
  pinch(warm, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  load({ contentDocument: hd.doc });
  near(hd.at(), warm.at());
  hd.fire('pointerdown', 500, 250);
  hd.fire('pointermove', 600, 250);
  near(warm.at(), { s: 2, x: -400, y: -250 });
});

test('a zoom made before the video has a size comes back inside the picture once it does', () => {
  const p = player({ w: 400, h: 800, vw: 0, vh: 0 });
  open(p);
  pinch(p, [[150, 400], [250, 400]], [[100, 400], [300, 400]]);
  p.fire('pointerdown', 200, 400);
  p.fire('pointermove', 200, 9000);
  near(p.at(), { s: 2, x: -200, y: 0 }, 'held only to the whole view');
  Object.assign(p.video, { videoWidth: 1600, videoHeight: 900 });
  p.fire('loadedmetadata', 0, 0, { target: p.video });
  near(p.at(), { s: 2, x: -200, y: -400 });
});

test('the video controls are hidden while zoomed and come back after, on both streams', () => {
  const warm = player(), hd = player();
  const { host } = open(warm, hd);
  pinch(warm, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  assert.deepEqual([warm.video.controls, hd.video.controls], [false, false]);
  host.children[0].click();
  assert.deepEqual([warm.video.controls, hd.video.controls], [true, true]);
});

test('a mouse drags with the left button only, and lets go when its release was missed', () => {
  const p = player();
  open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  const mouse = { pointerType: 'mouse' };
  p.fire('pointerdown', 500, 250, { ...mouse, button: 2 });
  p.fire('pointermove', 600, 250, { ...mouse, buttons: 2 });
  near(p.at(), { s: 2, x: -500, y: -250 }, 'right button');
  p.fire('pointerdown', 500, 250, { ...mouse, button: 0 });
  p.fire('pointermove', 600, 250, { ...mouse, buttons: 1 });
  near(p.at(), { s: 2, x: -400, y: -250 }, 'left button');
  p.fire('pointermove', 700, 250, { ...mouse, buttons: 0 });
  p.fire('pointermove', 800, 250, { ...mouse, buttons: 1 });
  near(p.at(), { s: 2, x: -400, y: -250 }, 'released off screen');
});

test('a double click never sends the video to the browser full screen', () => {
  const p = player();
  open(p);
  assert.equal(p.fire('dblclick', 500, 250).stopped, 1);
});

test('an error page with no video never offers Full view', () => {
  const p = player({ vw: null });
  const { host } = open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  assert.equal(p.at(), 'none');
  assert.equal(host.children.length, 0);
});

test('Full view still works after the page it was made from is gone', () => {
  const p = player();
  const { host } = open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  p.doc.querySelector = () => null;
  host.children[0].click();
  assert.equal(p.at(), 'none');
  assert.equal(host.children.length, 0);
});

test('the wheel zooms at the pointer', () => {
  const p = player();
  open(p);
  const e = p.fire('wheel', 0, 0, { deltaY: -500, deltaMode: 0 });
  assert.equal(e.stopped, 1);
  near(p.at(), { s: Math.E, x: 0, y: 0 });
});

test('turning the phone brings the picture back inside the new edges', () => {
  const p = player();
  open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  p.fire('pointerdown', 500, 250);
  p.fire('pointermove', -9000, -9000);
  p.doc.documentElement.clientWidth = 500;
  p.doc.documentElement.clientHeight = 250;
  p.resize.forEach((fn) => fn());
  near(p.at(), { s: 2, x: -500, y: -250 });
});

test('Full view goes back, and every touch counts as using the screen', () => {
  const p = player();
  const { host, used } = open(p);
  pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);
  assert.equal(used.n, 2);
  host.children[0].click();
  assert.equal(used.n, 3);
  assert.equal(p.at(), 'none');
  assert.equal(host.children.length, 0);
});

test('the browser is told to leave touches to the hub', () => {
  const p = player();
  open(p);
  assert.match(p.doc.head.css, /html, body, video-stream, video \{ touch-action: none; \}/);
  assert.match(p.doc.head.css, /video \{ transform-origin: 0 0; transform: var\(--cam-zoom, none\); \}/);
  assert.equal(p.fire('gesturestart', 0, 0).stopped, 1);
  assert.equal(p.fire('touchmove', 0, 0, { touches: [1, 2] }).stopped, 1);
  assert.equal(p.fire('touchmove', 0, 0, { touches: [1] }).stopped, 0);
});

test('a player page it cannot reach says so and nothing breaks', () => {
  const { load, warns } = open();
  load({ contentDocument: null });
  load({ get contentDocument() { throw new Error('SecurityError'); } });
  assert.equal(warns.length, 2);
});

const zoomIn = (p) => pinch(p, [[450, 250], [550, 250]], [[400, 250], [600, 250]]);

test('the click after a drag is stopped from reaching the player scripts', () => {
  const p = player();
  open(p);
  zoomIn(p);
  let stops = 0;
  p.fire('click', 400, 250, { stopPropagation() { stops += 1; } });
  assert.equal(stops, 1);
});

test('a finger that wobbles a few pixels still taps', () => {
  const p = player();
  const { now } = open(p);
  for (let i = 0; i < 2; i += 1) {
    p.fire('pointerdown', 200, 100);
    p.fire('pointermove', 203, 102);
    p.fire('pointerup', 203, 102);
    now.ms += 100;
  }
  assert.equal(p.at().s, 2.5);
});

test('a drag with no click after it (touch) does not deaden the next double tap', () => {
  const p = player();
  const { now } = open(p);
  zoomIn(p);
  now.ms += 1000;
  p.tap(500, 250); now.ms += 100; p.tap(500, 250);
  assert.equal(p.at(), 'none');
});

test('the Full view button comes back on the next zoom', () => {
  const p = player();
  const { host } = open(p);
  zoomIn(p);
  host.children[0].click();
  zoomIn(p);
  assert.equal(host.children.length, 1);
});

test('wheel notches add up, and count as using the screen', () => {
  const p = player();
  const { used } = open(p);
  p.fire('wheel', 0, 0, { deltaY: -100, deltaMode: 0 });
  p.fire('wheel', 0, 0, { deltaY: -100, deltaMode: 0 });
  assert.ok(Math.abs(p.at().s - Math.exp(0.4)) < 0.001);
  assert.equal(used.n, 2);
});

test('a cancelled finger is forgotten', () => {
  const p = player();
  open(p);
  zoomIn(p);
  p.fire('pointerdown', 500, 250);
  p.fire('pointerdown', 600, 250, { pointerId: 2 });
  p.fire('pointercancel', 600, 250, { pointerId: 2 });
  p.fire('pointermove', 550, 250);
  near(p.at(), { s: 2, x: -450, y: -250 });
});

test('a video that has not reported its size yet still zooms', () => {
  const p = player({ vw: 0, vh: 0 });
  open(p);
  zoomIn(p);
  near(p.at(), { s: 2, x: -500, y: -250 });
});

test('a tall picture on a wide screen stays centered sideways', () => {
  const p = player({ vw: 600, vh: 800 });   // picture 375x500 at x 312.5
  open(p);
  zoomIn(p);
  near(p.at(), { s: 2, x: -500, y: -250 });
});

test('Firefox keeps presses on a video with controls to itself: a pad takes the pinch', () => {
  const p = player({ firefox: true });
  const { host } = open(p);
  assert.equal(p.pads.length, 1, 'one pad in the player page');
  zoomIn(p);
  near(p.at(), { s: 2, x: -500, y: -250 });
  assert.equal(host.children.length, 1, 'and the way back is offered');
  p.fire('pointerdown', 500, 250);
  p.fire('pointermove', 600, 250);
  p.fire('pointerup', 600, 250);
  near(p.at(), { s: 2, x: -400, y: -250 }, 'a drag');
  host.children[0].click();
  p.tap(500, 250);
  p.tap(500, 250);
  assert.equal(p.at().s, 2.5, 'a double tap');
});

test('in Firefox the strip at the bottom stays the video\'s, for its control bar', () => {
  const p = player({ firefox: true });
  open(p);
  pinch(p, [[450, 480], [550, 480]], [[400, 480], [600, 480]]);
  assert.equal(p.at(), 'none', 'the pad is not over the controls');
  zoomIn(p);
  assert.equal(p.video.controls, false);
  p.fire('pointerdown', 500, 480);
  p.fire('pointermove', 600, 480);
  near(p.at(), { s: 2, x: -400, y: -250 }, 'zoomed, the controls are off and the whole view drags');
});

test('a browser that passes presses on to the page gets no pad', () => {
  const p = player();
  open(p);
  assert.equal(p.pads.length, 0);
});

test('a Firefox error page with no body still loads without a pad', () => {
  const p = player({ firefox: true, vw: null });
  delete p.doc.body;
  open(p);
  assert.equal(p.pads.length, 0);
});

test('an iPhone gets the pad too, clear of its controls along the top and the bottom', () => {
  const p = player({ ios: true });
  open(p);
  assert.equal(p.pads.length, 1);
  assert.equal(p.pads[0].className, 'cam-zoom-pad both');
  assert.match(p.doc.head.css, /\.cam-zoom-pad\.both \{ top: 64px; \}/);
  const wall = player({ firefox: true });
  open(wall);
  assert.equal(wall.pads[0].className, 'cam-zoom-pad', 'the wall keeps the whole top');
  zoomIn(p);
  near(p.at(), { s: 2, x: -500, y: -250 });
});

test('a tap on the pad starts a video that is waiting, and never touches one that plays', async () => {
  const p = player({ ios: true });
  const { warns } = open(p);
  let plays = 0;
  p.video.play = () => { plays += 1; return Promise.reject(new Error('no')); };
  p.video.paused = false;
  p.tap(500, 250);
  assert.equal(plays, 0);
  p.video.paused = true;
  p.fire('pointerdown', 500, 250); p.fire('pointermove', 600, 250); p.fire('pointerup', 600, 250);
  assert.equal(plays, 0, 'a drag is not a tap');
  p.tap(200, 250);
  assert.equal(plays, 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(warns.length, 1, 'a video that will not start is said, not hidden');
  zoomIn(p);
  p.tap(200, 250);
  assert.equal(plays, 1, 'zoomed in, a tap is only a tap');
  const other = player();
  open(other);
  other.video.paused = true;
  other.video.play = () => { plays += 1; };
  other.tap(500, 250);
  assert.equal(plays, 1, 'without a pad the video hears the tap itself');
});
