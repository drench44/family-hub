// Birthdays (bday.js): whose day the calendar says it is, and what the screen says.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'America/Los_Angeles';
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/family_hub/web/static');
const NOW = new Date(2026, 9, 5, 12).getTime();
const day = (title, start = '2026-10-05', end = '2026-10-06', more = {}) => ({ id: title, title, start_ts: start, end_ts: end, all_day: 1, ...more });

function hub({ look = 'fall-aspen-grove', events = [] } = {}) {
  const el = { textContent: '', title: '', hidden: true, writes: 0 };
  const box = {
    look, el,
    document: { documentElement: { getAttribute: () => box.look }, getElementById: (id) => (id === 'clock-bday' ? box.el : null) },
    window: {},
  };
  vm.createContext(box);
  for (const f of ['common.js', 'bday.js']) vm.runInContext(readFileSync(join(dir, f), 'utf8'), box);
  vm.runInContext('var hubData = null;', box);
  box.hubData = { calendar: { events } };
  return box;
}

test('a title that says birthday gives up the name', () => {
  const { bdayName } = hub();
  for (const [title, name] of [
    ["Ava's birthday", 'Ava'], ['Ava’s Birthday', 'Ava'], ["Aunt Jo's birthday", 'Aunt Jo'], ["James' birthday", 'James'],
    ['Milo birthday', 'Milo'], ["Ruby's 10th birthday!", 'Ruby'], ["Theo's first birthday", 'Theo'], ['Birthday: Nora', 'Nora'],
    ['Birthday - Nora (turns 9)', 'Nora'], ['Happy birthday Ava!', 'Ava'], ['Happy Birthday to Ava', 'Ava'], ["🎂 Ava's B-Day 🎉", 'Ava'],
    ["Mom and Dad's birthday", 'Mom and Dad'], ["Zoë's birthday", 'Zoë'], ["Mary-Jane O'Neil's birth day", "Mary-Jane O'Neil"],
    ['Ava bday!', 'Ava'], ["Ava's bday", 'Ava'], ['Ava (birthday)', 'Ava'], ["Ava & Ben's birthdays", 'Ava & Ben'], ["Ava's birthday (9)", 'Ava'], ["Ava's birthday - turns 9", 'Ava'], ['Ava turns 9 birthday', 'Ava'], ["Chris's birthday", 'Chris'],
    ["Our birthday", ''], ['Birthday', ''], ['My birthday', ''], ['Happy birthday!', ''], ["Maximiliana Featherstonehaugh's birthday", ''],
    ['Ava Smith birthday', 'Ava Smith'], ['Ava Smith (birthday)', 'Ava Smith'], ['Ava - 5th bday', 'Ava'], ['Great Grandma birthday', 'Great Grandma'], ['Birthday of Ava', 'Ava'],
    ['Happy 5th Birthday Ava', 'Ava'], ['Happy 40th Birthday, Ava!', 'Ava'], ["Ava's B'day", 'Ava'], ["Ava’s Birth-day", 'Ava'], ["Ava's birthday \u2764\uFE0F", 'Ava'], ["Ava‘s birthday", 'Ava'], ["Ava's Sweet 16 Birthday", 'Ava'],
    ["Ava's and Ben's birthday", 'Ava and Ben'], ["Ava's birthday (1985)", 'Ava'], ['Mom birthday', 'Mom'], ['Aunt Jo bday', 'Aunt Jo'], ["mom's birthday", 'Mom'], ['mom and dad birthday', 'Mom and Dad'], ["Mark's birthday", 'Mark'], ["Angel's birthday", 'Angel'], ["May's birthday", 'May'], ["李明's birthday", '李明'],
  ]) assert.equal(bdayName(title, ['Ava', 'Milo', 'Nora']), name, title);
});

test('anything that is not plainly one person\'s birthday stays quiet', () => {
  const { bdayName } = hub();
  for (const title of [
    // someone who has died
    "Grandpa's heavenly birthday", "Remembering Mom's birthday", "Mom's birthday - in memory", "Grandpa's birthday (RIP)", "Late Uncle Bob's birthday", "Dad's birthday in heaven", "Dad's birthday, would be 80", "Mom would have been 70 birthday",
    "Mom's birthday \u{1F494}", "Grandpa's birthday \u{1F54A}\uFE0F", "Mom's birthday \u2020", "Dad's birthday \u{1F64F}", "Dad's birthday \u{1FABD}", 'Miss you Dad birthday', "Missing Dad's birthday",
    // errands and plans
    "Claim Ava's birthday", "Use Sephora's Birthday", 'Birthday: Pizza', 'Birthday: Ava Dinner', 'Ava Party Birthday', 'Birthday - Skate Night', 'Birthday: Ava Smith Haircut', 'Ava haircut birthday', "Birthday - Ava's House", 'Birthday: Starbucks Reward',
    'Birthday ideas', 'Birthday BBQ', 'Birthday tomorrow', 'Birthday girl', 'Birthday sign up', 'Birthday: TBD', 'Birthday - Dinner', 'Happy Birthday Party', 'Check Ava birthday', "Check Ava's birthday", 'Ask Dad about birthday', 'Sign birthday', 'Cupcakes birthday', "ask dad's birthday", "Google's birthday", "Our business's birthday",
    "Ava's birthday party", 'Buy birthday card for Mom', 'Birthday dinner', 'Birthday party', 'Order birthday cake', "Milo's birthday weekend", 'Call Grandma for her birthday', 'Text Bob happy birthday', 'Mail Ava birthday package',
    'Birthday money to Sam', 'No birthday plans', "Pick up Ava's birthday cake", 'Birthdays list', "Wrap Ava's birthday present", "Ava's birthday at the lake", "Ava's birthday?? check",
    "The kids are out of school for Ava's birthday", "The Longest Name Anyone Ever Had's birthday", "Ava's birthday sleepover", "Ava's birthday celebration", 'Birthday: Ava at 3',
    // other kinds
    "Ava's half birthday", "Ava's birthday eve", "Ava's birthday observed",
    // public and religious days
    "Washington's Birthday", "George Washington's Birthday", "Lincoln's Birthday", "Martin Luther King Jr.'s Birthday", 'Martin Luther King Jr. Day / Birthday', "MLK's Birthday", "King's Birthday", 'The Queen’s Birthday', "Jesus' birthday", "Buddha's Birthday",
    "Presidents' Birthday", "Queen's Official Birthday", "King Charles III's Birthday", "The Virgin Mary's Birthday", "Rosa Parks' Birthday", "César Chávez's Birthday", 'USMC Birthday', "Saint Nicholas's Birthday",
    "Prophet's Birthday", "Emperor's Birthday", "Susan B. Anthony's Birthday", 'Navy Birthday', 'Marine Corps Birthday', 'U.S. Army Birthday',
    'State fair', 'Anniversary', 'Sunday', '', null, undefined]) {
    assert.equal(bdayName(title, ['Ava', 'Milo']), null, String(title));
  }
  assert.equal(bdayName('Zed birthday', ['Ava']), null, 'a loose title counts for people on this hub');
  assert.equal(bdayName('Zed birthday', ['zed']), 'Zed');
  assert.equal(bdayName("Ava & Ben & Cy's birthday"), null, 'two names at most');
  const t0 = Date.now();
  bdayName(`${'Ava and '.repeat(2000)}birthday`);
  assert.ok(Date.now() - t0 < 2000, 'a very long title is no trouble');
  assert.equal(bdayName("Stephen King's birthday"), 'Stephen King');
});

test('only an all-day event that is today and only today counts', () => {
  const { bdayNames } = hub();
  const names = (...evs) => { const n = bdayNames(evs, '2026-10-05'); return n && [...n]; };
  assert.deepEqual(names(day("Ava's birthday")), ['Ava']);
  assert.deepEqual(names(day("Ava's birthday", '2026-10-05', '2026-10-05')), ['Ava'], 'an end left out');
  assert.equal(names(day("Ava's birthday", '2026-10-04', '2026-10-05')), null, 'yesterday');
  assert.equal(names(day("Ava's birthday", '2026-10-06', '2026-10-07')), null, 'tomorrow');
  assert.equal(names(day("Ava's birthday", '2026-10-04', '2026-10-07')), null, 'which day would it be');
  assert.equal(names(day("Ava's birthday", '2026-10-04', '2026-10-06')), null, 'ends today');
  assert.equal(names(day("Ava's birthday", '2026-10-05', '2026-10-07')), null);
  assert.equal(names(day("Ava's birthday", '2026-10-05T18:00', '2026-10-05T20:00', { all_day: 0 })), null);
  assert.deepEqual(names(day("AVA's birthday"), day("Ava's birthday"), null, day("Milo's birthday")), ['AVA', 'Milo'], 'two calendars, one person');
  assert.deepEqual(names(day('Birthday')), []);
  assert.equal(bdayNames(undefined, '2026-10-05'), null);
});

test('the words fit beside the clock', () => {
  const { bdayWords } = hub();
  assert.deepEqual([null, [], ['Ava'], ['Ava', 'Milo'], ['Ava', 'Milo', 'Ruby']].map((n) => bdayWords(n)),
    ['', 'Happy birthday', 'Happy birthday, Ava', 'Happy birthday, Ava and Milo', 'Happy birthday to you all']);
  assert.equal(bdayWords(['Ava'], 10), 'Happy birthday, Ava! 10 today');
  assert.equal(bdayWords(['Ava', 'Milo'], 10), 'Happy birthday, Ava and Milo', 'whose age would it be');
});

test('the greeting comes with the day, and goes with it, or with the look', () => {
  const box = hub({ events: [day("Ava's birthday")] });
  const says = (t = NOW) => { box.bdayTick(t); return box.el.hidden ? null : box.el.textContent; };
  assert.equal(says(), 'Happy birthday, Ava');
  assert.equal(box.el.title, 'Happy birthday, Ava');
  assert.equal(says(new Date(2026, 9, 5, 0, 0).getTime()), 'Happy birthday, Ava');
  assert.equal(says(new Date(2026, 9, 5, 23, 59).getTime()), 'Happy birthday, Ava');
  assert.equal(says(new Date(2026, 9, 6, 0, 0).getTime()), null);
  for (const [k, v] of [['look', 'none'], ['look', null]]) {
    const was = box[k];
    box[k] = v;
    assert.equal(says(), null, `${k} ${v}`);
    box[k] = was;
    assert.equal(says(), 'Happy birthday, Ava');
  }
  box.hubData = null;
  assert.equal(says(), null, 'nothing loaded yet');
  box.el = null;
  box.bdayTick(NOW);
});

test('the greeting knows the people on this hub', () => {
  const h = hub({ events: [day('Zed bday')] });
  assert.equal(h.bdayGreeting(NOW), '');
  h.hubData.people = [null, { person: { id: 1, name: 'Zed' } }];   // the shape /api/hub sends
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Zed');
});

test('someone on this hub has the day, once, even when the calendar calls them something else', () => {
  const h = hub({ events: [day("Benjamin's birthday")] });
  h.hubData.date = '2026-10-05';
  h.hubData.people = [{ person: { id: 1, name: 'Ben' }, birthday: { turns: null } }, { person: { id: 2, name: 'Ava' } }];
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Ben');
  // the look is told which day it is (theme.js), and that it is over
  const told = [];
  h.setBirthday = (v) => told.push(v);
  h.bdayTick(NOW);
  h.bdayTick(NOW + 86400000);
  h.hubData.people[0].birthday = undefined;
  h.bdayTick(NOW);
  assert.deepEqual(told, ['2026-10-05', '', ''], "a calendar birthday is a greeting, not a takeover");
  h.hubData.people[0].birthday = { turns: 10 };
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Ben! 10 today');
  h.look = 'none';
  h.bdayTick(NOW);
  assert.equal(told.at(-1), '2026-10-05', 'told even when no look is painting: this one is about to');
  h.look = 'fall-x';
  // a relative is somebody else, so both are greeted and no age is said
  h.hubData.calendar.events.push(day("Grandma's birthday"));
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Ben and Grandma');
  h.hubData.calendar.events.pop();
  h.hubData.people[1].birthday = { turns: 9 };
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Ben and Ava');
  h.hubData.date = '2026-10-04';
  assert.equal(h.bdayGreeting(NOW), 'Happy birthday, Benjamin', "yesterday's answer is not today's birthday");
});

// ---- one list of titles, shared with the server (tests/test_birthdays.py, birthdays.is_theirs)
const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../fixtures/birthday_titles.json'), 'utf8'));
const TITLES = FIXTURE.cases;

/* The server's is_theirs, said with the page's bdayName: the title names the
   person in full, by first name, or with one surname added. */
function isTheirs(box, person, title) {
  const first = person.split(' ')[0];
  const said = box.bdayName(title, [person, first]);
  if (!said) return false;
  return said.split(/ (?:and|&|\+) /i).some((part) => {
    const low = part.toLowerCase(), full = person.toLowerCase();
    return low === full || low === first.toLowerCase()
      || (low.startsWith(`${full} `) && !part.slice(person.length + 1).includes(' '));
  });
}

test('bdayName and the server agree on whose birthday a title is (the shared list)', () => {
  const box = hub();
  assert.ok(TITLES.some((c) => c.theirs) && TITLES.some((c) => !c.theirs));
  for (const c of TITLES) assert.equal(isTheirs(box, c.person, c.title), c.theirs, `${c.person} / ${c.title}`);
});

test('bdayName and the server agree on the name a title gives (the shared list)', () => {
  const box = hub();
  for (const c of FIXTURE.names) assert.equal(box.bdayName(c.title, c.people), c.name, c.title);
});
