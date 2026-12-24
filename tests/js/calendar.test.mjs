// The calendar's own rules (common.js): which events get a small picture, how
// one day's events are sorted into rows, and how the month shares out its rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'America/Los_Angeles';
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/family_hub/web/static');

function load(files = ['common.js', 'bday.js']) {
  const box = { document: undefined, window: {} };
  vm.createContext(box);
  for (const f of files) vm.runInContext(readFileSync(join(dir, f), 'utf8'), box);
  return box;
}
const box = load();
const allDay = (title, start, end, more = {}) => ({ id: title, title, start_ts: start, end_ts: end, all_day: 1, ...more });
const timed = (title, start, end, more = {}) => ({ id: title, title, start_ts: start, end_ts: end, all_day: 0, ...more });
const at = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
// what the page's own script made, as plain values this file can compare
const plain = (x) => JSON.parse(JSON.stringify(x));
const daysOf = (ev) => plain(box.expandDays(ev));

test('a holiday picture needs the whole title to be the holiday', () => {
  const kind = (title, day = '2026-12-25') => box.calHolidayKind(title, day);
  for (const [title, want] of [
    ['Christmas Day', 'christmas'], ['Christmas', 'christmas'], ['christmas eve', 'christmas'], ['Xmas', 'christmas'],
    ['Christmas Day (observed)', 'christmas'], ['  Christmas   Day ', 'christmas'],
    ['Halloween', 'halloween'], ["Hallowe'en", 'halloween'],
    ['Thanksgiving', 'thanksgiving'], ['Thanksgiving Day', 'thanksgiving'],
    ["New Year's Day", 'newyear'], ['New Year’s Eve', 'newyear'], ['New Years Day', 'newyear'],
    ["Valentine's Day", 'valentine'], ['Valentines Day', 'valentine'], ["St. Valentine's Day", 'valentine'],
    ['Easter', 'easter'], ['Easter Sunday', 'easter'], ['Easter Monday', 'easter'],
    ['Fourth of July', 'july4'], ['4th of July', 'july4'], ['July 4th', 'july4'],
    ["St. Patrick's Day", 'stpatrick'], ['Saint Patricks Day', 'stpatrick'], ["St Paddy's Day", 'stpatrick'],
  ]) assert.equal(kind(title), want, title);
  // a title that merely holds the word is an ordinary event
  for (const title of ['Christmas dinner', 'Christmas party at school', 'Thanksgiving leftovers', 'Acme Holiday',
    'Acme Christmas Day', 'Halloween costume shopping', 'Buy Easter eggs', 'Office closed: Christmas Day', 'Christmas Day dinner',
    "New Year's resolutions", 'Valentine', 'Fourth of July BBQ', 'Day after Thanksgiving', 'Thanksgiving Day parade',
    'Christmas Eve service', '', null, undefined]) assert.equal(kind(title), null, String(title));
});

test('Independence Day gets the rosette only in early July', () => {
  assert.equal(box.calHolidayKind('Independence Day', '2026-07-04'), 'july4');
  assert.equal(box.calHolidayKind('Independence Day (observed)', '2026-07-03'), 'july4');
  assert.equal(box.calHolidayKind('Independence Day', '2026-09-16'), null, "another country's day");
  assert.equal(box.calHolidayKind('Independence Day', ''), null);
});

test('a holidays calendar is told by its id or its name, never by an event title', () => {
  const from = (ev) => box.calFromHolidays(ev);
  assert.ok(from({ calendar_id: 'en.usa#holiday@group.v.calendar.google.com' }));
  assert.ok(from({ calendar_id: 'x', label: 'Holidays in United States' }));
  assert.ok(from({ calendar_id: 'x', label: 'US Holidays' }));
  assert.ok(from({ calendar_id: 'demo-holidays', label: '' }));
  assert.ok(from({ calendar_id: 'x', label: 'Holiday' }));
  assert.ok(!from({ calendar_id: 'family', label: 'Family', title: 'Acme Holiday' }), 'a company day on the family calendar');
  assert.ok(!from({ calendar_id: 'x', label: 'Hollidayson family' }));
  assert.ok(!from({ calendar_id: 'x', label: 'Holidaymakers' }));
  assert.ok(!from({}));
  assert.ok(!from(null));
});

test('calPicKind: which small picture an event gets', () => {
  const pic = (ev, people) => box.calPicKind(ev, people);
  const one = (title, more) => allDay(title, '2026-12-25', '2026-12-26', more);
  assert.equal(pic(one('Christmas Day')), 'christmas');
  assert.equal(pic(one('Christmas dinner')), null, 'the word alone is not the holiday');
  assert.equal(pic(one('Acme Holiday')), null, 'a company day is an ordinary event');
  assert.equal(pic(one('Acme Holiday', { calendar_id: 'en.usa#holiday@group.v.calendar.google.com' })), 'star',
    'any other day on a holidays calendar gets the star');
  assert.equal(pic(one('Boxing Day', { label: 'Holidays in Canada' })), 'star');
  assert.equal(pic(one('Christmas Day', { label: 'Holidays in Canada' })), 'christmas', 'a known holiday keeps its own picture there');
  // birthdays: the hub's own, and a title that is plainly one
  assert.equal(pic(one('Ruby’s birthday', { kind: 'birthday' })), 'birthday');
  assert.equal(pic(one("Aunt Jo's birthday")), 'birthday');
  assert.equal(pic(one('Birthday party supplies')), null);
  // only a one-day, all-day event: a stay or a timed dinner is drawn as itself
  assert.equal(pic(allDay('Christmas', '2026-12-24', '2026-12-27')), null, 'a three day "Christmas" stay is a bar');
  assert.equal(pic(timed('Christmas Day', '2026-12-25T16:00:00', '2026-12-25T19:00:00')), null);
  assert.equal(pic(allDay('Christmas Day', '2026-12-25', null)), 'christmas', 'one day with no end saved');
  assert.equal(pic(null), null);
});

test('calPicKind works without bday.js (the Settings preview loads only common.js)', () => {
  const bare = load(['common.js']);
  assert.equal(bare.calPicKind(allDay("Aunt Jo's birthday", '2026-12-25', '2026-12-26')), null);
  assert.equal(bare.calPicKind(allDay('x', '2026-12-25', '2026-12-26', { kind: 'birthday' })), 'birthday');
  assert.equal(bare.calPicKind(allDay('Halloween', '2026-10-31', '2026-11-01')), 'halloween');
});

test('calPicHtml: only a picture the app ships, at a fixed size', () => {
  assert.equal(box.calPicHtml('birthday', 24),
    '<img class="cal-pic" alt="" width="24" height="24" src="cal/birthday.webp" draggable="false">');
  assert.equal(box.calPicHtml('../x', 24), '', 'an unknown name draws nothing');
  assert.equal(box.calPicHtml('star" onerror="x', 24), '');
  const names = vm.runInContext('CAL_PICS', box);
  for (const [kind] of vm.runInContext('CAL_HOLIDAYS', box)) assert.ok(names.includes(kind), `${kind} has a picture`);
});

test('calDayModel sorts a day into pictures, stays and timed rows', () => {
  const day = '2026-12-24', now = at(2026, 12, 24, 14, 50);
  const evs = [
    allDay('Christmas Eve', day, '2026-12-25', { label: 'Holidays' }),
    allDay('Trip', '2026-12-19', '2026-12-28'),
    allDay('Bake sale', day, '2026-12-25'),
    timed('Swim', `${day}T07:00:00`, `${day}T08:00:00`),
    timed('Pest', `${day}T14:30:00`, `${day}T15:15:00`),
    timed('Soccer', `${day}T17:30:00`, `${day}T18:30:00`),
  ];
  const m = box.calDayModel(evs, day, day, now, []);
  assert.deepEqual(plain(m.specials.map((s) => [s.ev.title, s.kind])), [['Christmas Eve', 'christmas']]);
  assert.deepEqual(plain(m.spans.map((s) => [s.ev.title, s.n, s.total])), [['Trip', 6, 9], ['Bake sale', 1, 1]]);
  assert.deepEqual(plain(m.timed.map((t) => [t.ev.title, t.state, t.time])),
    [['Swim', 'past', '7am'], ['Pest', 'now', '2:30pm'], ['Soccer', 'next', '5:30pm']]);
  assert.deepEqual(JSON.parse(JSON.stringify(box.calDayModel(null, day, day, now))), { specials: [], spans: [], timed: [] });
});

test('calDayModel: the clock says what is over, on any day and with no "today" given', () => {
  const now = at(2026, 12, 24, 14, 50);
  const state = (ev, day, today) => box.calDayModel([ev], day, today, now).timed[0].state;
  const old = timed('Old', '2026-12-23T09:00:00', '2026-12-23T10:00:00');
  assert.equal(state(old, '2026-12-23', '2026-12-24'), 'past');
  assert.equal(state(old, '2026-12-23', ''), 'past', 'a list with no today given');
  assert.equal(state(timed('Later', '2026-12-25T09:00:00', '2026-12-25T10:00:00'), '2026-12-25', '2026-12-24'), 'next');
  // exactly at the start it is on; exactly at the end it is still on (over only after)
  const edge = timed('Edge', '2026-12-24T14:50:00', '2026-12-24T15:00:00');
  assert.equal(state(edge, '2026-12-24', '2026-12-24'), 'now');
  assert.equal(box.calDayModel([edge], '2026-12-24', '2026-12-24', at(2026, 12, 24, 15, 0)).timed[0].state, 'now');
  assert.equal(box.calDayModel([edge], '2026-12-24', '2026-12-24', at(2026, 12, 24, 15, 1)).timed[0].state, 'past');
  // an event with no usable times is never "now" and never "over"
  assert.equal(state(timed('Odd', 'junk', 'junk'), '2026-12-24', '2026-12-24'), 'next');
});

test('calDayModel: midnight', () => {
  // a film from 11pm to 1am is listed on both days. "Now" is said once, on today's row
  const film = timed('Film', '2026-12-24T23:00:00', '2026-12-25T01:00:00');
  const late = at(2026, 12, 25, 0, 30);
  const m = box.calDayModel([film], '2026-12-24', '2026-12-25', late);
  assert.deepEqual(plain(m.timed.map((t) => [t.state, t.time])), [['next', '11pm']], "yesterday's row is not lit after midnight");
  const before = at(2026, 12, 24, 23, 30);
  assert.equal(box.calDayModel([film], '2026-12-24', '2026-12-24', before).timed[0].state, 'now');
  assert.equal(box.calDayModel([film], '2026-12-25', '2026-12-24', before).timed[0].state, 'next', "nor tomorrow's before it");
  assert.equal(box.calDayModel([film], '2026-12-24', '', late).timed[0].state, 'now', 'with no today given the clock alone decides');
  // on the day it ends, it reads as the tail of something: "→ 1am"
  const tail = box.calDayModel([film], '2026-12-25', '2026-12-25', late);
  assert.deepEqual(plain(tail.timed.map((t) => [t.state, t.time])), [['now', '→ 1am']]);
  // a timed event ending exactly at midnight does not spill into the next day
  const dinner = timed('Dinner', '2026-12-24T20:00:00', '2026-12-25T00:00:00');
  assert.deepEqual(daysOf(dinner), ['2026-12-24']);
  // an all-day event's end is the morning after (exclusive): one day, no "Day 1 of 2"
  const eve = allDay('Picnic', '2026-12-24', '2026-12-25');
  assert.deepEqual(daysOf(eve), ['2026-12-24']);
  assert.deepEqual(plain(box.calDayModel([eve], '2026-12-24', '2026-12-24', late).spans.map((s) => s.total)), [1]);
  // a timed stay over several days: the middle day belongs to it whole
  const conf = timed('Conference', '2026-08-10T22:00:00', '2026-08-12T06:00:00');
  const mid = box.calDayModel([conf], '2026-08-11', '2026-08-11', at(2026, 8, 11, 12));
  assert.deepEqual(plain(mid.spans.map((s) => [s.n, s.total])), [[2, 3]]);
  assert.equal(mid.timed.length, 0);
});

test('calDayModel: a stay that began before the list or runs past it still counts its own days', () => {
  const stay = allDay('Stay', '2026-11-28', '2026-12-06');   // 8 days, across a month edge
  const m = (day) => box.calDayModel([stay], day, '2026-12-01', at(2026, 12, 1, 12)).spans[0];
  assert.deepEqual([m('2026-11-28').n, m('2026-12-01').n, m('2026-12-05').n], [1, 4, 8]);
  assert.equal(m('2026-12-01').total, 8);
});

test('daylight saving: the day the clocks change keeps its events on their own day and in order', () => {
  // US clocks go forward on 2027-03-14 (2am becomes 3am) and back on 2026-11-01
  for (const day of ['2027-03-14', '2026-11-01']) {
    const evs = [timed('Early', `${day}T01:30:00`, `${day}T03:30:00`), timed('Noon', `${day}T12:00:00`, `${day}T13:00:00`),
      allDay('Fair', day, box.addDays(day, 1))];
    evs.forEach((ev) => assert.deepEqual(daysOf(ev), [day], `${day} ${ev.title}`));
    const [y, mo, d] = day.split('-').map(Number);
    const m = box.calDayModel(evs, day, day, at(y, mo, d, 12, 30));
    assert.deepEqual(plain(m.timed.map((t) => [t.ev.title, t.state, t.time])), [['Early', 'past', '1:30am'], ['Noon', 'now', '12pm']]);
    assert.deepEqual(plain(m.spans.map((s) => s.total)), [1]);
  }
  assert.equal(box.addDays('2027-03-13', 1), '2027-03-14');
  assert.equal(box.addDays('2027-03-14', 1), '2027-03-15', 'a 23 hour day is still one day');
  assert.equal(box.addDays('2026-11-01', 1), '2026-11-02', 'and so is a 25 hour one');
});

test("an event's time is read off its own digits, whatever zone the screen is in", () => {
  // the hub sends the house's wall-clock time with its offset; a phone abroad shows the same "9:30am"
  const ev = timed('School', '2026-12-24T09:30:00-08:00', '2026-12-24T15:00:00-08:00');
  assert.equal(box.fmtTime(ev.start_ts), '9:30am');
  assert.equal(box.fmtTime('2026-12-24T09:30:00+09:00'), '9:30am');
  assert.deepEqual(daysOf(ev), ['2026-12-24']);
  // what is over is an instant, so the offset counts: 3pm in the house is 11pm UTC
  assert.equal(box.calDayModel([ev], '2026-12-24', '2026-12-24', Date.parse('2026-12-24T22:59:00Z')).timed[0].state, 'now');
  assert.equal(box.calDayModel([ev], '2026-12-24', '2026-12-24', Date.parse('2026-12-24T23:01:00Z')).timed[0].state, 'past');
});

test('monthLanes: how many event rows each week gets', () => {
  const lanes = (need, room) => Array.from(box.monthLanes(need, room));
  assert.deepEqual(lanes([], 860), []);
  // a quiet month: the room shared evenly
  assert.deepEqual(lanes([1, 2, 0, 1, 2], 860), [5, 5, 5, 5, 5]);
  assert.deepEqual(lanes([0, 0, 0, 0, 0, 0], 860), [4, 4, 4, 4, 4, 4]);
  // one crowded week takes what it needs; the rest keep three
  assert.deepEqual(lanes([1, 1, 6, 11, 4], 860), [3, 3, 6, 11, 3]);
  // more than there is room for: nobody goes under three, the busiest gets the rest
  assert.deepEqual(lanes([0, 0, 0, 30, 0], 860), [3, 3, 3, 14, 3]);
  // never more rows than fit: head + rows of every week stay inside the room
  for (const [need, room] of [[[1, 1, 6, 11, 4], 860], [[9, 9, 9, 9, 9, 9], 860], [[0, 0, 0, 30, 0], 700], [[5, 5, 5, 5, 5, 5], 500]]) {
    const got = lanes(need, room);
    assert.ok(got.reduce((a, n) => a + 36 + n * 26, 0) <= Math.max(room, need.length * (36 + 2 * 26)), `${need} in ${room}`);
    assert.ok(Math.min(...got) >= 2);
  }
  // six weeks on a short screen may go down to two rows, never fewer
  assert.deepEqual(lanes([0, 0, 0, 0, 0, 0], 540), [2, 2, 2, 2, 2, 2]);
  assert.deepEqual(lanes([0, 0, 0, 0, 0, 0], 100), [2, 2, 2, 2, 2, 2]);
  // no measurement (a test, a first paint): the default room
  assert.deepEqual(lanes([0, 0, 0, 0, 0], 0), lanes([0, 0, 0, 0, 0], 860));
  assert.deepEqual(lanes([0, 0, 0, 0, 0], undefined), lanes([0, 0, 0, 0, 0], 860));
});

test('monthFit: a shown event and a "+N more" chip never share a cell', () => {
  const days = ['2026-08-23', '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29'];
  const evs = [];
  for (let i = 0; i < 5; i++) evs.push(allDay(`a${i}`, '2026-08-26', '2026-08-27'));
  evs.push(allDay('long', '2026-08-25', '2026-08-29'));
  const items = box.assignLanes(evs, days);
  const fit = box.monthFit(items, 3);
  // Wednesday holds 6: two rows drawn, the third row is its chip
  assert.deepEqual(Array.from(fit.hidden), [0, 0, 0, 4, 0, 0, 0]);
  assert.equal(fit.show.length, 2);
  fit.show.forEach((it) => assert.ok(it.lane < 2, 'nothing is drawn in the row the chip takes'));
  // everything fits: nothing hidden, nothing dropped
  const all = box.monthFit(items, 6);
  assert.deepEqual(Array.from(all.hidden), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(all.show.length, 6);
  // a bar in the last row over a day that has a chip gives the row up, and is counted on each of its days
  const wide = box.assignLanes([allDay('w1', '2026-08-24', '2026-08-28'), allDay('w2', '2026-08-24', '2026-08-28'),
    allDay('w3', '2026-08-24', '2026-08-28'), allDay('x', '2026-08-26', '2026-08-27')], days);
  const f = box.monthFit(wide, 3);
  assert.deepEqual(Array.from(f.hidden), [0, 1, 1, 2, 1, 0, 0]);
  assert.deepEqual(plain(f.show.map((it) => it.ev.id).sort()), ['w1', 'w2']);
});

test('monthNeed: the most any one day of the week holds, pictures aside', () => {
  const days = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];
  const evs = [allDay('Trip', '2026-12-19', '2026-12-28'), allDay('Christmas Day', '2026-12-25', '2026-12-26'),
    timed('a', '2026-12-24T07:00:00', '2026-12-24T08:00:00'), timed('b', '2026-12-24T09:00:00', '2026-12-24T10:00:00')];
  assert.equal(box.monthNeed(evs, days, []), 3, 'the trip and two timed events on the 24th; the holiday is a picture, not a row');
  assert.equal(box.monthNeed([], days, []), 0);
  assert.equal(box.monthNeed(null, days), 0);
});

// ---- review round: day pictures that fit by the number, and the count of the rest
test('calDayPics: birthdays first, one holiday on two calendars once, and what is left out is counted', () => {
  const sp = (kind, title) => ({ kind, ev: { title } });
  const got = (list, max) => { const r = box.calDayPics(list, max); return plain({ show: r.show.map((s) => s.ev.title), more: r.more, names: r.names }); };
  const xmas = sp('christmas', 'Christmas Day'), ruby = sp('birthday', 'Ruby’s birthday'), ava = sp('birthday', "Ava's birthday");
  assert.deepEqual(got([xmas, ruby], 2), { show: ['Ruby’s birthday', 'Christmas Day'], more: 0, names: ['Ruby’s birthday', 'Christmas Day'] });
  assert.deepEqual(got([xmas, sp('christmas', 'Christmas'), ruby, ava], 2),
    { show: ['Ruby’s birthday', "Ava's birthday"], more: 1, names: ['Ruby’s birthday', "Ava's birthday", 'Christmas Day'] });
  assert.deepEqual(got([xmas, ruby, ava], 3).more, 0);
  // the same birthday twice (a curly and a straight apostrophe, another case) is one
  assert.deepEqual(got([ruby, sp('birthday', "RUBY'S  Birthday")], 2), { show: ['Ruby’s birthday'], more: 0, names: ['Ruby’s birthday'] });
  // two different stars are two days; the same one twice is one
  assert.equal(got([sp('star', 'Labor Day'), sp('star', 'labor day'), sp('star', 'Founders Day')], 3).show.length, 2);
  assert.deepEqual(got(undefined, 3), { show: [], more: 0, names: [] });
  assert.deepEqual(got([xmas], 0), { show: [], more: 1, names: ['Christmas Day'] });
  assert.equal(box.CAL_PICS_WALL, undefined, 'a const of the script, not a global');
});

test('monthFit: a day whose pictures did not all fit keeps its last row for the count', () => {
  const item = (c0, c1, lane) => ({ c0, c1, lane });
  const items = [item(4, 4, 0), item(4, 4, 1), item(4, 4, 2), item(2, 2, 2)];
  const plainFit = box.monthFit(items, 3);
  assert.deepEqual(plain(plainFit.hidden), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(plainFit.show.length, 4);
  const fit = box.monthFit(items, 3, [0, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual(plain(fit.hidden), [0, 0, 0, 0, 2, 0, 0], 'the picture left out, and the event that gave up the last row to the chip');
  assert.deepEqual(plain(fit.show.map((it) => [it.c0, it.lane])), [[4, 0], [4, 1], [2, 2]]);
  assert.deepEqual(plain(box.monthFit([], 3, [0, 2]).hidden), [0, 2, 0, 0, 0, 0, 0]);
});
