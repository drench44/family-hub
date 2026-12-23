/* Zoom for the full-screen camera view: pinch, drag, double tap, mouse wheel.

   The hub does this itself rather than leaving it to the browser. A wall
   screen usually has the browser's own pinch-zoom turned off, because one
   stray two-finger touch would zoom the whole page off the screen; that also
   took the zoom away from a camera, the one place it is wanted.

   The player is go2rtc's page in a same-origin iframe, so the listeners go
   INSIDE that page. A layer laid over the iframe would be simpler, but it
   would cover the video's own controls. Only the <video> is transformed, so
   positions read from the player page never shift under a gesture. The
   controls are part of the <video> and would be blown up and cut off with it,
   so they are hidden until it is back to the full view.

   Firefox keeps every press on a <video controls> to itself: the page gets
   the finger's moves but never its landing or lifting (pointerdown, pointerup,
   touch and click), so a pinch there did nothing at all. In that browser a
   clear pad inside the player page takes the touches instead. It stops short
   of the strip at the bottom, which stays the video's, for its control bar
   (while zoomed the controls are off, and so is that rule).

   The iPhone gets the pad too: its video controls listen for a pinch of their
   own (it opens the phone's own full screen), so ours cannot count on the
   touches. Its controls sit along the top as well, so the pad leaves both
   strips. A tap on the pad starts a video that is not playing, since the pad
   covers the big play button (Low Power Mode holds a video until a tap). */

const CAM_ZOOM_MAX = 6;
const CAM_ZOOM_TAP = 2.5;          // what a double tap zooms to
const CAM_ZOOM_TAP_MS = 320;       // two taps closer than this are a double tap
const CAM_ZOOM_TAP_PX = 40;        // ... and no further apart than this
const CAM_ZOOM_SLOP_PX = 8;        // a finger that moved less than this is a tap
const CAM_ZOOM_CONTROLS_PX = 64;   // the video's own control bar, at the bottom

/* Where the picture sits in a w x h view when it is fitted inside it (the
   player letterboxes). Unknown picture size: the whole view. */
function camPicture(w, h, vw, vh) {
  if (!(vw > 0 && vh > 0)) return { x: 0, y: 0, w, h };
  const k = Math.min(w / vw, h / vh);
  return { x: (w - vw * k) / 2, y: (h - vh * k) / 2, w: vw * k, h: vh * k };
}

/* One axis of the offset, kept so the picture never leaves the view: centered
   while it is smaller than the view, edge to edge once it is bigger. */
function camZoomAxis(t, view, off, size, s) {
  if (size * s <= view) return (view - size * s) / 2 - off * s;
  return Math.min(-off * s, Math.max(view - (off + size) * s, t));
}

/* `z` = {s, x, y}, limited to 1..CAM_ZOOM_MAX and to the picture's edges. */
function camZoomClamp(z, w, h, pic) {
  const s = Math.min(CAM_ZOOM_MAX, Math.max(1, z.s));
  if (s === 1) return { s: 1, x: 0, y: 0 };
  return { s, x: camZoomAxis(z.x, w, pic.x, pic.w, s), y: camZoomAxis(z.y, h, pic.y, pic.h, s) };
}

/* Zoom to `s` so that what was under (fx, fy) is now under (tx, ty). */
function camZoomTo(z, s, fx, fy, tx, ty) {
  const next = Math.min(CAM_ZOOM_MAX, Math.max(1, s));
  const k = next / z.s;
  return { s: next, x: tx - (fx - z.x) * k, y: ty - (fy - z.y) * k };
}

/* True in Firefox (Gecko), the browser that keeps presses on a video with
   controls from the page. There is no way to ask it; this window property is
   Gecko's alone. */
function camKeepsPresses(doc) {
  return !!doc.defaultView && 'mozInnerScreenX' in doc.defaultView && !!doc.body;
}

/* True on an iPhone or iPad, in any browser there (they are all WebKit). */
function camIsIos(doc) {
  const css = doc.defaultView && doc.defaultView.CSS;
  return !!doc.body && !!css && !!css.supports && css.supports('-webkit-touch-callout', 'none');
}

/* One zoom per open camera. The warm stream and its HD twin are two iframes
   that swap mid-view, so they share it: the swap must not lose the spot.
   `host` gets the "Full view" button; `onUse` runs on every touch, because
   touches inside an iframe never reach the hub's own idle timer. */
function camZoom(host, onUse) {
  let z = { s: 1, x: 0, y: 0 };
  let pill = null;
  const docs = [];

  function sizeOf(doc) {
    const el = doc.documentElement, v = doc.querySelector('video');
    const w = el.clientWidth, h = el.clientHeight;
    return v && { w, h, pic: camPicture(w, h, v.videoWidth, v.videoHeight) };
  }

  function set(next, doc) {
    const size = sizeOf(doc);
    if (size) show(camZoomClamp(next, size.w, size.h, size.pic));   // no video: an error page, nothing to zoom
  }

  function show(next) {
    z = next;
    docs.forEach(paint);
    if (z.s > 1 && !pill) {
      pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'cam-zoom-reset';
      pill.textContent = 'Full view';
      pill.addEventListener('click', () => { onUse(); show({ s: 1, x: 0, y: 0 }); });
      host.appendChild(pill);
    } else if (z.s === 1 && pill) {
      pill.remove();
      pill = null;
    }
  }

  function paint(doc) {
    doc.documentElement.style.setProperty('--cam-zoom',
      z.s === 1 ? 'none' : `translate(${z.x}px, ${z.y}px) scale(${z.s})`);
    const v = doc.querySelector('video');
    if (v && v.controls !== (z.s === 1)) v.controls = z.s === 1;
  }

  function wire(doc) {
    // A rule, not a style on the <video>: the player may build it later.
    const css = doc.createElement('style');
    css.textContent = 'html, body { overflow: hidden; }'
      + ' html, body, video-stream, video { touch-action: none; }'
      + ' video { transform-origin: 0 0; transform: var(--cam-zoom, none); }'
      + ` .cam-zoom-pad { position: fixed; z-index: 1; inset: 0 0 ${CAM_ZOOM_CONTROLS_PX}px 0; touch-action: none; }`
      + ` .cam-zoom-pad.both { top: ${CAM_ZOOM_CONTROLS_PX}px; }`;
    doc.head.appendChild(css);
    const ios = camIsIos(doc), padded = ios || camKeepsPresses(doc);
    if (padded) {
      const pad = doc.createElement('div');
      pad.className = ios ? 'cam-zoom-pad both' : 'cam-zoom-pad';
      doc.body.appendChild(pad);
    }
    docs.push(doc);
    paint(doc);

    const fingers = new Map();
    let moved = false, lastTap = null;
    const on = (type, fn) => doc.addEventListener(type, fn, { capture: true, passive: false });
    const middle = () => {
      const p = [...fingers.values()];
      const c = { x: (p[0].x + p[p.length - 1].x) / 2, y: (p[0].y + p[p.length - 1].y) / 2 };
      return { ...c, gap: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
    };

    on('pointerdown', (e) => {
      onUse();
      if (e.pointerType === 'mouse' && e.button !== 0) return;   // a right click is not a drag
      if (e.isPrimary) { fingers.clear(); moved = false; }   // a lost "up" must not leave a ghost finger
      if (fingers.size >= 2) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      if (fingers.size === 2) { moved = true; lastTap = null; }
    });
    on('pointermove', (e) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      // let go outside the window: the "up" never came, so stop following it
      if (e.pointerType === 'mouse' && e.buttons === 0) { fingers.delete(e.pointerId); return; }
      if (!moved && Math.hypot(e.clientX - f.x0, e.clientY - f.y0) < CAM_ZOOM_SLOP_PX) return;
      moved = true;
      const was = middle();
      f.x = e.clientX;
      f.y = e.clientY;
      const now = middle();
      if (fingers.size === 1 && z.s === 1) return;   // nothing to drag at full view
      const s = was.gap > 0 && now.gap > 0 ? z.s * now.gap / was.gap : z.s;
      set(camZoomTo(z, s, was.x, was.y, now.x, now.y), doc);
    });
    on('pointerup', (e) => {
      if (!fingers.delete(e.pointerId) || moved || fingers.size) return;
      const tap = { x: e.clientX, y: e.clientY, at: Date.now() };
      // two quick taps on the sound or pause button are not a zoom
      if (z.s === 1 && tap.y > doc.documentElement.clientHeight - CAM_ZOOM_CONTROLS_PX) return;
      const v = padded && z.s === 1 && doc.querySelector('video');
      if (v && v.paused) Promise.resolve(v.play()).catch((err) => console.warn('camera: the video would not start', err));
      const twice = lastTap && tap.at - lastTap.at < CAM_ZOOM_TAP_MS
        && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < CAM_ZOOM_TAP_PX;
      lastTap = twice ? null : tap;
      if (twice) set(camZoomTo(z, z.s > 1 ? 1 : CAM_ZOOM_TAP, tap.x, tap.y, tap.x, tap.y), doc);
    });
    on('pointercancel', (e) => { fingers.delete(e.pointerId); lastTap = null; });
    // The end of a drag or pinch is not a click: the player would pause.
    on('click', (e) => {
      if (!moved) return;
      moved = false;
      e.preventDefault();
      e.stopPropagation();
    });
    // A double click is ours: the browser would send the video full screen.
    on('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); });
    // Older iOS zooms the whole page on a pinch whatever touch-action says.
    on('gesturestart', (e) => e.preventDefault());
    on('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); });
    on('wheel', (e) => {
      onUse();
      e.preventDefault();
      const step = Math.exp(-(e.deltaMode ? e.deltaY * 16 : e.deltaY) * (e.ctrlKey ? 0.01 : 0.002));
      set(camZoomTo(z, z.s * step, e.clientX, e.clientY, e.clientX, e.clientY), doc);
    });
    // The picture's shape is known only once the video starts, and a zoom made
    // before that was held to the whole view: bring it back inside the picture.
    ['loadedmetadata', 'resize'].forEach((type) => on(type, (e) => {
      if (e.target && e.target.videoWidth) set(z, doc);
    }));
    // a phone turned sideways: same zoom, back inside the new edges
    if (doc.defaultView) doc.defaultView.addEventListener('resize', () => set(z, doc));
  }

  return {
    add(frame) {
      frame.addEventListener('load', () => {
        let doc = null;
        try { doc = frame.contentDocument; } catch (e) { /* cross-origin: same as null */ }
        if (!doc || !doc.head) {
          console.warn('camera zoom: cannot reach the player page (cross-origin?); no zoom on this camera');
          return;
        }
        wire(doc);
      });
      return frame;
    },
  };
}
