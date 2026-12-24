"""A person's own birthday, typed into the person editor.

Stored as 'MM-DD', or 'YYYY-MM-DD' when the year was given. The year is
optional: without one the wall celebrates and never mentions an age. The
calendar shows each one as an all-day day of its own (events below), unless a
calendar already carries that person's birthday that day. Pure."""
from __future__ import annotations

import datetime as dt
import re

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


_BDAY_WORD = re.compile(r"(?<!\w)b(?:irth)?[ -]?days?(?!\w)", re.I)


def already_listed(name: str, titles) -> bool:
    """True when one of `titles` (the all-day events on that day) is plainly
    this person's birthday already: it holds their name, or their first name,
    as a whole word, and "birthday" or "bday" in any case. The family often
    keeps the same birthday on a calendar, and the wall must not show it twice."""
    full = name.strip().casefold()
    wanted = [w for w in {full, full.split(" ")[0]} if w]
    for title in titles:
        text = str(title or "").casefold().replace("\u2019", "'")
        if not _BDAY_WORD.search(text):
            continue
        if any(re.search(rf"(?<!\w){re.escape(w)}(?!\w)", text) for w in wanted):
            return True
    return False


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
