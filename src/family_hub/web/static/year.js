/* The year in review's pages: one page of HTML per story, from /api/year.
   Pure (hub.js opens, turns and closes them). Loads after common.js. */

const YEAR_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

/* Behind each page, a different New Year's scene. */
const YEAR_SCENES = ['newyear-mountain-village', 'newyear-sky-lanterns', 'newyear-harbor',
  'newyear-castle', 'newyear-cabin', 'newyear-window-seat', 'newyear-city', 'newyear-sparklers'];

const yearNum = (n) => (Math.round(Number(n)) || 0).toLocaleString('en-US');
const yearPlural = (n, one) => `${one}${Number(n) === 1 ? '' : 's'}`;

/* The big number. data-n lets hub.js count it up; --len sizes it, so four
   digits and a comma still fit a phone. */
function yearBig(n) {
  const text = yearNum(n);
  return `<div class="yr-n num" role="img" aria-label="${text}" data-n="${Math.round(Number(n)) || 0}" style="--len:${text.length}">${text}</div>`;
}

function yearStat(n, label) {
  return `<div><b class="num">${yearNum(n)}</b><span>${escapeHtml(label)}</span></div>`;
}

function yearFamilyPage(d) {
  const since = d.since ? `Our family since ${YEAR_MONTHS[d.since - 1]}` : `Our family in ${Number(d.year)}`;
  const day = d.busiest && /^\d{4}-\d{2}-\d{2}$/.test(d.busiest.day) ? d.busiest : null;
  const from = d.laundry_since ? ` since ${YEAR_MONTHS[d.laundry_since - 1]}` : '';
  const stats = (day ? yearStat(day.n, `on ${YEAR_MONTHS[Number(day.day.slice(5, 7)) - 1]} ${Number(day.day.slice(8))}, our busiest day`) : '')
    + (d.washed > 0 ? yearStat(d.washed, `${yearPlural(d.washed, 'load')} washed${from}`) : '')
    + (d.dried > 0 ? yearStat(d.dried, `${yearPlural(d.dried, 'load')} dried${from}`) : '');
  return `<div class="yr-k">${since}</div>${yearBig(d.total)}<div class="yr-u">chores done, together</div>`
    + (stats ? `<div class="yr-stats">${stats}</div>` : '');
}

/* A bar for each month, the biggest one lit. */
function yearMonthsPage(d) {
  const top = d.months.reduce((a, b) => (b.n > a.n ? b : a));
  return `<div class="yr-k">Our biggest month</div><div class="yr-u yr-month">${YEAR_MONTHS[top.m - 1]}</div>`
    + `<div class="yr-k">${yearNum(top.n)} chores done</div>`
    + `<div class="yr-chart" role="img" aria-label="${d.months.map((x) => `${YEAR_MONTHS[x.m - 1]} ${yearNum(x.n)}`).join(', ')}">`
    + d.months.map((x) => `<div class="yr-col${x === top ? ' top' : ''}"><i style="--h:${Math.max(0.02, x.n / top.n).toFixed(3)}"></i>`
      + `<span>${YEAR_MONTHS[x.m - 1].slice(0, d.months.length > 8 ? 1 : 3)}</span></div>`).join('')
    + `</div>`;
}

function yearPersonPage(p) {
  return `<div class="yr-u yr-name">${escapeHtml(p.name)}</div>${yearBig(p.total)}`
    + `<div class="yr-u">${yearPlural(p.total, 'chore')} done</div>`
    + (p.best > 1 ? `<div class="yr-run"><span class="yr-seal" aria-hidden="true"></span>${yearNum(p.best)} days in a row at your best</div>` : '')
    + (p.top.length ? `<div class="yr-top">${p.top.map((t) =>
      `<div><span class="yr-t">${t.icon ? `${escapeHtml(t.icon)} ` : ''}${escapeHtml(t.title)}</span><b class="num">${yearNum(t.n)} ${yearPlural(t.n, 'time')}</b></div>`).join('')}</div>` : '');
}

function yearClosingPage(d) {
  const names = d.people.map((p) => `<span style="color:${safeColor(p.color)}">${escapeHtml(p.name)}</span>`).join('');
  return `<div class="yr-k">Every one of them counted</div><div class="yr-u yr-thanks">Thank you</div>`
    + `<div class="yr-names">${names}</div><div class="yr-u">Here’s to ${Number(d.year) + 1}</div>`;
}

/* [{html, color, scene}] for one year. A short history skips the months. */
function yearPages(d) {
  const pages = [{ html: yearFamilyPage(d) }];
  if (d.months.filter((x) => x.n > 0).length >= 3) pages.push({ html: yearMonthsPage(d) });
  d.people.forEach((p) => pages.push({ html: yearPersonPage(p), color: safeColor(p.color) }));
  pages.push({ html: yearClosingPage(d) });
  return pages.map((p, i) => ({ color: '#FFD98A', ...p, scene: YEAR_SCENES[i % YEAR_SCENES.length] }));
}
