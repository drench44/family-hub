/* ================================================================
   FAMILY HUB - settings.js

   The Settings page. Groups on the left, one group on the right; on a phone
   the list first, then one group. Loaded after common.js and before hub.js
   (it uses both: only function and const declarations run at load, and hub.js
   is there by the time anything is tapped).

   The rules it keeps:
     - One home for each setting. "This screen" is saved in this browser only,
       "Whole family" is saved on the hub and every screen follows.
     - Every change saves at once (stSave). A green tick beside it and a word
       in the top bar say so; a failed save puts the control back and says why
       under it, with Try again.
     - A new card in integrations.py shows up in "What's on the wall" by
       itself. A new page is one entry in ST_PAGES and one id in ST_BANDS.
   Every class starts with st- so nothing here collides with the wall's own.
   ================================================================ */

const stSvg = (d, w) => `<svg width="${w || 22}" height="${w || 22}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ST_LOCK_PATH = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>';
const ST_IC = {
  look: stSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.400-1.400M17.7 6.3l1.400-1.400"/>'),
  screen: stSvg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  cards: stSvg('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
  people: stSvg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.300 2.700-6 6-6s6 2.700 6 6"/><circle cx="17.500" cy="9" r="2.400"/><path d="M16.500 14.200c2.600.200 4.500 2.300 4.500 5"/>'),
  wallet: stSvg('<circle cx="12" cy="12" r="9"/><path d="M14.500 9.200c-.500-.800-1.400-1.200-2.500-1.200-1.500 0-2.600.800-2.600 2s1.100 1.700 2.600 2 2.700.800 2.700 2-1.200 2-2.700 2c-1.200 0-2.100-.500-2.600-1.300M12 6.500V8M12 16v1.500"/>'),
  cal: stSvg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  moon: stSvg('<path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z"/>'),
  lock: stSvg(ST_LOCK_PATH),
  lockMini: stSvg(ST_LOCK_PATH, 15),
  backup: stSvg('<path d="M4 7c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3z"/><path d="M4 7v10c0 1.700 3.600 3 8 3s8-1.300 8-3V7M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3"/>'),
  help: stSvg('<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 .900-1 1.700M12 17h.01"/>'),
  info: stSvg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.500h.01"/>'),
  chev: stSvg('<path d="M9 6l6 6-6 6"/>', 20),
  back: stSvg('<path d="M15 6l-6 6 6 6"/>', 20),
  check: stSvg('<path d="M5 12.500l4.500 4.500L19 7.500"/>', 18),
  house: stSvg('<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>', 18),
  chores: stSvg('<path d="M4 6.500l2 2 3.500-3.500M4 13.500l2 2 3.500-3.500M13 7h7M13 14h7M5 20h.01M13 20h7"/>'),
  todo: stSvg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.500 12.500l2.500 2.500 4.500-5"/>'),
  cam: stSvg('<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/>'),
  wx: stSvg('<path d="M8 18h9a3.500 3.500 0 0 0 .500-7 5 5 0 0 0-9.300 1.500A3 3 0 0 0 8 18z"/><path d="M8 4v1.500M3 9h1.500M4.500 5.500l1 1"/>'),
  temp: stSvg('<path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/>'),
  wash: stSvg('<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="13" r="4.500"/><path d="M7.500 6.500h.01M10.500 6.500h.01"/>'),
  print: stSvg('<path d="M4 20h16M7 20V9h10v11M9 9V5h6v4M10 13h4"/>'),
  server: stSvg('<rect x="4" y="4" width="16" height="6" rx="1.500"/><rect x="4" y="14" width="16" height="6" rx="1.500"/><path d="M8 7h.01M8 17h.01"/>'),
  clock: stSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  eve: stSvg('<path d="M3 17h18M6 17a6 6 0 0 1 12 0M12 5v2M5 9l1.500 1.500M19 9l-1.500 1.500"/>'),
  year: stSvg('<path d="M12 3l2.600 5.600 6.100.700-4.500 4.200 1.200 6-5.400-3-5.400 3 1.200-6-4.500-4.200 6.100-.700z"/>'),
  far: stSvg('<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/>'),
  pic: stSvg('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.500" cy="10" r="1.500"/><path d="M4 17l5-4 3 2 4-4 4 4"/>'),
  kb: stSvg('<rect x="2.500" y="6" width="19" height="12" rx="2"/><path d="M6.500 10h.01M10 10h.01M13.500 10h.01M17 10h.01M7.500 14h9"/>'),
  idle: stSvg('<path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v4h4"/>'),
  reset: stSvg('<path d="M20 12a8 8 0 1 1-2.500-5.800M20 4v4h-4"/>'),
  plane: stSvg('<path d="M3 13l18-8-6 16-3-7z"/>'),
  shield: stSvg('<path d="M12 3l7 3v5.500c0 4.300-2.900 7.800-7 9.500-4.100-1.700-7-5.200-7-9.500V6z"/>'),
  flame: stSvg('<path d="M12 3c1 3.500 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 .300 1.500 1 2.300 2 2.500C11 9 10.500 6 12 3z"/>'),
  cash: stSvg('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.500"/>'),
};

/* ---- small pieces every page is made of (pure; text is already escaped) ---- */

/* An on/off switch. `attrs` carries its data-* hook. */
function stSwitch(on, label, attrs, disabled) {
  return `<button class="st-sw" type="button" role="switch" aria-checked="${on ? 'true' : 'false'}"`
    + ` aria-label="${escapeHtml(label)}" ${attrs || ''}${disabled ? ' disabled' : ''}><i></i></button>`;
}

/* A row of choices. `opts` is [[value, words]]; `attr` the data-* hook. */
function stSeg(label, opts, current, attr, more) {
  const o = more || {};
  return `<div class="st-seg${o.long ? ' long' : ''}" role="group" aria-label="${escapeHtml(label)}">`
    + opts.map(([v, words]) => {
      const on = v === current;
      return `<button type="button" ${attr}="${escapeHtml(v)}" class="${on ? 'on' : ''}"`
        + ` aria-pressed="${on ? 'true' : 'false'}"${o.disabled ? ' disabled' : ''}>${words}</button>`;
    }).join('')
    + `</div>`;
}

/* A plain button. `kind` is '', 'pri' (the accent one), 'bad' or 'bare'. */
function stBtn(words, attrs, kind, disabled) {
  return `<button class="st-go${kind ? ` ${kind}` : ''}" type="button" ${attrs || ''}${disabled ? ' disabled' : ''}>${words}</button>`;
}

/* One setting: an icon, its name, one line that says what it does, and its
   control. `key` is where its Saved tick and its error line land. */
function stRow(r) {
  return `<div class="st-row${r.cls ? ` ${r.cls}` : ''}"${r.key ? ` data-st-key="${escapeHtml(r.key)}"` : ''}>`
    + (r.ic ? `<span class="ic">${ST_IC[r.ic]}</span>` : '')
    + `<div class="tx"><div class="k">${r.k}</div>`
    + (r.s ? `<div class="s${r.warn ? ' warn' : ''}">${r.s}</div>` : '') + `</div>`
    + (r.ctl || '') + `</div>`;
}

function stCard(title, body, more, key) {
  return `<section class="st-card${title ? '' : ' flush'}"${key ? ` data-st-key="${key}"` : ''}>`
    + (title ? `<h2 class="st-h"><span class="tick"></span><span class="k">${title}</span>${more ? `<span class="more">${more}</span>` : ''}</h2>` : '')
    + body + `</section>`;
}

const stNote = (words, cls) => `<p class="st-note${cls ? ` ${cls}` : ''}">${words}</p>`;
const stCols = (a, b) => `<div class="st-cols even"><div class="st-stack">${a}</div><div class="st-stack">${b}</div></div>`;
const stJson = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/* ---- what Settings knows (each loaded when it opens) ---- */

let stPage = null;        // the open group's id; null on a phone's list
let stSeason = null;      // the season whose looks are shown
let stLooksOpen = false;  // the season pictures are open under the live picture
let stPerson = null;      // the person whose row is open
let stBonus = null;       // the bonus being changed, by its days: 'ms:25', 'lv:new', or null
let stAsk = null;         // a button waiting for its second tap ('reset')
let stCal = null;         // the calendar being added or changed (see stCalOpen)
let stCam = null;         // the camera being added or changed (see stCamOpen)
let stPwOpen = false;     // the change-the-backup-password form is open
let stFeedback = null;    // {key, ok, text, retry, until}: the last save's word
let stClock = null;       // ticks while Settings is up (the unlock countdown)
let stWasLocked = true;
let stLockWhy = '';       // why the last Unlock did not work

let rwState = null;       // the last /api/rewards answer
let rwError = '';
let rwSeq = 0;            // only the newest /api/rewards answer may paint
let rwDraft = null;       // just the wallet rules changed here and not confirmed yet
let rwSaveTimer = null;
let rwSaving = null;    // the change being sent, or null
let rwProj = null;        // {for, data} or {for, error}: what the rules cost
let rwProjSeq = 0;
let bkState = null;       // the last /api/backups answer
let bkError = '';
let bkBusy = '';          // the backup job running from this screen ('bk_run', 'bk_test')
let bkSeq = 0;            // only the newest /api/backups answer may paint
let stSetup = null;       // {not_set_up, calendars} from /api/integrations
let stSetupError = false;
let stHealth = null;      // the last /health/full answer
let stHealthError = false;

/* Is a PIN set, and has it not been typed in the last two minutes? */
function stLocked() {
  return !!(rwState && rwState.pin_set) && !parentPinHeaders();
}
function stPinSet() { return !!(rwState && rwState.pin_set); }

/* ---- saving ---- */

/* Why a request failed, in words a family can use. */
function stWhy(e) {
  // a browser's own words for "no answer" (a TypeError) mean nothing to a family
  const said = e && e.name !== 'TypeError' && e.message;
  // a hub that took too long may still have done it: never claim either way
  const slow = e && (e.name === 'AbortError' || e.name === 'TimeoutError');
  return { slow, said };
}

/* Every change goes through here. `write` does it and throws when it could
   not; a good one shows the tick beside `key` and a word in the top bar, a
   bad one its reason under `key` with Try again (which runs `retry`, or the
   same write). `after` runs at the end of every try, a second one included.
   Resolves true when it was saved. */
async function stSave(key, write, more) {
  const o = more || {};
  try {
    await write();
  } catch (e) {
    console.warn(`settings: ${key} was not saved`, e);
    const { slow, said } = stWhy(e);
    const why = { key, ok: false, text: slow ? 'The hub took too long to answer, so this may or may not have saved. Check before you try again.'
      : (said || 'Couldn’t reach the hub, so nothing changed.'),
      retry: o.retry || (() => stSave(key, write, o)) };
    stFeedback = why;
    if (!o.local) await poll();     // put the control back to what the hub holds
    stPaint(true);
    // they may have gone to another page, or changed something else, meanwhile
    const seen = stFeedback === why && stShowing(key);
    if (!seen) showToast(why.text);
    if (o.after) await o.after(false);
    // the page it was on may be gone now (the hub is still down): say it anyway
    if (seen && !stShowing(key)) showToast(why.text);
    return false;
  }
  // saved, but with no fresh answer the control beside it may show the old value
  const stale = !o.local && (await poll()) === false;
  stFeedback = { key, ok: true, text: stale ? 'Saved, but this screen couldn’t refresh' : o.words || (o.local ? 'Saved on this screen' : 'Saved for the whole family'),
    until: Date.now() + 2500 };
  stPaint(true);
  if (stale) showToast(`${stFeedback.text}.`);
  const mine = stFeedback;
  setTimeout(() => {
    if (stFeedback !== mine) return;
    stFeedback = null;
    stPaintFeedback();
  }, 2600);
  if (o.after) await o.after(true);
  return true;
}

/* A control was changed by hand (greyed out, or a new value picked): the next
   paint must draw it again even when the markup would be the same. */
function stRedraw() {
  const pane = stPart('pane');
  if (pane) pane._stHtml = '';
}

function stShowing(key) {
  const pane = stPart('pane');
  return !!(pane && Array.from(pane.querySelectorAll('[data-st-key]')).some((el) => el.dataset.stKey === key));
}

/* Draw the last save's word where it belongs. In place, never a repaint, so
   it can come and go without touching what someone is typing. */
function stPaintFeedback() {
  const pane = stPart('pane');
  const status = stPart('status');
  const f = stFeedback;
  if (status) status.innerHTML = f && f.ok ? `${ST_IC.check}<span>${escapeHtml(f.text)}</span>` : '';
  if (!pane) return;
  pane.querySelectorAll('.st-ok, .st-fail').forEach((el) => el.remove());
  if (!f) return;
  const at = Array.from(pane.querySelectorAll('[data-st-key]')).find((el) => el.dataset.stKey === f.key);
  if (!at) return;
  const el = document.createElement(f.ok ? 'span' : 'div');
  if (f.ok) {
    el.className = 'st-ok';
    el.innerHTML = `${ST_IC.check}Saved`;
    (at.querySelector('.k') || at).appendChild(el);
  } else {
    el.className = 'st-fail';
    el.setAttribute('role', 'alert');
    el.innerHTML = `<span>${escapeHtml(f.text)}</span>${stBtn('Try again', 'data-st-retry="1"')}`;
    (at.querySelector('.tx') || at).appendChild(el);
  }
}

/* ---- the groups ---- */

const ST_BANDS = [
  { name: 'This screen', note: 'only here', pages: ['look', 'screen'] },
  { name: 'Whole family', note: 'every screen', pages: ['cards', 'people', 'wallet', 'cal', 'cams', 'dim', 'pin'] },
  { name: 'The hub', note: '', pages: ['backups', 'help', 'about'] },
];

/* One entry per group: its icon, name, line, scope ('screen', 'family' or
   ''), whether the parent PIN guards it, the word under its name in the list
   and its page. */
const ST_PAGES = {
  look: { ic: 'look', name: 'Look', scope: 'screen', val: stLookVal, html: stLookHtml,
    say: 'How this screen looks. Each screen keeps its own choice, so a phone can be Light while the wall stays dark.' },
  screen: { ic: 'screen', name: 'Screen', scope: 'screen', val: () => (idleReturnEnabled() ? 'Goes home when idle' : 'Stays where you leave it'), html: stScreenHtml,
    say: 'How this screen behaves. Other screens are not changed.' },
  cards: { ic: 'cards', name: 'What’s on the wall', scope: 'family', val: stCardsVal, html: stCardsHtml,
    say: 'Turn a card off and it leaves every screen. Nothing is deleted, and On brings it straight back.' },
  people: { ic: 'people', name: 'People and chores', scope: 'family', val: stPeopleVal, html: stPeopleHtml,
    say: 'Who is on the wall, and what they do.' },
  wallet: { ic: 'wallet', name: 'Chore wallet', scope: 'family', lock: true, val: stWalletVal, html: stWalletHtml,
    say: 'Each finished house chore adds money to that person’s wallet. You pay them yourself, then tap Paid.' },
  cal: { ic: 'cal', name: 'Calendars and lists', scope: 'family', val: stCalVal, html: stCalHtml,
    say: 'Where events and to-dos come from.' },
  cams: { ic: 'cam', name: 'Cameras', scope: 'family', val: stCamVal, html: stCamHtml,
    say: 'The live pictures on the wall and the Cameras tab.' },
  dim: { ic: 'moon', name: 'Dimming', scope: 'family', val: () => dimHoursWords(dimHoursOf(hubData)) || 'Off at night', html: stDimHtml,
    say: 'When the screens go dark. Every screen follows.' },
  pin: { ic: 'lock', name: 'Parent PIN', scope: 'family', lock: true, val: () => (rwState ? (rwState.pin_set ? 'On' : 'Not set') : ''), html: stPinHtml,
    say: 'A code of 4 to 6 digits that only parents know. It is optional.' },
  backups: { ic: 'backup', name: 'Backups', scope: 'family', lock: true, val: stBackupsVal, html: () => backupsPageHtml(bkState, bkError, Date.now(), stPwOpen, bkBusy),
    say: 'The hub saves a copy of its data every hour, so nothing is lost if its computer breaks.' },
  help: { ic: 'help', name: 'How it works', scope: '', val: () => '', html: () => `<section class="st-card"><div class="help-list">${stHelpHtml()}</div></section>`,
    say: 'Tap a topic to read about it.' },
  about: { ic: 'info', name: 'About and health', scope: '', val: stAboutVal, html: stAboutHtml,
    say: 'What the hub is connected to, and whether it works.' },
};

/* A list word: plain text, or {warn} for one that needs a look. */
function stVal(id) {
  const v = ST_PAGES[id].val();
  if (!v) return '';
  return v.warn ? `<span class="val warn">${escapeHtml(v.warn)}</span>` : `<span class="val">${escapeHtml(v)}</span>`;
}

function stRailHtml() {
  const shown = document.documentElement.getAttribute('data-look');
  const look = shown && shown !== 'none' ? shown : '';
  // on a phone the Look row wears the picture that is showing
  const quick = look ? `<button class="st-quick" type="button" data-st-go="look"><span class="look-swatch" data-look="${escapeHtml(look)}" aria-hidden="true"></span>`
    + `<span class="tx"><span class="k">Look</span>${stVal('look')}</span><span class="chev">${ST_IC.chev}</span></button>` : '';
  return ST_BANDS.map((b) => `<div class="st-band" id="st-band-${b.pages[0]}">${b.name}${b.note ? `<small>${b.note}</small>` : ''}</div>`
    + (b.pages[0] === 'look' ? quick : '')
    + `<div class="st-group" role="group" aria-labelledby="st-band-${b.pages[0]}">`
    + b.pages.map((id) => {
      const p = ST_PAGES[id];
      const on = id === (stPage || 'look');
      const pictured = look && id === 'look';
      return `<button class="st-nav${on ? ' on' : ''}${pictured ? ' has-quick' : ''}" type="button" data-st-go="${id}"${on && stPage ? ' aria-current="page"' : ''}>`
        + `<span class="ic">${ST_IC[p.ic]}</span><span class="nm">${p.name}${stVal(id)}</span>`
        + (p.lock && stPinSet() ? `<span class="lock">${ST_IC.lockMini}<span class="st-sr">Needs the parent PIN</span></span>` : '')
        + `<span class="chev">${ST_IC.chev}</span></button>`;
    }).join('') + `</div>`).join('');
}

function stPaneHtml() {
  const p = ST_PAGES[stPage || 'look'];
  const only = phoneLayoutActive() ? 'Only this phone' : 'Only this screen';
  const scope = p.scope === 'family' ? `<span class="st-scope fam">${ST_IC.house}Whole family</span>`
    : (p.scope === 'screen' ? `<span class="st-scope">${ST_IC.screen}${only}</span>` : '');
  return `<div class="st-phead"><div><h2>${p.name}</h2><p>${p.say}</p></div>${scope}</div>${p.html()}`;
}

/* ---- painting ---- */

function stPart(name) {
  const host = document.getElementById('settings-full');
  return host ? host.querySelector(`[data-st="${name}"]`) : null;
}

/* What tells one control from the next, to find it again after a repaint. */
function stSig(el) {
  if (!el || !el.dataset) return '';
  return [el.tagName, el.getAttribute && el.getAttribute('name'), el.getAttribute && el.getAttribute('aria-label'),
    JSON.stringify(el.dataset)].join('|');
}

/* Put new markup in one part of the page, only when it changed. Keeps the
   focus, the open folds and the scroll where they were. */
function stWrite(el, html) {
  if (!el || el._stHtml === html) return false;
  const active = document.activeElement;
  const had = active && el.contains && el.contains(active) ? stSig(active) : '';
  const folds = new Set(Array.from(el.querySelectorAll('details')).filter((d) => d.open).map(stFoldId));
  const top = el.scrollTop;
  // a half-typed bonus lives only in its fields: carry it into the new ones
  const typed = Array.from(el.querySelectorAll('[name="st_days"], [name="st_amt"]')).filter((i) => i.value !== i.getAttribute('value'))
    .map((i) => ({ name: i.getAttribute('name'), of: i.dataset.stFor, now: i.value }));
  el.innerHTML = html;
  typed.forEach((t) => {
    const field = el.querySelector(`[name="${t.name}"]`);
    // only the same bonus: never another one's
    if (field && field.dataset.stFor === t.of) field.value = t.now;
  });
  el._stHtml = html;
  el.querySelectorAll('details').forEach((d) => { if (folds.has(stFoldId(d))) d.open = true; });
  if (top) el.scrollTop = top;
  if (had) {
    const again = Array.from(el.querySelectorAll('button, input, select, summary')).find((x) => stSig(x) === had);
    if (again && !again.disabled) { try { again.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
  }
  return true;
}
const stFoldId = (d) => (d.dataset && (d.dataset.help || d.dataset.stFold)) || '';

/* Is someone in the middle of typing? A repaint would take the words away. */
function stTyping(pane) {
  const a = document.activeElement;
  if (a && isTextField(a) && pane.contains && pane.contains(a)) return true;
  return Array.from(pane.querySelectorAll('input')).some((i) => i.type === 'password' && i.value);
}

/* Draw the list and the open group from what is known now. `force` is for a
   tap; without it (a poll, a late answer) the group waits out any typing. */
function stPaint(force) {
  const host = document.getElementById('settings-full');
  if (!host || !stPart('pane')) return;
  const root = host.querySelector('.st');
  if (root) root.classList.toggle('is-index', !stPage);
  const title = stPart('title');
  if (title) title.textContent = stPage && phoneLayoutActive() ? ST_PAGES[stPage].name : 'Settings';
  stWrite(stPart('rail'), stRailHtml());
  const pane = stPart('pane');
  if (force || !stTyping(pane)) {
    if (stWrite(pane, stPaneHtml())) {
      reflectThemeControls();
      paintVersion();
      paintViewportDiag();
    }
  }
  stPaintSeason();
  // filled in after, never part of the markup: a page that changes every second
  // would be rebuilt under someone's finger
  stPaintLeft();
  stPaintFeedback();
}

/* The hub's data changed (a poll, a feature switch). Never throws: a poll
   must not break over the Settings page. */
function stRefresh() {
  try { stPaint(false); } catch (e) { console.error('settings repaint failed', e); }
}

/* Settings opens: the frame, then whatever is known, then fresh answers. */
function renderSettingsFull(page) {
  const host = document.getElementById('settings-full');
  if (!host) return;
  stPage = page || (phoneLayoutActive() ? null : 'look');
  stSeason = null; stLooksOpen = false; stPerson = null; stBonus = null; stAsk = null; stPwOpen = false; stCal = null; stCam = null;
  stFeedback = null; stLockWhy = '';
  host.innerHTML = `<div class="st${stPage ? '' : ' is-index'}">`
    + `<header class="st-top"><button class="st-back st-home" type="button" data-st-home="1">${ST_IC.house}Home</button>`
    + `<button class="st-back st-up" type="button" data-st-up="1" aria-label="Back to the Settings list">${ST_IC.back}</button>`
    + `<h1 class="st-title" data-st="title">Settings</h1><span class="sp"></span>`
    + `<span class="st-saved" role="status" data-st="status"></span>`
    + `<button class="st-done" type="button" data-st-home="1">Done</button></header>`
    + `<nav class="st-rail" aria-label="Settings groups" data-st="rail"></nav>`
    + `<div class="st-pane" role="region" aria-label="Settings group" data-st="pane"></div></div>`;
  stPaint(true);
  stLoadRewards();
  stLoadBackups();
  stLoadSetup();
  stLoadHealth();
  ensurePeopleThenRerender();
  fetchCaldavCollections();
  if (stClock) clearInterval(stClock);
  stWasLocked = true;
  stClock = setInterval(stTick, 1000);
}

/* With every answer from the hub: another screen may have changed the wallet
   or the PIN since this page opened. */
function stPolled() {
  stPaint(false);
  if (document.getElementById('settings-full') && ['people', 'wallet', 'pin'].includes(stPage) && !rwSaving && !rwDraft) stLoadRewards();
}

/* Once a second while Settings is up: count the unlock down, and lock the
   page again when it runs out. Stops itself once Settings is gone. */
function stTick() {
  if (!document.getElementById('settings-full')) { clearInterval(stClock); stClock = null; return; }
  const locked = stLocked();
  if (locked && !stWasLocked) stPaint(false);
  stWasLocked = locked;
  stPaintLeft();
}

function stPaintLeft() {
  const left = stPart('left');
  if (left) left.textContent = stLeftWords();
}

function stLeftWords() {
  const s = parentPinCache ? Math.max(0, Math.ceil((parentPinCache.until - Date.now()) / 1000)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function stGo(page) {
  if (page && !ST_PAGES[page]) return;
  stPage = page;
  stPerson = null; stBonus = null; stAsk = null; stPwOpen = false; stCal = null; stCam = null; stFeedback = null; stLockWhy = '';
  stPaint(true);
  const pane = stPart('pane');
  if (pane) pane.scrollTop = 0;
  // every time: a wall can hold an old list for days
  if (page === 'people') ensurePeopleThenRerender();
}

/* Open Settings at the How it works group. */
function openHelp() { openSettings('help'); }
function openSettings(page) {
  openOverlay('settings');
  if (page) stGo(page);
}

/* ---- fresh answers ---- */

async function stLoadRewards() {
  const seq = ++rwSeq;
  let got = null;
  let err = '';
  try { got = await j('/api/rewards'); } catch (e) { err = `Couldn’t load the chore wallet. ${(e && e.message) || ''}`; }
  if (seq !== rwSeq) return;    // a newer answer, or a save, is ahead of this one
  rwState = got;                // null when it failed: nothing may act on a stale copy
  rwError = err;
  if (got && stBonus && !stBonus.endsWith(':new') && stStepAt(stBonus) < 0) {
    stFeedback = { key: stBonus.split(':')[0], ok: false, text: ST_GONE };
    stBonus = null;
  }
  stRefresh();
  stLoadCost();
}

async function stLoadBackups() {
  const seq = ++bkSeq;
  let st = null;
  let err = '';
  try { st = await j('/api/backups'); } catch (e) { err = `Couldn’t load the backup status. ${(e && e.message) || ''}`; }
  if (seq !== bkSeq) return;
  bkState = st; bkError = err;
  stRefresh();
}

async function stLoadSetup() {
  stSetupError = false;
  try {
    stSetup = await j('/api/integrations');
    // the one being changed was removed, here or on another screen
    if (stCal && stCal.id !== 'new' && !(stSetup.calendars || []).some((c) => c.id === stCal.id)) stCal = null;
    if (stCam && stCam.id !== 'new' && !(stSetup.cameras || []).some((c) => c.id === stCam.id)) stCam = null;
  } catch (e) {
    stSetupError = true;
    console.warn('settings: the not-set-up list did not load', e);
  }
  stRefresh();
}

async function stLoadHealth() {
  try {
    const h = await j('/health/full');
    if (!h || !h.sources) throw new Error('no sources in the answer');
    stHealth = h; stHealthError = false;
  } catch (e) {
    console.warn('settings: the health report did not load', e);
    stHealthError = true;
  }
  stRefresh();
}

/* ---- This screen > Look ---- */

const ST_THEMES = [['light', 'Light'], ['soft', 'Soft'], ['dark', 'Blue'], ['grey', 'Gray'], ['black', 'Black'], ['daynight', 'Day and night']];
const ST_ACCENTS = [['green', 'Green'], ['cyan', 'Cyan'], ['violet', 'Violet'], ['orchid', 'Orchid'], ['slate', 'Slate'], ['amber', 'Amber']];
const ST_COLS = [['none', 'Plain'], ['wells', 'Panels'], ['lines', 'Lines'], ['spotlight', 'Spotlight'], ['sheets', 'Sheets'], ['banners', 'Banners']];
// a small wall: four columns, each a title and its cards
const ST_WALL = [3, 2, 2, 3].map((n) => `<b><i></i>${'<s></s>'.repeat(n)}</b>`).join('');
// a phone stacks its cards in one column, so only the title styles show there
const ST_PHONE_COLS = ST_COLS.filter(([id]) => id === 'none' || id === 'banners');
const ST_PHONE = '<b><i></i><s></s></b>'.repeat(2);

function stLookVal() {
  const el = document.documentElement;
  const theme = (ST_THEMES.find(([id]) => id === (el.getAttribute('data-theme-choice') || el.getAttribute('data-theme'))) || ['', ''])[1];
  const shown = lookName(el.getAttribute('data-look'));
  return [theme, shown].filter(Boolean).join(', ');
}

function stTiles(label, attr, list, pic = '<b></b><b></b><b></b>') {
  return `<div class="st-tiles" data-n="${list.length}" role="group" aria-label="${label}">`
    + list.map(([id, words]) => `<button class="st-tile" type="button" ${attr}="${id}" aria-pressed="false">`
      + `<span class="pv" aria-hidden="true">${pic}<span class="ck">${ST_IC.check}</span></span><span class="lb">${words}</span></button>`).join('')
    + `</div>`;
}

/* The season whose looks are listed: the one tapped, else the one showing,
   else the kept look's, else the next one to start. */
function stSeasonShown() {
  const list = seasonList();
  const pin = typeof pinnedLook === 'function' ? pinnedLook() : null;
  const next = typeof nextSeason === 'function' ? nextSeason() : null;
  return list.find((s) => s.id === stSeason)
    || (pin && list.find((s) => s.looks.some((l) => l.id === pin)))
    || list.find((s) => s.id === (typeof activeSeason === 'function' ? activeSeason() : null))
    || (next && list.find((s) => s.id === next.id)) || list[0] || null;
}

/* The seasonal look in one line, under the live picture. */
function stSeasonRow() {
  const root = document.documentElement, shown = root.getAttribute('data-look');
  const pin = typeof pinnedLook === 'function' ? pinnedLook() : null;
  const now = typeof activeSeason === 'function' ? seasonList().find((x) => x.id === activeSeason()) : null;
  const next = typeof nextSeason === 'function' ? nextSeason() : null;
  const words = root.getAttribute('data-season') !== 'on' ? 'Off'
    : (pin ? `${lookName(pin) || 'One look'}, every day`
      : `Follow the calendar. ${now ? `${now.birthday ? 'It is a birthday today' : seasonRuns(now)}` : (next ? `${next.name} starts ${seasonWindowText(next).split(' to ')[0]}` : '')}`);
  return `<div class="st-lookrow">`
    + (shown && shown !== 'none' ? `<span class="look-swatch" data-look="${escapeHtml(shown)}" aria-hidden="true"><span class="season"></span></span>` : '')
    + `<div class="t"><div class="k">Seasonal look</div><div class="s">${escapeHtml(words.trim())}</div></div>`
    + stBtn(stLooksOpen ? 'Close pictures' : 'Choose pictures', `data-st-looks="1" aria-expanded="${stLooksOpen}"`) + `</div>`;
}

/* The two parts of the Look page that change with a tap. The rest of the page
   stays put, so the live picture above them is never loaded again. */
function stPaintSeason() {
  if (stPage !== 'look') return stLive(null);
  const row = stWrite(stPart('lookrow'), stSeasonRow());
  if (stWrite(stPart('looks'), stLooksOpen ? stLooksHtml() : '') || row) reflectThemeControls();
  return stLive(stPart('live'));
}

/* Without preview.js, or in a browser that cannot keep the picture, the rest of
   Settings carries on and no title promises one. */
function stLive(box) {
  const ok = typeof pvMount === 'function' && pvMount(box);
  if (box && !ok) stPart('livetop').hidden = true;
}

/* Which button is lit and which tile is marked is reflectThemeControls'
   job (hub.js), so a tap never redraws the pictures. */
function stLooksHtml() {
  const s = stSeasonShown();
  const now = typeof activeSeason === 'function' ? activeSeason() : null;
  const looks = s ? `<div class="st-chips" role="group" aria-label="Season">`
    + seasonList().map((x) => `<button class="st-chip${x.id === s.id ? ' on' : ''}" type="button" data-st-season="${escapeHtml(x.id)}" aria-pressed="${x.id === s.id ? 'true' : 'false'}">`
      + `${escapeHtml(x.name)}${x.id === now ? '<em>in season</em>' : ''}</button>`).join('')
    + `</div><p class="st-note">${escapeHtml(seasonRuns(s))}</p>`
    + `<div class="look-tiles" role="group" aria-label="${escapeHtml(s.name)} looks">`
    + s.looks.map((l) => `<button class="look-tile" type="button" data-look-pick="${escapeHtml(l.id)}" aria-pressed="false">`
      + `<span class="look-swatch" data-look="${escapeHtml(l.id)}" aria-hidden="true">${seasonSceneHtml(l.id)}`
      + '<span class="look-card"><span class="look-mark"></span><span class="look-card-line short"></span><span class="look-card-line"></span></span></span>'
      + `<span class="look-label"><span class="look-name">${escapeHtml(l.name)}</span>`
      + (l.credit ? `<span class="look-credit">${escapeHtml(l.credit)}</span>` : '') + `</span></button>`).join('')
    + `</div>` : '';
  return `<div class="st-seg long" role="group" aria-label="Seasonal look">`
    + `<button type="button" data-season-set="off">Off</button>`
    + `<button type="button" data-season-mode="calendar">Follow the calendar</button>`
    + `<button type="button" data-season-mode="pick">Keep one look</button></div>`
    + `<p class="st-note season-idle-note" hidden></p>`
    + stNote('Follow the calendar changes the look with the dates, and a tap on a picture chooses the one that season uses. Keep one look stays on the picture you tap all year.')
    + looks;
}

function stLookHtml() {
  return `<div class="st-cols"><div class="st-stack">`
    + stCard('Theme', stTiles('Theme', 'data-theme-set', ST_THEMES) + stNote('Day and night is Light while the sun is up and Gray after it sets.'), '', 'theme')
    + stCard('Accent color', `<div class="st-acc" role="group" aria-label="Accent color">`
      + ST_ACCENTS.map(([id, words]) => `<button type="button" data-c="${id}" aria-pressed="false"><i>${ST_IC.check}</i>${words}</button>`).join('')
      + `</div><p class="st-note look-accent-note">The seasonal look picks the color while it shows.</p>`, '', 'accent')
    + (phoneLayoutActive() ? stCard('Title style', stTiles('Title style', 'data-cols-set', ST_PHONE_COLS, ST_PHONE), '', 'cols')
      : stCard('Column style', stTiles('Column style', 'data-cols-set', ST_COLS, ST_WALL), '', 'cols')) + `</div>`
    + `<section class="st-card" data-st-key="season"><div class="st-live-top" data-st="livetop">`
    + `<h2 class="st-h"><span class="tick"></span><span class="k">This is how ${phoneLayoutActive() ? 'your phone' : 'the wall'} will look</span><span class="more">changes show here as you tap</span></h2>`
    + `<div class="st-live-pic" data-st="live" aria-hidden="true" inert></div></div>`
    + `<div data-st="lookrow"></div><div class="st-looks" data-st="looks"></div></section></div>`;
}

/* A tap on a look. Keep one look keeps it all year; Follow the calendar
   makes it that season's look. With looks off, a tap shows it either way:
   by the calendar when its season is on, kept when it is not. */
function stPickLook(id) {
  const on = document.documentElement.getAttribute('data-season') === 'on';
  const season = seasonList().find((s) => s.looks.some((l) => l.id === id));
  if (!season) return;
  const keep = on ? !!pinnedLook() : season.id !== activeSeason();
  if (keep) setSeasonLook(id); else chooseSeasonLook(id);
}

/* Keep one look: the look already kept (Off hides it without forgetting it),
   else what shows now, else the season's own, else the next season's. */
function stKeepLook() {
  const shown = document.documentElement.getAttribute('data-look');
  const now = activeSeason();
  const next = nextSeason();
  const look = pinnedLook() || (shown && shown !== 'none' && shown)
    || (now && pickedLook(now)) || (next && pickedLook(next.id));
  if (look) setSeasonLook(look);
  else console.warn('season: Keep one look found no look to keep');
}

/* A choice for this screen only: made at once, and it can't fail unless the
   browser refuses to remember it, which theme.js logs. */
function stLocal(key, change) {
  change();
  stFeedback = { key, ok: true, text: 'Saved on this screen', until: Date.now() + 2500 };
  reflectThemeControls();
  stPaint(true);
  const mine = stFeedback;
  setTimeout(() => { if (stFeedback === mine) { stFeedback = null; stPaintFeedback(); } }, 2600);
}

/* ---- This screen > Screen ---- */

const OSK_KEY = 'oskKiosk';   // the same flag osk.js reads (?kiosk=1 sets it)
function stKeyboardOn() {
  try { return localStorage.getItem(OSK_KEY) === '1'; } catch (e) { return false; }
}

function stScreenHtml() {
  const layout = document.documentElement.getAttribute('data-layout') === 'desktop' ? 'desktop' : 'auto';
  const dim = dimHoursWords(dimHoursOf(hubData));
  return stCols(
    stCard('', stRow({ ic: 'idle', key: 'idle', k: 'Go back to the main page',
      s: 'After a minute and a half without a touch, and a few minutes on the calendar, a camera or here. Turn it off on your own phone.',
      ctl: stSwitch(idleReturnEnabled(), 'Go back to the main page when idle', 'data-st-idle="1"') })
      + `<div class="st-wide">${stRow({ ic: 'far', key: 'far', k: 'Far view',
        s: 'After two minutes without a touch, the clock, next event, weather, laundry and top two cameras get big enough to read across the room. Chores stay put, and one tap still checks one off.',
        ctl: (farPref() ? stBtn('Show me', 'data-st-far-now="1"') : '') + stSwitch(farPref(), 'Far view', 'data-st-far="1"') })}</div>`
      + `<div class="st-wide">${stRow({ ic: 'pic', key: 'pic', k: 'Show the whole picture',
        s: 'With a seasonal look on, the cards fade for a few seconds twice an hour while nobody is near, so the picture behind them shows. A touch brings them right back. Never at night, or when something needs you.',
        ctl: (picPref() && picReady() ? stBtn('Show me', 'data-st-pic-now="1"') : '') + stSwitch(picPref(), 'Show the whole picture', 'data-st-pic="1"') })}</div>`
      + `<div class="st-wide">${stRow({ ic: 'kb', key: 'kb', k: 'On-screen keyboard',
        s: 'For a touch screen with no keyboard. It also hides the mouse pointer. The page reloads when you change it.',
        ctl: stSwitch(stKeyboardOn(), 'On-screen keyboard', 'data-st-kb="1"') })}</div>`)
    + stCard('', stRow({ ic: 'moon', k: 'Dimming', s: `A whole family setting. ${dim ? `${escapeHtml(dim)}.` : 'Off at night.'}`,
      ctl: stBtn(ST_IC.chev, 'data-st-go="dim" aria-label="Open Dimming"', 'bare') })
      + stRow({ ic: 'reset', key: 'reset', k: 'Start this screen over',
        s: stAsk === 'reset' ? 'This screen goes back to the house look. Nothing else changes.' : 'Go back to the house look and the usual screen settings. The keyboard switch stays as it is.',
        cls: 'st-tm', ctl: stAsk === 'reset'
          ? `<span class="st-btns">${stBtn('Yes, start over', 'data-st-reset="yes"', 'pri')}${stBtn('Cancel', 'data-st-reset="no"')}</span>`
          : stBtn('Start over', 'data-st-reset="ask"') })),
    stCard('Layout', stSeg('Layout', [['auto', 'Fit this screen'], ['desktop', 'Always the big wall']], layout, 'data-layout-set', { long: true })
      + stNote('Fit this screen shows the phone layout on a narrow screen. Pick the big wall for a TV that shows the phone layout by mistake.'), '', 'layout'));
}

/* The keyboard only starts with the page, so a change reloads it. The web
   address may carry ?kiosk=1, which would turn it straight back on: drop it. */
async function stKeyboard() {
  const on = !stKeyboardOn();
  try {
    if (on) localStorage.setItem(OSK_KEY, '1'); else localStorage.removeItem(OSK_KEY);
  } catch (e) { console.warn('settings: the keyboard switch was not remembered', e); }
  if (stKeyboardOn() !== on) {
    stFeedback = { key: 'kb', ok: false, text: 'This browser won’t remember that, so it was not changed.', retry: stKeyboard };
    stPaint(true);
    return;
  }
  stPaint(true);
  try {
    const url = new URL(location.href);
    if (url.searchParams.has('kiosk')) {
      url.searchParams.delete('kiosk');
      history.replaceState(null, '', url.href);
    }
  } catch (e) { console.warn('settings: could not tidy the web address', e); }
  if ((await reloadIfHubAnswers('keyboard switch')) === 'hub-down') {
    showToast('Saved. It starts the next time this page loads, because the hub isn’t answering now.');
  }
}

/* ---- Whole family > What's on the wall ---- */

/* Each card's icon and its one line. A card with no line here still shows,
   with a plain icon: test_static.py fails until it gets one. */
const ST_CARDS = {
  chores: ['chores', 'Everyone’s chores, with checkmarks and streaks.'],
  todos: ['todo', 'The shared to-do list.'],
  google_calendar: ['cal', 'Events from the family’s Google calendars.'],
  ics_calendar: ['cal', 'Events from shared links, such as a school or a team.'],
  icloud_caldav: ['cal', 'Calendars and Reminders from iCloud.'],
  cameras: ['cam', 'Live pictures. Tap one to see it full size.'],
  weather: ['wx', 'The weather now and the next five days.'],
  climate: ['temp', 'How warm and how damp each room is.'],
  laundry: ['wash', 'The washer and dryer, and how long is left.'],
  fleet: ['server', 'Whether the home servers and the internet are up.'],
  printer: ['print', 'How far along a 3D print is.'],
  right_now: ['clock', 'One line at the top with what matters this minute.'],
  evening: ['eve', 'After 5pm, finished things fold away and tomorrow stands out.'],
  year_review: ['year', 'A button from December 15 to January 2.'],
  calendar_birthdays: ['cal', 'Family birthdays show on the calendar with a cake.'],
};
const ST_EXTRAS = new Set(['right_now', 'evening', 'year_review', 'calendar_birthdays']);
const ST_ELSEWHERE = new Set(['rewards', 'backups', 'away_dim']);   // on their own pages
const ST_MORE = { chores: 'people', calendar_birthdays: 'people', todos: 'cal', google_calendar: 'cal', ics_calendar: 'cal', icloud_caldav: 'cal', cameras: 'cams' };
/* What a card that is not set up is waiting for. */
const ST_SETUP = { icloud_caldav: 'Connect', google_calendar: 'Add', ics_calendar: 'Add', cameras: 'Add' };   // can be done from the page ST_MORE names
const ST_NEEDS = {
  google_calendar: 'Add yours with its private link.',
  ics_calendar: 'A school, a team, or any calendar with a link.',
  icloud_caldav: 'Sign in from here.',
  cameras: 'Most home cameras work.',
  weather: 'Needs a weather feed in the hub’s setup file.',
  climate: 'Needs a climate feed in the hub’s setup file.',
  laundry: 'Needs Home Assistant in the hub’s setup file.',
  away_dim: 'Needs Home Assistant in the hub’s setup file.',
  fleet: 'Needs a server console in the hub’s setup file.',
  printer: 'Needs a server console in the hub’s setup file.',
};
/* Which health line speaks for a card. */
const ST_SOURCE = { google_calendar: 'calendar', ics_calendar: 'calendar', cameras: 'cameras', weather: 'weather',
  climate: 'climate', laundry: 'laundry', fleet: 'fleet', printer: 'fleet' };

const ST_HEALTH_WORDS = {
  ok: 'Working', waiting: 'Waiting for its first answer', stale: 'Has stopped updating', degraded: 'Part of it has stopped updating',
  upstream_down: 'Not answering', error: 'Not working', needs_auth: 'The sign-in has stopped working',
};
const stHealthWords = (status) => ST_HEALTH_WORDS[status] || 'Not working';

function stIntegrations() { return (hubData && hubData.integrations) || lastIntegrations || []; }

/* A card's trouble in words, or '' when it is well (or nobody has said). */
function stTrouble(it) {
  if (!it.enabled) return '';
  if (it.status === 'needs_auth') return ST_HEALTH_WORDS.needs_auth;
  if (it.status === 'error') return ST_HEALTH_WORDS.error;
  const src = stHealth && stHealth.sources && stHealth.sources[ST_SOURCE[it.id]];
  if (!src || src.ok || src.status === 'waiting') return '';
  if (src.sources) {      // one calendar line covers Google and iCloud: use this one's
    const own = src.sources.google;
    return own && own.status !== 'ok' && own.status !== 'waiting' ? stHealthWords(own.status) : '';
  }
  return stHealthWords(src.status);
}

function stCardsVal() {
  const list = stIntegrations().filter((i) => !ST_ELSEWHERE.has(i.id));
  if (!list.length) return '';
  const bad = list.filter(stTrouble).length;
  return bad ? { warn: `${bad} ${bad === 1 ? 'needs' : 'need'} a look` } : `${list.filter((i) => i.enabled).length} on`;
}

function stCardRow(it) {
  const [ic, line] = ST_CARDS[it.id] || ['cards', ''];
  const bad = stTrouble(it);
  const more = ST_MORE[it.id];
  return stRow({ ic, key: `card:${it.id}`, k: escapeHtml(it.name), s: escapeHtml(bad || line), warn: !!bad,
    cls: it.enabled ? '' : 'off',
    ctl: (more ? stBtn(ST_IC.chev, `data-st-go="${more}" aria-label="${escapeHtml(it.name)} settings"`, 'bare') : '')
      + stSwitch(it.enabled, it.name, `data-integ-toggle="${escapeHtml(it.id)}"`) });
}

function stCardsHtml() {
  const list = stIntegrations().filter((i) => !ST_ELSEWHERE.has(i.id));
  if (!list.length) return stCard('', stNote('Loading what this wall has.'));
  const missing = ((stSetup && stSetup.not_set_up) || []).filter((m) => !list.some((i) => i.id === m.id))
    // a Google calendar added by its link counts as a shared one
    .filter((m) => m.id !== 'google_calendar' || !((stSetup && stSetup.calendars) || []).length);
  return (stPinSet() ? `<div class="st-lock">${ST_IC.lock}<div>Turning a card off asks for the parent PIN. Turning one on does not.</div></div>` : '')
    + stCols(
      stCard('', list.filter((i) => !ST_EXTRAS.has(i.id)).map(stCardRow).join('')),
      (list.some((i) => ST_EXTRAS.has(i.id)) ? stCard('', list.filter((i) => ST_EXTRAS.has(i.id)).map(stCardRow).join('')) : '')
      + (missing.length ? stCard('Not set up yet', missing.map((m) => stRow({ ic: (ST_CARDS[m.id] || ['moon'])[0], k: escapeHtml(m.name),
        s: escapeHtml(ST_NEEDS[m.id] || 'Set up on the hub’s computer.'),
        ctl: ST_SETUP[m.id] ? stBtn(ST_SETUP[m.id], `data-st-go="${ST_MORE[m.id]}"`, 'pri') : '' })).join('')) : '')
      + (!stSetup && stSetupError ? stCard('Not set up yet', stNote('Couldn’t load what is left to set up.') + stBtn('Try again', 'data-st-reload="setup"')) : ''));
}

/* A card on or off. The hub asks for the PIN when one is set and this turns
   something off, so the write goes through jParent both ways. */
async function toggleIntegration(id) {
  const cur = stIntegrations().find((x) => x.id === id);
  if (!cur) return false;
  const want = !cur.enabled;
  return stSave(ST_ELSEWHERE.has(id) ? id : `card:${id}`, () => jParent('/api/integrations/' + encodeURIComponent(id),
    stJson('PATCH', { enabled: want }), `Turning ${want ? 'on' : 'off'} ${cur.name} needs a parent.`),
    { after: () => (id === 'rewards' ? stLoadRewards() : id === 'backups' ? stLoadBackups() : null) });
}

/* ---- Whole family > People and chores ---- */

function stPeopleVal() {
  const n = ((hubData && hubData.people) || []).length;
  return n ? `${n} ${n === 1 ? 'person' : 'people'}` : '';
}

/* The live away period of each person: running now, or planned. */
function stAwayByPerson(today) {
  const out = new Map();
  (choreAdminAway || []).filter((r) => r.end_date == null || r.end_date >= today).forEach((r) => out.set(r.person_id, r));
  return out;
}

function stPeopleHtml() {
  const open = `<div class="st-stack">`
    + stCard('', stRow({ ic: 'chores', k: 'Chores', s: 'Add, change or remove chores, and who does them.', ctl: stBtn('Edit chores', 'data-st-chores="1"', 'pri') })
      + stRow({ ic: 'plane', k: 'Going away', s: 'Pause chores for a trip. Nobody loses a streak.', ctl: stBtn('Plan a trip', 'data-trip-open="1"') }))
    + `</div>`;
  let people;
  if (!choreAdminPeople) {
    people = choreAdminError
      ? stNote('Couldn’t load the people. Is the hub reachable?') + stBtn('Try again', 'data-st-people="1"')
      : stNote('Loading.');
  } else {
    const today = data_date || todayISO();
    const away = stAwayByPerson(today);
    people = (choreAdminError ? stNote('This list may be out of date. The hub did not answer the last time.', 'warn') + stBtn('Try again', 'data-st-people="1"') : '')
      + choreAdminPeople.map((p) => stPersonHtml(p, away.get(p.id), today)).join('')
      + stRow({ k: '', cls: 'st-add', ctl: stBtn('+ Add a person', 'data-padd="1"') });
  }
  return `<div class="st-cols even">${stCard('People', people, 'Tap a name to change it')}${open}</div>`;
}

/* "Birthday Mar 22", or a nudge. The year stays in the form. */
function stBirthday(stored) {
  const m = /(\d{2})-(\d{2})$/.exec(stored || '');
  return m ? `Birthday ${MONTHS[Number(m[1]) - 1]} ${Number(m[2])}` : 'No birthday yet';
}

function stPersonHtml(p, away, today) {
  const on = stPerson === p.id;
  const planned = away && away.start_date > today;
  const back = away && away.end_date ? `, back ${tripDay(tripBackDay(away.end_date))}` : '';
  const w = ((rwState && rwState.people) || []).find((x) => x.id === p.id);
  const words = !p.active ? 'Not on the wall'
    : (p.list_gone ? 'The iCloud list is gone. Edit to pick a new one.'
      : (away ? (planned ? `Leaves ${tripDay(away.start_date)}${back}` : `Away now${back}`)
        : [w && w.active ? (w.earns === false ? 'Streak only' : 'Earns money') : '', p.reminder_list_id ? 'copied to iCloud' : ''].filter(Boolean).join(', ')));
  const head = `<button class="st-row st-prow${p.active ? '' : ' off'}" type="button" data-st-person="${p.id}" aria-expanded="${on ? 'true' : 'false'}">`
    + `<span class="tx"><span class="k"><span class="st-person" style="--pc:${safeColor(p.color)}"><i></i>${escapeHtml(p.name)}</span></span>`
    + (words ? `<span class="s${p.list_gone && p.active ? ' warn' : ''}">${escapeHtml(words)}</span>` : '') + `</span><span class="chev">${ST_IC.chev}</span></button>`;
  if (!on) return `<div class="st-pbox" data-st-key="person:${p.id}">${head}</div>`;
  const who = escapeHtml(p.name);
  return `<div class="st-pbox open" data-st-key="person:${p.id}">${head}<div class="st-pmore">`
    + stRow({ k: 'Name, color, birthday and iCloud list', s: stBirthday(p.birthday), ctl: stBtn('Edit', `data-pedit="${p.id}" aria-label="Edit ${who}"`) })
    + (away ? stRow({ k: planned ? 'Trip planned' : 'Away now', ctl: planned
      ? stBtn('Take off the trip', `data-trip-end="${away.id}"`) : stBtn('I’m back', `data-pback="${away.id}"`) }) : '')
    + (w && rwState.launch ? stRow({ k: 'Earns money', s: 'Off is streak only. Money already earned stays until you tap Paid.',
      ctl: stSwitch(w.earns !== false, `${p.name} earns money`, `data-rw-earns="${p.id}" data-rw-val="${w.earns === false ? '1' : '0'}"`) }) : '')
    + stRow({ k: 'On the wall', s: 'Off pauses this person. Their history is kept.',
      ctl: stSwitch(!!p.active, `${p.name} on the wall`, `data-ptoggle="${p.id}"`) })
    + stRow({ k: `Delete ${who}`, s: `Removed for good.${stPinSet() ? ' Asks for the parent PIN.' : ''}`,
      ctl: stBtn('Delete', `data-pdel="${p.id}" aria-label="Delete ${who}"`, 'bad') })
    + `</div></div>`;
}

/* Earns money, or streak only. */
async function stEarns(pid, on) {
  const w = ((rwState && rwState.people) || []).find((x) => x.id === pid);
  let late = false;
  const ok = await stSave(`person:${pid}`, async () => {
    const r = await jParent(`/api/rewards/people/${pid}/earns`, stJson('PUT', { earns: on }), 'Changing who earns money needs a parent.');
    late = !!r && r.repriced === false;     // saved, but today's rows kept their old prices
  }, { after: stLoadRewards });
  if (late) showToast('Saved, but today’s prices could not be updated yet. Check again in a minute.');
  else if (ok && w && !on && Number(w.balance_cents) > 0) showToast(`${w.name} is on streak only from now on. Money already earned stays until Paid.`);
}

/* The chore editor, where chores are added and changed. */
function stEditChores() {
  openOverlay('chores');
  if (openView !== 'chores') { showToast('Chores are off. Turn them on under What’s on the wall.'); return; }
  choreState.editing = true;
  renderChoresFull(hubData ? hubData.people : null);
}

/* ---- Whole family > Chore wallet ---- */

const stWalletOn = () => !!(rwState && rwState.feature_on && rwState.launch);

function stWalletVal() {
  if (!rwState) return rwError ? { warn: 'Not loading' } : '';
  if (rwState.pin_key_missing) return { warn: 'PIN can’t be checked' };
  return stWalletOn() ? `${stMoney(rwState.settings.cents_per_chore)} a chore` : 'Off';
}

/* 30 -> "30¢", 125 -> "$1.25", 10000 -> "$100". */
const stMoney = (c) => (Number(c) < 100 ? `${Number(c)}¢` : formatBonus(Number(c)));

function stLockBar(what) {
  if (!stPinSet()) return '';
  return stLocked()
    ? `<div class="st-lock" data-st-key="lock">${ST_IC.lock}<div class="tx"><b>Locked.</b> <span>${what} needs the parent PIN.</span>`
      + (stLockWhy ? `<div class="st-why" role="alert">${escapeHtml(stLockWhy)}</div>` : '') + `</div>${stBtn('Unlock', 'data-st-unlock="1"', 'pri')}</div>`
    : `<div class="st-lock open" data-st-key="lock">${ST_IC.lock}<div class="tx"><b>Unlocked for a parent.</b> <span>Locks again in <span class="num" data-st="left"></span>.</span></div>${stBtn('Lock now', 'data-st-relock="1"')}</div>`;
}

async function stUnlock() {
  const pin = await askParentPin('Type the parent PIN to unlock.');
  if (!pin) return;
  stLockWhy = '';
  try {
    await j('/api/rewards/pin/check', { method: 'POST', headers: { 'X-Parent-Pin': pin } });
    stWasLocked = false;
  } catch (e) {
    forgetParentPin();
    const r = pinRefusal(e);
    stLockWhy = r && r.pin === 'locked' ? pinLockMessage(r.wait_s)
      : (r && r.pin === 'wrong' ? 'That PIN didn’t match.' : ((e && e.message) || 'Couldn’t check the PIN. Try again.'));
  }
  stPaint(true);
}

/* The rules as they stand on this page: what the hub holds, plus a change
   made here that is still on its way there. */
const rwRules = () => ({ ...((rwState && rwState.settings) || {}), ...(rwDraft || {}) });

function rwBody(s) {
  const steps = (l) => (l || []).map(([d, c]) => [Math.round(Number(d)), Math.round(Number(c))]).sort((a, b) => a[0] - b[0]);
  return { cents_per_chore: Math.round(Number(s.cents_per_chore) || 0), bonus_on: !!s.bonus_on, restart_on: !!s.restart_on,
    levels_on: !!s.levels_on, shields_on: !!s.shields_on, fix_cutoff: s.fix_cutoff, milestones: steps(s.milestones), levels: steps(s.levels) };
}

/* Change a wallet rule. It shows at once and saves at once; `wait` lets a run
   of taps on + settle into one save. */
function rwChange(key, patch, wait) {
  if (!rwState) return Promise.resolve(false);
  rwDraft = { ...(rwDraft || {}), ...patch };
  stPaint(true);
  stLoadCost();
  clearTimeout(rwSaveTimer);
  if (!wait) return rwSave(key);
  rwSaveTimer = setTimeout(() => rwSave(key), wait);
  return Promise.resolve(true);
}

async function rwSave(key) {
  clearTimeout(rwSaveTimer);
  if (rwSaving) { rwSaveTimer = setTimeout(() => rwSave(key), 300); return false; }   // one at a time, newest last
  const sent = rwDraft;
  if (!sent) return true;
  rwSaving = sent;
  // only the save that holds it lets the next one go
  const done = () => { if (rwSaving === sent) rwSaving = null; };
  let ok = false;
  try {
    ok = await stSave(key, async () => {
      try {
        // only what changed: another screen may have changed the rest
        const all = rwBody({ ...rwRules(), ...sent });
        const body = Object.fromEntries(Object.keys(sent).map((k) => [k, all[k]]));
        await jParent('/api/rewards/settings', stJson('PUT', body), 'Changing the wallet needs a parent.');
        rwSeq++;                                // an answer asked for before this is old now
        if (rwState) rwState = { ...rwState, settings: { ...rwState.settings, ...sent } };
      } finally {
        if (rwDraft === sent) rwDraft = null;   // a refusal shows what is really saved
      }
    }, { retry: () => { rwDraft = { ...sent, ...(rwDraft || {}) }; return rwSave(key); },
      after: () => { done(); return rwDraft ? null : stLoadRewards(); } });
  } finally { done(); }
  return ok;
}

/* What the rules on the page would cost. Only the newest question's answer
   is kept, with the rules it was asked about. */
async function stLoadCost() {
  if (!stWalletOn()) return;
  const body = JSON.stringify(rwBody(rwRules()));
  const seq = ++rwProjSeq;
  let got;
  try {
    got = { data: await j('/api/rewards/projection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }) };
  } catch (e) { got = { error: (e && e.message) || 'Can’t work out the cost yet.' }; }
  if (seq !== rwProjSeq) return;
  rwProj = got;
  stRefresh();
}

function stCostHtml() {
  if (!rwProj) return stRow({ ic: 'cash', k: 'What it costs', s: 'Working it out.' });
  const t = rwProj.data && rwProj.data.total;
  if (!t || !t.usual || !t.perfect) return stRow({ ic: 'cash', k: 'What it costs', s: escapeHtml(rwProj.error || 'Can’t work out the cost yet.') });
  const usd = (c) => `$${Math.round(Number(c) / 100)}`;
  return stRow({ ic: 'cash', k: 'What it costs', s: `About ${usd(t.usual.month)} a month at the usual pace. ${usd(t.perfect.month)} a month at the very most.` })
    + `<details class="st-fold" data-st-fold="cost"><summary>See it for each person</summary>${projectionHtml(rwProj.data, (rwState && rwState.people) || [])}</details>`;
}

/* One wallet: what is owed and Paid, or "Streak only". */
function stPayRow(k, today, locked) {
  const earns = k.earns !== false;
  const owed = Math.round(Number(k.balance_cents) || 0);
  let words = k.summary ? walletSummaryText(k.summary, today) : '';
  if (!earns) {
    words = owed > 0 ? `Streak only now. The ${formatCents(owed)} earned before stays until you tap Paid.`
      : (owed < 0 ? `Streak only now. The wallet still shows ${formatCents(owed)} from before.` : 'Chores add no money.');
  }
  const hist = k.history || { weeks: [], ledger: [] };
  return stRow({ key: `pay:${k.id}`, cls: 'pay', k: `<span class="st-person" style="--pc:${safeColor(k.color)}"><i></i>${escapeHtml(k.name)}</span>`, s: escapeHtml(words),
    ctl: earns || owed !== 0
      ? `<span class="st-money num">${formatCents(k.balance_cents)}</span>${stBtn('Paid', `data-rw-pay="${k.id}" aria-label="Mark ${escapeHtml(k.name)} paid"`, 'pri', locked || !(k.balance_cents > 0))}`
        + stBtn('Pay part', `data-wallet-pay="${k.id}" aria-label="Pay ${escapeHtml(k.name)} part of the wallet"`, '', locked || !(k.balance_cents > 1))
      : `<span class="st-pinchip">Streak only</span>` })
    + (hist.weeks.length || hist.ledger.length ? `<details class="st-fold" data-st-fold="hist:${k.id}"><summary>${escapeHtml(k.name)}’s history</summary><ul>`
      + hist.ledger.map((l) => `<li>${escapeHtml(l.day)}: ${l.kind === 'payout' ? 'paid out' : escapeHtml(l.note || 'streak bonus')} ${formatCents(l.cents)}${l.kind === 'payout' && l.left_cents > 0 ? `, ${formatCents(l.left_cents)} left` : ''}</li>`).join('')
      + hist.weeks.map((w) => `<li>Week of ${escapeHtml(w.week_start)}: chores earned ${formatCents(w.earned_cents)}</li>`).join('') + `</ul></details>` : '');
}

/* The steps of a bonus ('ms': days and a payment) or of higher pay ('lv':
   days and cents a chore), each with Change, and the one being changed. */
function stStepsHtml(kind, steps, locked) {
  const ms = kind === 'ms';
  const edit = (i, days, amt) => `<div class="st-row sub" data-st-key="${kind}"><div class="tx"><div class="st-fields">`
    + `<label>${ms ? 'Days in a row' : 'From this many days'}<input class="st-in" type="number" min="1" max="1000" inputmode="numeric" name="st_days" data-st-for="${kind}:${i}" value="${days}"></label>`
    + (ms ? `<label>Pays, in dollars<input class="st-in" type="number" min="0" step="0.01" inputmode="decimal" name="st_amt" data-st-for="${kind}:${i}" value="${amt}"></label>`
      : `<label>Cents a chore<input class="st-in" type="number" min="0" max="500" inputmode="numeric" name="st_amt" data-st-for="${kind}:${i}" value="${amt}"></label>`)
    + `</div><div class="st-btns">${stBtn('Save', `data-st-step-save="${kind}:${i}"`, 'pri', locked)}${stBtn('Cancel', 'data-st-step="none"')}`
    + (i === 'new' ? '' : stBtn('Remove', `data-st-step-del="${kind}:${i}"`, 'bad', locked)) + `</div></div></div>`;
  const last = steps.length ? steps[steps.length - 1] : null;
  const rows = steps.map(([d, c], i) => (stBonus === `${kind}:${Number(d)}`
    ? edit(Number(d), Number(d), ms ? (Number(c) / 100).toFixed(2).replace(/\.00$/, '') : Number(c))
    : stRow({ cls: 'sub', key: i ? '' : kind,
      k: ms ? `At ${Number(d)} days in a row, pay ${formatBonus(c)}` : `From ${Number(d)} days in a row, ${stMoney(c)} a chore`,
      ctl: stBtn('Change', `data-st-step="${kind}:${Number(d)}" aria-label="Change the ${Number(d)} day ${ms ? 'bonus' : 'pay'}"`, '', locked) }))).join('');
  const add = stBonus === `${kind}:new`
    ? edit('new', Math.min(1000, (last ? Number(last[0]) : 0) + 25), ms ? 10 : Math.min(500, (last ? Number(last[1]) : Number(rwRules().cents_per_chore)) + 5))
    : stRow({ cls: 'sub st-add', k: '', key: steps.length ? '' : kind, ctl: stBtn(ms ? '+ Add another bonus' : '+ Add a step', `data-st-step="${kind}:new"`, '', locked) });
  return rows + add;
}

function stWalletHtml() {
  if (!rwState) {
    return stCard('', rwError ? stNote(escapeHtml(rwError)) + stBtn('Try again', 'data-st-reload="rewards"') : stNote('Loading.'));
  }
  if (rwState.pin_key_missing) return stCard('', stNote(escapeHtml(PIN_KEY_MISSING), 'warn'));
  const on = stWalletOn();
  const locked = stLocked();
  const lock = stLockBar('Changing amounts and paying out');
  const sw = stCard('', stRow({ ic: 'wallet', key: 'rewards', k: 'Chore wallet',
    s: on ? `On since ${escapeHtml(rwSinceLabel(rwState.launch.day || '', rwState.today))}.`
      : (rwState.launch ? 'Off. Turning it back on keeps every wallet as it was.' : 'Off. When it turns on, everyone keeps the streak they have now and every wallet starts at $0.'),
    ctl: stSwitch(on, 'Chore wallet', 'data-st-wallet="1"', locked) }));
  if (!on) return lock + stCols(sw, '');
  const s = rwRules();
  const people = rwState.people || [];
  const gone = people.filter((k) => !k.active);
  return lock + stCols(
    sw + stCard('Pay out', people.filter((k) => k.active).map((k) => stPayRow(k, rwState.today, locked)).join('')
      + (gone.length ? `<div class="st-sub">Not on the wall</div>${gone.map((k) => stPayRow(k, rwState.today, locked)).join('')}` : '')
      + stNote('Who earns money is under People and chores.'), 'Paid sets a wallet back to $0. Pay part leaves the rest.')
    + stCard('', stCostHtml()),
    stCard('Rules',
      stRow({ ic: 'cash', key: 'chore', k: 'Each chore pays', s: 'Personal goals and one-time items don’t earn money.', cls: 'st-tm',
        ctl: `<div class="st-step"><button type="button" data-rw-step="-5" aria-label="5 cents less"${locked ? ' disabled' : ''}>−</button>`
          + `<input class="st-num" type="number" min="0" max="500" inputmode="numeric" name="cents_per_chore" value="${Number(s.cents_per_chore)}" aria-label="Cents a chore"${locked ? ' disabled' : ''}><span>¢</span>`
          + `<button type="button" data-rw-step="5" aria-label="5 cents more"${locked ? ' disabled' : ''}>+</button></div>` })
      + stRow({ ic: 'flame', key: 'bonus_on', k: 'Streak bonus', s: 'A one-time payment when a streak reaches a set length.',
        ctl: stSwitch(s.bonus_on, 'Streak bonus', 'data-rw-toggle="bonus_on"', locked) })
      + (s.bonus_on ? stStepsHtml('ms', s.milestones || [], locked)
        + stRow({ cls: 'sub st-tm', key: 'restart_on', k: 'After the biggest bonus', s: 'Keep counting goes on to the next day. Start over goes back to 1. The bonuses can be earned again either way.',
          ctl: stSeg('After the biggest bonus', [['0', 'Keep counting'], ['1', 'Start over']], s.restart_on ? '1' : '0', 'data-rw-restart', { disabled: locked }) }) : '')
      + stRow({ ic: 'cash', key: 'levels_on', k: 'Pay more on a long streak', s: 'For example 35¢ a chore after 25 days.',
        ctl: stSwitch(s.levels_on, 'Pay more on a long streak', 'data-rw-toggle="levels_on"', locked) })
      + (s.levels_on ? stStepsHtml('lv', s.levels || [], locked) : '')
      + stRow({ ic: 'shield', key: 'shields_on', k: 'Shields', s: `A missed day uses one, so the streak is kept. One free, one more every ${Number(s.shield_every)} good days, up to ${Number(s.shield_max)}.`,
        ctl: stSwitch(s.shields_on, 'Shields', 'data-rw-toggle="shields_on"', locked) })
      + stRow({ ic: 'clock', key: 'fix_cutoff', k: 'Fix yesterday without the PIN until', s: 'After that, changing yesterday needs a parent.', cls: 'st-tm',
        ctl: `<input class="st-in" type="time" name="fix_cutoff" value="${escapeHtml(s.fix_cutoff || '')}" aria-label="Fix yesterday without the PIN until"${locked ? ' disabled' : ''}>` }),
      'Changes apply from today on'));
}

/* The one wallet switch. On turns the feature on and, the first time, starts
   the wallets. */
async function stWalletSwitch() {
  if (!rwState) return;
  if (stWalletOn()) { await toggleIntegration('rewards'); return; }
  await stSave('rewards', async () => {
    if (!rwState.feature_on) await jParent('/api/integrations/rewards', stJson('PATCH', { enabled: true }), 'Turning on the wallet needs a parent.');
    if (!rwState.launch) await jParent('/api/rewards/enable', { method: 'POST' }, 'Turning on the wallet needs a parent.');
  }, { after: stLoadRewards });
}

async function stPaid(btn) {
  const pid = Number(btn.dataset.rwPay);
  const k = ((rwState && rwState.people) || []).find((p) => p.id === pid);
  if (btn.disabled || !k) return;
  btn.disabled = true;          // a double tap must not send a second payout
  stRedraw();
  let paid = null;
  // "expect" is the amount on this page and "last" the newest payout on it:
  // the hub refuses if either has changed, so a repeat can't pay twice
  const shown = Math.round(Number(k.balance_cents) || 0);
  const last = newestPayout(k);
  const ok = await stSave(`pay:${pid}`, async () => {
    try {
      const r = await jParent(`/api/rewards/payout/${pid}?expect=${shown}&last=${last ? Number(last.id) || 0 : 0}`, { method: 'POST' }, 'Marking a wallet paid needs a parent.');
      paid = r && r.paid;
    } catch (e) {
      console.warn('settings: Paid did not go through', e);   // the page has plain words, not the cause
      // no answer, one that can't be read, or a hub that broke: it may have gone through
      const broke = e && Number(e.status) >= 500;
      if (broke || (e && e.name !== 'Error')) {   // the same rule as the Pay box
        throw new Error(`${broke ? 'The hub had a problem' : 'The hub didn’t answer'}, so this may already be paid. Look at the history before paying again.`);
      }
      const d = e && e.status === 409 && e.detail;
      if (!d || !d.balance_changed) throw e;
      const holds = Math.round(Number(d.balance_cents) || 0);
      const since = d.paid_since || [];
      if (holds && since.length) throw new Error(since.includes(shown) ? alreadyPaidWords(shown, holds) : paidSinceWords(since, holds));
      throw new Error(holds ? `The wallet holds ${formatCents(holds)} now, so nothing was paid. Check the amount and tap Paid again.`
        : 'This wallet is already paid. It’s back to $0.');
    }
    // Try again looks at the amount first: the payout itself is always a new tap
  }, { retry: () => { stFeedback = null; return stLoadRewards(); }, after: stLoadRewards });
  if (ok) showToast(payoutToastText(paid, rwState && rwState.today));
}

const ST_GONE = 'Another screen changed or removed that one, so nothing was saved here.';

/* Where a bonus sits now, found by its days: another screen may have added or
   removed one above it since this page was drawn. -1 when it is gone. */
function stStepAt(id) {
  const [kind, days] = id.split(':');
  return (rwRules()[kind === 'ms' ? 'milestones' : 'levels'] || []).findIndex((s) => Number(s[0]) === Number(days));
}

function stStepGone(kind) {
  stBonus = null;
  stFeedback = { key: kind, ok: false, text: ST_GONE };
  stPaint(true);
  return Promise.resolve(false);
}

function stStepSave(id) {
  const [kind, which] = id.split(':');
  const at = which === 'new' ? -1 : stStepAt(id);
  if (which !== 'new' && at < 0) return stStepGone(kind);
  const pane = stPart('pane');
  const days = Math.round(Number(pane.querySelector('[name="st_days"]').value));
  const raw = Number(pane.querySelector('[name="st_amt"]').value);
  const amt = Math.round(kind === 'ms' ? raw * 100 : raw);
  const field = kind === 'ms' ? 'milestones' : 'levels';
  const list = (rwRules()[field] || []).map((s) => [...s]);
  const clash = list.some((s, n) => Number(s[0]) === days && n !== at);
  const why = !(days >= 1 && days <= 1000) ? 'Days must be between 1 and 1000.'
    : (!Number.isFinite(amt) || amt < 0 ? 'Type how much it pays.' : (clash ? `There is already one at ${days} days.` : ''));
  if (why) {
    stFeedback = { key: kind, ok: false, text: why, retry: () => stStepSave(id) };
    stPaintFeedback();          // in place: what was typed stays
    return Promise.resolve(false);
  }
  if (at < 0) list.push([days, amt]); else list[at] = [days, amt];
  stBonus = null;
  return rwChange(kind, { [field]: list.sort((a, b) => a[0] - b[0]) });
}

function stStepDel(id) {
  const [kind] = id.split(':');
  const at = stStepAt(id);
  if (at < 0) return stStepGone(kind);
  const field = kind === 'ms' ? 'milestones' : 'levels';
  stBonus = null;
  return rwChange(kind, { [field]: (rwRules()[field] || []).filter((s, n) => n !== at) });
}

/* ---- Whole family > Calendars and lists ---- */

function stCalVal() {
  const icloud = caldavIntegration();
  const own = icloud && icloud.enabled ? (caldavUi.collections || []).filter((c) => c.enabled && c.comp_type !== 'VTODO').length : 0;
  if (icloud && stTrouble(icloud)) return { warn: 'iCloud needs a look' };
  const cals = (stSetup && stSetup.calendars) || [];
  if (cals.some((c) => c.failing)) return { warn: 'A calendar needs a look' };
  const n = cals.length + own;
  return n ? `${n} calendar${n === 1 ? '' : 's'}` : '';
}

function stCalHtml() {
  const cals = (stSetup && stSetup.calendars) || [];
  const icloud = caldavIntegration();
  const src = (hubData && hubData.todo_source) || 'local';
  const readonly = !icloud || icloud.readonly !== false;   // the hub starts read-only
  return stCols(
    stCard('Calendars', stCalListHtml(cals))
    + stCard('To-do list', icloud
      ? stSeg('Where the to-do list is kept', [['local', 'On this hub'], ['icloud', 'iCloud Reminders']], src, 'data-todo-source')
        + stNote(src === 'icloud' ? (readonly ? 'It shows your Reminders. To check them off here, turn on the switch under iCloud.' : 'It shows your Reminders, the same as on your phone.')
          : 'The list is kept here, for everyone at the wall.')
      : stNote('The list is kept on this hub. Connect iCloud to use Reminders instead.'), '', 'todo_source'),
    stCard('iCloud', caldavPanelHtml(icloud, caldavUi), icloud ? '' : 'Calendars and Reminders', 'icloud'));
}

/* The calendars, and the form that adds or changes one. Those from the setup
   file on the hub's computer only say so; one added here has an Edit button. */
function stCalListHtml(cals) {
  if (!stSetup) {
    return stNote(stSetupError ? 'Couldn’t load the calendar list.' : 'Loading.')
      + (stSetupError ? stBtn('Try again', 'data-st-reload="setup"') : '');
  }
  const broken = stSetup.connections_problem;
  const adding = stCal && stCal.id === 'new';
  const filed = cals.some((c) => !c.id);
  return (stSetupError ? stNote('This list may be out of date. The hub could not refresh it.', 'warn') : '')
    + cals.map((c) => (stCal && c.id && stCal.id === c.id ? stCalFormHtml()
      : stRow({ cls: 'st-slim', key: c.id ? `cal:${c.id}` : '',
        k: `<span class="st-person" style="--pc:${safeColor(c.color)}"><i></i>${escapeHtml(c.name)}</span>`,
        s: c.failing ? 'Not loading. The wall keeps the last events it saw.' : '', warn: !!c.failing,
        ctl: c.id ? stBtn('Edit', `data-st-cal="${escapeHtml(c.id)}" aria-label="Edit ${escapeHtml(c.name)}"`)
          : `<span class="st-tag">${c.kind === 'ics' ? 'Shared link' : 'Google'}</span>` }))).join('')
    + (broken ? stNote(escapeHtml(broken), 'warn') : cals.length ? '' : adding ? '' : stNote('No calendars yet. Add one with its link, and its events show up on every screen.'))
    + (adding ? stCalFormHtml() : stCal || broken ? '' : `<div class="st-btns">${stBtn('Add a calendar', 'data-st-cal="new"', 'pri')}</div>`)
    + (filed && !stCal ? stNote(cals.some((c) => c.id) ? 'The ones without an Edit button come from the setup file on the hub’s computer.'
      : 'These come from the setup file on the hub’s computer.') : '');
}

/* Where each kind of calendar keeps its link. */
const ST_CAL_HELP = [
  ['Google', 'On a computer, open Google Calendar and its Settings. Pick the calendar on the left, then copy <b>Secret address in iCal format</b>.'],
  ['iPhone or iCloud', 'Easiest is to connect iCloud on this page. Or share one calendar as a Public Calendar and copy its link.'],
  ['School, team or anything else', 'Look for Subscribe, Export or iCal on its website, and copy that link.'],
];

/* Open the form: 'new', or the id of one added here. The link typed lives only
   in here until the hub has it, and the hub never sends one back. */
function stCalOpen(id) {
  const cals = (stSetup && stSetup.calendars) || [];
  const cal = cals.find((c) => c.id && c.id === id);
  if (id !== 'new' && !cal) {
    const was = stCal && stCal.id;
    stCal = null; stFeedback = null;
    stPaint(true);
    return stFocusOn(`[data-st-cal="${was || 'new'}"]`);
  }
  stFeedback = null;
  stCal = { id, link: '', name: cal ? cal.name : '', color: cal ? cal.color : freshColor(cals), found: null, busy: '', error: '', ask: false };
  stPaint(true);
  // a field would bring up a phone's keyboard unasked
  stFocusOn(cal || phoneLayoutActive() ? '.st-calform' : '[name="st_cal_link"]');
  return undefined;
}

/* The control that was tapped is gone after most steps here: put the keyboard's
   place on what comes next, not back at the top of the page. */
function stFocusOn(sel) {
  const el = stPart('pane') && stPart('pane').querySelector(sel);
  if (el && el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
}

function stCalFoundWords(f) {
  if (!f.count) return 'It works. Nothing is coming up on it right now.';
  const d = f.next && calDate(String(f.next.start_ts).slice(0, 10));
  return `It works. ${f.count} ${f.count === 1 ? 'event is' : 'events are'} coming up`
    + (d && !Number.isNaN(d.getTime()) ? `, starting with ${escapeHtml(f.next.title)} on ${WDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}.` : '.');
}

function stCalFormHtml() {
  const f = stCal;
  const off = f.busy ? ' disabled' : '';
  const isNew = f.id === 'new';
  const linkField = (label) => `<label>${label}<input class="st-in" data-osk="1" name="st_cal_link" type="text" inputmode="url" value="${escapeHtml(f.link)}" placeholder="Paste the link here" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"${off}></label>`;
  const why = f.error ? `<div class="st-why" role="alert">${escapeHtml(f.error)}</div>` : '';
  const cancel = stBtn('Cancel', 'data-st-cal="none"', '', f.busy);
  const open = `<div class="st-form st-calform" data-st-key="cal_form" role="group" tabindex="-1" aria-label="${isNew ? 'Add a calendar' : 'Change this calendar'}">`;
  if (isNew && !f.found) {
    return `${open}${linkField('Calendar link')}${why}`
      + `<div class="st-btns">${stBtn(f.busy ? 'Checking…' : 'Check the link', 'data-st-cal-check="1"', 'pri', f.busy)}${cancel}</div>`
      + `<details class="st-fold" data-st-fold="cal"><summary>Where do I find the link?</summary>`
      + ST_CAL_HELP.map(([k, s]) => `<p class="st-note"><b>${k}.</b> ${s}</p>`).join('') + `</details>`
      + stNote(`${phoneLayoutActive() ? '' : 'On the wall? It’s easier to open the hub on a phone or computer, where you can paste. '}The hub only reads the calendar. A private link stays on the hub and is never shown again.`) + `</div>`;
  }
  return `${open}${isNew ? `<div class="st-calfound" role="status">${ST_IC.check}<span>${stCalFoundWords(f.found)}</span></div>`
    + `<div>${stBtn('Use a different link', 'data-st-cal-relink="1"', 'bare', f.busy)}</div>` : ''}`
    + `<label>Name<input class="st-in" data-osk="1" name="st_cal_name" type="text" maxlength="40" value="${escapeHtml(f.name)}" autocomplete="off"${off}></label>`
    + `<div class="st-calcolor"><span id="st-cal-color">Color</span><div class="swatches" role="group" aria-labelledby="st-cal-color">`
    + SWATCHES.map((hx, n) => `<button class="swatch${hx === f.color ? ' selected' : ''}" type="button" style="background:${safeColor(hx)}" data-st-cal-color="${hx}" aria-pressed="${hx === f.color ? 'true' : 'false'}" aria-label="Color ${n + 1} of ${SWATCHES.length}"${off}></button>`).join('') + `</div></div>`
    + (isNew ? '' : linkField('New link, only if the old one stopped working'))
    + why
    + `<div class="st-btns">${stBtn(f.busy || (isNew ? 'Add calendar' : 'Save'), 'data-st-cal-save="1"', 'pri', f.busy)}${cancel}`
    + (isNew ? '' : stBtn(f.ask ? 'Yes, remove it' : 'Remove', `data-st-cal-remove="${f.ask ? 'yes' : 'ask'}"`, 'bad', f.busy)) + `</div>`
    + (f.ask ? stNote('It leaves every screen. The calendar itself is not touched, and you can add it again with its link.') : '') + `</div>`;
}

/* What is in the form's fields, kept as it is typed so a redraw puts it back. */
function stCalKeep(t) {
  const name = t && t.getAttribute && t.getAttribute('name');
  if (!stCal || (name !== 'st_cal_link' && name !== 'st_cal_name')) return;
  stCal[name === 'st_cal_link' ? 'link' : 'name'] = t.value;
}

async function stCalCheck() {
  const f = stCal;
  if (!f || f.busy) return;
  f.error = f.link.trim() ? '' : 'Paste the calendar’s link first.';
  if (f.error) { stPaint(true); return; }
  f.busy = 'Checking…';
  stPaint(true);
  try {
    f.found = await jParent('/api/connections/calendars/test', stJson('POST', { link: f.link }), 'Adding a calendar needs a parent.');
    if (!f.name) f.name = f.auto = f.found.name || '';
  } catch (e) {
    console.warn('settings: a calendar link did not pass', e && e.status);
    const { slow, said } = stWhy(e);
    f.error = slow ? 'That took too long. Try again in a minute.' : (said || 'Couldn’t reach the hub. Check that it’s on, then try again.');
  }
  f.busy = '';
  if (stCal !== f) return;             // closed or left meanwhile: nothing to draw
  stPaint(true);
  stFocusOn(f.found ? '[data-st-cal-save]' : '[data-st-cal-check]');
}

function stCalSave() {
  const f = stCal;
  if (!f || f.busy) return Promise.resolve(false);
  f.error = f.name.trim() ? '' : 'Give the calendar a name.';
  f.ask = false;
  if (f.error) { stPaint(true); return Promise.resolve(false); }
  const isNew = f.id === 'new';
  const body = { name: f.name, color: f.color, ...(f.link.trim() ? { link: f.link } : {}) };
  return stCalWrite(f, isNew ? 'Adding…' : 'Saving…', isNew ? 'POST' : 'PATCH', body, isNew ? `${f.name.trim()} is added` : 'Saved for the whole family');
}

function stCalRemove(sure) {
  const f = stCal;
  if (!f || f.busy) return Promise.resolve(false);
  f.error = '';
  if (!sure) { f.ask = true; stPaint(true); stFocusOn('[data-st-cal-remove]'); return Promise.resolve(false); }
  return stCalWrite(f, 'Removing…', 'DELETE', null, `${f.name.trim() || 'The calendar'} is removed`);
}

/* The one way the form writes. A failure keeps the form and everything typed. */
async function stCalWrite(f, busy, method, body, words) {
  f.busy = busy;
  stFeedback = null;
  stPaint(true);
  const url = '/api/connections/calendars' + (f.id === 'new' ? '' : `/${encodeURIComponent(f.id)}`);
  const ok = await stSave('cal_form', async () => {
    try {
      await jParent(url, body ? stJson(method, body) : { method }, 'Changing the calendars needs a parent.');
      f.link = '';
      if (stCal === f) stCal = null;
    } finally {
      f.busy = '';
      await stLoadSetup();        // also after a failure: a slow hub may have done it
    }
  }, { words, retry: () => (stCal !== f ? undefined : method === 'DELETE' ? stCalRemove(true) : stCalSave()) });   // what the fields say now
  if (ok) stFocusOn('[data-st-cal="new"]');
  return ok;
}

/* ---- cameras ---- */

/* The kinds of camera the form knows. `sign` ones need only an address and the
   camera's own sign-in; the others a link. The id is the server's. */
const ST_CAM_KINDS = [
  ['unifi', 'UniFi Protect', 'In Protect on a computer, open the camera’s settings and turn on its RTSPS stream (newer versions keep it under Share Livestream). Copy the Medium link for the wall, and the High one for full screen.'],
  ['reolink', 'Reolink', 'Turn on RTSP in the camera’s network settings first, under Advanced, Port Settings. Battery cameras can’t do this.', true],
  ['tapo', 'Tapo', 'In the Tapo app, open the camera’s Advanced Settings and make a Camera Account. Use that name and password here, not your Tapo sign-in. Battery cameras can’t do this.', true],
  ['amcrest', 'Amcrest or Dahua', 'Use the camera’s own user name and password, the ones its web page asks for.', true],
  ['hikvision', 'Hikvision', 'Use the camera’s own user name and password, the ones its web page asks for.', true],
  ['other', 'Another camera', 'Look for an RTSP link in the camera’s app or manual. Wyze, Ring, Nest and Blink cameras don’t have one. Wyze can still work, and the setup guide on the project’s GitHub page says how.'],
];

function stCamVal() {
  const cams = stSetup && stSetup.cameras;
  return cams ? (cams.length ? `${cams.length} ${cams.length === 1 ? 'camera' : 'cameras'}` : 'None yet') : '';
}

function stCamHtml() {
  if (!stSetup) {
    return stCard('', stNote(stSetupError ? 'Couldn’t load the cameras.' : 'Loading.')
      + (stSetupError ? stBtn('Try again', 'data-st-reload="setup"') : ''));
  }
  const cams = stSetup.cameras || [];
  const broken = stSetup.connections_problem;
  const adding = stCam && stCam.id === 'new';
  const filed = cams.some((c) => !c.id);
  const typed = cams.some((c) => c.id);
  return stCard('', (stSetupError ? stNote('This list may be out of date. The hub could not refresh it.', 'warn') : '')
    + cams.map((c) => (stCam && c.id && stCam.id === c.id ? stCamFormHtml()
      : stRow({ cls: 'st-slim', key: c.id ? `cam:${c.id}` : '', k: escapeHtml(c.name),
        ctl: c.id ? stBtn('Edit', `data-st-cam="${escapeHtml(c.id)}" aria-label="Edit ${escapeHtml(c.name)}"`)
          : '<span class="st-tag">Setup file</span>' }))).join('')
    + (broken ? stNote(escapeHtml(broken), 'warn') : cams.length || adding ? '' : stNote('No cameras yet. Add one, and its live picture shows up on every screen.'))
    + (adding ? stCamFormHtml() : stCam || broken ? ''
      : stSetup.camera_server === false ? stNote('This hub was started without its camera server, so cameras can’t be added here. The setup guide on the project’s GitHub page says how to turn it on.', 'warn')
        : `<div class="st-btns">${stBtn('Add a camera', 'data-st-cam="new"', 'pri')}</div>`)
    + (filed && !stCam ? stNote(typed ? 'The ones without an Edit button come from the setup file on the hub’s computer.'
      : 'These come from the setup file on the hub’s computer.') : '')
    + (stCam ? '' : stNote('The hub only shows the picture. It never records, and it never plays sound.')));
}

/* Open the form: 'new', or the id of one added here. The password lives only
   in here until the hub has it, and the hub never sends one back. */
function stCamOpen(id) {
  const cam = ((stSetup && stSetup.cameras) || []).find((c) => c.id && c.id === id);
  if (id !== 'new' && !cam) {
    const was = stCam && stCam.id;
    stCam = null; stFeedback = null;
    stPaint(true);
    return stFocusOn(`[data-st-cam="${was || 'new'}"]`);
  }
  stFeedback = null;
  stCam = { id, kind: '', address: '', user: '', password: '', link: '', hd: '', name: cam ? cam.name : '', found: null, busy: '', error: '', ask: false };
  stPaint(true);
  return stFocusOn('[data-st-key="cam_form"]');
}

function stCamField(label, name, value, more) {
  const f = stCam;
  return `<label>${label}<input class="st-in" data-osk="1" name="st_cam_${name}" type="text" value="${escapeHtml(value)}"`
    + ` autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" ${more || ''}${f.busy ? ' disabled' : ''}></label>`;
}

function stCamFormHtml() {
  const f = stCam;
  const isNew = f.id === 'new';
  const why = f.error ? `<div class="st-why" role="alert">${escapeHtml(f.error)}</div>` : '';
  const cancel = stBtn('Cancel', 'data-st-cam="none"', '', f.busy);
  const open = `<div class="st-form st-calform" data-st-key="cam_form" role="group" tabindex="-1" aria-label="${isNew ? 'Add a camera' : 'Change this camera'}">`;
  const name = stCamField('Name', 'name', f.name, 'maxlength="40" placeholder="Front door"');
  if (!isNew) {
    return `${open}${name}${why}`
      + `<div class="st-btns">${stBtn(f.busy || 'Save', 'data-st-cam-save="1"', 'pri', f.busy)}${cancel}`
      + stBtn(f.ask ? 'Yes, remove it' : 'Remove', `data-st-cam-remove="${f.ask ? 'yes' : 'ask'}"`, 'bad', f.busy) + `</div>`
      + stNote(f.ask ? 'It leaves every screen. Nothing changes on the camera, and you can add it again.'
        : 'New password or address? Remove the camera here and add it again.') + `</div>`;
  }
  if (f.found) {
    return `${open}<img class="st-campic" src="${escapeHtml(f.found.picture)}" alt="What the camera sees right now">`
      + `<div class="st-calfound" role="status">${ST_IC.check}<span>It works.${f.found.sharper ? ' Full screen gets a sharper picture.' : ''}</span></div>`
      + (f.found.sharper_failed ? stNote(`The sharper link didn’t work, so full screen will use the first one. ${escapeHtml(f.found.sharper_failed)} To fix it, go back.`, 'warn') : '')
      + name + why
      + `<div class="st-btns">${stBtn(f.busy || 'Add camera', 'data-st-cam-save="1"', 'pri', f.busy)}${stBtn('Go back', 'data-st-cam-again="1"', '', f.busy)}${cancel}</div></div>`;
  }
  const kind = ST_CAM_KINDS.find(([k]) => k === f.kind);
  const kinds = `<div class="st-camkinds"><span id="st-cam-kind">What kind of camera is it?</span><div class="st-camgrid" role="group" aria-labelledby="st-cam-kind">`
    + ST_CAM_KINDS.map(([k, words]) => `<button class="st-go${k === f.kind ? ' pri' : ''}" type="button" data-st-cam-kind="${k}" aria-pressed="${k === f.kind ? 'true' : 'false'}"${f.busy ? ' disabled' : ''}>${words}</button>`).join('') + `</div></div>`;
  if (!kind) return `${open}${kinds}${why}<div class="st-btns">${cancel}</div></div>`;
  const fields = kind[3]
    ? stCamField('Camera’s address', 'address', f.address, 'inputmode="url" placeholder="192.168.1.50"')
      + stCamField('User name', 'user', f.user)
      + stCamField('Password', 'password', f.password).replace('type="text"', 'type="password"').replace('autocomplete="off"', 'autocomplete="new-password"')
    : stCamField('Camera link', 'link', f.link, 'inputmode="url" placeholder="Paste the link here"')
      + stCamField('Sharper link for full screen, if it has one', 'hd', f.hd, 'inputmode="url"');
  return `${open}${kinds}${stNote(kind[2])}${fields}${why}`
    + `<div class="st-btns">${stBtn(f.busy || 'Show me the picture', 'data-st-cam-look="1"', 'pri', f.busy)}${cancel}</div>`
    + (f.busy ? stNote('A camera that was asleep can take a few seconds.') : stNote(`${kind[3] ? 'The password' : 'The link'} stays on the hub and is never shown again.`)) + `</div>`;
}

/* What is in the form's fields, kept as it is typed so a redraw puts it back. */
function stCamKeep(t) {
  const name = t && t.getAttribute && t.getAttribute('name');
  const m = stCam && name && /^st_cam_(address|user|password|link|hd|name)$/.exec(name);
  if (m) stCam[m[1]] = t.value;
}

/* What the hub needs to reach it: a known maker's sign-in, or the link. */
function stCamBody(f) {
  const sign = (ST_CAM_KINDS.find(([k]) => k === f.kind) || [])[3];
  return sign ? { brand: f.kind, address: f.address, user: f.user, password: f.password } : { link: f.link, hd: f.hd };
}

async function stCamLook() {
  const f = stCam;
  if (!f || f.busy) return;
  const b = stCamBody(f);
  f.error = b.brand ? (f.address.trim() && f.user.trim() && f.password ? '' : 'Fill in the address, the user name and the password.')
    : (f.link.trim() ? '' : 'Paste the camera’s link first.');
  if (f.error) { stPaint(true); return; }
  f.busy = 'Looking…';
  stPaint(true);
  try {
    f.found = await jParent('/api/connections/cameras/test', { ...stJson('POST', b), timeout: 40000 }, 'Adding a camera needs a parent.');
  } catch (e) {
    console.warn('settings: a camera did not pass', e && e.status);
    const { slow, said } = stWhy(e);
    f.error = slow ? 'That took too long. Try again in a minute.' : (said || 'Couldn’t reach the hub. Check that it’s on, then try again.');
  }
  f.busy = '';
  if (stCam !== f) return;             // closed or left meanwhile: nothing to draw
  stPaint(true);
  stFocusOn(f.found ? (phoneLayoutActive() ? '[data-st-key="cam_form"]' : '[name="st_cam_name"]') : '[data-st-cam-look]');
}

function stCamSave() {
  const f = stCam;
  if (!f || f.busy) return Promise.resolve(false);
  f.error = f.name.trim() ? '' : 'Give the camera a name.';
  f.ask = false;
  if (f.error) { stPaint(true); return Promise.resolve(false); }
  const isNew = f.id === 'new';
  return stCamWrite(f, isNew ? 'Adding…' : 'Saving…', isNew ? 'POST' : 'PATCH',
    { name: f.name, ...(isNew ? stCamBody(f) : {}) }, isNew ? `${f.name.trim()} is added` : 'Saved for the whole family');
}

function stCamRemove(sure) {
  const f = stCam;
  if (!f || f.busy) return Promise.resolve(false);
  f.error = '';
  if (!sure) { f.ask = true; stPaint(true); stFocusOn('[data-st-cam-remove]'); return Promise.resolve(false); }
  return stCamWrite(f, 'Removing…', 'DELETE', null, `${f.name.trim() || 'The camera'} is removed`);
}

/* The one way the form writes. A failure keeps the form and everything typed. */
async function stCamWrite(f, busy, method, body, words) {
  f.busy = busy;
  stFeedback = null;
  stPaint(true);
  const url = '/api/connections/cameras' + (f.id === 'new' ? '' : `/${encodeURIComponent(f.id)}`);
  const more = { words, retry: () => (stCam !== f ? undefined : method === 'DELETE' ? stCamRemove(true) : stCamSave()) };
  const ok = await stSave('cam_form', async () => {
    try {
      const done = await jParent(url, { ...(body ? stJson(method, body) : { method }), timeout: 40000 }, 'Changing the cameras needs a parent.');
      if (done && done.shown === false) {
        more.words = 'Added, but Cameras is off. Turn it on under What’s on the wall';
        showToast(more.words + '.');     // a phone shows only a check mark for a save
      }
      f.password = f.link = f.hd = '';
      if (stCam === f) stCam = null;
    } finally {
      f.busy = '';
      await stLoadSetup();        // also after a failure: a slow hub may have done it
    }
  }, more);
  if (ok) stFocusOn('[data-st-cam="new"]');
  return ok;
}

/* The iCloud account: a sign-in form, or who is signed in, what is shown and
   whether changes go back. Pure. `ui` is hub.js's caldavUi; it never holds
   the password, which lives only in its own field until it is sent. */
function caldavPanelHtml(integ, ui) {
  const st = ui || {};
  if (!integ) {
    return `<div class="st-form"><label>Apple ID<input class="st-in" id="caldav-user-input" type="text" value="${escapeHtml(st.user || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" ${st.connecting ? 'disabled' : ''}></label>`
      + `<label>App-specific password<input class="st-in" id="caldav-pw-input" type="password" autocomplete="off" ${st.connecting ? 'disabled' : ''}></label>`
      + (st.formError ? `<div class="st-why" role="alert">${escapeHtml(st.formError)}</div>` : '')
      + `<div class="st-btns">${stBtn(st.connecting ? 'Connecting…' : 'Connect', 'data-caldav-connect="1"', 'pri', st.connecting)}</div></div>`
      + stNote('Use an app-specific password, not your normal one. You make it in your Apple account settings. A separate Apple ID just for the hub, with your calendars shared to it, is safest. It is kept on the hub and never shown again.');
  }
  const warn = integ.status === 'needs_auth' ? 'The sign-in has stopped working. Sign out, then connect again.'
    : (integ.status === 'error' ? 'iCloud is reporting a problem. Tap Test to see what it says.' : '');
  const readonly = integ.readonly !== false;
  const n = (v) => Number(v) || 0;
  const plural = (k) => `${k} change${k === 1 ? '' : 's'}`;
  const notes = (Array.isArray(integ.lists_gone) ? integ.lists_gone : []).map((name) => stNote(`${escapeHtml(name)}’s iCloud chore list is gone. Pick a new one under People and chores.`, 'warn')).join('')
    + (n(integ.pending) > 0 ? stNote(`${plural(n(integ.pending))} not sent to iCloud yet.`) : '')
    + (n(integ.parked) > 0 ? stNote(`${plural(n(integ.parked))} iCloud would not take, because the list is read-only or gone. Kept here, not sent.`) : '');
  return stRow({ k: escapeHtml(integ.account || 'Signed in'), s: warn || 'Signed in', warn: !!warn, cls: 'st-tm',
    ctl: `<span class="st-btns">${stBtn(st.testing ? 'Testing…' : 'Test', 'data-caldav-test="1"', '', st.testing)}${stBtn('Sign out', 'data-caldav-disconnect="1"', 'bad')}</span>` })
    + (st.testResult ? stNote(escapeHtml(caldavTestMessage(st.testResult)), st.testResult.ok ? 'good' : 'warn') : '')
    + notes
    + stRow({ key: 'icloud_2way', k: 'Reminders can be checked off here', s: readonly ? 'Off. The hub only reads, so nothing here changes your iCloud.' : 'On. Changes made here go back to iCloud and your phone.',
      ctl: stSwitch(!readonly, 'Reminders can be checked off here', `data-caldav-readonly="${readonly ? '0' : '1'}"`) })
    + `<div class="st-sub">Shown on the wall</div>` + caldavCollectionsHtml(st.collections, { error: st.collectionsError });
}

/* One switch for each iCloud calendar and list. A failed load says so, so it
   can't pass for an account with nothing in it. Pure. */
function caldavCollectionsHtml(collections, opts) {
  const list = Array.isArray(collections) ? collections : [];
  if (!list.length) return stNote(opts && opts.error ? 'Couldn’t load the calendars. Tap Test.' : 'No calendars found yet. Tap Test.');
  return (opts && opts.error ? stNote('This list may be out of date. The hub could not refresh it.', 'warn') : '')
    + list.map((c) => stRow({ key: `coll:${c.id}`, cls: 'st-slim',
      k: `<span class="st-person" style="--pc:${c.color ? safeColor(c.color) : 'var(--faint)'}"><i></i>${escapeHtml(c.name)}</span>`,
      ctl: `<span class="st-tag">${c.comp_type === 'VTODO' ? 'Reminders' : 'Calendar'}</span>`
        + stSwitch(c.enabled, c.name, `data-caldav-collection-toggle="${escapeHtml(String(c.id))}"`) })).join('');
}

/* The live icloud_caldav entry, or null when nobody is signed in. */
function caldavIntegration() {
  return stIntegrations().find((it) => it.id === 'icloud_caldav') || null;
}

/* Keep the Apple ID as it is typed, so a redraw puts it back. */
function stKeepAppleId() {
  const el = document.getElementById('caldav-user-input');
  if (el) caldavUi.user = el.value;
}

async function fetchCaldavCollections() {
  if (!caldavIntegration()) {
    caldavUi.collections = [];
    caldavUi.collectionsError = false;
    stRefresh();
    return;
  }
  try {
    const r = await j('/api/integrations/icloud_caldav/collections');
    caldavUi.collections = (r && Array.isArray(r.collections)) ? r.collections : [];
    caldavUi.collectionsError = false;
  } catch (e) {
    // keep the list last shown, and flag it
    console.warn('caldav collections refresh failed; keeping the last list shown', e);
    caldavUi.collectionsError = true;
  }
  stRefresh();
}

/* The id holds a colon ("caldav:ab12"), so it is encoded into the path. */
async function toggleCaldavCollection(id) {
  const cur = (caldavUi.collections || []).find((c) => String(c.id) === id);
  if (!cur) return;
  const want = !cur.enabled;
  await stSave(`coll:${id}`, async () => {
    await j('/api/integrations/icloud_caldav/collections/' + encodeURIComponent(id), stJson('PATCH', { enabled: want }));
    await fetchCaldavCollections();
  });
}

async function connectCaldav() {
  const userInput = document.getElementById('caldav-user-input');
  const pwInput = document.getElementById('caldav-pw-input');
  const user = ((userInput && userInput.value) || '').trim();
  const pw = (pwInput && pwInput.value) || '';
  caldavUi.user = user;
  if (!user || !pw) {
    caldavUi.formError = 'Type both the Apple ID and the app-specific password.';
    stPaint(true);
    return;
  }
  caldavUi.formError = '';
  caldavUi.connecting = true;
  stPaint(true);
  try {
    await jParent('/api/integrations/icloud_caldav/credentials', stJson('POST', { user, app_password: pw }), 'Changing the iCloud account needs a parent.');
  } catch (e) {
    caldavUi.connecting = false;
    caldavUi.formError = e.message || 'Couldn’t connect. Check the Apple ID and password.';
    stPaint(true);
    return;
  }
  // The password's only job was that request: blank every copy of it.
  [pwInput, document.getElementById('caldav-pw-input'), document.getElementById('caldav-user-input')]
    .forEach((el) => { if (el) el.value = ''; });
  caldavUi.user = '';
  caldavUi.connecting = false;
  await poll();                 // the hub now lists iCloud and its account
  stPaint(true);
  await testCaldavConnection(); // say at once whether the password was right
}

/* A bad sign-in comes back as an answer; only a network failure throws. */
async function testCaldavConnection() {
  caldavUi.testing = true;
  stPaint(true);
  let result;
  try {
    result = await j('/api/integrations/icloud_caldav/test', { method: 'POST' });
  } catch (e) {
    result = { ok: false, error: e.message || 'Couldn’t reach the hub.' };
  }
  caldavUi.testing = false;
  caldavUi.testResult = result;
  stPaint(true);
  fetchCaldavCollections();     // a test runs a sync, which can find new calendars
}

async function disconnectCaldav() {
  await stSave('icloud', () => jParent('/api/integrations/icloud_caldav/credentials', { method: 'DELETE' }, 'Signing out of iCloud needs a parent.'),
    { words: 'Signed out of iCloud', after: (ok) => {
      if (!ok) return;
      Object.assign(caldavUi, { testResult: null, formError: '', collections: [], collectionsError: false });
      stLoadSetup();
      stPaint(true);
    } });
}

async function setCaldavReadonly(readonly) {
  await stSave('icloud_2way', () => j('/api/integrations/icloud_caldav', stJson('PATCH', { readonly })));
}

async function setTodoSource(source) {
  if (source === ((hubData && hubData.todo_source) || 'local')) return;   // already so
  const ok = await stSave('todo_source', () => j('/api/todo-source', stJson('PATCH', { source })));
  if (ok && todosViewActive()) await renderTodosFull();
}

/* ---- Whole family > Dimming ---- */

function stDimHtml() {
  const h = dimHoursOf(hubData);
  const time = (name, words, v) => `<label>${words}<select class="st-in" name="${name}" aria-label="Dim ${words.toLowerCase()}"${h.on ? '' : ' disabled'}>${dimTimeOptions(v)}</select></label>`;
  const away = stIntegrations().find((i) => i.id === 'away_dim');
  const says = dimAwayLine(hubData && hubData.dim ? hubData.dim.away : null);
  return stCols(
    stCard('', stRow({ ic: 'moon', key: 'dim', k: 'Dim at night', s: h.on ? `Every screen in the house dims from ${escapeHtml(dimHoursWords(h))}.` : 'No screen dims for the time of day.',
      ctl: stSwitch(h.on, 'Dim at night', 'data-st-dim="1"') })
      + `<div class="st-row sub"><div class="tx"><div class="st-fields">${time('dim_start', 'From', h.start)}${time('dim_end', 'Until', h.end)}</div></div></div>`),
    stCard('', away
      ? stRow({ ic: 'house', key: 'away_dim', k: 'Dim when nobody is home', s: 'Home Assistant is asked once a minute, and the wall dims after it hears nobody is home twice in a row. Phones don’t dim for this.',
        ctl: stSwitch(away.enabled, 'Dim when nobody is home', 'data-integ-toggle="away_dim"') })
        + (away.enabled && says ? stNote(escapeHtml(says)) : '')
      : stRow({ ic: 'house', k: 'Dim when nobody is home', s: ST_NEEDS.away_dim })));
}

async function saveDimHours(patch) {
  stRedraw();     // a refused time must not stay in the picker
  return stSave('dim', () => j('/api/dim-hours', stJson('PUT', patch)));
}

/* ---- Whole family > Parent PIN ---- */

const ST_GUARDS = ['Paying out, and changing what chores pay', 'Adding, changing or deleting a house chore, with the wallet on', 'Changing older days', 'Changing who earns money', 'Turning a card off for everyone',
  'Deleting a person', 'Signing out of iCloud', 'The backup password and folder'];

function stPinHtml() {
  if (!rwState) return stCard('', rwError ? stNote('Couldn’t load the PIN setting.') + stBtn('Try again', 'data-st-reload="rewards"') : stNote('Loading.'));
  if (rwState.pin_key_missing) return stCard('', stNote(escapeHtml(PIN_KEY_MISSING), 'warn'));
  const on = rwState.pin_set;
  return stCols(
    stCard('', stRow({ ic: 'lock', key: 'pin', cls: 'st-tm', k: on ? 'The PIN is on' : 'No PIN is set',
      s: on ? 'Type it once and it is good for two minutes on that screen.' : 'Anyone at the wall can do everything on the list.',
      ctl: `<span class="st-btns">${on ? stBtn('Change', 'data-rw-setpin="1"') + stBtn('Remove', 'data-rw-clearpin="1"', 'bad') : stBtn('Set a PIN', 'data-rw-setpin="1"', 'pri')}</span>` })),
    stCard(on ? 'What it guards' : 'What it would guard', `<ul class="st-list">${ST_GUARDS.map((g) => `<li>${g}</li>`).join('')}</ul>`
      + stNote('Checking off today’s chores, to-dos and trips never ask for it.')));
}

/* Set the PIN, or change it (the old one is asked first and sent along). */
async function stSetPin() {
  let current = null;
  if (stPinSet()) {
    current = await askParentPin('Type the PIN you use now.');
    if (!current) return;
  }
  const a = await askParentPin(`Pick ${current ? 'the new' : 'a parent'} PIN, 4 to 6 digits.`);
  if (!a) { if (current) forgetParentPin(); return; }
  const b = await askParentPin('Type the same PIN again.');
  forgetParentPin();
  if (a !== b) {
    stFeedback = { key: 'pin', ok: false, text: b ? 'Those didn’t match. Nothing was changed.' : 'Nothing was changed.', retry: stSetPin };
    stPaint(true);
    return;
  }
  await stSave('pin', async () => {
    try {
      await j('/api/rewards/pin', stJson('POST', current ? { pin: a, current } : { pin: a }));
    } catch (e) {
      const r = pinRefusal(e);
      if (r && r.pin === 'wrong') throw new Error('The old PIN didn’t match. Nothing was changed.');
      if (r && r.pin === 'locked') throw new Error(pinLockMessage(r.wait_s));
      throw e;
    }
  }, { retry: stSetPin, after: stLoadRewards });
}

async function stClearPin() {
  await stSave('pin', () => jParent('/api/rewards/pin', { method: 'DELETE' }, 'Removing the PIN needs the PIN.'),
    { words: 'PIN removed', after: (ok) => { if (ok) forgetParentPin(); return stLoadRewards(); } });
}

/* ---- The hub > Backups ---- */

function stBackupsVal() {
  if (!bkState) return bkError ? { warn: 'Not loading' } : '';
  if (!bkState.enabled) return bkState.why_off === 'switched_off' || bkState.why_off === 'demo' ? 'Off' : { warn: 'Not running' };
  const ok = bkState.last_ok;
  if (stBackupTrouble(bkState)) return { warn: 'Needs a look' };
  return ok ? backupAgo(ok.at, Date.now()) : 'None yet';
}

const stBackupTrouble = (st) => !!(st.restore_test_overdue || st.password_problem || st.settings_error || st.counts_error
  || (st.restore_test && !st.restore_test.ok)
  || (st.last_error && (!st.last_ok || Date.parse(st.last_error.at) > Date.parse(st.last_ok.at))));

/* The Backups page for a /api/backups answer. Pure. */
function backupsPageHtml(st, error, nowMs, pwOpen, job) {
  if (!st) return stCard('', error ? stNote(escapeHtml(error)) + stBtn('Try again', 'data-st-reload="backups"') : stNote('Loading.'));
  const off = st.why_off === 'switched_off';
  const busy = !!st.running || !!job;
  const ok = st.last_ok;
  const failed = st.last_error && (!ok || Date.parse(st.last_error.at) > Date.parse(ok.at)) ? st.last_error : null;
  const status = st.enabled ? (st.scheduled === false ? 'Hourly copies are paused on this hub. Back up now still works.' : 'On. A copy every hour.')
    : (BACKUP_OFF[st.why_off] || st.why_off_text || 'Off.');
  const c = st.counts;
  const keep = st.keep || {};
  const bad = (t) => (t ? stNote(escapeHtml(t), 'warn') : '');

  let html = stCard('', stRow({ ic: 'backup', key: 'backups', k: 'Hourly backups', s: escapeHtml(status), warn: !st.enabled && !off && st.why_off !== 'demo',
    ctl: stSwitch(!off, 'Hourly backups', 'data-integ-toggle="backups"') })
    + (st.why_off === 'marker_missing' ? stRow({ cls: 'sub st-tm', key: 'bk_adopt', k: 'Moved backups on purpose?', ctl: stBtn('Use this folder', 'data-bk-adopt="1"') }) : '')
    + stRow({ key: 'bk_run', cls: 'st-tm', ic: 'clock', k: 'Last good copy', s: ok ? escapeHtml(backupAgo(ok.at, nowMs)) : 'None yet.',
      ctl: stBtn(busy && job !== 'bk_test' ? 'Backing up…' : 'Back up now', 'data-bk-run="1"', 'pri', !st.enabled || busy) })
    + bad(failed ? `The last try failed ${backupAgo(failed.at, nowMs)}. ${failed.message || ''}` : ''));

  // The monthly restore test: proof the newest copy really opens.
  const rt = st.restore_test;
  let test = 'Not tested yet. The first test runs a day after the first backup.';
  if (rt) {
    const day = restoreTestDate(rt.at, nowMs);
    test = rt.ok && rt.settings_checked === false
      ? `The data opened fine${day ? ` on ${day}` : ''}. The setup files weren’t checked, because ${rt.settings_skip || 'the hub did not say why'}.`
      : `${rt.ok ? 'Passed' : 'Failed'} ${day ? `on ${day}` : 'on a date the hub could not read'}.`;
  }
  html += stCard('', stRow({ key: 'bk_test', cls: 'st-tm', ic: 'cards', k: 'Restore test', s: `${escapeHtml(test)} It runs by itself once a month.`, warn: !!(rt && !rt.ok),
    ctl: stBtn(job === 'bk_test' ? 'Testing…' : 'Test now', 'data-bk-test="1"', '', !st.enabled || busy || !ok) })
    + bad(rt && !rt.ok ? rt.reason : '')
    + bad(st.restore_test_overdue ? 'No restore test has passed in over 35 days. Check the hub’s log.' : ''));

  // The setup files are saved only with a backup password, locked with it.
  const set = !!st.password_set;
  const day = set ? restoreTestDate(st.password_set_at, nowMs) : null;
  const held = set && st.settings && Array.isArray(st.settings.files) ? st.settings.files : [];
  const files = st.password_problem ? 'Not saved. Set the backup password again, because its key on the hub can’t be used.'
    : (!set ? 'Not saved. Set a password and they are saved too.'
      : (st.settings && st.settings.at ? `Saved ${backupAgo(st.settings.at, nowMs)}.` : 'Saved with the next backup.'));
  const form = !set || pwOpen ? `<div class="st-form"><label>${set ? 'New password' : 'Backup password'}<input class="st-in" type="password" name="bk_pw" autocomplete="new-password" placeholder="At least 8 characters"></label>`
    + `<label>The same again<input class="st-in" type="password" name="bk_pw2" autocomplete="new-password"></label>`
    + `<div class="st-btns">${stBtn('Save password', 'data-bk-savepw="1"', 'pri')}${set ? stBtn('Cancel', 'data-bk-pwform="0"') : ''}</div></div>`
    + stNote(`Write it down. You need it to restore the setup files on a new computer.${set ? ' Older copies still need the old password.' : ''}`) : '';
  const right = stCard('Setup files', stRow({ key: 'bk_pw', cls: 'st-tm', k: set ? `Password set${day ? ` on ${escapeHtml(day)}` : ''}` : 'No password yet', s: escapeHtml(files), warn: !!st.password_problem,
    ctl: set && !pwOpen ? stBtn('Change', 'data-bk-pwform="1"') : '' })
    + bad(st.settings_error) + form
    + (held.length ? stNote(`Locked into the ${backupClock(st.settings.at) ? `${escapeHtml(backupClock(st.settings.at))} ` : 'latest '}copy: ${escapeHtml(held.join(', '))}.`) : ''))
    + stCard('Where they go', (st.dir ? `<div class="st-dir">${escapeHtml(st.dir)}</div>` : '')
      + stNote('Put this folder on a network drive, so the copies survive if the hub’s computer breaks.')
      + (c ? stNote(`Kept now: ${Number(c.hourly) || 0} hourly, ${Number(c.daily) || 0} daily, ${Number(c.weekly) || 0} weekly and ${Number(c.monthly) || 0} monthly. `
        + `The most it keeps is ${Number(keep.hourly)}, ${Number(keep.daily)}, ${Number(keep.weekly)} and ${Number(keep.monthly)}.`) : '')
      + bad(st.counts_error));
  return stCols(html, right);
}

/* Run one backup job (a copy, or the restore test) and say how it went. */
async function stBackupJob(btn, key, url, busy, done, failed) {
  if (btn.disabled) return;
  btn.disabled = true;          // one at a time; the hub holds a lock too
  btn.textContent = busy;
  stRedraw();
  await stSave(key, async () => {
    bkBusy = key;               // a repaint while it runs keeps both buttons off
    let r;
    try { r = await j(url, { method: 'POST' }); } finally { bkBusy = ''; }
    const res = (r && r.result) || {};
    if (!res.ok) throw new Error(`${failed} ${res.error || res.reason || 'The hub did not say why.'}`);
  }, { words: done, after: stLoadBackups });
}

async function stBackupPassword() {
  const pane = stPart('pane');
  const val = (n) => { const el = pane && pane.querySelector(`[name="${n}"]`); return el ? el.value : ''; };
  const pw = val('bk_pw');
  const why = backupPasswordProblem(pw, val('bk_pw2'));
  if (why) {
    stFeedback = { key: 'bk_pw', ok: false, text: why, retry: stBackupPassword };
    stPaintFeedback();          // in place: what was typed stays
    return;
  }
  let reply = null;
  const ok = await stSave('bk_pw', async () => {
    reply = await jParent('/api/backups/password', stJson('POST', { password: pw }), 'Setting the backup password needs a parent.');
    stPwOpen = false;
    if (reply && typeof reply === 'object' && 'password_set' in reply) { bkSeq++; bkState = reply; }
  }, { words: 'Backup password saved. Write it down.' });
  if (ok && !(reply && 'password_set' in Object(reply))) await stLoadBackups();
}

/* ---- The hub > How it works, About and health ---- */

/* What the help needs to know about this wall, from the last hub answer:
   which features are on (chores and to-dos fail open through featureEnabled,
   so a slow first poll never hides them), each card's health, where the
   to-do list really comes from, and the backup block. */
function helpContext() {
  const list = stIntegrations();
  const enabled = new Set(list.filter((i) => i.enabled).map((i) => i.id));
  ALWAYS_ON_FEATURES.forEach((id) => { if (featureEnabled(id)) enabled.add(id); });
  const status = {};
  list.forEach((i) => { status[i.id] = i.status || null; });
  const ic = list.find((i) => i.id === 'icloud_caldav');
  return {
    known: list.length > 0,
    enabled,
    calendarOn: TAB_FEATURES.cal.some((id) => enabled.has(id)),   // the calendar card's own rule
    status,
    todoSource: todoSourceOf(hubData),
    todoReadonly: !ic || ic.readonly !== false,
    backup: (hubData && hubData.backup) || null,
    wallet: (hubData && hubData.wallet) || null,
    dim: (hubData && hubData.dim) || null,
  };
}

/* The topics, with a line above them while this wall's cards aren't known.
   A throw leaves that line, never a blank Settings. */
function stHelpHtml() {
  try {
    const ctx = helpContext();
    const down = document.body && document.body.dataset && document.body.dataset.conn === 'down';
    return (ctx.known ? '' : stNote(escapeHtml(down ? HELP_UNREACHABLE : HELP_LOADING))) + helpHtml(helpTopics(ctx));
  } catch (e) {
    console.error('the help could not be drawn', e);
    return stNote('The help could not be shown. Tap Refresh on the main page to try again.');
  }
}

const ST_SOURCES = [['calendar', 'cal', 'Calendars'], ['cameras', 'cam', 'Cameras'], ['weather', 'wx', 'Weather'], ['climate', 'temp', 'House climate'],
  ['laundry', 'wash', 'Laundry'], ['fleet', 'server', 'Home servers'], ['presence', 'house', 'Who is home']];

/* The connections this hub has on: [{ic, name, ok, words}]. */
function stConnections() {
  const src = (stHealth && stHealth.sources) || {};
  const out = ST_SOURCES.filter(([id]) => src[id] && src[id].configured && src[id].enabled)
    .map(([id, ic, name]) => ({ ic, name, ok: src[id].ok, wait: src[id].status === 'waiting', words: stHealthWords(src[id].status) }));
  const b = hubData && hubData.backup;
  if (b && b.known) out.push({ ic: 'backup', name: 'Backups', ok: !backupBadge(b).show, words: helpBackupLine(b) });
  return out;
}

function stAboutVal() {
  if (stHealthError) return { warn: 'Couldn’t check' };
  if (!stHealth) return '';
  const bad = stConnections().filter((c) => !c.ok && !c.wait).length;
  if (stHealth.db && stHealth.db.ok === false) return { warn: 'Needs a look' };
  if (bad) return { warn: `${bad} ${bad === 1 ? 'needs' : 'need'} a look` };
  return stConnections().some((c) => c.wait) ? 'Still checking' : 'All connected';
}

function stAboutHtml() {
  const list = stConnections();
  const dbBad = stHealth && stHealth.db && stHealth.db.ok === false;
  const rows = (dbBad ? stRow({ ic: 'server', k: 'The hub’s own data', s: 'Not working', warn: true }) : '')
    + list.map((c) => stRow({ ic: c.ic, k: escapeHtml(c.name), s: escapeHtml(c.words), warn: !c.ok && !c.wait,
      ctl: `<span class="st-dot ${c.ok ? 'ok' : (c.wait ? 'wait' : 'bad')}" aria-hidden="true"></span>` })).join('');
  const body = stHealthError ? stNote('Couldn’t check the connections. Is the hub reachable?', 'warn')
    : (!stHealth ? stNote('Checking.') : (rows || stNote('Nothing outside the hub is connected.')));
  return stCols(
    stCard('Connections', body + `<div class="st-btns">${stBtn('Check again', 'data-st-reload="health"')}</div>`),
    stCard('This hub', `<div class="st-ver" id="settings-version"></div>`
      + stNote('New versions and what changed are listed on the project’s GitHub page.')
      + `<details class="st-fold" data-st-fold="viewport"><summary>Troubleshooting</summary><p class="st-note" id="settings-viewport"></p></details>`)
    + stCard('Set on the hub’s computer', `<ul class="st-list"><li>Signing in to Google, and any calendars or cameras set up there</li><li>Weather, climate and server feeds</li>`
      + `<li>Home Assistant, for laundry and who is home</li><li>The time zone and the backup folder</li></ul>`
      + stNote('These stay in the setup files, because the wall has no login.')));
}

/* ---- taps and typing ---- */

/* One listener for the page. Buttons shared with other surfaces (people,
   trips) keep their hub.js handlers, which run as well. */
document.addEventListener('click', (e) => {
  const host = document.getElementById('settings-full');
  const t = e.target;
  if (!host || !t || !t.closest || !t.closest('#settings-full')) return;
  stClick(t);
});

function stClick(t) {
  const hit = (sel) => { const el = t.closest(sel); return el && !el.disabled ? el : null; };
  let el;
  if (hit('[data-st-home]')) return closeAllOverlays();
  if (hit('[data-st-up]')) return stGo(null);
  if ((el = hit('[data-st-go]'))) return stGo(el.dataset.stGo);
  if (hit('[data-st-retry]')) {
    const again = stFeedback && stFeedback.retry;
    stFeedback = null;
    stPaintFeedback();
    return again && again();
  }
  // this screen
  if ((el = hit('[data-theme-set]'))) return stLocal('theme', () => setTheme(el.dataset.themeSet));
  if ((el = hit('[data-c]'))) {
    // a seasonal look owns the accent while it paints: a keyboard press must
    // not save a change nobody can see (the note under the dots says why)
    const look = document.documentElement.getAttribute('data-look');
    return look && look !== 'none' ? undefined : stLocal('accent', () => setAccent(el.dataset.c));
  }
  if ((el = hit('[data-cols-set]'))) return stLocal('cols', () => setColumns(el.dataset.colsSet));
  if ((el = hit('[data-layout-set]'))) return stLocal('layout', () => setLayout(el.dataset.layoutSet));
  if (hit('[data-st-idle]')) return stLocal('idle', () => { setIdleReturn(idleReturnEnabled() ? 'off' : 'on'); armIdle(); });
  if (hit('[data-st-far-now]')) { closeAllOverlays(); return farEnter(); }
  if (hit('[data-st-far]')) return stLocal('far', () => setFarView(farPref() ? 'off' : 'on'));
  if (hit('[data-st-pic-now]')) { closeAllOverlays(); return picEnter(Date.now(), true); }
  if (hit('[data-st-pic]')) return stLocal('pic', () => setPicture(picPref() ? 'off' : 'on'));
  if (hit('[data-st-kb]')) return stKeyboard();
  if ((el = hit('[data-st-reset]'))) {
    if (el.dataset.stReset !== 'yes') { stAsk = el.dataset.stReset === 'ask' ? 'reset' : null; return stPaint(true); }
    stAsk = null;
    return stLocal('reset', () => { startScreenOver(); armIdle(); });
  }
  if (hit('[data-st-looks]')) { stLooksOpen = !stLooksOpen; return stPaint(true); }
  if ((el = hit('[data-st-season]'))) { stSeason = el.dataset.stSeason; return stPaint(true); }
  if ((el = hit('[data-season-set]'))) return stLocal('season', () => setSeason(el.dataset.seasonSet));
  if ((el = hit('[data-season-mode]'))) {
    return stLocal('season', () => (el.dataset.seasonMode === 'calendar' ? followCalendar() : stKeepLook()));
  }
  if ((el = hit('[data-look-pick]'))) return stLocal('season', () => stPickLook(el.dataset.lookPick));
  // cards, people
  if ((el = hit('[data-integ-toggle]'))) return toggleIntegration(el.dataset.integToggle);
  if ((el = hit('[data-st-person]'))) {
    const id = Number(el.dataset.stPerson);
    stPerson = stPerson === id ? null : id;
    return stPaint(true);
  }
  if (hit('[data-st-chores]')) return stEditChores();
  if (hit('[data-st-people]')) return ensurePeopleThenRerender();
  if ((el = hit('[data-rw-earns]'))) return stEarns(Number(el.dataset.rwEarns), el.dataset.rwVal === '1');
  // the wallet and the PIN
  if (hit('[data-st-unlock]')) return stUnlock();
  if (hit('[data-st-relock]')) { forgetParentPin(); stWasLocked = true; return stPaint(true); }
  if (hit('[data-st-wallet]')) return stWalletSwitch();
  if ((el = hit('[data-rw-pay]'))) return stPaid(el);
  if ((el = hit('[data-rw-step]'))) {
    const cur = Number(rwRules().cents_per_chore) || 0;
    const next = Math.max(0, Math.min(500, cur + Number(el.dataset.rwStep)));
    return next === cur ? undefined : rwChange('chore', { cents_per_chore: next }, 700);
  }
  if ((el = hit('[data-rw-toggle]'))) return rwChange(el.dataset.rwToggle, { [el.dataset.rwToggle]: !rwRules()[el.dataset.rwToggle] });
  if ((el = hit('[data-rw-restart]'))) {
    const on = el.dataset.rwRestart === '1';
    return on === !!rwRules().restart_on ? undefined : rwChange('restart_on', { restart_on: on });
  }
  if ((el = hit('[data-st-step]'))) { stBonus = el.dataset.stStep === 'none' ? null : el.dataset.stStep; stFeedback = null; return stPaint(true); }
  if ((el = hit('[data-st-step-save]'))) return stStepSave(el.dataset.stStepSave);
  if ((el = hit('[data-st-step-del]'))) return stStepDel(el.dataset.stStepDel);
  if (hit('[data-rw-setpin]')) return stSetPin();
  if (hit('[data-rw-clearpin]')) return stClearPin();
  // calendars and lists
  if ((el = hit('[data-todo-source]'))) return setTodoSource(el.dataset.todoSource);
  if ((el = hit('[data-st-cal]'))) return stCalOpen(el.dataset.stCal);
  if (hit('[data-st-cal-check]')) return stCalCheck();
  if (hit('[data-st-cal-relink]')) {
    if (stCal) {
      if (stCal.name === stCal.auto) stCal.name = '';     // the other calendar's own name
      stCal.found = null; stCal.error = ''; stFeedback = null;
    }
    stPaint(true);
    return stFocusOn('[name="st_cal_link"]');
  }
  if (hit('[data-st-cal-save]')) return stCalSave();
  if ((el = hit('[data-st-cal-remove]'))) return stCalRemove(el.dataset.stCalRemove === 'yes');
  if ((el = hit('[data-st-cal-color]'))) { if (stCal) stCal.color = el.dataset.stCalColor; return stPaint(true); }
  // cameras
  if ((el = hit('[data-st-cam]'))) return stCamOpen(el.dataset.stCam);
  if ((el = hit('[data-st-cam-kind]'))) {
    if (stCam) { stCam.kind = el.dataset.stCamKind; stCam.error = ''; }
    return stPaint(true);
  }
  if (hit('[data-st-cam-look]')) return stCamLook();
  if (hit('[data-st-cam-again]')) {
    if (stCam) { stCam.found = null; stCam.error = ''; stFeedback = null; }
    stPaint(true);
    return stFocusOn('[data-st-key="cam_form"]');
  }
  if (hit('[data-st-cam-save]')) return stCamSave();
  if ((el = hit('[data-st-cam-remove]'))) return stCamRemove(el.dataset.stCamRemove === 'yes');
  if (hit('[data-caldav-connect]')) return connectCaldav();
  if (hit('[data-caldav-disconnect]')) return disconnectCaldav();
  if (hit('[data-caldav-test]')) return testCaldavConnection();
  if ((el = hit('[data-caldav-readonly]'))) return setCaldavReadonly(el.dataset.caldavReadonly === '1');
  if ((el = hit('[data-caldav-collection-toggle]'))) return toggleCaldavCollection(el.dataset.caldavCollectionToggle);
  if (hit('[data-st-dim]')) return saveDimHours({ on: !dimHoursOf(hubData).on });
  // the hub
  if ((el = hit('[data-bk-run]'))) return stBackupJob(el, 'bk_run', '/api/backups/run', 'Backing up…', 'Backed up', 'The backup failed.');
  if ((el = hit('[data-bk-test]'))) return stBackupJob(el, 'bk_test', '/api/backups/restore-test', 'Testing…', 'The restore test passed', 'The restore test failed.');
  if (hit('[data-bk-adopt]')) {
    return stSave('bk_adopt', () => jParent('/api/backups/adopt', { method: 'POST' }, 'Changing the backup folder needs a parent.'),
      { words: 'Backups go to this folder from now on', after: stLoadBackups });
  }
  if ((el = hit('[data-bk-pwform]'))) { stPwOpen = el.dataset.bkPwform === '1'; stFeedback = null; return stPaint(true); }
  if (hit('[data-bk-savepw]')) return stBackupPassword();
  if ((el = hit('[data-st-reload]'))) {
    const what = el.dataset.stReload;
    if (what === 'health') { stHealth = null; stHealthError = false; stPaint(true); return stLoadHealth(); }
    if (what === 'setup') return stLoadSetup();
    return what === 'backups' ? stLoadBackups() : stLoadRewards();
  }
  return undefined;
}

/* A field was changed: let go of it first, so the page may redraw, then save. */
document.addEventListener('change', (e) => {
  const t = e.target;
  if (!t || !t.closest || !t.closest('#settings-full')) return;
  stChange(t);
});

function stChange(t) {
  const name = t.getAttribute('name');
  if (name === 'dim_start' || name === 'dim_end') {
    if (t.blur) t.blur();
    return saveDimHours({ [name === 'dim_start' ? 'start' : 'end']: t.value });
  }
  if (name === 'fix_cutoff') {
    if (!/^\d{2}:\d{2}$/.test(t.value) || t.value === rwRules().fix_cutoff) return undefined;
    return rwChange('fix_cutoff', { fix_cutoff: t.value }, 700);   // a time field reports each part as it is typed
  }
  if (name === 'cents_per_chore') {
    const n = Math.round(Number(t.value));
    if (t.value === '' || !Number.isFinite(n) || n < 0 || n > 500) {
      stFeedback = { key: 'chore', ok: false, text: 'Type a number of cents from 0 to 500.', retry: () => stPaint(true) };
      stRedraw();                      // put the real amount back
      stPaint(true);
      return undefined;
    }
    return rwChange('chore', { cents_per_chore: n });
  }
  return undefined;
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'caldav-user-input') stKeepAppleId();
  stCalKeep(e.target);
  stCamKeep(e.target);
});
/* Enter in the calendar or camera form does what its main button does. */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target || !e.target.getAttribute) return;
  if (stCam && String(e.target.getAttribute('name')).startsWith('st_cam_')) {
    e.preventDefault();
    stCamKeep(e.target);
    if (stCam.id === 'new' && !stCam.found) stCamLook(); else stCamSave();
    return;
  }
  if (!stCal) return;
  if (!['st_cal_link', 'st_cal_name'].includes(e.target.getAttribute('name'))) return;
  e.preventDefault();
  stCalKeep(e.target);
  if (stCal.id === 'new' && !stCal.found) stCalCheck(); else stCalSave();
});
/* Typing is over: draw anything that was held back while it went on. */
document.addEventListener('focusout', (e) => {
  if (e.target && e.target.closest && e.target.closest('#settings-full')) setTimeout(stRefresh, 0);
});
