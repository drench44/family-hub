// One person, big (person.js): what the screen says, and when it repaints or goes home.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'America/Los_Angeles';
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/family_hub/web/static');

function hub() {
  const host = { innerHTML: '', contains: () => true, querySelector: () => null };
  const box = {
    host, closed: 0, rows: [],
    document: { body: { dataset: { conn: 'up' } }, activeElement: null, documentElement: { getAttribute: () => null }, getElementById: (id) => (id === 'person-full' ? box.host : null) },
    window: {}, on: true,
  };
  vm.createContext(box);
  for (const f of ['common.js', 'person.js']) vm.runInContext(readFileSync(join(dir, f), 'utf8'), box);
  vm.runInContext(`var hubData = null, openView = null, hubDataAt = Date.now(), NOW_HUB_STALE_MS = 300000;
    function featureEnabled() { return on; }
    function closeOverlay() { closed += 1; openView = null; }
    function choreRowHtml(ch, first, opts) { rows.push([ch.id, first, opts.day]); if (opts.editing) return '<button class="chore-row" data-edit-chore="' + ch.id + '"></button>'; return '<button class="chore-row" data-chore="' + ch.id + '"></button>'; }`, box);
  return box;
}

const reward = (more = {}) => ({ earns: true, streak: 46, goal: 100, shields: 1, shield_max: 2, wallet_cents: 390,
  next_bonus: { at: 100, cents: 10000 }, next_bonus_in: 54, outcomes7: ['kept', 'kept', 'kept', 'kept', 'kept', 'saved', 'open'],
  badges: [{ at: 100, times: 2 }], ...more });
const person = (more = {}) => ({ person: { id: 1, name: 'Ava', color: '#FA4352' }, away: false, streak: 3,
  week: ['done', 'partial', 'none', 'rest', 'done', 'partial', 'none'],
  chores: [{ id: 7, title: 'Trash', done: true }, { id: 8, title: 'Dishes', done: false }], reward: reward(), ...more });
const DAY = '2026-10-07';   // a Wednesday

test('the streak is the wallet count toward its goal, or the plain one with no goal', () => {
  const { personStreak } = hub();
  const s = (p) => ({ ...personStreak(p) });
  assert.deepEqual(s(person()), { n: 46, goal: 100, part: 0.46 });
  assert.deepEqual(s(person({ reward: undefined })), { n: 3, goal: 0, part: 0 }, 'no wallet on this hub');
  assert.deepEqual(s(person({ reward: { error: true } })), { n: 3, goal: 0, part: 0 }, 'a wallet that failed');
  assert.deepEqual(s(person({ reward: reward({ earns: false }) })), { n: 46, goal: 0, part: 0 }, 'streak only');
  assert.equal(s(person({ reward: reward({ streak: 120 }) })).part, 1, 'the ring never overfills');
  assert.equal(s(person({ streak: undefined, reward: undefined })).n, 0);
});

test('the ring says the count in words and draws no arc at zero', () => {
  const { personRingHtml } = hub();
  assert.match(personRingHtml(person()), /aria-label="46 days in a row toward 100"/);
  assert.match(personRingHtml(person()), /solo-fill/);
  const none = personRingHtml(person({ reward: reward({ streak: 0 }) }));
  assert.doesNotMatch(none, /solo-fill/);
  assert.match(personRingHtml(person({ streak: 1, reward: undefined })), /aria-label="1 day in a row"/);
});

test('the week names each day, and today is never called missed', () => {
  const { personWeekHtml } = hub();
  const said = [...personWeekHtml(person(), DAY).matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(said, ['Thursday, all done', 'Friday, some done', 'Saturday, missed', 'Sunday, no chores',
    'Monday, all done', 'Tuesday, saved by a shield', 'Today, not started']);
  assert.equal([...personWeekHtml(person(), '').matchAll(/solo-day/g)].length, 7, 'no date still draws the week');
});

test('every badge gets its own seal, and none means no box', () => {
  const { personBadgesHtml } = hub();
  const two = personBadgesHtml(reward({ badges: [{ at: 100, times: 2 }, { at: 1000, times: 1 }] }));
  assert.equal([...two.matchAll(/class="solo-seal"/g)].length, 2);
  assert.match(two, /100 days, 2 times/);
  assert.match(two, /<i class="long">1000</);
  for (const r of [reward({ badges: [] }), reward({ badges: undefined }), { error: true }, undefined]) assert.equal(personBadgesHtml(r), '');
});

test('the line beside the name says what is left', () => {
  const { personViewHtml } = hub();
  const said = (p) => /class="solo-said([^"]*)">([^<]*)</.exec(personViewHtml(p, { day: DAY })).slice(1);
  assert.deepEqual(said(person()), ['', '1 of 2 left today']);
  // the hub never sends both, but a day off must not hide open chores
  assert.deepEqual(said(person({ free_day: true })), ['', '1 of 2 left today']);
  assert.deepEqual(said(person({ chores: [{ id: 7, done: true }] })), [' is-done', 'All done today']);
  assert.deepEqual(said(person({ chores: [] })), ['', 'No chores today']);
  assert.deepEqual(said(person({ chores: [], free_day: true })), [' is-done', 'All done, no chores today']);
  assert.deepEqual(said(person({ chores: [], free_day: true, away: true })), ['', 'Away ✈️']);
  for (const late of [{ old: true }, { isToday: false }]) {
    const out = personViewHtml(person({ chores: [], free_day: true }), { day: DAY, ...late });
    assert.match(out, /class="solo-said">No chores today</, 'an answer from before never says done');
  }
  assert.deepEqual(said(person({ chores: [], away: true })), ['', 'Away ✈️']);
  assert.deepEqual(said(person({ birthday: { turns: 10 } })), ['', 'Happy birthday! 10 today. 1 of 2 left today']);
  assert.deepEqual(said(person({ birthday: { turns: null }, chores: [] })), ['', 'Happy birthday! No chores today']);
});

test('the chores are the same tappable rows as the card, on the hub\'s day', () => {
  const h = hub();
  const out = h.personViewHtml(person(), { day: DAY });
  assert.deepEqual(h.rows.map((r) => [...r]), [[7, 'Ava', DAY], [8, 'Ava', DAY]]);
  assert.equal([...out.matchAll(/data-chore=/g)].length, 2);
  assert.match(out, /data-wallet-pay="1"/, 'the wallet can be paid from here');
  assert.match(out, /1 of 2 saves/);
});

test('a failed wallet says so, and streak only shows no money', () => {
  const { personViewHtml } = hub();
  const failed = personViewHtml(person({ reward: { error: true } }), { day: DAY });
  assert.match(failed, /Wallet unavailable right now/);
  assert.match(failed, /Streak unavailable right now/);
  assert.doesNotMatch(failed, /solo-count/, 'never the other streak number in its place');
  assert.doesNotMatch(personViewHtml(person({ reward: reward({ earns: false }) }), { day: DAY }), /wallet-line|\$/);
  assert.doesNotMatch(personViewHtml(person({ reward: undefined }), { day: DAY }), /wallet-line|solo-seals|saves/);
  assert.match(personViewHtml(person(), { day: DAY, awayOk: false }), /away status unavailable/);
});

test('a name or color can not carry markup in', () => {
  const { personViewHtml } = hub();
  const out = personViewHtml(person({ person: { id: '1"x', name: '<img src=x>', color: 'red;}"<b>' }, week: ['"><script>'] }), { day: DAY });
  assert.doesNotMatch(out, /<img|<script|<b>|1"x/);
});

test('each poll repaints the open person, and a deleted one goes home', () => {
  const h = hub();
  h.renderPersonFull();
  assert.equal(h.host.innerHTML, '', 'nothing open, nothing drawn');
  h.hubData = { date: DAY, people: [person()] };
  h.openView = 'chores';
  h.renderPersonFull();
  assert.equal(h.host.innerHTML, '', 'another view is left alone');
  h.openView = 'person:1';
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /1 of 2 left today/);
  h.hubData.people[0].chores[1].done = true;
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /All done today/);
  h.hubData.people = [];
  h.renderPersonFull();
  assert.equal(h.closed, 1);
});

test('a day off left on screen past midnight stops saying done', () => {
  const h = hub();
  h.openView = 'person:1';
  h.hubData = { date: h.todayISO(Date.now()), people: [person({ chores: [], free_day: true })] };
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /solo-said is-done">All done, no chores today</);
  h.hubData.date = DAY;
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /solo-said">No chores today</);
});

test('a shield question and the celebration can be answered from here', () => {
  const out = hub().personViewHtml(person({ reward: reward({ moment: { id: 'x', at: 100, gold: true },
    shield_offer: { day: '2026-10-06', state: 'saved', streak: 46 } }) }), { day: DAY });
  assert.match(out, /data-shield-choice=/);
  assert.match(out, /data-moment="1"/);
});

test('an out of date screen says so and drops the green, and comes back clean', () => {
  const h = hub();
  h.hubData = { date: DAY, away_ok: false, people: [person({ chores: [{ id: 7, done: true }] })] };
  h.openView = 'person:1';
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /solo-said is-done/);
  assert.match(h.host.innerHTML, /away status unavailable/);
  assert.doesNotMatch(h.host.innerHTML, /out of date/);
  h.document.body.dataset.conn = 'down';
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /This may be out of date/);
  assert.doesNotMatch(h.host.innerHTML, /is-done/);
  h.document.body.dataset.conn = 'up';
  h.hubDataAt = Date.now() - 6 * 60000;
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /This may be out of date/, 'an old answer counts too');
});

test('chores switched off sends the screen home', () => {
  const h = hub();
  h.hubData = { date: DAY, people: [person()] };
  h.openView = 'person:1';
  h.on = false;
  h.renderPersonFull();
  assert.equal(h.closed, 1);
});

test('a keyboard keeps its place through a repaint', () => {
  const h = hub();
  const asked = [];
  h.hubData = { date: DAY, people: [person()] };
  h.openView = 'person:1';
  h.document.activeElement = { dataset: { chore: '8' } };
  h.host.querySelector = (s) => ({ focus: () => asked.push(s) });
  h.renderPersonFull();
  assert.deepEqual(asked, ['.chore-row[data-chore="8"]']);
  h.document.activeElement = { dataset: {} };
  h.renderPersonFull();
  assert.equal(asked.length, 1, 'nothing was focused, nothing is');
});

test('Edit chores turns the rows into edit rows, with a way to add one', () => {
  const { personViewHtml } = hub();
  const plain = personViewHtml(person(), { day: DAY });
  assert.match(plain, /data-solo-edit="1">Edit chores</);
  assert.doesNotMatch(plain, /data-edit-chore|data-add-chore|Only today/);
  const out = personViewHtml(person(), { day: DAY, editing: true });
  assert.match(out, /data-solo-edit="1">Done</);
  assert.equal([...out.matchAll(/data-edit-chore=/g)].length, 2);
  assert.doesNotMatch(out, /data-chore=/, 'a tap never ticks while editing');
  assert.match(out, /data-add-chore="1"/, 'a new one starts on this person');
  assert.match(personViewHtml(person({ chores: [] }), { day: DAY, editing: true }), /data-add-chore="1"/);
});

test('a keyboard keeps its place while editing too', () => {
  const h = hub();
  const asked = [];
  h.hubData = { date: DAY, people: [person()] };
  h.openView = 'person:1';
  vm.runInContext('personEditing = true', h);
  h.document.activeElement = { dataset: { editChore: '8' } };
  h.host.querySelector = (s) => ({ focus: () => asked.push(s) });
  h.renderPersonFull();
  assert.match(h.host.innerHTML, /data-edit-chore="8"/);
  assert.deepEqual(asked, ['.chore-row[data-edit-chore="8"]']);
});
