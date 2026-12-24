"""A person's own birthday, typed into the person editor.

Stored as 'MM-DD', or 'YYYY-MM-DD' when the year was given. The year is
optional: without one the wall celebrates and never mentions an age. The
calendar shows each one as an all-day day of its own (events below), unless a
calendar already carries that person's birthday that day. Pure."""
from __future__ import annotations

import datetime as dt
import re
import unicodedata

_SHAPE = re.compile(r"(?:(\d{4})-)?(\d{2})-(\d{2})")
OLDEST_YEAR = 1900
CALENDAR_ID = "birthdays"   # the calendar_id of the events made here; no synced calendar has it


def clean(value: str | None, today: dt.date) -> str | None:
    """The value to store; None for none. ValueError, in words for the form,
    when it is not a real day or lies in the future."""
    text = (value or "").strip()
    if not text:
        return None
    m = _SHAPE.fullmatch(text)
    if not m:
        raise ValueError("birthday needs a month and a day")
    year, month, day = m[1], int(m[2]), int(m[3])
    try:
        # with no year, a leap one: February 29 is a real birthday
        date = dt.date(int(year) if year else 2000, month, day)
    except ValueError:
        raise ValueError("that birthday is not a real date") from None
    if year and date.year < OLDEST_YEAR:
        raise ValueError(f"the birthday year must be {OLDEST_YEAR} or later")
    if year and date > today:
        raise ValueError("that birthday is in the future")
    return text


def on(stored: str | None, day: dt.date) -> dict | None:
    """What the wall needs on the day itself, else None: {"turns": 10}, or
    {"turns": None} when no year was given (or it is the day of birth).
    Someone born on February 29 has their day on the 28th in other years."""
    m = _SHAPE.fullmatch(stored or "")
    if not m:
        return None
    month, date = int(m[2]), int(m[3])
    if (month, date) == (2, 29) and not _leap(day.year):
        date = 28
    if (day.month, day.day) != (month, date):
        return None
    turns = day.year - int(m[1]) if m[1] else 0
    return {"turns": turns if turns > 0 else None}


def _leap(year: int) -> bool:
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)


def day_in(stored: str | None, year: int) -> dt.date | None:
    """The day the birthday falls on in `year`, by the same rule as on():
    February 29 is kept on the 28th in a year that has none."""
    m = _SHAPE.fullmatch(stored or "")
    if not m:
        return None
    month, date = int(m[2]), int(m[3])
    if (month, date) == (2, 29) and not _leap(year):
        date = 28
    try:
        return dt.date(year, month, date)
    except ValueError:
        return None


# ---- whose birthday a calendar title is: the rules of bday.js `bdayName`, in
# Python. The page greets with them and the server uses them to keep a typed
# birthday from showing twice. Both are run against one list of cases,
# tests/fixtures/birthday_titles.json, and test_birthdays.py checks the word
# lists below are still the ones in bday.js. A wrong match hides a real
# birthday, so anything not plainly this person's is left alone: the cake
# twice is better than never.
_WORD = r"b(?:irth[ -]?|[-'])?days?"
_AGE = (r"(?:\d{1,3}(?:st|nd|rd|th)?|(?:19|20)\d\d|first|sweet (?:16|sixteen)"
        r"|(?:turns|turning|is) \d{1,3})")
_TAIL = rf"(?:[ :,(-]*{_AGE})?[ ).!]*$"
_CLEAR = [
    re.compile(rf"^(?:happy )?(.+?(?:'s|s'))(?: {_AGE})? {_WORD}{_TAIL}", re.I),
    re.compile(rf"^happy (?:{_AGE} )?{_WORD}(?:[ ,:-]+(?:to )?(.+?))?{_TAIL}", re.I),
]
_LOOSE = [
    re.compile(rf"^(.+?)(?: ?[(:,-] ?| )(?:{_AGE} )?{_WORD}{_TAIL}", re.I),
    re.compile(rf"^{_WORD}(?: ?[:-] ?| (?:of |for )?)(.+?){_TAIL}", re.I),
]
_NOBODY = re.compile(rf"^(?:(?:today is |it's )?(?:my|our) )?{_WORD}[ .!]*$", re.I)
_L = r"[^\W\d_]"   # a letter
FAMILY_ALONE = ("mom|mommy|mum|mummy|mama|dad|daddy|papa|grandma|grandpa|granny|grandad|granddad|gran|gramps"
                "|nana|nanny|nonna|nonno|oma|opa|abuela|abuelo")
FAMILY_NAMED = "aunt|auntie|uncle|cousin|grandma|grandpa|nana|papa"
_FAMILY = re.compile(rf"^(?:great[ -])*(?:{FAMILY_ALONE})$|^(?:great[ -])*(?:{FAMILY_NAMED}) {_L}[\w'-]*$", re.I)
# marks people put on a title for someone they miss (code points, as in bday.js)
MISSED = ("1F494 1F90D 1FABD 1F5A4 1F54A 1F47C 1F607 1FAA6 1F64F 1F339 1F56F 1F622 1F62D "
          "26B0 26B1 2020 2670 2671 271D 271E")
_MISSED = frozenset(chr(int(code, 16)) for code in MISSED.split())
NOT_A_NAME = ("call|text|phone|ring|mail|email|send|ship|wrap|make|bake|buy|get|grab|pick|drop|order|book|check"
              "|find|schedule|confirm|pay|host|attend|organize|organise|return|venmo|ask|tell|set|sign|bring"
              "|take|give|go|need|do|use|claim|redeem|submit|print|decorate|start|finish|plan|plans|planning"
              "|prep|invite|invites|rsvp|remember|remembering|remind|reminder|forget|miss|missing|celebrate"
              "|celebrating|visit|see|watch|wish|card|cards|gift|gifts|present|presents|cake|cupcake|cupcakes"
              "|balloon|balloons|flowers|ideas|idea|money|package|party|parties|bash|bbq|drinks|surprise"
              "|sleepover|dinner|lunch|brunch|breakfast|trip|shopping|list|week|weekend|month|eve|day|today"
              "|tomorrow|tonight|girl|boy|tbd|tba|freebies|half|observed|no|not|for|to|from|with|at|in|on|the"
              "|her|his|their|your|my|our|late|heaven|heavenly|memory|memorial|rip|would|death|passed|company"
              "|business|work|office|church|school|city|store|shop|club|team|google|facebook")
_NOT = re.compile(rf"\b(?:{NOT_A_NAME})\b", re.I)
PUBLIC = ("washington|lincoln|jefferson|luther king|mlk|rosa parks|ch[aá]vez day|c[eé]sar ch[aá]vez"
          "|robert e\\.? lee|susan b|gandhi|mahavir|jesus|christ|virgin mary|nativity|buddha|prophet|muhammad"
          "|mohammed|krishna|rama|guru|marine corps|marines|navy|army|air force|usmc|usaf|usn|uscg|coast guard"
          "|space force|national guard|america|canada|usa|official")
PUBLIC_TITLE = "king|queen|prince|princess|emperor|empress|sovereign|president|presidents|lord|lady|saint|st\\.?"
_PUBLIC = re.compile(rf"\b(?:{PUBLIC})\b|^(?:h\.?m\.? )?(?:{PUBLIC_TITLE})(?: |$)", re.I)
_JOIN = re.compile(r" (?:and|&|\+) ", re.I)
LONGEST = 24


def _mark(ch: str) -> bool:
    return unicodedata.category(ch)[0] == "M"


def _capital_word(word: str, also: str) -> bool:
    """A word that starts with a capital (or a letter from a script that has
    none) and goes on in letters, marks and the characters in `also`."""
    if not word or not word[0].isalpha() or (word[0].islower() and word[0] != word[0].upper()):
        return False
    return all(ch.isalpha() or _mark(ch) or ch in also for ch in word[1:])


def name_in(title, people=()) -> str | None:
    """Whose birthday `title` says it is: a name, '' when it names nobody ("My
    birthday") or too long a name, None when it is not plainly a birthday.
    `people` are names on this hub; a surname after one is fine."""
    raw = str(title or "")
    if any(ch in _MISSED for ch in raw):
        return None
    text = re.sub("[\u2018\u2019\u02bc`\u00b4]", "'", raw)
    text = re.sub("[\u200d\ufe0e\ufe0f]", "", text)
    text = "".join(ch if ch.isalpha() or ch.isspace() or ch in "'.,:;!&()/+-"
                   or unicodedata.category(ch)[0] in "MN" else " " for ch in text)
    text = re.sub(r"\s+", " ", text).strip()
    if _NOBODY.search(text):
        return ""

    def known(part: str) -> bool:
        if _FAMILY.search(part):
            return True
        for n in people or ():
            n = str(n or "")
            if not n or not f"{part.lower()} ".startswith(f"{n.lower()} "):
                continue
            rest = part[len(n):]
            surname = rest[1:] if rest.startswith(" ") else None
            if rest and not (surname and surname[0].isupper() and _capital_word(surname, "'-")):
                continue
            if not _NOT.search(rest):
                return True
        return False

    for shape in _CLEAR + _LOOSE:
        m = shape.search(text)
        if not m:
            continue
        if not m[1]:
            return ""
        name = re.sub(r"'s?$", "", m[1], flags=re.I)
        name = re.sub(r"'s(?= (?:and|&|\+) )", "", name, flags=re.I).strip()
        parts = _JOIN.split(name)
        clear = shape in _CLEAR
        if len(parts) <= 2 and all(
                known(part) or (clear and not _NOT.search(part) and not _PUBLIC.search(part)
                                and 1 <= len(part.split(" ")) <= 3
                                and all(_capital_word(w, "'.-") for w in part.split(" ")))
                for part in parts):
            return "" if len(name) > LONGEST else name
    return None


def is_theirs(name: str, title) -> bool:
    """True when `title` is plainly the birthday of the person called `name`:
    the title names them in full, by their first name, or with one surname
    added ("Ava Lee's birthday" for Ava). "Sam Lee" is not Sam Park, "Mary
    Ann" is not Ann, and "Aunt Rose" is not Rose."""
    full = " ".join(str(name or "").split())
    if not full:
        return False
    first = full.split(" ")[0]
    said = name_in(title, (full, first))
    if not said:
        return False
    for part in _JOIN.split(said):
        low = part.casefold()
        if low in (full.casefold(), first.casefold()):
            return True
        if low.startswith(full.casefold() + " ") and " " not in part[len(full) + 1:]:
            return True
    return False


def already_listed(name: str, titles) -> bool:
    """True when one of `titles` (the all-day events on that day) is plainly
    this person's birthday already (is_theirs). The family often keeps the
    same birthday on a calendar, and the wall must not show it twice."""
    return any(is_theirs(name, title) for title in titles)


def events(people, lo: dt.date, hi: dt.date, all_day_titles=None) -> list[dict]:
    """One all-day calendar event for each person's birthday from `lo` to `hi`
    (both included), shaped like a synced event so the wall draws it like any
    other. `all_day_titles` maps 'YYYY-MM-DD' to the titles of the all-day
    events the calendars already hold that day (see already_listed). No age
    goes in the title, and nobody has a birthday before they were born."""
    out = []
    taken = all_day_titles or {}
    for person in people or []:
        m = _SHAPE.fullmatch(person.get("birthday") or "")
        name = str(person.get("name") or "").strip()
        if not m or not name:
            continue
        for year in range(lo.year, hi.year + 1):
            day = day_in(person["birthday"], year)
            if day is None or not lo <= day <= hi:
                continue
            if m[1] and year < int(m[1]):
                continue
            if already_listed(name, taken.get(day.isoformat(), ())):
                continue
            out.append({
                "id": f"birthday:{person['id']}:{day.isoformat()}",
                "calendar_id": CALENDAR_ID,
                "title": f"{name}\u2019s birthday",
                "start_ts": day.isoformat(),
                "end_ts": (day + dt.timedelta(days=1)).isoformat(),   # all-day ends are exclusive
                "all_day": 1, "updated": None, "location": "", "description": "",
                "color_id": None, "color": person.get("color"), "label": "Birthdays",
                "event_color": None, "kind": "birthday",
            })
    return out
