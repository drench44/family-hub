'use strict';

/* Family Hub — the wall page. Polls /api/hub every 60s, renders the calendar +
   per-person chore cards + tiles, and opens full-screen overlays (climate /
   weather / camera iframes, and big calendar / chores views built from this
   page's own DOM) with an idle auto-return. Depends on common.js globals. */

const POLL_MS = 60000;
const CAM_PROBE_MS = 30000;
const CAM_HD_POLL_MS = 700;   // HD-twin liveness RETRY cadence (first check fires immediately)
const CAM_HD_TRIES = 12;      // ~8s budget, then give up and keep the warm stream
const CAM_HD_FADE_MS = 450;   // drop the base after the cross-fade; keep > the .cam-hd-upgrade CSS transition (0.4s)
// Per-attempt timeout for the HD reveal probe: well under J_TIMEOUT_MS (common.js,
// 12s) on purpose. revealHdWhenLive's own ~8s give-up budget (CAM_HD_TRIES x
// CAM_HD_POLL_MS) assumes each attempt resolves quickly; a wedged HD producer
// hanging every attempt for the full 12s would balloon that to minutes instead
// of ~8s, so this is deliberately scoped short relative to the retry loop
// while staying well above the "returns a frame in about a second" happy path.
const CAM_HD_PROBE_TIMEOUT_MS = 3000;

let links = {};
let weatherData = null;   // last /api/tiles/weather payload (native weather card)
let climateData = null;   // last /api/tiles/climate payload (native climate card)
let weatherFails = 0;     // consecutive weather fetch failures (see fetchWeather)
let climateFails = 0;     // consecutive climate fetch failures (see fetchClimate)
let laundryData = null;   // last /api/tiles/laundry payload (native laundry card)
let laundryFails = 0;     // consecutive laundry fetch failures (see fetchLaundry)
let fleetData = null;     // last /api/tiles/fleet payload (native fleet card)
let fleetFails = 0;       // consecutive fleet fetch failures (see fetchFleet)
let lastIntegrations = [];  // last /api/hub integrations block (settings toggles)
const TILE_FAIL_LIMIT = 3;   // keep the last good card until this many in a row
let warnedNoWeatherSlot = false;   // one-time warn: weather_base set, no 'weather' panel
let warnedNoClimateSlot = false;   // one-time warn: climate_base set, no 'climate' panel
let lastPeople = [];      // remember done-counts to fire the celebration once
const celebrated = new Set();

/* Transient iCloud (CalDAV) settings-panel UI state (Settings overlay,
   Integrations section). Deliberately NEVER the password; that only ever
   lives in the #caldav-pw-input's own value, read at submit time and sent
   once. Kept out of poll()'s refresh loop (see renderCaldavPanel) so a
   Connecting…/Testing… state, a form error, or the last test result doesn't
   get wiped mid-interaction (or mid-typing) by a background poll tick;
   it's reset explicitly where that's the right call (disconnect, a fresh
   Settings-overlay open). `collections` is the Calendars picker's discovered
   iCloud calendars + reminder lists (fetchCaldavCollections), starting empty
   until the first fetch resolves - the same empty state a genuinely empty
   account shows (see caldavCollectionsHtml in common.js), UNLESS
   `collectionsError` is set: a failed refresh keeps the last list shown
   (never wipes it to empty on a transient blip) and flags it so the empty
   state, if the list really is empty, reads as "couldn't load" rather than
   "you have zero calendars" - same rule fetchCalWindow follows for the main
   calendar feed. */
let caldavUi = {
  connecting: false, testing: false, testResult: null, formError: '',
  collections: [], collectionsError: false,
  // The Apple ID typed into the not-connected form, carried across the
  // panel's redraws (the "enter both" error, Connecting…, a failed connect all
  // rebuild the inputs and used to wipe it). Never the password: that field
  // simply comes back empty after a redraw.
  user: '',
};

/* ----------------------------------------------------------- clock + night */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function tickClock() {
  const d = new Date();
  const wd = WDAYS[d.getDay()];
  document.getElementById('clock-date').textContent =
    `${wd} ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const hh = d.getHours();
  const h12 = ((hh % 12) || 12);
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  document.getElementById('clock-time').textContent =
    `${h12}:${mm}:${ss}${hh < 12 ? 'am' : 'pm'}`;
  // Dim (the CSS night state) inside the household dim hours, or on the
  // wall while nobody is home (wallDimmed in common.js). One class for both,
  // so whatever night hides or calms, an empty house does the same.
  document.body.classList.toggle('is-night',
    wallDimmed(d, hubData, phoneLayoutActive(), hubDataAt));
  // A wall runs for weeks: re-derive the seasonal look when the date turns, so
  // fall arrives (and leaves) at midnight with no reload. Keyed on the FULL
  // date: a wall asleep from Aug 20 to Sep 20 has the same day-of-month.
  const dayKey = d.toDateString();
  if (dayKey !== lookCheckedDay) {
    lookCheckedDay = dayKey;
    if (typeof refreshLook === 'function') refreshLook(d);
  }
}
let lookCheckedDay = null;

/* --------------------------------------------------------------- calendar */

/* Every event we've seen this session, by id — the detail card reads from
   here whether the row was tapped on the home feed or in the full calendar. */
const evIndex = {};

function indexEvents(evs) {
  (evs || []).forEach((ev) => { evIndex[ev.id] = ev; });
}

/* Old ids from calendar windows that have scrolled into the past are never
   referenced again but would accumulate over a multi-day uptime. Once the index
   grows large, rebuild it from the only two live sources — the home feed and the
   last-fetched month window — which keeps everything currently on screen
   tappable and drops the rest. A no-op until the cap, so normal use is untouched. */
function pruneEvIndex() {
  if (Object.keys(evIndex).length <= 4000) return;
  for (const k in evIndex) delete evIndex[k];
  indexEvents(hubData && hubData.calendar && hubData.calendar.events);
  indexEvents(calWin && calWin.events);
}

function sortDayEvents(evs) {
  return evs.sort((a, b) => (b.all_day - a.all_day) || a.start_ts.localeCompare(b.start_ts));
}

function bucketByDay(evs) {
  const byDay = {};
  (evs || []).forEach((ev) => {
    expandDays(ev).forEach((d) => {       // multi-day all-day events cover
      (byDay[d] = byDay[d] || []).push(ev); // every day of their span
    });
  });
  Object.values(byDay).forEach(sortDayEvents);
  return byDay;
}

/* One event row in the agenda (home card, week view, day drill-in).
   Timed event on its start day:  [rail] 9:30am  Title
   All-day event, or a timed span mid-run: a filled bar in the calendar
   color carrying the title (the same bar the month grid draws), with a
   quiet "day 2 of 4" tag when it is one day of a longer run — so a stay or
   a fair reads as ONE thing across the week, not a stack of identical rows.
   Last day of a timed span: [rail] → 6am  Title (when it ends). */
function eventRow(ev, day) {
  const color = safeColor(eventColor(ev));
  const ended = eventEnded(ev, Date.now());
  const continuation = !ev.all_day && day && (ev.start_ts || '').slice(0, 10) < day;
  const endDay = continuation && day === lastVisibleDay(ev);
  const barDay = ev.all_day || (continuation && !endDay);
  if (barDay) {
    const days = expandDays(ev);
    const total = days.length;
    let tag = '';
    if (total > 1 && day) {
      const n = days.indexOf(day) + 1;
      if (n > 0) tag = `<span class="cal-spantag">day ${n} of ${total}</span>`;
    }
    return `<div class="cal-ev cal-ev-allday" data-eid="${escapeHtml(ev.id)}" role="button" tabindex="0"`
      + ` style="--evc:${escapeHtml(color)};--evi:${inkFor(color)}">`
      + `<span class="cal-title">${escapeHtml(ev.title)}</span>${tag}</div>`;
  }
  const timeCell = continuation
    ? `<span class="cal-time num">→ ${escapeHtml(fmtTime(ev.end_ts))}</span>`
    : `<span class="cal-time num">${escapeHtml(fmtTime(ev.start_ts))}</span>`;
  return `<div class="cal-ev${ended ? ' ended' : ''}" data-eid="${escapeHtml(ev.id)}" role="button" tabindex="0">`
    + `<span class="cal-rail" style="background:${escapeHtml(color)}"></span>`
    + timeCell
    + `<span class="cal-title">${escapeHtml(ev.title)}</span>`
    + `</div>`;
}

/* ------------------------------------------------- the wall follows the day
   From 5pm to midnight the home feed turns to what is left and what is next:
   today's finished events and each person's finished chores fold into one line,
   chores still open come first, and tomorrow takes the highlight once today has
   nothing left. Every card keeps its place. The full calendar and the All
   chores page never fold. Off in Settings: the wall is the same all day. */
const EVENING_HOUR = 17;
const FOLD_OPEN_MS = 2 * 60000;     // a line someone opened folds itself again
const TICK_SETTLE_MS = 20000;       // a chore just ticked keeps its place at least this long
const foldOpen = new Map();         // fold key -> when it was opened
const choreSettle = new Map();      // `day:person:chore` -> { folded, was, at }

/* `day` is the payload's own date: an answer left over from yesterday is not
   this evening's. */
function isEvening(day, now) {
  return featureEnabled('evening') && day === todayISO(now)
    && new Date(now).getHours() >= EVENING_HOUR;
}

function foldIsOpen(key, now) {
  const at = foldOpen.get(key);
  if (at === undefined) return false;
  if (now - at < FOLD_OPEN_MS || !screenQuiet(now)) return true;
  foldOpen.delete(key);
  return false;
}

/* `all` is a person with nothing left today: the line turns into a banner. */
function foldRowHtml(key, label, icons, open, all) {
  return `<button class="fold-row${all ? ' is-all' : ''}" type="button" data-fold="${escapeHtml(key)}" aria-expanded="${open}">`
    + `<span class="fold-check" aria-hidden="true">✓</span><span class="fold-label">${escapeHtml(label)}</span>`
    + (icons ? `<span class="fold-icons" aria-hidden="true">${escapeHtml(icons)}</span>` : '')
    + `<span class="fold-more" aria-hidden="true">${open ? '▴' : '▾'}</span></button>`;
}

/* Nobody has touched this screen for a moment, so rows may move. A row that
   jumps under a finger gets the wrong chore ticked next. */
function screenQuiet(now) { return now - lastInteraction >= TICK_SETTLE_MS; }

/* Where one chore sits: folded away or not. It follows the tick only once the
   tick has stood for TICK_SETTLE_MS and the screen is quiet. The exception is a
   folded chore undone from another device: it comes back in sight at once. Kept
   up all day, so a chore ticked just before 5pm holds its place too. */
function choreFolded(day, pid, ch, now, open) {
  const key = `${day}:${pid}:${ch.id}`;
  const done = !!ch.done;
  let s = choreSettle.get(key);
  if (!s) { s = { folded: done, was: done, at: now }; choreSettle.set(key, s); }
  if (s.was !== done) { s.was = done; s.at = now; }
  if (s.folded && !done && !open) s.folded = false;
  else if (s.folded !== done && now - s.at >= TICK_SETTLE_MS && screenQuiet(now)) s.folded = done;
  return s.folded;
}

/* Runs on every repaint of the chore cards, evening or not. True when they
   should be drawn the evening way; the first switch waits for a quiet screen. */
let choresEveningDay = '';
function settleChores(data, now) {
  for (const k of choreSettle.keys()) if (!k.startsWith(`${data.date}:`)) choreSettle.delete(k);
  data.people.forEach((p) => p.chores.forEach((ch) =>
    choreFolded(data.date, p.person.id, ch, now, foldIsOpen(`chores:${p.person.id}`, now))));
  if (!isEvening(data.date, now)) return false;
  if (screenQuiet(now)) choresEveningDay = data.date;
  return choresEveningDay === data.date;
}

function eveningChores(p, day, now, rowHtml) {
  const key = `chores:${p.person.id}`;
  const open = foldIsOpen(key, now);
  const isFolded = (ch) => (choreSettle.get(`${day}:${p.person.id}:${ch.id}`) || {}).folded;
  const rows = (list) => list.map(rowHtml).join('');
  const folded = p.chores.filter(isFolded);
  if (!folded.length) return rows(p.chores);
  // one unticked inside the open line stays where the finger is, but the line
  // never counts it as done
  const n = folded.filter((ch) => ch.done).length;
  return rows(p.chores.filter((ch) => !isFolded(ch)))
    + foldRowHtml(key, n === p.chores.length ? `All ${n} done` : `${n} done`,
      open ? '' : folded.map((ch) => ch.icon || '').join(' ').trim(), open, n === p.chores.length)
    + (open ? rows(folded) : '');
}

/* An event saved with no end ends the moment it starts: give it an hour. */
const NO_END_GRACE_MS = 3600000;
function eveningOver(ev, now) {
  const noEnd = !ev.end_ts || ev.end_ts === ev.start_ts;
  return eventEnded(ev, noEnd ? now - NO_END_GRACE_MS : now);
}

/* Today's card on the home feed in the evening: what is still to come, then one
   line for what is over. */
function eveningTodayRows(evs, day, now) {
  const over = evs.filter((ev) => eveningOver(ev, now));
  const left = evs.filter((ev) => !eveningOver(ev, now));
  // an all-day event, or a stay that began before today and runs past tonight,
  // still shows but does not keep the highlight here: a week of "PTO" would
  // never let tomorrow have it. Tonight's party ending at 1am does keep it.
  const holds = left.filter((ev) => !ev.all_day
    && !(String(ev.start_ts).slice(0, 10) < day && String(ev.end_ts || '').slice(0, 10) > day)).length;
  const row = (ev) => eventRow(ev, day);
  if (!over.length) return { html: left.map(row).join(''), left: holds };
  const open = foldIsOpen('events', now);
  return { left: holds, html: left.map(row).join('')
    + foldRowHtml('events', `${over.length} earlier today`, '', open)
    + (open ? over.map(row).join('') : '') };
}

function toggleFold(key) {
  if (foldIsOpen(key, Date.now())) foldOpen.delete(key);
  else foldOpen.set(key, Date.now());
  if (!hubData) return;
  if (key === 'events') renderCalendar(hubData);
  else renderPeople(hubData);
  // the repaint replaced the button: keyboard focus stays on it
  const btn = [...document.querySelectorAll('.fold-row')].find((b) => b.dataset.fold === key);
  if (btn) btn.focus({ preventScroll: true });
}

/* Agenda list over [startStr, startStr+maxDays). `skipEmptyAfter` keeps the
   home feed compact (empty days beyond tomorrow vanish); the full calendar
   shows every day. `win` (optional, the calendar payload's sync window) marks
   an empty day that falls OUTSIDE it as "not synced" rather than "nothing
   scheduled": the day browser can page past the synced range (issue #37),
   and a genuinely free day must stay visually distinct from one Google was
   never asked about. `win` is optional (not every caller has fetched a
   calendar payload with a `window` field) and a missing/omitted one simply
   never marks anything (isDayOutsideWindow fails open). The 5-day home feed
   passes its own calendar.window too, and CAN trip it: the window is capped by
   what the last successful sync actually covered, so before the first one lands
   — a fresh install, a failing source, a fetch that failed with nothing cached —
   it is empty and even tomorrow hatches. That is deliberate: a day nobody
   fetched must never read as free, on the home feed least of all. */
function agendaHtml(events, startStr, todayStr, maxDays, skipEmptyAfter, win, evening) {
  const byDay = bucketByDay(events);
  // `evening` ({ now, sure }) comes from the home feed after 5pm, else unset.
  // Today is only called over when the calendar can vouch for it (`sure`).
  let html = '', todayOver = false;
  for (let i = 0; i < maxDays; i++) {
    const d = addDays(startStr, i);
    const evs = byDay[d] || [];
    if (skipEmptyAfter != null && i >= skipEmptyAfter && evs.length === 0) continue;
    const isToday = d === todayStr;
    const unsynced = evs.length === 0 && isDayOutsideWindow(d, win);
    const tonight = evening && isToday && evs.length ? eveningTodayRows(evs, d, evening.now) : null;
    if (evening && isToday) todayOver = evening.sure && !isDayOutsideWindow(d, win) && !(tonight && tonight.left);
    const mark = isToday ? (todayOver ? ' is-over' : ' is-today')
      : todayOver && d === addDays(todayStr, 1) ? ' is-next' : '';
    html += `<div class="card cal-day${mark}${unsynced ? ' cal-day-unsynced' : ''}" data-day="${d}">`
      + dayHeadHtml(d, todayStr)
      + (tonight ? tonight.html : evs.length ? evs.map((ev) => eventRow(ev, d)).join('')
        : unsynced
          ? `<div class="cal-empty">not synced yet — this day is past the synced window</div>`
          : `<div class="cal-empty">nothing scheduled</div>`)
      + `</div>`;
  }
  return html;
}

function calStatusNote(cal) {
  // Branch logic lives in common.js calStatusMessage (pure, tested).
  const msg = calStatusMessage(cal.status);
  return msg ? `<div class="cal-note">${escapeHtml(msg)}</div>` : '';
}

/* The ONE section header, generated one way for every section (Task 2). Emits
   the shared `.shead` markup — a tick, the label, and (only when BOTH an overlay
   key and an expand label are given) a `.expand` button that opens that overlay.
   The ⛶ glyph is prepended here, so callers pass clean labels. Every
   config/user-derived value (label, expandLabel, overlay) is escaped — panelHtml
   feeds config-derived p.label / p.id through here. */
function sectionHead(label, { overlay, expandLabel, chip, extra } = {}) {
  const chipHtml = chip ? `<span class="shead-chip">${escapeHtml(chip)}</span>` : '';
  // `extra` is caller-built markup for buttons that sit before the expand
  // button (the Chores card's ✈ Trip). Never pass data-derived text in it.
  const act = (overlay && expandLabel)
    ? `<span class="act">${extra || ''}<button class="expand" type="button"`
      + ` data-overlay="${escapeHtml(overlay)}">⛶ ${escapeHtml(expandLabel)}</button></span>`
    : '';
  return `<div class="shead"><span class="tick"></span><h2>${escapeHtml(label)}</h2>${chipHtml}${act}</div>`;
}

function renderCalendar(data, now = Date.now()) {
  const st = data.calendar.status || {};
  const sure = st.ok !== false && !st.degraded && !st.needs_auth;
  indexEvents(data.calendar.events);
  const host = document.getElementById('cal');
  const html = sectionHead('Calendar', { overlay: 'calendar', expandLabel: 'Month view' })
    + calStatusNote(data.calendar)
    + '<div class="cal-box"><div class="cal-scroll"><div class="cal-days">'
    + agendaHtml(data.calendar.events, data.date, data.date, 5, 2, data.calendar.window,
      isEvening(data.date, now) ? { now, sure } : undefined)
    + '</div></div><button class="cal-more" type="button" hidden></button></div>';
  // Repaint only when something changed: a refresh must not take the list out
  // from under a finger that is scrolling it. A new day starts at the top.
  if (html !== calShown.html) {
    const was = calScroller();
    const keep = was && calShown.date === data.date ? was.scrollTop : 0;
    host.innerHTML = html;
    calShown = { html, date: data.date };
    const el = calScroller();
    if (el) {
      if (el.addEventListener) el.addEventListener('scroll', calScrolled, { passive: true });
      fitCalendar();
      if (keep) el.scrollTop = keep;
    }
  }
  fitCalendar();
}

/* The wall's calendar is a box that scrolls inside, so the to-dos under it are
   always on the screen. It takes whatever height the to-dos leave. A pill names
   the days below its edge, and turns into the way back once they are read. On
   a phone the page itself scrolls and none of this applies. */
const CAL_BOX_MIN = 260;       // px: today stays readable however long the to-dos get
const CAL_BOX_EDGE = 16;       // px left under the to-dos
const CAL_PILL_ZONE = 56;      // px at the foot of the box the pill covers
const CAL_BACK_MS = 60 * 1000; // left alone this long, it goes back to today
let calShown = { html: null, date: '' };
let calBackTimer = null;

function calScroller() {
  const host = document.getElementById('cal');
  return host && host.querySelector ? host.querySelector('.cal-scroll') : null;
}

/* Heights are measured on the page and set in the wall's own pixels, which
   differ when a laptop shows the wall shrunk to fit (fitWall). */
function fitCalendar() {
  const el = calScroller(), days = el && el.firstElementChild;
  if (!days || !el.getBoundingClientRect) return;
  const box = el.parentElement;
  const wrap = document.querySelector('.wrap'), scale = Number(wrap && wrap.style.zoom) || 1;
  const todo = document.getElementById('todo-slot');
  const todoH = todo ? todo.getBoundingClientRect().height : 0;
  const top = el.getBoundingClientRect().top + (window.scrollY || 0);
  const room = Math.floor((window.innerHeight - top - todoH) / scale) - (todoH ? 24 : 0) - CAL_BOX_EDGE;
  // boxed, the days carry the pill's room at their foot (styles.css .cal-days)
  const need = days.getBoundingClientRect().height / scale - (box.classList.contains('is-boxed') ? CAL_PILL_ZONE : 0);
  const boxed = !phoneLayoutActive() && need > Math.max(room, CAL_BOX_MIN);
  box.classList.toggle('is-boxed', boxed);
  el.style.maxHeight = boxed ? `${Math.max(room, CAL_BOX_MIN)}px` : '';
  paintCalMore();
}

// A look, columns or layout change moves the room without a poll.
function watchCalendarRoom() {
  if (typeof MutationObserver !== 'function') return;
  new MutationObserver(() => fitCalendar()).observe(document.documentElement,
    { attributes: true, attributeFilter: ['data-look', 'data-layout', 'data-theme', 'data-cols'] });
}

function paintCalMore() {
  const el = calScroller(), box = el && el.parentElement, btn = box && box.querySelector('.cal-more');
  if (!btn) return;
  const boxed = box.classList.contains('is-boxed');
  const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
  let text = '';
  if (boxed && atEnd) text = '▲ Back to today';
  else if (boxed) {
    const edge = el.getBoundingClientRect().bottom - CAL_PILL_ZONE;
    const below = [...el.querySelectorAll('.cal-day')].filter((c) => c.getBoundingClientRect().bottom > edge)
      .map((c) => new Date(`${c.dataset.day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' }));
    text = `▼ More below${below.length ? `: ${below.join(', ')}` : ''}`;
  }
  box.classList.toggle('is-end', boxed && atEnd);
  btn.hidden = !text;
  if (btn.textContent !== text) btn.textContent = text;
}

function calScrollTo(top) {
  const el = calScroller();
  if (!el) return;
  let still = false;
  try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* glide */ }
  if (el.scrollTo) el.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
  else el.scrollTop = top;
}

function calScrolled() {
  paintCalMore();
  clearTimeout(calBackTimer);
  calBackTimer = null;
  const el = calScroller();
  // a screen set to stay where it was left (Settings, Display) stays here too
  if (!el || el.scrollTop <= 0 || !idleReturnEnabled()) return;
  calBackTimer = setTimeout(() => { calBackTimer = null; calScrollTo(0); }, CAL_BACK_MS);
}

/* The pill: on to the first day that is not fully showing, or back to today. */
function calMoreTap() {
  const el = calScroller();
  if (!el) return;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) { calScrollTo(0); return; }
  const box = el.getBoundingClientRect(), scale = box.height / el.clientHeight || 1;
  const next = [...el.querySelectorAll('.cal-day')].map((c) => c.getBoundingClientRect())
    .find((r) => r.bottom > box.bottom - CAL_PILL_ZONE);
  const by = next ? (next.top - box.top) / scale - 10 : 0;
  // a day taller than the box is already at the top: move on by a screenful
  calScrollTo(el.scrollTop + (by > 4 ? by : el.clientHeight - CAL_PILL_ZONE - 40));
}

/* ---------------------------------------------------- full calendar view */

/* State for the full-screen calendar: month grid <-> agenda week <-> one-day
   drill-in, paging over the synced window (cal past/future days). */
const calState = { mode: 'month', y: 0, m: 0, weekStart: '', day: '' };
let calWin = null;    // {status, events} — the full cached window

async function fetchCalWindow() {
  try {
    calWin = await j('/api/calendar?days=400&past=45');
    indexEvents(calWin.events);
  } catch (e) {
    // failedCalWindow (common.js) decides what a failure looks like: keep the
    // cached events under a downgraded status, or — with nothing cached — an
    // EMPTY window so no day renders as confidently free. Pure and unit-tested
    // there; this stays the thin I/O shell.
    console.warn('calendar window refresh failed; keeping cached events', e);
    calWin = failedCalWindow(calWin, (e && e.message) ? String(e.message) : '',
                             todayISO());
  }
}

/* `win` (the calendar payload's sync window, optional) marks a cell OUTSIDE it
   as "not synced" (issue #37): the month view can page arbitrarily far past
   the range the backend actually caches, and an out-of-window day rendered
   the same as an in-window free day is a confident-but-wrong "nothing here":
   the family would trust an empty grid Google actually has events on. Only an
   in-month, EMPTY, out-of-window cell is marked: same rule as agendaHtml for
   "empty" (the backend never caches events past its own window, so a stray
   cached event on an out-of-window day never happens in practice, but this
   keeps one from rendering under a contradictory "not synced" mark); and
   `.mg-out` (adjacent-month padding, already opacity-dimmed) is excluded so
   the mark is never rendered at .mg-out's low opacity, which would make the
   hatch and caption nearly illegible right where they're least needed (the
   grid's own filler cells, not the page the family is actually reading). */
const MONTH_MAX_LANES = 4;   // event rows per week before "+N more" (matches the CSS row template)

function monthCellHtml(cell, col, hasEvents, todayStr, win) {
  const unsynced = cell.inMonth && !hasEvents && isDayOutsideWindow(cell.date, win);
  const cls = ['mg-day'];
  if (!cell.inMonth) cls.push('mg-out');
  if (cell.date === todayStr) cls.push('mg-today');
  if (col === 0 || col === 6) cls.push('mg-weekend');
  if (unsynced) cls.push('mg-unsynced');
  const dayNum = Number(cell.date.slice(8, 10));
  const label = dayNum === 1 ? `${MONTH_NAMES[Number(cell.date.slice(5, 7)) - 1].slice(0, 3)} 1` : String(dayNum);
  return `<div class="${cls.join(' ')}" style="grid-column:${col + 1}" data-date="${cell.date}" role="button" tabindex="0">`
    + `<span class="mg-num num">${label}</span>`
    + (unsynced ? `<span class="mg-unsynced-mark">not synced</span>` : '')
    + `</div>`;
}

/* One week row: 7 day cells span every grid row as the backdrop; events sit
   on top in lanes — all-day / multi-day runs as one bar across the columns
   they cover (clipped to an arrow where they carry into the next week), timed
   events as dot + time + title. Past MONTH_MAX_LANES a per-day "+N more" chip
   opens the day. */
function monthWeekHtml(cells, events, todayStr, win) {
  const days = cells.map((c) => c.date);
  const items = assignLanes(events, days);
  const covered = new Set();
  const overflow = new Array(7).fill(0);
  items.forEach((it) => {
    for (let c = it.c0; c <= it.c1; c++) {
      covered.add(days[c]);
      if (it.lane >= MONTH_MAX_LANES) overflow[c]++;
    }
  });
  const cellHtml = cells.map((c, i) => monthCellHtml(c, i, covered.has(c.date), todayStr, win)).join('');
  const evHtml = items.filter((it) => it.lane < MONTH_MAX_LANES).map((it) => {
    const color = safeColor(eventColor(it.ev));
    const place = `grid-column:${it.c0 + 1} / ${it.c1 + 2};grid-row:${it.lane + 2}`;
    const eid = escapeHtml(it.ev.id);
    const title = escapeHtml(it.ev.title);
    if (it.bar) {
      const cls = ['mg-bar'];
      if (it.contL) cls.push('mg-bar-contl');
      if (it.contR) cls.push('mg-bar-contr');
      return `<span class="${cls.join(' ')}" data-eid="${eid}" role="button" tabindex="0"`
        + ` style="${place};--evc:${escapeHtml(color)};--evi:${inkFor(color)}">`
        + `<span class="mg-bar-title">${title}</span></span>`;
    }
    const ended = eventEnded(it.ev, Date.now());
    return `<span class="mg-ev${ended ? ' ended' : ''}" data-eid="${eid}" role="button" tabindex="0" style="${place}">`
      + `<span class="mg-dot" style="background:${escapeHtml(color)}"></span>`
      + `<span class="mg-ev-time num">${escapeHtml(fmtTime(it.ev.start_ts))}</span>`
      + `<span class="mg-ev-title">${title}</span></span>`;
  }).join('');
  const moreHtml = overflow.map((n, i) => n > 0
    ? `<span class="mg-more" data-date="${days[i]}" role="button" tabindex="0" style="grid-column:${i + 1};grid-row:${MONTH_MAX_LANES + 2}">+${n} more</span>`
    : '').join('');
  return `<div class="mg-week">${cellHtml}${evHtml}${moreHtml}</div>`;
}

function monthHtml(y, m, events, todayStr, win) {
  const heads = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    .map((d) => `<span class="mg-head">${d}</span>`).join('');
  const grid = monthGrid(y, m);
  let weeks = '';
  for (let w = 0; w < grid.length / 7; w++) {
    weeks += monthWeekHtml(grid.slice(w * 7, w * 7 + 7), events, todayStr, win);
  }
  return `<div class="mgrid"><div class="mg-heads">${heads}</div>${weeks}</div>`;
}

function calNavHtml(title) {
  const seg = (mode, label) => {
    const active = calState.mode === mode
      || (mode === 'month' && calState.mode === 'day');
    return `<button class="seg-btn${active ? ' active' : ''}"`
      + ` type="button" data-calview="${mode}">${label}</button>`;
  };
  return `<div class="cal-nav">`
    + `<button class="cal-nav-btn" type="button" data-calnav="prev">‹</button>`
    + `<button class="cal-nav-btn cal-nav-today" type="button" data-calnav="today">Today</button>`
    + `<button class="cal-nav-btn" type="button" data-calnav="next">›</button>`
    + `<span class="cal-nav-title">${escapeHtml(title)}</span>`
    + `<span class="spacer"></span>`
    + `<div class="segmented">${seg('month', 'Month')}${seg('agenda', 'Week')}</div>`
    + `</div>`;
}

function renderCalFull() {
  const host = document.getElementById('cal-full');
  if (!host) return;
  const todayStr = data_date || todayISO();
  const events = (calWin && calWin.events) || [];
  // The backend's actual sync range (issue #37). With NO window known, claim
  // nothing rather than failing open: an unknown range rendered as a free month
  // is the confident lie this whole surface exists to prevent. An empty window
  // (to before from) hatches every day, which is exactly what we know.
  const win = (calWin && calWin.window) || emptyWindow(todayStr);
  let title = '';
  let body = '';
  if (calState.mode === 'day') {
    // Title from the drilled-in DAY, not calState.y/m: tapping a leading/trailing
    // padding cell (an adjacent month's day) opens that day while y/m still hold
    // the grid's month, which would mislabel the header.
    title = monthName(Number(calState.day.slice(0, 4)), Number(calState.day.slice(5, 7)));
    body = `<button class="cal-back" type="button" data-calback="1">‹ back to month</button>`
      + agendaHtml(events, calState.day, todayStr, 1, null, win);
  } else if (calState.mode === 'agenda') {
    title = monthName(calState.y, calState.m);
    body = agendaHtml(events, calState.weekStart, todayStr, 7, null, win);
  } else {
    title = monthName(calState.y, calState.m);
    body = monthHtml(calState.y, calState.m, events, todayStr, win);
  }
  host.innerHTML = calStatusNote(calWin || { status: {} })
    + calNavHtml(title) + `<div class="cal-body">${body}</div>`;
}

/* Which view the calendar overlay opens on. The wall opens on the month grid;
   a phone opens on the text-rich Week (agenda) list instead, because the grid's
   7 columns are too narrow for event titles there (the phone CSS hides them —
   styles.css) and a month of unlabeled color strips is useless on a phone.
   Mirrors the CSS phone split EXACTLY: data-layout="desktop" forces the wall at
   any width, otherwise the max-width:1000px query decides — read once at open
   time. Unlike theme.js's layout stamp (which must survive hub.js not running),
   the calendar overlay is JS-built and never exists without hub.js, so reading
   matchMedia here breaks no "works without JS" invariant. Fails safe to the
   month grid where matchMedia is unavailable (e.g. the test DOM). */
function calDefaultMode() {
  if (document.documentElement.getAttribute('data-layout') === 'desktop') return 'month';
  const mq = window.matchMedia && window.matchMedia('(max-width: 1000px)');
  return mq && mq.matches ? 'agenda' : 'month';
}

function calGoToday() {
  const todayStr = data_date || todayISO();
  calState.y = Number(todayStr.slice(0, 4));
  calState.m = Number(todayStr.slice(5, 7));
  calState.weekStart = todayStr;
  calState.day = todayStr;
}

function calNav(dir) {
  if (dir === 'today') { calGoToday(); if (calState.mode === 'day') calState.mode = 'month'; renderCalFull(); return; }
  const step = dir === 'next' ? 1 : -1;
  if (calState.mode === 'agenda') {
    calState.weekStart = addDays(calState.weekStart, step * 7);
    calState.y = Number(calState.weekStart.slice(0, 4));
    calState.m = Number(calState.weekStart.slice(5, 7));
  } else {
    const s = shiftMonth(calState.y, calState.m, step);
    calState.y = s.y; calState.m = s.m;
    if (calState.mode === 'day') calState.mode = 'month';
  }
  renderCalFull();
}

/* ------------------------------------------------------ event detail card */

// Bumped by every open and close of the shared #ev-modal shell, so a wallet
// box still loading never lands over another card or after a close.
let walletPaySeq = 0;

function openEventDetail(eid) {
  const ev = evIndex[eid];
  if (!ev) return;
  walletPaySeq++;          // a wallet box still loading must not replace this card
  const color = safeColor(eventColor(ev));
  const todayStr = data_date || '';
  const dayLine = `${dayLabel(ev.start_ts.slice(0, 10), todayStr)} · ${fmtTimeRange(ev)}`;
  const loc = ev.location
    ? `<div class="ev-loc">📍 ${escapeHtml(ev.location)}</div>` : '';
  let desc = '';
  if (ev.description) {
    const text = descToText(ev.description);
    const trimmed = text.length > 700 ? `${text.slice(0, 700)}…` : text;
    if (trimmed) desc = `<div class="ev-desc">${escapeHtml(trimmed)}</div>`;
  }
  const chip = ev.label
    ? `<span class="ev-chip pname" style="border-color:${escapeHtml(color)};--pn:${escapeHtml(color)}">${escapeHtml(ev.label)}</span>`
    : '';
  document.getElementById('ev-card').innerHTML =
    `<button class="ev-close" type="button" aria-label="Close">✕</button>`
    + `<div class="ev-rail" style="background:${escapeHtml(color)}"></div>`
    + `<div class="ev-title">${escapeHtml(ev.title)}</div>`
    + `<div class="ev-when num">${escapeHtml(dayLine)}</div>`
    + chip + loc + desc;
  document.getElementById('ev-modal').classList.remove('hidden');
  dialogOpened('ev-modal', document.getElementById('ev-card').querySelector('.ev-close'));
  // Armed with or without an overlay: a card opened from the home feed and
  // left up must still drift home, or wallBusy() holds off a deploy forever.
  armIdle();
}

function closeEventDetail() {
  walletPaySeq++;          // nor reopen after the shell was closed
  const m = document.getElementById('ev-modal');
  m.classList.add('hidden');
  m.setAttribute('aria-label', 'Event details');   // the wallet box renames it
  dialogClosed('ev-modal');
}

/* "Pay <name>": a tap on a card's wallet opens it in the event card's
   shell, with the latest balance and summary from /api/rewards. */
async function openWalletPay(pid) {
  const seq = ++walletPaySeq;
  let st;
  try {
    st = await j('/api/rewards');
  } catch (e) {
    if (seq === walletPaySeq) showToast(`Couldn’t load the wallet. ${e.message || ''}`.trim());
    return;
  }
  if (seq !== walletPaySeq) return;
  const k = (st.people || []).find((p) => Number(p.id) === Number(pid));
  if (!k) { showToast('Couldn’t find that wallet. Try again.'); return; }
  const m = document.getElementById('ev-modal');
  document.getElementById('ev-card').innerHTML = walletPayCardHtml(k, st.today);
  m.setAttribute('aria-label', `Pay ${k.name}`);
  m.classList.remove('hidden');
  const paid = document.querySelector('#ev-card [data-wallet-paid]');
  dialogOpened('ev-modal', paid && !paid.disabled ? paid : document.querySelector('#ev-card .ev-close'));
  armIdle();
}

async function walletPaid(btn) {
  const pid = Number(btn.dataset.walletPaid);
  const shown = Number(btn.dataset.walletCents);
  const seq = walletPaySeq;  // still this box? (any close or other card bumps it)
  btn.disabled = true;       // a double tap must not send a second payout
  try {
    // the amount on screen goes along: if the wallet changed since, the
    // server pays nothing and says what it holds now
    const r = await jParent(`/api/rewards/payout/${pid}?expect=${shown}`, { method: 'POST' },
      'Marking a wallet paid needs a parent.');
    closeEventDetail();
    showToast(payoutToastText(r && r.paid, data_date));
  } catch (ex) {
    if (ex && ex.status === 409 && ex.detail && ex.detail.balance_changed) {
      const now = Math.round(Number(ex.detail.balance_cents) || 0);
      if (shown > 0 && now === 0) {
        // already paid: an earlier tap whose reply was lost, or another screen
        if (walletPaySeq === seq) closeEventDetail();
        showToast('This wallet is already paid. It’s back to $0.');
        await poll();
        return;
      }
      // show the amount it holds now; nothing was paid
      if (walletPaySeq === seq) await openWalletPay(pid);
      showToast(`The wallet changed to ${formatCents(now)}. Nothing was paid. Check the amount, then tap Paid again.`);
    } else {
      await walletPayFailed(pid, shown, btn, ex, seq);
    }
    return;
  }
  await poll();
}

/* Paid failed with no answer we can trust (a dropped connection can lose the
   reply to a payout that went through). Look at the wallet again: empty now
   means it was paid; otherwise say what went wrong and show the box afresh. */
async function walletPayFailed(pid, shown, btn, ex, seq) {
  let k = null;
  try {
    const st = await j('/api/rewards');
    k = (st.people || []).find((p) => Number(p.id) === pid) || null;
  } catch (e) { /* still unreachable: say what the payout said */ }
  if (k && shown > 0 && Math.round(Number(k.balance_cents) || 0) === 0) {
    // paid: this tap's lost reply, or another screen; either way it's $0 now
    if (walletPaySeq === seq) closeEventDetail();
    showToast(`${k.name}'s wallet is already paid. It’s back to $0.`);
    await poll();
    return;
  }
  btn.disabled = false;
  showToast(ex.message);
  // still this box: show what the wallet holds now
  if (k && walletPaySeq === seq) await openWalletPay(pid);
}

/* --------------------------------------------------------------- people */

function weekStripHtml(week, outcomes) {
  // With the chore wallet on, a day a shield saved shows as its own "saved"
  // cell (outcomes is the wallet's 7-day list, oldest first, like week).
  return `<div class="week-strip">` + week.map((st, i) => {
    const today = i === week.length - 1 ? ' ws-today' : '';
    const shown = outcomes && outcomes[i] === 'saved' ? 'saved' : st;
    return `<span class="ws-cell ws-${shown}${today}"></span>`;
  }).join('') + `</div>`;
}

function choreRowHtml(ch, firstName, opts = {}) {
  // `day` is the date these rows show. A tappable row carries it, so a tap
  // writes to the day on screen (see toggleChore), not whatever data_date a
  // later poll moved on to.
  const { readonly = false, editing = false, nameById = null, day = '' } = opts;
  const icon = ch.icon ? `<span class="chore-icon">${escapeHtml(ch.icon)}</span>` : '';
  // a weekly turn says whose week it is ("↻ Ruby's week"); a per-time turn
  // keeps the plain "↻ Ruby"
  const rot = ch.rot
    ? `<span class="chore-rot">↻&nbsp;${escapeHtml(firstName)}${ch.rot_week ? '’s week' : ''}</span>` : '';
  // Backup's card: this row is standing in for an away person's fixed chore
  // (chores.py tags it covering_for=<away person id>). Resolve the name from
  // the people list the caller built (nameById) rather than trusting a raw id
  // straight into markup — same escapeHtml discipline as every other name sink.
  const coveringName = ch.covering_for != null && nameById ? nameById.get(ch.covering_for) : null;
  const covering = coveringName
    ? `<span class="chore-covering">covering for ${escapeHtml(coveringName)}</span>` : '';
  const cls = `chore-row${ch.done ? ' done' : ''}${readonly ? ' readonly' : ''}${editing ? ' is-editing' : ''}`;
  const body = `<span class="chore-check">✓</span>`
    + `<span class="chore-body">${icon}<span class="chore-title"><span>${escapeHtml(ch.title)}</span></span>${rot}${covering}${choreMoneyHtml(ch)}</span>`;
  if (readonly) return `<div class="${cls}">${body}</div>`;   // past/future: look, don't touch
  // finished earlier, then paused or edited off today: stays done, not tappable
  if (ch.locked && !editing) return `<div class="${cls} locked" title="Finished before it came off today's plan">${body}</div>`;
  // edit mode: the tap opens the editor (Task 5), it does NOT complete the
  // chore — so the row carries data-edit-chore, never data-chore. The trash
  // control is a plain <span> (not a nested <button>, which is invalid inside a
  // button); its data-del-chore is checked BEFORE data-edit-chore in the click
  // handler, so tapping delete opens the confirm, never the editor.
  if (editing) return `<button class="${cls}" type="button" data-edit-chore="${ch.id}">`
    + body
    + `<span class="chore-edit-hint" aria-hidden="true">✎</span>`
    + `<span class="chore-del" data-del-chore="${ch.id}"`
    + ` aria-label="Delete ${escapeHtml(ch.title)}">🗑</span>`
    + `</button>`;
  const dayAttr = day ? ` data-date="${escapeHtml(day)}"` : '';
  return `<button class="${cls}" type="button" data-chore="${ch.id}"${dayAttr}>${body}</button>`;
}

// What a tap on the badge says: "Ava's streak badges: 100 days (2 times).
// 230 days in a row so far." The last part only when the card shows less,
// because its count started over at 100.
function badgesText(name, r) {
  const n = (v, or) => Math.floor(Number(v)) || or;
  return `${name}’s streak badges: ` + r.badges.map((b) =>
    `${n(b.at, 0)} days${n(b.times, 1) > 1 ? ` (${n(b.times, 1)} times)` : ''}`).join(', ') + '.'
    + (n(r.run, 0) > n(r.streak, 0) ? ` ${n(r.run, 0)} days in a row so far.` : '');
}

// One gold seal where the 🔥 was, with the longest streak bonus ever reached,
// "×2" when it was reached twice, "+2" when there are others too. It takes no line of its own (space on the card
// is tight) and stays when a streak breaks. A tap lists them all.
function badgesHtml(r, name) {
  const list = r && !r.error && Array.isArray(r.badges) ? r.badges : [];
  if (!list.length) return '';
  const top = Math.max(...list.map((b) => Math.floor(Number(b.at)) || 0));
  const all = list.reduce((n, b) => n + (Math.floor(Number(b.times)) || 1), 0);
  const more = all < 2 ? '' : list.length > 1 ? `+${all - 1}` : `×${all}`;
  const say = escapeHtml(badgesText(name, r));
  return `<button type="button" class="badge${top > 999 ? ' long' : ''}" data-badges="${say}" title="${say}" aria-label="${say}">`
    + `<span aria-hidden="true">${top}</span>${more ? `<i aria-hidden="true">${more}</i>` : ''}</button>`;
}

function personCardHtml(p, opts = {}) {
  const { readonly = false, editing = false, nameById = null, day = '', eveningNow } = opts;
  const first = (p.person.name || '').split(' ')[0];
  // The 🔥 count is chore-days finished in a row (a day with no chores neither
  // counts nor breaks it; see chores.streak), NOT today's completed count. The
  // tooltip spells this out since the bare number can't; no visible sub-label.
  // An away day is rest-day-neutral (see chores.streak/week_strip), so the
  // streak keeps showing even while away — it hasn't broken, it's paused.
  // With the chore wallet on, the head shows the wallet streak (calendar
  // days toward the next goal, plus shields) instead, from p.reward.
  const wallet = p.reward && !p.reward.error;
  const streak = wallet ? rewardHeadHtml(p.reward, editing ? '' : badgesHtml(p.reward, first))
    : p.streak >= 2
      ? `<span class="chip-streak" title="${p.streak} chore days finished in a row (a day with no chores neither counts nor breaks it)">`
        + `🔥 ${p.streak}</span>` : '';
  let rows;
  if (p.away) {
    // Away: their fixed chores are reassigned to a backup (or paused) and
    // rotations skip them, so p.chores is normally empty for this entry — a
    // bare "nothing this day"/"0/0" would misreport a rest day as an away one.
    // Show the badge instead; static, no animation. Any rows that DO survive
    // still render under it: a one-time chore nobody could cover stays with
    // its away owner (chores.plan_rows keeps a dated commitment rather than
    // destroying it), and hiding it would lose the task entirely.
    rows = `<div class="away-badge">Away ✈️</div>`
      + p.chores.map((ch) => choreRowHtml(ch, first, { readonly, editing, nameById, day })).join('');
  } else {
    rows = p.chores.length
      ? (eveningNow
        ? eveningChores(p, day, eveningNow, (ch) => choreRowHtml(ch, first, { nameById, day }))
        : p.chores.map((ch) => choreRowHtml(ch, first, { readonly, editing, nameById, day })).join(''))
      : (editing ? '' : `<div class="cal-empty">nothing this day</div>`);
  }
  // edit mode grows a per-person "+ Add chore" row (wired in Task 5); it's the
  // only way to reach the add editor for a person, so it shows even for someone
  // with no chores yet, and even while they're away, or a whole-family trip would
  // lock the whole chore editor until the family got home.
  const addRow = editing
    ? `<button class="chore-row chore-add" type="button" data-add-chore="${p.person.id}">`
      + `<span class="chore-check chore-add-plus">+</span>`
      + `<span class="chore-body"><span class="chore-title">Add chore</span></span>`
      + `</button>`
    : '';
  // the last week before a bonus glows a little more each day (--near), and
  // the day it lands turns the card gold
  const live = !readonly && !editing;
  const near = live ? bonusCountdown(p.reward) : null;
  const replay = live ? momentReplayHtml(p.reward, p.person.id) : '';
  // everything ticked for today: the card wears a ring in the person's color.
  // Not on a stale answer left up past midnight.
  const allDone = live && day === todayISO(eveningNow || Date.now()) && !p.away && p.chores.length > 0 && p.chores.every((ch) => ch.done);
  const mood = (allDone ? ' card-done' : '') + (replay ? ' card-gold' : near ? ' card-near' : '');
  // --pc drives the done check + strike color: completion wears YOUR color
  return `<div class="card person-card${editing ? ' is-editing' : ''}${mood}" data-person="${p.person.id}" style="--pc:${safeColor(p.person.color)}${near ? `;--near:${8 - near.days}` : ''}">`
    + `<div class="person-head">`
    + `<span class="person-name pname" style="--pn:${safeColor(p.person.color)}">${escapeHtml(p.person.name)}</span>`
    + streak
    + weekStripHtml(p.week, wallet ? p.reward.outcomes7 : null)
    + `</div>`
    + replay
    + shieldOfferHtml(p.reward, p.person.id, { readonly, editing })
    + rows
    + addRow
    // another day whose goal tags and pay couldn't be worked out: say so,
    // so a row with no tag never reads as "pays nothing"
    + (p.pay_unknown ? `<div class="wallet-line wallet-down">Pay and goal tags unavailable right now</div>` : '')
    + walletLineHtml(p.reward, readonly ? null : p.person.id)
    + `</div>`;
}

/* ------------------------------------------------- full chores day browser */

const choreState = { day: '', editing: false };

function choresNavHtml() {
  const todayStr = data_date;
  const label = dayLabel(choreState.day, todayStr);
  // The Edit/Done toggle only appears on today — history isn't editable.
  const editToggle = choreState.day === data_date
    ? `<span class="spacer"></span>`
      // while editing, a chore for anyone (or for several people) starts here;
      // the per-person "+ Add chore" rows stay for "one more for Ava"
      + `<button class="cal-nav-btn ch-trip" type="button" data-trip-open="1">✈ Trip</button>`
      + (choreState.editing
        ? `<button class="cal-nav-btn ch-new" type="button" data-add-chore="">+ New chore</button>` : '')
      + `<button class="cal-nav-btn ch-edit-toggle${choreState.editing ? ' active' : ''}"`
      + ` type="button" data-chedit="1">${choreState.editing ? 'Done' : 'Edit chores'}</button>`
    : '';
  return `<div class="cal-nav">`
    + `<button class="cal-nav-btn" type="button" data-chnav="prev">‹</button>`
    + `<button class="cal-nav-btn cal-nav-today" type="button" data-chnav="today">Today</button>`
    + `<button class="cal-nav-btn" type="button" data-chnav="next">›</button>`
    + `<span class="cal-nav-title">${escapeHtml(label)}</span>`
    + `<span class="cal-nav-date num">${escapeHtml(choreState.day)}</span>`
    + editToggle
    + `</div>`;
}

/* Every renderChoresFull pass takes a number. A fetched day paints only if no
   newer pass started while it was in flight AND the view still shows the day
   it asked for: paging prev then back to today left yesterday's slow reply
   landing under today's label, and a tap on those rows wrote to the wrong day. */
let choresFullSeq = 0;

async function renderChoresFull(prefetched) {
  const host = document.getElementById('chores-full');
  if (!host) return;
  const seq = ++choresFullSeq;
  const day = choreState.day;
  const stale = () => seq !== choresFullSeq || choreState.day !== day;
  // A prefetched list is always TODAY's (hubData.people), so it only stands in
  // for the fetch when today is the day on screen. A chore tap that finishes
  // after the user paged away must not paint today's rows under that day.
  let people = prefetched && day === data_date ? prefetched : null;
  // Same degraded-state flag renderPeople reads: when the server's away overlay
  // build failed it ships the day with NOBODY marked away, so the view owes a
  // note rather than presenting a genuinely-away person as present. A prefetched
  // day is today's hub payload, which carries the flag itself.
  let awayOk = people && hubData ? hubData.away_ok : undefined;
  if (!people) {
    try {
      const got = await j(`/api/chores/day?date=${day}`);
      if (stale()) return;   // the user moved on; a newer pass owns the view
      people = got.people;
      awayOk = got.away_ok;
    } catch (e) {
      if (stale()) return;   // a stale failure must not paint its error either
      host.innerHTML = choresNavHtml()
        + `<div class="cal-empty">couldn’t load that day — is the hub reachable?</div>`;
      return;
    }
  }
  const readonly = choreState.day !== data_date;
  // editing is a today-only mode; a readonly (past/future) day can never be in it
  const editing = choreState.editing && !readonly;
  // The inline people editor needs the flat people list (colors + active flags)
  // that /api/chores/day doesn't carry. When it's already cached we render it in
  // this same pass; otherwise we fetch it and re-render once it lands, so the
  // person cards still paint instantly on the first pass.
  let peopleAdmin = '';
  if (editing) {
    if (choreAdminPeople) {
      peopleAdmin = unassignedChoresHtml(unassignedChores(choreAdminChores, choreAdminPeople))
        + allChoresHtml(choreAdminChores, choreAdminPeople)
        + peopleAdminHtml(choreAdminPeople, choreAdminAway);
    }
    else if (choreAdminError) peopleAdmin = `<div class="cal-empty">couldn’t load people — is the hub reachable? Tap Done, then Edit to retry.</div>`;
    else ensurePeopleThenRerender();
  } else {
    choreAdminPeople = null;   // drop stale cache when leaving edit
    choreAdminChores = null;
    choreAdminAway = null;
    choreAdminReminderLists = [];
    choreAdminError = false;
    awayOpenFor = null;        // close any open away sub-form too
  }
  const nameById = new Map(people.map((p) => [p.person.id, p.person.name]));
  const awayNote = awayOk === false
    ? `<div class="cal-note">away status unavailable</div>` : '';
  host.innerHTML = choresNavHtml()
    + (readonly ? '' : tripBlockHtml(hubData))
    + awayNote
    + (people.length
      ? people.map((p) => personCardHtml(p, { readonly, editing, nameById, day })).join('')
      : `<div class="cal-empty">no people yet</div>`)
    + peopleAdmin;
}

/* Fetch the flat people list, cache it, and repaint the chores view once — but
   only if edit mode is still open on today (the fetch may outlive it). On
   failure the cache stays null so a later render retries; the editor just
   doesn't appear rather than wedging the view. */
async function ensurePeopleThenRerender() {
  if (choreAdminLoading) return;   // a fetch from an earlier render pass is in flight
  choreAdminLoading = true;
  try {
    const st = await j('/api/admin/state');
    choreAdminPeople = st.people;
    choreAdminChores = st.chores || [];
    choreAdminAway = st.away_periods || [];
    // The iCloud VTODO lists a person can mirror to (empty until iCloud is
    // connected + its reminder lists have synced). Cached alongside people so
    // the person editor's list picker doesn't need a second fetch.
    choreAdminReminderLists = st.reminder_lists || [];
    choreAdminError = false;
  } catch (e) {
    choreAdminError = true;   // render a visible note instead of vanishing
  } finally {
    choreAdminLoading = false;
  }
  if (openView === 'chores' && choreState.editing && choreState.day === data_date) {
    renderChoresFull(hubData ? hubData.people : null);
  }
}

/* Flat people list (id/name/color/active) for the inline people editor —
   /api/chores/day doesn't carry colors or active flags, so edit mode pulls
   /api/admin/state. Cached while editing; nulled on leave and after any people
   mutation so the next render re-fetches fresh. `choreAdminError` records a
   failed load so the section shows a visible note instead of vanishing
   silently. */
let choreAdminPeople = null;
let choreAdminChores = null;     // full chore records from /api/admin/state, same cache lifecycle
let choreAdminAway = null;       // away_periods from /api/admin/state, same cache lifecycle
let choreAdminReminderLists = [];   // iCloud lists to map people to (from /api/admin/state)
let choreAdminError = false;
let choreAdminLoading = false;   // in-flight guard: don't stack concurrent fetches

/* Which person's "going away" sub-form (backup + start-date) is expanded —
   at most one at a time. Reset whenever the cache it reads from goes stale
   (leaving edit mode, or after any people/away mutation). */
let awayOpenFor = null;

/* The inline people-management section, shown under the person cards in edit
   mode: rename/recolor, deactivate/reactivate, hard-delete, add a person, and
   away — the whole household (including who's away and their fill-in) is
   editable from the wall, with no separate admin surface. */
function peopleAdminHtml(people, awayPeriods) {
  const away = awayPeriods || [];
  // A mapped list the sync no longer has (deleted or unshared in iCloud) is
  // not "iCloud ✓": that person's chores stopped mirroring. The server
  // decides (people[].list_gone): an empty list array can mean "not
  // connected" or "every list gone", and only it can tell which.
  const listBadge = (p) => (p.list_gone
    ? `<span class="padmin-badge padmin-badge-warn" title="This person’s iCloud list is gone; pick a new one">iCloud list gone</span>`
    : `<span class="padmin-badge" title="Mirrored to an iCloud list">iCloud ✓</span>`);
  // At most one LIVE period per person (running now, or planned): open-ended,
  // or ending today or later. A trip carries a back date, so "end_date is
  // null" alone no longer means away. The away endpoints keep it to one per
  // person, so the last match wins if it's ever wrong.
  const todayStr = data_date || todayISO();
  const live = away.filter((r) => r.end_date == null || r.end_date >= todayStr);
  const openByPerson = new Map();
  live.forEach((r) => { openByPerson.set(r.person_id, r); });
  const activePeople = (people || []).filter((p) => p.active);
  const nameOf = (pid) => {
    const p = (people || []).find((x) => x.id === pid);
    return p ? p.name : `#${pid}`;
  };

  const rows = (people || []).map((p) => {
    const open = openByPerson.get(p.id);
    // "Going away" only for ACTIVE people (matching a trip, which only takes
    // people on the wall). An inactive person with a period still open keeps
    // "I'm back" — otherwise there'd be no way to close it from the wall.
    // A trip that hasn't started yet is cancelled, not "back".
    // On a planned trip with others on it, this takes just this person off.
    const tripmates = open ? live.filter((r) => r.start_date === open.start_date
      && r.end_date === open.end_date).length : 0;
    const awayBtn = open
      ? (open.start_date > todayStr
        ? `<button class="padmin-btn" type="button" data-trip-end="${open.id}">`
          + `${tripmates > 1 ? 'Take off trip' : 'Cancel trip'}</button>`
        : `<button class="padmin-btn" type="button" data-pback="${open.id}">I’m back</button>`)
      : (p.active
        ? `<button class="padmin-btn" type="button" data-paway="${p.id}">Going away</button>`
        : '');
    // Only someone who can actually DO the chores: active, and not away
    // themselves. Offering an unavailable backup meant the covered chore
    // silently paused at resolve time (and the server now 422s the write).
    const backupOptions = activePeople
      .filter((x) => x.id !== p.id && !openByPerson.has(x.id))
      .map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('');
    const subform = (!open && awayOpenFor === p.id)
      ? `<div class="padmin-away-form">`
        + `<select class="txt-input" data-paway-backup="${p.id}">`
        + `<option value="">No backup</option>${backupOptions}</select>`
        + `<input class="txt-input" type="date" data-paway-start="${p.id}" value="${todayStr}">`
        + `<button class="padmin-btn" type="button" data-paway-submit="${p.id}">Confirm</button>`
        + `</div>`
      : '';
    return `<div class="padmin-row${p.active ? '' : ' inactive'}" data-padmin="${p.id}">`
      + `<span class="padmin-name pname" style="--pn:${safeColor(p.color)}">${escapeHtml(p.name)}</span>`
      + (p.reminder_list_id ? listBadge(p) : '')
      + `<button class="padmin-btn" type="button" data-pedit="${p.id}">Edit</button>`
      + `<button class="padmin-btn" type="button" data-ptoggle="${p.id}">${p.active ? 'Deactivate' : 'Activate'}</button>`
      + `<button class="padmin-btn padmin-del" type="button" data-pdel="${p.id}">Delete</button>`
      + awayBtn
      + `</div>`
      + subform;
  }).join('');

  // "Away now" and "Planned" rosters: each live period, named, with its back
  // day and backup. A planned trip is not "away now" until it starts.
  const rosterItem = (r) => `<div class="padmin-away-item">${escapeHtml(nameOf(r.person_id))}`
    + ` <span class="padmin-away-backup-name">(`
    + (r.start_date > todayStr ? `leaves ${escapeHtml(tripDay(r.start_date))}, ` : '')
    + (r.end_date ? `chores resume ${escapeHtml(tripDay(tripBackDay(r.end_date)))}` : 'no back day')
    + (r.backup_person_id ? `, backup: ${escapeHtml(nameOf(r.backup_person_id))}` : '')
    + `)</span></div>`;
  const roster = (label, list) => (list.length
    ? `<div class="padmin-away-now"><div class="padmin-away-now-label">${label}</div>`
      + list.map(rosterItem).join('') + `</div>`
    : '');
  const awayNowHtml = roster('Away now', live.filter((r) => r.start_date <= todayStr))
    + roster('Planned', live.filter((r) => r.start_date > todayStr));

  return `<div class="padmin">`
    + `<div class="padmin-head"><span class="padmin-head-label">People</span>`
    + `<button class="padmin-btn" type="button" data-trip-open="1">✈ Plan a trip</button>`
    + `</div>`
    + awayNowHtml
    + rows
    + `<button class="chore-row chore-add" type="button" data-padd="1">`
    + `<span class="chore-check chore-add-plus">+</span>`
    + `<span class="chore-body"><span class="chore-title">Add person</span></span>`
    + `</button>`
    + `</div>`;
}

/* ------------------------------------------------- trips (out of town) */

/* The ✈ Trip button in the Chores card header. It wears .expand so it gets
   the header-button look (and its glass pane on a seasonal look); the click
   listener checks data-trip-open BEFORE the generic .expand handler. */
const TRIP_BTN = `<button class="expand" type="button" data-trip-open="1">✈ Trip</button>`;

/* The people a trip can take: everyone on the wall today, in wall order. */
function tripPeople() {
  return ((hubData && hubData.people) || []).map((p) => p.person);
}

/* The banner over the person cards while a trip is running or planned, or a
   note when the hub could not read its trips (so a trip is never hidden
   silently). Reads the hub payload, which is always today's. */
function tripBlockHtml(data) {
  if (!data) return '';
  if (data.trips_ok === false) return `<div class="cal-note">trip status unavailable</div>`;
  return tripBannerHtml(data.trips, tripPeople());
}

function renderPeople(data, now = Date.now()) {
  const evening = settleChores(data, now);
  const host = document.getElementById('people');
  if (!data.people.length) {
    host.innerHTML = sectionHead('Chores', { overlay: 'chores', expandLabel: 'All chores' })
      + `<div class="empty-hub">No people yet`
      + `<div class="empty-sub">tap All chores, then Edit to add your family</div></div>`;
    lastPeople = [];
    return;
  }
  // id -> name map so a backup's "covering for <name>" tag (choreRowHtml) can
  // resolve the away person by id without a second fetch.
  const nameById = new Map(data.people.map((p) => [p.person.id, p.person.name]));
  // away_ok===false means the server's away overlay build threw and it shipped
  // the wall with NOBODY marked away as a fail-soft. Surface a small note (same
  // spirit as the todos "couldn't load" note) so a genuinely-away person isn't
  // silently shown as present with a full chore list.
  const awayNote = data.away_ok === false
    ? `<div class="cal-note">away status unavailable</div>` : '';
  host.innerHTML =
    sectionHead('Chores', { overlay: 'chores', expandLabel: 'All chores', extra: TRIP_BTN })
    + yearRowHtml(data.year)
    + tripBlockHtml(data)
    + awayNote
    + data.people.map((p) => personCardHtml(p, { readonly: false, editing: false, nameById, day: data.date,
      eveningNow: evening ? now : undefined })).join('');
  fireCelebrations(data.people);
  lastPeople = data.people;
}

/* Wall-only: the to-do card sits under the calendar, in its own grid slot
   (operator, 2026-08-14) — separate from the person cards it used to trail. */
function renderTodoSlot(data) {
  const host = document.getElementById('todo-slot');
  // The To-Do surface can be backed by the local whiteboard (default) or by
  // iCloud Reminders (settings picker). Render whichever the operator chose —
  // but fall back to local if iCloud is no longer available (e.g. disconnected
  // out-of-band) so it never strands on a reassuring-but-empty iCloud card.
  if (todoSourceOf(data) === 'icloud') {
    host.innerHTML = reminderCardHtml(data.reminders, !!data.reminders_writable);
    fitCalendar();
    return;
  }
  // todos_ok===false means the server's todos read/group threw and it shipped
  // empty buckets as a fail-soft. Render a "couldn't load" note, NOT a
  // reassuring empty card the family would read as "all caught up".
  host.innerHTML = todoCardHtml(data.todos, data.todos_ok !== false);
  fitCalendar();   // the calendar box takes the height the to-dos leave
}

/* ---------------------------------------------------------------- to-dos */

/* Which list backs the To-Do surface RIGHT NOW: the saved choice, except that
   iCloud only counts while its integration is listed AND switched on. Turning
   iCloud off in Settings keeps the saved choice (switching it back on restores
   it) but must not strand the wall on an empty iCloud card that hides the
   real local list. The wall card, the overlay and the phone tab all ask here,
   so they can never disagree about the source. */
function todoSourceOf(data) {
  if (!data || data.todo_source !== 'icloud') return 'local';
  const ic = (data.integrations || []).find((i) => i.id === 'icloud_caldav');
  return ic && ic.enabled !== false ? 'icloud' : 'local';
}

/* One shared household list, no people linkage. The wall card renders from
   the hub payload every poll; the full view (overlay on the wall, To-Dos tab
   on phones) fetches /api/todos on entry and after its own writes ONLY, so a
   60s poll can never wipe a half-typed add box. */
const todoState = { data: null, reminders: null, source: 'local', addBucket: 'now', openId: null };

function todoRowHtml(t, full) {
  const done = !!t.done_at;
  const checkLabel = done ? 'mark not done' : 'mark done';
  if (!full) {
    return `<button class="todo-row${done ? ' done' : ''}" type="button" data-todo="${t.id}" aria-label="${checkLabel}: ${escapeHtml(t.title)}">`
      + `<span class="todo-check">✓</span>`
      + `<span class="todo-title">${escapeHtml(t.title)}</span></button>`;
  }
  const isOpen = todoState.openId === t.id;
  const title = escapeHtml(t.title);
  // Tapping an item opens its controls in plain words: rename it, move it to
  // another list (the current one is marked), or delete it.
  const actions = isOpen
    ? `<div class="todo-panel">`
      + `<div class="todo-panel-row">`
      + `<input class="txt-input todo-rename" id="todo-rename-${t.id}" maxlength="120" autocomplete="off" value="${title}" aria-label="Rename">`
      + `<button class="todo-act todo-act-save" type="button" data-todo-rename="${t.id}">Save</button></div>`
      + `<div class="todo-panel-row"><span class="todo-panel-label">Move to</span>`
      + TODO_BUCKETS.map(([b, label]) => (b === t.bucket
        ? `<span class="todo-act todo-act-here" aria-current="true">${label}</span>`
        : `<button class="todo-act" type="button" data-todo-move="${b}" data-tid="${t.id}">${label}</button>`)).join('')
      + `<span class="spacer"></span>`
      + `<button class="todo-act todo-act-del" type="button" data-todo-del="${t.id}">Delete</button>`
      + `</div></div>`
    : '';
  // the grip drags the item to another place or list (open items only: a
  // just-checked one is on its way to "recently done")
  const grip = done ? '' : `<button class="todo-grip" type="button" data-todo-grip="${t.id}"`
    + ` aria-label="Move ${title}: drag, or use the arrow keys" title="Drag to move">`
    + `${GRIP_SVG}</button>`;
  return `<div class="todo-row-full${done ? ' done' : ''}${isOpen ? ' open' : ''}" data-row="${t.id}">`
    + `<button class="todo-row-main" type="button" data-todo="${t.id}" aria-label="${checkLabel}: ${title}">`
    + `<span class="todo-check">✓</span></button>`
    + `<button class="todo-body" type="button" data-todo-open="${t.id}" aria-expanded="${isOpen}">`
    + `<span class="todo-title">${title}</span></button>`
    + grip
    + actions
    + `</div>`;
}

const TODO_BUCKETS = [['now', 'Now'], ['soon', 'Soon'], ['later', 'Later']];

/* The drag handle: six dots, drawn (a text glyph renders hair-thin and
   differently on every font stack). */
const GRIP_SVG = '<svg class="grip-svg" viewBox="0 0 10 16" width="10" height="16" aria-hidden="true">'
  + [3, 8, 13].map((y) => `<circle cx="2" cy="${y}" r="1.6"/><circle cx="8" cy="${y}" r="1.6"/>`).join('')
  + '</svg>';

/* How many rows the wall card shows across Now and Soon before it starts
   folding items behind "+N more". Chosen so the card stays a bounded digest,
   never an infinite list (CLAUDE.md: the wall is a fixed-height surface). */
const TODO_CARD_BUDGET = 6;

/* Allocate the row budget across the Now/Soon/Later tiers for the wall card.
   Returns one group per NON-EMPTY tier: { bucket, openCount, rows, moreOpen }.

   Two rules make it a useful digest rather than a truncated list:
   - Open (actionable) items win the budget. They're allocated first, in
     priority order now -> soon -> later, and every tier that has open work is
     guaranteed at least one visible row (so a long Now list can't bury Soon/
     Later entirely). `moreOpen` is the count of open items folded away — that's
     what the "+N more" control advertises.
   - Just-checked lingerers (shown struck-through for a few minutes after
     they're checked, see todos.py) only fill budget LEFT OVER after every
     tier's open items are placed. They never displace actionable work and are
     never counted in `moreOpen`. */
function todoDigest(buckets, budget) {
  const b = buckets || {};
  const tiers = ['now', 'soon', 'later'].map((bucket) => {
    const items = b[bucket] || [];
    return {
      bucket,
      open: items.filter((t) => !t.done_at),
      done: items.filter((t) => t.done_at),
      showOpen: 0,
      showDone: 0,
    };
  });
  // Phase 1 — open items, priority order, min one row per tier that has any.
  const openTiers = tiers.filter((t) => t.open.length);
  let remaining = budget;
  openTiers.forEach((t, i) => {
    const reserveForRest = openTiers.length - 1 - i; // hold one row per lower tier
    t.showOpen = Math.min(t.open.length, Math.max(1, remaining - reserveForRest));
    remaining -= t.showOpen;
  });
  // Phase 2: spend whatever's left on just-checked lingerers, same priority.
  tiers.forEach((t) => {
    t.showDone = Math.min(t.done.length, Math.max(0, remaining));
    remaining -= t.showDone;
  });
  return tiers
    .map((t) => ({
      bucket: t.bucket,
      openCount: t.open.length,
      rows: [...t.open.slice(0, t.showOpen), ...t.done.slice(0, t.showDone)],
      moreOpen: t.open.length - t.showOpen,
    }))
    .filter((g) => g.rows.length);
}

function todoCardHtml(todos, ok = true) {
  let body, later = 0;
  if (!ok) {
    // NOT "is the hub reachable?" — /api/hub just answered, so it demonstrably
    // is; this is an internal read error (logged server-side at ERROR). Don't
    // send the family to power-cycle a router that's fine.
    body = `<div class="cal-empty">couldn’t load the list — something went wrong</div>`;
  } else {
    // Later waits in the full list, so the calendar above keeps its height. The
    // header still says how many there are: an empty card must not read as done.
    later = ((todos && todos.later) || []).filter((t) => !t.done_at).length;
    const groups = todoDigest({ now: todos && todos.now, soon: todos && todos.soon }, TODO_CARD_BUDGET);
    body = groups.length
      ? groups.map((g) => {
        const label = g.bucket[0].toUpperCase() + g.bucket.slice(1);
        // Omit the count on a tier that's only just-checked lingerers (0 open):
        // "Now 0" above struck-through rows reads oddly on the wall. The label
        // + struck rows still say "you just finished these".
        const count = g.openCount > 0 ? `<span class="todo-grp-count">${g.openCount}</span>` : '';
        const more = g.moreOpen > 0
          // A tap-through to the full list, where the folded items live. Reuses
          // the overlay wiring (data-overlay="todos"); .todo-more is handled
          // alongside .expand in the click listener.
          ? `<button class="todo-more" type="button" data-overlay="todos">+${g.moreOpen} more</button>`
          : '';
        return `<div class="todo-grp">`
          + `<div class="todo-grp-head">${label}${count}</div>`
          + g.rows.map((t) => todoRowHtml(t, false)).join('')
          + more
          + `</div>`;
      }).join('')
      : `<div class="cal-empty">${later ? 'nothing for now or soon' : 'nothing on the list'}</div>`;
  }
  // Header stays OUTSIDE the box (sectionHead); the tier groups are the boxed
  // unit, matching .cal-day/.person-card.
  return sectionHead('To-Do', { overlay: 'todos', expandLabel: 'Full list', chip: later ? `${later} later` : '' })
    + `<div class="card todo">`
    + body
    + `</div>`;
}

/* ------------------------------------------------- iCloud reminders view */

/* The To-Do surface, backed by iCloud Reminders instead of the local list.
   Reminders arrive already grouped by due (overdue/today/upcoming/no_date) and
   with completed ones dropped, so every row shown is open. When two-way is on
   (`writable`) a row is a tap-to-complete control; when it's read-only the same
   rows render inert — same information, no controls — matching how read-only
   chores render (look, don't touch). */
const REM_BUCKETS = [['overdue', 'Overdue'], ['today', 'Today'],
  ['upcoming', 'Upcoming'], ['no_date', 'No date']];

/* A high-priority reminder gets a single quiet "!" mark (shape + text, never
   colour alone) so an urgent item stands out on the wall. RFC 5545 priority is
   1 (highest) .. 9 (lowest); Apple's "High" is 1. Treat 1-4 as high; medium/low
   stay unmarked to keep the surface calm. */
function reminderPriHtml(priority) {
  const p = Number(priority);
  if (!Number.isFinite(p) || p < 1 || p > 4) return '';
  return `<span class="rem-pri" title="High priority" aria-label="High priority">!</span>`;
}

/* The exact due date, shown only where the bucket alone is ambiguous: "upcoming"
   spans days to weeks, and "overdue" wants the how-long-ago. Today/no_date carry
   their date in the bucket label already, so they stay clean. */
function reminderDueHtml(bucket, due) {
  if (!due || (bucket !== 'upcoming' && bucket !== 'overdue')) return '';
  return `<span class="rem-due">${escapeHtml(dayLabel(due.slice(0, 10), data_date))}</span>`;
}

function reminderRowHtml(r, full, writable) {
  const title = escapeHtml(r.title);
  const id = escapeHtml(r.id);
  // title + due + priority ride together in a .todo-body so the meta sits inline
  // beside the title (not as separate flex children of the row).
  const body = `<span class="todo-title">${title}</span>`
    + reminderDueHtml(r.bucket, r.due) + reminderPriHtml(r.priority);
  if (!full) {
    // Home card (wall): a compact tap-to-complete row, or an inert one when
    // read-only. The inert row carries no data-reminder, so a tap no-ops.
    if (!writable) {
      return `<div class="todo-row"><span class="todo-check"></span>`
        + `<span class="todo-body">${body}</span></div>`;
    }
    return `<button class="todo-row" type="button" data-reminder="${id}"`
      + ` aria-label="mark done: ${title}"><span class="todo-check">✓</span>`
      + `<span class="todo-body">${body}</span></button>`;
  }
  // Full view. Read-only: a plain row, no check button, no delete affordance.
  if (!writable) {
    return `<div class="todo-row-full"><span class="todo-check"></span>`
      + `<span class="todo-body">${body}</span></div>`;
  }
  const isOpen = String(todoState.openId) === String(r.id);
  const actions = isOpen
    ? `<div class="todo-actions">`
      + `<button class="todo-act todo-act-del" type="button" data-reminder-del="${id}">delete</button>`
      + `</div>`
    : '';
  return `<div class="todo-row-full">`
    + `<button class="todo-row-main" type="button" data-reminder="${id}"`
    + ` aria-label="mark done: ${title}"><span class="todo-check">✓</span></button>`
    + `<button class="todo-body" type="button" data-reminder-open="${id}">${body}</button>`
    + actions
    + `</div>`;
}

/* Wall home card: the pressing reminders (overdue + today, overdue first, up to
   five) plus three count chips. Mirrors todoCardHtml's shape so the To-Do slot
   reads the same whichever source backs it. */
function reminderCardHtml(buckets, writable) {
  const b = buckets || {};
  const tag = (bk) => (b[bk] || []).map((r) => ({ ...r, bucket: bk }));
  const pressing = [...tag('overdue'), ...tag('today')].slice(0, 5);
  const rows = pressing.length
    ? pressing.map((r) => reminderRowHtml(r, false, writable)).join('')
    : `<div class="cal-empty">nothing on the list</div>`;
  const chips = [['overdue', true], ['today', false], ['upcoming', false]]
    .map(([bk, lead]) => `<span class="chip${lead ? ' now' : ''}">`
      + `${(b[bk] || []).length} ${bk}</span>`).join('');
  return sectionHead('To-Do', { overlay: 'todos', expandLabel: 'Full list', chip: 'iCloud' })
    + `<div class="card todo">`
    + rows
    + `<div class="foot">${chips}</div>`
    + `</div>`;
}

/* The add row for the reminders full view. Zero lists hides it (handled by the
   caller); one list targets it directly with a naming placeholder; more than one
   adds a compact list picker so a wall-added reminder lands in the right list. */
function reminderAddHtml(lists) {
  const single = lists.length === 1;
  const placeholder = single ? `Add to ${lists[0].name}…` : 'Add a reminder…';
  const select = single ? ''
    : `<select id="todo-list-select" class="todo-list-select" aria-label="Reminder list">`
      + lists.map((l, i) => `<option value="${escapeHtml(l.id)}"${i === 0 ? ' selected' : ''}>`
        + `${escapeHtml(l.name)}</option>`).join('')
      + `</select>`;
  return `<form id="todo-add-form" class="todo-add">`
    + `<input id="todo-add-input" maxlength="120" placeholder="${escapeHtml(placeholder)}"`
    + ` autocomplete="off" aria-label="Add a reminder">`
    + select
    + `<button class="cal-nav-btn" type="submit">Add</button>`
    + `</form>`;
}

function remindersFullHtml() {
  const r = todoState.reminders;
  if (!r) {
    return `<div class="cal-empty">couldn’t load reminders — is the hub reachable?</div>`;
  }
  if (r.configured === false) {
    return `<div class="cal-empty">iCloud isn’t connected — add it in Settings.</div>`;
  }
  const writable = !!r.writable;
  const buckets = r.buckets || {};
  const lists = (hubData && hubData.reminder_lists) || [];
  const total = REM_BUCKETS.reduce((n, [bk]) => n + (buckets[bk] || []).length, 0);
  const sections = REM_BUCKETS
    .filter(([bk]) => (buckets[bk] || []).length)
    .map(([bk, label]) => `<div class="card pad todo-section">`
      + `<div class="todo-sec-head">${label}</div>`
      + buckets[bk].map((rm) => reminderRowHtml({ ...rm, bucket: bk }, true, writable)).join('')
      + `</div>`).join('');
  const add = (writable && lists.length) ? reminderAddHtml(lists) : '';
  return `<div class="shead"><span class="shead-chip">iCloud</span></div>`
    + add
    + `<div class="rem-list">`
    + (total ? sections : `<div class="cal-empty">nothing on the list</div>`)
    + `</div>`;
}

function todosFullHtml() {
  if (todoState.source === 'icloud') return remindersFullHtml();
  const d = todoState.data;
  if (!d) {
    return `<div class="cal-empty">couldn’t load the list — is the hub reachable?</div>`;
  }
  const seg = ['now', 'soon', 'later'].map((bk) => {
    const active = todoState.addBucket === bk;
    return `<button class="seg-btn${active ? ' active' : ''}"`
      + ` type="button" data-todo-bucket="${bk}">${bk[0].toUpperCase()}${bk.slice(1)}</button>`;
  }).join('');
  const section = (b, label) => {
    const items = d.buckets[b] || [];
    const open = items.filter((t) => !t.done_at).length;
    // Boxed like every other section (Task 3 consistency pass) — .pad is the
    // existing bare-.card padding utility, unused until now. data-bucket makes
    // the whole box a drop target.
    return `<div class="card pad todo-section" data-bucket="${b}">`
      + `<div class="todo-sec-head">${label}${open ? `<span class="todo-sec-count">${open}</span>` : ''}</div>`
      + (items.length ? items.map((t) => todoRowHtml(t, true)).join('')
        : `<div class="cal-empty todo-empty">Nothing here. Drag an item in, or add one above.</div>`)
      + `</div>`;
  };
  const recent = (d.recent_done || []).map((t) =>
    `<div class="todo-row-full done"><span class="todo-check todo-check-static">✓</span>`
    + `<span class="todo-title">${escapeHtml(t.title)}</span>`
    + `<button class="todo-act" type="button" data-todo-restore="${t.id}">restore</button></div>`).join('');
  return `<form id="todo-add-form" class="todo-add">`
    + `<input id="todo-add-input" maxlength="120" placeholder="Add a to-do…" autocomplete="off" aria-label="Add a to-do">`
    + `<div class="segmented">${seg}</div>`
    + `<button class="cal-nav-btn todo-add-btn" type="submit">Add</button>`
    + `</form>`
    + `<p class="todo-howto">Drag <span class="todo-howto-grip">${GRIP_SVG}</span> to move an item or change its place. Tap an item to rename, move or delete it.</p>`
    + `<div class="todo-cols">`
    + section('now', 'Now') + section('soon', 'Soon') + section('later', 'Later')
    + `</div>`
    + `<details class="todo-recent"><summary>recently done</summary>`
    + (recent || `<div class="cal-empty">nothing in the last 30 days</div>`)
    + `</details>`;
}

/* Paint into the overlay host when it exists, else the phone tab section,
   clearing the other so #todo-add-input never exists twice in the DOM. */
function renderTodosPaint() {
  // never rebuild the board under a press on a grip (a drag, or a press that
  // may become one): its rows and grip must stay the ones it started on.
  // It paints once the press ends.
  if (todoPressIsStale()) todoDragCleanup();
  if (todoDrag.id != null) { todoDrag.repaint = true; return; }
  const overlayHost = document.getElementById('todos-full');
  const pageHost = document.getElementById('todos-page');
  const host = overlayHost || pageHost;
  if (!host) return;
  const other = overlayHost ? pageHost : null;
  if (other) other.innerHTML = '';
  const prev = document.getElementById('todo-add-input');
  const draft = prev ? prev.value : '';
  const wasOpen = !!document.querySelector('.todo-recent[open]');
  // Preserve the add-input's focus + caret across the innerHTML rebuild. Without
  // this, a background refresh (the /api/todos poll that lands right after the
  // overlay opens) destroys the focused input, so on the wall the on-screen
  // keyboard was dismissed the instant it appeared - the "tap twice" bug. The
  // OSK re-attaches to the restored input through the re-fired focusin.
  const hadFocus = !!prev && document.activeElement === prev;
  const selStart = hadFocus ? prev.selectionStart : null;
  const selEnd = hadFocus ? prev.selectionEnd : null;
  host.innerHTML = todosFullHtml();
  const inp = document.getElementById('todo-add-input');
  if (inp && draft) inp.value = draft;
  if (inp && hadFocus) {
    inp.focus();
    try { inp.setSelectionRange(selStart == null ? inp.value.length : selStart,
      selEnd == null ? inp.value.length : selEnd); } catch (e) { /* unsupported */ }
  }
  const recent = host.querySelector('.todo-recent');
  if (recent && wasOpen) recent.open = true;
}

/* Same newest-wins numbering as poll(): a refresh started before a write can
   answer after the one started after it, and must not repaint (or re-cache)
   the pre-write list over the fresh one. */
let todosFullSeq = 0;
let todosFullApplied = 0;

async function renderTodosFull() {
  // The full view follows the same source as the home card. Read it from the
  // last hub payload so the fetch below hits the right endpoint.
  const source = todoSourceOf(hubData);
  todoState.source = source;
  const icloud = source === 'icloud';
  const had = icloud ? todoState.reminders != null : todoState.data != null;
  const seq = ++todosFullSeq;
  try {
    const got = await j(icloud ? '/api/reminders' : '/api/todos');
    if (seq < todosFullApplied) return;
    todosFullApplied = seq;
    if (icloud) todoState.reminders = got;
    else todoState.data = got;
  } catch (e) {
    if (seq < todosFullApplied) return;   // a newer refresh already painted
    // keep the last data (or null -> unreachable message). But if this was a
    // REFRESH (data already populated from a prior load) a silent catch would
    // let the stale pre-mutation list sit on screen while the conn badge
    // still says live, so surface it instead of hiding a failed post-mutation
    // GET behind reassuring-looking old data.
    if (had) showToast('Couldn’t refresh the list — check the hub.');
  }
  renderTodosPaint();
}

function todosViewActive() {
  return openView === 'todos' || document.body.dataset.tab === 'todos';
}

async function refreshTodos() {
  await poll();                                  // wall card + hub payload
  if (todosViewActive()) await renderTodosFull(); // full view, when showing
}

/* A checked item stays up, struck through, for this long, then the server
   archives it into "recently done". MUST equal todos.DONE_GRACE_MIN (a test
   pins the two together). */
const TODO_DONE_GRACE_MS = 5 * 60000;

async function toggleTodo(id, done) {
  const r = await attemptTodo(`/api/todos/${id}/complete`, done ? 'DELETE' : 'POST');
  if (!r.ok) showToast(todoFailMessage(r.error));
  await refreshTodos();
  // The device that checked it off drops the row the moment its grace ends,
  // instead of up to a whole poll later. Other screens catch up on their poll.
  if (r.ok && !done) setTimeout(refreshTodos, TODO_DONE_GRACE_MS + 2000);
}

/* One add at a time. A redraw during an add (the poll-driven refresh, the
   OSK's re-focus) rebuilds #todo-add-input and carries the draft into the new
   field, so clearing only the field the add read from left the text sitting
   in the new one, and a second Done added it twice. The guard drops that
   second submit; clearAddedText then clears whichever field is on screen now,
   but only if it still holds exactly what was added (never newer typing). */
let todoAddInFlight = null;   // the title being added, or null

/* A submit that lands while an add is in flight: the same text is the
   duplicate the guard exists for, dropped silently; different text is a new
   item typed meanwhile, so say so rather than drop it without a word (it stays
   in the box to submit again). */
function addBusy(title) {
  if (todoAddInFlight === null) return false;
  if (title && title !== todoAddInFlight) showToast('Still adding the last one, tap Add again in a moment.');
  return true;
}

function clearAddedText(title, input) {
  [input, document.getElementById('todo-add-input')].forEach((el) => {
    if (el && el.value.trim() === title) el.value = '';
  });
}

async function addTodo() {
  const input = document.getElementById('todo-add-input');
  const title = ((input && input.value) || '').trim();
  if (addBusy(title)) return;
  if (!title) return;
  todoAddInFlight = title;
  try {
    const r = await attemptTodo('/api/todos', 'POST',
      { title, bucket: todoState.addBucket });
    if (!r.ok) { showToast(todoFailMessage(r.error)); return; }
    clearAddedText(title, input);
  } finally {
    todoAddInFlight = null;
  }
  await refreshTodos();
}

async function moveTodo(id, bucket) {
  const r = await attemptTodo(`/api/todos/${id}`, 'PATCH', { bucket });
  if (!r.ok) showToast(todoFailMessage(r.error));
  todoState.openId = null;
  await refreshTodos();
}

async function renameTodo(id) {
  const inp = document.getElementById(`todo-rename-${id}`);
  const title = ((inp && inp.value) || '').trim();
  if (!title) { showToast('Give it a name, or use Delete to remove it.'); return; }
  const r = await attemptTodo(`/api/todos/${id}`, 'PATCH', { title });
  if (!r.ok) { showToast(todoFailMessage(r.error)); return; }   // keep the panel + typing
  todoState.openId = null;
  await refreshTodos();
}

/* ---------------------------------------------- to-do drag and drop ----
   The grip (⋮⋮) on each open item drags it to another place in its list or
   into another list. Pointer events, so one path serves the wall's touch
   screen, a phone and a mouse; the grip alone starts a drag (touch-action:
   none on it), so swiping anywhere else still scrolls and tapping still
   checks off. A tap on the grip without moving opens the item's controls.
   While a drag is up nothing repaints the list under it: the poll defers.
   The drop is applied to the cached list at once (no wait for the hub), then
   written with POST /api/todo-order; a failed write says so and reloads the
   real order. Arrow keys on a focused grip do the same moves without a
   pointer: up/down within the list, left/right to the list beside it. */
const todoDrag = { id: null, pointerId: null, startX: 0, startY: 0, active: false,
  ghost: null, line: null, target: null, index: 0, scroller: null, lastX: 0, lastY: 0, raf: 0 };
const TODO_DRAG_SLOP = 6;   // px a press may wander before it counts as a drag
// A press whose end never arrived (the browser lost the pointer with no
// cancel) would otherwise hold off every repaint and block every grip. A
// press this old that never became a drag is over; so is any press when the
// page is hidden or loses focus.
const TODO_PRESS_STALE_MS = 15000;
function todoPressIsStale() {
  return todoDrag.id != null && !todoDrag.active && Date.now() - (todoDrag.t0 || 0) > TODO_PRESS_STALE_MS;
}

function scrollParentOf(el) {
  for (let n = el && el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement || document.documentElement;
}

/* Apply a move to the cached list (so the board shows it at once) and write
   it. `order` is the target list's full open order. Moves made in a quick
   burst share one "before": if any write in the burst fails, the board goes
   back to how it was before the burst and repaints at once, when the last
   write is in (the refresh after can't undo a move while the hub is down;
   once it is up, the refresh shows exactly what was saved). */
const todoPlaces = { pending: 0, before: null, failed: null, data: null };

async function placeTodo(id, bucket, order) {
  const d = todoState.data;
  if (todoPlaces.pending === 0) {
    todoPlaces.before = d && d.buckets ? JSON.parse(JSON.stringify(d.buckets)) : null;
    todoPlaces.data = d;
    todoPlaces.failed = null;
  }
  todoPlaces.pending += 1;
  if (d && d.buckets) {
    let item = null;
    Object.keys(d.buckets).forEach((b) => {
      const i = d.buckets[b].findIndex((t) => t.id === id);
      if (i >= 0) item = d.buckets[b].splice(i, 1)[0];
    });
    if (item) {
      item.bucket = bucket;
      const byId = new Map(d.buckets[bucket].map((t) => [t.id, t]).concat([[id, item]]));
      const doneTail = d.buckets[bucket].filter((t) => t.done_at);
      d.buckets[bucket] = order.map((x) => byId.get(x)).filter(Boolean).concat(doneTail);
    }
  }
  todoState.openId = null;
  renderTodosPaint();
  const r = await attemptTodo('/api/todo-order', 'POST', { bucket, ids: order });
  if (!r.ok && !todoPlaces.failed) todoPlaces.failed = r.error;
  todoPlaces.pending -= 1;
  if (todoPlaces.pending === 0 && todoPlaces.failed) {
    const { before, data, failed } = todoPlaces;
    if (before && todoState.data === data) { data.buckets = before; renderTodosPaint(); }
    showToast(todoFailMessage(failed));
  }
  await refreshTodos();
}

function todoDragCleanup() {
  if (todoDrag.ghost) todoDrag.ghost.remove();
  if (todoDrag.line) todoDrag.line.remove();
  document.querySelectorAll('.todo-section.drop-target').forEach((el) => el.classList.remove('drop-target'));
  document.querySelectorAll('.todo-row-full.drag-src').forEach((el) => el.classList.remove('drag-src'));
  document.body.classList.remove('todo-dragging');
  if (todoDrag.raf) cancelAnimationFrame(todoDrag.raf);   // only a real drag started the loop
  const repaint = todoDrag.repaint;
  Object.assign(todoDrag, { id: null, pointerId: null, active: false, ghost: null, line: null,
    target: null, targetEl: null, scroller: null, raf: 0, grip: null, repaint: false });
  if (repaint) renderTodosPaint();   // a refresh that landed mid-drag
}

/* Find the list under the pointer and the slot within it, and draw the
   drop line there. */
function todoDragTrack(x, y) {
  const hit = document.elementFromPoint(x, y);
  const sec = hit && hit.closest ? hit.closest('.todo-section[data-bucket]') : null;
  document.querySelectorAll('.todo-section.drop-target').forEach((el) => { if (el !== sec) el.classList.remove('drop-target'); });
  if (!sec) { todoDrag.target = null; if (todoDrag.line) todoDrag.line.remove(); return; }
  sec.classList.add('drop-target');
  const rows = Array.from(sec.querySelectorAll('.todo-row-full:not(.done)'))
    .filter((r) => Number(r.dataset.row) !== todoDrag.id);
  let index = rows.length;
  for (let i = 0; i < rows.length; i++) {
    const rc = rows[i].getBoundingClientRect();
    if (y < rc.top + rc.height / 2) { index = i; break; }
  }
  todoDrag.target = sec.dataset.bucket;
  todoDrag.targetEl = sec;
  todoDrag.index = index;
  if (!todoDrag.line) {
    todoDrag.line = document.createElement('div');
    todoDrag.line.className = 'todo-drop-line';
  }
  const before = rows[index] || null;
  if (before) sec.insertBefore(todoDrag.line, before);
  else {
    // after the last open row (ahead of any just-checked ones and the empty note)
    const lastOpen = rows[rows.length - 1];
    if (lastOpen) lastOpen.after(todoDrag.line);
    else sec.querySelector('.todo-sec-head').after(todoDrag.line);
  }
}

/* Scroll the list's container while the pointer rests near its top or
   bottom edge, so an item can travel past what fits on screen. */
function todoDragAutoScroll() {
  if (!todoDrag.active) return;
  const sc = todoDrag.scroller;
  if (sc) {
    const box = sc === document.scrollingElement ? { top: 0, bottom: innerHeight } : sc.getBoundingClientRect();
    const edge = 70;
    let dy = 0;
    if (todoDrag.lastY < box.top + edge) dy = -Math.ceil((box.top + edge - todoDrag.lastY) / 6);
    else if (todoDrag.lastY > box.bottom - edge) dy = Math.ceil((todoDrag.lastY - (box.bottom - edge)) / 6);
    if (dy) { sc.scrollTop += dy; todoDragTrack(todoDrag.lastX, todoDrag.lastY); }
  }
  todoDrag.raf = requestAnimationFrame(todoDragAutoScroll);
}

function todoDragStart(grip) {
  const row = grip.closest('.todo-row-full');
  todoDrag.active = true;
  todoState.openId = null;
  row.classList.add('drag-src');
  const rc = row.getBoundingClientRect();
  const ghost = row.cloneNode(true);
  ghost.classList.add('todo-ghost');
  ghost.classList.remove('drag-src', 'open');
  const panel = ghost.querySelector('.todo-panel');
  if (panel) panel.remove();
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.width = `${rc.width}px`;
  ghost.style.left = `${rc.left}px`;
  ghost.style.top = `${rc.top}px`;
  document.body.appendChild(ghost);
  todoDrag.ghost = ghost;
  todoDrag.scroller = scrollParentOf(row);
  document.body.classList.add('todo-dragging');
  armIdle();
  todoDrag.raf = requestAnimationFrame(todoDragAutoScroll);
}

function onTodoGripDown(e) {
  const grip = e.target && e.target.closest && e.target.closest('[data-todo-grip]');
  if (!grip || (e.button != null && e.button !== 0)) return;
  // one press at a time: a second finger on another grip (the wall is a
  // touch screen) would orphan the first drag's ghost and lose its drop
  if (todoPressIsStale()) todoDragCleanup();
  if (todoDrag.id != null) return;
  e.preventDefault();   // no text selection, no focus jump while dragging
  todoDrag.id = Number(grip.dataset.todoGrip);
  todoDrag.t0 = Date.now();
  todoDrag.pointerId = e.pointerId;
  todoDrag.startX = e.clientX; todoDrag.startY = e.clientY;
  todoDrag.lastX = e.clientX; todoDrag.lastY = e.clientY;
  todoDrag.grip = grip;
  try { grip.setPointerCapture(e.pointerId); } catch (err) { /* already released */ }
}

function onTodoGripMove(e) {
  if (todoDrag.id == null || e.pointerId !== todoDrag.pointerId) return;
  todoDrag.lastX = e.clientX; todoDrag.lastY = e.clientY;
  if (!todoDrag.active) {
    if (Math.hypot(e.clientX - todoDrag.startX, e.clientY - todoDrag.startY) < TODO_DRAG_SLOP) return;
    todoDragStart(todoDrag.grip);
  }
  todoDrag.ghost.style.transform = `translate(${e.clientX - todoDrag.startX}px, ${e.clientY - todoDrag.startY}px) rotate(-1.2deg)`;
  todoDragTrack(e.clientX, e.clientY);
}

function onTodoGripUp(e) {
  if (todoDrag.id == null || e.pointerId !== todoDrag.pointerId) return;
  const { id, active, target, targetEl, index } = todoDrag;
  // The drop slot was counted on the rows ON SCREEN; read the list from
  // them too. A poll that landed mid-drag changed the cache, not the
  // (deferred) screen, so the cache could put the item one place off.
  const onScreen = targetEl
    ? Array.from(targetEl.querySelectorAll('.todo-row-full:not(.done)')).map((r) => Number(r.dataset.row))
    : [];
  todoDragCleanup();
  // the browser took the press (a scroll, a palm, a system gesture): that is
  // neither a tap nor a drop, so nothing happens
  if (e.type === 'pointercancel') { renderTodosPaint(); return; }
  if (!active) {
    // a tap on the grip: open the item's controls, same as tapping its name
    todoState.openId = todoState.openId === id ? null : id;
    renderTodosPaint();
    return;
  }
  if (!target) { renderTodosPaint(); return; }
  const order = todoDropOrder(onScreen.filter((x) => x !== id), id, index);
  if (order.join() === onScreen.join()) { renderTodosPaint(); return; }   // dropped where it was
  placeTodo(id, target, order);
}

const TODO_EDGE_SAYS = {
  top: 'It’s already first in this list.', bottom: 'It’s already last in this list.',
  first: 'Now is the first list.', last: 'Later is the last list.',
};

function onTodoGripKey(e) {
  const grip = e.target && e.target.closest && e.target.closest('[data-todo-grip]');
  if (!grip || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  const id = Number(grip.dataset.todoGrip);
  const move = todoKeyMove(todoState.data && todoState.data.buckets, id, e.key);
  if (!move) return;
  if (move.edge) { showToast(TODO_EDGE_SAYS[move.edge]); return; }
  placeTodo(id, move.bucket, move.order).then(() => {
    const again = document.querySelector(`[data-todo-grip="${id}"]`);
    if (again && again.focus) again.focus();
  });
}

document.addEventListener('pointerdown', onTodoGripDown);
document.addEventListener('pointermove', onTodoGripMove);
document.addEventListener('pointerup', onTodoGripUp);
document.addEventListener('pointercancel', onTodoGripUp);
document.addEventListener('keydown', onTodoGripKey);
// the page went away mid-press: that press is over, whatever happens next
const endTodoPress = () => { if (todoDrag.id != null) { todoDragCleanup(); renderTodosPaint(); } };
window.addEventListener('blur', endTodoPress);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') endTodoPress(); });

async function deleteTodo(id) {
  const r = await attemptTodo(`/api/todos/${id}`, 'DELETE');
  if (!r.ok) showToast(todoFailMessage(r.error));
  todoState.openId = null;
  await refreshTodos();
}

/* ------- iCloud reminder writes (two-way; only wired when writable) ------- */

/* Check off / reopen a reminder. The click handler flips the row's .done class
   first (optimistic), then this writes and refreshes; a completed reminder drops
   out of the open buckets on the next read, so a checked row simply disappears. */
/* Reminder ids whose toggle write is still out. A fast double tap flipped the
   row twice and sent two opposite writes (complete, then reopen) that could
   land in either order; the click handler ignores a reminder in this set. */
const reminderWrites = new Set();

async function toggleReminder(id, completed) {
  reminderWrites.add(id);
  let r;
  try {
    r = await attemptTodo('/api/reminders/toggle', 'POST', { id, completed });
  } finally {
    reminderWrites.delete(id);
  }
  if (!r.ok) {
    showToast(reminderFailMessage(r.error));
    // The write failed, so UNDO the click handler's optimistic .done flip. Can't
    // lean on refreshTodos()'s repaint: its poll() only repaints the home card
    // inside a successful try, so offline (write fails AND the poll fails too)
    // the flipped row would strand looking "done". Repaint both surfaces from
    // the UNCHANGED cache instead — same as the chore/todo paths, which show the
    // unchanged row offline (they just never optimistically flip in the first
    // place). renderTodosPaint no-ops when no full view is mounted.
    if (hubData) renderTodoSlot(hubData);
    renderTodosPaint();
    return;
  }
  await refreshTodos();
}

async function addReminder() {
  const input = document.getElementById('todo-add-input');
  const title = ((input && input.value) || '').trim();
  if (addBusy(title)) return;                      // same one-add-at-a-time guard as addTodo
  if (!title) return;
  const lists = (hubData && hubData.reminder_lists) || [];
  if (!lists.length) return;                       // no target list -> nothing to do
  const sel = document.getElementById('todo-list-select');
  const listId = sel ? sel.value : lists[0].id;    // single list needs no picker
  todoAddInFlight = title;
  try {
    const r = await attemptTodo('/api/reminders/add', 'POST', { list_id: listId, title });
    if (!r.ok) { showToast(reminderFailMessage(r.error)); return; }
    clearAddedText(title, input);
  } finally {
    todoAddInFlight = null;
  }
  await refreshTodos();
}

async function deleteReminder(id) {
  const r = await attemptTodo('/api/reminders/delete', 'POST', { id });
  if (!r.ok) showToast(reminderFailMessage(r.error));
  todoState.openId = null;
  await refreshTodos();
}

/* Confetti + flash the first time a person finishes all their chores today. */
function fireCelebrations(people) {
  // Prune keys from earlier days so the Set can't grow unbounded across a
  // multi-day wall uptime (one key per person per completed day).
  for (const k of celebrated) { if (!k.endsWith(`:${data_date}`)) celebrated.delete(k); }
  people.forEach((p) => {
    const key = `${p.person.id}:${data_date}`;
    const complete = p.total > 0 && p.done_count === p.total;
    if (!complete) { celebrated.delete(key); return; }
    if (celebrated.has(key)) return;
    // only celebrate a *transition* to complete (not on first load of a done day)
    const prev = lastPeople.find((q) => q.person.id === p.person.id);
    if (!prev || prev.done_count === prev.total) { celebrated.add(key); return; }
    celebrated.add(key);
    const card = document.querySelector(`.person-card[data-person="${p.person.id}"]`);
    if (card) celebrate(card, p.person.color);
  });
  // a streak milestone gets the whole screen, after this card's own confetti
  soonPlayMoment(1100);
}

/* ------------------------------------------------- streak celebration
   A streak milestone (reward.moment from /api/hub) takes the whole screen
   once on every device: streak.js draws it, this decides when. */

const MOMENTS_KEY = 'fh.moments';
const momentsSeen = new Set();   // this page load's copy: storage can be blocked
let momentStop = null;           // stops the running scene
let momentOpenedAt = 0;
let momentShowing = null;       // the id on screen
let momentTimer = null;
let momentDue = 0;               // when that timer fires
const momentsHeld = new Set();   // held back by a dim wall: these wait for a touch

function momentSeen(id) {
  if (momentsSeen.has(id)) return true;
  try { return JSON.parse(localStorage.getItem(MOMENTS_KEY) || '[]').includes(id); } catch (e) { return false; }
}

function markMomentSeen(id) {
  momentsSeen.add(id);
  try {
    let ids = [];
    try { ids = JSON.parse(localStorage.getItem(MOMENTS_KEY) || '[]'); } catch (e) { /* unreadable: start over */ }
    if (!Array.isArray(ids)) ids = [];
    localStorage.setItem(MOMENTS_KEY, JSON.stringify([...ids.filter((x) => x !== id), id].slice(-30)));
  } catch (e) { /* storage blocked: once per page load */ }
}

/* Something the celebration must not cover. All chores is fine: it is where
   the last chore may just have been ticked. */
function momentBlocked() {
  return Object.keys(MODAL_CLOSERS).some(modalShown) || hasClassOn('theme-pop', 'open')
    || (overlayOpen() && (openView !== 'chores' || choreState.editing))
    || isTextField(document.activeElement)
    || document.visibilityState === 'hidden';
}

/* The first unseen milestone this screen may play now, or null. A phone in a
   hand plays it any time. The wall waits out the dim (night, or nobody home)
   and then for a touch, so it never plays to an empty room at six in the
   morning. One from an earlier day waits for a touch too. */
function nextMoment() {
  if (!hubData) return null;
  const waiting = (hubData.people || []).filter((p) => {
    const m = p.reward && !p.reward.error && p.reward.moment;
    return m && !momentSeen(m.id);
  });
  const wall = !phoneLayoutActive();
  if (wall && document.body.classList.contains('is-night')) {
    waiting.forEach((p) => momentsHeld.add(p.reward.moment.id));
    return null;
  }
  if (momentBlocked()) return null;
  const touched = Date.now() - lastInteraction < INTERACTION_QUIET_MS;
  return waiting.find(({ reward: { moment: m } }) => !wall || touched
    || (m.day === data_date && !momentsHeld.has(m.id))) || null;
}

function soonPlayMoment(ms = 600) {
  // the later of two asks wins, so a tap's own ask can't cut the confetti short
  const due = Date.now() + ms;
  if (momentTimer) {
    if (due <= momentDue) return;
    clearTimeout(momentTimer);
  }
  momentDue = due;
  momentTimer = setTimeout(() => {
    momentTimer = null;
    const p = nextMoment();
    if (p) openMoment(p);
  }, ms);
}

function openMoment(p) {
  const root = document.getElementById('streak-moment');
  const m = p.reward && p.reward.moment;
  if (!root || !m || modalShown('streak-moment')) return;
  const color = safeColor(p.person.color);
  const words = document.getElementById('sm-words');
  const day = document.getElementById('sm-day');
  root.style.setProperty('--pc', color);
  root.classList.remove('landed');
  day.textContent = '';
  words.innerHTML = `<div class="sm-name">${escapeHtml(p.person.name)}</div>`
    + `<div class="sm-streak">${Number(m.at)} days in a row</div>`
    + (Number(m.cents) > 0 ? `<div class="sm-prize">${formatBonus(m.cents)} earned</div>` : '');
  root.classList.remove('hidden');
  momentOpenedAt = Date.now();
  momentShowing = m.id;
  dialogOpened('streak-moment');
  // a full screen layer must never get stuck: any failure, now or mid-scene, closes it
  const failed = (e) => {
    console.error('streak celebration could not play', e);
    momentsSeen.add(m.id);   // don't retry every poll; the card's button still can
    closeMoment();
  };
  let still = false;
  try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* play it */ }
  try {
    momentStop = streakScene(document.getElementById('sm-canvas'), {
      days: Number(m.at), color, still,
      onDay: (n) => { day.textContent = `Day ${n}`; },
      // seen once the number has landed: a phone locked before that gets it again
      onLand: () => { root.classList.add('landed'); markMomentSeen(m.id); },
      onEnd: closeMoment,
      onError: failed,
    });
  } catch (e) { failed(e); }
}

/* `byHand`: a tap or Escape. */
function closeMoment(byHand) {
  const root = document.getElementById('streak-moment');
  if (!root || root.classList.contains('hidden')) return;
  if (byHand === true) {
    // the tap that ticked the last chore may still be bouncing
    if (Date.now() - momentOpenedAt < 1500) return;
    // closed before the number landed, maybe by a tap meant for a chore: not
    // again on this page, but not used up either
    momentsSeen.add(momentShowing);
  }
  if (momentStop) { momentStop(); momentStop = null; }
  momentShowing = null;
  root.classList.add('hidden');
  dialogClosed('streak-moment');
  soonPlayMoment();   // two on one day: the next one follows
}

function replayMoment(pid) {
  const p = hubData && hubData.people.find((q) => String(q.person.id) === String(pid));
  if (p) openMoment(p);
}

/* ------------------------------------------------------ year in review
   Story pages about the year (year.js draws them, /api/year has the numbers).
   A button in the wall's header, and a row over the cards on a phone, open
   it from December 15 to January 2. It never opens by itself. */

const yearState = { pages: [], at: 0, seq: 0, loading: false, count: null };

function yearRowHtml(year) {
  return Number(year) > 0
    ? `<button class="yr-row" type="button" data-year-open="1"><span aria-hidden="true">✨</span> Our ${Number(year)} in review<span class="yr-see">See it</span></button>` : '';
}

function renderYear(data) {
  const pill = document.getElementById('yr-pill');
  if (!pill) return;
  const year = Number(data.year) || 0;
  pill.hidden = !year;
  pill.textContent = year ? `✨ Our ${year}` : '';
}

/* The "right now" line (now.js says what is on it). Repaints only when the
   words change, so a finger on a button never loses it to a refresh. */
const NOW_HUB_STALE_MS = 5 * 60000;
let nowShown = '';
function renderNow(now = Date.now()) {
  const el = document.getElementById('now');
  if (!el || !hubData) return;
  try {
    const html = nowHtml(nowItems({ hub: hubData, laundry: laundryData, fleet: fleetData,
      on: featureEnabled, today: todayISO(), hubStale: now - hubDataAt > NOW_HUB_STALE_MS,
      fleetStale: fleetFails > 0,
      down: document.body.dataset.conn === 'down' ? hubDataAt : null }, now));
    if (html === nowShown) return;
    nowShown = html;
    el.innerHTML = html;
    el.hidden = !html;
  } catch (e) {
    nowShown = '';        // never leave "in 12 min" standing on a line that broke
    el.hidden = true;
    throw e;
  }
}

/* Every caller (a poll, the timer, a laundry update) comes through here: a failure shows in the header
   like any other part's, instead of reading as a bad laundry feed. */
function nowBeat() {
  renderStep('renderNow', () => renderNow());
  if (document.body.dataset.conn === 'up') paintConnWord();
}

let nowRetrying = false;
function nowGo(btn) {
  const go = btn.dataset.now;
  if (go === 'offline') {   // a tap asks again, one at a time
    if (nowRetrying) return;
    nowRetrying = true;
    poll().finally(() => { nowRetrying = false; });
    return;
  }
  if (go === 'event') { openEventDetail(btn.dataset.nowId); return; }
  if (go === 'chores') { openOverlay('chores'); return; }
  if (phoneLayoutActive()) setTab(go === 'laundry' ? 'laundry' : 'weather');
  const slot = document.getElementById(`${go}-slot`);
  if (slot) slot.scrollIntoView({ block: 'center' });
}

async function openYear() {
  if (yearState.loading || modalShown('year-review')) return;   // a second tap changes nothing
  yearState.loading = true;
  const seq = ++yearState.seq;
  let pages;
  try {
    const d = await j('/api/year');
    if (seq !== yearState.seq) return;
    pages = yearPages(d);
  } catch (e) {
    console.error('year in review could not open', e);
    if (seq !== yearState.seq) return;
    yearState.loading = false;
    if (e.status === 404) {         // over, or switched off, since this page last looked
      showToast('The year in review isn’t open right now.');
      poll();
    } else {
      showToast('The year in review couldn’t load. Try again in a minute.');
    }
    return;
  }
  yearState.loading = false;
  // something else was opened while it loaded: that is what they want now
  if (surfaceOpen()) return;
  yearState.pages = pages;
  document.getElementById('yr-bars').innerHTML = pages.map(() => '<i></i>').join('');
  document.getElementById('year-review').classList.remove('hidden');
  showYearPage(0);
  dialogOpened('year-review', document.getElementById('yr-next'));
  armIdle();
}

function showYearPage(at) {
  const page = yearState.pages[at];
  yearState.at = at;
  const root = document.getElementById('year-review');
  root.style.setProperty('--yc', page.color);
  const url = (p) => `seasons/${p.scene}.webp`;
  document.getElementById('yr-bg').style.backgroundImage = `url("${url(page)}")`;
  const next = yearState.pages[at + 1];
  if (next) { const im = new Image(); im.src = url(next); }   // ready before the tap
  Array.from(document.getElementById('yr-bars').children).forEach((b, i) => b.classList.toggle('on', i <= at));
  const host = document.getElementById('yr-page');
  host.innerHTML = page.html;
  host.classList.remove('in');
  void host.offsetWidth;            // start the entrance again
  host.classList.add('in');
  const back = document.getElementById('yr-back');
  if (at === 0 && document.activeElement === back) document.getElementById('yr-next').focus();
  back.disabled = at === 0;
  document.getElementById('yr-next').textContent = next ? 'Next' : 'Done';
  countUpYear(host.querySelector('.yr-n'));
}

/* The big number runs up to its value in under a second. */
function countUpYear(el) {
  if (yearState.count) { clearInterval(yearState.count); yearState.count = null; }
  if (!el) return;
  const to = Number(el.dataset.n) || 0;
  let still = false;
  try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* count */ }
  if (still || to < 10) return;
  const t0 = Date.now();
  const paint = () => {
    const t = Math.min(1, (Date.now() - t0) / 900);
    el.textContent = yearNum(to * (1 - (1 - t) ** 3));
    if (t === 1) { clearInterval(yearState.count); yearState.count = null; }
  };
  paint();
  yearState.count = setInterval(paint, 40);
}

/* Forward or back. Past the last page it closes. */
function stepYear(by) {
  const to = yearState.at + by;
  if (to >= yearState.pages.length) { closeYear(); return; }
  if (to >= 0) showYearPage(to);
}

function closeYear() {
  yearState.loading = false;
  yearState.seq++;                  // one still loading must not pop up later
  const root = document.getElementById('year-review');
  if (!root || root.classList.contains('hidden')) return;
  if (yearState.count) { clearInterval(yearState.count); yearState.count = null; }
  root.classList.add('hidden');
  dialogClosed('year-review');
  soonPlayMoment();
}

/* A tap anywhere: the left quarter goes back, the rest goes on. */
function tapYear(e) {
  if (e.target.closest('[data-yr-close]')) { closeYear(); return; }
  const btn = e.target.closest('[data-yr-step]');
  if (btn) { stepYear(Number(btn.dataset.yrStep)); return; }
  stepYear(e.clientX < window.innerWidth / 4 ? -1 : 1);
}

function celebrate(card, color) {
  card.classList.add('card-celebrate');
  const burst = document.createElement('div');
  burst.className = 'confetti';
  for (let i = 0; i < 8; i++) {
    const bit = document.createElement('span');
    bit.className = 'confetti-particle';
    bit.style.background = color;
    bit.style.setProperty('--dx', `${Math.round((i - 3.5) * 22)}px`);
    bit.style.setProperty('--dy', `${28 + (i % 3) * 16}px`);
    burst.appendChild(bit);
  }
  card.appendChild(burst);
  setTimeout(() => { card.classList.remove('card-celebrate'); burst.remove(); }, 1000);
}

/* --------------------------------------------------------------- tiles */

function tileCamera(cam) {
  if (cam.demo) return tileCameraDemo(cam);
  // Live WebRTC embed (sub-second), not a snapshot loop — the 5s JPEG refresh
  // read as choppy on the wall. Starts offline; the probe flips it live.
  const src = escapeHtml(cam.src);
  return `<button class="card tile tile-camera is-offline" type="button" data-overlay="camera:${src}" data-cam="${src}">`
    + `<div class="tile-label">${escapeHtml(cam.label)}</div>`
    + `<iframe class="cam-frame hidden" title="${escapeHtml(cam.label)} camera"></iframe>`
    + `<span class="tile-live hidden">● LIVE</span>`
    + `<span class="tile-offline">offline</span>`
    + `</button>`;
}

/* Demo mode: no go2rtc stream to embed, so paint a static gradient placeholder
   with a small "DEMO VIEW" marker in the same tile chrome. The tile still opens
   full-screen (a matching full-bleed placeholder); the probe skips it. */
/* A demo camera's still photo (static/demo-cams/<name>.webp, styled per name
   in styles.css), or '' to keep the gradient. Only a plain slug is trusted. */
function demoStill(cam) {
  return typeof cam.still === 'string' && /^[a-z0-9-]+$/.test(cam.still) ? cam.still : '';
}

function demoCamClass(cam) {
  const still = demoStill(cam);
  if (still) return { cls: 'cam-demo cam-demo-photo', still };
  return { cls: `cam-demo cam-demo-${cam.tone === 'warm' ? 'warm' : 'cool'}`, still: '' };
}

function tileCameraDemo(cam) {
  const src = escapeHtml(cam.src);
  const { cls, still } = demoCamClass(cam);
  const stillAttr = still ? ` data-still="${still}"` : '';
  return `<button class="card tile tile-camera" type="button" data-overlay="camera:${src}" data-cam="${src}">`
    + `<div class="tile-label">${escapeHtml(cam.label)}</div>`
    + `<div class="${cls}"${stillAttr}><span class="cam-demo-mark">Demo view</span></div>`
    + `<span class="tile-live">● LIVE</span>`
    + `</button>`;
}

/* Weather/climate glances live in the always-on panels (2026-08-12: the
   small duplicate tiles were removed); cameras are config-driven tiles. */
let tilesBuilt = false;
function initTiles() {
  if (tilesBuilt || !links.cameras) return;
  const cams = links.cameras || [];
  document.getElementById('tiles').innerHTML = cams.length
    ? sectionHead('Cameras', { overlay: 'cameras-page', expandLabel: 'Camera page' })
      + cams.map(tileCamera).join('')
    : '';
  tilesBuilt = true;
}

/* Cameras-tab 2x2 live grid (phones/tablets). Same config-driven tiles as the
   wall column, but from the camera_page list and laid out 2-up by CSS (see
   .camgrid). Hidden on the wall; shown only under the mobile Cameras tab. */
let camGridBuilt = false;
function initCamGrid() {
  // Guard on links.camera_page like initTiles guards on links.cameras: don't
  // latch built until the links payload has arrived.
  if (camGridBuilt || !links.camera_page) return;
  const el = document.getElementById('camgrid');
  if (!el) return;
  el.innerHTML = links.camera_page.map(tileCamera).join('');
  camGridBuilt = true;
}

/* Two signals decide a tile's state.

   1. A snapshot probe per camera (/api/tiles/camera.jpg: go2rtc grabs one
      keyframe). It answers "is this camera up at all?" even before the tile's
      own stream has connected, so a dead camera never shows a black frame.
   2. The tile's own player. The iframe is the hub's same-origin /go2rtc/ page,
      so the wall can read its <video>: a frame count that moves is a stream
      that is really playing.

   Both are needed because each fails on its own (seen on the live wall,
   2026-10): Wyze cameras reach go2rtc through the bridge's cloud path, and
   one snapshot in a few dozen times out while the video plays fine. Trusting
   the probe alone flipped a playing tile to "offline" for a whole 30s cycle
   and then cold-restarted its stream. And go2rtc's player gives up for good
   when its first connect is refused (it shows "error" and never retries), or
   sits on a frozen frame after its source stalls, under a LIVE badge.

   So: a tile is LIVE when its video is moving, or when the probe answers and
   the player has nothing against it yet (just started, or can't be read)
   and no reload has failed yet; after one, it must be seen playing.
   A camera that answers but whose player errored, never started, or froze
   reads "connecting" (frame dimmed, no LIVE badge) and gets its frame
   reloaded after CAM_STALL_MS, then backing off: a device that can never
   play a stream must not restart it every cycle forever. While any shown
   tile is offline or still starting, the probe re-runs on a short backoff
   (CAM_RETRY_MS) rather than waiting out the 30s cadence, so a refresh that
   lands on a slow first snapshot paints in seconds, not half a minute.

   Only cameras with a tile on screen are probed: the wall carries the hidden
   phone grid too, and probing those every 30s woke their Wyze cloud sessions
   for nobody. Opening the Cameras tab or the camera page probes them then. */
const CAM_STALL_MS = 15000;    // a shown stream gets this long to start (or stall) before a reload
const CAM_ERROR_MS = 5000;     // the same, for a player that already gave up (it never retries itself)
const CAM_STALL_MAX_MS = 240000;   // reload backoff cap for a stream that keeps failing to play
const CAM_GIVE_UP_STALLS = 3;  // reloads that didn't play before a tile stops claiming LIVE
const CAM_LOOK_MIN_MS = 1000;  // two looks at a player closer than this can't tell still from slow
// A baseline older than this is no baseline: the tile was hidden (its video
// paused) or the tab was throttled, so a still picture since then means
// nothing. Comfortably above the CAM_PROBE_MS beat plus a probe timeout.
const CAM_LOOK_STALE_MS = 60000;
// Reloads only stop counting toward giving up once the stream is still
// playing this long after its (re)start. Counting moving looks instead was
// beatable: probes come irregularly (another camera's fast lane, tab taps),
// so a stream that plays a few seconds and freezes again could rack up two.
const CAM_SETTLE_MS = 60000;
const CAM_RETRY_MS = [3000, 6000, 12000, 24000];   // fast re-probe backoff, then the CAM_PROBE_MS beat
// A tile whose camera answers but which hasn't been seen playing since its
// (re)start is looked at again this soon, so LIVE (or a reload) follows the
// picture within seconds instead of waiting on the backoff above. Bounded by
// CAM_STARTING_MS after each start; the hub caches snapshots for a few
// seconds, so these extra checks are cheap.
const CAM_START_CHECK_MS = 2000;
const CAM_STARTING_MS = 30000;
// A stats read that hasn't answered in this long is given up on (the
// element's counters are used instead): one stuck promise must not keep
// the probe "in flight" and stop every later camera check.
const CAM_STATS_TIMEOUT_MS = 4000;

async function probeCamera() {
  // Probe the UNION of the wall column and the Cameras-tab grid, deduped by
  // src: one camera can appear on both surfaces (its snapshot producer is
  // shared, so one probe serves every tile of that src — see probeOneCamera).
  const bySrc = new Map();
  for (const cam of [...(links.cameras || []), ...(links.camera_page || [])]) {
    if (!bySrc.has(cam.src)) bySrc.set(cam.src, cam);
  }
  // One camera's bad tile must not stop the rest updating, or the fast lane
  // being armed: a throw is logged and counts as "not settled yet".
  const results = await Promise.all([...bySrc.values()].map((cam) =>
    probeOneCamera(cam).catch((e) => {
      console.warn(`camera ${cam.src}: tile update failed`, e);
      return { unsettled: true };
    })));
  scheduleCamRetry(results.some((r) => r.unsettled || r.fresh || r.starting),
    results.some((r) => r.fresh));
  scheduleCamStartCheck(results.some((r) => r.starting));
}

/* What the tile's go2rtc player is doing, read from its same-origin iframe:
   'error' (it gave up: go2rtc refused the connect; or the page loaded with
   no player in it, e.g. the hub's 502 while go2rtc restarted; or, past its
   start window, there is still no player or no <video> in it), 'playing'
   (the same counter on the same connection grew since the last look),
   'stuck' (it did not), or null when there is nothing to judge yet:
   the player can't be read (still loading, or the browser won't let us
   look), this is the first look since a (re)start, or the page is hidden
   (the player pauses itself there, so a still video means nothing). null
   never triggers a reload.
   frame._camMoved records whether a 'playing' came from a real frame count
   or only from the clock (see camVideoMark).
   A count is only compared with the same counter on the same connection:
   go2rtc's player rebuilds its connection on its own (counting from 0
   again), and a look can fall back from one counter to another; a jump
   across either is a new baseline, never proof of life. */
async function camPlayerState(frame) {
  if (document.visibilityState === 'hidden') {
    // Start over on return: the player reconnects itself then, so give it
    // the same start window as a fresh load before judging it.
    resetCamLook(frame);
    return null;
  }
  let doc;
  try {
    doc = frame.contentDocument;
  } catch (e) {
    doc = null;
  }
  if (doc === undefined) return null;   // no document to look at here at all
  if (doc === null) {
    // A browser gives null (or throws) for a cross-origin page, e.g. a proxy
    // in between: the probe alone is in charge then. Say so once, or that
    // silently drops the player signal.
    if (frame.src && !frame._camUnreadable) {
      frame._camUnreadable = true;
      console.warn('camera tile: cannot read its player (cross-origin?); judging by snapshots only');
    }
    return null;
  }
  const pastStart = Date.now() - (frame._camStartedAt || 0) >= CAM_STALL_MS;
  const vs = doc.querySelector('video-stream');
  if (!vs) {
    // A loaded page with no player is not "still loading": a fresh iframe's
    // about:blank is complete too, so that one is skipped until the start
    // window ends (a navigation that never finishes is stuck as well).
    const loaded = doc.readyState === 'complete'
      && doc.location && doc.location.href !== 'about:blank';
    return loaded || pastStart ? 'error' : null;
  }
  const mode = vs.querySelector('.mode');
  if (mode && mode.textContent === 'error') return 'error';
  const video = vs.querySelector('video');
  // A player element that never built its <video> (its script failed to
  // load) is as stuck as one that said "error", once it has had its chance.
  if (!video) return pastStart ? 'error' : null;
  // The frame may be reloaded by an overlapping run while the stats are
  // read: this look then belongs to the old stream, so it says nothing.
  const gen = frame._camGen;
  const mark = await camVideoMark(vs, video);
  if (!mark || frame._camGen !== gen) return null;
  const now = Date.now();
  const last = frame._camLook;
  if (last && now - last.at > CAM_LOOK_STALE_MS) {
    // Shown again after being hidden, or a throttled tab: judge from here,
    // with a full start window, instead of calling a paused video frozen.
    resetCamLook(frame);
    frame._camLook = { mark, at: now, since: now };
    return null;
  }
  // A new baseline, not a verdict: the first look, a different counter (the
  // clock until the first frame, a fallback while stats fail), a rebuilt
  // connection, or a count that went down: none can be compared.
  // One new baseline is normal (go2rtc rebuilds its connection now and
  // then). But an unbroken run of them lasting a whole start window, with no
  // verdict in between (a connection rebuilt on every look), is stuck: no
  // verdict must not mean LIVE forever. The run is timed from its FIRST
  // baseline, never from the last verdict: verdicts on a healthy tile come
  // only once per 30s beat.
  if (!last || last.mark.kind !== mark.kind || last.mark.conn !== mark.conn
      || mark.value < last.mark.value) {
    const since = last && last.since !== undefined ? last.since : now;
    if (now - since >= CAM_STALL_MS) {
      frame._camLook = { mark, at: now, since: now };
      return 'stuck';
    }
    frame._camLook = { mark, at: now, since };
    return null;
  }
  // Too soon after the last look to tell a still picture from a slow one:
  // keep the older baseline and judge next time.
  if (now - last.at < CAM_LOOK_MIN_MS) return null;
  frame._camLook = { mark, at: now };   // a verdict ends any run of baselines
  if (mark.value === last.mark.value) return 'stuck';
  frame._camMoved = mark.kind === 'clock' ? 'clock' : 'frames';
  return 'playing';
}

/* How far a <video> has got. A live WebRTC video's clock keeps running over
   a frozen or black picture; a frame count can't, so use one whenever there
   is one. Best is the WebRTC connection's own count of decoded frames
   (go2rtc's player keeps it as .pc): it is standard, and it keeps counting
   while the tile is scrolled out of view. Firefox (the real wall's browser)
   stops painting an off-screen iframe, so its mozPaintedFrames stands still
   there, and its getVideoPlaybackQuality reports 0 for WebRTC video (both
   checked on Firefox 140 ESR against the live cameras). Tiles always ask for
   WebRTC, so no connection means it isn't made yet or is between a drop and
   go2rtc's own reconnect; the element's counters are the backstop then, and
   the clock is the last resort, never trusted over a failed snapshot (see
   probeOneCamera). Each mark names its counter (`kind`) and connection
   (`conn`) so camPlayerState never compares two different counts. null if
   the player went away mid-read. */
async function camVideoMark(vs, video) {
  if (vs.pc && typeof vs.pc.getStats === 'function') {
    // A connection with no video stats yet (it is still negotiating) counts
    // as 0 decoded frames, not as "no counter": switching from the clock to
    // the frame count once the first frame lands would cost a whole extra
    // look before a reloaded tile could be seen to play.
    try {
      let decoded = 0;
      let timer = null;
      const stats = await Promise.race([
        vs.pc.getStats(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('getStats timed out')), CAM_STATS_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      stats.forEach((r) => {
        if (r.type === 'inbound-rtp' && r.kind === 'video' && typeof r.framesDecoded === 'number') {
          decoded += r.framesDecoded;
        }
      });
      return { kind: 'decoded', conn: vs.pc, value: decoded };
    } catch (e) { /* connection closing: try the element's counters */ }
  }
  try {
    try {
      const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
      if (q && q.totalVideoFrames > 0) return { kind: 'quality', conn: null, value: q.totalVideoFrames };
    } catch (e) { /* not supported here: try the next counter */ }
    const painted = Number(video.mozPaintedFrames);
    if (painted > 0) return { kind: 'painted', conn: null, value: painted };
    return { kind: 'clock', conn: null, value: Number(video.currentTime) || 0 };
  } catch (e) {
    return null;   // the page was torn down mid-read (a reload): no look
  }
}

/* Forget what the player looked like and restart its start window: after a
   (re)load, after being hidden, or after the page was in the background. */
function resetCamLook(frame) {
  frame._camLook = undefined;
  frame._camStartedAt = Date.now();
  frame._camPlayedSinceStart = false;
  frame._camGen = (frame._camGen || 0) + 1;
  // Only a judging restart, not a new stream: until it is judged again the
  // tile keeps whatever badge it had (see probeOneCamera).
  frame._camResetOnly = true;
}

/* Every shown tile starts its judging over: for a tab that shows them again
   (its videos were display:none and painted nothing meanwhile). */
function freshCamLooks() {
  document.querySelectorAll('.tile-camera').forEach((tile) => {
    const frame = tile.querySelector('.cam-frame');
    if (frame && frame.src) resetCamLook(frame);
  });
}

/* (Re)start a tile's stream and note when, so camPlayerState's verdicts are
   judged against how long the player has actually had. */
function startCamFrame(frame, url) {
  frame.src = url;
  resetCamLook(frame);
  frame._camResetOnly = false;
  frame._camLoadedAt = frame._camStartedAt;   // the settle clock: real loads only
  frame._camUnreadable = false;               // a new page: say it again if it can't be read
}

async function probeOneCamera(cam) {
  const idle = { unsettled: false, fresh: false, starting: false };
  if (cam.demo) return idle;   // placeholder tile: no stream, nothing to probe
  // A src can render on two surfaces (wall column + Cameras-tab grid); update
  // EVERY shown tile for it. One snapshot probe drives them all (the
  // producer is shared), but each tile owns its own frame/live/offline state.
  // Match on dataset.cam, not a selector built from cam.src: a config src
  // with a quote or backslash in it would break (or change) the selector.
  // Never touch a hidden tile (mobile: cams live behind their tab; the wall's
  // phone grid; offsetParent is null while display:none): no stream starts
  // into it and no probe is spent on it. The tab or page that shows it
  // probes again when it opens. Its last look is dropped, so when it shows
  // again a video that was paused meanwhile is not taken for frozen.
  const all = Array.from(document.querySelectorAll('.tile-camera'))
    .filter((t) => t.dataset.cam === cam.src);
  const tiles = all.filter((t) => t.offsetParent !== null);
  all.forEach((t) => {
    const frame = t.querySelector('.cam-frame');
    if (!frame) return;
    if (t.offsetParent === null) frame._camWasHidden = true;
    else if (frame._camWasHidden) { delete frame._camWasHidden; if (frame.src) resetCamLook(frame); }
  });
  if (!tiles.length) return idle;
  // Start each tile's stream WITH the probe, not after it: both share the
  // same go2rtc producer, so the WebRTC connect overlaps the probe's
  // round-trip and the tile paints on the stream's next keyframe instead of
  // queueing behind the snapshot. The frame stays hidden (offline badge up)
  // until the camera answers, so a dead camera never shows a black frame.
  // Look at each player before the probe as well as after it: a slow probe
  // (a failing one waits out go2rtc's timeout) then spans a real interval,
  // so a playing video is known in this same cycle, not the next.
  const before = new Map();
  tiles.forEach((tile) => {
    const frame = tile.querySelector('.cam-frame');
    if (!frame) return;
    frame._camMoved = undefined;   // set by this cycle's looks only
    if (!frame.src) startCamFrame(frame, cam.tile);
    else before.set(frame, camPlayerState(frame));   // a promise; read after the probe
  });
  let ok = false;
  try {
    // probeOk (common.js): bounds the probe with J_TIMEOUT_MS so a
    // connected-but-unresponsive server can't leave it in flight forever,
    // and drops the snapshot body instead of downloading it.
    ok = await probeOk(`/api/tiles/camera.jpg?src=${encodeURIComponent(cam.src)}&probe=${Date.now()}`);
  } catch (e) { /* down (or timed out) */ }
  let unsettled = false;
  let fresh = false;
  let starting = false;
  for (const tile of tiles) {
    const frame = tile.querySelector('.cam-frame');
    if (!frame) continue;
    // Either look seeing movement wins: the look after a fast probe spans
    // barely CAM_LOOK_MIN_MS, too short to overrule a longer one that saw
    // the video move.
    const looks = [before.has(frame) ? await before.get(frame) : null, await camPlayerState(frame)];
    let player = looks.includes('error') ? 'error'
      : looks.includes('playing') ? 'playing'
      : (looks[1] ?? looks[0]);
    // A moving clock is weak evidence (it runs over a frozen WebRTC picture):
    // it keeps a tile live while the snapshot agrees, never against it.
    if (player === 'playing' && !ok && frame._camMoved !== 'frames') player = null;
    if (player === 'playing') frame._camPlayedSinceStart = true;
    if (player !== null) frame._camResetOnly = false;   // judged again
    // Settled: still playing a minute after the stream was LOADED. Judging
    // restarts (tab switches, coming back to the page) don't move that clock,
    // or a phone whose Cameras tab is opened often would never settle.
    const loadedAt = frame._camLoadedAt ?? frame._camStartedAt ?? 0;
    if (player === 'playing' && Date.now() - loadedAt >= CAM_SETTLE_MS) {
      frame._camStalls = 0;
    }
    const stallsSoFar = frame._camStalls || 0;
    const gaveUp = stallsSoFar >= CAM_GIVE_UP_STALLS;
    // A still picture inside the first start window is not held against a
    // stream yet (a cold Wyze connect takes seconds; a re-shown or woken
    // tile's video resumes a moment later), so a refresh doesn't flicker
    // LIVE -> connecting -> LIVE. Once a reload has already failed, it is.
    const inStart = Date.now() - (frame._camStartedAt || 0) < CAM_STALL_MS;
    const startGrace = player === 'stuck' && inStart && stallsSoFar === 0;
    // LIVE: the video is moving, or the camera answers and its player has
    // shown nothing wrong yet. A camera that answers but whose player errored
    // or froze is "connecting", not LIVE over a black or frozen frame. After
    // a failed reload, "nothing wrong yet" isn't enough: the fresh connect
    // must be seen to play, or the badge would flash LIVE after every reload.
    let live = player === 'playing'
      || (ok && stallsSoFar === 0 && (player === null || startGrace));
    const wasLive = !tile.classList.contains('is-offline');
    // No verdict this cycle (looks too close together, or a judging restart
    // that hasn't been judged yet) keeps the LIVE badge of a tile already
    // seen playing since its start, or one only restarted for judging,
    // instead of flashing "connecting" over a playing picture.
    const keep = ok && player === null && wasLive
      && (frame._camResetOnly || frame._camPlayedSinceStart);
    if (keep) live = true;
    if (wasLive && !live) {
      fresh = true;   // a new drop: restart the fast re-probe
      console.warn(`camera ${cam.src}: ${ok ? 'answers but its stream is not playing' : 'not answering'}`);
    }
    if (frame.dataset.reconnect && player === 'playing') {
      // It came back by itself (go2rtc's player reconnects on its own when
      // its connection drops): the picture is moving, leave it be.
      delete frame.dataset.reconnect;
    } else if (ok && frame.dataset.reconnect) {
      // Offline -> up: reload for a deterministic fresh connect. A player
      // that connected against a DEAD producer may never have established
      // its session, and its self-reconnect is go2rtc internals this repo
      // doesn't control. The reload happens while the frame is still hidden
      // behind the offline badge, so nothing visible cold-restarts.
      delete frame.dataset.reconnect;
      startCamFrame(frame, cam.tile);
      unsettled = true;   // re-check soon that the fresh connect plays
    } else if (ok && (player === 'error' || player === 'stuck')) {
      // Up, but this tile isn't showing it: the player gave up ('error'), or
      // never started or froze ('stuck'). Give a fresh start CAM_STALL_MS to
      // play first (a cold Wyze stream takes seconds; an 'error' is final,
      // so CAM_ERROR_MS), then reload it, doubling the wait after each
      // reload that didn't take, up to CAM_STALL_MAX_MS. The reloads carry
      // on past CAM_GIVE_UP_STALLS: giving up only drops the LIVE claim.
      const stalls = frame._camStalls || 0;
      const base = player === 'error' ? CAM_ERROR_MS : CAM_STALL_MS;
      const wait = Math.min(base * 2 ** stalls, CAM_STALL_MAX_MS);
      if (Date.now() - (frame._camStartedAt || 0) >= wait) {
        console.warn(`camera ${cam.src}: stream ${player === 'error' ? 'refused' : 'not playing'}, reconnecting`);
        startCamFrame(frame, cam.tile);
        frame._camStalls = stalls + 1;
        if (frame._camStalls === CAM_GIVE_UP_STALLS) {
          console.warn(`camera ${cam.src}: ${CAM_GIVE_UP_STALLS} reconnects never played; no longer shown as LIVE until it does`);
        }
      }
      unsettled = true;
    } else if (!live) {
      if (frame.src && !ok) frame.dataset.reconnect = '1';
      unsettled = true;
    } else if (player === null && Date.now() - (frame._camStartedAt || 0) < CAM_STALL_MS) {
      unsettled = true;   // just started: look again soon to see it play
    }
    // A camera that answers keeps its frame on screen even when not LIVE
    // (dimmed, "connecting"): a reload may yet take, and a frame left in
    // display:none can't be seen to start playing again. Only a camera that
    // doesn't answer hides its frame behind the offline badge.
    frame.classList.toggle('hidden', !live && !ok);
    tile.querySelector('.tile-live').classList.toggle('hidden', !live);
    const badge = tile.querySelector('.tile-offline');
    badge.classList.toggle('hidden', live);
    badge.textContent = !ok ? 'offline' : gaveUp ? 'no video' : 'connecting';
    tile.classList.toggle('is-offline', !live);
    if (ok && !frame._camPlayedSinceStart
        && Date.now() - (frame._camStartedAt || 0) < CAM_STARTING_MS) starting = true;
  }
  return { unsettled, fresh, starting };
}

/* The fast lane between CAM_PROBE_MS beats: while any shown tile is offline
   or still starting, probe again on the CAM_RETRY_MS backoff; once every
   tile is settled, stop and reset. A tile that has just dropped (`fresh`)
   restarts the backoff, so one camera that stays down for hours doesn't use
   up the fast lane for another that drops later. One timer at a time, and it
   goes through scheduledProbeCamera so it never stacks on a run in flight.
   Nothing is armed while the page is hidden (nobody is watching, and every
   look there reads "just started"); coming back runs a probe at once and
   starts the backoff over (see the visibilitychange listener below). */
let camRetryTimer = null;
let camRetryStep = 0;
function scheduleCamRetry(unsettled, fresh = false) {
  if (!unsettled) { camRetryStep = 0; return; }
  if (fresh) camRetryStep = 0;
  if (document.visibilityState === 'hidden') return;
  if (camRetryTimer !== null || camRetryStep >= CAM_RETRY_MS.length) return;
  camRetryTimer = setTimeout(() => {
    camRetryTimer = null;
    scheduledProbeCamera();
  }, CAM_RETRY_MS[camRetryStep]);
  camRetryStep += 1;
}

/* The quick look while a tile is starting (CAM_START_CHECK_MS): its own
   timer, so it never uses up the CAM_RETRY_MS backoff, and like that lane
   it goes through scheduledProbeCamera and does nothing on a hidden page. */
let camStartTimer = null;
function scheduleCamStartCheck(starting) {
  if (!starting || camStartTimer !== null || document.visibilityState === 'hidden') return;
  camStartTimer = setTimeout(() => {
    camStartTimer = null;
    scheduledProbeCamera();
  }, CAM_START_CHECK_MS);
}

/* A phone that slept, or a tab in the background: the players paused, so
   every tile starts its judging over, and on return the tiles are probed at
   once instead of keeping a stale LIVE badge until the next 30s beat. */
document.addEventListener('visibilitychange', () => {
  document.querySelectorAll('.tile-camera').forEach((tile) => {
    const frame = tile.querySelector('.cam-frame');
    if (frame && frame.src) resetCamLook(frame);
  });
  if (document.visibilityState !== 'hidden') {
    camRetryStep = 0;
    scheduledProbeCamera({ queue: true });
  }
});

/* ------------------------------------------------------------ mobile tabs */

/* The tab bar only renders under the CSS mobile breakpoint; each tab shows a
   slice of the one page. Panels and camera frames were display:none while
   hidden, so entering a tab re-fits panels / starts the paused streams. */
/* Jump the page back to the top. window.scrollTo alone is unreliable on iOS
   Safari (it gets ignored right after a tap / during momentum scrolling), so
   also zero the scrolling element and both document roots — whichever one is
   actually the scroller then lands at the top. */
function scrollPageToTop() {
  scrollTo(0, 0);
  const se = document.scrollingElement;
  if (se) se.scrollTop = 0;
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
  // On the phone the scroller is .wrap (the app-shell content region), not the
  // window — reset it too so a tab tap lands at the top there as well.
  const wrap = document.querySelector('.wrap');
  if (wrap) wrap.scrollTop = 0;
}

// Which integration(s) back each phone tab. A tab shows when ANY backing
// feature is enabled, so the calendar tab survives on any one calendar source
// and the weather tab survives on either weather or climate. Chores/To-Dos are
// always-available features, so their tabs track their single toggle.
const TAB_FEATURES = {
  chores: ['chores'],
  todos: ['todos'],
  cal: ['google_calendar', 'ics_calendar', 'icloud_caldav'],
  cams: ['cameras'],
  weather: ['weather', 'climate'],
  laundry: ['laundry'],
};

// A custom dashboard panel (links.panels entry that isn't the weather/climate
// slot) has no toggle of its own: it keeps the panels column, the phone's
// Weather tab, and the not-empty state alive even with weather+climate off.
function customPanelExists() {
  return ((links && links.panels) || [])
    .some((p) => p.id !== 'weather' && p.id !== 'climate');
}

// True unless the integration is present AND disabled. Fail-open: an id absent
// from the payload (older server, transient gap) is treated as on, never
// blanking a surface on a hiccup.
function featureEnabled(id) {
  const list = (hubData && hubData.integrations) || lastIntegrations || [];
  const e = list.find((x) => x.id === id);
  return e ? !!e.enabled : true;
}

// Always-available features (never configurable off the registry the way the
// integrations are): an id ABSENT from a non-empty payload must fail OPEN
// (featureEnabled), same as an id that's simply missing from an older/partial
// server response — never treated as "off" the way an absent, genuinely-
// configurable integration (calendar/cameras/weather/climate) legitimately is.
const ALWAYS_ON_FEATURES = new Set(['chores', 'todos']);

// Reconcile the phone tab bar with the enabled feature set: hide tabs with no
// enabled backing feature, move off a hidden active tab, and flag the all-off
// state so the empty panel can show. No-ops (fail-open) on an empty list.
function updateTabVisibility(list) {
  if (!list || !list.length) return;
  const on = new Set(list.filter((i) => i.enabled).map((i) => i.id));
  // Per-feature membership: always-on features fail OPEN via featureEnabled
  // (absent => shown); configurable integrations keep the on.has membership
  // test (absent => legitimately unconfigured => reflow away).
  const featureOn = (id) => ALWAYS_ON_FEATURES.has(id) ? featureEnabled(id) : on.has(id);
  // A tab with no TAB_FEATURES mapping (e.g. a future tab shipped before its
  // mapping lands) fails OPEN too, consistent with the fail-open posture —
  // never silently hide a tab nobody told this function about. The weather
  // tab gets the same custom-panel rescue as applyWallLayout's `dash` column
  // below: it's the tab that shows .panels, so a live custom panel (no
  // toggle of its own) must keep it reachable on the phone even with
  // weather+climate both off — and keeping it visible also keeps `any` true,
  // so hub-empty doesn't hide a live custom panel behind "all features off".
  // fleet rides the Weather tab too (no tab of its own — "no new tab" per the
  // gauntlet's mobile gate), so its own toggle must rescue the tab the same
  // way: on.has, not featureOn's fail-open, since fleet is a genuinely
  // configurable integration (absent = legitimately unconfigured).
  const visible = (tab) => !(tab in TAB_FEATURES) ? true
    : TAB_FEATURES[tab].some(featureOn)
      || (tab === 'weather' && (customPanelExists() || on.has('fleet')
        || on.has('printer')));
  const btns = [...document.querySelectorAll('.tab-btn')];
  let any = false;
  btns.forEach((b) => {
    const vis = visible(b.dataset.tab);
    b.hidden = !vis;
    if (vis) any = true;
  });
  document.body.classList.toggle('hub-empty', !any);
  const active = document.body.dataset.tab;
  if (any && (!active || !visible(active))) {
    const first = btns.find((b) => !b.hidden);
    if (first) setTab(first.dataset.tab);
  }
}

// Reflow the wall grid to only the columns whose feature(s) are on, so a
// disabled feature drops its column and the rest slide up/left instead of
// leaving a hole. Each section's inline display is toggled too: a section
// whose grid-area is dropped from the template would otherwise auto-place
// into an implicit track. Fail-open: an empty/absent list leaves the CSS
// default four-column grid untouched. (On the phone .hub-grid is display:flex
// via the width media query, so the inline grid-template is simply ignored
// there, and inline display:'' defers to the tab-visibility stylesheet rules.)
function applyWallLayout(list) {
  const grid = document.querySelector('.hub-grid');
  if (!grid || !list || !list.length) return;
  const on = new Set(list.filter((i) => i.enabled).map((i) => i.id));
  const has = (...ids) => ids.some((id) => on.has(id));
  // Always-on features fail OPEN via featureEnabled (absent => shown, same
  // fail-open contract as updateTabVisibility above), never the plain on.has
  // membership test — an id absent from a non-empty payload otherwise reads
  // as "off" and silently drops an always-available surface on version skew.
  const chores = featureEnabled('chores');
  const todos = featureEnabled('todos');
  const calAny = has('google_calendar', 'ics_calendar', 'icloud_caldav');
  const cameras = has('cameras');
  // panels column: weather/climate/fleet integrations OR any always-on custom
  // dashboard panel (a links.panels entry whose id isn't weather/climate —
  // buildPanels renders those via panelHtml, and they have no toggle of
  // their own, so the column must survive even with weather+climate both
  // off or an operator's custom panel would silently lose its column).
  const dash = has('weather', 'climate', 'laundry', 'fleet', 'printer')
    || customPanelExists();
  const setDisp = (sel, show) => {
    const el = document.querySelector(sel);
    if (el) el.style.display = show ? '' : 'none';
  };
  setDisp('.people-col', chores);
  setDisp('.cal', calAny);
  setDisp('.todo-slot', todos);
  setDisp('.tiles', cameras);
  setDisp('.panels', dash);
  const cols = [];
  if (chores) cols.push({ w: '360px', a1: 'people', a2: 'people' });
  if (calAny || todos) cols.push({ w: 'minmax(0, 1fr)',
    a1: calAny ? 'cal' : 'todo', a2: todos ? 'todo' : 'cal' });
  if (cameras) cols.push({ w: '620px', a1: 'tiles', a2: 'tiles' });
  if (dash) cols.push({ w: '420px', a1: 'panels', a2: 'panels' });
  grid.style.gridTemplateColumns = cols.map((c) => c.w).join(' ');
  grid.style.gridTemplateAreas = cols.length
    ? `"${cols.map((c) => c.a1).join(' ')}" "${cols.map((c) => c.a2).join(' ')}"`
    : '';
}

function setTab(tab) {
  document.body.dataset.tab = tab;
  document.querySelectorAll('.tab-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'weather') { wirePanels(); fitPanels(); }  // deferred while hidden
  if (tab === 'cams') { freshCamLooks(); probeCamera(); }
  if (tab === 'todos') renderTodosFull();
  scrollPageToTop();   // every tab tap lands at the top, not mid-scroll
}

/* --------------------------------------------------------------- overlays */

const overlay = () => document.getElementById('overlay');
let idleTimer = null;
let openView = null;

function makeIframe(src) {
  const f = document.createElement('iframe');
  f.className = 'overlay-frame';
  f.src = src;
  return f;
}

/* Full-screen view of a FIXED-SIZE kiosk page (the 1024x600 almanac sheet):
   scale it to fill the screen (upscaling allowed) and center it — embedding
   it raw leaves the sheet adrift in its own bezel surround. */
function makeFittedIframe(src, vw, vh) {
  const f = document.createElement('iframe');
  f.className = 'overlay-frame overlay-fitted';
  f.style.width = `${vw}px`;
  f.style.height = `${vh}px`;
  placeFittedIframe(f, vw, vh);
  f.src = src;
  return f;
}

function placeFittedIframe(f, vw, vh) {
  const scale = Math.min(innerWidth / vw, innerHeight / vh);
  f.style.transform = `scale(${scale})`;
  f.style.left = `${Math.round((innerWidth - vw * scale) / 2)}px`;
  f.style.top = `${Math.round((innerHeight - vh * scale) / 2)}px`;
}

/* The open "fit" panel's re-scale handler. It was scaled only on open, so a
   phone rotated (or a window resized) with the panel up kept the old size.
   Live only while that panel is open: openOverlay and closeOverlay drop it. */
let fittedRefit = null;
function dropFittedRefit() {
  if (!fittedRefit) return;
  window.removeEventListener('resize', fittedRefit);
  window.removeEventListener('orientationchange', fittedRefit);
  fittedRefit = null;
}

/* Full-screen a camera without the cold-start black wait. The tile's stream is
   already warm on the wall (its tile iframe is a live consumer), so show that
   immediately as the base layer. If the camera has a distinct HD twin, load it
   in front (transparent) and reveal it ONLY once its stream is confirmed live —
   we probe the HD snapshot rather than trust a blind timer, so a dead or slow HD
   never blanks the wall: the warm base stays until the HD is proven, and stays
   for good if the HD never comes up. Once the HD is live we cross-fade and drop
   the base so a single stream decodes. */
function openCameraFull(content, cam, view) {
  if (cam.demo) {
    // No stream to full-screen; show the same still (or gradient) full-bleed.
    const { cls, still } = demoCamClass(cam);
    const ph = document.createElement('div');
    ph.className = `${cls} cam-demo-full`;
    if (still) ph.dataset.still = still;
    ph.innerHTML = '<span class="cam-demo-mark">Demo view</span>';
    content.appendChild(ph);
    return;
  }
  const base = makeIframe(cam.tile || cam.full);
  content.appendChild(base);
  if (!cam.has_hd) return;   // no distinct HD stream — the warm stream is all there is
  const hd = makeIframe(cam.full);
  hd.classList.add('cam-hd-upgrade');   // absolute-fill in front, starts transparent
  content.appendChild(hd);
  revealHdWhenLive(cam, view, base, hd, 0);
}

/* Poll the HD stream's snapshot; reveal it only when it actually answers.
   The first check fires immediately — the probe itself is the wait (go2rtc
   connects the HD's RTSP session and returns a frame in about a second), so a
   built-in first-poll delay just added CAM_HD_POLL_MS of warm-stream time to
   every full-screen open. Retries stay on the CAM_HD_POLL_MS cadence. */
function revealHdWhenLive(cam, view, base, hd, tries) {
  setTimeout(async () => {
    if (openView !== view || !hd.parentNode) return;   // overlay closed / switched
    let live = false;
    try {
      // probeOk (common.js), scoped to CAM_HD_PROBE_TIMEOUT_MS (not the
      // longer default): a wedged HD producer must not hang this retry loop
      // long enough to blow its own ~8s give-up budget (see the constant above).
      live = await probeOk(
        `/api/tiles/camera.jpg?src=${encodeURIComponent(cam.hd_src)}&probe=${Date.now()}`,
        CAM_HD_PROBE_TIMEOUT_MS);
    } catch (e) { /* still connecting, down, or timed out: treated as not-yet-live */ }
    if (openView !== view || !hd.parentNode) return;   // re-check after the await
    if (live) {
      hd.classList.add('ready');   // HD confirmed live — cross-fade it over the warm base
      setTimeout(() => {
        if (openView === view && base.parentNode) base.remove();   // one stream from here
      }, CAM_HD_FADE_MS);
    } else if (tries + 1 < CAM_HD_TRIES) {
      revealHdWhenLive(cam, view, base, hd, tries + 1);   // keep waiting on the warm stream
    } else {
      hd.remove();   // HD never came up in budget — drop the dead layer, keep the warm stream
    }
  }, tries === 0 ? 0 : CAM_HD_POLL_MS);
}

function openOverlay(view) {
  // Feature-off guards run BEFORE any state mutation below: a guarded return
  // must leave openView/#overlay-content untouched, or a later refresh path
  // (e.g. openView === 'chores') fires against a host that was never opened.
  if (view === 'chores' && !featureEnabled('chores')) return;
  if (view === 'todos' && !featureEnabled('todos')) return;
  const content = document.getElementById('overlay-content');
  content.innerHTML = '';
  dropFittedRefit();   // the view it re-scaled is gone
  openView = view;
  if (view.indexOf('panel:') === 0) {
    const p = (links.panels || []).find((x) => x.id === view.slice(6));
    // 'fit' scales a fixed vw x vh sheet to fill the screen centered, and
    // again on every resize/rotation while it is open;
    // 'native' embeds the (viewport-responsive) page raw.
    if (p && p.full === 'fit') {
      const f = makeFittedIframe(p.full_url || p.url, p.vw, p.vh);
      content.appendChild(f);
      fittedRefit = () => placeFittedIframe(f, p.vw, p.vh);
      window.addEventListener('resize', fittedRefit);
      window.addEventListener('orientationchange', fittedRefit);
    } else if (p) {
      content.appendChild(makeIframe(p.full_url || p.url));
    }
  } else if (view.indexOf('camera:') === 0) {
    // Resolve a camera tap from either surface. First match wins, so a src on
    // both lists uses the wall entry — fine because a shared src carries the
    // same hd/full config in both; grid-only cameras (the ones that can differ)
    // live only in camera_page and resolve there.
    const cam = [...(links.cameras || []), ...(links.camera_page || [])]
      .find((c) => c.src === view.slice(7));
    if (cam) openCameraFull(content, cam, view);
  } else if (view === 'cameras-page') {
    // Full-screen 2x2 live grid — the "camera page" reachable from the wall's
    // Cameras header (the wall has no tab bar). Same tiles as the mobile
    // Cameras tab, from camera_page. Tapping a tile still opens that one cam
    // full-screen (each tile keeps its data-overlay="camera:<src>"). Streams
    // are started by the probe below, AFTER the overlay opens (a tile's stream
    // must never start while it's display:none — see probeOneCamera).
    const cams = links.camera_page || [];
    // Guard the empty case: the header button shows whenever the wall has any
    // camera, but camera_page can be empty (e.g. every entry dropped as
    // malformed server-side). Never open a featureless black overlay — say so.
    content.innerHTML = cams.length
      ? `<div class="camera-page">${cams.map(tileCamera).join('')}</div>`
      : `<div class="camera-page camera-page-empty">No cameras configured.</div>`;
  } else if (view === 'calendar') {
    content.innerHTML = `<div class="overlay-panel"><div id="cal-full"></div></div>`;
    calState.mode = calDefaultMode();
    calGoToday();
    // First open has no calWin yet, and painting with NO window fails open:
    // isDayOutsideWindow marks nothing, so the grid shows a whole month as free
    // under no banner at all — for as long as the fetch is in flight, which is
    // forever if it hangs rather than rejects (failedCalWindow only covers the
    // reject). Seed from the /api/hub payload already in hand instead.
    //
    // That payload's window is the HOME FEED's, deliberately narrow: 14 days
    // forward and none back (_calendar_block(c, today, 14)), not the overlay's
    // own 400/45. So this UNDER-claims — days before today and past today+14
    // hatch until the real fetch lands. Under-claiming is the safe direction,
    // but it must not read as final either, so mark the payload in-flight and
    // let the note say the full calendar is still loading.
    if (!calWin && hubData && hubData.calendar) {
      calWin = {
        ...hubData.calendar,
        status: { ...(hubData.calendar.status || {}), loading_full: true },
      };
    }
    renderCalFull();                       // instant paint from cache
    fetchCalWindow().then(renderCalFull);  // then refresh from the API
  } else if (view === 'chores') {
    content.innerHTML = `<div class="overlay-panel"><div id="chores-full"></div></div>`;
    choreState.day = data_date;
    choreState.editing = false;   // always open in check-off mode
    renderChoresFull(hubData ? hubData.people : null);  // instant paint, today
  } else if (view === 'todos') {
    content.innerHTML = `<div class="overlay-panel"><div id="todos-full"></div></div>`;
    todoState.source = todoSourceOf(hubData);
    const cache = todoState.source === 'icloud' ? todoState.reminders : todoState.data;
    if (cache) renderTodosPaint();           // instant paint from cache
    renderTodosFull();                       // then refresh from the API
  } else if (view === 'settings') {
    content.innerHTML = `<div class="overlay-panel settings-panel"><div id="settings-full"></div></div>`;
    caldavUi.formError = '';   // a stale validation message shouldn't outlive a reopen
    caldavUi.user = '';        // nor a half-typed Apple ID from an earlier visit
    infoTipOpen = '';          // every ⓘ tip starts closed
    renderSettingsFull();      // instant paint from cache (hubData / lastIntegrations)
  }
  overlay().classList.add('open');
  // Lock the page behind the overlay: the tall wall page keeps its own
  // scrollbar otherwise, which shows beside a full-screen overlay (the camera
  // page especially). Cleared in closeOverlay.
  document.body.classList.add('overlay-open');
  // Start + probe the grid streams now that the overlay is visible (offsetParent
  // is non-null once .open is set), so the live tiles connect and reveal.
  if (view === 'cameras-page' && (links.camera_page || []).length) probeCamera();
  dialogOpened('overlay', document.getElementById('overlay-home'));
  armIdle();
}

function closeOverlay() {
  overlay().classList.remove('open');
  document.body.classList.remove('overlay-open');
  document.getElementById('overlay-content').innerHTML = '';
  dropFittedRefit();
  openView = null;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  dialogClosed('overlay');
  soonPlayMoment();    // one may have been waiting for this view to close
  scrollPageToTop();   // coming home always lands at the top of the page
}

/* The fixed-position modals that layer above #overlay (siblings, not
   children): closeAllOverlays (below) and wallBusy (~1500) both need this
   exact set (one to close them, the other to detect any of them still shown),
   so it's named once here rather than hardcoded twice, which is exactly how
   the idle-timer/#overlay-home pair drifted apart in the first place (issue
   #34: only closeOverlay() knew to close the overlay, nothing closed these). */
const MODAL_CLOSERS = {
  'streak-moment': () => closeMoment(),
  'year-review': () => closeYear(),
  'pin-modal': () => closePinPrompt(null),
  'ev-modal': () => closeEventDetail(),
  'chore-modal': () => closeChoreEditor(),
  'confirm-modal': () => closeDeleteConfirm(),
};

/* Close EVERY full-screen surface in one call: the MODAL_CLOSERS modals are
   fixed siblings of #overlay, not children of it, so closeOverlay() alone
   leaves any of them stranded open over the home wall. Shared by the
   #overlay-home tap and the idle auto-return (armIdle) below so the two
   "go home" paths can't drift apart again. */
function closeAllOverlays() {
  Object.values(MODAL_CLOSERS).forEach((close) => close());
  closeThemePop();   // the gear popover too: wallBusy() counts it as busy
  closeOverlay();
}

/* Is anything up that the idle return should close? The overlay, any
   MODAL_CLOSERS modal, or the gear popover: the same set wallBusy() treats as
   busy, so anything that can hold off a deploy reload also drifts home. */
/* Is the element with this id present and carrying `cls`? / not .hidden? */
function hasClassOn(id, cls) {
  const el = document.getElementById(id);
  return !!(el && el.classList.contains(cls));
}
function modalShown(id) {
  const el = document.getElementById(id);
  return !!(el && !el.classList.contains('hidden'));
}

function overlayOpen() {
  return !!openView || hasClassOn('overlay', 'open');
}

function surfaceOpen() {
  return overlayOpen() || hasClassOn('theme-pop', 'open')
    || Object.keys(MODAL_CLOSERS).some(modalShown);
}

/* The idle timer's callback. Re-checks first: a card closed by hand leaves its
   timer behind. And only a full-screen overlay coming home scrolls the page to
   the top (closeOverlay): a phone scrolled down its Calendar tab with just an
   event card or the popover up keeps its place when that closes. */
function idleReturnHome() {
  idleTimer = null;
  // a celebration ends by itself; go home after it
  if (modalShown('streak-moment')) { armIdle(); return; }
  if (overlayOpen()) { closeAllOverlays(); return; }
  Object.values(MODAL_CLOSERS).forEach((close) => close());
  closeThemePop();
}

/* Dialog focus: opening a dialog moves focus onto `target` (its close/home
   button, or the dialog itself), so keyboard and screen-reader users land in
   it; closing hands focus back to whatever had it before (the row or button
   that opened it). Focus goes back only if it is still inside the closed
   dialog or nowhere, and never to a text field: re-focusing one after an idle
   close would pop the wall's on-screen keyboard, or a phone's. */
const dialogReturnFocus = {};

function isTextField(el) {
  const tag = el && el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(el && el.isContentEditable);
}

function dialogOpened(id, target) {
  const root = document.getElementById(id);
  if (!root) return;
  const prev = document.activeElement;
  if (prev && prev !== document.body && !(root.contains && root.contains(prev))) {
    dialogReturnFocus[id] = prev;
  }
  const el = target || root;
  try { el.focus({ preventScroll: true }); } catch (e) { /* detached or not focusable */ }
}

function dialogClosed(id) {
  const prev = dialogReturnFocus[id];
  delete dialogReturnFocus[id];
  if (!prev || isTextField(prev) || prev.isConnected === false) return;
  const root = document.getElementById(id);
  const active = document.activeElement;
  const lost = !active || active === document.body || !!(root && root.contains && root.contains(active));
  if (!lost) return;
  try { prev.focus({ preventScroll: true }); } catch (e) { /* gone */ }
}

/* Whether this device drifts back to the home wall after an idle timeout. The
   shared wall wants it (a public dashboard shouldn't sit on whatever overlay
   someone left open); a personal phone/TV opts out via Settings -> Display so
   it stays on the view being read. Default ON: only an explicit "off" (stamped
   by theme.js from fh.idleReturn) disables it, so a device where theme.js never
   ran still auto-returns. */
function idleReturnEnabled() {
  return document.documentElement.getAttribute('data-idle-return') !== 'off';
}

function armIdle() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (!idleReturnEnabled()) return;   // this device opted out — never yank it home
  if (!surfaceOpen()) return;         // nothing up to return from
  idleTimer = setTimeout(idleReturnHome, idleReturnMs(openView));
}

/* --------------------------------------------------------------- polling */

let hubData = null;
// When the last good /api/hub answer arrived (epoch ms, from new Date() so a
// test clock drives it too). wallDimmed stops trusting its nobody-home flag
// once it is old: a hub that can't be reached must not leave the wall dim.
let hubDataAt = null;
let loadedBuild = null;   // /api/hub build token at page load; a change => deploy or config change => reload
let lastInteraction = 0;  // ms of the last user touch/keypress (see noteInteraction)
const INTERACTION_QUIET_MS = 4000;
// Records a user touch/keypress so the deploy auto-reload defers for a few
// seconds afterwards. wallBusy()'s modal checks don't cover the bare wall:
// chore rows are tappable on the main face with NO overlay open, so without
// this a deploy could reload the page out from under a tap. The optional `ts`
// exists only so tests can place the last interaction at a chosen instant;
// production always calls it with no argument.
function noteInteraction(ts) { lastInteraction = (ts === undefined ? Date.now() : ts); }
let data_date = '';
let panelsWired = false;

/* Size each panel so its WHOLE page fits — no cropping, panel no taller than
   its content. Each iframe renders at a fixed virtual viewport (data-vw/vh)
   and is scaled down to the slot via panelFit (common.js, unit-tested). */
const PANEL_MAX_H = 430;

function fitPanel(frame) {
  const view = frame.parentElement;
  view.style.width = '';                 // measure the slot, not a prior fit
  const w = view.clientWidth;
  if (!w) return;   // panels are display:none on phones
  // vw/vh = the VISIBLE region; data-page-w keeps the embedded page laid out
  // at its full design width while data-crop/-left pan the view to a card.
  const vw = Number(frame.dataset.vw);
  const vh = Number(frame.dataset.vh);
  const pageW = Number(frame.dataset.pageW || frame.dataset.vw);
  const cropT = Number(frame.dataset.crop || 0);
  const cropL = Number(frame.dataset.cropLeft || 0);
  const f = panelFit(w, vw, vh, PANEL_MAX_H);
  frame.style.width = `${pageW}px`;
  frame.style.height = `${vh + cropT}px`;
  frame.style.transform = `scale(${f.scale}) translate(-${cropL}px, -${cropT}px)`;
  // hug the scaled content exactly (centered in the card) — no letterbox bars
  view.style.width = `${f.width}px`;
  view.style.height = `${f.height}px`;
  view.style.margin = '0 auto';
}

function fitPanels() {
  document.querySelectorAll('.panel-frame').forEach(fitPanel);
}

/* Build the always-on panels from the config-driven list, then point each at
   its live dashboard — once. The iframes keep their own live state;
   re-setting src every poll would flash-reload them. */
let panelsBuilt = false;

function panelHtml(p) {
  return `<div class="card panel">`
    + sectionHead(p.label, { overlay: `panel:${p.id}`, expandLabel: 'Full screen' })
    + `<div class="panel-view"><iframe class="panel-frame" id="frame-${escapeHtml(p.id)}"`
    + ` title="${escapeHtml(p.label)}" data-vw="${Number(p.vw)}" data-vh="${Number(p.vh)}"`
    + ` data-page-w="${Number(p.page_w || p.vw)}" data-crop="${Number(p.crop_top || 0)}"`
    + ` data-crop-left="${Number(p.crop_left || 0)}"></iframe></div>`
    + `</div>`;
}

/* The 'weather' panel is no longer an always-on iframe embed — it renders as a
   native summary card (weatherSlotHtml + renderWeather). The 'weather' entry
   STAYS in links.panels so panel:weather still resolves the full almanac URL for
   the "Full forecast" overlay (openOverlay). Non-weather panels keep the embed. */
function weatherSlotHtml() {
  return `<div class="weather-slot" id="weather-slot"></div>`;
}

/* The 'climate' panel mirrors 'weather': no always-on iframe embed — it renders
   as a native climate summary card (climateSlotHtml + renderClimate). The
   'climate' entry STAYS in links.panels so panel:climate still resolves the full
   climate dashboard URL for the "Full climate" overlay (openOverlay). */
function climateSlotHtml() {
  return `<div class="rooms-slot" id="climate-slot"></div>`;
}

/* Laundry has no links.panels entry (nothing to embed or expand into — the
   card IS the whole surface), so its slot rides the panels column. The slot
   div is built UNCONDITIONALLY, like weather/climate: buildPanels runs once
   per page life, so gating the div on the integration list FROZE a moment's
   availability forever — a wall that happened to reload during a transient
   server-side outage lost the card until a manual refresh (live board,
   2026-08-17). Availability is renderLaundry's per-poll decision instead.
   The slot exists even while toggled off: body.integ-off-laundry CSS hides
   it, so flipping the switch back on is instant, matching weather/climate. */
function laundrySlotHtml() {
  return `<div class="laundry-slot" id="laundry-slot"></div>`;
}

/* Fleet mirrors laundry: no always-on iframe embed of its own (the card IS
   the whole surface), slot built UNCONDITIONALLY so a transient outage never
   freezes the card missing until a manual refresh (the same 2026-08-17
   lesson). A 'fleet' links.panels entry is OPTIONAL — it only ever supplies
   the full-dashboard URL for the "Console" full-screen button (see
   renderFleet); its absence just means no button, never no card. */
function fleetSlotHtml() {
  return `<div class="fleet-slot" id="fleet-slot"></div>`;
}

function buildPanels() {
  if (panelsBuilt || !links.panels) return;
  // laundry sits right under the weather (owner, 2026-12-21): it is looked at
  // more than the house climate, and there it always shows whole
  const weather = links.panels.some((p) => p.id === 'weather');
  document.getElementById('panels').innerHTML = (weather ? '' : laundrySlotHtml())
    + (links.panels || []).map((p) => {
      if (p.id === 'weather') return weatherSlotHtml() + laundrySlotHtml();
      if (p.id === 'climate') return climateSlotHtml();
      // fleet's panels entry (if any) is full-screen-only: it never gets an
      // always-on iframe embed in the column — fleetSlotHtml below already
      // covers its native card, appended once regardless of this entry.
      if (p.id === 'fleet') return '';
      return panelHtml(p);
    // the printer sits ABOVE fleet (owner, 2026-11-15): it's the card the
    // family reads; fleet is the admin's
    }).join('') + printerSlotHtml() + fleetSlotHtml();
  panelsBuilt = true;
  renderWeather();   // fill the just-built weather slot from cached data (if any)
  renderClimate();   // fill the just-built climate slot from cached data (if any)
  renderLaundry();   // fill the just-built laundry slot from cached data (if any)
  renderPrinter();   // fill the just-built printer slot from cached data (if any)
  renderFleet();     // ...and the fleet card under it, from the same data
}

function wirePanels() {
  if (panelsWired) return;
  buildPanels();
  // The weather + climate panels are native cards (no iframe); fleet's
  // panels entry (if configured) is full-screen-only, never an always-on
  // embed either. Wire only genuine embeds.
  const ps = (links.panels || [])
    .filter((p) => p.id !== 'weather' && p.id !== 'climate' && p.id !== 'fleet');
  if (!ps.length) { panelsWired = true; return; }
  const first = document.getElementById(`frame-${ps[0].id}`);
  if (!first) return;
  if (first.offsetParent === null) return;  // mobile: wire on Weather tab entry
  fitPanels();          // size BEFORE loading so the pages lay out to fit
  ps.forEach((p) => {
    const f = document.getElementById(`frame-${p.id}`);
    if (f) f.src = p.url;
  });
  panelsWired = true;
}

/* ------------------------------------------------- native weather card */

/* Condition key for the sky scene, derived from the conditions text (the wx
   feed carries no icon field). Priority order matters ("thunderstorm with
   rain" is a storm, not rain). Falls back to 'partly' for anything we don't
   recognize — the same fallback the old emoji mapper used. */
function wxCondKey(conditions) {
  const c = String(conditions || '').toLowerCase();
  if (/thunder|storm|lightning/.test(c)) return 'storm';
  if (/snow|flurr|sleet|\bice\b/.test(c)) return 'snow';
  if (/rain|drizzle|shower/.test(c)) return 'rain';
  if (/fog|mist|haze|smoke/.test(c)) return 'fog';
  if (/partly|mostly sunny|few cloud|scattered/.test(c)) return 'partly';
  if (/cloud|overcast/.test(c)) return 'cloudy';
  if (/clear|sun|fair/.test(c)) return 'clear';
  return 'partly';
}

/* The local clock as fractional hours (14:30 -> 14.5) from ONE Date — two
   separate Date calls could straddle an hour rollover and read a whole hour
   early for that render. */
function fracHour(d = new Date()) { return d.getHours() + d.getMinutes() / 60; }

/* "HH:MM" (the feed's local sunrise/sunset shape) -> fractional hours
   (6.25); anything else -> null, never NaN. */
function parseHmm(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h + min / 60;
}

/* Sky phase from the local (fractional) hour. With the feed's real sunrise/
   sunset (fractional hours via parseHmm) the phase follows the actual sun —
   dawn and dusk are ±40-minute windows around them — so a December 7am is
   honestly night-dark and a June 8:30pm still glows. Without them, or with a
   nonsensical pair (sunset not after sunrise), the fixed civil boundaries
   stand: dawn 5–8, day 8–18, dusk 18–21, night otherwise. */
function skyPhase(hour, sunrise, sunset) {
  const sr = (typeof sunrise === 'number' && isFinite(sunrise)) ? sunrise : null;
  const ss = (typeof sunset === 'number' && isFinite(sunset)) ? sunset : null;
  if (sr !== null && ss !== null && sr < ss) {
    // Known clip, not an oversight: the windows don't wrap midnight, so a
    // sunset later than 23:20 loses the sliver of its dusk window past
    // 00:00 (extreme-latitude-only, cosmetic). A sunset AFTER midnight
    // parses smaller than sunrise and already routes to the fallback.
    const W = 40 / 60;
    if (hour >= sr - W && hour < sr + W) return 'dawn';
    if (hour >= ss - W && hour < ss + W) return 'dusk';
    if (hour >= sr + W && hour < ss - W) return 'day';
    return 'night';
  }
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 18) return 'day';
  if (hour >= 18 && hour < 21) return 'dusk';
  return 'night';
}

/* The moon, drawn with the standard two-part phase construction: a shadow
   half-disc on the dark side (waxing lights the right limb, waning the
   left — the northern-sky view) plus a centered terminator ellipse of width
   34·|1−2f| (f = lit fraction from moon_illum, a 0–100 percentage per the
   live feed): shadow-colored below half (crescents bow inward), moon-colored
   above half (gibbous bows outward), zero at the quarters for the straight
   terminator a real quarter moon has. The bare span (no phase classes)
   renders the full disc — the fallback for a missing/unusable illum AND for
   a phase name outside the waxing/waning vocabulary, because an
   unrecognized name (or a feed switching to the numeric 0..1 phase
   convention) must never confidently light the wrong limb. "Full Moon"
   matches neither family and lands on the full disc, which is what it is. */
function moonHtml(wx) {
  const ill = _reading(wx.moon_illum);
  if (ill === null) return '<span class="sky-moon"></span>';
  const name = String(wx.moon_phase == null ? '' : wx.moon_phase);
  const waning = /wan|last|third/i.test(name);
  const waxing = /wax|first|new/i.test(name);
  if (!waning && !waxing) return '<span class="sky-moon"></span>';
  const frac = Math.max(0, Math.min(1, ill / 100));
  const term = Math.round(34 * Math.abs(1 - 2 * frac));   // 34 = moon diameter px
  const cls = (waning ? 'm-waning' : 'm-waxing') + (frac > 0.5 ? ' m-gibbous' : '');
  return `<span class="sky-moon ${cls}" style="--m-term:${term}px"></span>`;
}

/* Every looping sky animation, keyed to its CSS loop: `period` is the seconds
   until the element is back where it started (the CSS duration, doubled for
   `alternate` loops, which travel out AND back), `offset` de-syncs siblings so
   the clouds never line up. The weather card is rebuilt with innerHTML on every
   60s poll, and a rebuilt element restarts its CSS animation from its delay, so
   a fixed delay snapped every cloud back to the same spot each minute (drift
   for a minute, jump, drift again). Phasing each loop off the wall clock
   instead means a rebuilt element resumes exactly where the old one was, so
   the motion stays continuous across any number of re-renders. Keep periods in
   step with styles.css; the "SKY_LOOPS periods match" test checks them. */
const SKY_LOOPS = {
  c1: { period: 110, offset: 30 },
  c2: { period: 150, offset: 95 },
  c3: { period: 130, offset: 60 },
  sun: { period: 7, offset: 0 },
  stars: { period: 5.5, offset: 0 },
  rainA: { period: 0.5, offset: 0 },
  rainB: { period: 0.75, offset: 0 },
  snowSway: { period: 14, offset: 0 },   // 7s alternate
  snowA: { period: 2.6, offset: 0 },
  snowB: { period: 3.9, offset: 0 },
  fog: { period: 52, offset: 0 },        // 26s alternate
};

/* The negative animation-delay that puts loop `key` at its wall-clock phase:
   "this loop has already been running for (now + offset) mod period seconds". */
function skyLoopDelay(key, nowMs) {
  const { period, offset } = SKY_LOOPS[key];
  const into = ((nowMs / 1000 + offset) % period + period) % period;
  // wrap again after rounding, so a hair under `period` stamps 0, not `period`
  return `-${((Math.round(into * 1000) / 1000) % period).toFixed(3)}s`;
}

/* The living sky: a full-bleed drawn scene at the top of the weather card.
   The phase class picks the gradient; the condition key layers the scene on
   top — a sun with a breathing glow (clear/partly by day), a moon + stars
   (by night), drifting clouds, falling rain/snow, fog bands, and a slate
   veil (CSS) that mutes the sky under heavy cover. The temperature +
   conditions + today's high/low live IN the sky over a legibility scrim.
   Sky colors are deliberately absolute (a sky is a picture of the outdoors,
   identical in every theme); the overlay text is white-on-scrim in all of
   them. `hour` is the local hour at render (injectable for tests), `nowMs` the
   wall clock that phases the loops (see SKY_LOOPS). */
function skySceneHtml(wx, hour, nowMs = Date.now()) {
  const ph = (key) => skyLoopDelay(key, nowMs);
  const cond = wxCondKey(wx.conditions);
  const phase = skyPhase(hour, parseHmm(wx.sunrise), parseHmm(wx.sunset));
  const night = phase === 'night';
  const tp = wxTempParts(wx.temp, wx.unit);
  const condText = escapeHtml(wx.conditions != null ? String(wx.conditions) : '');
  const feelsPart = (wx.feels != null && String(wx.feels) !== '')
    ? `${condText ? ' · ' : ''}feels ${escapeHtml(String(wx.feels))}°` : '';
  // the stale mark is its own pinned pill in the sky's top-left, NOT part of
  // the conditions line — that line ellipsizes short of the H/L readout, and
  // a long conditions string must never silently swallow the staleness signal
  const staleTag = wx.stale ? '<span class="wx-stale">stale</span>' : '';
  // today's range, tucked in the sky's bottom-right; hidden only when the
  // feed omits BOTH ends (one missing end shows an en-dash via wxVal). Same
  // emptiness test wxVal uses, so '' can't render a dangling "H – L –" box.
  const miss = (v) => v == null || String(v) === '';
  const hilo = (miss(wx.high) && miss(wx.low)) ? ''
    : `<div class="hilo num"><span class="hl-k">H</span> ${wxVal(wx.high, '°')}`
      + ` <span class="hl-k">L</span> ${wxVal(wx.low, '°')}</div>`;
  // celestial body only when the sky is clear enough to see it
  const celestial = (cond === 'clear' || cond === 'partly')
    ? (night ? moonHtml(wx) : `<span class="sky-sun" style="animation-delay:${ph('sun')}"></span>`) : '';
  const stars = night ? `<span class="sky-stars" style="animation-delay:${ph('stars')}"></span>` : '';
  const nClouds = { partly: 2, cloudy: 3, storm: 3, rain: 2, snow: 2 }[cond] || 0;
  let clouds = '';
  for (let i = 1; i <= nClouds; i++) {
    clouds += `<span class="sky-cloud c${i}" style="animation-delay:${ph(`c${i}`)}"></span>`;
  }
  // rain/snow streaks live on ::before/::after, which inline style can't reach,
  // so their phases ride in as custom properties the CSS reads back
  const precip = (cond === 'rain' || cond === 'storm')
    ? `<span class="sky-rain" style="--ph-a:${ph('rainA')};--ph-b:${ph('rainB')}"></span>`
    : cond === 'snow'
      ? `<span class="sky-snow" style="animation-delay:${ph('snowSway')};`
        + `--ph-a:${ph('snowA')};--ph-b:${ph('snowB')}"></span>`
      : cond === 'fog' ? `<span class="sky-fog" style="animation-delay:${ph('fog')}"></span>` : '';
  return `<div class="sky ph-${phase} cn-${cond}">`
    + stars + celestial + clouds + precip + staleTag
    + `<div class="sky-txt">`
    + `<div class="tline"><span class="temp num">${tp.whole}</span>`
    + `<span class="deg num">${tp.deg}</span></div>`
    + `<div class="cond">${condText}${feelsPart}</div>`
    + hilo
    + `</div></div>`;
}

/* Split a temperature into the big whole-number part and the ".<frac>°<unit>"
   tail, matching the mockup (74 | .8°F). Carries a .95→x.0 rounding case. */
function wxTempParts(temp, unit) {
  // The feed's unit may already carry the degree sign ("°F"); strip a leading
  // one so we always render exactly one ° and never "°°F".
  const u = unit ? escapeHtml(String(unit).replace(/^\s*°/, '')) : '';
  const t = Number(temp);
  if (!isFinite(t)) return { whole: '--', deg: `°${u}` };
  let whole = Math.trunc(t);
  let dec = Math.round(Math.abs(t - whole) * 10);
  if (dec === 10) { whole += (t < 0 ? -1 : 1); dec = 0; }
  return { whole: String(whole), deg: `.${dec}°${u}` };
}

/* A stat value cell: the value + suffix, or an en-dash when the field is null. */
function wxVal(v, suffix) {
  return (v == null || String(v) === '') ? '–' : `${escapeHtml(String(v))}${suffix}`;
}

/* A ring-gauge stat — UV, Air Quality, and Humidity. The ring fills to `frac`
   (0..1, pre-clamped by the caller via clampFrac) in the band's color, the
   value sits in the middle, the metric name + the feed's category word go
   beneath. The meter contract is unchanged from the old bar meters: the color
   follows the NUMBER when present ('' | 'good' | 'ok' | 'warn' | 'crit';
   only good/warn/crit tint); a missing number shows a dash over an empty
   ring, and then the category label ALONE carries the band tint — a feed
   that omits the number but says "Unhealthy" must never read as calm grey
   (see uvBand/aqiBand text fallback in common.js). */
function wxGauge(k, value, suffix, band, label, frac) {
  const st = (band === 'good' || band === 'warn' || band === 'crit') ? ` st-${band}` : '';
  const missing = value == null || String(value).trim() === '' || !isFinite(Number(value));
  const lblCls = missing ? `wx-band${st}` : 'wx-band';
  const lbl = (label != null && String(label).trim() !== '')
    ? `<span class="${lblCls}">${escapeHtml(String(label))}</span>` : '';
  const C = 2 * Math.PI * 19;   // ring circumference (r=19 in the 46 viewBox)
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  const dash = Math.round(C * f * 10) / 10;
  return `<div class="stat wx-meter">`
    + `<div class="g-wrap"><svg class="gauge" viewBox="0 0 46 46" aria-hidden="true">`
    + `<circle class="g-track" cx="23" cy="23" r="19"/>`
    + `<circle class="g-fill${st}" cx="23" cy="23" r="19" stroke-dasharray="${dash} ${Math.ceil(C)}"/>`
    + `</svg><div class="g-num num${st}${!missing && `${value}${suffix || ''}`.length > 3 ? ' wide' : ''}">${wxVal(value, suffix)}</div></div>`
    + `<div class="k">${k}</div>${lbl}`
    + `</div>`;
}

/* Dew-point comfort words (the standard muggy scale — FAHRENHEIT thresholds).
   The caller gates on the feed's unit: a metric feed must show no word at all
   rather than a calmly wrong one (21°C dew is muggy, not "Dry"). Muggy and up
   tint like any other out-of-range reading; missing/non-numeric -> null. */
function dewComfort(dp) {
  const n = _reading(dp);
  if (n === null) return null;
  if (n < 55) return { word: 'Dry', band: '' };
  if (n < 60) return { word: 'Pleasant', band: '' };
  if (n < 65) return { word: 'Sticky', band: '' };
  if (n < 70) return { word: 'Muggy', band: 'warn' };
  return { word: 'Oppressive', band: 'crit' };
}

/* Compact hour label for a chart tick: 0 -> 12a, 12 -> 12p, 14 -> 2p.
   Floors a fractional hour (the sky phase runs on minutes) so a tick can
   never read "2.5p". */
function hourLbl(h) {
  const hh = Math.floor(((h % 24) + 24) % 24);
  if (hh === 0) return '12a';
  if (hh === 12) return '12p';
  return hh < 12 ? `${hh}a` : `${hh - 12}p`;
}

/* Temperature chart for the weather card: a ~24h window of hourly points
   (observed past + forecast ahead) in a 0 0 300 64 viewBox. `nowIndex` marks
   the current hour: the line is solid for the observed past and dashed-light
   for the forecast ahead, with a faint vertical guide and a pulsing dot at
   "now". Because each point is one hour anchored at nowIndex, the bottom
   band carries real time ticks every 6 hours (8a / 2p style; "now" at the
   anchor), and the high/low points get small value labels. Absent/out-of-
   range nowIndex -> all solid, anchor on the last point (still labeled as
   the current hour). `hour` is the local hour at render (injectable for
   tests). Returns '' (hide it) when fewer than 2 numeric points survive the
   filter. */
function sparkSvg(spark, nowIndex, hour = new Date().getHours()) {
  const vals = (Array.isArray(spark) ? spark : [])
    .filter((v) => typeof v === 'number' && isFinite(v));
  if (vals.length < 2) return '';
  const W = 300, H = 64, PT = 13, PB = 16, usable = H - PT - PB;
  const plotBottom = H - PB + 3;
  const min = Math.min(...vals), max = Math.max(...vals);
  const range = (max - min) || 1;
  const n = vals.length;
  const rnd = (x) => Math.round(x * 10) / 10;
  const pts = vals.map((v, i) => ({
    x: rnd((i / (n - 1)) * W),
    y: rnd(PT + (1 - (v - min) / range) * usable),
  }));
  const path = (seg) => seg.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
  const hasNow = Number.isInteger(nowIndex) && nowIndex >= 0 && nowIndex < n;
  const ni = hasNow ? nowIndex : n - 1;
  const now = pts[ni];
  const area = `${path(pts)} L${pts[n - 1].x},${plotBottom} L${pts[0].x},${plotBottom} Z`;
  const past = path(pts.slice(0, ni + 1));      // observed
  const future = ni < n - 1 ? path(pts.slice(ni)) : '';   // forecast (overlaps at now)
  // clamp an edge label's anchor so it never clips out of the viewBox
  const cx = (x) => Math.max(10, Math.min(W - 10, x));
  // high/low value labels sit on their points (first occurrence each);
  // clamped vertically so they stay inside the plot band
  const hiIdx = vals.indexOf(max), loIdx = vals.indexOf(min);
  const hiPt = pts[hiIdx], loPt = pts[loIdx];
  const marks = `<circle class="sp-dot" cx="${hiPt.x}" cy="${hiPt.y}" r="2"/>`
    + `<text class="sp-hilo" x="${cx(hiPt.x)}" y="${Math.max(9, hiPt.y - 5)}" text-anchor="middle">${Math.round(max)}°</text>`
    + (loIdx !== hiIdx
      ? `<circle class="sp-dot" cx="${loPt.x}" cy="${loPt.y}" r="2"/>`
        + `<text class="sp-hilo" x="${cx(loPt.x)}" y="${Math.min(plotBottom + 8, loPt.y + 12)}" text-anchor="middle">${Math.round(min)}°</text>`
      : '');
  // Time ticks every 6 hours, anchored at "now" (each point is one hour).
  // ONLY when the feed gave a valid now anchor: without it the fallback
  // anchor is just the last point (~12h of forecast ahead of the real now),
  // and stamping clock labels on that would be confidently WRONG — the old
  // unlabeled chart is the honest render. A tick that lands under the low
  // point's value label would collide with it (the low label hangs into the
  // bottom band) — skip that tick; "now" always wins and renders.
  let ticks = '';
  if (hasNow) {
    for (let i = 0; i < n; i++) {
      if ((i - ni) % 6 !== 0) continue;
      if (i !== ni && Math.abs(pts[i].x - loPt.x) < 18 && loPt.y + 12 > plotBottom - 2) continue;
      const isNow = i === ni;
      const lbl = isNow ? 'now' : hourLbl(hour + (i - ni));
      const tickCls = isNow ? ' sp-now' : '';
      ticks += `<text class="sp-tick${tickCls}" x="${cx(pts[i].x)}" y="${H - 2}" text-anchor="middle">${lbl}</text>`;
    }
  }
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">`
    + `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">`
    + `<stop offset="0" stop-color="var(--accent)" stop-opacity=".26"/>`
    + `<stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>`
    + `<path d="${area}" fill="url(#sg)"/>`
    + (future ? `<path class="sp-future" d="${future}"/>` : '')
    + `<path class="sp-past" d="${past}"/>`
    + `<line class="sp-guide" x1="${now.x}" y1="4" x2="${now.x}" y2="${plotBottom}"/>`
    + marks + ticks
    + `<circle class="sp-halo" cx="${now.x}" cy="${now.y}" r="7"/>`
    + `<circle class="sp-dot sp-nowdot" cx="${now.x}" cy="${now.y}" r="3"/>`
    + `</svg>`;
}

/* Tiny drawn condition glyph for the 5-day strip. Same hand-drawn language as
   the living sky — deliberately NOT emoji: the wall runs Firefox on Debian
   where emoji fonts are patchy (see the fontconfig fix in the wall notes), and
   a drawn mark tints with the card's ink and stays crisp at 22px. One mark per
   condition key (wxCondKey maps the feed's free-text conditions); an
   unrecognized condition falls back to 'partly', matching the sky. The sun
   carries a warm class so clear days read at a glance across the room; cloud/
   precip inherit the strip's dim ink. */
function wxGlyph(cond) {
  const k = wxCondKey(cond);
  const wrap = (inner) => `<svg class="wx-glyph g-${k}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
  const sun = (cx, cy, r) => {
    const rays = [[cx, cy - r - 3.2, cx, cy - r - 1], [cx, cy + r + 1, cx, cy + r + 3.2],
      [cx - r - 3.2, cy, cx - r - 1, cy], [cx + r + 1, cy, cx + r + 3.2, cy],
      [cx - r - 2.3, cy - r - 2.3, cx - r - 0.7, cy - r - 0.7],
      [cx + r + 0.7, cy - r - 0.7, cx + r + 2.3, cy - r - 2.3],
      [cx - r - 2.3, cy + r + 2.3, cx - r - 0.7, cy + r + 0.7],
      [cx + r + 0.7, cy + r + 0.7, cx + r + 2.3, cy + r + 2.3]]
      .map((a) => `<line class="wg-ray" x1="${a[0]}" y1="${a[1]}" x2="${a[2]}" y2="${a[3]}"/>`).join('');
    return `<circle class="wg-sun" cx="${cx}" cy="${cy}" r="${r}"/>${rays}`;
  };
  const cloud = '<path class="wg-cloud" d="M7.4 18h8.5a3.35 3.35 0 0 0 .4-6.66A4.75 4.75 0 0 0 7.5 10.1 3.55 3.55 0 0 0 7.4 18Z"/>';
  if (k === 'clear') return wrap(sun(12, 12, 4.4));
  if (k === 'partly') return wrap(sun(8.5, 8.5, 3.1) + cloud);
  if (k === 'rain') return wrap(cloud
    + '<line class="wg-drop" x1="9" y1="19.5" x2="8" y2="22"/>'
    + '<line class="wg-drop" x1="12.5" y1="19.5" x2="11.5" y2="22"/>'
    + '<line class="wg-drop" x1="16" y1="19.5" x2="15" y2="22"/>');
  if (k === 'storm') return wrap(cloud
    + '<path class="wg-bolt" d="M12.6 18.6 10 22.4h2.1L11 24.6l3.4-4.2h-2.2l1.1-1.8Z"/>');
  if (k === 'snow') return wrap(cloud
    + '<circle class="wg-flake" cx="9" cy="21" r="1"/>'
    + '<circle class="wg-flake" cx="12.5" cy="22" r="1"/>'
    + '<circle class="wg-flake" cx="16" cy="21" r="1"/>');
  if (k === 'fog') return wrap(cloud
    + '<line class="wg-fog" x1="7" y1="20.5" x2="17" y2="20.5"/>'
    + '<line class="wg-fog" x1="8.5" y1="22.5" x2="15.5" y2="22.5"/>');
  return wrap(cloud);   // cloudy
}

/* The 5-day forecast strip at the foot of the weather card: one column per day
   — DAY / drawn condition glyph / high° over low°. Renders from the feed's
   daily forecast (weather_tile 'forecast': [{day, hi, lo, cond}, ...], newest
   first entry = today). Fail-soft like the temp chart: fewer than 2 usable days
   (an old feed with no daily array, or a malformed one) hides the strip
   entirely rather than showing a lonely or dashed-out row. Capped at 5 columns.
   `unit` is the card's temp unit for the degree sign; hi/lo dash independently
   via wxVal so a feed missing one end still shows the other. */
function wxForecastHtml(forecast, unit) {
  const days = (Array.isArray(forecast) ? forecast : [])
    .filter((d) => d && typeof d === 'object'
      && (d.hi != null && String(d.hi) !== '' || d.lo != null && String(d.lo) !== ''))
    .slice(0, 5);
  if (days.length < 2) return '';
  // No unit suffix here: the card's big temp already carries °F and the sky's
  // "H 81° L 59°" is unit-less too, so a per-column "°F" would only make the
  // five columns ragged. `unit` is accepted for parity with the other card
  // helpers but deliberately not printed.
  const cols = days.map((d, i) => {
    const lbl = i === 0 ? 'Today' : escapeHtml(String(d.day == null ? '' : d.day));
    return `<div class="wf-day${i === 0 ? ' wf-today' : ''}">`
      + `<div class="wf-lbl">${lbl}</div>`
      + wxGlyph(d.cond)
      + `<div class="wf-temps num"><span class="wf-hi">${wxVal(d.hi, '°')}</span>`
      + `<span class="wf-lo">${wxVal(d.lo, '°')}</span></div>`
      + `</div>`;
  }).join('');
  return `<div class="wx-forecast">${cols}</div>`;
}

function weatherCardHtml(wx, hour = fracHour()) {
  // UV + AQI get a colored ring gauge (wxGauge). Color follows the NUMBER
  // (uvBand/aqiBand); the feed's category text is only the label. Ring fill:
  // UV against a full-scale 11 (EPA extreme), AQI against 200 (its "very
  // unhealthy" line), humidity against 100, all clamped so an off-scale
  // reading can't overflow. High/low moved into the sky scene + the chart's
  // labeled extremes; dew point reads as a comfort word (dewComfort).
  const uvB = uvBand(wx.uv) || uvBandText(wx.uv_desc);
  const aqiB = aqiBand(wx.aqi) || aqiBandText(wx.aqi_cat);
  // dewComfort's thresholds are °F; only label when the feed's unit says F
  const isF = /^f$/i.test(String(wx.unit == null ? '' : wx.unit).replace(/^\s*°/, '').trim());
  const dew = isF ? dewComfort(wx.dew_point) : null;
  const dewLbl = dew
    ? `<span class="wx-band${dew.band ? ` st-${dew.band}` : ''}">${dew.word}</span>` : '';
  const dewN = _reading(wx.dew_point);   // dash any non-numeric reading, never "NaN°"
  const stats = wxGauge('UV Index', wx.uv, '', uvB, wx.uv_desc, clampFrac(wx.uv, 11))
    + wxGauge('Air Quality', wx.aqi, '', aqiB, wx.aqi_cat, clampFrac(wx.aqi, 200))
    + wxGauge('Humidity', wx.humidity, '%', '', null, clampFrac(wx.humidity, 100))
    + `<div class="stat wx-dew"><div class="g-wrap"><div class="dew-big num">${wxVal(dewN == null ? null : Math.round(dewN), '°')}</div></div>`
    + `<div class="k">Dew point</div>${dewLbl}</div>`;

  return `<article class="card wx">`
    + skySceneHtml(wx, hour)
    + `<div class="wx-body">`
    + sparkSvg(wx.spark, wx.spark_now, Math.floor(hour))
    + `<div class="stats">${stats}</div>`
    + wxForecastHtml(wx.forecast, wx.unit)
    + `</div></article>`;
}

/* Paint the native weather card into its slot (built by buildPanels). The header
   sits OUTSIDE the card (sectionHead), like every other section; the "Full
   forecast" button opens the rich almanac full-screen via panel:weather. When
   the feed is unavailable (offline / proxy off / fetch error) the column is
   never blanked — a slim offline note stands in for the card, header intact so
   the almanac stays one tap away. */
function renderWeather(wx = weatherData) {
  const host = document.getElementById('weather-slot');
  if (!host) {
    // No slot yet. If a 'weather' panel IS configured, buildPanels will create the
    // slot and a later render fills it — this is just the boot race (the feed
    // fetch resolving before /api/hub), so stay silent. Only warn when the config
    // (links.panels, once loaded) genuinely has no 'weather' panel, so the card
    // has nowhere to render at all. Warn ONCE, not every 60s poll.
    const panelsLoaded = Array.isArray(links && links.panels);
    const configured = panelsLoaded && links.panels.some((p) => p && p.id === 'weather');
    if (wx && wx.available && panelsLoaded && !configured && !warnedNoWeatherSlot) {
      warnedNoWeatherSlot = true;
      console.warn("weather_base is set but no 'weather' panel is configured; "
        + "the weather card has nowhere to render.");
    }
    return;
  }
  const head = sectionHead('Weather', { overlay: 'panel:weather', expandLabel: 'Full forecast' });
  // null = not fetched yet (boot): show a neutral placeholder, never the offline
  // note, so the card doesn't flash "unavailable" before the first fetch (T7).
  const body = wx == null
    ? `<div class="card wx-loading" aria-hidden="true"></div>`
    : wx.available
      ? weatherCardHtml(wx)
      : `<div class="wx-offline">Weather unavailable</div>`;
  host.innerHTML = head + body;
}

/* Poll the fail-soft weather endpoint on the hub cadence; any error is treated
   as unavailable (never throws). */
async function fetchWeather() {
  try {
    weatherData = await j('/api/tiles/weather');
    weatherFails = 0;
  } catch (e) {
    // Keep the last good card on a single flaky poll instead of blinking to
    // "unavailable" for 60s; only give up after several failures in a row (or
    // if we never had data). poll()'s offline badge already flags the outage.
    weatherFails += 1;
    if (!weatherData || weatherFails >= TILE_FAIL_LIMIT) weatherData = { available: false };
  }
  renderWeather();
}

/* ------------------------------------------------- native climate card */

/* The outdoor-air sensor is EXCLUDED from the climate card; its
   temperature already shows in the Weather section above, so listing it here is
   redundant. The backend /api/tiles/climate is a FAITHFUL passthrough (it
   includes every sensor); this frontend predicate is the sole filter.
   Predicate: a room is OUTDOOR when its NAME (case-insensitive, trimmed) is
   "outside" or "outdoor". Channel is NOT used: the climate service labels legitimate
   indoor rooms (e.g. a crawl space) with an "outdoor" channel, so filtering on
   channel would wrongly hide them. Everything not named outside/outdoor shows. */
const OUTDOOR_KEYS = new Set(['outside', 'outdoor']);
function isIndoorRoom(room) {
  if (!room || typeof room !== 'object') return false;
  const name = String(room.name == null ? '' : room.name).trim().toLowerCase();
  return !OUTDOOR_KEYS.has(name);
}

/* The room's overall comfort band: the worst of its temperature band, its
   humidity band, and a stale sensor (which warns on its own, like the old
   grid). Comfortable readings rank 'good' (a calm green dot); no readings at
   all rank '' (a neutral dot). Drives the status dot + the optional row class. */
function roomBand(room) {
  const rank = { '': 0, ok: 1, good: 1, warn: 2, crit: 3 };
  let worst = 0;
  const bump = (b) => { if (rank[b] > worst) worst = rank[b]; };
  bump(tempBandF(room.temp_f));
  bump(humidityBand(room.humidity));
  if (room && room.stale) bump('warn');
  return ['', 'good', 'warn', 'crit'][worst];
}

/* A mini thermometer for a room tile: the mercury height maps 50–90°F onto
   the tube (clamped), colored by the temperature band ('ok' draws in the calm
   green, matching the old comfort dot; warn/crit in their colors). A missing
   reading leaves the tube empty with a neutral bulb. */
function thermoSvg(tempF, band) {
  const n = _reading(tempF);
  const frac = n === null ? 0 : Math.max(0, Math.min(1, (n - 50) / 40));
  // band -> mercury class: the mercury follows the TEMP band alone (an
  // in-range 'ok' draws calm green); humidity/staleness show on the tile
  // wash + their own cells, not here
  const merc = band === 'warn' || band === 'crit' ? ` st-${band}` : (n === null ? ' t-none' : ' st-good');
  const tubeTop = 3, tubeH = 32;
  // a real reading always shows at least a stub of mercury
  const h = n === null ? 0 : Math.max(3, Math.round(tubeH * frac));
  const y = tubeTop + tubeH - h;
  return `<svg class="thermo" viewBox="0 0 16 48" aria-hidden="true">`
    + `<rect class="t-tube" x="6" y="${tubeTop}" width="4" height="${tubeH}" rx="2"/>`
    + (h ? `<rect class="t-merc${merc}" x="6" y="${y}" width="4" height="${h + 3}" rx="2"/>` : '')
    + `<circle class="t-bulb${merc}" cx="8" cy="41" r="5"/>`
    + `</svg>`;
}

/* A small droplet glyph for the humidity readout (fill: currentColor, so it
   inherits the cell's band tint). */
function dropSvg() {
  return `<svg class="drop" viewBox="0 0 12 14" aria-hidden="true">`
    + `<path d="M6 1C6 1 1.6 6.6 1.6 9.5a4.4 4.4 0 0 0 8.8 0C10.4 6.6 6 1 6 1Z"/></svg>`;
}

/* One room tile: mini thermometer · big temp° · NAME · droplet humidity%.
   Missing/non-finite temp -> "--", missing humidity -> "—". Out-of-range
   temp/humidity cells tint to their band (warn amber / crit red); comfortable
   cells stay neutral. The tile itself carries the room's overall band
   (roomBand: worst of temp, humidity, stale) as a soft wash — the successor
   to the old status dot. Values round to whole units; the name is escaped. */
function roomTileHtml(room) {
  const t = Number(room.temp_f);
  const tempOk = room.temp_f != null && String(room.temp_f) !== '' && isFinite(t);
  const tempCell = tempOk ? `${Math.round(t)}°` : '--';
  const h = Number(room.humidity);
  const humOk = room.humidity != null && String(room.humidity) !== '' && isFinite(h);
  const humCell = humOk ? `${Math.round(h)}%` : '—';
  const name = escapeHtml(String(room.name == null ? '' : room.name));
  const tb = tempBandF(room.temp_f);
  const hb = humidityBand(room.humidity);
  const cell = (b) => ((b === 'warn' || b === 'crit') ? ` st-${b}` : '');
  const band = roomBand(room);
  const rowCls = (band === 'warn' || band === 'crit') ? ` ${band}` : '';
  // the stale tag rides the temp line, NOT the name line — .rk ellipsizes a
  // long room name, which would silently clip the tag out of existence and
  // leave only an ambiguous amber wash
  const stale = room.stale ? '<span class="rstale">stale</span>' : '';
  return `<div class="room${rowCls}">`
    + thermoSvg(room.temp_f, tb)
    + `<div class="rmain">`
    + `<div class="rv num${cell(tb)}">${tempCell}${stale}</div>`
    + `<div class="rk">${name}</div>`
    + `<div class="rh num${cell(hb)}">${dropSvg()}${humCell}</div>`
    + `</div></div>`;
}

function climateCardHtml(cl) {
  const rooms = (Array.isArray(cl.rooms) ? cl.rooms : []).filter(isIndoorRoom);
  const rows = rooms.length
    ? `<div class="roomgrid">${rooms.map(roomTileHtml).join('')}</div>`
    : `<div class="cal-empty">no indoor sensors reporting</div>`;
  // Whole-house indoor aggregate (from /api/humidity) as a labeled footer —
  // RH + dew, plus the RH marked on a comfort-zone track (the tinted zone is
  // humidityBand's ok range, 30–55%). Fail-soft: only the values actually
  // present render; the track needs a finite RH.
  const rh = cl.indoor_rh, dp = cl.indoor_dp;
  const parts = [];
  if (Number.isFinite(rh)) parts.push(`<b class="num">${Math.round(rh)}%</b> RH`);
  if (Number.isFinite(dp)) parts.push(`<b class="num">${Math.round(dp)}°</b> dew`);
  const hb = humidityBand(rh);
  const hdotCls = (hb === 'warn' || hb === 'crit') ? ` st-${hb}` : '';
  const track = Number.isFinite(rh)
    ? `<div class="htrack" aria-hidden="true"><i class="hzone"></i>`
      + `<i class="hdot${hdotCls}" style="left:${Math.max(0, Math.min(100, rh))}%"></i></div>`
    : '';
  const foot = parts.length
    ? `<div class="rfoot"><div class="rfoot-line"><span class="rk">Indoor</span>`
      + `<span class="rfoot-v">${parts.join(' · ')}</span></div>${track}</div>` : '';
  return `<article class="card rooms">`
    + rows
    + foot
    + `</article>`;
}

/* Paint the native climate card into its slot (built by buildPanels). The header
   sits OUTSIDE the card (sectionHead), like every other section; the "Full
   climate" button opens the rich climate dashboard full-screen via
   panel:climate. When the feed is unavailable (proxy off / fetch error) the
   column is never blanked — a slim offline note stands in for the card, header
   intact so the full dashboard stays one tap away. */
function renderClimate(cl = climateData) {
  const host = document.getElementById('climate-slot');
  if (!host) {
    // No slot yet. If a 'climate' panel IS configured, buildPanels will create the
    // slot and a later render fills it — this is just the boot race (the feed
    // fetch resolving before /api/hub), so stay silent. Only warn when the config
    // (links.panels, once loaded) genuinely has no 'climate' panel, so the card
    // has nowhere to render at all. Warn ONCE, not every 60s poll.
    const panelsLoaded = Array.isArray(links && links.panels);
    const configured = panelsLoaded && links.panels.some((p) => p && p.id === 'climate');
    if (cl && cl.available && panelsLoaded && !configured && !warnedNoClimateSlot) {
      warnedNoClimateSlot = true;
      console.warn("climate_base is set but no 'climate' panel is configured; "
        + "the climate card has nowhere to render.");
    }
    return;
  }
  const head = sectionHead('House Climate', { overlay: 'panel:climate', expandLabel: 'Full climate' });
  // null = not fetched yet (boot): neutral placeholder, never the offline note (T7).
  const body = cl == null
    ? `<div class="card wx-loading" aria-hidden="true"></div>`
    : cl.available
      ? climateCardHtml(cl)
      : `<div class="wx-offline">Climate unavailable</div>`;
  host.innerHTML = head + body;
}

/* Poll the fail-soft climate endpoint on the hub cadence; any error is treated
   as unavailable (never throws). */
async function fetchClimate() {
  try {
    climateData = await j('/api/tiles/climate');
    climateFails = 0;
  } catch (e) {
    // Same as fetchWeather: hold the last good reading through a transient blip
    // rather than flashing "unavailable"; fall back only after repeated misses.
    climateFails += 1;
    if (!climateData || climateFails >= TILE_FAIL_LIMIT) climateData = { available: false };
  }
  renderClimate();
}

/* ------------------------------------------------- native laundry card */

/* Times on this card come from HA as UTC instants (unlike calendar events,
   whose ISO strings are already house-local), so they're converted through the
   device clock — the household and its devices share one timezone. */
function lnTime(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  const min = d.getMinutes();
  const ap = d.getHours() < 12 ? 'am' : 'pm';
  const hh = d.getHours() % 12 || 12;
  return `${hh}:${String(min).padStart(2, '0')}${ap}`;
}

/* 'at 2:14pm' for today, 'Sat 2:14pm' inside the past week, 'Aug 1' beyond —
   the completed-load line stays honest about a load that's been sitting since
   yesterday, and a weekday name is never used where it would read as THIS
   week (last_done comes from the persistent kv store and can be arbitrarily
   old — a two-week-old 'Wed 2:14pm' is actively misleading). */
function lnWhen(iso, nowMs = Date.now()) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  const now = new Date(nowMs);
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return lnTime(iso);
  if (nowMs - d.getTime() > 6 * 86400000) {
    const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep',
                'Oct', 'Nov', 'Dec'][d.getMonth()];
    return `${mo} ${d.getDate()}`;
  }
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${wd} ${lnTime(iso)}`;
}

/* Whole minutes until an ISO instant; 0 floor (a finish moment that's slipped
   past reads "any minute", never a negative count). null = no usable time. */
function lnMinutesLeft(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!iso || isNaN(t)) return null;
  return Math.max(0, Math.ceil((t - now) / 60000));
}

/* The machine's raw status as plain words. The lg_thinq enum is terse
   ('detecting', 'add_drain', 'frozen_prevent_running'); the ones a family
   actually sees get real words, anything else is de-underscored:
   'wrinkle_care' -> 'Wrinkle care'. Statuses that just restate the phase
   ('running', 'end', ...) render as the phase's own copy instead (lnLines). */
const LN_STATUS_WORDS = {
  detecting: 'Sensing load', prewash: 'Pre-wash', add_drain: 'Draining',
  detergent_amount: 'Measuring soap', cooling: 'Cooling down',
  frozen_prevent_running: 'Freeze guard', frozen_prevent_pause: 'Freeze guard',
  rinse_hold: 'Rinse hold',
};
function lnStatusWord(status) {
  const key = String(status || '').trim();
  if (LN_STATUS_WORDS[key]) return LN_STATUS_WORDS[key];
  const s = key.replace(/_/g, ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/* What went wrong, from the machine's own error event (tiles.py passes the
   lg_thinq event type only when it belongs to the CURRENT error). Phrased
   as the thing to go and look at; unknown codes fall back to the generic
   line rather than guessing. */
const LN_ERRORS = {
  water_drain_error: 'won\u2019t drain', out_of_balance_error: 'load is unbalanced',
  door_open_error: 'door is open', unable_to_lock_error: 'door won\u2019t lock',
  water_supply_error: 'no water coming in', overfill_error: 'too much water',
  locked_motor_error: 'drum is stuck', power_fail_error: 'power was cut',
  temperature_sensor_error: 'temperature sensor fault',
  water_level_sensor_error: 'water level sensor fault',
  high_power_supply_error: 'power supply fault',
  power_code_connection_error: 'check the power cord',
};

/* What the two text lines under a porthole say, per phase. Returns
   {big, unit, sub}: `big` is the glanceable line (a minute count while
   running, in .num like every numeral on the wall), `sub` the quiet
   detail. All inputs escaped by the caller's builder (lnMachineHtml). */
function lnLines(m, now = Date.now()) {
  const mins = lnMinutesLeft(m.finishes_at, now);
  const done = lnWhen(m.finishes_at, now);
  const status = lnStatusWord(m.status);
  switch (m.phase) {
    case 'running': {
      // 'Drying' beats 'Running' when the machine says so; the generic
      // statuses collapse to the phase word.
      const word = (m.status === 'running' || !status) ? 'Running' : status;
      // Load sensing lasts under a minute and its time is the course
      // DEFAULT, 15-20 min longer than the real one on this washer (live
      // log, 2026-08/09): don't flash a number that's about to jump.
      if (m.status === 'detecting') return { big: 'Starting', sub: 'sensing the load' };
      // Sensor-dry end game: LG holds "1 min left" for up to ten minutes
      // while the dryer cools (live history 2026-09-12). Say what it's doing.
      if (m.status === 'cooling' && mins !== null && mins <= 1) {
        return { big: 'Cooling', sub: 'almost done' };
      }
      if (mins === null) return { big: word, sub: 'time unknown' };
      if (mins === 0) return { big: 'Any minute', sub: word };
      return { big: String(mins), unit: 'min', sub: `${word} · done ${done}` };
    }
    case 'paused':
      return { big: 'Paused', sub: mins !== null ? `about ${mins} min left` : '' };
    case 'reserved':
      // starts_at is the delayed-start sensor (lg_thinq makes it now + the
      // time-to-start, verified in its sensor.py). The remaining-time sensor
      // is still unverified during a delay, so it makes no claim here.
      return { big: 'Scheduled',
               sub: m.starts_at && lnMinutesLeft(m.starts_at, now) > 0
                 ? `starts ${lnWhen(m.starts_at, now)}` : 'delayed start' };
    case 'done':
      return { big: 'Done', sub: m.status_since ? `at ${lnWhen(m.status_since, now)}` : '' };
    case 'waiting':
      // A finished wash nobody has moved: the dryer hasn't started since and
      // the washer hasn't been turned on (see app._laundry_present_waiting).
      return { big: 'Waiting',
               sub: m.status_since ? `done ${lnWhen(m.status_since, now)}` : 'load inside' };
    case 'error':
      return { big: 'Error', sub: LN_ERRORS[m.error] || 'check the machine' };
    case 'offline':
      return { big: '—', sub: 'not reporting' };
    default:   // idle
      return { big: 'Idle',
               sub: m.last_done ? `last load ${lnWhen(m.last_done, now)}` : '' };
  }
}

/* How much of the ring is lit. Running/paused: the share of the cycle
   still to go, against the machine's own cycle length (total_min) when HA
   has one; a 110-minute wash used to sit on a full, frozen 60-minute dial
   for its first 50 minutes. Without a length it falls back to that 60-min
   dial. Done and waiting: a full ring. */
function lnRingFrac(m, now = Date.now()) {
  if (m.phase === 'done' || m.phase === 'waiting') return 1;
  if (m.phase !== 'running' && m.phase !== 'paused') return 0;
  const mins = lnMinutesLeft(m.finishes_at, now);
  if (mins === null) return 0;
  const total = Number(m.total_min);
  return Math.min(1, mins / (Number.isFinite(total) && total > 0 ? total : 60));
}

/* The porthole: a front-loader door drawn as SVG — brushed-steel bezel,
   dark curved glass, the stainless drum behind it. The thin illuminated
   halo OUTSIDE the steel is the data ring (lnRingFrac): how much of the
   cycle is left, a breathing full ring while a finished load waits to be
   seen, a steady amber one while a washed load waits to be moved. The drum shows the state: the heap + a cascade of tumbling
   pieces while running (see the tumble-physics CSS), the lit resting
   load + a check when done, empty when idle. Washer loads run water-
   cool, dryers warm — via the ln-washer / ln-dryer machine class. */
// The data ring's geometry, shared by BOTH writers — lnPortholeSvg (full
// renders) and laundryTick (in-place updates). One constant, or the tick
// silently redraws the dial at the wrong circumference (caught in review:
// a 45-min wash read 69% instead of 75% after the first tick).
const LN_RING_R = 47.5;
const LN_RING_C = 2 * Math.PI * LN_RING_R;

function lnPortholeSvg(m, now = Date.now()) {
  const R = LN_RING_R, C = LN_RING_C;   // data ring: a thin halo outside the steel
  const frac = lnRingFrac(m, now);
  const arc = frac > 0
    ? `<circle class="ln-arc" cx="50" cy="50" r="${R}"`
      + ` stroke-dasharray="${(frac * C).toFixed(1)} ${C.toFixed(1)}"/>`
    : '';
  // Gradients/clips need per-machine ids — two portholes share one document,
  // and duplicate SVG ids silently resolve to the first.
  const gid = String(m.id).replace(/[^a-zA-Z0-9_-]/g, '') || 'm';
  const spinning = m.phase === 'running' || m.phase === 'paused';
  // Drum furniture: inner-drum hub, two perforation rings, three lifter
  // baffles — the stainless drum you actually see through the door. While a
  // cycle runs it rides the tumble group (the DRUM spins, like the real
  // machine); idle shows it standing still, honestly empty.
  const drum = `<circle class="ln-hub" cx="50" cy="50" r="16"/>`
    + `<circle class="ln-perf" cx="50" cy="50" r="25"/>`
    + `<circle class="ln-perf" cx="50" cy="50" r="31"/>`
    + [0, 120, 240].map((a) =>
      `<rect class="ln-baffle" x="47.6" y="15.5" width="4.8" height="10.5" rx="2.4"`
      + ` transform="rotate(${a} 50 50)"/>`).join('');
  let inner;
  // The resting load: a folded heap in two cloth shades with fold shadows
  // and a top-edge sheen. Spinning machines slosh it (ln-slosh, with drag
  // inertia toward the rising wall); a done machine shows it lying still
  // under the cycle-complete light — the clothes really are in there.
  const heap = `<g class="ln-heap">`
    + `<path class="ln-cl1" d="M30 66 C28 58 34 53 40 55 C43 49 51 48 55 53`
    +   ` C60 49 68 52 68 59 C72 62 70 69 64 71 C58 75 42 75 36 72 C31 70 29 69 30 66 Z"/>`
    + `<path class="ln-cl2" d="M52 53 C53 47 61 45 65 49 C69 52 67 58 61 58 C56 59 52 57 52 53 Z"/>`
    + `<path class="ln-fold" d="M36 66 C41 63 46 64 50 68"/>`
    + `<path class="ln-fold" d="M52 60 C56 58 60 60 63 64"/>`
    + `<path class="ln-sheen" d="M42 53.5 C46 51 51 51 55 53.5"/>`
    + `</g>`;
  if (spinning) {
    // Tumble choreography grounded in the real physics (Whirlpool patent
    // US9822476: tumble ~48 RPM, articles ride the drum from 6 o'clock and
    // DETACH at ~11 o'clock — before top-of-travel, where <1G centripetal
    // loses to gravity; LG: direction reverses with a pause). The 12.8s
    // master: three fast revolutions one way with a CASCADE of three
    // staggered pieces lifting and falling, an eased stop, three mirrored
    // revolutions (the second trio lives in a horizontally-mirrored group,
    // so it climbs the opposite wall), another stop. One carrier + one fall
    // keyframe set serves all six pieces via animation-delay phase shifts;
    // each flier's .ln-lift carrier rotates about the drum center so the
    // carry is EXACTLY circular, and the fall is ballistic — the release
    // velocity continues the carry velocity (endpoints computed so landing
    // equals the next cycle's start; the wrap snap is invisible). Fliers
    // draw UNDER the heap so they emerge from and vanish into it. The
    // washer's water stays LEVEL outside all of it, foam riding the line.
    const wads = [
      'M-6 -1 C-6 -5 -1 -7 3 -5 C6.5 -3.5 6.5 1 3.5 3 C0 5 -4.5 3.5 -6 -1 Z',
      'M-4 0 C-4.5 -3.5 -1 -5 2 -4 C4.5 -3 4.5 .5 2.5 2 C0 3.5 -3 3 -4 0 Z',
      'M-5 1 C-6 -2.5 -2 -5.5 1.5 -4.5 C5 -3.5 5.5 0 3 2.5 C.5 4.5 -3.5 4 -5 1 Z',
    ];
    const trio = (base) => wads.map((d, i) =>
      `<g class="ln-lift" style="animation-delay:${(base + i * 0.55).toFixed(2)}s">`
      + `<g transform="translate(50 66)">`
      + `<path class="ln-flyp ln-w${i + 1}" style="animation-delay:${(base + i * 0.55).toFixed(2)}s" d="${d}"/>`
      + `</g></g>`).join('');
    // the dryer's tell is HEAT: a warm radial glow low in the drum,
    // breathing slowly. Drawn UNDER the drum art and load so it reads as
    // hot air behind the clothes. (Rising steam squiggles were tried and
    // rejected: over a tan heap at porthole size they read as the wrong
    // emoji — operator, 2026-08-17.)
    inner = (m.kind === 'dryer'
        ? `<circle class="ln-heatglow" cx="50" cy="50" r="37" fill="url(#lnht-${gid})"/>`
        : '')
      + `<g class="ln-tumble">${drum}</g>`
      + trio(0)
      + `<g transform="matrix(-1 0 0 1 100 0)">${trio(6.4)}</g>`
      + heap
      + (m.kind !== 'dryer'
        ? `<path class="ln-water" d="M11 70 Q 30 65 50 70 T 89 70 L 89 90 L 11 90 Z"/>`
          + `<path class="ln-waterline" d="M11 70 Q 30 65 50 70 T 89 70"/>`
          + `<circle class="ln-sud" cx="33.5" cy="69.6" r="1.6"/>`
          + `<circle class="ln-sud" cx="41" cy="68" r="2.7"/>`
          + `<circle class="ln-sud" cx="47" cy="66.4" r="1.9"/>`
          + `<circle class="ln-sud" cx="52.5" cy="67.7" r="1.5"/>`
          + `<circle class="ln-sud" cx="60" cy="68.5" r="2.2"/>`
          + `<circle class="ln-sud" cx="66" cy="69.7" r="1.8"/>`
          + `<circle class="ln-sud ln-sud-drift" cx="55" cy="63" r="1.2"/>`
          + `<circle class="ln-sud ln-sud-drift" cx="44" cy="64.5" r=".9" style="animation-delay:1.3s"/>`
          + `<circle class="ln-sud ln-sud-drift" cx="63.5" cy="63.8" r="1.05" style="animation-delay:2.4s"/>`
        : '');
  } else if (m.phase === 'done') {
    // the cycle-complete light: the drum glows softly over the finished
    // load, which lies still until the door opens
    inner = `<circle class="ln-donewash" cx="50" cy="50" r="37"/>` + drum
      + heap
      + `<path class="ln-check" d="M36 51 L46 61 L65 40"/>`;
  } else if (m.phase === 'waiting') {
    // the wet load, lying still in a dark drum: no glow, no check (it isn't
    // "done" in the way that matters until it's moved)
    inner = drum + heap;
  } else if (m.phase === 'error') {
    inner = drum + `<text class="ln-bang" x="50" y="60" text-anchor="middle">!</text>`;
  } else {
    inner = drum;   // idle/offline: the still, empty drum
  }
  return `<svg class="ln-door" viewBox="0 0 100 100" aria-hidden="true">`
    + `<defs>`
    + `<linearGradient id="lnbz-${gid}" x1="0" y1="0" x2="1" y2="1">`
    + `<stop class="ln-st-bzhi" offset="0"/><stop class="ln-st-bzmid" offset=".45"/>`
    + `<stop class="ln-st-bzlo" offset="1"/></linearGradient>`
    + `<radialGradient id="lngl-${gid}" cx=".38" cy=".3" r=".9">`
    + `<stop class="ln-st-glhi" offset="0"/><stop class="ln-st-glmid" offset=".55"/>`
    + `<stop class="ln-st-gllo" offset="1"/></radialGradient>`
    + `<radialGradient id="lnht-${gid}" cx=".5" cy=".72" r=".8">`
    + `<stop class="ln-st-hthi" offset="0"/><stop class="ln-st-htlo" offset="1"/>`
    + `</radialGradient>`
    + `<clipPath id="lncl-${gid}"><circle cx="50" cy="50" r="37"/></clipPath>`
    + `</defs>`
    + `<circle class="ln-bezel" cx="50" cy="50" r="43" stroke="url(#lnbz-${gid})"/>`
    // a fat translucent ring behind the data ring; breathes while done.
    // r=46 (not R): at R=47.5 its 7px stroke would clip flat against the
    // 0..100 viewBox at 12/3/6/9 o'clock — the headline signal, ruined
    + (m.phase === 'done' ? `<circle class="ln-halo" cx="50" cy="50" r="46"/>` : '')
    + arc
    + `<circle class="ln-glass" cx="50" cy="50" r="37" fill="url(#lngl-${gid})"/>`
    + `<g clip-path="url(#lncl-${gid})">${inner}</g>`
    + `<circle class="ln-lip" cx="50" cy="50" r="38.2"/>`
    + `<path class="ln-glint" d="M25 37 A 31 31 0 0 1 41 22 A 35 35 0 0 0 28 46 Z"/>`
    + `<path class="ln-glint ln-glint2" d="M63 76 A 30 30 0 0 0 74 66 A 33 33 0 0 1 60 79 Z"/>`
    + `</svg>`;
}

function lnBigHtml(lines) {
  return lines.unit
    ? `<span class="num">${escapeHtml(lines.big)}</span>`
      + `<span class="ln-unit">${escapeHtml(lines.unit)}</span>`
    : escapeHtml(lines.big);
}

function lnMachineHtml(m, now) {
  const lines = lnLines(m, now);
  const kind = m.kind === 'dryer' ? 'dryer' : 'washer';
  return `<div class="ln-m ln-${kind} ln-ph-${escapeHtml(m.phase)}" id="ln-m-${escapeHtml(m.id)}">`
    + lnPortholeSvg(m, now)
    + `<div class="ln-label">${escapeHtml(m.label)}</div>`
    + `<div class="ln-big">${lnBigHtml(lines)}</div>`
    + `<div class="ln-sub">${escapeHtml(lines.sub || '')}</div>`
    + `</div>`;
}

function laundryCardHtml(ln, now = Date.now()) {
  const machines = Array.isArray(ln.machines) ? ln.machines : [];
  if (!machines.length) return `<div class="wx-offline">no machines configured</div>`;
  const rest = machines.every((m) => m.phase === 'idle');
  return `<article class="card ln${rest ? ' ln-rest' : ''}"><div class="ln-grid">`
    + machines.map((m) => lnMachineHtml(m, now)).join('')
    + `</div></article>`;
}

/* Paint the native laundry card into its slot (built by buildPanels). Offline
   (HA unreachable) keeps the header with a slim note, like weather/climate —
   never a blanked column. */
function renderLaundry(ln = laundryData, now = Date.now()) {
  const host = document.getElementById('laundry-slot');
  if (!host) return;   // panels not built yet
  // Three cases, re-checked EVERY render (the old build-time gate froze a
  // transient outage into a missing card until manual refresh):
  //  - unlisted AND nothing good to show: render nothing — an unconfigured
  //    wall must not show a dead "unavailable" card;
  //  - unlisted BUT the tile still reports available (an /api/hub hiccup or
  //    partial payload): keep the card — live data outranks a missing
  //    registry entry, and blanking a mid-cycle card would be worse;
  //  - listed with the feed down: the honest "Laundry unavailable" below.
  // The card returns by itself the moment the integration reappears.
  const listed = ((hubData && hubData.integrations) || [])
    .some((i) => i.id === 'laundry');
  if (!listed && (ln == null || !ln.available)) { host.innerHTML = ''; return; }
  const head = sectionHead('Laundry');
  const body = ln == null
    ? `<div class="card wx-loading" aria-hidden="true"></div>`
    : ln.available
      ? laundryCardHtml(ln, now)
      : `<div class="wx-offline">Laundry unavailable</div>`;
  host.innerHTML = head + body;
}

/* Between polls the countdown stays live: recompute the changing text + the
   timer arc IN PLACE (no innerHTML), so the tumble animation never restarts
   mid-spin. A phase change (running -> done) waits for the next poll — at
   most one poll interval late, same freshness contract as every tile. */
function laundryTick(now = Date.now()) {
  const ln = laundryData;
  const host = document.getElementById('laundry-slot');
  if (!ln || !ln.available || !host) return;
  // machines render in payload order, so the .ln-m blocks align by index —
  // renderLaundry repaints on every poll, keeping the two lists in step
  const els = host.querySelectorAll('.ln-m');
  (ln.machines || []).forEach((m, i) => {
    const el = els[i];
    if (!el) return;
    const lines = lnLines(m, now);
    const bigEl = el.querySelector('.ln-big');
    const subEl = el.querySelector('.ln-sub');
    if (subEl) subEl.textContent = lines.sub || '';
    if (bigEl) {
      const numEl = bigEl.querySelector('.num');
      if (lines.unit && numEl) numEl.textContent = lines.big;
      else if (!lines.unit && !numEl) bigEl.textContent = lines.big;
      else bigEl.innerHTML = lnBigHtml(lines);   // count <-> word shape change
    }
    const arc = el.querySelector('.ln-arc');
    const frac = lnRingFrac(m, now);
    if (arc && frac > 0) {
      arc.setAttribute('stroke-dasharray',
        `${(frac * LN_RING_C).toFixed(1)} ${LN_RING_C.toFixed(1)}`);
    }
  });
}

// last-seen laundry LISTING state — renderIntegrations repaints the slot on
// a flip (see there); null = not yet observed, so the first poll paints once
let lnWasListed = null;

/* THE real-time lane: both feeds — the live stream below and the poll
   fallback — converge here. Re-render ONLY when the payload actually
   changed: an innerHTML rebuild restarts the tumble animation mid-spin,
   and an idle pair reads identical for hours. laundryTick keeps the
   countdown moving between real changes. */
function applyLaundry(data) {
  const before = JSON.stringify(laundryData);
  laundryData = data;
  if (JSON.stringify(data) !== before) renderLaundry();
  else laundryTick();   // still advance the countdown on the beat
  nowBeat();
}

/* Poll the fail-soft laundry endpoint on the hub cadence; same last-good-card
   discipline as weather/climate. This is the FALLBACK feed (and the wake
   catch-up): the stream below delivers changes in seconds, but a wall that
   can't hold a stream open must never be worse off than the old 60s poll. */
let lnLastPoll = 0;   // lnWake skips the refetch when a poll JUST ran
/* Bumped by every poll start AND every stream event. A poll reply lands only
   if nothing newer happened while it was in flight: a 60s poll answering
   after a stream update would otherwise repaint the older machine state
   (and a wake refetch racing the beat, the older of two polls). */
let lnEpoch = 0;
async function fetchLaundry() {
  lnLastPoll = Date.now();
  const epoch = ++lnEpoch;
  try {
    const data = await j('/api/tiles/laundry');
    if (epoch !== lnEpoch) return;   // superseded by a stream event or a newer poll
    laundryFails = 0;
    applyLaundry(data);
  } catch (e) {
    if (epoch !== lnEpoch) return;   // something newer already reported the feed
    laundryFails += 1;
    if (!laundryData || laundryFails >= TILE_FAIL_LIMIT) {
      applyLaundry({ available: false });
    } else {
      laundryTick();   // last good card stands; keep its countdown honest
    }
  }
}

/* The live stream: /api/laundry/stream (SSE) pushes the same payload as
   /api/tiles/laundry the moment the server's background watcher observes a
   change, so the card tracks the real machines within seconds — everywhere
   in the cycle, not just near a projected finish (the old endgame fast-lane
   re-polls this replaced). EventSource reconnects by itself after a dropped
   connection; lnConnect is idempotent so wake paths can call it freely. */
let lnStream = null;
function lnConnect() {
  if (!window.EventSource) return;   // poll fallback carries the card alone
  if (lnStream && lnStream.readyState !== EventSource.CLOSED) return;
  try {
    lnStream = new EventSource('/api/laundry/stream');
    lnStream.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        lnEpoch += 1;       // newer than any poll still in flight (see fetchLaundry)
        laundryFails = 0;   // a live stream IS the feed being healthy — don't
        applyLaundry(data); // let 3 unlucky poll instants blank a correct card
      } catch (e) {
        // comment keepalives never reach onmessage, so this is a genuinely
        // malformed data event — dropping it silently would let a broken
        // server look healthy while delivering nothing
        console.warn('laundry stream: unparseable event', e);
      }
    };
    // EventSource auto-retries only NETWORK failures; an HTTP error (a 502
    // landing mid-deploy, a wrong content-type) closes it for good, per
    // spec. The always-visible wall kiosk never fires a wake event, so the
    // 60s poll beat below re-arms a CLOSED stream — log the drop so the
    // gap is visible in the console instead of only in the network tab.
    lnStream.onerror = () => {
      if (lnStream && lnStream.readyState === EventSource.CLOSED) {
        console.warn('laundry stream: closed; will reconnect on the poll beat');
      }
    };
  } catch (e) {
    lnStream = null;   // stream unavailable; the 60s poll still runs
  }
}

/* iOS suspends an EventSource when the tab backgrounds and does NOT always
   resume it on return (same family of iOS wake bugs as the phone tab-bar gap,
   2026-08-17): every wake re-checks the stream AND refetches once — the
   reconnect covers the future, the fetch covers whatever changed while
   suspended (a finished load must not wait for the next 60s poll). The
   refetch is skipped only when a poll JUST ran (pageshow fires right after
   the boot fetch — no point fetching twice in the same second). */
function lnWake() {
  lnConnect();
  if (Date.now() - lnLastPoll > 2000) fetchLaundry();
}
window.addEventListener('pageshow', lnWake);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') lnWake();
});

/* ---------------------------------------------------- native fleet card */

/* fleet.health / printer.health from the tile contract -> the shared
   st-warn/st-crit palette (see roomBand/tempBandF for the same pattern).
   'down' reads as critical too — there's no separate visual tier for it,
   the fleet rollup already folds "any host down" into its own worst-of
   ladder before it reaches here.

   Never-fabricate: only the three recognized values map to a color tier.
   Anything else — null, missing, an unrecognized string from a flaky or
   newer upstream — falls to 'st-unknown', a neutral grey. A missing/unknown
   health must NEVER default to green; that would paint a rollup that failed
   to report health as if it were confirmed healthy. */
function fleetHealthCls(h) {
  if (h === 'crit' || h === 'down') return ' st-crit';
  if (h === 'warn') return ' st-warn';
  if (h === 'ok') return ' st-good';
  return ' st-unknown';
}

/* '~Xh Ym left' (hours omitted under 60 minutes), from a whole-minute count.
   Never fabricated: the caller only invokes this when remainingMinutes is a
   finite number. */
function fleetRemainStr(mins) {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return (h > 0 ? `~${h}h ${r}m left` : `~${r}m left`);
}

/* A percent vital -> "NN%", or "n/a" when it isn't a finite number. Never
   fabricated: a null/missing/wrong-typed cpuPercent/memPercent reads as
   "n/a", NEVER 0, a rollup that didn't report a vital is unknown, not idle. */
function fleetPctStr(v) {
  return Number.isFinite(v) ? `${Math.round(v)}%` : 'n/a';
}

/* Bytes -> a compact "N.N TB" / "N.N GB" string, or null when it isn't a
   finite non-negative number (the caller renders null as "n/a"). Decimal
   (SI) units to match how storage is sold/labelled; one decimal below 10,
   whole numbers at/above 10 to stay narrow on the wall tile. */
function fleetBytesStr(v) {
  if (!Number.isFinite(v) || v < 0) return null;
  // one decimal below 10, whole numbers at/above 10, and a trailing ".0" is
  // dropped (8.0 TB -> 8 TB) to stay narrow and clean on the wall tile.
  const fmt = (n) => n.toFixed(n >= 10 ? 0 : 1).replace(/\.0$/, '');
  const tb = v / 1e12;
  if (tb >= 1) return `${fmt(tb)} TB`;
  const gb = v / 1e9;
  if (gb >= 1) return `${fmt(gb)} GB`;
  const mb = v / 1e6;
  return `${fmt(mb)} MB`;
}

/* The vitals grid: CPU %, RAM %, storage used/total, hottest temp F. Each
   value is independent and nullable; a missing one shows "n/a", never a
   fabricated 0. Storage needs BOTH ends to read as a ratio; either missing
   -> "n/a" (a lone "3.8 TB / n/a" would be more confusing than honest). */
function fleetVitalsHtml(f) {
  const cpu = fleetPctStr(f.cpuPercent);
  const ram = fleetPctStr(f.memPercent);
  const used = fleetBytesStr(f.storageUsedBytes);
  const total = fleetBytesStr(f.storageTotalBytes);
  const storage = (used && total) ? `${used} / ${total}` : 'n/a';
  const hottest = Number.isFinite(f.hottestTempF)
    ? `${Math.round(f.hottestTempF)}°F` : 'n/a';
  const cell = (k, v) =>
    `<div class="fleet-vit"><span class="fleet-vit-k">${k}</span>`
    + `<span class="fleet-vit-v num">${escapeHtml(v)}</span></div>`;
  return `<div class="fleet-vitals">`
    + cell('CPU', cpu) + cell('RAM', ram)
    + cell('Storage', storage) + cell('Hottest', hottest)
    + `</div>`;
}

/* The internet line. `internet.up` must be the LITERAL boolean true/false to
   read as up/down; anything else (null/undefined/missing block) is unknown
   and the line is OMITTED, never fabricated as up. downMbps/upMbps are the
   ISP link CAPACITY (a speedtest ceiling), not live throughput, so the value
   is labelled "link" to read as capacity, and a null one is simply dropped. */
function fleetInternetHtml(inet) {
  const i = inet || {};
  if (i.up === false) {
    return `<div class="fleet-net st-crit">`
      + `<span class="fleet-net-k">Internet DOWN</span></div>`;
  }
  if (i.up !== true) return '';   // unknown -> omit, never fabricate "up"
  const down = Number.isFinite(i.downMbps) ? Math.round(i.downMbps) : null;
  const up = Number.isFinite(i.upMbps) ? Math.round(i.upMbps) : null;
  let speed = '';
  if (down !== null && up !== null) speed = `${down} / ${up} Mbps link`;
  else if (down !== null) speed = `${down} Mbps link`;
  else if (up !== null) speed = `${up} Mbps up link`;
  return `<div class="fleet-net st-good">`
    + `<span class="fleet-net-k">Internet up</span>`
    + (speed ? `<span class="fleet-net-v num">${speed}</span>` : '')
    + `</div>`;
}

/* The whole fleet card, for a fleet admin at a glance:
     - a system-health line: dot + "N of M hosts up", plus a small "N alerts"
       badge when the rollup reports open alerts;
     - the worst problem in words (severity-coloured) when NOT nominal; this
       is what the admin actually needs to read, so it's prominent, not a
       footnote;
     - a compact vitals grid (CPU / RAM / storage / hottest temp), each null
       vital shown as "n/a", never a fabricated 0;
     - an internet line (up + link capacity, or a red "Internet DOWN").
   The printer has its own card below this one (printerCardHtml).
   `stale` (see fetchFleet) paints a quiet "stale" badge next to the hosts
   line and dims the whole card — this is a health monitor, so a last-good
   card riding out a failed poll must never look as pristine as a live one. */
function fleetCardHtml(fl, stale = false) {
  const f = fl.fleet || {};
  const up = Number.isFinite(f.hostsUp) ? f.hostsUp : null;
  const total = Number.isFinite(f.hostsTotal) ? f.hostsTotal : null;
  const hostsLine = (up !== null && total !== null)
    ? `${up} of ${total} hosts up` : 'status unknown';
  // The worst problem carries the fleet's own severity colour (crit/warn/
  // unknown), never a flat warn; a critical problem must read as critical.
  const problem = (f.health && f.health !== 'ok' && f.worstProblem)
    ? `<div class="fleet-problem${fleetHealthCls(f.health)}">`
      + `${escapeHtml(String(f.worstProblem))}</div>` : '';
  const alerts = (Number.isFinite(f.alerts) && f.alerts > 0)
    ? `<span class="fleet-alerts">${f.alerts} alert${f.alerts === 1 ? '' : 's'}</span>`
    : '';
  const staleTag = stale ? '<span class="fleet-stale">stale</span>' : '';
  return `<article class="card fleet${stale ? ' is-stale' : ''}">`
    + `<div class="fleet-sys">`
    + `<i class="fleet-dot${fleetHealthCls(f.health)}" aria-hidden="true"></i>`
    + `<span class="fleet-hosts">${escapeHtml(hostsLine)}</span>`
    + alerts
    + staleTag
    + `</div>`
    + problem
    + fleetVitalsHtml(f)
    + fleetInternetHtml(fl.internet)
    + `</article>`;
}

/* Paint the native fleet card into its slot (built by buildPanels, ridden
   under the laundry slot in the panels column — the owner's placement
   intent for the wall). The header sits OUTSIDE the card (sectionHead), like
   every other section, and takes ``fl.label`` when the tile carries one
   (fleet.label config) — falling back to the generic "Fleet" title when it's
   absent, same as an unnamed panels entry falls back elsewhere. The
   "Console" expand button only appears when a 'fleet' links.panels entry is
   configured (the full dashboard has a real URL to open) — per
   adding-a-feature.md's gate, an unconfigured full-screen target must not
   offer a dead button. When the tile reports unavailable (integration off /
   proxy down) the column is never blanked — a slim offline note stands in,
   header intact. */
function renderFleet(fl = fleetData) {
  const host = document.getElementById('fleet-slot');
  if (!host) return;   // panels not built yet (boot race, like laundry)
  // A last-good card riding out >=1 consecutive fetch failure is stale —
  // see fetchFleet. Only a still-available card can be "stale"; the
  // give-up-after-the-limit case already swaps to the honest offline note.
  const stale = fleetFails > 0 && !!(fl && fl.available);
  const hasConsole = Array.isArray(links && links.panels)
    && links.panels.some((p) => p && p.id === 'fleet');
  const head = sectionHead((fl && fl.label) || 'Fleet',
    hasConsole ? { overlay: 'panel:fleet', expandLabel: 'Console' } : {});
  // null = not fetched yet (boot): neutral placeholder, never the offline
  // note, so the card doesn't flash "unavailable" before the first fetch.
  const body = fl == null
    ? `<div class="card wx-loading" aria-hidden="true"></div>`
    : fl.available
      ? fleetCardHtml(fl, stale)
      : `<div class="wx-offline">Fleet unavailable</div>`;
  host.innerHTML = head + body;
}

/* Poll the fail-soft fleet endpoint on the hub cadence; same last-good-card
   discipline as weather/climate (no push feed here — the rollup changes slow
   enough that a plain poll is plenty). Unlike weather/climate this is a
   health MONITOR, so the last-good card must not look pristine while it's
   going stale: renderFleet paints a visible stale affordance from the very
   FIRST consecutive failure (fleetFails > 0), well before TILE_FAIL_LIMIT
   gives up on it and swaps to the honest offline note. */
async function fetchFleet() {
  try {
    fleetData = await j('/api/tiles/fleet');
    fleetFails = 0;
  } catch (e) {
    fleetFails += 1;
    if (!fleetData || fleetFails >= TILE_FAIL_LIMIT) fleetData = { available: false };
  }
  renderFleet();
  renderPrinter();
}

/* ---------------------------------------------------- native printer card */

/* The 3D printer gets its own card, above Fleet (owner's pick, 2026-11-15):
   a progress ring, when it will be done, layers, the three temperatures,
   and every AMS spool drawn in its real filament color with the one feeding
   the nozzle lit. It reads the same /api/tiles/fleet payload as the fleet
   card (fleetData), so there is no second fetch, but it has its own toggle
   ('printer') so the family can keep it and drop the server card, or the
   other way round. No animation loop: the ring is a plain dash update.

   Never-fabricate, as on the fleet card: every reading is shown only when
   it is a finite number (a missing nozzle temp is no cell, never 0°), and
   `online` must be the literal boolean true. */

/* Raw printer state (Bambu gcode_state, or the demo's lower-case word) ->
   the word the wall shows and a tone for the ring and the state word. */
/* Each state carries a word, a tone (the color) and a phase (what the card
   shows). They are separate on purpose: an error code turns the card red,
   but a print that paused on an error is still a paused print, so its time
   left, layers and loaded spool stay on the card. */
const PRINTER_STATES = {
  running: ['Printing', 'run', 'printing'], printing: ['Printing', 'run', 'printing'],
  prepare: ['Getting ready', 'run', 'prep'], slicing: ['Getting ready', 'run', 'prep'],
  init: ['Getting ready', 'run', 'prep'],
  pause: ['Paused', 'warn', 'paused'], paused: ['Paused', 'warn', 'paused'],
  failed: ['Failed', 'crit', 'failed'],
  finish: ['Finished', 'good', 'done'], finished: ['Finished', 'good', 'done'],
  idle: ['Idle', 'idle', 'idle'],
};
function printerState(p) {
  // a non-string state (a flaky upstream's number or object) is unknown
  const raw = typeof p.state === 'string' ? p.state.trim().toLowerCase() : '';
  // own keys only: "constructor" must not find Object.prototype's
  const known = Object.prototype.hasOwnProperty.call(PRINTER_STATES, raw)
    ? PRINTER_STATES[raw] : null;
  const pretty = raw.replace(/_/g, ' ').trim();
  const word = known ? known[0]
    : pretty ? pretty.replace(/^./, (c) => c.toUpperCase()) : 'Unknown';
  // an error code turns any state red: it is the one thing to act on
  const tone = p.errorCode ? 'crit' : (known ? known[1] : 'idle');
  return { raw, word, tone, phase: known ? known[2] : 'unknown' };
}

/* "holiday-ornaments_4_colors.gcode.3mf" -> "holiday ornaments 4 colors".
   Slicer file names are the only name a print has; this just makes them
   read like words. */
function printerJobName(job) {
  if (typeof job !== 'string') return '';
  return job.replace(/(\.gcode)?(\.3mf|\.gcode)$/i, '')
    .replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/* "#RRGGBB" -> a plain color word for the "Printing with ..." line, or ''
   when it isn't a color. Bambu sends only the hex; the AMS knows no names. */
function printerColorName(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return '';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (l < 0.16) return 'Black';
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < 0.15 || d < 0.08) return l > 0.86 ? 'White' : l > 0.62 ? 'Light gray' : 'Gray';
  if (l > 0.9) return 'White';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return l < 0.3 ? 'Dark red' : 'Red';
  if (h < 40) return l < 0.38 ? 'Brown' : 'Orange';
  if (h < 66) return l < 0.32 ? 'Olive' : 'Yellow';
  if (h < 165) return 'Green';
  if (h < 196) return 'Teal';
  if (h < 255) return 'Blue';
  if (h < 290) return 'Purple';
  return 'Pink';
}

/* The progress ring: track + a dash for the percent, the number in the
   middle. pct null (idle, or an out-of-range upstream value) draws the
   track alone with a quiet dash, never a fabricated 0%. */
const PR_RING_R = 34;
const PR_RING_C = 2 * Math.PI * PR_RING_R;
function printerRingHtml(pct, tone) {
  const ok = Number.isFinite(pct) && pct >= 0 && pct <= 100;
  // a 0% arc would still paint its round cap as a dot
  const arc = ok && pct > 0
    ? `<circle class="pr-ring-arc" cx="42" cy="42" r="${PR_RING_R}"`
      + ` stroke-dasharray="${(PR_RING_C * pct / 100).toFixed(2)} ${PR_RING_C.toFixed(2)}"`
      + ` transform="rotate(-90 42 42)"/>`
    : '';
  const mid = ok
    ? `<span class="pr-ring-pct num"><span>${Math.round(pct)}<small>%</small></span></span>`
    : `<span class="pr-ring-pct pr-ring-none">–</span>`;
  return `<div class="pr-ring tone-${tone}">`
    + `<svg viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">`
    + `<circle class="pr-ring-track" cx="42" cy="42" r="${PR_RING_R}"/>${arc}</svg>`
    + mid + `</div>`;
}

/* One temperature cell. Shows "heating to N°" under the reading while a
   heater is still climbing toward its target (more than ~5°F short). */
function printerTempHtml(label, now, target, warming = true) {
  if (!Number.isFinite(now)) return '';
  // only while a print is under way: a finished print's leftover target is
  // not "heating"
  const heating = warming && Number.isFinite(target) && target - now > 9;
  return `<div class="pr-temp"><span class="pr-temp-k">${label}</span>`
    + `<span class="pr-temp-v num">${Math.round(now)}°<small>F</small></span>`
    + (heating ? `<span class="pr-temp-sub">heating to ${Math.round(target)}°</span>` : '')
    + `</div>`;
}

/* One AMS slot drawn as a spool seen from above: the filament color with a
   hub hole, a thin ring for what is left on a tagged Bambu spool, and the
   filament type under it. An empty slot is a dashed outline. The color is
   re-checked here (the server already allows only #RRGGBB) because it goes
   into an inline style. */
function printerSpoolHtml(t, feeding = true) {
  if (!t || t.loaded !== true) {
    return `<div class="pr-spool is-empty"><svg viewBox="0 0 40 40" aria-hidden="true">`
      + `<circle class="pr-spool-empty" cx="20" cy="20" r="15"/></svg>`
      + `<span class="pr-spool-k">empty</span></div>`;
  }
  const color = (typeof t.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color))
    ? t.color : null;
  const remain = (Number.isFinite(t.remainPercent) && t.remainPercent >= 0
    && t.remainPercent <= 100) ? t.remainPercent : null;
  const rc = 2 * Math.PI * 18.5;
  const ring = remain === null ? ''
    : `<circle class="pr-spool-left" cx="20" cy="20" r="18.5"`
      + ` stroke-dasharray="${(rc * remain / 100).toFixed(2)} ${rc.toFixed(2)}"`
      + ` transform="rotate(-90 20 20)"/>`;
  const fill = color ? ` style="fill:${color}"` : '';
  const type = t.type ? escapeHtml(String(t.type)) : '?';
  // lit only while a print is under way: Bambu keeps the last tray "loaded"
  // after a print ends, and a glow then would claim it is still feeding
  const lit = (feeding && t.active === true) ? ' is-active' : '';
  return `<div class="pr-spool${lit}${color ? '' : ' no-color'}">`
    + `<svg viewBox="0 0 40 40" aria-hidden="true">${ring}`
    + `<circle class="pr-spool-body" cx="20" cy="20" r="15"${fill}/>`
    + `<circle class="pr-spool-hub" cx="20" cy="20" r="4.5"/></svg>`
    + `<span class="pr-spool-k">${type}${remain === null ? '' : ` <b class="num">${Math.round(remain)}%</b>`}</span>`
    + `</div>`;
}

/* The AMS rows: "AMS 1" (numbered in order; an id of 128+ is an AMS HT,
   the one-spool dryer box), its spools, and its humidity. */
function printerAmsHtml(ams, feeding = true) {
  if (!Array.isArray(ams) || !ams.length) return '';
  const rows = ams.filter((u) => u && Array.isArray(u.trays) && u.trays.length
    && Number.isInteger(u.id) && u.id >= 0).map((u) => {
    // named from the printer's own unit id (0 -> AMS 1), so a unit that
    // failed to report never renumbers the ones after it
    const label = u.id >= 128 ? `AMS HT${u.id > 128 ? ` ${u.id - 127}` : ''}` : `AMS ${u.id + 1}`;
    const rh = (Number.isFinite(u.humidityPercent) && u.humidityPercent >= 0
      && u.humidityPercent <= 100)
      ? `<span class="pr-ams-rh num">${Math.round(u.humidityPercent)}% RH</span>` : '';
    return `<div class="pr-ams-row"><span class="pr-ams-k">${label}</span>`
      + `<div class="pr-spools">${u.trays.map((t) => printerSpoolHtml(t, feeding)).join('')}</div>${rh}</div>`;
  });
  return rows.length ? `<div class="pr-ams">${rows.join('')}</div>` : '';
}

/* The spool feeding the active nozzle, in words: "White PLA Basic". */
function printerActiveFilament(ams) {
  for (const u of Array.isArray(ams) ? ams : []) {
    for (const t of (u && Array.isArray(u.trays)) ? u.trays : []) {
      if (t && t.loaded === true && t.active === true) {
        const what = t.name ? String(t.name)
          : (t.type ? String(t.type) : 'filament');
        const color = printerColorName(t.color);
        // "PLA Basic" already says PLA; "White PLA Basic", not "White PLA PLA Basic"
        return color ? `${color} ${what}` : what;
      }
    }
  }
  return '';
}

/* "03008001" -> "0300-8001", the way Bambu's own app and wiki write it. */
function printerErrorStr(code) {
  const c = String(code).trim();
  // anything else is shown as sent: an odd code is still an error to read
  return /^[0-9a-f]{8}$/i.test(c) ? `${c.slice(0, 4)}-${c.slice(4)}`.toUpperCase() : c;
}

// A time left past two weeks is a bad reading, not a print (and would push
// the finish Date out of range).
const PR_MAX_MINUTES = 14 * 24 * 60;

function printerCardHtml(fl, stale = false, now = Date.now()) {
  const p = (fl && fl.printer) || {};
  if (p.online === false) return `<div class="wx-offline">Printer offline</div>`;
  // online missing/not literally true, or no state: unknown, not "offline"
  if (p.online !== true || !p.state) {
    return `<div class="wx-offline">Printer status unknown</div>`;
  }
  const st = printerState(p);
  const underway = st.phase === 'printing' || st.phase === 'paused';
  // the ring only for a print under way or ended; getting ready can still
  // carry the last job's numbers, and idle or unknown has no progress
  const pct = ['printing', 'paused', 'failed', 'done'].includes(st.phase)
    ? p.progressPercent : null;
  const lines = [];
  // Time left only on fresh data for a print under way: a stale card would
  // show a number that no longer counts down. The finish clock time only
  // while it is actually printing (a pause slides it every minute).
  const left = !stale && underway
    && Number.isFinite(p.remainingMinutes) && p.remainingMinutes > 0
    && p.remainingMinutes <= PR_MAX_MINUTES
    ? fleetRemainStr(p.remainingMinutes).replace(/^~/, '') : '';
  if (left && st.phase === 'printing') {
    const when = lnWhen(new Date(now + p.remainingMinutes * 60000).toISOString(), now);
    lines.push(`done ${when} · ${left}`);
  } else if (left) {
    lines.push(left);
  }
  // layers for a print under way, or where a failed one stopped
  if ((underway || st.phase === 'failed')
      && Number.isInteger(p.layerCurrent) && Number.isInteger(p.layerTotal)
      && p.layerTotal > 0 && p.layerCurrent >= 0 && p.layerCurrent <= p.layerTotal) {
    lines.push(`Layer ${p.layerCurrent} of ${p.layerTotal}`);
  }
  const job = printerJobName(p.job);
  const jobHtml = job
    ? `<div class="pr-job">${st.phase === 'done' || st.phase === 'idle' ? '<span>Last print · </span>' : ''}${escapeHtml(job)}</div>`
    : '';
  const stage = (typeof p.stage === 'string' && p.stage && st.phase !== 'idle')
    ? `<div class="pr-stage">${escapeHtml(p.stage)}</div>` : '';
  const err = p.errorCode
    ? `<div class="pr-error">Error ${escapeHtml(printerErrorStr(p.errorCode))} · check the printer</div>`
    : '';
  // live claims ("heating to", the lit spool, "Printing with") only on
  // fresh data: a stale card shows what was last seen, not what is happening
  const warming = !stale && (st.phase === 'printing' || st.phase === 'prep');
  const feeding = underway && !stale;
  const temps = printerTempHtml('Nozzle', p.nozzleF, p.nozzleTargetF, warming)
    + printerTempHtml('Bed', p.bedF, p.bedTargetF, warming)
    + printerTempHtml('Chamber', p.chamberF, null);
  // a spool is "feeding" only mid-print or paused: while getting ready, or
  // after a print ends, the printer can still report the last job's spool
  const filament = feeding ? printerActiveFilament(p.ams) : '';
  const foot = [
    filament ? `${st.phase === 'printing' ? 'Printing with' : 'Paused on'} ${escapeHtml(filament)}` : '',
    (typeof p.speed === 'string' && p.speed && underway) ? `${escapeHtml(p.speed)} speed` : '',
  ].filter(Boolean).join(' · ');
  const staleTag = stale ? '<span class="fleet-stale">stale</span>' : '';
  // only a truly idle printer rests on one line: an error keeps the full card,
  // and so does heat (someone preheating or loading filament at the printer,
  // which still reports idle)
  const hot = p.nozzleF > 120 || p.bedF > 110;
  const rest = st.phase === 'idle' && !p.errorCode && !hot;
  return `<article class="card printer tone-${st.tone}${stale ? ' is-stale' : ''}${rest ? ' pr-rest' : ''}">`
    + `<div class="pr-hero">${printerRingHtml(pct, st.tone)}`
    + `<div class="pr-hero-txt"><div class="pr-state">${escapeHtml(st.word)}${staleTag}</div>`
    + lines.map((l) => `<div class="pr-line num">${escapeHtml(l).replace(/ · /g, '\u00A0· ')}</div>`).join('')
    + `</div></div>`
    + stage + err + jobHtml
    + (temps ? `<div class="pr-temps">${temps}</div>` : '')
    + printerAmsHtml(p.ams, feeding)
    + (foot ? `<div class="pr-foot">${foot}</div>` : '')
    + `</article>`;
}

/* The printer slot rides the panels column right above Fleet, built
   unconditionally like the fleet slot (an outage never freezes it away). */
function printerSlotHtml() {
  return `<div class="printer-slot" id="printer-slot"></div>`;
}

function renderPrinter(fl = fleetData) {
  const host = document.getElementById('printer-slot');
  if (!host) return;   // panels not built yet
  const stale = fleetFails > 0 && !!(fl && fl.available);
  const head = sectionHead('3D Printer');
  const body = fl == null
    ? `<div class="card wx-loading" aria-hidden="true"></div>`
    : fl.available
      ? printerCardHtml(fl, stale)
      : `<div class="wx-offline">Printer unavailable</div>`;
  host.innerHTML = head + body;
}

let fitDebounce = null;
/* Fit-to-screen. The wall is authored at a fixed 1920x1080 canvas. On the
   target Pi kiosk that IS the viewport, so nothing scales (1:1). On any other
   screen — a laptop, a differently-sized monitor — scale the whole wall down to
   fit, so the right-hand columns are never clipped and there is never a
   horizontal scrollbar. Only ever scale DOWN (big screens stay 1:1, centered,
   rather than upscaling to blur). The mobile reflow (<=1000px) owns its own
   single-column layout, so leave it untouched there. */
function fitWall() {
  const wrap = document.querySelector('.wrap');
  if (!wrap) { console.warn('fitWall: .wrap not found; wall will not fit-scale'); return; }
  wrap.style.zoom = wallZoom(window.innerWidth);
}
fitWall();

window.addEventListener('resize', () => {
  fitWall();
  clearTimeout(fitDebounce);
  // wirePanels too: growing past the mobile breakpoint reveals panels that
  // were hidden (and so unwired) at load — don't leave them dark until poll
  fitDebounce = setTimeout(() => { wirePanels(); fitPanels(); fitCalendar(); }, 150);
});

/* Watchdog: the embedded dashboards poll their own data continuously, but if
   a page's JS ever wedges the panel would sit stale forever. A staggered
   half-hourly hard reload self-heals both panels. */
const PANEL_RELOAD_MS = 30 * 60 * 1000;
let panelReloadCount = 0;
function reloadPanel(id, base) {
  const f = document.getElementById(id);
  // skip hidden frames (mobile, off the Weather tab) — no background streams
  if (f && base && f.offsetParent !== null) {
    f.src = `${base}${base.includes('?') ? '&' : '?'}r=${panelReloadCount}`;
  }
}
setInterval(() => {
  panelReloadCount += 1;
  (links.panels || []).forEach((p, i) =>   // staggered a minute apart
    setTimeout(() => reloadPanel(`frame-${p.id}`, p.url), i * 60000));
}, PANEL_RELOAD_MS);

/* True while the wall is showing something the user is mid-interaction with, so
   the auto-reload defers instead of yanking it away. */
function wallBusy() {
  // surfaceOpen: the overlay, the popover, and the same MODAL_CLOSERS set the
  // idle return closes, so anything that holds off a reload also drifts home.
  return surfaceOpen()
    // a direct tap on the bare wall (e.g. a chore toggle) opens no overlay, so
    // defer the reload for a short quiet window after any recent interaction
    || (Date.now() - lastInteraction < INTERACTION_QUIET_MS);
}

/* Polls overlap: the 60s beat and a post-tap refresh can both be in flight,
   and the older one can answer last. Each poll takes a number; a reply older
   than the newest one already applied is dropped, success or failure, so a
   pre-tap payload can't repaint a checked chore as undone for a minute (and
   reset lastPeople, which fired the confetti a second time). */
let pollSeq = 0;
let pollApplied = 0;

/* Run one render step of a poll on its own. The steps used to share the
   fetch's try/catch, so one bad field (a render bug, not an outage) marked
   the wall "offline" and skipped every step after it. Now it is logged and
   the rest still paint. A step whose LATEST run threw is kept in
   renderFailed, so the header can say a part is stuck on its last paint
   (paintConnWord) instead of reading plain "live"; it clears when the step
   draws again.

   RENDER_STEPS gives each step the name a person reads in the header
   tooltip, and says whether it is a panel on the wall or some other part
   (a badge, the theme, housekeeping), so the header never calls event
   cleanup a "panel". Steps run in this order. */
const RENDER_STEPS = {
  applyHouseTheme: { label: 'House theme', panel: false },
  wirePanels: { label: 'Side panels', panel: true },
  initTiles: { label: 'Cameras', panel: true },
  initCamGrid: { label: 'Cameras tab', panel: false },
  renderCalendar: { label: 'Calendar', panel: true },
  renderPeople: { label: 'Chores', panel: true },
  renderTodoSlot: { label: 'To-dos', panel: true },
  renderYear: { label: 'Year in review', panel: false },
  renderNow: { label: 'Right now line', panel: false },
  renderIntegrations: { label: 'Settings list', panel: false },
  renderDimSettings: { label: 'Dim hours', panel: false },
  renderBackup: { label: 'Backup badge', panel: false },
  pruneEvIndex: { label: 'Event cleanup', panel: false },
};
const renderFailed = new Set();
function renderStep(name, fn) {
  try {
    fn();
    renderFailed.delete(name);
  } catch (e) {
    renderFailed.add(name);
    console.error(`poll: ${name} failed; the rest of the wall still renders`, e);
  }
}

/* The header's connection word for a hub that answered: "live", or
   "live · 1 panel, 2 parts failed" while any render step's latest run threw
   (the tooltip names them, in step order). A failed step missing from
   RENDER_STEPS still counts, as a part, under its raw name, after the named
   ones: a forgotten entry must not hide a failure. */
function paintConnWord() {
  const el = document.getElementById('conn-word');
  const failed = Object.keys(RENDER_STEPS).filter((k) => renderFailed.has(k))
    .concat([...renderFailed].filter((k) => !RENDER_STEPS[k]));
  const panels = failed.filter((k) => RENDER_STEPS[k] && RENDER_STEPS[k].panel).length;
  const parts = failed.length - panels;
  const counts = [];
  if (panels) counts.push(`${panels} panel${panels === 1 ? '' : 's'}`);
  if (parts) counts.push(`${parts} part${parts === 1 ? '' : 's'}`);
  el.textContent = failed.length ? `live · ${counts.join(', ')} failed` : 'live';
  document.body.dataset.render = failed.length ? 'partial' : 'ok';
  el.title = failed.length
    ? `Could not draw: ${failed.map((k) => (RENDER_STEPS[k] ? RENDER_STEPS[k].label : k)).join(', ')}. The rest of the wall is up to date.`
    : '';
}

async function poll() {
  const seq = ++pollSeq;
  let data;
  try {
    data = await j('/api/hub');
    if (!data || typeof data !== 'object') throw new Error('/api/hub: no payload');
  } catch (e) {
    if (seq < pollApplied) return;   // a newer poll already answered: the hub is up
    document.body.dataset.conn = 'down';
    document.getElementById('conn-word').textContent = 'offline';
    document.getElementById('conn-word').title = '';
    if (hubData) nowBeat();   // says since when, in words readable across the room
    else {
      const people = document.getElementById('people');
      if (people) people.innerHTML = '<div class="empty-hub hub-down" role="status">Can’t reach the hub. Trying again.</div>';
    }
    renderHelpList();   // a never-answered hub turns "Loading" into "couldn't reach"
    return;
  }
  if (seq < pollApplied) return;
  pollApplied = seq;
  hubData = data;
  hubDataAt = new Date().getTime();
  // Auto-reload when a deploy changes the baked frontend (the server's build
  // token changes), so the kiosk picks up updates without a manual refresh,
  // but never mid-interaction (defer to a later poll once the wall is idle).
  if (data.build) {
    if (loadedBuild === null) loadedBuild = data.build;
    else if (data.build !== loadedBuild && !wallBusy()) {
      // Not awaited: this poll's data is good, so it still renders; a later
      // poll asks again if the reload was held.
      reloadIfHubAnswers('new build', { stillOk: () => !wallBusy() })
        .catch((e) => console.warn('reload (new build) failed', e));
    }
  }
  data_date = data.date;
  links = data.links || {};
  // The hub answered, so the wall is live whatever a render step does below
  // (paintConnWord adds a note after them if any failed).
  document.body.dataset.conn = 'up';
  document.getElementById('conn-word').textContent = 'live';
  renderStep('applyHouseTheme', () => applyHouseTheme(data.theme));   // house default on a fresh (un-overridden) device
  renderStep('wirePanels', () => wirePanels());
  renderStep('initTiles', () => initTiles());       // camera tiles are config-driven; build once links exist
  renderStep('initCamGrid', () => initCamGrid());   // Cameras-tab 2x2 grid, also config-driven
  renderStep('renderCalendar', () => renderCalendar(data));
  renderStep('renderPeople', () => renderPeople(data));
  renderStep('renderTodoSlot', () => renderTodoSlot(data));
  renderStep('renderYear', () => renderYear(data));
  nowBeat();
  renderStep('renderIntegrations', () => renderIntegrations(data));
  renderStep('renderDimSettings', () => renderDimSettings(data));
  renderStep('renderBackup', () => renderBackup(data));
  renderStep('pruneEvIndex', () => pruneEvIndex());
  paintConnWord();
}

// Header backup badge: absent when healthy/unknown, amber when the backup has
// gone stale. Driven by the `backup` block folded into /api/hub.
function renderBackup(data) {
  const el = document.getElementById('backup-badge');
  if (!el) return;
  const b = backupBadge(data && data.backup);
  if (!b.show) { el.hidden = true; el.textContent = ''; el.removeAttribute('title'); return; }
  el.hidden = false;
  el.className = `backup-badge ${b.level}`;
  el.textContent = b.text;
  el.title = b.title;
}

// The 60s interval must not STACK polls: with the fetch timeout above, a poll to
// a wedged server stays in flight up to J_TIMEOUT_MS, and an unguarded interval
// would keep firing new requests every 60s until the browser's ~6-connection
// budget fills with dead sockets. Skip a scheduled tick while one is still
// running. (Direct poll() calls — a chore/todo write's refresh — are user-paced
// and intentionally always run, so the guard lives here, not inside poll().)
let scheduledPollInFlight = false;
function scheduledPoll() {
  if (scheduledPollInFlight) return;
  scheduledPollInFlight = true;
  const dayBefore = data_date;   // refreshIdleOverlay follows a midnight roll
  poll()
    .then(() => Promise.all([refreshIdleTodosView(), refreshIdleOverlay(dayBefore)]))
    .finally(() => { scheduledPollInFlight = false; });
}

/* The full calendar and All chores views also fetched only on open, so a
   wall left on either showed the morning's events and ticks all day. Repaint
   the open one on the scheduled beat, but only while nobody is using it: not
   in the chores edit mode (its forms would be wiped), not within a few
   seconds of a tap, and not while the hub is offline. A chores view that was
   on today follows today past midnight; one paged to another day stays put.
   `dayBefore` is data_date from before this beat's poll. */
function refreshIdleOverlay(dayBefore) {
  if (document.body.dataset.conn !== 'up') return undefined;
  if (Date.now() - lastInteraction < INTERACTION_QUIET_MS) return undefined;
  if (openView === 'calendar') return fetchCalWindow().then(renderCalFull);
  if (openView === 'chores' && !choreState.editing) {
    if (choreState.day === dayBefore) choreState.day = data_date;
    return renderChoresFull(choreState.day === data_date && hubData ? hubData.people : null);
  }
  return undefined;
}

/* An open to-do full view (the wall overlay, or a phone parked on the To-Dos
   tab) used to fetch only on entry and after its OWN writes, so an item
   checked off on the wall stayed open on the phone, and stayed up long after
   it had been archived. Refresh it on the scheduled beat too, but only while
   nobody is using it: no draft in the add box, no focus there, no row's
   action strip open. A repaint mid-edit would eat the draft or the strip. */
function refreshIdleTodosView() {
  if (!todosViewActive()) return undefined;
  // the poll just failed (it swallows its error and marks the wall offline):
  // a refetch now would only toast "couldn't refresh" every beat of an outage
  if (document.body.dataset.conn !== 'up') return undefined;
  const inp = document.getElementById('todo-add-input');
  if (inp && (inp.value || document.activeElement === inp)) return undefined;
  if (todoState.openId != null || todoDrag.id != null) return undefined;
  return renderTodosFull();
}

// Same guard, same reason, for the camera probe interval: probeOneCamera's
// fetches now carry a J_TIMEOUT_MS bound (see probeOk in common.js), but
// without this an unguarded CAM_PROBE_MS interval would still keep firing a
// fresh probeCamera() every 30s on top of one still waiting out that timeout,
// stacking requests toward the browser's connection budget. Direct
// probeCamera() calls (tab switch, overlay open) are user-paced and
// intentionally always run, so the guard lives here, not inside probeCamera().
// With { queue: true } (coming back to the page) a request that lands on a
// run in flight is not dropped: one follow-up run starts when it ends, since
// that run may be a fetch the sleeping phone held open for seconds.
let scheduledProbeCameraInFlight = false;
let scheduledProbeCameraQueued = false;
function scheduledProbeCamera({ queue = false } = {}) {
  if (scheduledProbeCameraInFlight) {
    if (queue) scheduledProbeCameraQueued = true;
    return;
  }
  scheduledProbeCameraInFlight = true;
  probeCamera().finally(() => {
    scheduledProbeCameraInFlight = false;
    if (scheduledProbeCameraQueued) {
      scheduledProbeCameraQueued = false;
      scheduledProbeCamera();
    }
  });
}

let _toastTimer = null;
function showToast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'hub-toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;   // textContent, not innerHTML: never interpolates markup
  el.classList.add('hub-toast-visible');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('hub-toast-visible'), 4000);
}

/* ------------------------------------------------- parent PIN (chore wallet) */

/* The PIN a parent typed, kept in memory only (never storage) for two
   minutes so a run of fixes asks once. */
let parentPinCache = null;
const PARENT_PIN_MS = 2 * 60 * 1000;

function parentPinHeaders() {
  if (parentPinCache && parentPinCache.until > Date.now()) {
    return { 'X-Parent-Pin': parentPinCache.pin };
  }
  parentPinCache = null;
  return null;
}

function forgetParentPin() { parentPinCache = null; }

let pinResolve = null;

/* Ask for the parent PIN. Resolves to the digits, or null on Cancel. */
function askParentPin(message) {
  if (pinResolve) pinResolve(null);            // a stale prompt never wins
  const modal = document.getElementById('pin-modal');
  if (!modal) return Promise.resolve(null);
  document.getElementById('pin-sub').textContent = message || '';
  const input = document.getElementById('pin-input');
  input.value = '';
  modal.classList.remove('hidden');
  dialogOpened('pin-modal', input);
  armIdle();
  return new Promise((resolve) => { pinResolve = resolve; });
}

function closePinPrompt(pin) {
  const modal = document.getElementById('pin-modal');
  if (modal) modal.classList.add('hidden');
  dialogClosed('pin-modal');
  const done = pinResolve;
  pinResolve = null;
  const digits = pin && /^[0-9]{4,6}$/.test(pin) ? pin : null;
  if (digits) parentPinCache = { pin: digits, until: Date.now() + PARENT_PIN_MS };
  if (done) done(digits);
}

/* Run a write that may need the parent PIN: send any remembered PIN; on a
   "needs a parent" refusal ask once and retry. Resolves {ok, why} where why
   is 'cancelled' or 'locked' (with wait_s) when the PIN stopped it. */
async function withParentPin(write, refusalOf, message) {
  let ok = await write(parentPinHeaders());
  let r = ok ? null : refusalOf();
  if (r && r.pin === 'wrong') forgetParentPin();
  if (r && (r.pin === 'required' || r.pin === 'wrong')) {
    const pin = await askParentPin(r.pin === 'wrong'
      ? 'That PIN didn’t match. Try again.' : message);
    if (!pin) return { ok: false, why: 'cancelled' };
    ok = await write({ 'X-Parent-Pin': pin });
    r = ok ? null : refusalOf();
    if (r && r.pin === 'wrong') { forgetParentPin(); return { ok: false, why: 'wrong' }; }
  }
  if (r && r.pin === 'locked') return { ok: false, why: 'locked', wait_s: r.wait_s };
  if (r && r.pin === 'key_missing') return { ok: false, why: 'key_missing' };
  return { ok, why: ok ? '' : 'failed' };
}

/* j() for a write that may need the parent PIN: asks once and retries.
   Throws like j() does; a cancelled or locked PIN throws a plain message. */
async function jParent(url, opts, message) {
  let lastErr = null;
  let result = null;
  const write = async (headers) => {
    try {
      result = await j(url, { ...opts, headers: { ...((opts && opts.headers) || {}), ...(headers || {}) } });
      lastErr = null;
      return true;
    } catch (e) { lastErr = e; return false; }
  };
  const res = await withParentPin(write, () => pinRefusal(lastErr), message);
  if (res.ok) return result;
  if (res.why === 'locked') throw new Error(pinLockMessage(res.wait_s));
  if (res.why === 'wrong') throw new Error('That PIN didn’t match. Nothing was changed.');
  if (res.why === 'cancelled') throw new Error('Not saved. That change needs a parent.');
  if (res.why === 'key_missing') throw new Error(PIN_KEY_MISSING);
  throw lastErr || new Error('Couldn’t save. Check the hub and try again.');
}

/* A small "+30¢" that floats up from a row that just earned it. */
function floatMoney(id) {
  const row = document.querySelector(`.chore-row[data-chore="${id}"]`);
  const tag = row && row.querySelector('.chore-money:not(.chore-goal)');
  if (!tag) return;
  const f = document.createElement('span');
  f.className = 'money-float num';
  f.textContent = tag.textContent;
  row.appendChild(f);
  setTimeout(() => f.remove(), 1100);
}

async function toggleChore(id, done, rowDay) {
  // attemptToggle (common.js) returns false if the write failed. Surface it
  // with a toast instead of swallowing: under a PERSISTENT write failure (full
  // disk / read-only SD card on a kiosk) the poll() below re-renders the chore
  // as undone, so a silent catch makes the tap look like it did nothing.
  // `rowDay` is the day the tapped row was drawn for (its data-date); the
  // server credits that day, not whatever its clock says by the time the tap
  // arrives. Falls back to data_date for a row drawn without one.
  const shown = rowDay || data_date;
  // The All chores overlay isn't repainted when a poll carries data_date past
  // midnight, so its rows can still show a day that has ended. A write there
  // would be refused (or land on a day nobody is looking at): repaint the
  // view as it now stands and say why, instead of writing.
  if (rowDay && data_date && rowDay !== data_date) {
    showToast(choreToggleMessage('', true));
    if (openView === 'chores') renderChoresFull(choreState.day === data_date && hubData ? hubData.people : null);
    else if (hubData) renderPeople(hubData);
    return;
  }
  // With the chore wallet on, an older day needs the parent PIN: the
  // server refuses, we ask once and retry (withParentPin).
  const res = await withParentPin(
    (headers) => attemptToggle(id, done, shown || undefined, headers || undefined),
    () => attemptToggle.lastPin,
    'Changing an older day needs a parent.');
  const ok = res.ok;
  if (ok && !done) floatMoney(id);
  await poll();
  // A refused tap on a day that has since rolled over will never succeed on
  // retry, so don't tell anyone to tap again: say the day has ended.
  if (res.why === 'locked') showToast(pinLockMessage(res.wait_s));
  else if (res.why === 'cancelled') showToast('Not changed. That day needs a parent.');
  else if (res.why === 'wrong') showToast('That PIN didn’t match. Nothing was changed.');
  else if (res.why === 'key_missing') showToast(PIN_KEY_MISSING);
  else if (!ok) {
    showToast(choreToggleMessage(attemptToggle.lastError,
      Boolean(shown && data_date && data_date !== shown)));
  }
  // keep the full-screen chores view in step when it's open on today
  if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
}

/* A child's answer to "a shield saved your streak": keep, give it back, or
   undo a give-back. One write per card at a time (a double tap would send
   give_back then a stale second answer). A refusal says why in a toast and
   the poll repaints the card as it really stands. */
const shieldWrites = new Set();
async function shieldChoice(pidIn, day, choice) {
  const pid = String(pidIn);   // 3 and '3' are the same card
  if (shieldWrites.has(pid)) return;
  shieldWrites.add(pid);
  try {
    await j(`/api/rewards/shield/${encodeURIComponent(pid)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day, choice }),
    });
  } catch (e) {
    showToast(shieldChoiceMessage(e));
  } finally {
    shieldWrites.delete(pid);
  }
  await poll();
  if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
}

/* ----------------------------------------------- chore editor (add / edit) */

/* The shared chore form (common.js buildChoreForm), opened from the all-chores
   overlay's edit mode. It needs the FLAT people list (with active flags) and,
   to edit, the FULL chore record — neither of which the wall's /api/hub payload
   carries (its chore rows are just {id,title,icon,done,rot}; its people are
   nested under .person). So the editor pulls /api/admin/state, the flat+full
   source that feeds buildChoreForm/choreToModel. */

function closeChoreEditor() {
  document.getElementById('chore-modal').classList.add('hidden');
  dialogClosed('chore-modal');
  document.getElementById('chore-editor').innerHTML = '';   // drop the old form
}

/* After a successful create/patch: close the editor, re-fetch (poll refreshes
   hubData), and repaint the chores view — staying in edit mode so the user can
   keep going. */
async function refreshChoresAfterEdit() {
  closeChoreEditor();
  // the "No one to do these" list reads the cached chore records: refetch so
  // a just-reassigned chore leaves it
  choreAdminPeople = null;
  choreAdminChores = null;
  await poll();
  if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
}

/* POST/PATCH the chore via the shared j() helper. On failure the editor stays
   OPEN (input isn't lost) and the reason surfaces as a toast — same
   detect-don't-swallow contract as toggleChore. "Each of them" hands over an
   ARRAY of bodies (one chore per person), posted one after another; if one
   fails part way, the toast names who was saved and who wasn't, and the
   editor stays open on just the people still to save, so Save again can't
   duplicate the saved ones. */
async function submitChore(url, method, body, form, people) {
  const bodies = Array.isArray(body) ? body : [body];
  const savedFor = [];
  try {
    for (const b of bodies) {
      // jParent: with the chore wallet on, turning a house chore into a
      // personal goal (or back) needs the parent PIN
      await jParent(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(b),
      }, 'Changing whether a chore earns money needs a parent.');
      savedFor.push(b.fixed_person_id);
    }
  } catch (e) {
    const why = e.message || 'Couldn’t save the chore. Check the hub and try again.';
    if (!savedFor.length) { showToast(why); return; }
    // Some saved, some not: say who is missing, keep the editor open on just
    // them (a second Save can't duplicate the saved ones), and refresh the
    // chores page behind it so the saved ones show.
    const nameOf = (id) => ((people || []).find((p) => p.id === id) || {}).name || 'someone';
    const missing = bodies.map((b) => b.fixed_person_id).filter((id) => !savedFor.includes(id));
    showToast(`Saved for ${listPhrase(savedFor.map(nameOf))}. Not saved for ${listPhrase(missing.map(nameOf))}: ${why}`);
    if (form && form.keepOnlyEach) form.keepOnlyEach(missing);
    choreAdminPeople = null;
    choreAdminChores = null;
    await poll();
    if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
    return;
  }
  await refreshChoresAfterEdit();
}

/* The chore form's live "Coming up" strip: who does it on the next few days,
   for a draft that isn't saved yet (POST /api/admin/chores/preview). */
function previewChore(body) {
  return j('/api/admin/chores/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function openChoreEditor(seed) {
  // data-add-chore/data-edit-chore only render inside the chores overlay's
  // edit mode, so openView is always truthy ('chores') here. Remember it: if
  // the idle timer or a home tap runs closeAllOverlays() while this fetch is
  // in flight, openView goes back to null, and this must NOT reopen a modal
  // over a wall the user (or the idle return) already left: same stale-async
  // guard as ensurePeopleThenRerender below.
  const view = openView;
  let state;
  try {
    state = await j('/api/admin/state');   // {people (flat, active flags), chores (full records)}
  } catch (e) {
    showToast('Couldn’t open the editor — check the hub and try again.');
    return;
  }
  if (openView !== view) return;   // overlay closed/switched while this was in flight
  const host = document.getElementById('chore-editor');
  let model;
  let label;
  let onsubmit;
  if (seed.mode === 'edit') {
    const ch = state.chores.find((x) => x.id === seed.choreId);
    if (!ch) { showToast('That chore is no longer here — refreshing.'); refreshChoresAfterEdit(); return; }
    model = choreToModel(ch);
    label = 'Save changes';
    onsubmit = (body) => submitChore(`/api/admin/chores/${ch.id}`, 'PATCH', body);
  } else {
    // add: seed the person picker to the card's person (preselected); the
    // "+ New chore" button carries no person, so nobody is picked yet
    model = { ...freshChoreModel(), fixed_person_id: seed.personId == null ? null : seed.personId };
    label = 'Add chore';
    onsubmit = (body, form) => submitChore('/api/admin/chores', 'POST', body, form, state.people);
  }
  // `form` is the built form's handle, set just below; submit only runs on a
  // tap, long after it is assigned
  let form = null;
  const send = onsubmit;
  form = buildChoreForm(host, model, label, (body) => send(body, form), state.people, {
    preview: previewChore,
    choreId: seed.mode === 'edit' ? seed.choreId : null,
    allowEach: seed.mode !== 'edit',
  });
  document.getElementById('chore-modal').classList.remove('hidden');
  dialogOpened('chore-modal', document.getElementById('chore-card').querySelector('.chore-close'));
  armIdle();   // keep the overlay alive while the editor is up
}

/* ------------------------------------------- people editor (add / edit) */

/* After a people mutation: drop the cached admin people so the next render
   re-fetches, poll() to refresh the wall's person cards (a rename/recolor/
   activate shows there too), and repaint the chores view staying in edit. */
async function refreshPeopleAdmin() {
  choreAdminPeople = null;
  choreAdminChores = null;
  choreAdminAway = null;
  awayOpenFor = null;
  await poll();
  if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
}

/* ------------------------------------------------------ away controls */

/* Open (or fail) an away period for `pid`, reading the optional backup/start
   fields straight out of the DOM (the sub-form is plain HTML, not a tracked
   model, the same as the rest of peopleAdminHtml). Reads through
   #chores-full so it works whether the row lives in a real document or the
   fake-DOM test harness (both give that host a real querySelector). */
async function submitAwayOpen(pid) {
  const host = document.getElementById('chores-full');
  const backupEl = host && host.querySelector(`[data-paway-backup="${pid}"]`);
  const startEl = host && host.querySelector(`[data-paway-start="${pid}"]`);
  const body = { person_id: pid };
  if (backupEl && backupEl.value) body.backup_person_id = Number(backupEl.value);
  if (startEl && startEl.value) body.start_date = startEl.value;
  try {
    await j('/api/admin/away', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    showToast(e.message || 'Couldn’t start away — check the hub and try again.');
    return;
  }
  await refreshPeopleAdmin();
}

/* Close an open away period ("I'm back") — no body needed; the server ends it
   as of yesterday by default, or removes it outright when it started today
   (it never took effect). */
async function submitAwayBack(periodId) {
  try {
    await j(`/api/admin/away/${periodId}/back`, { method: 'POST' });
  } catch (e) {
    showToast(e.message || 'Couldn’t mark them back — check the hub and try again.');
    return;
  }
  await refreshPeopleAdmin();
}

/* ------------------------------------------------------- trip controls */

/* Open the trip sheet: a new trip (everyone ticked, leaving today), or an
   existing one by its period ids (as drawn on the banner). */
function openTripEditor(ids) {
  let people = tripPeople();
  let model;
  if (ids) {
    if (hubData && hubData.trips_ok === false) {
      showToast('The hub couldn’t read its trips just now. Try again in a moment.');
      return;
    }
    const want = ids.join(',');
    const t = ((hubData && hubData.trips) || []).find((x) => x.ids.join(',') === want);
    if (!t) { showToast('That trip changed. Refreshing.'); refreshPeopleAdmin(); return; }
    people = tripPeopleWith(people, t);
    model = {
      going: new Set(t.person_ids.map(Number)),
      start: t.start_date, back: tripBackDay(t.end_date),
      backup: t.backup_mixed ? 'keep' : (t.backup_person_id || ''),
      mixed: !!t.backup_mixed, ids: t.ids.slice(),
    };
  } else {
    // Everyone starts ticked except anyone already away on a running trip:
    // ticking them would only earn a "already away then" refusal on save.
    const awayNow = new Set(((hubData && hubData.trips) || [])
      .filter((t) => t.state === 'now').flatMap((t) => t.person_ids.map(Number)));
    model = {
      going: new Set(people.map((p) => p.id).filter((id) => !awayNow.has(id))),
      start: data_date || todayISO(), back: '', backup: '', mixed: false, ids: [],
    };
  }
  buildTripForm(document.getElementById('chore-editor'), model, people, submitTrip);
  document.getElementById('chore-modal').classList.remove('hidden');
  dialogOpened('chore-modal', document.getElementById('chore-card').querySelector('.chore-close'));
  armIdle();
}

/* Save the sheet. On failure the sheet stays open with the reason inline.
   With no answer at all (a timeout or a dropped connection) the save may
   still have landed, so say that plainly and refresh the card behind the
   sheet rather than invite a second save that would be refused. */
async function submitTrip(body, errEl) {
  try {
    await j('/api/trip', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    const msg = e.status ? e.message
      : 'The hub didn’t answer, so this may or may not have saved. Check the Chores card before trying again.';
    if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
    if (!e.status) await poll();
    return;
  }
  closeChoreEditor();
  await refreshPeopleAdmin();
}

/* Back early (a running trip) or cancel (a planned one): the server ends
   each period the right way for its dates. */
async function endTrip(ids) {
  try {
    await j('/api/trip/end', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  } catch (e) {
    showToast(e.message || 'Couldn’t end the trip. Check the hub and try again.');
    return;
  }
  await refreshPeopleAdmin();
}

/* "6,7,8" -> [6, 7, 8] */
function tripIds(attr) {
  return String(attr || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

/* POST/PATCH a person via the shared person form. On failure the editor stays
   OPEN and the reason renders inline (same contract as the chore editor). */
async function submitPerson(url, method, body, errEl) {
  try {
    await j(url, {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (errEl) { errEl.textContent = e.message; errEl.classList.remove('hidden'); }
    return;
  }
  closeChoreEditor();          // reuses the chore-modal shell
  await refreshPeopleAdmin();
}

/* Open the shared person form in the chore-modal shell. Edit reads the cached
   admin people (loaded when edit mode opened); add starts from a fresh model. */
function openPersonEditor(seed) {
  const host = document.getElementById('chore-editor');
  let model;
  let label;
  let onsubmit;
  let opts;
  if (seed.mode === 'edit') {
    const p = (choreAdminPeople || []).find((x) => x.id === seed.personId);
    if (!p) { showToast('That person is no longer here — refreshing.'); refreshPeopleAdmin(); return; }
    model = { name: p.name, color: p.color };
    label = 'Save';
    onsubmit = (body, errEl) => submitPerson(`/api/admin/people/${p.id}`, 'PATCH', body, errEl);
    // The iCloud-list picker: mirroring only actually flows when two-way sync is
    // on (readonly === false); the picker still maps the list otherwise, with a
    // note. onListChange PATCHes live and resolves false on failure so the form
    // reverts the selection instead of showing a mapping that didn't save.
    const integ = caldavIntegration();
    opts = {
      edit: true,
      reminderLists: choreAdminReminderLists,
      reminderListId: p.reminder_list_id || '',
      listGone: !!p.list_gone,
      twoWay: !!(integ && integ.readonly === false),
      onListChange: async (value) => {
        try {
          await j(`/api/admin/people/${p.id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reminderListBody(value)),
          });
        } catch (e) {
          showToast(e.message || 'Couldn’t update the list — check the hub and try again.');
          return false;
        }
        p.reminder_list_id = value || null;   // keep the admin cache in step (badge + re-open)
        p.list_gone = false;                  // the PATCH only takes a list iCloud has
        if (openView === 'chores') renderChoresFull(hubData ? hubData.people : null);
        return true;
      },
    };
  } else {
    model = freshPersonModel();
    label = 'Add person';
    onsubmit = (body, errEl) => submitPerson('/api/admin/people', 'POST', body, errEl);
  }
  buildPersonForm(host, model, label, onsubmit, opts);
  document.getElementById('chore-modal').classList.remove('hidden');
  dialogOpened('chore-modal', document.getElementById('chore-card').querySelector('.chore-close'));
  armIdle();
}

/* Deactivate / reactivate a person (the reversible alternative to delete). */
async function togglePersonActive(pid) {
  const p = (choreAdminPeople || []).find((x) => x.id === pid);
  if (!p) {
    // the cache was dropped between render and tap (a concurrent refresh) —
    // give feedback and refresh rather than swallowing the tap
    showToast('That person is no longer here — refreshing.');
    refreshPeopleAdmin();
    return;
  }
  try {
    await j(`/api/admin/people/${pid}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: p.active ? 0 : 1 }),
    });
  } catch (e) {
    showToast(e.message || 'Couldn’t update — check the hub and try again.');
    return;
  }
  await refreshPeopleAdmin();
}

/* ------------------------------------------------ delete (custom confirm) */

/* A custom confirm — NOT window.confirm, which kiosks block and which looks
   wrong on the wall. It layers above the chores overlay (like the editor) and
   names the target. Cancel dismisses with no write; Delete fires the DELETE.
   Shared by chore delete and person hard-delete: `pendingDelete.kind` picks
   which endpoint + refresh confirmDelete runs. */
let pendingDelete = null;   // { kind: 'chore' | 'person', id }

/* The wall's /api/hub payload carries each chore's title (nested under a
   person), so the confirm can name the chore without another fetch. */
function choreTitleById(cid) {
  for (const p of (hubData ? hubData.people : [])) {
    const ch = (p.chores || []).find((c) => Number(c.id) === Number(cid));
    if (ch) return ch.title;
  }
  return '';
}

function openDeleteConfirm(cid) {
  pendingDelete = { kind: 'chore', id: cid };
  const title = choreTitleById(cid);
  document.getElementById('confirm-msg').textContent =
    title ? `Delete “${title}”?` : 'Delete this chore?';
  document.getElementById('confirm-sub').textContent =
    'It stays on past days; it’s removed from today on.';
  document.getElementById('confirm-modal').classList.remove('hidden');
  dialogOpened('confirm-modal', document.getElementById('confirm-card').querySelector('[data-confirm-cancel]'));
  armIdle();
}

/* Person hard-delete confirm — a distinct, blunter warning than chore delete:
   the person is removed for good (deactivate is the reversible option). */
function openPersonDeleteConfirm(pid) {
  const p = (choreAdminPeople || []).find((x) => x.id === pid);
  pendingDelete = { kind: 'person', id: pid };
  document.getElementById('confirm-msg').textContent =
    p ? `Delete ${p.name}?` : 'Delete this person?';
  document.getElementById('confirm-sub').textContent =
    'Removed for good. Past days keep their record. To pause instead, use Deactivate.';
  document.getElementById('confirm-modal').classList.remove('hidden');
  dialogOpened('confirm-modal', document.getElementById('confirm-card').querySelector('[data-confirm-cancel]'));
  armIdle();
}

function closeDeleteConfirm() {
  pendingDelete = null;
  document.getElementById('confirm-modal').classList.add('hidden');
  dialogClosed('confirm-modal');
}

/* Confirmed: DELETE the chore or person, then refresh staying in edit mode. On
   failure the reason surfaces as a toast and nothing is removed —
   detect-don't-swallow, like submitChore/toggleChore. */
async function confirmDelete() {
  const target = pendingDelete;
  if (!target) return;
  closeDeleteConfirm();
  const url = target.kind === 'person'
    ? `/api/admin/people/${target.id}` : `/api/admin/chores/${target.id}`;
  try {
    await j(url, { method: 'DELETE' });
  } catch (e) {
    showToast(e.message || 'Couldn’t delete — check the hub and try again.');
    return;
  }
  if (target.kind === 'person') await refreshPeopleAdmin();
  else await refreshChoresAfterEdit();
}

/* --------------------------------------------------------------- wiring */

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.tab-btn');
  if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
  if (e.target.closest('#streak-moment')) { closeMoment(true); return; }
  if (e.target.closest('#year-review')) { tapYear(e); return; }
  if (e.target.closest('[data-year-open]')) { openYear(); return; }
  const foldBtn = e.target.closest('[data-fold]');
  if (foldBtn) { toggleFold(foldBtn.dataset.fold); return; }
  const nowBtn = e.target.closest('[data-now]');
  if (nowBtn) { nowGo(nowBtn); return; }
  const badge = e.target.closest('[data-badges]');
  if (badge) { showToast(badge.dataset.badges); return; }
  const again = e.target.closest('[data-moment]');
  if (again) { replayMoment(again.dataset.moment); return; }
  // parent PIN prompt (above everything): Cancel or a backdrop tap answers null
  if (e.target.closest('[data-pin-cancel]')
      || (e.target.closest('.pin-modal') && !e.target.closest('.pin-card'))) {
    closePinPrompt(null); return;
  }
  if (e.target.closest('[data-pin-ok]')) {
    closePinPrompt(document.getElementById('pin-input').value.trim()); return;
  }
  // delete confirm (above everything): Cancel or a backdrop tap dismisses it
  // with NO write; Delete fires the DELETE. Checked before the editor so its
  // own backdrop logic can't run against this modal.
  if (e.target.closest('[data-confirm-cancel]')
      || (e.target.closest('.confirm-modal') && !e.target.closest('.confirm-card'))) {
    closeDeleteConfirm(); return;
  }
  if (e.target.closest('[data-confirm-del]')) { confirmDelete(); return; }
  // chore editor (above the overlay): ✕ or a backdrop tap dismisses it
  if (e.target.closest('.chore-close')
      || (e.target.closest('.chore-modal') && !e.target.closest('.chore-card'))) {
    closeChoreEditor(); return;
  }
  // event detail card first: close controls, then any tapped event row/chip
  if (e.target.closest('.ev-close') || e.target.closest('[data-wallet-cancel]')
      || (e.target.closest('.ev-modal') && !e.target.closest('.ev-card'))) {
    closeEventDetail(); return;
  }
  const wPaid = e.target.closest('[data-wallet-paid]');
  if (wPaid) { if (!wPaid.disabled) walletPaid(wPaid); return; }
  // a card's wallet amount: "Pay <name>" (before the card's own tap-through)
  const wPay = e.target.closest('[data-wallet-pay]');
  if (wPay) { openWalletPay(wPay.dataset.walletPay); return; }
  // trips: the ✈ Trip button (wall header, chores overlay, people admin), the
  // banner's Back early / Cancel trip and Edit. Before the generic .expand
  // handler, since the wall's Trip button wears .expand for its look.
  if (e.target.closest('[data-trip-open]')) { openTripEditor(null); return; }
  const tripEnd = e.target.closest('[data-trip-end]');
  if (tripEnd) { endTrip(tripIds(tripEnd.dataset.tripEnd)); return; }
  const tripEdit = e.target.closest('[data-trip-edit]');
  if (tripEdit) { openTripEditor(tripIds(tripEdit.dataset.tripEdit)); return; }
  const evRow = e.target.closest('[data-eid]');
  if (evRow) { openEventDetail(evRow.dataset.eid); return; }
  // full-calendar controls
  const nav = e.target.closest('[data-calnav]');
  if (nav) { calNav(nav.dataset.calnav); return; }
  const viewBtn = e.target.closest('[data-calview]');
  if (viewBtn) { calState.mode = viewBtn.dataset.calview; renderCalFull(); return; }
  if (e.target.closest('[data-calback]')) { calState.mode = 'month'; renderCalFull(); return; }
  const mgDay = e.target.closest('.mg-day') || e.target.closest('.mg-more');   // the "+N more" chip opens its day too
  if (mgDay) {
    calState.mode = 'day'; calState.day = mgDay.dataset.date;
    renderCalFull(); return;
  }
  // chores edit toggle (today only) — flips edit mode, then repaints today
  const chedit = e.target.closest('[data-chedit]');
  if (chedit) {
    choreState.editing = !choreState.editing;
    renderChoresFull(hubData ? hubData.people : null);
    return;
  }
  // chores day browser nav
  const chnav = e.target.closest('[data-chnav]');
  if (chnav) {
    const dir = chnav.dataset.chnav;
    choreState.day = dir === 'today' ? data_date
      : addDays(choreState.day, dir === 'next' ? 1 : -1);
    // Edit mode is today-only; never carry it off today. Clearing it (rather
    // than just suppressing the render) means returning to today lands in
    // check-off mode, not silently back beside the save controls.
    if (choreState.day !== data_date) choreState.editing = false;
    renderChoresFull(choreState.day === data_date && hubData ? hubData.people : null);
    return;
  }
  // edit mode: "+ Add chore" opens the editor seeded to that person; a chore
  // row opens it seeded from that chore. Both carry .chore-row, so these must
  // come BEFORE the check-off branch below.
  const addChore = e.target.closest('[data-add-chore]');
  if (addChore) {
    const pid = addChore.dataset.addChore;
    openChoreEditor({ mode: 'add', personId: pid === '' || pid == null ? null : Number(pid) });
    return;
  }
  // delete sits INSIDE the data-edit-chore row, so it MUST be checked first —
  // otherwise the same tap would also fall through and open the editor.
  const delChore = e.target.closest('[data-del-chore]');
  if (delChore) {
    openDeleteConfirm(Number(delChore.dataset.delChore));
    return;
  }
  const editChore = e.target.closest('[data-edit-chore]');
  if (editChore) {
    openChoreEditor({ mode: 'edit', choreId: Number(editChore.dataset.editChore) });
    return;
  }
  // inline people admin (edit mode): add / edit / deactivate / hard-delete. The
  // delete confirm dispatches by kind (see confirmDelete).
  if (e.target.closest('[data-padd]')) { openPersonEditor({ mode: 'add' }); return; }
  const pedit = e.target.closest('[data-pedit]');
  if (pedit) { openPersonEditor({ mode: 'edit', personId: Number(pedit.dataset.pedit) }); return; }
  const ptoggle = e.target.closest('[data-ptoggle]');
  if (ptoggle) { togglePersonActive(Number(ptoggle.dataset.ptoggle)); return; }
  const pdel = e.target.closest('[data-pdel]');
  if (pdel) { openPersonDeleteConfirm(Number(pdel.dataset.pdel)); return; }
  // away controls: "I'm back" (closes an open period), the
  // per-person "Going away" sub-form's Confirm, then the toggle that opens it
  const pback = e.target.closest('[data-pback]');
  if (pback) { submitAwayBack(Number(pback.dataset.pback)); return; }
  const pawaySubmit = e.target.closest('[data-paway-submit]');
  if (pawaySubmit) { submitAwayOpen(Number(pawaySubmit.dataset.pawaySubmit)); return; }
  const paway = e.target.closest('[data-paway]');
  if (paway) {
    const pid = Number(paway.dataset.paway);
    awayOpenFor = awayOpenFor === pid ? null : pid;   // toggle the sub-form
    renderChoresFull(hubData ? hubData.people : null);
    return;
  }
  // to-dos: action buttons first, then check-off rows, then the add controls
  // the grip is driven by pointer events (onTodoGripUp opens the controls on
  // a tap); its click must not fall through to anything below
  const tgrip = e.target.closest('[data-todo-grip]');
  if (tgrip) {
    // Enter/Space on a focused grip (a click with no pointer: detail 0)
    if (e.detail === 0) {
      const id = Number(tgrip.dataset.todoGrip);
      todoState.openId = todoState.openId === id ? null : id;
      renderTodosPaint();
    }
    return;
  }
  const tren = e.target.closest('[data-todo-rename]');
  if (tren) { renameTodo(tren.dataset.todoRename); return; }
  const tmove = e.target.closest('[data-todo-move]');
  if (tmove) { moveTodo(tmove.dataset.tid, tmove.dataset.todoMove); return; }
  const tdel = e.target.closest('[data-todo-del]');
  if (tdel) { deleteTodo(tdel.dataset.todoDel); return; }
  const trestore = e.target.closest('[data-todo-restore]');
  if (trestore) { toggleTodo(trestore.dataset.todoRestore, true); return; }
  const topen = e.target.closest('[data-todo-open]');
  if (topen) {
    const id = Number(topen.dataset.todoOpen);
    todoState.openId = todoState.openId === id ? null : id;
    renderTodosPaint();
    return;
  }
  const trow = e.target.closest('[data-todo]');
  if (trow) {
    toggleTodo(trow.dataset.todo,
      !!trow.closest('.todo-row.done, .todo-row-full.done'));
    return;
  }
  const tseg = e.target.closest('[data-todo-bucket]');
  if (tseg) { todoState.addBucket = tseg.dataset.todoBucket; renderTodosPaint(); return; }
  // iCloud reminders (two-way): delete + open-actions before the check row, same
  // ordering rule as the to-dos above. Read-only rows carry no data-reminder, so
  // they fall through to nothing — look, don't touch.
  const remdel = e.target.closest('[data-reminder-del]');
  if (remdel) { deleteReminder(remdel.dataset.reminderDel); return; }
  const remopen = e.target.closest('[data-reminder-open]');
  if (remopen) {
    const id = remopen.dataset.reminderOpen;
    todoState.openId = String(todoState.openId) === id ? null : id;
    renderTodosPaint();
    return;
  }
  const remrow = e.target.closest('[data-reminder]');
  if (remrow) {
    if (reminderWrites.has(remrow.dataset.reminder)) return;   // its write is still out
    // Optimistic: flip the row now so the wall feels instant; the write +
    // refresh below reconciles (a completed reminder then drops off the list).
    const rowEl = remrow.closest('.todo-row-full') || remrow.closest('.todo-row') || remrow;
    const wasDone = rowEl.classList.contains('done');
    rowEl.classList.toggle('done', !wasDone);
    toggleReminder(remrow.dataset.reminder, !wasDone);
    return;
  }
  const shieldBtn = e.target.closest('[data-shield-choice]');
  if (shieldBtn) {
    const d = shieldBtn.dataset;
    shieldChoice(d.shieldPid, d.shieldDay, d.shieldChoice);
    return;
  }
  // home surfaces (readonly rows carry no data-chore — look, don't touch)
  const chore = e.target.closest('.chore-row');
  if (chore && chore.dataset.chore) {
    toggleChore(chore.dataset.chore, chore.classList.contains('done'), chore.dataset.date);
    return;
  }
  if (chore) return;
  // The wall To-Do card's "+N more" tap-through opens the full list, same as
  // the header's Full-list expand — it just carries its own compact styling.
  const tmore = e.target.closest('.todo-more');
  if (tmore) { openOverlay(tmore.dataset.overlay); return; }
  if (e.target.closest('.cal-more')) { calMoreTap(); return; }
  const expand = e.target.closest('.expand');
  if (expand) { openOverlay(expand.dataset.overlay); return; }
  const tile = e.target.closest('.tile');
  if (tile) { openOverlay(tile.dataset.overlay); return; }
  const head = e.target.closest('.person-head');
  if (head) { openOverlay('chores'); return; }
  const day = e.target.closest('.cal-day');
  if (day && !openView) { openOverlay('calendar'); return; }
  if (e.target.closest('#overlay-home')) { closeAllOverlays(); }
});
// Any touch restarts the idle countdown while something is open (armIdle is a
// no-op on the bare wall), popover and home-feed event card included.
['pointerdown', 'touchstart', 'keydown'].forEach((evt) =>
  document.addEventListener(evt, () => { noteInteraction(); armIdle(); soonPlayMoment(); }, { passive: true }));
// back to a phone tab left open since before the milestone
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') soonPlayMoment(); });

/* Keyboard access: the calendar's event rows, month day cells and "+N more"
   chips are focusable <div>/<span>s (role="button"), not real buttons, so the
   browser gives them no Enter/Space activation of its own. Route both keys
   through click(), which bubbles into the delegated click handler above, so a
   key press does exactly what a tap does. Real buttons are left alone (the
   browser already clicks them; a second click would double-activate). Timing
   matches a native button: Enter on keydown, Space on keyup. Clicking on the
   Space keydown moved focus onto the new card's close button before the
   keyup, and Firefox (the wall) clicks a focused button on a Space keyup, so
   the card could close the instant it opened. */
const KEY_ACTIVATE_SEL = '[data-eid], .mg-day, .mg-more';
const keyActivatable = (t) => !!t && t.tagName !== 'BUTTON'
  && typeof t.matches === 'function' && t.matches(KEY_ACTIVATE_SEL);
let spaceDownOn = null;   // the element a Space press started on
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (!keyActivatable(e.target)) return;
  e.preventDefault();   // Space would otherwise scroll the page
  if (e.key === 'Enter') e.target.click();
  else spaceDownOn = e.target;
});
document.addEventListener('keyup', (e) => {
  if (e.key !== ' ') return;
  const t = spaceDownOn;
  spaceDownOn = null;
  if (t && t === e.target && keyActivatable(t)) { e.preventDefault(); t.click(); }
});
document.addEventListener('submit', (e) => {
  if (e.target && e.target.id === 'todo-add-form') {
    e.preventDefault();
    // One add form id, two backends: dispatch by the source the view is showing.
    if (todoState.source === 'icloud') addReminder(); else addTodo();
  }
});

/* ------------------- persisted display controls (Task 5) ------------------ */
// applyHouseTheme stamps the server's house default on a device that has made
// NO local choice yet. It deliberately does NOT persist (the stamp-only
// appliers from theme.js): localStorage is the per-device override, and writing
// the house value there would freeze the device against a later house-default
// change. Only a user's own tap (the setters below) persists.
function applyHouseTheme(theme) {
  if (!theme || typeof theme !== 'object') return;
  try { window.FH_THEME = theme; } catch (e) { /* reference only */ }
  // theme.js keeps a copy for the next load's first paint (no grey flash
  // before this poll lands); it swallows its own storage errors
  if (typeof rememberHouseTheme === 'function') rememberHouseTheme(theme);
  const noOverride = (k) => {
    try { return localStorage.getItem(k) === null; } catch (e) { return true; }
  };
  if (theme.mode && noOverride('fh.theme')) stampTheme(theme.mode);
  if (theme.accent && noOverride('fh.accent')) stampAccent(theme.accent);
  if (theme.columns && noOverride('fh.cols')) stampColumns(theme.columns);
  // layout + idle-return are per-device prefs that also accept a house default,
  // same fresh-device-only semantics as the three above (server sends them only
  // when configured, so these no-op on a default install).
  if (theme.layout && noOverride('fh.layout')) stampLayout(theme.layout);
  if (theme.idleReturn && noOverride('fh.idleReturn')) stampIdleReturn(theme.idleReturn);
  // seasonal looks on/off: same fresh-device-only house default. "Fresh" also
  // means nobody chose this session: on a kiosk where storage refuses writes
  // the key stays empty, and the next poll would undo a tap.
  const seasonChosen = typeof seasonChoiceMade === 'function' && seasonChoiceMade();
  if (theme.season && noOverride('fh.season') && !seasonChosen && typeof stampSeason === 'function') stampSeason(theme.season);
  reflectThemeControls();
}

// Mirror the live <html> data-* state onto every Display control on the page:
// the quick gear popover's AND (when open) the full Settings overlay's own
// copy, so the two surfaces can never show a stale/conflicting selection.
// Scoped to .theme-ctl containers (both surfaces wrap their Theme/Accent/
// Columns controls in one), not a bare document-wide attribute query: a
// future unrelated element that happened to carry data-theme-set/-c/
// -cols-set for some other purpose would otherwise silently wire into this.
function reflectThemeControls() {
  const el = document.documentElement;
  const mode = el.getAttribute('data-theme');
  const accent = el.getAttribute('data-accent');
  const cols = el.getAttribute('data-cols');
  const layout = el.getAttribute('data-layout');
  // default ON: an unstamped attribute reflects as 'on', never a blank control
  const idle = el.getAttribute('data-idle-return') === 'off' ? 'off' : 'on';
  // default OFF: an unstamped season reflects as 'off', like theme.js's default
  const season = el.getAttribute('data-season') === 'on' ? 'on' : 'off';
  // A pinned look paints every day; otherwise each season's chosen look paints
  // while its season is on the calendar. The tiles mark whichever applies.
  const pin = typeof pinnedLook === 'function' ? pinnedLook() : null;
  const picked = new Set(pin ? [pin] : seasonList().map((s) => pickedLook(s.id)));
  // The Settings mode switch: Off, Calendar (follow the dates) or Pick one.
  const mode3 = season !== 'on' ? 'off' : (pin ? 'pick' : 'calendar');
  // Calendar on but nothing in season: say when the next one starts, or the
  // switch looks broken (On, and nothing changes).
  const upcoming = mode3 === 'calendar' && typeof activeSeason === 'function' && !activeSeason()
    && typeof nextSeason === 'function' ? nextSeason() : null;
  const pinName = pin ? lookName(pin) : '';
  document.querySelectorAll('.season-idle-note').forEach((n) => {
    const text = upcoming
      ? `Nothing is in season today. ${upcoming.name} starts ${seasonWindowText(upcoming).split(' to ')[0]}.`
      : (mode3 === 'pick' && pinName ? `Showing ${pinName} every day.` : '');
    n.hidden = !text;
    n.textContent = text;
  });
  document.querySelectorAll('.theme-ctl').forEach((ctl) => {
    ctl.querySelectorAll('[data-season-set]').forEach((b) =>
      b.classList.toggle('on', b.dataset.seasonSet === season));
    ctl.querySelectorAll('[data-season-mode]').forEach((b) =>
      b.classList.toggle('on', b.dataset.seasonMode === mode3));
    // .on marks the look(s) that would paint (the CSS softens it while
    // seasons are off); aria-pressed only claims "pressed" while seasons are on
    ctl.querySelectorAll('[data-look-pick]').forEach((b) => {
      const on = picked.has(b.dataset.lookPick);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on && season === 'on' ? 'true' : 'false');
    });
    // a folded season's heading names the look it uses, so it reads closed
    ctl.querySelectorAll('[data-look-season-picked]').forEach((n) => {
      const s = seasonList().find((x) => x.id === n.dataset.lookSeasonPicked);
      const id = s && s.looks.find((l) => picked.has(l.id));
      n.textContent = id ? id.name : '';
    });
    ctl.querySelectorAll('[data-theme-set]').forEach((b) =>
      b.classList.toggle('on', b.dataset.themeSet === mode));
    ctl.querySelectorAll('[data-c]').forEach((b) =>
      b.classList.toggle('on', b.dataset.c === accent));
    ctl.querySelectorAll('[data-cols-set]').forEach((b) =>
      b.classList.toggle('on', b.dataset.colsSet === cols));
    // Layout marks the active choice (auto/desktop) — the control reflects what
    // the operator picked (data-layout on <html>, stamped by theme.js).
    ctl.querySelectorAll('[data-layout-set]').forEach((b) =>
      b.classList.toggle('on', b.dataset.layoutSet === layout));
    // Auto-return On/Off (data-idle-return), same reflection shape.
    ctl.querySelectorAll('[data-idle-set]').forEach((b) =>
      b.classList.toggle('on', b.dataset.idleSet === idle));
  });
}

/* ------------------------------------------------------ seasonal looks */
/* theme.js owns the season registry (FH_SEASONS), the prefs and the data-look
   stamp; hub.js paints the scene layers and the Settings picker. The typeof
   guards keep hub.js whole if theme.js ever failed to load: the wall simply
   shows no seasonal look. */
function seasonList() {
  return typeof FH_SEASONS !== 'undefined' && Array.isArray(FH_SEASONS) ? FH_SEASONS : [];
}
// A look's display name from the registry ('' if it is not there).
function lookName(lookId) {
  for (const s of seasonList()) for (const l of s.looks) if (l.id === lookId) return l.name;
  return '';
}
function pickedLook(seasonId) {
  return typeof seasonLook === 'function' ? seasonLook(seasonId) : null;
}

// The falling leaves, bare: every leaf's colour, placement and speed comes
// from styles.css. Six leaves, two of them the slender shape. Spans rather
// than divs so the same markup can sit inside a Settings tile <button>.
// `depth` is 'front' (over the cards) or 'back' (behind the glass, so the
// cards blur them): two layers read as depth.
function seasonLeavesHtml(depth = 'front') {
  const leaf = (cls) => `<span class="sn-leaf ${cls}"><b></b></span>`;
  return `<span class="sn-leaves ${depth}">`
    + leaf('fall') + leaf('fall slender') + leaf('fall') + leaf('fall')
    + leaf('fall slender') + leaf('fall')
    + '</span>';
}

// Halloween's creatures, bare like the leaves: shapes, paths and timing all
// live in styles.css, which shows this set only for halloween-* looks.
// Front (over the cards): four bats crossing the sky in ones and twos, a
// spider letting itself down on a thread, and one crawling across the glass.
// Back (behind the glass, blurred by the cards): two corner webs and three
// small far bats. Each bat is three boxes: the outer span crosses the screen,
// <i> rises and dips, <b> beats its wings. The dangling spider's <i> is the
// whole hanging thing, thread (its ::before) and body (<b>) together, so it
// swings from the top of the screen in one piece.
function seasonHauntHtml(depth = 'front') {
  const bat = '<span class="sn-bat"><i><b></b></i></span>';
  if (depth === 'back') {
    return '<span class="sn-haunt back">'
      + '<span class="sn-web"></span><span class="sn-web"></span>'
      + bat + bat + bat
      + '</span>';
  }
  return '<span class="sn-haunt front">'
    + bat + bat + bat + bat
    + '<span class="sn-dangle"><i><b></b></i></span>'
    + '<span class="sn-crawl"><b></b></span>'
    + '</span>';
}

// Thanksgiving's skein of geese heading south, bare like the rest: the V,
// the crossing and the wingbeat all live in styles.css, which shows it only
// for thanksgiving-* looks. Front (over the cards): seven birds. Back (behind
// the glass): a smaller, farther five. Each bird is two boxes: the span holds
// its place in the V, <b> beats its wings (drawn frames, bird-flap.png).
function seasonFlockHtml(depth = 'front') {
  const n = depth === 'back' ? 5 : 7;
  return `<span class="sn-flock ${depth}">`
    + '<span class="sn-goose"><b></b></span>'.repeat(n)
    + '</span>';
}

// Snow (Christmas and winter). Real snow is not leaves: flakes fall slowly and nearly
// straight, drift a little, never spin, and the far ones are smaller and
// slower. Each flake is two boxes, like a leaf: the outer span falls at a
// constant speed, the inner <b> drifts side to side. Far: 64 small flakes in
// the photo layer, behind the glass, showing in the gaps between cards.
// Front: 28 larger ones drifting over the cards. The scatter is seeded, so
// every load (and every test) gets the same snowfall, and the negative
// delays mean it is already snowing when the wall loads. Placement goes in
// inline custom properties: 48 nth-child rules would say the same thing
// at far greater length.
function seasonSnowHtml(depth = 'front') {
  // Four sets. 'back': the far snow in the photo layer. 'front': the near
  // snow over the cards. 'pane': a heavier fall seen through a window, in
  // the photo layer, shown only on a look with window panes and fitted to
  // them (placeSeasonLights), so the strip of window the cards leave open
  // clearly shows snow coming down outside. 'tile': a still dusting for a
  // Settings preview (class "still").
  const P = {
    back: { seed: 7, n: 64, cls: 'back', size: [2, 4.5], speed: [18, 32], amp: [3, 8], sway: [6, 11], o: [0.45, 0.8] },
    front: { seed: 3, n: 28, cls: 'front', size: [5, 9], speed: [40, 65], amp: [8, 18], sway: [5, 9], o: [0.55, 0.9] },
    pane: { seed: 13, n: 90, cls: 'pane', size: [4, 8.5], speed: [34, 60], amp: [4, 12], sway: [4, 8], o: [0.75, 1] },
    tile: { seed: 7, n: 24, cls: 'still', size: [2, 4.5], speed: [18, 32], amp: [3, 8], sway: [6, 11], o: [0.45, 0.8] },
  }[depth] || null;
  if (!P) return '';
  let seed = P.seed;
  const rnd = ([a, b]) => {
    seed = (seed * 16807) % 2147483647;
    return a + (seed / 2147483647) * (b - a);
  };
  let out = `<span class="sn-snow ${P.cls}">`;
  for (let i = 0; i < P.n; i++) {
    const size = rnd(P.size);
    // px per second down a 1080px screen, as a duration for 108vh of fall
    const dur = 1166 / rnd(P.speed);
    const vars = [
      `--x:${rnd([0, 100]).toFixed(1)}%`, `--s:${size.toFixed(1)}px`,
      `--d:${dur.toFixed(1)}s`, `--dl:-${rnd([0, dur]).toFixed(1)}s`,
      `--amp:${rnd(P.amp).toFixed(0)}px`,
      `--sw:${rnd(P.sway).toFixed(1)}s`,
      `--drift:${rnd([-30, 30]).toFixed(0)}px`,
      `--o:${rnd(P.o).toFixed(2)}`,
    ];
    out += `<span class="sn-flake" style="${vars.join(';')}"><b></b></span>`;
  }
  return out + '</span>';
}

// New Year's foil: near, a few squares, strips and rounds of confetti tumbling
// down over the cards; far, tiny gold glints behind the glass. Seeded like the
// snow, so every load and every test gets the same scatter.
function seasonFoilHtml(depth = 'front') {
  const P = {
    back: { seed: 11, n: 48, cls: 'back', size: [3, 6], speed: [10, 20], sway: [4, 9], o: [0.6, 1] },
    front: { seed: 5, n: 16, cls: 'front', size: [7, 12], speed: [34, 56], sway: [4, 8], o: [0.7, 0.95] },
    tile: { seed: 11, n: 18, cls: 'still', size: [2, 4], speed: [10, 20], sway: [4, 9], o: [0.6, 1] },
  }[depth] || null;
  if (!P) return '';
  let seed = P.seed;
  const rnd = ([a, b]) => {
    seed = (seed * 16807) % 2147483647;
    return a + (seed / 2147483647) * (b - a);
  };
  const colors = ['var(--sn-foil-1)', 'var(--sn-foil-2)', 'var(--sn-foil-3)'];
  let out = `<span class="sn-foil ${P.cls}">`;
  for (let i = 0; i < P.n; i++) {
    const dur = 1166 / rnd(P.speed);
    const vars = [
      `--x:${rnd([0, 100]).toFixed(1)}%`, `--s:${rnd(P.size).toFixed(1)}px`,
      `--d:${dur.toFixed(1)}s`, `--dl:-${rnd([0, dur]).toFixed(1)}s`,
      `--sw:${rnd(P.sway).toFixed(1)}s`, `--drift:${rnd([-60, 60]).toFixed(0)}px`,
      `--o:${rnd(P.o).toFixed(2)}`, `--c:${colors[(i >> 1) % 3]}`,
    ];
    // squares, thin strips and rounds, in turn (the far glints are all round)
    // a Settings tile's glints are placed, not falling, so they need no animation
    if (P.cls === 'still') vars.push(`--y:${rnd([4, 92]).toFixed(1)}%`);
    if (P.cls === 'front') vars.push(['--r:1', '--r:.38', '--round:50%'][i % 3]);
    out += `<span class="sn-bit" style="${vars.join(';')}"><b></b></span>`;
  }
  return out + '</span>';
}

// Light that belongs to the photo: an empty box in the layer over
// the cards, filled by placeSeasonLights() for the look being painted.
function seasonLightsHtml(depth = 'front') {
  return depth === 'front' ? '<span class="sn-lights"></span>' : '';
}

// Everything that moves in a season layer, for every season: CSS shows only
// the set that belongs to the look being painted.
function seasonFxHtml(depth = 'front') {
  return seasonLeavesHtml(depth) + seasonHauntHtml(depth) + seasonFlockHtml(depth)
    + seasonSnowHtml(depth) + (depth === 'back' ? seasonSnowHtml('pane') : '') + seasonFoilHtml(depth) + seasonLightsHtml(depth);
}

/* ---- The photo's own lights glow (Christmas, New Year's, winter) ----
   A look's `light` (theme.js) says where its lit windows, fire and string
   lights are, as fractions of the photo. The photo layer paints the photo at
   cover size anchored at --sn-pos, so a point maps through that same crop:
   scale s = max(W / iw, H / ih), then x = (W - iw*s) * px + u * iw*s (and
   the same for y). Each glow is a soft warm spot placed there, its opacity
   animated in CSS, so the fire breathes and the bulbs shimmer where they
   actually are. The glows sit OVER the cards (.season-fx), wide and faint:
   on the wall the cards cover most of the photo, and a glow behind them
   never showed. Over a card it reads as a light seen through frosted glass;
   in a gap, as the light's bloom. Over the cards nothing re-blurs (the
   blinking-band lesson in docs/seasonal-looks.md is about motion UNDER live
   glass). Points the crop cuts off are dropped. Re-placed when the look or
   the screen size changes. */
const SN_POS_WORDS = { left: 0, top: 0, center: 0.5, right: 1, bottom: 1 };
// "center 55%" -> [0.5, 0.55]; one value means centered on the other axis
function snParsePos(v) {
  const parts = String(v || '').trim().split(/\s+/).filter(Boolean);
  const one = (t) => {
    if (t in SN_POS_WORDS) return SN_POS_WORDS[t];
    if (/%$/.test(t) && Number.isFinite(parseFloat(t))) return parseFloat(t) / 100;
    console.warn(`season: cannot read "${t}" in --sn-pos; the lights assume the middle`);
    return 0.5;
  };
  if (!parts.length) return [0.5, 0.5];
  // a lone vertical keyword is the y; one first in a pair is swapped
  if (parts.length === 1 && (parts[0] === 'top' || parts[0] === 'bottom')) return [0.5, one(parts[0])];
  if (parts[0] === 'top' || parts[0] === 'bottom') parts.reverse();
  return [one(parts[0]), parts.length > 1 ? one(parts[1]) : 0.5];
}
function snCoverMap(W, H, iw, ih, px, py) {
  const s = Math.max(W / iw, H / ih);
  const dw = iw * s, dh = ih * s;
  return { dw, dh, ox: (W - dw) * px, oy: (H - dh) * py };
}
function snLookEntry(lookId) {
  for (const s of seasonList()) for (const l of s.looks) if (l.id === lookId) return l;
  return null;
}
const snPhotoSizes = new Map();
function snPhotoSize(url) {
  if (!snPhotoSizes.has(url)) {
    snPhotoSizes.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => (img.naturalWidth ? resolve([img.naturalWidth, img.naturalHeight]) : reject(new Error('empty image')));
      img.onerror = () => reject(new Error(`could not load ${url}`));
      img.src = url;
    }));
    // a failed load is not remembered: the next look change tries again
    snPhotoSizes.get(url).catch(() => snPhotoSizes.delete(url));
  }
  return snPhotoSizes.get(url);
}
let snLightsGen = 0;
// Clear the last look's glows and snow rules at once, before any wait, so
// they never sit on the next photo. An indoor look's snow is held back
// (data-where="none") until its window is clipped: a failure anywhere after
// this leaves the room dry, never snowing indoors.
function snResetLights() {
  snLightsGen++;   // and any placement still waiting on a photo is now stale
  const layer = document.querySelector('body > .season-fx .sn-lights');
  if (layer) layer.replaceChildren();
  const look = document.documentElement.getAttribute('data-look');
  const light = (snLookEntry(look) || {}).light || null;
  const snows = document.querySelectorAll('body > .season .sn-snow, body > .season-fx .sn-snow');
  snows.forEach((el) => {
    if (light && light.indoor) el.dataset.where = 'none'; else delete el.dataset.where;
    el.style.clipPath = '';
    el.style.left = ''; el.style.width = '';
  });
  return { layer, light, snows, look };
}
async function placeSeasonLights() {
  const { layer, light, snows, look } = snResetLights();
  const gen = snLightsGen;
  if (!layer || !light) return;
  const cs = getComputedStyle(document.documentElement);
  const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(cs.getPropertyValue('--sn-scene'));
  if (!m) { console.warn(`season: ${look} has light points but no photo to place them on`); return; }
  let size;
  try { size = await snPhotoSize(m[1]); } catch (e) {
    console.warn('season: the photo did not load, so its lights stay unlit', e);
    return;
  }
  if (gen !== snLightsGen) return;   // the look or the screen changed meanwhile
  // Measure the photo layer, not the lights' own: .season is the full
  // screen the photo is cropped to, and it is shown at night and with
  // reduced motion too, when the layer over the cards is hidden and
  // measures 0 (and on a phone that layer stops above the tab bar).
  const photo = document.querySelector('body > .season');
  const W = photo ? photo.clientWidth : 0, H = photo ? photo.clientHeight : 0;
  if (!W || !H) { console.warn('season: the photo layer has no size yet; lights wait for the next change'); return; }
  const [px, py] = snParsePos(cs.getPropertyValue('--sn-pos'));
  const map = snCoverMap(W, H, size[0], size[1], px, py);
  const at = (u, v) => [map.ox + u * map.dw, map.oy + v * map.dh];
  const frag = document.createDocumentFragment();
  let i = 0;
  const add = (kind, u, v, d) => {
    const [x, y] = at(u, v);
    if (x < -d / 2 || y < -d / 2 || x > W + d / 2 || y > H + d / 2) return;
    const el = document.createElement('span');
    el.className = `sn-glow ${kind}`;
    el.style.cssText = `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;--g:${d.toFixed(1)}px;--i:${i % 7}`;
    i++;
    frag.appendChild(el);
  };
  // wide, so a glow over a card reads as light through frosted glass
  for (const [u, v, f] of light.lamps || []) add('lamp', u, v, f * map.dw * 2.5);
  for (const [u, v, f] of light.fire || []) { add('fire', u, v, f * map.dw); add('fire spill', u, v, f * map.dw * 2.4); }
  const tw = Math.max(24, (light.size || 0.012) * map.dw * 3);
  for (const [u, v] of light.twinkle || []) add('twinkle', u, v, tw);
  layer.appendChild(frag);
  if (light.indoor && light.panes && light.panes.length) {
    // the window's glass as a path; dx shifts it into a box that starts at dx
    const boxes = light.panes.map(([u0, v0, u1, v1]) => [...at(u0, v0), ...at(u1, v1)]);
    const pathFrom = (dx) => boxes.map(([x0, y0, x1, y1]) =>
      `M${(x0 - dx).toFixed(1)} ${y0.toFixed(1)}H${(x1 - dx).toFixed(1)}V${y1.toFixed(1)}H${(x0 - dx).toFixed(1)}Z`).join('');
    const left = Math.min(...boxes.map((b) => b[0]));
    const right = Math.max(...boxes.map((b) => b[2]));
    if (!(Number.isFinite(left) && Number.isFinite(right) && right - left > 1)) {
      // a typo in the panes: keep the room dry (data-where stays "none") and say so
      console.warn(`season: ${look} has window panes that make no box; its snow stays hidden`, light.panes);
      return;
    }
    snows.forEach((el) => {
      el.dataset.where = 'panes';
      if (!el.closest('.season')) return;
      if ((' ' + el.className + ' ').includes(' pane ')) {
        // the window's own snowfall spans just the window, so every flake
        // falls past the glass instead of most landing on the walls
        el.style.left = `${left.toFixed(1)}px`;
        el.style.width = `${(right - left).toFixed(1)}px`;
        el.style.clipPath = `path("${pathFrom(left)}")`;
      } else {
        el.style.clipPath = `path("${pathFrom(0)}")`;
      }
    });
  }
}
let snLightsTimer = 0;
function watchSeasonLights() {
  const again = () => {
    snResetLights();
    clearTimeout(snLightsTimer);
    snLightsTimer = setTimeout(placeSeasonLights, 150);
  };
  if (typeof MutationObserver === 'function') {
    // the look's photo tokens need data-theme and data-accent as well
    new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ['data-look', 'data-layout', 'data-theme', 'data-accent'] });
    // and night (body.is-night) hides and brings back the layer over the
    // cards; other body classes (an overlay opening) leave the lights be
    const body = document.body;
    if (body) {
      const night = () => !!(body.classList && body.classList.contains('is-night'));
      let wasNight = night();
      new MutationObserver(() => {
        const now = night();
        if (now !== wasNight) { wasNight = now; again(); }
      }).observe(body, { attributes: true, attributeFilter: ['class'] });
    }
  } else {
    console.warn('season: no MutationObserver, so the lights are placed once and do not follow a look change');
  }
  window.addEventListener('resize', again);
  placeSeasonLights();
}

// A Settings preview: the look's photo (the .season background, the look's
// --sn-scene) with its leaves (or webs and bats) resting on it.
function seasonSceneHtml(lookId = '') {
  const snow = /^(christmas|winter)-/.test(String(lookId)) ? seasonSnowHtml('tile')
    : String(lookId).startsWith('newyear-') ? seasonFoilHtml('tile') : '';
  return `<span class="season" aria-hidden="true">${seasonLeavesHtml()}${seasonHauntHtml('back')}${seasonFlockHtml('back')}${snow}</span>`;
}

// Mount the wall's scene once, in two layers (CSS shows both only while
// data-look names a look). The photo goes FIRST in <body>, under everything,
// with the far leaves falling in it, behind the glass, blurred by the cards
// they pass behind. The near leaves go LAST, in their own layer drifting over
// the cards: behind the glass alone they were nearly invisible ("the leaves
// falling are a bit hard to see"), and near + far reads as depth. Both are
// direct children of <body>, so the night dim reaches them. Idempotent.
let seasonMounted = false;
function mountSeasonScene() {
  const body = document.body;
  if (seasonMounted || !body || typeof body.insertAdjacentHTML !== 'function') return;
  body.insertAdjacentHTML('afterbegin', `<span class="season" aria-hidden="true">${seasonFxHtml('back')}</span>`);
  body.insertAdjacentHTML('beforeend', `<span class="season-fx" aria-hidden="true">${seasonFxHtml()}</span>`);
  seasonMounted = true;
}

// Halloween's spiders. CSS can't keep the legs in step with the body (they
// walked on the spot through every pause), so both are walked from here:
// each move is one Web Animation, so the compositor draws the frames and this
// code only waits for the end. The legs cycle (the .walking class) only while
// something is actually moving.
//
// The crawler LIVES on the screen: it wanders all day in short hops, resting
// and turning, and it never leaves (an earlier version let it slip off an
// edge for a minute, and the screen felt empty). The dangler visits: it lets
// itself down on its thread in jerks,
// bounces, hangs a while, then climbs back up out of sight.
//
// A move's speed, in px per second, is drawn fresh each time (real spiders
// don't hold one pace). A step covers about a body length, which is what ties
// the leg cycle to the speed (--walk-ms) so it never skates.
const SPIDER_SPEED = [50, 100];
const SPIDER_STRIDE = 32;
const SPIDER_DROP_SPEED = [130, 260];
// How long a spider waits before looking again while it has nothing to do.
// Halloween paints 31 days a year, so this is the state they are in almost
// always: keep the beat slow and the check cheap (an attribute read before
// any layout question).
const SPIDER_IDLE_MS = 30000;
const snSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snRnd = (a, b) => a + Math.random() * (b - a);

// Shared by both spiders: where it is, whether it should be moving at all,
// and one move. Returns null when the creature or the Web Animations API is
// missing, which covers the fake-DOM tests and any browser without
// element.animate; the CSS park (off-screen) is then what shows.
function snMotion(el) {
  if (!el || typeof el.animate !== 'function') {
    console.warn('season: no spider to walk (missing element or element.animate); none will show');
    return null;
  }
  const place = (p) => `translate3d(${p.x}px, ${p.y}px, 0) rotate(${p.deg || 0}deg)`;
  const parked = { x: -120, y: -120, deg: 0 };
  let at = { ...parked };
  const box = () => {
    // the layer it lives in, whatever the nesting: never walk a screen it
    // cannot be seen on
    const layer = el.closest ? el.closest('.season-fx') : null;
    return layer || el.parentElement;
  };
  const motion = {
    at: () => at,
    bounds() {
      const layer = box();
      return { w: (layer && layer.clientWidth) || 0, h: (layer && layer.clientHeight) || 0 };
    },
    // Is this creature actually on a visible screen? checkVisibility answers
    // it in one call whatever hides it — no look painted, the night rule, the
    // reduced-motion rule, an ancestor's display — instead of walking a fixed
    // number of levels up the tree and reading display there (that guard
    // inverted silently the moment the markup gained a level). The
    // getComputedStyle path is the fallback for older browsers.
    showing() {
      if (document.hidden) return false;
      const look = document.documentElement.getAttribute('data-look');
      if (!look || look === 'none') return false;
      if (typeof el.checkVisibility === 'function') return el.checkVisibility();
      if (typeof getComputedStyle !== 'function') return false;
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (getComputedStyle(node).display === 'none') return false;
      }
      return true;
    },
    park() {
      at = { ...parked };
      motion.still();
      el.style.transform = place(at);
    },
    place(p) {
      at = { x: p.x, y: p.y, deg: p.deg || 0 };
      el.style.transform = place(at);
    },
    step(speed) {
      el.style.setProperty('--walk-ms', `${Math.round(SPIDER_STRIDE / speed * 1000)}ms`);
      el.classList.add('walking');
    },
    still() { el.classList.remove('walking'); },
    // One move. Whatever happens — the animation rejects (cancelled), the
    // duration is refused, or the document timeline stops advancing so
    // `finished` never settles — the creature ends up at the target with its
    // legs still, and the caller's loop lives on. Without this a single
    // rejection left a spider frozen mid-screen with its legs cycling
    // forever, which reads as decoration rather than a fault.
    async go(to, ms, easing) {
      const target = { x: to.x, y: to.y, deg: to.deg === undefined ? at.deg : to.deg };
      let anim = null;
      try {
        anim = el.animate([{ transform: place(at) }, { transform: place(target) }],
          { duration: Math.max(1, Math.round(ms)), easing });
        // a stalled timeline (occluded window, a compositor hiccup) leaves
        // `finished` pending for good: take the deadline and move on
        await Promise.race([anim.finished, snSleep(Math.round(ms) + 500)]);
      } catch (e) {
        console.warn('season: a spider move was cut short; it carries on from where it should be', e);
      } finally {
        if (anim) { try { anim.cancel(); } catch (e2) { /* already gone */ } }
        at = target;
        el.style.transform = place(at);
      }
    },
  };
  return motion;
}

// The resident crawler: while Halloween paints, it never really leaves.
async function spiderWalk() {
  const el = document.querySelector('.season-fx .sn-crawl');
  const m = snMotion(el);
  if (!m) return;
  // turn to face a spot, then walk to it at its own pace
  const dartTo = async (to) => {
    const from = m.at();
    const dx = to.x - from.x, dy = to.y - from.y;
    const speed = snRnd(SPIDER_SPEED[0], SPIDER_SPEED[1]);
    // the drawing faces up; turn the short way round towards the spot
    let deg = Math.atan2(dy, dx) * 180 / Math.PI + 90;
    deg = from.deg + ((((deg - from.deg) % 360) + 540) % 360) - 180;
    try {
      m.step(speed);
      await m.go({ x: from.x, y: from.y, deg }, Math.min(600, 120 + Math.abs(deg - from.deg) * 4), 'ease-in-out');
      await m.go({ x: to.x, y: to.y, deg }, Math.hypot(dx, dy) / speed * 1000, 'cubic-bezier(.3, 0, .35, 1)');
    } finally {
      m.still(); // legs never keep cycling under a body that has stopped
    }
  };
  m.park();
  let placed = false;
  for (;;) {
    if (!m.showing()) {
      if (placed) { m.park(); placed = false; }
      await snSleep(SPIDER_IDLE_MS);
      continue;
    }
    const size = m.bounds();
    if (!size.w || !size.h) { await snSleep(SPIDER_IDLE_MS); continue; }
    // keep the whole drawing on screen, whatever size the look paints it at
    // (the phone halves it): the layer clips, and a sliced spider looks broken
    const pad = { x: (el.offsetWidth || 58) * 0.8, y: (el.offsetHeight || 76) * 0.8 };
    if (!placed) {
      m.place({ x: snRnd(pad.x, size.w - pad.x), y: snRnd(pad.y, size.h - pad.y), deg: snRnd(0, 360) });
      placed = true;
    }
    const here = m.at();
    // mostly a short hop, so it reads as a spider going about its business
    // on the glass rather than something crossing the screen
    const reach = Math.random() < 0.8 ? snRnd(60, 260) : snRnd(260, 700);
    const dir = snRnd(0, Math.PI * 2);
    await dartTo({
      x: Math.min(size.w - pad.x, Math.max(pad.x, here.x + Math.cos(dir) * reach)),
      y: Math.min(size.h - pad.y, Math.max(pad.y, here.y + Math.sin(dir) * reach)),
    });
    // a pause: mostly a short freeze, now and then a longer sit. Never long
    // enough to read as gone: this spider is meant to be a resident.
    await snSleep(Math.random() < 0.2 ? snRnd(2500, 5000) : snRnd(300, 1600));
    // ...and sometimes a turn on the spot before it picks a new direction
    if (Math.random() < 0.3 && m.showing()) {
      try {
        m.step(snRnd(SPIDER_SPEED[0], SPIDER_SPEED[1]));
        await m.go({ ...m.at(), deg: m.at().deg + snRnd(-80, 80) }, snRnd(240, 520), 'ease-in-out');
      } finally {
        m.still();
      }
      await snSleep(snRnd(300, 1800));
    }
  }
}

// The visitor on the thread: down in jerks, a hang, then back up. It checks
// between every move, so a look going away (or night falling) mid-visit takes
// it off the screen rather than leaving it hanging over a dimmed wall.
async function spiderDrop() {
  const el = document.querySelector('.season-fx .sn-dangle');
  const m = snMotion(el);
  if (!m) return;
  const lower = async (to) => {
    const from = m.at();
    const speed = snRnd(SPIDER_DROP_SPEED[0], SPIDER_DROP_SPEED[1]);
    try {
      // going down it just lets the silk pay out, legs still; climbing back
      // it hauls itself up hand over hand
      if (to < from.y) m.step(speed * 0.5);
      await m.go({ x: 0, y: to }, Math.abs(to - from.y) / speed * 1000, 'cubic-bezier(.4, 0, .5, 1)');
    } finally {
      m.still();
    }
  };
  const leave = () => {
    el.classList.remove('visiting');
    m.park();
  };
  leave();
  for (;;) {
    if (!m.showing()) { leave(); await snSleep(SPIDER_IDLE_MS); continue; }
    const { w, h } = m.bounds();
    if (!w || !h) { await snSleep(SPIDER_IDLE_MS); continue; }
    await snSleep(snRnd(40000, 110000));
    if (!m.showing()) { leave(); continue; }
    // a fresh spot along the top each visit
    el.style.left = `${Math.round(snRnd(w * 0.2, w * 0.8))}px`;
    el.classList.add('visiting'); // the thread only sways while one is out
    m.place({ x: 0, y: -160 });
    const end = snRnd(h * 0.22, h * 0.55);
    let y = -160;
    for (let i = 0, n = 2 + Math.floor(Math.random() * 3); i < n && m.showing(); i++) {
      const next = i === n - 1 ? end : y + (end - y) * snRnd(0.35, 0.7);
      await lower(next);
      y = next;
      await snSleep(snRnd(400, 2000));
      // a bounce on the silk, legs gathering
      if (Math.random() < 0.5 && m.showing()) {
        try {
          m.step(snRnd(30, 60));
          await m.go({ x: 0, y: y - snRnd(8, 26) }, snRnd(300, 600), 'ease-out');
          await m.go({ x: 0, y }, snRnd(400, 800), 'ease-in-out');
        } finally {
          m.still();
        }
      }
    }
    await snSleep(snRnd(4000, 14000));
    // and back up, hand over hand
    while (y > -160 && m.showing()) {
      const next = Math.max(-160, y - snRnd(h * 0.12, h * 0.3));
      await lower(next);
      y = next;
      if (y > -160) await snSleep(snRnd(200, 900));
    }
    leave();
  }
}

// "Sep 1 to Nov 30" from a season's [month, day] window.
function seasonWindowText(s) {
  const md = ([m, d]) => `${MONTHS[m - 1]} ${d}`;
  return `${md(s.from)} to ${md(s.to)}`;
}

// The Settings "Seasonal looks" card body: the Off/On switch, then each
// season's looks as live preview tiles (the real scene in miniature, painted by
// the look's own tokens). A tile shows that look now and keeps it any day of
// the year ("Pick one"); "Calendar" goes back to following the dates.
// Each season is a native fold (<details>), so a long list stays short: the
// season showing now, and the one holding a look kept every day, start open;
// the rest show just their heading, with how many looks are inside and which
// one that season uses (filled by reflectThemeControls). `openIds` (season id
// -> true/false) keeps a fold the way someone left it across a repaint.
function seasonalCardHtml(openIds) {
  const now = typeof activeSeason === 'function' ? activeSeason() : null;
  const pin = typeof pinnedLook === 'function' ? pinnedLook() : null;
  const kept = openIds || new Map();
  const startsOpen = (s) => (kept.has(s.id) ? kept.get(s.id)
    : (s.id === now || (!!pin && s.looks.some((l) => l.id === pin))));
  const tile = (look) => `<button class="look-tile" type="button" data-look-pick="${escapeHtml(look.id)}" aria-pressed="false">`
    + `<span class="look-swatch" data-look="${escapeHtml(look.id)}" aria-hidden="true">`
    + seasonSceneHtml(look.id)
    + '<span class="look-card"><span class="look-mark"></span>'
    + '<span class="look-card-line short"></span><span class="look-card-line"></span></span>'
    + '</span>'
    + `<span class="look-label"><span class="look-name">${escapeHtml(look.name)}</span>`
    + `<span class="look-blurb">${escapeHtml(look.blurb || '')}</span>`
    + (look.credit ? `<span class="look-credit">${escapeHtml(look.credit)}</span>` : '')
    + '</span>'
    + '</button>';
  const groups = seasonList().map((s) => {
    const sid = escapeHtml(s.id);
    const n = s.looks.length;
    return `<details class="look-season" data-look-season="${sid}"${startsOpen(s) ? ' open' : ''}>`
      + '<summary class="look-season-head">'
      + '<span class="look-season-title">'
      + `<span class="look-season-name">${escapeHtml(s.name)}</span>`
      + `<span class="look-season-when">${seasonWindowText(s)}</span>`
      + (s.id === now ? '<span class="look-season-now">In season</span>' : '')
      + '</span>'
      + '<span class="look-season-meta">'
      + `<span class="look-season-picked" data-look-season-picked="${sid}"></span>`
      + `<span class="look-season-count">${n} ${n === 1 ? 'look' : 'looks'}</span>`
      + '</span>'
      + '</summary>'
      + `<div class="look-tiles" role="group" aria-label="${escapeHtml(s.name)} looks">`
      + s.looks.map(tile).join('')
      + '</div></details>';
  }).join('');
  return '<div class="settings-row">'
    + tipLabelHtml('Mode')
    + '<div class="seg" role="group" aria-label="Seasonal looks">'
    + '<button type="button" data-season-set="off">Off</button>'
    + '<button type="button" data-season-mode="calendar">Calendar</button>'
    + '<button type="button" data-season-mode="pick">Pick one</button>'
    + '</div>'
    + '<div class="settings-sub">Calendar changes the look with the dates, using the photo you like for each season. Tap any look to keep it, any time of year. Light and Soft show it bright; the darker themes show it at dusk.</div>'
    + '<div class="season-idle-note" hidden></div>'
    + '</div>'
    + `<div class="look-picker">${groups}</div>`;
}

/* The settings popover's Integrations section: one on/off switch per available
   data source / tile. Renders from the /api/hub `integrations` block each poll,
   and mirrors each disabled one onto a body class so CSS hides its tile. */
function renderIntegrations(data) {
  const list = (data && data.integrations) || [];
  lastIntegrations = list;
  list.forEach((it) =>
    document.body.classList.toggle('integ-off-' + it.id, !it.enabled));
  updateTabVisibility(list);
  applyWallLayout(list);
  fitCalendar();   // a feature turned off or on gives or takes its room
  // A laundry LISTING flip must repaint the laundry slot NOW: fetchLaundry's
  // payload-diff can't see it (the tile can stay byte-identical, e.g.
  // {"available": false} across a token outage), so without this the wall
  // sticks on a blank slot where "Laundry unavailable" is owed — or keeps a
  // stale card after unlisting. Only a FLIP repaints (renderLaundry rebuilds
  // innerHTML, which restarts the tumble mid-spin — never do it per poll).
  const lnListed = list.some((i) => i.id === 'laundry');
  if (lnListed !== lnWasListed) {
    lnWasListed = lnListed;
    renderLaundry();
  }
  const host = document.getElementById('integrations-ctl');
  if (!host) { renderHelpList(); return; }
  const row = (it) => {
    // Auth-failure / error is a first-class state: a revoked or expired login
    // shows "reconnect" so the family knows to fix it (the cached view stays).
    const warn = it.status === 'needs_auth' ? 'reconnect'
      : (it.status === 'error' ? 'error' : '');
    // The name and its ⓘ sit outside the switch (a button can't hold a
    // button); a tap on the name or the empty middle still flips it.
    const id = escapeHtml(it.id);
    const key = `integ:${it.id}`;
    const name = `<span class="integ-name" data-integ-toggle="${id}">${escapeHtml(it.name)}`
      + (warn ? `<span class="integ-warn">${warn}</span>` : '')
      + `</span>`;
    return `<div class="integ-item"><div class="integ-line">`
      + tipHeadHtml(key, name, it.name)
      + `<button class="integ-row" type="button" role="switch"`
      + ` aria-checked="${it.enabled ? 'true' : 'false'}"`
      + ` aria-label="${escapeHtml(it.name)}${warn ? ` (${warn})` : ''}"`
      + ` data-integ-toggle="${id}">`
      + `<span class="integ-switch${it.enabled ? ' on' : ''}" aria-hidden="true"></span>`
      + `</button></div>`
      + tipBodyHtml(key)
      + `</div>`;
  };
  // Chores/To-Dos (group: 'feature') get their own header ahead of the
  // external services, so the switch list reads as "things this hub does"
  // vs "things it talks to" instead of one flat undifferentiated list.
  const group = (title, items) => items.length
    ? `<div class="integ-group-title">${title}</div>` + items.map(row).join('')
    : '';
  const features = list.filter((it) => it.group === 'feature');
  const services = list.filter((it) => it.group !== 'feature');
  const html = group('Features', features) + group('Integrations', services);
  host.innerHTML = html || `<div class="integ-empty">none configured</div>`;
  // Last, so nothing above can be skipped by it (renderHelpList never throws):
  // the help follows the switches and the card health.
  renderHelpList();
}

async function toggleIntegration(id) {
  const cur = (lastIntegrations.find((x) => x.id === id) || {}).enabled;
  // attemptTodo resolves to {ok, error?} and never throws, so the failure
  // check must read .ok (a bare `!r` is always false: even {ok:false} is a
  // truthy object). Left unchecked, a failed PATCH silently reverted the
  // switch on the next poll() with no toast: the exact silent-failure this
  // repo's review gate calls out. Caught fixing the CalDAV enable switch,
  // which reuses this same function.
  const r = await attemptTodo('/api/integrations/' + encodeURIComponent(id),
    'PATCH', { enabled: !cur });
  if (!r.ok) { showToast('Couldn’t save — check the hub and tap again.'); return; }
  await poll();   // re-render the toggles + tile gating from fresh state
}

/* --------------------------------------------- Settings overlay (T: gear) */
/* The full-screen Settings overlay (openOverlay('settings')): Display (a
   second copy of the gear popover's Theme/Accent/Columns controls, laid out
   with room to breathe; reflectThemeControls keeps both copies in sync) and
   Integrations (the existing switch list, plus the richer iCloud CalDAV panel
   below it). Built the same way as chores-full/todos-full/cal-full: an
   instant paint from cached state, wired through the same delegated click
   listener as the rest of the app. */
/* ---- Settings: the ⓘ info tips (text and markup in common.js) ---- */

/* Open the tip for `key`, or close it when it is the open one. One tip is
   open at a time; the state lives in infoTipOpen, so a card repainted by a
   poll draws it the same way. */
function toggleInfoTip(key) {
  infoTipOpen = infoTipNextOpen(infoTipOpen, key);
  syncInfoTips();
}

/* Show the open tip and hide the rest, in place (no repaint, so nothing
   being typed into a Settings field is lost). */
function syncInfoTips() {
  const host = document.getElementById('settings-full');
  if (!host || !host.querySelectorAll) return;
  host.querySelectorAll('[data-tip]').forEach((b) => {
    b.setAttribute('aria-expanded', b.dataset.tip === infoTipOpen ? 'true' : 'false');
  });
  host.querySelectorAll('[data-tip-body]').forEach((p) => {
    p.hidden = p.dataset.tipBody !== infoTipOpen;
  });
}

/* ---- Settings: the chore wallet card ---- */

let rwState = null;      // the last /api/rewards answer
let rwDraftOn = false;   // the form holds unsaved edits
let rwProjTimer = null;
let rwProjSeq = 0;       // only the newest projection request may paint

async function paintRewards() {
  const host = document.getElementById('rewards-ctl');
  if (!host) return;
  try {
    rwState = await j('/api/rewards');
  } catch (e) {
    rwState = null;            // nothing below may act on a stale copy
    host.innerHTML = `<div class="hint">Couldn’t load the chore wallet. ${escapeHtml(e.message || '')}</div>`;
    return;
  }
  rwDraftOn = false;
  host.innerHTML = rewardsCardHtml(rwState);
  if (rwState.launch) refreshProjection();
}

/* The amounts as the form shows them now. */
function readRewardsForm() {
  const host = document.getElementById('rewards-ctl');
  const val = (sel) => { const el = host.querySelector(sel); return el ? el.value : ''; };
  const on = (name) => {
    const b = host.querySelector(`[data-rw-toggle="${name}"].on`);
    return b ? b.dataset.rwVal === '1' : !!(rwState && rwState.settings[name]);
  };
  const rows = (daysAttr, amtAttr, amtKey) => Array.from(host.querySelectorAll(`[${daysAttr}]`))
    .map((el) => {
      const i = el.getAttribute(daysAttr);
      const amt = host.querySelector(`[${amtAttr}="${i}"]`);
      return { days: el.value, [amtKey]: amt ? amt.value : '' };
    });
  return rewardsDraft({
    cents_per_chore: val('[name="cents_per_chore"]'),
    bonus_on: on('bonus_on'), restart_on: on('restart_on'), levels_on: on('levels_on'), shields_on: on('shields_on'),
    fix_cutoff: val('[name="fix_cutoff"]'),
    milestones: rows('data-rw-ms-days', 'data-rw-ms-dollars', 'dollars'),
    levels: rows('data-rw-lv-days', 'data-rw-lv-cents', 'cents'),
  });
}

/* Re-draw the form from a draft (a toggle, an added or removed step),
   keeping the unsaved edits. */
function repaintRewardsDraft(draft) {
  const host = document.getElementById('rewards-ctl');
  if (!host || !rwState) return;
  rwDraftOn = true;
  host.innerHTML = rewardsCardHtml({ ...rwState, settings: { ...rwState.settings, ...draft } });
  refreshProjection();
}

function refreshProjection() {
  clearTimeout(rwProjTimer);
  rwProjTimer = setTimeout(async () => {
    const box = document.getElementById('rw-projection');
    if (!box || !rwState) return;
    const seq = ++rwProjSeq;
    let draft;
    try { draft = readRewardsForm(); } catch (e) {
      box.innerHTML = `<div class="hint">Can’t read the amounts above. Check each box has a number.</div>`;
      return;
    }
    try {
      const proj = await j('/api/rewards/projection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (seq !== rwProjSeq || !rwState) return;   // a newer edit is on its way
      box.innerHTML = projectionHtml(proj, rwState.people || [], rwDraftOn);
    } catch (e) {
      if (seq !== rwProjSeq) return;
      // a draft the server refuses (a step out of order) says why, in place
      box.innerHTML = `<div class="hint">${escapeHtml(e.message || 'Can’t work out the cost yet.')}</div>`;
    }
  }, 300);
}

async function rewardsClick(e) {
  const t = e.target;
  if (t.closest('[data-rw-setpin]')) {
    const a = await askParentPin('Pick a parent PIN, 4 to 6 digits.');
    if (!a) return;
    const b = await askParentPin('Type the same PIN again.');
    if (a !== b) { forgetParentPin(); showToast('Those didn’t match. Nothing was set.'); return; }
    try {
      await j('/api/rewards/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: a }) });
      showToast('Parent PIN set.');
    } catch (err) { forgetParentPin(); showToast(err.message || 'Couldn’t set the PIN.'); }
    await paintRewards();
    return;
  }
  if (t.closest('[data-rw-clearpin]')) {
    try {
      await jParent('/api/rewards/pin', { method: 'DELETE' }, 'Removing the PIN needs the PIN.');
      forgetParentPin();
      showToast('PIN removed. Nothing asks for one now.');
    } catch (err) { showToast(err.message); }
    await paintRewards();
    return;
  }
  if (t.closest('[data-rw-enable]')) {
    try {
      await jParent('/api/rewards/enable', { method: 'POST' }, 'Turning on the wallet needs a parent.');
      showToast('The chore wallet is on.');
    } catch (err) { showToast(err.message); }
    await paintRewards();
    await poll();
    return;
  }
  const earn = t.closest('[data-rw-earns]');
  if (earn) {
    if (earn.classList && earn.classList.contains('on')) return;   // already so
    const pid = Number(earn.dataset.rwEarns);
    const on = earn.dataset.rwVal === '1';
    const k = ((rwState && rwState.people) || []).find((p) => p.id === pid);
    const who = k ? k.name : 'They';
    try {
      const r = await jParent(`/api/rewards/people/${pid}/earns`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ earns: on }),
      }, 'Changing who earns money needs a parent.');
      // saved, but today's rows kept their old prices (the server logged why)
      if (r && r.repriced === false) showToast('Saved, but today’s prices could not be updated yet. Check again in a minute.');
      else {
        showToast(on ? `${who} earns money again from now on.`
          : `${who} is on streak only from now on. Money already earned stays until Paid.`);
      }
    } catch (ex) { showToast(ex.message); }
    await paintRewards();
    await poll();
    return;
  }
  const tog = t.closest('[data-rw-toggle]');
  if (tog) {
    repaintRewardsDraft({ ...readRewardsForm(), [tog.dataset.rwToggle]: tog.dataset.rwVal === '1' });
    return;
  }
  const add = t.closest('[data-rw-add]');
  if (add) {
    const d = readRewardsForm();
    if (add.dataset.rwAdd === 'ms') {
      const last = d.milestones.length ? d.milestones[d.milestones.length - 1][0] : 0;
      d.milestones.push([Math.min(1000, last + 25), 1000]);
    } else {
      const last = d.levels.length ? d.levels[d.levels.length - 1] : [0, d.cents_per_chore];
      d.levels.push([Math.min(1000, last[0] + 25), Math.min(500, last[1] + 5)]);
    }
    repaintRewardsDraft(d);
    return;
  }
  const del = t.closest('[data-rw-del]');
  if (del) {
    const [kind, i] = del.dataset.rwDel.split(':');
    const d = readRewardsForm();
    const list = kind === 'ms' ? d.milestones : d.levels;
    list.splice(Number(i), 1);
    repaintRewardsDraft(d);
    return;
  }
  if (t.closest('[data-rw-save]')) {
    const err = document.getElementById('rw-error');
    if (err) err.classList.add('hidden');
    try {
      await jParent('/api/rewards/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(readRewardsForm()),
      }, 'Changing the amounts needs a parent.');
      showToast('Amounts saved. They apply from today on.');
      await paintRewards();
      await poll();
    } catch (ex) {
      if (err) { err.textContent = ex.message || 'Couldn’t save.'; err.classList.remove('hidden'); }
    }
    return;
  }
  const pay = t.closest('[data-rw-pay]');
  if (pay && !pay.disabled) {
    const pid = Number(pay.dataset.rwPay);
    pay.disabled = true;       // a double tap must not send a second payout
    try {
      const r = await jParent(`/api/rewards/payout/${pid}`, { method: 'POST' },
        'Marking a wallet paid needs a parent.');
      showToast(payoutToastText(r && r.paid, rwState && rwState.today));
    } catch (ex) { showToast(ex.message); }
    await paintRewards();
    await poll();
  }
}

/* ---- Settings: the Backups card ---- */

let bkSeq = 0;           // only the newest /api/backups answer may paint

async function paintBackups() {
  const host = document.getElementById('backups-ctl');
  if (!host) return;
  const seq = ++bkSeq;
  let st;
  try {
    st = await j('/api/backups');
  } catch (e) {
    if (seq !== bkSeq) return;
    host.innerHTML = `<div class="hint">Couldn’t load the backup status. ${escapeHtml(e.message || '')}</div>`;
    return;
  }
  if (seq !== bkSeq) return;
  host.innerHTML = backupsCardHtml(st, Date.now());
}

async function backupsClick(e) {
  const t = e.target;
  const run = t.closest('[data-bk-run]');
  if (run) {
    if (run.disabled) return;
    run.disabled = true;      // a double tap must not queue a second run
    try {
      const r = await j('/api/backups/run', { method: 'POST' });
      const res = (r && r.result) || {};
      showToast(res.ok ? 'Backed up.' : `The backup failed. ${res.error || 'Settings says why.'}`);
    } catch (err) {
      showToast(err.message || 'Couldn’t start a backup.');
    } finally {
      run.disabled = false;   // a refusal leaves the button usable
    }
    await paintBackups();
    return;
  }
  const test = t.closest('[data-bk-test]');
  if (test) {
    if (test.disabled) return;
    test.disabled = true;     // one test at a time; the server holds the lock too
    test.textContent = 'Testing…';
    try {
      const r = await j('/api/backups/restore-test', { method: 'POST' });
      const res = (r && r.result) || {};
      showToast(res.ok ? 'The restore test passed.'
        : `The restore test failed. ${res.reason || 'Settings says why.'}`);
    } catch (err) {
      showToast(err.message || 'Couldn’t start the restore test.');
    } finally {
      test.disabled = false;
    }
    await paintBackups();
    return;
  }
  if (t.closest('[data-bk-adopt]')) {
    try {
      await jParent('/api/backups/adopt', { method: 'POST' },
        'Changing the backup folder needs a parent.');
      showToast('Backups go to this folder from now on.');
    } catch (err) {
      showToast(err.message || 'Couldn’t change the backup folder.');
      return;
    }
    await paintBackups();
    return;
  }
  if (t.closest('[data-bk-changepw]') || t.closest('[data-bk-cancelpw]')) {
    // fold the change form open or shut; nothing is sent
    const host = document.getElementById('backups-ctl');
    const form = host && host.querySelector('#bk-pw-form');
    const open = !!t.closest('[data-bk-changepw]');
    if (!form) return;
    form.classList.toggle('hidden', !open);
    const btn = host.querySelector('[data-bk-changepw]');
    if (btn) btn.classList.toggle('hidden', open);
    const first = open && form.querySelector('[name="bk_pw"]');
    if (first && first.focus) first.focus();
    return;
  }
  if (t.closest('[data-bk-savepw]')) {
    const host = document.getElementById('backups-ctl');
    if (!host) return;
    const field = (sel) => { const el = host.querySelector(sel); return el ? el.value : ''; };
    const pw = field('[name="bk_pw"]');
    const errBox = host.querySelector('#bk-pw-error');
    const say = (msg) => {
      if (!errBox) { showToast(msg); return; }
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    };
    const why = backupPasswordProblem(pw, field('[name="bk_pw2"]'));
    if (why) { say(why); return; }
    if (errBox) errBox.classList.add('hidden');
    let reply;
    try {
      reply = await jParent('/api/backups/password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      }, 'Setting the backup password needs a parent.');
    } catch (ex) {
      say(ex.message || 'Couldn’t save the password.');
      return;
    }
    showToast('Backup password saved. Write it down.');
    if (reply && typeof reply === 'object' && 'password_set' in reply) {
      // the reply is the new state: show "Set" now, and drop any older fetch
      bkSeq++;
      host.innerHTML = backupsCardHtml(reply, Date.now());
    } else {
      await paintBackups();
    }
  }
}

function renderSettingsFull() {
  const host = document.getElementById('settings-full');
  if (!host) return;
  // keep each season's fold the way it was left (details.open is the truth)
  const lookSeasonsOpen = new Map();
  host.querySelectorAll('.look-season').forEach((d) => {
    if (typeof d.open === 'boolean') lookSeasonsOpen.set(d.dataset.lookSeason, d.open);
  });
  host.innerHTML = settingsNavHtml()
    + `<div class="overlay-title">Settings</div>`
    + `<div class="card pad settings-card" id="settings-display">`
    + `<div class="shead"><span class="tick"></span><h2>Display</h2></div>`
    + `<div class="theme-ctl">`
    + `<div class="settings-row">${tipLabelHtml('Theme')}`
    + `<div class="seg seg-theme" role="group" aria-label="Theme">`
    + `<button type="button" data-theme-set="light">Light</button>`
    + `<button type="button" data-theme-set="soft">Soft</button>`
    + `<button type="button" data-theme-set="dark">Blue</button>`
    + `<button type="button" data-theme-set="grey">Grey</button>`
    + `<button type="button" data-theme-set="black">Black</button>`
    + `</div></div>`
    + `<div class="settings-row">${tipLabelHtml('Accent')}`
    + `<div class="swatches" role="group" aria-label="Accent color">`
    + `<button class="swatch" type="button" data-c="cyan" aria-label="Cyan accent"></button>`
    + `<button class="swatch" type="button" data-c="violet" aria-label="Violet accent"></button>`
    + `<button class="swatch" type="button" data-c="amber" aria-label="Amber accent"></button>`
    + `<button class="swatch" type="button" data-c="green" aria-label="Green accent"></button>`
    + `</div><div class="look-accent-note">The seasonal look sets the color while it shows</div></div>`
    + `<div class="settings-row">${tipLabelHtml('Columns')}`
    + `<div class="seg" role="group" aria-label="Column separation">`
    + `<button type="button" data-cols-set="none">None</button>`
    + `<button type="button" data-cols-set="wells">Wells</button>`
    + `<button type="button" data-cols-set="lines">Lines</button>`
    + `</div></div>`
    + `</div>`
    // Dim hours: a household setting every wall and phone follows (it lives
    // on the hub, unlike the per-screen choices above), plus the nobody-home
    // line on a hub with Home Assistant. Repainted on each poll.
    + `<div class="theme-ctl dim-ctl" id="dim-ctl">${dimCardHtml(hubData)}</div>`
    + `</div>`
    // Seasonal looks: their own card, since the preview tiles need the room.
    + `<div class="card pad settings-card" id="settings-looks">`
    + `<div class="shead"><span class="tick"></span><h2>Seasonal looks</h2></div>`
    + `<div class="theme-ctl stack">${seasonalCardHtml(lookSeasonsOpen)}</div>`
    + `</div>`
    // Per-device behavior, apart from the look: these two answer "how does THIS
    // screen act", so a phone and the wall can differ.
    + `<div class="card pad settings-card" id="settings-screen">`
    + `<div class="shead"><span class="tick"></span><h2>This screen</h2></div>`
    + `<div class="theme-ctl">`
    // Auto follows screen width; Desktop forces the full wall at any width
    // (the escape hatch for a TV that mis-reports a phone-narrow width).
    + `<div class="settings-row">${tipLabelHtml('Layout')}`
    + `<div class="seg" role="group" aria-label="Layout mode">`
    + `<button type="button" data-layout-set="auto">Auto</button>`
    + `<button type="button" data-layout-set="desktop">Desktop</button>`
    + `</div></div>`
    // Auto-return: On = drift back to the home wall after an idle timeout (the
    // shared-wall default); Off = stay on the page you opened (a personal phone/TV).
    + `<div class="settings-row">${tipLabelHtml('Auto-return')}`
    + `<div class="seg" role="group" aria-label="Return to home when idle">`
    + `<button type="button" data-idle-set="on">On</button>`
    + `<button type="button" data-idle-set="off">Off</button>`
    + `</div></div>`
    + `</div></div>`
    + `<div class="card pad settings-card" id="settings-features">`
    + `<div class="shead"><span class="tick"></span><h2>Features &amp; integrations</h2></div>`
    + `<div class="integrations-ctl" id="integrations-ctl" role="group" aria-label="Integrations"></div>`
    + `<div class="todo-source-ctl" id="todo-source-ctl"></div>`
    + `<div class="caldav-panel" id="caldav-panel"></div>`
    + `</div>`
    // The chore wallet: PIN, amounts, projected cost, each wallet and Paid.
    + `<div class="card pad settings-card" id="rewards-card">`
    + `<div class="shead"><span class="tick"></span><h2>Chore wallet</h2></div>`
    + `<div class="rewards-ctl" id="rewards-ctl">${rewardsCardHtml(null)}</div>`
    + `</div>`
    // Backups: where the hourly copies go, the last one, Back up now, and the
    // backup password that also saves the settings files.
    + `<div class="card pad settings-card" id="backups-card">`
    + `<div class="shead"><span class="tick"></span><h2>Backups</h2></div>`
    + `<div class="backups-ctl" id="backups-ctl">${backupsCardHtml(null)}</div>`
    + `</div>`
    // How it works: plain-words help, one tap-to-open row per feature this
    // wall has on (helpTopics in common.js). The gear popover's "How it works"
    // link opens Settings scrolled here.
    + `<div class="card pad settings-card" id="help-card">`
    + `<div class="shead"><span class="tick"></span><h2>How it works</h2></div>`
    + `<div class="settings-sub">Tap a topic to read about it.</div>`
    + `<div class="help-list" id="help-list">${safeHelpListHtml()}</div>`
    + `</div>`
    // A quiet deployed-version line for debugging ("what's actually running?").
    // Filled from /api/version by paintVersion(); blank until it resolves.
    + `<div class="settings-version" id="settings-version"></div>`
    // Live viewport numbers (iOS Chrome tab-bar gap diagnostics) — read the
    // stuck-short state on the phone itself. Filled by paintViewportDiag().
    + `<div class="settings-version" id="settings-viewport"></div>`;
  reflectThemeControls();
  paintVersion();
  paintViewportDiag();
  renderIntegrations(hubData || { integrations: lastIntegrations });
  renderTodoSourcePicker();
  renderCaldavPanel();
  fetchCaldavCollections();   // refresh the Calendars picker every time the panel opens
  const rw = document.getElementById('rewards-ctl');
  if (rw) {
    rw.addEventListener('click', rewardsClick);
    rw.addEventListener('input', () => { rwDraftOn = true; refreshProjection(); });
  }
  paintRewards();
  const bk = document.getElementById('backups-ctl');
  if (bk) bk.addEventListener('click', backupsClick);
  paintBackups();
  const dim = document.getElementById('dim-ctl');
  if (dim) {
    dim.addEventListener('click', dimClick);
    dim.addEventListener('change', dimChange);
  }
  wireSettingsNav();
}

/* ---- Settings: Dim hours (Display card) ---- */

/* Repaint the Dim hours rows from the latest hub payload, but never while
   one of its time pickers is open: a 60 s poll would snap it shut. */
function renderDimSettings(data) {
  const host = document.getElementById('dim-ctl');
  if (!host) return;
  const focused = document.activeElement;
  if (focused && focused.tagName === 'SELECT' && host.contains && host.contains(focused)) return;
  host.innerHTML = dimCardHtml(data);
}

/* Save a change; true when the hub took it. Either way the next poll
   repaints the rows from what the hub really holds. */
async function saveDimHours(patch) {
  let ok = true;
  try {
    await j('/api/dim-hours', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  } catch (err) {
    ok = false;
    showToast(err.message || 'Couldn’t save the dim hours.');
  }
  await poll();   // every screen follows the hub; this one repaints now
  return ok;
}

async function dimClick(e) {
  const b = e.target.closest('[data-dim-set]');
  if (b) await saveDimHours({ on: b.dataset.dimSet === 'on' });
}

async function dimChange(e) {
  const t = e.target;
  const key = t.matches('[data-dim-start]') ? 'start' : (t.matches('[data-dim-end]') ? 'end' : '');
  if (!key) return;
  // Let go of focus first: renderDimSettings skips a repaint under a focused
  // picker, so without this the summary line kept the old times.
  if (t.blur) t.blur();
  if (!(await saveDimHours({ [key]: t.value }))) {
    // refused: show what is really saved, even if the repaint can't run
    t.value = dimHoursOf(hubData)[key];
  }
}

/* The Settings menu: a sticky row of section buttons at the top of the
   Settings scroller (owner request, 2026-11-26: Settings was one long
   scroll). A tap scrolls to that card (each card's scroll-margin-top
   clears the menu); the button for the section in view is lit as you scroll. */
const SETTINGS_SECTIONS = [
  ['settings-display', 'Display'],
  ['settings-looks', 'Looks'],
  ['settings-screen', 'This screen'],
  ['settings-features', 'Features'],
  ['rewards-card', 'Chore wallet'],
  ['backups-card', 'Backups'],
  ['help-card', 'How it works'],
];

function settingsNavHtml() {
  return `<nav class="settings-nav" aria-label="Settings sections"><div class="settings-strip">`
    + SETTINGS_SECTIONS.map(([id, label], i) =>
      `<button type="button" data-settings-go="${id}"${i === 0 ? ' class="on" aria-current="true"' : ''}>${label}</button>`).join('')
    + `</div></nav>`;
}

/* Where the sideways strip should scroll so the lit button is in sight, or the
   current position when it already is. A button cut off, or tucked under an
   edge fade (within 16px of an end that has more beyond it), is centered, clamped to the strip.
   Pure; all numbers are px inside the strip's own scroll space. */
function settingsNavScrollTarget(chipLeft, chipWidth, scrollLeft, viewWidth, scrollWidth) {
  const max = Math.max(0, scrollWidth - viewWidth);
  if (max === 0) return 0;
  // only a side with more beyond it has a fade to hide under
  const leftEdge = scrollLeft > 2 ? 16 : 0;
  const rightEdge = scrollLeft < max - 2 ? 16 : 0;
  const seen = chipLeft >= scrollLeft + leftEdge
    && chipLeft + chipWidth <= scrollLeft + viewWidth - rightEdge;
  if (seen) return scrollLeft;
  const centered = chipLeft + chipWidth / 2 - viewWidth / 2;
  return Math.min(max, Math.max(0, Math.round(centered)));
}

/* Which sides of the strip have more buttons beyond them (fade shown there). */
function settingsNavFades(scrollLeft, clientWidth, scrollWidth) {
  return {
    left: scrollLeft > 2,
    right: scrollLeft + clientWidth < scrollWidth - 2,
  };
}

/* Which section is in view: the last card whose top (relative to the
   scroller's top edge) has reached the bottom of the menu. Before the first
   card passes it, the first is lit. */
function settingsNavActive(tops, navBottom) {
  let active = 0;
  tops.forEach((t, i) => { if (t <= navBottom) active = i; });
  return active;
}

// The button last tapped, and when: while its smooth scroll runs (and when the
// last, short cards can't reach the menu) the tapped button stays lit.
let settingsGoAt = { id: '', t: 0 };

function settingsGo(id) {
  const card = document.getElementById(id);
  if (!card || !card.scrollIntoView) return;
  settingsGoAt = { id, t: Date.now() };
  const reduce = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
}

function paintSettingsFades(strip) {
  const f = settingsNavFades(strip.scrollLeft, strip.clientWidth, strip.scrollWidth);
  if (!strip.classList) return;
  strip.classList.toggle('fade-l', f.left);
  strip.classList.toggle('fade-r', f.right);
}

function wireSettingsNav() {
  // Each open (and each repaint) starts fresh: a tap from an earlier visit
  // must not steer the highlight now (review, 2026-11-26).
  settingsGoAt = { id: '', t: 0 };
  const host = document.getElementById('settings-full');
  const scroller = host && host.parentElement;
  if (!scroller || !scroller.addEventListener) return;
  // renderSettingsFull replaces the menu on every repaint, so the painter
  // looks the live menu up each time instead of holding the first one.
  const paint = () => {
    scroller._settingsNavQueued = false;
    const live = document.getElementById('settings-full');
    const nav = live && live.querySelector && live.querySelector('.settings-nav');
    if (!nav || !scroller.getBoundingClientRect) return;
    const top = scroller.getBoundingClientRect().top;
    const navBottom = nav.getBoundingClientRect().bottom - top;
    const tops = SETTINGS_SECTIONS.map(([id]) => {
      const el = document.getElementById(id);
      return el ? el.getBoundingClientRect().top - top : Infinity;
    });
    // at the very bottom the last short cards can never reach the menu
    const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
    const tapped = SETTINGS_SECTIONS.findIndex(([id]) => id === settingsGoAt.id);
    let active = settingsNavActive(tops, navBottom + 8);
    if (tapped >= 0 && Date.now() - settingsGoAt.t < 1500) active = tapped;
    else if (atEnd) active = tapped > active ? tapped : SETTINGS_SECTIONS.length - 1;
    nav.querySelectorAll('[data-settings-go]').forEach((btn, i) => {
      btn.classList.toggle('on', i === active);
      if (i === active) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    });
    const strip = nav.querySelector('.settings-strip') || nav;
    const lit = nav.querySelector('.on');
    const sRect = strip.getBoundingClientRect();
    if (lit && strip.scrollWidth > strip.clientWidth) {
      // the phone's menu scrolls sideways: keep the lit button in sight, and
      // glide there (or jump, with reduced motion or on the first paint)
      const lRect = lit.getBoundingClientRect();
      const left = lRect.left - sRect.left + strip.scrollLeft;
      const want = settingsNavScrollTarget(left, lRect.width, strip.scrollLeft,
        strip.clientWidth, strip.scrollWidth);
      if (want !== strip.scrollLeft) {
        const reduce = window.matchMedia
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const glide = !reduce && strip._settingsSeen === true;
        if (strip.scrollTo) strip.scrollTo({ left: want, behavior: glide ? 'smooth' : 'auto' });
        else strip.scrollLeft = want;
      }
    }
    // the strip is replaced on every repaint: wire its own scroll once
    if (!strip._settingsFades) {
      strip._settingsFades = true;
      strip.addEventListener('scroll', () => paintSettingsFades(strip), { passive: true });
    }
    paintSettingsFades(strip);
    if (sRect.width > 0) strip._settingsSeen = true;   // laid out now: later moves may glide
  };
  if (!scroller._settingsNav) {
    scroller._settingsNav = true;
    scroller.addEventListener('scroll', () => {
      if (scroller._settingsNavQueued) return;
      scroller._settingsNavQueued = true;
      requestAnimationFrame(() => scroller._settingsNavPaint());
    }, { passive: true });
  }
  scroller._settingsNavPaint = paint;
  paint();   // a repaint mid-scroll lights the right section straight away
  // The overlay is not laid out until it opens (a moment after this paints),
  // so measure once more then, and again when the phone turns.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scroller._settingsNavPaint());
  if (!scroller._settingsResize && window.addEventListener) {
    scroller._settingsResize = true;
    window.addEventListener('resize', () => scroller._settingsNavPaint());
  }
}

/* What the help needs to know about this wall, from the last hub payload:
   which features are on (chores and to-dos fail open through featureEnabled,
   so a slow first poll never hides them), each integration's health, where
   the To-Do list really comes from (todoSourceOf, as the card decides), and
   the backup block. `known` is false until a payload with integrations lands. */
function helpContext() {
  const list = (hubData && hubData.integrations) || lastIntegrations || [];
  const enabled = new Set(list.filter((i) => i.enabled).map((i) => i.id));
  ALWAYS_ON_FEATURES.forEach((id) => { if (featureEnabled(id)) enabled.add(id); });
  const status = {};
  list.forEach((i) => { status[i.id] = i.status || null; });
  const ic = list.find((i) => i.id === 'icloud_caldav');
  return {
    known: list.length > 0,
    enabled,
    // the calendar card's own rule (any calendar source on), so the help's
    // Calendar topic and the card can't disagree
    calendarOn: TAB_FEATURES.cal.some((id) => enabled.has(id)),
    status,
    todoSource: todoSourceOf(hubData),
    todoReadonly: !ic || ic.readonly !== false,
    backup: (hubData && hubData.backup) || null,
    wallet: (hubData && hubData.wallet) || null,
    dim: (hubData && hubData.dim) || null,
  };
}

/* The help list's markup: the topics, with a short line while this wall's
   feature list hasn't arrived (the always-on topics still show), or a plain
   one when the first poll failed and the hub can't be reached. */
function helpListHtml(openIds) {
  const ctx = helpContext();
  let note = '';
  if (!ctx.known) {
    const down = document.body && document.body.dataset && document.body.dataset.conn === 'down';
    note = `<div class="settings-sub">${escapeHtml(down ? HELP_UNREACHABLE : HELP_LOADING)}</div>`;
  }
  return note + helpHtml(helpTopics(ctx), openIds);
}

/* The first Settings paint's help markup; a throw leaves an empty list
   (renderHelpList fills it on the next poll) instead of blanking Settings. */
function safeHelpListHtml() {
  try { return helpListHtml(new Set()); } catch (e) {
    console.error('help list paint failed', e);
    return '';
  }
}

/* Repaint the help list in place when the hub's data changes (every poll,
   a feature switch, a To-Do source switch, a failed first poll), keeping
   open topics open. Skips the write when nothing changed, so the 60s poll
   never steals focus or a tap. A no-op when Settings isn't showing. Never
   throws: the help is not worth breaking the caller over. */
function renderHelpList() {
  try {
    const host = document.getElementById('help-list');
    if (!host) return;
    const openIds = new Set((host.querySelectorAll ? Array.from(host.querySelectorAll('details[open]')) : [])
      .map((d) => (d.dataset && d.dataset.help) || (d.getAttribute && d.getAttribute('data-help')))
      .filter(Boolean));
    const html = helpListHtml(openIds);
    if (host.dataset && host.dataset.helpMarkup === html) return;
    host.innerHTML = html;
    if (host.dataset) host.dataset.helpMarkup = html;
  } catch (e) {
    console.error('help list repaint failed', e);
  }
}

/* Open Settings at the How it works card (the gear popover's link). */
function openHelp() {
  closeThemePop();
  openOverlay('settings');
  const card = document.getElementById('help-card');
  if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start' });
}

/* The To-Do source picker inside the Integrations card: choose whether the
   To-Do surface reads the local whiteboard or iCloud Reminders. Shown only when
   CalDAV is available at all (an icloud_caldav entry exists) — there's nothing
   to pick otherwise. Its own host + render fn (like renderIntegrations /
   renderCaldavPanel) so a source switch can repaint just this row without the
   collections re-fetch renderSettingsFull does. */
function renderTodoSourcePicker() {
  const host = document.getElementById('todo-source-ctl');
  if (!host) return;
  const caldav = caldavIntegration();
  if (!caldav) { host.innerHTML = ''; return; }
  const source = (hubData && hubData.todo_source) || 'local';
  const readonly = caldav.readonly !== false;   // server default is 1-way (true)
  // iCloud chosen but still read-only: reminders show but can't be checked off
  // until two-way is on. The Sync direction toggle sits just below in this card.
  const hint = (source === 'icloud' && readonly)
    ? `<div class="hint">Reminders show read-only until you set Sync direction to 2-way, below.</div>`
    : '';
  host.innerHTML = `<div class="settings-row">${tipLabelHtml('To-Do list')}`
    + `<div class="segmented" role="group" aria-label="To-Do list source">`
    + `<button class="seg-btn${source === 'local' ? ' active' : ''}" type="button" data-todo-source="local">On this hub</button>`
    + `<button class="seg-btn${source === 'icloud' ? ' active' : ''}" type="button" data-todo-source="icloud">iCloud</button>`
    + `</div></div>${hint}`;
}

async function setTodoSource(source) {
  if (source === ((hubData && hubData.todo_source) || 'local')) return;   // no-op tap
  const r = await attemptTodo('/api/todo-source', 'PATCH', { source });
  if (!r.ok) { showToast('Couldn’t switch the To-Do list — check the hub and tap again.'); return; }
  await poll();                 // hubData.todo_source updates; the home card repaints
  renderTodoSourcePicker();     // reflect the new selection + read-only hint
  renderHelpList();             // the To-Do topic follows the source
  if (todosViewActive()) await renderTodosFull();   // repaint the open full view for the new source
}

/* The live icloud_caldav entry from /api/hub's `integrations` list (or
   lastIntegrations before the first poll lands), or null when no credentials
   are stored yet. Shared by renderCaldavPanel and fetchCaldavCollections so
   both agree on what "connected" means. */
function caldavIntegration() {
  const list = (hubData && hubData.integrations) || lastIntegrations || [];
  return list.find((it) => it.id === 'icloud_caldav') || null;
}

/* The iCloud (CalDAV) account panel inside the Integrations card. Markup
   comes from common.js caldavPanelHtml (pure, tested); this just supplies the
   live integration entry + the transient UI state and writes the result.
   Deliberately NOT called from poll(): unlike the plain integrations switch
   list (which is safe to redraw every 60s), the not-connected state holds
   live text-input fields the operator may be mid-typing into, and refreshing
   it on a timer would wipe an in-progress Apple ID / password. It's refreshed
   explicitly instead, after every action that can change what it should show
   (connect, disconnect, test, the enable switch, the readonly toggle, a
   Calendars-picker fetch/toggle) and once up front when the Settings overlay
   opens. */
function renderCaldavPanel() {
  const host = document.getElementById('caldav-panel');
  if (!host) return;
  const userInput = document.getElementById('caldav-user-input');
  if (userInput) caldavUi.user = userInput.value;   // keep the typed Apple ID
  host.innerHTML = caldavPanelHtml(caldavIntegration(), caldavUi);
}

/* GET the discovered iCloud calendars + reminder lists for the connected
   panel's Calendars picker. Fire-and-forget from renderSettingsFull (panel
   open) and testCaldavConnection (a test just ran a sync, which can surface
   new calendars), the same un-awaited "refresh a data source in the
   background" pattern this file already uses for fetchWeather/fetchClimate,
   and awaited directly by toggleCaldavCollection, which needs the refreshed
   list before it re-renders. Guarded: not connected, or any fetch failure,
   just leaves the list empty, which caldavCollectionsHtml renders as its own
   empty state - never throws out of a render-triggering call. */
async function fetchCaldavCollections() {
  if (!caldavIntegration()) {
    caldavUi.collections = [];
    caldavUi.collectionsError = false;
    renderCaldavPanel();
    return;
  }
  try {
    const r = await j('/api/integrations/icloud_caldav/collections');
    caldavUi.collections = (r && Array.isArray(r.collections)) ? r.collections : [];
    caldavUi.collectionsError = false;
  } catch (e) {
    // Same rule fetchCalWindow (above) follows for the calendar feed: keep
    // whatever list was last shown rather than wiping it to empty, and log +
    // flag the failure so it can't be confused with a genuinely empty
    // account. Without this, a transient network blip renders the exact same
    // "No calendars found yet" copy as zero calendars actually existing -
    // caldavCollectionsHtml uses collectionsError to tell the two apart.
    console.warn('caldav collections refresh failed; keeping the last list shown', e);
    caldavUi.collectionsError = true;
  }
  renderCaldavPanel();
}

/* Show/hide one iCloud calendar or reminder list on the wall. id contains a
   colon (e.g. "caldav:ab12"), so it's encodeURIComponent'd into the URL path;
   caldavCollectionsHtml separately escapeHtml's it into the data attribute
   this reads from - two different sinks, two different encodings. On a
   failed PATCH the switch must NOT flip (attemptTodo never throws, so the
   check reads .ok, same fix as toggleIntegration above). */
async function toggleCaldavCollection(id) {
  const cur = (caldavUi.collections || []).find((c) => String(c.id) === id);
  if (!cur) return;
  const r = await attemptTodo(
    '/api/integrations/icloud_caldav/collections/' + encodeURIComponent(id),
    'PATCH', { enabled: !cur.enabled });
  if (!r.ok) { showToast('Couldn’t save — check the hub and tap again.'); return; }
  await fetchCaldavCollections();
}

/* Store the operator-entered iCloud credentials (POST, server-side file,
   never echoed back), then re-poll so the panel flips to the connected view,
   and auto-run a Test so they immediately see whether they typed the right
   app-specific password rather than finding out on the next sync. */
async function connectCaldav() {
  const userInput = document.getElementById('caldav-user-input');
  const pwInput = document.getElementById('caldav-pw-input');
  const user = ((userInput && userInput.value) || '').trim();
  const pw = (pwInput && pwInput.value) || '';
  if (!user || !pw) {
    caldavUi.formError = 'Enter both the Apple ID and the app-specific password.';
    renderCaldavPanel();
    return;
  }
  caldavUi.formError = '';
  caldavUi.connecting = true;
  renderCaldavPanel();
  try {
    await j('/api/integrations/icloud_caldav/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user, app_password: pw }),
    });
  } catch (e) {
    caldavUi.connecting = false;
    showToast(e.message || 'Couldn’t connect - check the Apple ID and password.');
    renderCaldavPanel();
    return;
  }
  // The password's only job was to reach that POST body. Blank it the instant
  // the request succeeds; never rely solely on the next render to clear it.
  // The Connecting… redraw replaced both inputs, so blank the live ones too,
  // and drop the Apple ID draft: nothing should prefill a later form.
  [pwInput, document.getElementById('caldav-pw-input'),
    document.getElementById('caldav-user-input')].forEach((el) => { if (el) el.value = ''; });
  caldavUi.user = '';
  caldavUi.connecting = false;
  await poll();   // hubData.integrations now carries icloud_caldav + its account
  renderCaldavPanel();
  await testCaldavConnection();
}

/* POST /api/integrations/icloud_caldav/test never throws on a bad sign-in
   (it reports needs_auth/error in the 200 body); only a network-level
   failure lands in the catch, folded into the same {ok:false, error} shape
   so caldavTestMessage has one contract to format either way. */
async function testCaldavConnection() {
  caldavUi.testing = true;
  renderCaldavPanel();
  let result;
  try {
    result = await j('/api/integrations/icloud_caldav/test', { method: 'POST' });
  } catch (e) {
    result = { ok: false, error: e.message || 'Couldn’t reach the hub.' };
  }
  caldavUi.testing = false;
  caldavUi.testResult = result;
  renderCaldavPanel();
  // A test just ran (or attempted) a sync server-side, which can surface new
  // calendars/reminder lists - refresh the Calendars picker independently of
  // the result text above, which is already showing.
  fetchCaldavCollections();
}

async function disconnectCaldav() {
  const r = await attemptTodo('/api/integrations/icloud_caldav/credentials', 'DELETE');
  if (!r.ok) { showToast('Couldn’t disconnect - check the hub and try again.'); return; }
  caldavUi.testResult = null;   // stale "connected" test result would be misleading now
  caldavUi.formError = '';
  caldavUi.collections = [];   // stale calendar list would be misleading too
  caldavUi.collectionsError = false;
  await poll();
  renderCaldavPanel();
}

async function setCaldavReadonly(readonly) {
  const r = await attemptTodo('/api/integrations/icloud_caldav', 'PATCH', { readonly });
  if (!r.ok) { showToast('Couldn’t save — check the hub and tap again.'); return; }
  await poll();
  renderCaldavPanel();
}

function closeThemePop() {
  const pop = document.getElementById('theme-pop');
  const gear = document.getElementById('wall-gear');
  if (pop) pop.classList.remove('open');
  if (gear) gear.setAttribute('aria-expanded', 'false');
}

// The ↻ button. Asks the hub to pull fresh calendars BEFORE the reload, so the
// page that comes back shows current data instead of whatever the 5-minute
// background sync last fetched. The reload happens whatever the sync does (a
// slow Google, an error answer), as long as the hub itself answers; with the
// hub down the wall stays as it is and says so. The button is never dead.
// Taps while it works are ignored, and the button shows it is working.
const WALL_SYNC_WAIT_MS = 10000;   // under j()'s 12 s: never leave the wall hanging
const WALL_RELOAD_STUCK_MS = 3000; // a reload that hasn't torn the page down by now went nowhere

// Reload the page only when the hub answers first. Every reload goes through
// here: one fired while the hub is down (a power cut, a deploy restarting the
// container) lands on the browser's own error page, and that page never
// polls, so the wall stays blank until someone reloads it by hand. The
// current page keeps polling and recovers on its own, so holding back is
// always the safe side. Resolves true when it reloaded (or one is already
// under way). `why` goes to the console so a held reload is findable from the
// kiosk inspector. Callers that arrive while a check is out share the CHECK
// only; each then applies its own `stillOk` (asked once the hub answers: the
// check can take up to 12 s and the wall may have become busy meanwhile), and
// `beforeReload` runs only when the reload really fires. Resolves to what
// happened: 'reloaded', 'reloading' (one is already under way), 'hub-down' or
// 'busy'.
const HUB_RELOAD_GUARD_MS = 20000;  // a reload that has not torn the page down by now went nowhere
let hubReloading = false;
let hubProbe = null;
async function reloadIfHubAnswers(why, { stillOk, beforeReload } = {}) {
  if (hubReloading) return 'reloading';
  if (!hubProbe) {
    hubProbe = j('/api/version', { cache: 'no-store' }).then(() => true, (e) => {
      console.warn(`reload (${why}) held: the hub did not answer`, e);
      return false;
    }).finally(() => { hubProbe = null; });
  }
  if (!(await hubProbe)) return 'hub-down';
  if (hubReloading) return 'reloading';
  if (stillOk && !stillOk()) {
    console.warn(`reload (${why}) held: the wall became busy while the hub was checked`);
    return 'busy';
  }
  hubReloading = true;
  try { if (beforeReload) beforeReload(); } catch (e) { console.warn(`reload (${why}): a step before it failed`, e); }
  location.reload();
  // A reload that went nowhere (a page restored from bfcache) must not block
  // every later one; a real reload tears this timer down with the page.
  setTimeout(() => { hubReloading = false; }, HUB_RELOAD_GUARD_MS);
  return 'reloaded';
}
let wallRefreshing = false;
// What the hub said about a refresh-button sync that did not fully succeed, in
// words. "error" can be a partial failure (one calendar failed, the others
// synced), so it must not read as "nothing ran".
function wallSyncNote(r) {
  const why = {
    demo: 'skipped (demo mode)',
    cooldown: 'skipped (the last one was under 15 s ago)',
    busy: 'skipped (another sync was already running)',
    error: 'ran with an error (one or more calendars may not have updated)',
  }[r.reason] || `did not succeed (reason: ${r.reason})`;
  return `refresh: calendar sync ${why}${r.needs_auth ? '; the Google sign-in has expired' : ''}:`;
}
async function refreshWall(btn) {
  if (wallRefreshing) return;
  wallRefreshing = true;
  if (btn) { btn.classList.add('is-syncing'); btn.setAttribute('aria-busy', 'true'); }
  let timer = null;
  try {
    const opts = { method: 'POST' };
    if (typeof AbortController !== 'undefined') {
      const ac = new AbortController();
      timer = setTimeout(() => ac.abort(), WALL_SYNC_WAIT_MS);
      opts.signal = ac.signal;
    }
    const r = await j('/api/calendar/sync', opts);
    // The wall shows nothing about why; leave the reason where a person
    // debugging a stale wall (remote inspector, kiosk console) can find it.
    if (r && r.synced === false) console.warn(wallSyncNote(r), r);
  } catch (e) {
    console.warn('refresh: calendar sync failed; reloading anyway', e);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
  // A reload while the hub is down swaps the wall for the browser's error page,
  // which never comes back on its own (2026-11-22 power cut). Reload only once
  // the hub answers; otherwise keep the current page, which keeps polling.
  // A tap is a person asking for a reload now: a guard left by an earlier
  // reload that went nowhere must not swallow it.
  hubReloading = false;
  try {
    if ((await reloadIfHubAnswers('refresh')) === 'hub-down') {
      showToast("The hub isn't answering, so the wall stayed as it was.");
    }
  } catch (e) {
    console.warn('refresh: the reload step failed', e);
  }
  // A reload that goes nowhere (offline kiosk, a page restored from bfcache),
  // or one held back above, would leave the button busy and dead. A real
  // reload tears all this down.
  setTimeout(() => {
    wallRefreshing = false;
    if (btn) { btn.classList.remove('is-syncing'); btn.setAttribute('aria-busy', 'false'); }
  }, WALL_RELOAD_STUCK_MS);
}

// Separate delegated listener (the big one above owns the dashboard surfaces):
// the gear popover, the Settings overlay's Display + Integrations controls
// (same data-* attributes, generalized below to match either surface), and
// the iCloud CalDAV panel's actions.
document.addEventListener('click', (e) => {
  const pop = document.getElementById('theme-pop');
  // A Settings ⓘ: open its explanation under the label, or close it. First,
  // so a tip beside a switch's name never flips the switch.
  const tip = e.target.closest('[data-tip]');
  if (tip) { toggleInfoTip(tip.dataset.tip); return; }
  // Refresh button: sync the calendars, then reload the wall (also picks up a
  // new deploy and unsticks a stale page).
  const refreshBtn = e.target.closest('#wall-refresh');
  if (refreshBtn) { refreshWall(refreshBtn); return; }
  const gear = e.target.closest('#wall-gear');
  if (gear && pop) {
    const open = pop.classList.toggle('open');
    gear.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { reflectThemeControls(); armIdle(); }   // a popover left open drifts shut too
    return;
  }
  // Any [data-open-settings] control: the popover's "All settings" row (close
  // the quick popover first — it sits at a higher z-index than the full-screen
  // overlay and would otherwise float over it) AND the all-off empty-state's
  // "Open Settings" button (no popover open there, closeThemePop is a no-op).
  if (e.target.closest('[data-open-help]')) { openHelp(); return; }
  const go = e.target.closest('[data-settings-go]');
  if (go) { settingsGo(go.dataset.settingsGo); return; }
  if (e.target.closest('[data-open-settings]')) {
    closeThemePop();
    openOverlay('settings');
    return;
  }
  // Theme/Accent/Columns: scoped to '.theme-ctl [...]', not bare '[...]'.
  // NOT #theme-pop specifically (the Settings overlay renders its own copy
  // of these same buttons, see renderSettingsFull), but still narrowed to
  // "inside a .theme-ctl", the wrapper both surfaces use, so an unrelated
  // future element elsewhere on the page can't accidentally wire into
  // setTheme/setAccent/setColumns just by reusing one of these attribute
  // names for something else.
  const t = e.target.closest('.theme-ctl [data-theme-set]');
  if (t) { setTheme(t.dataset.themeSet); reflectThemeControls(); return; }
  const a = e.target.closest('.theme-ctl [data-c]');
  if (a) {
    // While a seasonal look paints it owns the accent: the swatches are dimmed
    // and pointer-dead in CSS, and this stops a keyboard press from saving a
    // change nobody can see (the note under the swatches says why).
    const look = document.documentElement.getAttribute('data-look');
    if (look && look !== 'none') return;
    setAccent(a.dataset.c); reflectThemeControls(); return;
  }
  const c = e.target.closest('.theme-ctl [data-cols-set]');
  if (c) { setColumns(c.dataset.colsSet); reflectThemeControls(); return; }
  // Layout (Auto/Desktop): scoped to '.theme-ctl [...]' like the controls above,
  // so a tap works in either the gear popover or the Settings overlay's copy.
  const ly = e.target.closest('.theme-ctl [data-layout-set]');
  if (ly) { setLayout(ly.dataset.layoutSet); reflectThemeControls(); return; }
  // Auto-return On/Off. Re-arm on the spot when an overlay is open, so flipping
  // it OFF clears the pending return-home timer (and ON re-arms it) immediately,
  // not only on the next interaction.
  const ir = e.target.closest('.theme-ctl [data-idle-set]');
  if (ir) { setIdleReturn(ir.dataset.idleSet); reflectThemeControls(); armIdle(); return; }
  // Seasonal looks: Off/On (popover + Settings), and a look tile (Settings),
  // which picks that season's look and turns seasons on.
  const ss = e.target.closest('.theme-ctl [data-season-set]');
  if (ss) { if (typeof setSeason === 'function') setSeason(ss.dataset.seasonSet); reflectThemeControls(); return; }
  // Settings mode: Calendar drops any pin; Pick one keeps the look already
  // pinned (Off hides a pin without forgetting it), else what shows now, else
  // the season in force's look, else the next season's, until changed.
  const sm = e.target.closest('.theme-ctl [data-season-mode]');
  if (sm) {
    if (sm.dataset.seasonMode === 'calendar') {
      if (typeof followCalendar === 'function') followCalendar();
    } else if (typeof setSeasonLook === 'function') {
      const shown = document.documentElement.getAttribute('data-look');
      const now = typeof activeSeason === 'function' ? activeSeason() : null;
      const next = typeof nextSeason === 'function' ? nextSeason() : null;
      const pinned = typeof pinnedLook === 'function' ? pinnedLook() : null;
      const look = pinned
        || (shown && shown !== 'none' && shown)
        || (now && pickedLook(now))
        || (next && pickedLook(next.id));
      if (look) setSeasonLook(look);
      else console.warn('season: Pick one found no look to keep');
    }
    reflectThemeControls();
    return;
  }
  const lp = e.target.closest('.theme-ctl [data-look-pick]');
  if (lp) { if (typeof setSeasonLook === 'function') setSeasonLook(lp.dataset.lookPick); reflectThemeControls(); return; }
  // Integrations switch list: also unscoped now that it only ever renders
  // inside the Settings overlay (#integrations-ctl), never the popover.
  const ig = e.target.closest('[data-integ-toggle]');
  if (ig) { toggleIntegration(ig.dataset.integToggle); return; }
  // To-Do source picker (local vs iCloud), shown in the Integrations card.
  const ts = e.target.closest('[data-todo-source]');
  if (ts) { setTodoSource(ts.dataset.todoSource); return; }
  // iCloud (CalDAV) panel actions. (No data-caldav-enable-toggle: the panel
  // deliberately has no second enable switch; see caldavPanelHtml.)
  if (e.target.closest('[data-caldav-connect]')) { connectCaldav(); return; }
  if (e.target.closest('[data-caldav-disconnect]')) { disconnectCaldav(); return; }
  if (e.target.closest('[data-caldav-test]')) { testCaldavConnection(); return; }
  const ro = e.target.closest('[data-caldav-readonly]');
  if (ro) { setCaldavReadonly(ro.dataset.caldavReadonly === '1'); return; }
  const cc = e.target.closest('[data-caldav-collection-toggle]');
  if (cc) { toggleCaldavCollection(cc.dataset.caldavCollectionToggle); return; }
  // a tap anywhere outside an open popover dismisses it
  if (pop && pop.classList.contains('open') && !e.target.closest('#theme-pop')) {
    closeThemePop();
  }
});

// Escape closes the topmost layer, one per press: the gear popover (T5a,
// parity with the outside-tap; it floats above everything), then the delete
// confirm, the chore/person editor and the event card (stacked in that order
// over the overlay), then the full-screen overlay itself.
document.addEventListener('keydown', (e) => {
  // Enter in the parent PIN box answers it, like tapping OK
  if (e.key === 'Enter' && e.target && e.target.id === 'pin-input') {
    e.preventDefault();
    closePinPrompt(e.target.value.trim());
    return;
  }
  if (modalShown('year-review') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    stepYear(e.key === 'ArrowRight' ? 1 : -1);
    return;
  }
  if (e.key !== 'Escape') return;
  const pop = document.getElementById('theme-pop');
  if (pop && pop.classList.contains('open')) {
    closeThemePop();
    const gear = document.getElementById('wall-gear');
    if (gear) { try { gear.focus({ preventScroll: true }); } catch (err) { /* not focusable */ } }
    return;
  }
  if (modalShown('streak-moment')) { closeMoment(true); return; }
  if (modalShown('year-review')) { closeYear(); return; }
  if (modalShown('pin-modal')) { closePinPrompt(null); return; }
  if (modalShown('confirm-modal')) { closeDeleteConfirm(); return; }
  if (modalShown('chore-modal')) { closeChoreEditor(); return; }
  if (modalShown('ev-modal')) { closeEventDetail(); return; }
  if (openView) closeAllOverlays();
});

/* ---- Version readout (debug/ops) --------------------------------------
   A quiet "family-hub v<version>" line in the Settings overlay, from
   /api/version — so you can see what's actually deployed without a shell. Not
   a feature surface: no changelog, no panel. Fail-soft — a failed fetch just
   leaves the line blank. The changelog itself lives on GitHub. */
let appVersion = null;

// Paint the version into the Settings overlay's line, whenever both the fetched
// version and the (re-rendered) element are present.
function paintVersion() {
  const el = document.getElementById('settings-version');
  if (el) el.textContent = appVersion ? `family-hub v${appVersion}` : '';
}

function initVersion() {
  // Returns the chain so tests can await it; production ignores the return.
  return fetch('/api/version')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('bad status'))))
    .then((d) => { appVersion = d && d.version; paintVersion(); })
    .catch(() => { /* offline / error page / pre-deploy — line stays blank */ });
}

/* ---- iOS Chrome tab-bar gap: self-heal reload + diagnostics -------------

   The bug (#45/#53/#80 saga): on iPhone Chrome, a backgrounded hub tab comes
   back with the phone tab bar stuck ~80px up the screen over a black gap. Only
   a manual reload fixes it; rotation does not. Root cause (high confidence, see
   docs/plans/2026-08-30-ios-chrome-tabbar-gap-plan.md): the wrong height lives
   in Chrome's PER-TAB toolbar-inset bookkeeping (≈78pt = 44pt toolbar + 34pt
   home indicator), which survives tab restore. Every layout Chrome hands the
   page is consistently short, so innerHeight / visualViewport / clientHeight
   all agree on the wrong number and NO measurement the page makes can reveal
   the true glass — which is why three CSS/JS height fixes failed. A reload
   resets Chrome's tab state; that is the only thing that clears it.

   So this does NOT size the shell from a measurement (the shell stays
   position:fixed; inset:0 per the CLAUDE.md rule — nothing here touches its
   height). It only decides, conservatively, whether to reload ONCE when it
   detects the stuck-short state on wake, and it logs the raw numbers to the box
   so the next occurrence is read, not guessed.

   Safety: at most ONE reload per distinct short height per tab session
   (bucketed, in sessionStorage) — if a reload does not cure the height we
   accept it and never reload for that value again, so there is no loop. Never
   reloads while a field is focused or holds unsaved text. A kill switch
   (localStorage 'fh-selfheal-off' = '1') disables the reload entirely without a
   deploy. */

// Shortfall (learned-tall-height minus current innerHeight, px) that counts as
// "the bug". Chosen ABOVE the ~44px a normal Chrome top toolbar adds/removes on
// scroll (so ordinary bar show/hide never triggers a reload) and at/under the
// ~78px the stuck inset removes. If the live diag shows a different real gap on
// iOS 26, tune this one constant.
const SELFHEAL_MIN_SHORTFALL_PX = 60;
// The viewport must still be short this long after a wake before we act — iOS
// often settles the viewport with NO event, so we re-measure after a delay
// rather than trusting the wake-instant height (the #53 lesson).
const SELFHEAL_SETTLE_MS = 1500;
// localStorage keys for the largest steady innerHeight this device has shown,
// per orientation. The healthy (toolbar-collapsed) height is the tallest we
// ever see; the stuck state is shorter, so it can never raise these.
const SELFHEAL_MAX_KEY = 'fh-vh-max';   // + ':portrait' / ':landscape'
// Loop guards (belt AND suspenders, both in sessionStorage so they survive the
// reload but reset on a new tab session): never two reloads closer than this,
// and never more than this many in one tab session. Between them, no amount of
// viewport jitter or flapping can produce a reload loop — the worst case is a
// few spaced-out reloads, then it holds. The per-height one-shot below stops
// the common same-height case even sooner.
const SELFHEAL_MIN_RELOAD_GAP_MS = 20000;
const SELFHEAL_MAX_RELOADS = 8;
// Reasons that are the steady, healthy, high-frequency outcome — not worth a
// network report on every scroll-driven wake, and reporting them would flush
// the real events out of the box's bounded buffer. Every OTHER reason
// (reload, every hold:*, skip:no-baseline) IS reported.
const SELFHEAL_STEADY = new Set(['ok:height-normal', 'skip:not-mobile', 'skip:standalone']);

function selfhealOrientation() {
  return window.innerHeight >= window.innerWidth ? 'portrait' : 'landscape';
}

// Only relevant in the phone app-shell (the fixed-inset flex column). The wall
// / desktop-forced layout has an in-flow tab bar with no browser toolbar
// interplay, so it never sees this bug — leave it alone.
function selfhealMobileActive() { return phoneLayoutActive(); }

/* Is this screen on the phone layout? The CSS split exactly: data-layout=
   "desktop" forces the wall at any width, else max-width:1000px decides.
   False where matchMedia is missing (the wall's own browser always has it). */
function phoneLayoutActive() {
  try {
    if (document.documentElement.getAttribute('data-layout') === 'desktop') return false;
    return window.matchMedia('(max-width: 1000px)').matches;
  } catch (e) { return false; }
}

function selfhealStoredMax(orient) {
  try {
    const v = parseInt(localStorage.getItem(`${SELFHEAL_MAX_KEY}:${orient}`), 10);
    return Number.isFinite(v) ? v : 0;
  } catch (e) { return 0; }
}

// Grow the learned max toward the current height, capped at screen.height so a
// bogus tall reading can never poison the baseline. Only grows — a short (stuck)
// height is ignored. Runs at steady moments, never mid-transition.
function selfhealLearnMax(orient, h) {
  try {
    const cap = (window.screen && window.screen.height) || h;
    const next = Math.min(Math.max(selfhealStoredMax(orient), h), cap);
    if (next > 0) localStorage.setItem(`${SELFHEAL_MAX_KEY}:${orient}`, String(next));
    return next;
  } catch (e) { return h; }
}

// Accept the current height as the NEW normal (lower the learned max to it).
// Called only when a reload did NOT cure the shortfall — i.e. this shorter
// height is really the glass now (a permanent iOS/Chrome UI change), not the
// transient tab-bar bug. This is the plan's "accept it and stop fighting"
// step: it stops this session reloading, and future sessions read shortfall 0
// off it. A later genuinely-tall healthy load re-grows the max via
// selfhealLearnMax, which re-arms detection if the tall glass ever returns.
function selfhealAdoptBaseline(orient, h) {
  try {
    if (h > 0) localStorage.setItem(`${SELFHEAL_MAX_KEY}:${orient}`, String(h));
  } catch (e) { /* storage unavailable — nothing to adopt */ }
}

// The raw numbers, for the diag POST, the Settings readout, and tests.
function viewportDiag() {
  const orient = selfhealOrientation();
  const vv = window.visualViewport;
  const max = selfhealStoredMax(orient);
  const inner = window.innerHeight;
  return {
    inner,
    vw: window.innerWidth,
    vv: vv ? Math.round(vv.height) : null,
    client: document.documentElement.clientHeight,
    screen: (window.screen && window.screen.height) || null,
    orient,
    learnedMax: max,
    shortfall: max ? max - inner : 0,
    mobile: selfhealMobileActive(),
    standalone: !!(window.navigator.standalone
      || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)),
    ver: appVersion || null,
  };
}

// Text-bearing input types — the only ones whose non-empty value is "unsaved
// text" a reload would drop. A pre-filled date/checkbox/etc. (e.g. the away
// admin's date picker defaulting to today) must NOT count, or it would wedge
// the self-heal permanently off.
const SELFHEAL_TEXT_TYPES = new Set(
  ['text', 'search', 'email', 'url', 'tel', 'password', 'number', '']);

// A field is focused, or a text field holds text the reload would drop. Belt
// AND suspenders: never yank the page out from under someone typing.
function selfhealHasUnsavedInput() {
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return true;
  const fields = document.querySelectorAll('input, textarea');
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const isText = f.tagName === 'TEXTAREA'
      || SELFHEAL_TEXT_TYPES.has((f.type || '').toLowerCase());
    if (isText && f.value && f.value.trim()) return true;
  }
  return false;
}

// Fire-and-forget the numbers to the box so a real occurrence is readable off
// the server instead of guessed. Never throws, never blocks the reload. Falls
// back to a keepalive fetch when sendBeacon is missing OR refuses (it returns
// false on a full queue) OR throws — so the report that matters most (the one
// sent immediately before location.reload) is not silently dropped.
function selfhealReport(diag, reason) {
  const body = JSON.stringify(Object.assign({ reason }, diag));
  try {
    if (navigator.sendBeacon
        && navigator.sendBeacon('/api/diag/viewport', new Blob([body], { type: 'application/json' }))) {
      return;
    }
  } catch (e) { /* fall through to fetch */ }
  try {
    fetch('/api/diag/viewport', { method: 'POST', body, keepalive: true,
      headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  } catch (e) { /* diagnostics must never break the page */ }
}

// The decision. Returns the reason string (also what we log). Only 'reload'
// asks for a reload, and even that waits for the hub to answer
// (reloadIfHubAnswers; a held one is reported as hold:hub-down). Every other
// path is a no-op that still gets reported so the box sees why we held off.
function selfhealEvaluate() {
  const diag = viewportDiag();
  let reason;
  let markTried = null;
  if (!diag.mobile) reason = 'skip:not-mobile';
  else if (diag.standalone) reason = 'skip:standalone';   // no toolbar exists to go stale
  else if (!diag.learnedMax) reason = 'skip:no-baseline';
  else if (diag.shortfall < SELFHEAL_MIN_SHORTFALL_PX) reason = 'ok:height-normal';
  else {
    // Genuinely short. Would we reload? Read the guards (all fail-open toward
    // NOT reloading if storage is unavailable).
    let off = false, tried = null, count = 0, last = 0;
    try { off = localStorage.getItem('fh-selfheal-off') === '1'; } catch (e) {}
    const bucket = Math.round(diag.inner / 5) * 5;
    try { tried = sessionStorage.getItem('fh-selfheal-tried'); } catch (e) {}
    try { count = parseInt(sessionStorage.getItem('fh-selfheal-count'), 10) || 0; } catch (e) {}
    try { last = parseInt(sessionStorage.getItem('fh-selfheal-last'), 10) || 0; } catch (e) {}
    const now = Date.now();
    if (off) reason = 'hold:disabled';
    else if (selfhealHasUnsavedInput()) reason = 'hold:input-active';
    else if (hubProbe) reason = 'hold:checking-hub';   // a reload's hub check is out
    else if (tried === String(bucket)) {
      // We already reloaded at this height and it is STILL short — the reload
      // did not cure it, so this shorter height is the real glass now. Accept
      // it as the new normal so we stop fighting it (this session and the
      // next), instead of looping. This is the loop's true off-ramp.
      reason = 'hold:already-tried';
      selfhealAdoptBaseline(diag.orient, diag.inner);
    }
    else if (count >= SELFHEAL_MAX_RELOADS) reason = 'hold:reload-cap';   // hard session backstop
    else if (now - last < SELFHEAL_MIN_RELOAD_GAP_MS) reason = 'hold:too-soon';  // kills any tight loop
    else {
      reason = 'reload';
      // Written only when the reload really fires (reloadIfHubAnswers runs
      // this just before it). A reload held because the hub is down never
      // counts as "tried at this height", or the next check would adopt the
      // short height as normal. A wake while the check is out holds below
      // (hold:checking-hub), so two wakes cannot both reload.
      markTried = () => {
        try {
          sessionStorage.setItem('fh-selfheal-tried', String(bucket));
          sessionStorage.setItem('fh-selfheal-count', String(count + 1));
          sessionStorage.setItem('fh-selfheal-last', String(now));
        } catch (e) { /* no session storage: the reload still fires once */ }
      };
    }
  }
  // Steady healthy outcomes are the common case on every scroll-driven wake;
  // reporting them would flood the box's bounded buffer and bury the real
  // events. Report everything else (reload + every hold + no-baseline).
  // A reload is reported once its outcome is known (just before the page
  // goes, by beacon), never as a reload that then did not happen.
  if (!SELFHEAL_STEADY.has(reason) && reason !== 'reload') selfhealReport(diag, reason);
  if (reason === 'reload') {
    reloadIfHubAnswers('self-heal', {
      beforeReload: () => { if (markTried) markTried(); selfhealReport(diag, 'reload'); },
    }).then((outcome) => {
      // Sent to a hub that just failed to answer, so it lands only if the hub
      // is back by then (a known limit of a fire-and-forget diagnostic).
      if (outcome === 'hub-down') selfhealReport(diag, 'hold:hub-down');
    }).catch((e) => console.warn('reload (self-heal) failed', e));
  }
  return reason;
}

let selfhealTimer = null;
// A wake (or first load) schedules a settled re-check. Debounced so a burst of
// pageshow/visibility/resize events collapses into one evaluation.
function selfhealOnWake() {
  if (selfhealTimer) clearTimeout(selfhealTimer);
  selfhealTimer = setTimeout(() => {
    selfhealTimer = null;
    // A healthy, settled moment is also when we learn the tall baseline.
    if (selfhealMobileActive() && !selfhealHasUnsavedInput()) {
      const orient = selfhealOrientation();
      selfhealLearnMax(orient, window.innerHeight);
      // If we came back tall, clear the one-shot so a future stuck state can heal.
      if (selfhealStoredMax(orient) - window.innerHeight < SELFHEAL_MIN_SHORTFALL_PX) {
        try { sessionStorage.removeItem('fh-selfheal-tried'); } catch (e) {}
      }
    }
    selfhealEvaluate();
  }, SELFHEAL_SETTLE_MS);
}

function initTabbarGapSelfHeal() {
  // Learn the baseline from this first healthy load, then watch every wake.
  selfhealOnWake();
  window.addEventListener('pageshow', selfhealOnWake);
  window.addEventListener('load', selfhealOnWake);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') selfhealOnWake();
  });
  window.addEventListener('orientationchange', selfhealOnWake);
  window.addEventListener('resize', selfhealOnWake);
}

// Quiet diagnostic line in the Settings overlay: the live viewport numbers, so
// the state can be read on the phone itself. Sits beside the version line.
function paintViewportDiag() {
  const el = document.getElementById('settings-viewport');
  if (!el) return;
  const d = viewportDiag();
  const mode = d.standalone ? 'home-screen app' : 'browser tab';
  el.textContent = `viewport ${d.inner}×${d.vw} · vv ${d.vv == null ? '?' : d.vv}`
    + ` · best ${d.learnedMax || '?'} · gap ${d.shortfall} · ${d.orient} · ${mode}`;
}

/* ---------------------------------------------- still glass, scroll-free ----
   On wide screens a seasonal look's glass is a ready-blurred copy of the
   photo lined up with the photo behind it (styles.css, "still glass"). It
   used to be each surface's own background with background-attachment:
   fixed, and a fixed background is repainted on EVERY scroll frame, for
   every card: on the wall (Firefox, an i3's GPU) scrolling the main page
   with Halloween on ran at about 20 frames a second (owner, 2026-10-18:
   "lag when scrolling on the main page"; measured on the wall: 51 ms a
   frame, against 17 ms with the look off). Now each glass surface holds one
   empty <i class="glass-pane"> whose ::before is position: fixed (lined up
   with the photo for free) and is clipped to the surface by the pane's
   clip-path. A fixed layer under a clip scrolls on the compositor: nothing
   repaints, and the wall measures 17 ms a frame with the look on.
   Cards are re-rendered all the time (innerHTML), so a MutationObserver
   gives every new glass surface its pane before the next paint. The pane is
   a first child with z-index -1 and no layout box (position: absolute), and
   it is an <i>, so no :first-of-type rule on the surfaces' div/button
   children shifts. */
const GLASS_SURFACES = '.wrap .card, .wrap .expand, .wrap .shead h2, .topbar';

function ensureGlassPanes(root) {
  if (!root || root.nodeType !== 1) return;
  const list = [];
  if (root.matches && root.matches(GLASS_SURFACES)) list.push(root);
  if (root.querySelectorAll) root.querySelectorAll(GLASS_SURFACES).forEach((el) => list.push(el));
  list.forEach((el) => {
    const first = el.firstElementChild;
    if (first && first.className === 'glass-pane') return;   // has its pane already
    const pane = document.createElement('i');
    pane.className = 'glass-pane';
    pane.setAttribute('aria-hidden', 'true');
    el.insertBefore(pane, el.firstChild);
  });
}

function watchGlassPanes() {
  // No observer, no panes: the surfaces keep the live blur (the still-glass
  // rules only apply under .glass-panes), never bare text on the photo.
  if (typeof MutationObserver !== 'function' || !document.body) return;
  ensureGlassPanes(document.body);
  new MutationObserver((records) => {
    records.forEach((r) => {
      // a surface whose own children were replaced lost its pane
      if (r.target.nodeType === 1 && r.target.matches && r.target.matches(GLASS_SURFACES)) ensureGlassPanes(r.target);
      r.addedNodes.forEach((n) => ensureGlassPanes(n));
    });
  }).observe(document.body, { childList: true, subtree: true });
  document.documentElement.classList.add('glass-panes');
}

watchGlassPanes();
mountSeasonScene();
watchSeasonLights();
watchCalendarRoom();
// once only: two loops on one element would fight over its transform
if (!window.__fhSpiders) {
  window.__fhSpiders = true;
  spiderWalk();
  spiderDrop();
}
tickClock();
setInterval(tickClock, 1000);
poll().then(probeCamera);
initVersion();
initTabbarGapSelfHeal();   // iOS Chrome tab-bar gap: learn baseline + self-heal on wake
fetchWeather();
fetchClimate();
fetchLaundry();
fetchFleet();
lnConnect();   // the laundry live stream (fetchLaundry stays as fallback)
setInterval(scheduledPoll, POLL_MS);
// the poll beat doubles as the stream's re-arm: lnConnect is idempotent on
// an OPEN stream and revives a CLOSED one (see lnConnect for why EventSource
// won't do that itself), so a mid-deploy 502 costs at most one poll interval
setInterval(lnConnect, POLL_MS);
setInterval(fetchWeather, POLL_MS);
setInterval(fetchClimate, POLL_MS);
setInterval(fetchLaundry, POLL_MS);
setInterval(fetchFleet, POLL_MS);
// the countdown + timer arc stay live between polls (in-place, no re-render)
setInterval(laundryTick, 30000);
setInterval(nowBeat, 30000);   // "in 12 min" counts down between polls
setInterval(scheduledProbeCamera, CAM_PROBE_MS);
