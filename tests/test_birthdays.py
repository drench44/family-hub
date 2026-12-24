"""birthdays.py: what is stored, and whose day it is."""
import datetime as dt

import pytest

from family_hub import birthdays

TODAY = dt.date(2026, 10, 5)


@pytest.mark.parametrize("given, kept", [
    ("10-05", "10-05"), (" 2016-10-05 ", "2016-10-05"), ("02-29", "02-29"),
    ("2016-02-29", "2016-02-29"), ("2026-10-05", "2026-10-05"), ("", None), ("  ", None), (None, None)])
def test_clean_keeps_a_real_day(given, kept):
    assert birthdays.clean(given, TODAY) == kept


@pytest.mark.parametrize("given", ["2015-02-29", "02-30", "00-10", "10-5", "2016", "2026-10-06", "1899-12-31", "10-05\n1"])
def test_clean_refuses_the_rest(given):
    with pytest.raises(ValueError, match="birthday"):
        birthdays.clean(given, TODAY)


@pytest.mark.parametrize("stored, day, said", [
    ("2016-10-05", TODAY, {"turns": 10}),
    ("10-05", TODAY, {"turns": None}),
    ("2026-10-05", TODAY, {"turns": None}),      # born today
    ("2016-10-06", TODAY, None),
    ("2016-02-29", dt.date(2028, 2, 29), {"turns": 12}),
    ("2016-02-29", dt.date(2028, 2, 28), None),
    ("2016-02-29", dt.date(2027, 2, 28), {"turns": 11}),
    ("02-29", dt.date(2100, 2, 28), {"turns": None}),   # 2100 is no leap year
    (None, TODAY, None), ("junk", TODAY, None)])
def test_on_the_day(stored, day, said):
    assert birthdays.on(stored, day) == said


# ---- birthdays on the calendar (birthdays.events) ---------------------------

RUBY = {"id": 3, "name": "Ruby", "color": "#E39A2A", "birthday": "2016-12-28"}


def _days(people, lo, hi, titles=None):
    return [(e["title"], e["start_ts"]) for e in birthdays.events(people, lo, hi, titles)]


def test_calendar_event_is_shaped_like_a_synced_all_day_event():
    (ev,) = birthdays.events([RUBY], dt.date(2026, 12, 1), dt.date(2026, 12, 31))
    assert ev == {
        "id": "birthday:3:2026-12-28", "calendar_id": "birthdays", "title": "Ruby\u2019s birthday",
        "start_ts": "2026-12-28", "end_ts": "2026-12-29", "all_day": 1, "updated": None,
        "location": "", "description": "", "color_id": None, "color": "#E39A2A",
        "label": "Birthdays", "event_color": None, "kind": "birthday"}
    assert "10" not in ev["title"] and "2016" not in str(ev), "no age and no birth year goes to the wall"


def test_calendar_events_cover_the_range_edges_and_every_year_in_it():
    lo, hi = dt.date(2026, 12, 28), dt.date(2028, 12, 28)
    assert _days([RUBY], lo, hi) == [("Ruby\u2019s birthday", "2026-12-28"), ("Ruby\u2019s birthday", "2027-12-28"),
                                     ("Ruby\u2019s birthday", "2028-12-28")]
    assert _days([RUBY], dt.date(2026, 12, 29), dt.date(2027, 12, 27)) == []
    # nobody has a birthday before they were born; a day with no year has no such limit
    born = dict(RUBY, birthday="2027-06-01")
    assert [d for _, d in _days([born], dt.date(2026, 1, 1), dt.date(2028, 12, 31))] == ["2027-06-01", "2028-06-01"]
    assert [d for _, d in _days([dict(RUBY, birthday="06-01")], dt.date(2026, 1, 1), dt.date(2027, 12, 31))] == ["2026-06-01", "2027-06-01"]


def test_calendar_feb_29_falls_on_the_28th_in_other_years_like_the_greeting():
    leap = dict(RUBY, birthday="2016-02-29")
    got = [d for _, d in _days([leap], dt.date(2027, 1, 1), dt.date(2028, 12, 31))]
    assert got == ["2027-02-28", "2028-02-29"]
    # the same days birthdays.on() greets them on
    for day in got:
        assert birthdays.on(leap["birthday"], dt.date.fromisoformat(day))
    assert birthdays.on(leap["birthday"], dt.date(2028, 2, 28)) is None
    assert birthdays.day_in("02-29", 2100) == dt.date(2100, 2, 28)
    assert birthdays.day_in("junk", 2026) is None and birthdays.day_in(None, 2026) is None


@pytest.mark.parametrize("title", [
    "Ruby's birthday", "Ruby\u2019s Birthday", "RUBY BIRTHDAY", "ruby bday", "Ruby's B-Day", "Birthday: Ruby",
    "Ruby Santos's birthday", "Happy birthday Ruby!", "\U0001F382 Ruby's birthday"])
def test_a_birthday_the_calendar_already_carries_is_not_doubled(title):
    assert birthdays.already_listed("Ruby Santos", [title]), title
    lo = hi = dt.date(2026, 12, 28)
    assert _days([dict(RUBY, name="Ruby Santos")], lo, hi, {"2026-12-28": ["Lunch", title]}) == []


@pytest.mark.parametrize("title", [
    "Rubyann's birthday", "Ruby's party", "Ruby", "Birthday", "Theo's birthday", "Ruby\u2019s recital", "", None])
def test_another_event_that_day_does_not_hide_the_birthday(title):
    assert not birthdays.already_listed("Ruby", [title]), title
    lo = hi = dt.date(2026, 12, 28)
    assert len(_days([RUBY], lo, hi, {"2026-12-28": [title]})) == 1


def test_only_the_same_day_counts_and_nameless_or_dayless_people_are_skipped():
    lo, hi = dt.date(2026, 12, 1), dt.date(2026, 12, 31)
    assert len(_days([RUBY], lo, hi, {"2026-12-27": ["Ruby's birthday"]})) == 1, "her party the day before is not her birthday"
    people = [dict(RUBY, name="  "), dict(RUBY, birthday=None), dict(RUBY, birthday="junk"), {"id": 9}]
    assert birthdays.events(people, lo, hi) == []
    assert birthdays.events(None, lo, hi) == [] and birthdays.events([], lo, hi) == []
