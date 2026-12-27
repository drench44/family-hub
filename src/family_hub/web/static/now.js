/* The "right now" line: the two or three things that matter this minute, in
   words big enough to read from the doorway. nowItems is pure (what to say);
   hub.js renderNow puts it on the page and handles the taps.

   The bar for a new entry: would someone walking past DO something about it in
   the next hour? A thing that is merely true (a print at 40%, a chore list at
   nine in the morning) stays on its own card. An empty line is a good answer,
   and then the line is not there at all. */

const NOW_SOON_MIN = 90;        // an event shows from this long before it starts
const NOW_LONG_MS = 4 * 3600e3; // a longer event (a work day) is not "right now"
const NOW_ALMOST_MIN = 10;      // a load or a print about to finish
const NOW_NAMES = 3;            // more people than this and the names crowd the line
const NOW_CHORES_HOUR = 16;     // chores left are a nudge after school, not at breakfast

function nowIn(mins) {
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  return `in ${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
}

/* Events about to start, soonest first, then the ones under way. */
function nowEvents(events, now) {
  const soon = [], on = [];
  for (const ev of events || []) {
    if (!ev || ev.all_day) continue;
    const from = Date.parse(ev.start_ts || ''), to = Date.parse(ev.end_ts || ev.start_ts || '');
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const mins = Math.ceil((from - now) / 60000);
    const item = { icon: '📅', tone: '', go: 'event', id: String(ev.id), title: ev.title || 'Busy' };
    if (from > now && mins <= NOW_SOON_MIN) soon.push({ from, item: { ...item, tone: mins <= 15 ? 'warn' : '', text: nowIn(mins) } });
    else if (from <= now && to > now && to - from <= NOW_LONG_MS) on.push({ from, item: { ...item, text: `until ${fmtTime(ev.end_ts)}` } });
  }
  const order = (a, b) => a.from - b.from;
  return [...soon.sort(order), ...on.sort(order)].slice(0, 2).map((x) => x.item);
}

function nowLaundry(machines, now) {
  const out = [];
  for (const m of machines || []) {
    if (!m) continue;
    const icon = m.kind === 'dryer' ? '🌀' : '🧺', title = m.label || (m.kind === 'dryer' ? 'Dryer' : 'Washer');
    const left = m.phase === 'running' ? lnMinutesLeft(m.finishes_at, now) : null;
    const add = (text, tone) => out.push({ icon, title, text, tone, go: 'laundry' });
    if (m.phase === 'error') add('needs a look', 'crit');
    else if (m.phase === 'done') add('is done', 'good');
    else if (m.phase === 'waiting') add('has a load waiting', 'warn');
    // load sensing shows the course default, not a real time (lnLines)
    else if (left !== null && left <= NOW_ALMOST_MIN && m.status !== 'detecting') add(left > 0 ? `done in ${left} min` : 'done any minute', '');
  }
  return out;
}

/* The printer card's own bar: a printer it calls unknown says nothing here. On
   a stale answer the minutes are old, so only trouble is still worth saying.
   A failed print is over and nothing waits on anyone, so only the printer card
   says so: not this line, and not the far view, which takes its alerts from
   here. An error on any other print can still need hands. */
function nowPrinter(p, stale) {
  if (!p || p.online !== true || !p.state) return [];
  const { phase } = printerState(p), mins = Number(p.remainingMinutes);
  const item = { icon: '🖨️', title: 'Print', go: 'printer' };
  if (phase === 'failed') return [];
  if (p.errorCode) return [{ ...item, title: 'Printer', text: 'needs a look', tone: 'crit' }];
  if (phase === 'paused') return [{ ...item, text: 'is paused', tone: 'warn' }];
  if (!stale && phase === 'printing' && p.remainingMinutes != null && mins > 0 && mins <= NOW_ALMOST_MIN) {
    return [{ ...item, text: `done in ${Math.ceil(mins)} min`, tone: '' }];
  }
  return [];
}

/* Chores and personal goals still open, each by its own name, so the number
   matches the cards. Someone away is not counted, but a chore still open on
   their card means the day is not all done. */
function nowChores(people, now) {
  const open = [];
  let total = 0, awayOpen = false, chores = 0, goals = 0;   // open: who, in the family's own order
  for (const p of people || []) {
    const all = p.chores || [];
    if (p.away) { awayOpen = awayOpen || all.some((c) => !c.done && !c.personal); continue; }
    total += all.length;
    const left = all.filter((c) => !c.done && !c.locked);
    const own = left.filter((c) => c.personal).length;
    goals += own;
    chores += left.length - own;
    if (left.length) open.push({ name: p.person.name, color: p.person.color, n: left.length });
  }
  if (!total) return [];
  const item = { icon: '🧹', go: 'chores' };
  if (!open.length) return awayOpen ? [] : [{ ...item, icon: '🎉', title: 'Chores', text: 'all done', tone: 'good' }];
  if (new Date(now).getHours() < NOW_CHORES_HOUR) return [];
  const some = (n, word) => (n ? [[n, `${word}${n === 1 ? '' : 's'}`]] : []);
  const counts = [...some(chores, 'chore'), ...some(goals, 'goal')];
  const few = open.length <= NOW_NAMES;
  return [{ ...item, title: `${counts.map((c) => c.join(' ')).join(', ')} left`, counts, who: few ? open : [],
    text: few ? '' : `for ${open.length} people`, tone: '' }];
}

/* The hub stopped answering: since when, with the day once it is not today. */
function nowOffline(since, now) {
  if (since == null) return [];
  const d = new Date(since), at = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
  // a weekday alone would read as this week, so an older one gets its date
  const how = now - since > 6 * 86400e3 ? { month: 'short', day: 'numeric' } : { weekday: 'short' };
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.toLocaleDateString('en-US', how)} `;
  return [{ icon: '⚠️', title: 'Offline', text: `since ${day}${at}`, tone: 'crit', go: 'offline' }];
}

/* Everything worth saying, most pressing first: something broken, then what
   starts soon, then what is waiting for hands, then the day's chores. */
function nowItems({ hub, laundry, fleet, on, today, hubStale, fleetStale, down, newYear }, now) {
  const h = hub || {};
  const ln = on('laundry') && laundry && laundry.available ? nowLaundry(laundry.machines, now) : [];
  const pr = on('printer') && fleet && fleet.available ? nowPrinter(fleet.printer, fleetStale) : [];
  // chores ticked on a phone since the hub last answered are not in here, so an
  // old answer, or one from yesterday, says nothing about them
  const ch = on('chores') && down == null && !hubStale && h.date === today && h.away_ok !== false ? nowChores(h.people, now) : [];
  const ny = newYear ? [{ icon: '🎆', title: 'Happy New Year', text: String(newYear), tone: 'good', go: 'newyear' }] : [];
  const all = [...nowOffline(down, now), ...ny, ...ln, ...pr, ...nowEvents((h.calendar || {}).events, now), ...ch];
  const rank = (i) => (i.tone === 'crit' ? 0 : i.go === 'event' ? 1 : i.go === 'chores' ? 3 : 2);
  return all.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i)
    .slice(0, 3).map((x) => x.item);
}

/* What is left, made to stand out: ONE number in a filled circle, then each
   name with its share after it in plain figures. Chores and goals are one
   total: two totals in circles beside the names' circles read as random
   numbers (owner, 2026-12-22). One person's share is the total, so only the
   name shows. Read aloud it still says how many are chores and goals. */
function nowCountHtml(i) {
  const say = `${i.title}${i.who.length ? `. ${i.who.map((w) => `${w.name} ${w.n}`).join(', ')}` : ` ${i.text}`}`;
  const total = i.counts.reduce((n, [c]) => n + c, 0);
  const what = i.counts.length > 1 ? 'left to do' : `${i.counts[0][1]} left`;
  return `<button class="now-item now-count" type="button" data-now="${i.go}" aria-label="${escapeHtml(say)}">`
    + `<b><i class="now-num">${total}</i> ${what}</b>`
    + (i.who.length ? `<span class="now-whos">${i.who.map((w) => `<span class="now-who" style="--pc:${safeColor(w.color)}">${escapeHtml(w.name)}${i.who.length > 1 ? ` <i>${w.n}</i>` : ''}</span>`).join('')}</span>` : '')
    + (i.text ? `<span class="now-text">${escapeHtml(i.text)}</span>` : '') + '</button>';
}

function nowHtml(items) {
  return items.map((i) => (i.counts ? nowCountHtml(i) : `<button class="now-item${i.tone ? ` now-${i.tone}` : ''}" type="button"`
    + ` data-now="${i.go}"${i.id ? ` data-now-id="${escapeHtml(i.id)}"` : ''}>`
    + `<span aria-hidden="true">${i.icon}</span>`
    + `<b>${escapeHtml(i.title)}</b><span class="now-text">${escapeHtml(i.text)}</span></button>`)).join('');
}
