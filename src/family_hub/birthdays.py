"""A person's own birthday, typed into the person editor.

Stored as 'MM-DD', or 'YYYY-MM-DD' when the year was given. The year is
optional: without one the wall celebrates and never mentions an age. Pure."""
from __future__ import annotations

import datetime as dt
import re

_SHAPE = re.compile(r"(?:(\d{4})-)?(\d{2})-(\d{2})")
OLDEST_YEAR = 1900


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
