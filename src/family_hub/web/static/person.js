/* One person, big: a tap on a name opens their day on the whole screen. Their
   chores (one tap each, the same rows as the card), streak, week, wallet and
   badges. It draws from the /api/hub answer already on the page, so it asks
   the server for nothing, and every poll repaints it.

   personStreak, personBadgesHtml, personWeekHtml and personViewHtml are pure;
   the rest reads hub.js at call time. */

/* The number the big ring shows, and how full it is (0 to 1). With the chore
   wallet on it is the wallet's count toward its goal; a person who only keeps a
   streak, or a hub with no wallet, has no goal, so the ring is plain. */
function personStreak(p) {
  const r = p.reward && !p.reward.error ? p.reward : null;
  const n = Math.max(0, Math.floor(Number(r ? r.streak : p.streak)) || 0);
  const goal = r && r.earns !== false ? Math.max(0, Math.floor(Number(r.goal)) || 0) : 0;
  return { n, goal, part: goal ? Math.min(1, n / goal) : 0 };
}

const PERSON_RING_R = 54;

function personRingHtml(p) {
  // the plain count is a different number: never pass it off as the wallet's
  if (p.reward && p.reward.error) return `<p class="solo-down">Streak unavailable right now</p>`;
  const { n, goal, part } = personStreak(p);
  const round = 2 * Math.PI * PERSON_RING_R;
  const say = `${n} ${n === 1 ? 'day' : 'days'} in a row${goal ? ` toward ${goal}` : ''}`;
  return `<div class="solo-ring" role="img" aria-label="${say}">`
    + `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="solo-track" cx="60" cy="60" r="${PERSON_RING_R}"/>`
    + (part > 0 ? `<circle class="solo-fill" cx="60" cy="60" r="${PERSON_RING_R}" stroke-dasharray="${(round * part).toFixed(1)} ${round.toFixed(1)}"/>` : '')
    + `</svg><span class="solo-count num">${n}</span>`
    + `<span class="solo-goal">${goal ? `of ${goal} days` : n === 1 ? 'day in a row' : 'days in a row'}</span></div>`;
}

const PERSON_DAY_WORDS = {
  done: 'all done', partial: 'some done', none: 'missed', rest: 'no chores', away: 'away', saved: 'saved by a shield',
};

/* The last seven days, each with its weekday letter. `day` is the hub's date,
   the last cell. */
function personWeekHtml(p, day) {
  const saved = p.reward && !p.reward.error ? p.reward.outcomes7 : null;
  const [y, m, d] = String(day || '').split('-').map(Number);
  const week = Array.isArray(p.week) ? p.week : [];
  return `<div class="solo-week">` + week.map((st, i) => {
    const at = new Date(y, m - 1, d - (week.length - 1 - i));
    const name = Number.isNaN(at.getTime()) ? '' : at.toLocaleDateString('en-US', { weekday: 'long' });
    const last = i === week.length - 1;
    const shown = saved && saved[i] === 'saved' ? 'saved' : String(st);
    const words = last && shown === 'none' ? 'not started' : PERSON_DAY_WORDS[shown] || '';
    return `<span class="solo-day" role="img" aria-label="${escapeHtml([last ? 'Today' : name, words].filter(Boolean).join(', '))}">`
      + `<i class="ws-cell ws-${escapeHtml(shown)}${last ? ' ws-today' : ''}"></i><b aria-hidden="true">${escapeHtml(name.slice(0, 1))}</b></span>`;
  }).join('') + `</div>`;
}

/* Every badge, each its own seal. Empty when there are none yet. */
function personBadgesHtml(r) {
  const list = r && !r.error && Array.isArray(r.badges) ? r.badges : [];
  if (!list.length) return '';
  return `<section class="card"><h3>Badges</h3><div class="solo-seals">` + list.map((b) => {
    const at = Math.floor(Number(b.at)) || 0, times = Math.floor(Number(b.times)) || 1;
    return `<span class="solo-seal"><i class="${at > 999 ? 'long' : ''}">${at}</i>${at} days${times > 1 ? `, ${times} times` : ''}</span>`;
  }).join('') + `</div></section>`;
}

function personViewHtml(p, opts = {}) {
  const { nameById = null, day = '', awayOk = true, old = false, isToday = true, editing = false } = opts;
  const first = (p.person.name || '').split(' ')[0];
  const r = p.reward && !p.reward.error ? p.reward : null;
  const left = p.chores.filter((ch) => !ch.done).length;
  // a day off counts as finished, but only while the answer is today's and fresh
  const free = !!p.free_day && isToday && !old && !p.away && !p.chores.length;
  const said = (p.birthday ? `Happy birthday!${p.birthday.turns ? ` ${Number(p.birthday.turns)} today.` : ''} ` : '') + (p.away ? 'Away ✈️'
    : free ? 'All done, no chores today'
    : !p.chores.length ? 'No chores today'
      : !left ? 'All done today' : `${left} of ${p.chores.length} left today`);
  const max = r ? Math.max(0, Number(r.shield_max) || 0) : 0;
  const held = r ? Math.min(max, Math.max(0, Number(r.shields) || 0)) : 0;
  const wallet = walletLineHtml(p.reward, p.person.id);
  return `<div class="solo" data-person="${Number(p.person.id)}" style="--pc:${safeColor(p.person.color)}">`
    + `<header class="solo-head page-glass"><h2 class="pname" style="--pn:${safeColor(p.person.color)}">${escapeHtml(p.person.name)}</h2>`
    + `<p class="solo-said${free || (p.chores.length && !left && !p.away && !old) ? ' is-done' : ''}">${said}</p></header>`
    + (old ? `<div class="cal-note" role="status">Can’t reach the hub. This may be out of date.</div>` : '')
    + (awayOk === false ? `<div class="cal-note">away status unavailable</div>` : '')
    + `<div class="solo-cols"><section class="card"><div class="solo-today"><h3>Today</h3>`
    + `<button class="cal-nav-btn ch-edit-toggle${editing ? ' active' : ''}" type="button" data-solo-edit="1">${editing ? 'Done' : 'Edit chores'}</button></div>`
    + momentReplayHtml(p.reward, p.person.id)
    + shieldOfferHtml(p.reward, p.person.id)
    + (p.chores.length
      ? p.chores.map((ch) => choreRowHtml(ch, first, { nameById, day, editing })).join('')
      : editing ? '' : `<div class="cal-empty">${p.away ? 'Nothing to do while away' : 'Nothing today'}</div>`)
    + (editing ? `<button class="chore-row chore-add" type="button" data-add-chore="${Number(p.person.id)}">`
      + `<span class="chore-check chore-add-plus">+</span><span class="chore-body"><span class="chore-title">Add chore</span></span></button>`
      + `<p class="solo-edit-note">Only today’s chores are here. To change one for another day, tap the Chores title on the home screen, then Edit chores.</p>` : '')
    + `</section><div class="solo-side"><section class="card solo-streak"><h3>Streak</h3>${personRingHtml(p)}${personWeekHtml(p, day)}`
    + (max ? `<p class="solo-shields">${Array.from({ length: max }, (_, i) => SHIELD_SVG(i < held)).join('')} ${held} of ${max} saves</p>` : '')
    + `</section>`
    + (wallet ? `<section class="card">${wallet}</section>` : '')
    + personBadgesHtml(p.reward)
    + `</div></div></div>`;
}

/* Their rows open the chore editor instead of ticking. Opening anyone's screen
   starts it off (openOverlay). */
let personEditing = false;

const personOf = (view) => (String(view || '').startsWith('person:') ? view.slice(7) : null);

/* Paint the open person from the newest poll, and again when a poll fails:
   this screen covers the header's "offline", so it has to say so itself. Someone
   deleted while their screen was up, or chores switched off, goes home. */
function renderPersonFull() {
  const pid = personOf(openView);
  const host = document.getElementById('person-full');
  if (pid === null || !host || !hubData) return;
  const p = hubData.people.find((x) => String(x.person.id) === pid);
  if (!p || !featureEnabled('chores')) { closeOverlay(); return; }
  // a repaint must not lose a keyboard's place in the list
  const at = document.activeElement;
  const attr = personEditing ? 'edit-chore' : 'chore';
  const heldId = at && at.dataset && at.dataset[personEditing ? 'editChore' : 'chore'];
  const held = heldId && host.contains(at) ? heldId : null;
  host.innerHTML = personViewHtml(p, {
    nameById: new Map(hubData.people.map((x) => [x.person.id, x.person.name])),
    day: hubData.date, isToday: hubData.date === todayISO(Date.now()), awayOk: hubData.away_ok,
    old: document.body.dataset.conn === 'down' || Date.now() - hubDataAt > NOW_HUB_STALE_MS,
    editing: personEditing,
  });
  const row = held && host.querySelector(`.chore-row[data-${attr}="${Number(held)}"]`);
  if (row) row.focus({ preventScroll: true });
}
