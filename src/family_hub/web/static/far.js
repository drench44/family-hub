/* The far view: what the wall shows when nobody is touching it. The clock, the
   next event, the weather, laundry and the first two cameras get big enough to
   read from across the room. The chores do not move, and one tap still checks
   one off. Off until a screen turns it on (Settings, Screen). Wall layout only.

   It is one body class (far) and one card (#far). Nothing is moved in the page:
   the cameras are the same tiles made bigger by CSS, so their video never
   restarts. farNext and farHtml are pure; the rest reads hub.js at call time. */

const FAR_AFTER_MS = 120000;   // this long without a touch
const FAR_BOOT = Date.now();   // a page that just loaded waits its turn too
const FAR_EVENING = 17;        // from here on, tomorrow's plans beat a day-long one

const farSpoken = (iso) => new Date(iso).toDateString();

/* The one event worth reading from the next room. What starts soon wins, even
   just past midnight, then what is on now, the rest of today, something all day,
   and tomorrow. In the evening tomorrow's first event goes before all day. */
function farNext(events, now, today) {
  const soon = [], on = [], allDay = [], early = [];
  const tomorrow = addDays(today, 1);
  for (const ev of events || []) {
    if (!ev) continue;
    if (ev.all_day) {
      const last = ev.end_ts ? addDays(String(ev.end_ts).slice(0, 10), -1) : String(ev.start_ts).slice(0, 10);
      if (String(ev.start_ts).slice(0, 10) <= today && last >= today) allDay.push(ev);
      else if (String(ev.start_ts).slice(0, 10) === tomorrow) early.push(ev);
      continue;
    }
    const from = Date.parse(ev.start_ts || ''), to = Date.parse(ev.end_ts || ev.start_ts || '');
    if (!Number.isFinite(from)) continue;
    if (from > now) soon.push({ from, ev });
    else if (to > now && to - from <= NOW_LONG_MS) on.push({ from, ev });
  }
  const first = (list) => list.sort((a, b) => a.from - b.from)[0];
  const next = first(soon), under = first(on);
  const title = (ev) => ev.title || 'Busy';
  const mins = next ? Math.ceil((next.from - now) / 60000) : Infinity;
  if (under && mins > NOW_SOON_MIN) return { label: 'Now', title: title(under.ev), when: `until ${fmtTime(under.ev.end_ts)}` };
  if (next && (mins <= NOW_SOON_MIN || farSpoken(next.from) === farSpoken(now))) return { label: 'Next', title: title(next.ev), when: `${fmtTime(next.ev.start_ts)}, ${nowIn(mins)}` };
  const later = next && String(next.ev.start_ts).slice(0, 10) === tomorrow
    ? { label: 'Tomorrow', title: title(next.ev), when: fmtTime(next.ev.start_ts) } : null;
  if (later && new Date(now).getHours() >= FAR_EVENING) return later;
  if (allDay.length) return { label: 'Today', title: title(allDay[0]), when: 'all day' };
  if (later) return later;
  if (early.length) return { label: 'Tomorrow', title: title(early[0]), when: 'all day' };
  return null;
}

/* The notes the full page shows in places this view hides, in words short
   enough to read from far away. Old events must never pass for today's. */
function farTrouble(cal, failed) {
  const st = (cal && cal.status) || {};
  const notSetUp = String(st.error || '').includes('not configured');
  const out = [];
  if (failed) out.push({ icon: '⚠️', title: 'Some cards are stuck', text: '' });
  if (st.needs_auth) out.push({ icon: '⚠️', title: 'Calendar sign-in expired', text: '' });
  else if (st.degraded || (st.ok === false && !notSetUp)) out.push({ icon: '⚠️', title: 'Calendar may be old', text: '' });
  return out;
}

/* A machine that is doing nothing is not news from across the room. */
function farMachines(ln) {
  if (!ln || !ln.available) return [];
  return (ln.machines || []).filter((m) => m && m.phase !== 'idle' && m.phase !== 'offline').slice(0, 2)
    // its own id: the small card's drawing is hidden, and a hidden drawing's
    // colors cannot be shared
    .map((m) => ({ ...m, id: `far-${m.id}` }));
}

function farClockHtml(now) {
  const d = new Date(now), h = d.getHours();
  // a holiday file that did not load must not take the clock with it
  const ny = typeof nyGreeting === 'function' && nyGreeting(now);
  const xmas = typeof xmasGreeting === 'function' ? xmasGreeting(now, true) : '';
  const bday = typeof bdayGreeting === 'function' ? bdayGreeting(now) : '';
  return `<div class="far-clock num">${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}<small>${h < 12 ? 'am' : 'pm'}</small></div>`
    + `<div class="far-date">${escapeHtml(d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }))}</div>`
    + (ny ? '<div class="far-ny">Happy New Year</div>' : '')
    + (bday ? `<div class="far-ny far-xmas">${escapeHtml(bday)}</div>` : '')
    + (xmas ? `<div class="far-ny far-xmas">${xmas}</div>` : '');
}

function farHtml({ hub, weather, on, today, alerts }, now) {
  const cal = (hub && hub.calendar) || {};
  const warn = alerts || [];
  const next = farNext(cal.events, now, today);
  const wx = on('weather') && weather && weather.available ? weather : null;
  const deg = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : `${Math.round(Number(v))}°`);
  const range = wx && deg(wx.high) && deg(wx.low) ? `${deg(wx.high)} / ${deg(wx.low)}` : '';
  return `<div${warn.length ? ' class="far-tight"' : ''}>${farClockHtml(now)}</div>`
    // two at most, so the laundry stays on the screen
    + warn.slice(0, 2).map((a, i) => `<div class="far-alert">${a.icon} <b>${escapeHtml(a.title)}</b> ${escapeHtml(a.text)}`
      + `${i === 1 && warn.length > 2 ? ` +${warn.length - 2}` : ''}</div>`).join('')
    + (next ? `<div><div class="far-k">${next.label}</div><div class="far-title">${escapeHtml(next.title)}</div>`
      + `<div class="far-when">${escapeHtml(next.when)}</div></div>` : '')
    + (wx && deg(wx.temp) ? `<div class="far-wx"><span class="far-temp num">${deg(wx.temp)}</span><span class="far-cond">${escapeHtml(String(wx.conditions == null ? '' : wx.conditions))}`
      + `${range ? `<small>${range}</small>` : ''}${wx.stale ? '<small class="far-old">an older reading</small>' : ''}</span></div>` : '');
}

/* ------------------------------------------------------------ on the page */

const farOn = () => document.body.classList.contains('far');
const farPref = () => document.documentElement.getAttribute('data-far-view') === 'on';
const farWanted = () => farPref() && !phoneLayoutActive();
let farShown = '', farLaundryShown = '';
let farBroke = 0;              // when it last could not be drawn

/* A clock that stopped is worse than no clock: if this cannot be drawn the full
   page comes back. It is a step of its own, so the header names it until a
   later try works. */
function farPaint(now = Date.now()) {
  renderStep('farView', () => {
    try {
      farDraw(now);
    } catch (e) {
      farBroke = now;
      farShown = farLaundryShown = '';
      farLeave();
      throw e;
    }
  });
}

function farDraw(now) {
  const text = document.getElementById('far-text'), wash = document.getElementById('far-laundry');
  if (!text || !wash) return;
  // every time: a card can be switched off from a phone while this is up
  const shown = (sel) => { const el = document.querySelector(sel); return !!el && el.style.display !== 'none'; };
  document.body.classList.toggle('far-nochores', !shown('.people-col'));
  document.body.classList.toggle('far-nocams', !shown('.tiles') || !document.querySelector('.tiles .tile'));
  const down = document.body.dataset.conn === 'down' ? hubDataAt : null;
  // only what is wrong: the rest of the "right now" line has its own place here
  const alerts = nowItems({ hub: hubData, laundry: null, fleet: fleetData, on: featureEnabled, today: todayISO(),
    hubStale: now - hubDataAt > NOW_HUB_STALE_MS, fleetStale: fleetFails > 0, down }, now).filter((i) => i.tone === 'crit')
    .concat(farTrouble(hubData && hubData.calendar, [...renderFailed].some((k) => k !== 'farTick' && k !== 'farView')));
  const html = farHtml({ hub: hubData, weather: weatherData, on: featureEnabled, today: todayISO(), alerts }, now);
  if (html !== farShown) { farShown = html; text.innerHTML = html; }
  // rebuilt only when the machines change, so the drum never jumps; the minutes
  // in between are laundryTick's
  const ms = featureEnabled('laundry') ? farMachines(laundryData) : [];
  const key = JSON.stringify(ms);
  if (key !== farLaundryShown) {
    farLaundryShown = key;
    wash.innerHTML = ms.map((m) => lnMachineHtml(m, now)).join('');
  } else laundryTickIn(wash, ms, now);
}

function farEnter() {
  farShown = farLaundryShown = '';
  document.body.classList.add('far');
  farPaint();
  scrollPageToTop();
}

function farLeave() {
  if (!farOn()) return;
  document.body.classList.remove('far');
  fitCalendar();   // it could not be measured while it was hidden
}

/* Once a second, from the clock. */
function farTick(now = Date.now()) {
  if (farOn()) {
    if (!farWanted()) farLeave();
    else farPaint(now);
    return;
  }
  if (!farWanted() || surfaceOpen() || !hubData) return;
  if (now - Math.max(lastInteraction, FAR_BOOT, farBroke) >= FAR_AFTER_MS) farEnter();
}

/* Runs before every other tap handler. A chore, or a person's folded chores,
   works as always and the view stays. A person's name opens their screen as
   always. Any other tap only brings the full page back. */
function farTap(e) {
  if (!farOn()) return;
  const hit = (sel) => e.target && e.target.closest && e.target.closest(sel);
  if (surfaceOpen() || hit('.people-col .chore-row') || hit('.people-col .fold-row')) return;
  farLeave();
  // the Chores title shows no arrow here, so it only wakes the page too
  if (!hit('.shead-open') && hit('.people-col button, .people-col .person-head')) return;
  e.preventDefault();
  e.stopPropagation();
}
document.addEventListener('click', farTap, true);
document.addEventListener('keydown', (e) => {
  // a keyboard can still walk the chores; any other key wakes the page
  if (!['Tab', 'Enter', ' ', 'Shift'].includes(e.key) && !surfaceOpen()) farLeave();
});
