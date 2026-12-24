/* Birthdays: the ones typed in for people on this hub (Settings, People), and
   those on the family calendar, an all-day event today whose title says so
   ("Ava's birthday", "Birthday: Ava"). While a seasonal look paints,
   the greeting stands beside the clock and on the far view, and days.js brings
   a cake and balloons to the empty space.

   A wrong greeting is worse than none (a memorial, an errand, a public
   holiday). So the whole title has to have one of the clear shapes below, and
   a loose one ("Ava birthday") only counts for someone on this hub or a family
   word. A timed event is a party or a dinner. bdayName, bdayNames and
   bdayWords are pure; the rest reads hub.js at call time. */

const BDAY_WORD = "b(?:irth[ -]?|[-'])?days?";
const BDAY_AGE = '(?:\\d{1,3}(?:st|nd|rd|th)?|(?:19|20)\\d\\d|first|sweet (?:16|sixteen)|(?:turns|turning|is) \\d{1,3})';
const BDAY_TAIL = `(?:[ :,(-]*${BDAY_AGE})?[ ).!]*$`;
const bdayShape = (s) => new RegExp(s, 'i');
// "Ava's 10th birthday (turns 10)", "Happy birthday to Ava!"
const BDAY_CLEAR = [
  bdayShape(`^(?:happy )?(.+?(?:'s|s'))(?: ${BDAY_AGE})? ${BDAY_WORD}${BDAY_TAIL}`),
  bdayShape(`^happy (?:${BDAY_AGE} )?${BDAY_WORD}(?:[ ,:-]+(?:to )?(.+?))?${BDAY_TAIL}`),
];
// "Ava birthday", "Ava (birthday)", "Birthday: Ava"
const BDAY_LOOSE = [
  bdayShape(`^(.+?)(?: ?[(:,-] ?| )(?:${BDAY_AGE} )?${BDAY_WORD}${BDAY_TAIL}`),
  bdayShape(`^${BDAY_WORD}(?: ?[:-] ?| (?:of |for )?)(.+?)${BDAY_TAIL}`),
];
const BDAY_NOBODY = bdayShape(`^(?:(?:today is |it's )?(?:my|our) )?${BDAY_WORD}[ .!]*$`);
const BDAY_FAMILY = /^(?:great[ -])*(?:mom|mommy|mum|mummy|mama|dad|daddy|papa|grandma|grandpa|granny|grandad|granddad|gran|gramps|nana|nanny|nonna|nonno|oma|opa|abuela|abuelo)$|^(?:great[ -])*(?:aunt|auntie|uncle|cousin|grandma|grandpa|nana|papa) \p{L}[\p{L}\p{M}'-]*$/iu;
// marks people put on a title for someone they miss
const BDAY_MISSED = /[\u{1F494}\u{1F90D}\u{1FABD}\u{1F5A4}\u{1F54A}\u{1F47C}\u{1F607}\u{1FAA6}\u{1F64F}\u{1F339}\u{1F56F}\u{1F622}\u{1F62D}\u{26B0}\u{26B1}\u{2020}\u{2670}\u{2671}\u{271D}\u{271E}]/u;
// words no name has: errands, memorials, plans
const BDAY_NOT = /\b(?:call|text|phone|ring|mail|email|send|ship|wrap|make|bake|buy|get|grab|pick|drop|order|book|check|find|schedule|confirm|pay|host|attend|organize|organise|return|venmo|ask|tell|set|sign|bring|take|give|go|need|do|use|claim|redeem|submit|print|decorate|start|finish|plan|plans|planning|prep|invite|invites|rsvp|remember|remembering|remind|reminder|forget|miss|missing|celebrate|celebrating|visit|see|watch|wish|card|cards|gift|gifts|present|presents|cake|cupcake|cupcakes|balloon|balloons|flowers|ideas|idea|money|package|party|parties|bash|bbq|drinks|surprise|sleepover|dinner|lunch|brunch|breakfast|trip|shopping|list|week|weekend|month|eve|day|today|tomorrow|tonight|girl|boy|tbd|tba|freebies|half|observed|no|not|for|to|from|with|at|in|on|the|her|his|their|your|my|our|late|heaven|heavenly|memory|memorial|rip|would|death|passed|company|business|work|office|church|school|city|store|shop|club|team|google|facebook)\b/i;
const BDAY_PUBLIC = /\b(?:washington|lincoln|jefferson|luther king|mlk|rosa parks|ch[aá]vez day|c[eé]sar ch[aá]vez|robert e\.? lee|susan b|gandhi|mahavir|jesus|christ|virgin mary|nativity|buddha|prophet|muhammad|mohammed|krishna|rama|guru|marine corps|marines|navy|army|air force|usmc|usaf|usn|uscg|coast guard|space force|national guard|america|canada|usa|official)\b|^(?:h\.?m\.? )?(?:king|queen|prince|princess|emperor|empress|sovereign|president|presidents|lord|lady|saint|st\.?)(?: |$)/i;
// family who are plainly not the person on this hub. A parent may well be.
const BDAY_RELATIVE = /\b(?:grand?\p{L}+|gran|gramps|nana|nanny|nonna|nonno|oma|opa|abuela|abuelo|aunt|auntie|uncle|cousin)\b/iu;
const BDAY_LONGEST = 24;   // a longer name would push the clock

/* Whose birthday `title` says it is: a name, '' when it names nobody ("My
   birthday"), or null when it is not plainly a birthday. `people` are the
   names on this hub, a surname after one is fine. */
function bdayName(title, people) {
  const raw = String(title == null ? '' : title);
  if (BDAY_MISSED.test(raw)) return null;
  const t = raw.replace(/[‘’ʼ`´]/g, "'").replace(/[\u200D\uFE0E\uFE0F]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s'.,:;!&()/+-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (BDAY_NOBODY.test(t)) return '';
  const known = (part) => BDAY_FAMILY.test(part) || (people || []).some((n) => n && `${part.toLowerCase()} `.startsWith(`${String(n).toLowerCase()} `)
    && /^(?: \p{Lu}[\p{L}\p{M}'-]*)?$/u.test(part.slice(String(n).length))
    && !BDAY_NOT.test(part.slice(String(n).length)));
  for (const shape of [...BDAY_CLEAR, ...BDAY_LOOSE]) {
    const m = shape.exec(t);
    if (!m) continue;
    if (!m[1]) return '';
    const name = m[1].replace(/'s?$/i, '').replace(/'s(?= (?:and|&|\+) )/gi, '').trim();
    const parts = name.split(/ (?:and|&|\+) /i);
    const ok = parts.length <= 2 && parts.every((part) => known(part)
      || (!BDAY_LOOSE.includes(shape) && !BDAY_NOT.test(part) && !BDAY_PUBLIC.test(part)
        // one to three words, each with a capital (or from a script that has none)
        && /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'.-]*(?: [\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'.-]*){0,2}$/u.test(part)));
    if (ok) return name.length > BDAY_LONGEST ? '' : name.replace(/(^| (?:and|&|\+) )(\p{Ll})/giu, (all, gap, c) => gap + c.toUpperCase());
  }
  return null;
}

/* Everyone whose day `today` ('YYYY-MM-DD') is, each once, or null when it is
   nobody's. The same birthday often sits on two calendars. */
function bdayNames(events, today, people) {
  const names = [];
  let any = false;
  for (const ev of events || []) {
    if (!ev || !ev.all_day) continue;
    const span = eventSpan(ev);
    if (span.first !== today || span.last !== today) continue;
    const name = bdayName(ev.title, people);
    if (name === null) continue;
    any = true;
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return any ? names : null;
}

function bdayWords(names, turns) {
  if (!names) return '';
  if (!names.length) return 'Happy birthday';
  // more than fit beside the clock: the calendar right below names them all
  if (names.length > 2) return 'Happy birthday to you all';
  return `Happy birthday, ${names.join(' and ')}${names.length === 1 && turns ? `! ${Number(turns)} today` : ''}`;
}

const bdayIso = (now) => {
  const d = new Date(now), two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/* The people on this hub whose own birthday is `today`. They have the day: the
   calendar often holds the same birthday under a longer name ("Benjamin" for
   Ben), and greeting both would wish one person twice. A grandma or an uncle
   is somebody else and is greeted too (bdayGreeting). An answer from before
   midnight counts for nobody. Pure. */
function bdayPeople(data, today) {
  if (!data || data.date !== today) return [];
  return (data.people || []).filter((p) => p && p.birthday && p.person);
}

/* What to say now, or ''. Quiet with looks off. A calendar switched off in
   Settings sends no events, so there is nothing to ask about here. */
function bdayGreeting(now) {
  const look = document.documentElement.getAttribute('data-look');
  if (!look || look === 'none') return '';
  const today = bdayIso(now);
  const own = bdayPeople(hubData, today);
  const people = ((hubData && hubData.people) || []).map((p) => p && p.person && p.person.name);
  const listed = bdayNames(hubData && hubData.calendar && hubData.calendar.events, today, people);
  if (!own.length) return bdayWords(listed);
  const names = own.map((p) => p.person.name);
  const has = new Set(names.map((n) => n.toLowerCase()));
  const others = (listed || []).filter((n) => BDAY_RELATIVE.test(n) && !has.has(n.toLowerCase()));
  return bdayWords([...names, ...others], own[0].birthday.turns);
}

/* Once a second, from the clock. */
function bdayTick(now = Date.now()) {
  // their whole day, on every screen that follows the calendar (theme.js)
  const today = bdayIso(now);
  if (typeof setBirthday === 'function') setBirthday(bdayPeople(hubData, today).length ? today : '');
  const el = document.getElementById('clock-bday');
  if (!el) return;
  const words = bdayGreeting(now);
  if (el.textContent !== words) {
    el.textContent = words;
    el.title = words;
  }
  el.hidden = !words;
}
