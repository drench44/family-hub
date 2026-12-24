'use strict';
/* The live picture in Settings > Look: a still copy of this screen's own main
   page, shrunk to fit, so a theme, an accent, a column style or a season's
   photo shows on the real cards the moment it is tapped.

   It is an iframe the size of this screen, holding a copy of the page's markup
   and its stylesheets. The sandbox lets it run no scripts, so it can never
   poll, play a camera or take a tap. A live camera is one still picture. The
   look is the attributes on <html>, so copying those is the whole update. */

const PV_PARTS = ['.season', '.topbar', '.hub-grid > .cal', '.season-fx'];   // what the page's scripts redraw for a new look
const PV_AFTER_MS = 500;       // the page places a photo's lights a moment after the look changes
// a still picture: falling things hang where they are, and whatever fades in is already there
const PV_STILL = '.season, .season-fx, .wrap *, .wrap *::before, .wrap *::after, .tabbar * { animation: none !important; }'
  + ' *, *::before, *::after { animation-play-state: paused !important; transition: none !important; }'
  + ' html { overflow: hidden !important; }';
const PV_NOT_NOW = ['is-night', 'overlay-open', 'look-page-open', 'far', 'pic'];   // body states that are not the look
let pvFrame = null, pvWatch = null, pvLights = null, pvSize = null, pvTimer = 0, pvWide = 0;

/* A copy of one part of the page, with nothing in it that plays. A camera on
   show gets a place for one still (pvStills fills it). One that is not on show,
   like the Cameras page's own grid, gets none: each still costs the camera
   server work, and loading="lazy" does nothing where scripts are off. */
function pvCopy(el) {
  const copy = el.cloneNode(true), real = el.querySelectorAll('.tile-camera');
  copy.querySelectorAll('.tile-camera').forEach((tile, i) => {
    const live = tile.querySelector('iframe');
    if (!live || tile.classList.contains('is-offline') || !real[i] || real[i].offsetParent === null) return;
    const still = document.createElement('img');
    still.className = 'cam-frame';
    still.setAttribute('data-still', `/api/tiles/camera.jpg?src=${encodeURIComponent(tile.dataset.cam || '')}`);
    live.replaceWith(still);
  });
  copy.querySelectorAll('iframe, video, canvas, script').forEach((x) => x.remove());
  return copy;
}

function pvHtml() {
  const body = document.body.cloneNode(false);
  PV_NOT_NOW.forEach((c) => body.classList.remove(c));
  body.removeAttribute('style');
  const head = Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style')).map((x) => x.outerHTML).join('');
  ['body > .season', '.wrap', 'body > .tabbar', 'body > .season-fx'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el) body.appendChild(pvCopy(el));
  });
  const attrs = Array.from(document.documentElement.attributes).map((a) => ` ${a.name}="${escapeHtml(a.value)}"`).join('');
  return `<!doctype html><html${attrs}><head><meta charset="utf-8">${head}<style>${PV_STILL}</style></head>${body.outerHTML}</html>`;
}

/* Asked for once the picture is up, so a slow camera never holds it back. */
function pvStills(doc) {
  doc.querySelectorAll('img[data-still]').forEach((img) => {
    img.setAttribute('alt', 'No picture');
    img.setAttribute('src', img.getAttribute('data-still'));
  });
}

const pvDoc = () => (pvFrame && pvFrame.isConnected ? pvFrame.contentDocument : null);

/* The look changed: the attributes now, and what the scripts redraw shortly after. */
function pvSync() {
  const doc = pvDoc();
  if (!doc) return pvStop();
  const from = document.documentElement, to = doc.documentElement;
  Array.from(to.attributes).forEach((a) => { if (!from.hasAttribute(a.name)) to.removeAttribute(a.name); });
  Array.from(from.attributes).forEach((a) => { if (to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value); });
  return pvSoon();
}

function pvSoon() {
  clearTimeout(pvTimer);
  pvTimer = setTimeout(pvParts, PV_AFTER_MS);
}

function pvParts() {
  const doc = pvDoc();
  if (!doc) return;
  PV_PARTS.forEach((sel) => {
    const now = document.querySelector(sel), old = doc.querySelector(sel);
    if (!now || !old) return;
    const copy = pvCopy(now);
    // the same photo put in again blinks out while it is decoded (Firefox)
    if (copy.outerHTML !== old.outerHTML) old.replaceWith(doc.importNode(copy, true));
  });
}

function pvStop() {
  if (pvWatch) pvWatch.disconnect();
  if (pvLights) pvLights.disconnect();
  if (pvSize) pvSize.disconnect();
  clearTimeout(pvTimer);
  pvWatch = null; pvLights = null; pvSize = null; pvFrame = null;
}

/* Fill the picture's box. Called after every Settings repaint: a box that has
   its picture is left alone, so nothing flashes. False when this browser
   cannot keep one, and Settings then leaves the box and its title out. */
function pvMount(box) {
  if (!box) { pvStop(); return true; }
  if (pvFrame && pvFrame.parentNode === box) return true;
  pvStop();
  const w = window.innerWidth, h = window.innerHeight;
  if (!(w > 0 && h > 0) || typeof MutationObserver !== 'function' || typeof ResizeObserver !== 'function') return false;
  pvWide = w;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('tabindex', '-1');
  frame.title = 'A picture of the main page';
  box.style.setProperty('--pv-w', w);
  box.style.setProperty('--pv-h', h);
  const fit = () => { if (box.clientWidth) box.style.setProperty('--pv-k', box.clientWidth / w); };
  frame.srcdoc = pvHtml();
  frame.addEventListener('load', () => {
    pvSync();
    fit();   // the right size before it shows: a busy screen's observer can be seconds away
    box.classList.add('is-ready');
    if (pvDoc()) pvStills(pvDoc());
  });
  box.replaceChildren(frame);
  pvFrame = frame;
  // Settings is drawn before it is shown, so the box has no width yet
  pvSize = new ResizeObserver(fit);
  pvSize.observe(box);
  pvWatch = new MutationObserver(pvSync);
  pvWatch.observe(document.documentElement, { attributes: true });
  // the lights wait for the photo to load, which can be long after the tap
  const lights = document.querySelector('body > .season-fx .sn-lights');
  if (lights) {
    pvLights = new MutationObserver(pvSoon);
    pvLights.observe(lights, { childList: true });
  }
  return true;
}

// a turned phone or a resized window is a new screen: draw it again. A phone's
// toolbar sliding away changes only the height, and that is no reason to.
let pvResize = 0;
window.addEventListener('resize', () => {
  if (!pvFrame || window.innerWidth === pvWide) return;
  clearTimeout(pvResize);
  pvResize = setTimeout(() => {
    const box = pvFrame && pvFrame.parentNode;
    pvStop();
    if (box && box.isConnected) pvMount(box);
  }, 300);
});
