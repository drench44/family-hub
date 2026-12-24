"""birthdays.py: what is stored, and whose day it is."""
import datetime as dt
import json
import re
from pathlib import Path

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


_FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "birthday_titles.json").read_text())
TITLES = _FIXTURE["cases"]
BDAY_JS = (Path(__file__).resolve().parents[1] / "src/family_hub/web/static/bday.js").read_text()


@pytest.mark.parametrize("case", TITLES, ids=lambda c: f"{c['person']} / {c['title']}")
def test_whose_birthday_a_title_is_by_the_shared_list(case):
    """The same cases bday.test.mjs runs against the page's bdayName."""
    assert birthdays.is_theirs(case["person"], case["title"]) is case["theirs"]
    # and so on the calendar: listed already means no second cake, anything else keeps it
    lo = hi = dt.date(2026, 12, 28)
    person = dict(RUBY, name=case["person"])
    shown = _days([person], lo, hi, {"2026-12-28": ["Lunch", case["title"]]})
    assert (shown == []) is case["theirs"]


@pytest.mark.parametrize("case", _FIXTURE["names"], ids=lambda c: c["title"])
def test_the_name_a_title_gives_by_the_shared_list(case):
    """The same cases bday.test.mjs runs against the page's bdayName."""
    assert birthdays.name_in(case["title"], case["people"]) == case["name"]
    assert (birthdays.name_in(case["title"], case["people"]) is None) is (case["name"] is None)


def test_the_shared_list_has_both_answers_and_every_asked_case():
    yes = {c["title"] for c in TITLES if c["theirs"]}
    no = {c["title"] for c in TITLES if not c["theirs"]}
    assert {"Ava's birthday", "Ava birthday", "Birthday: Ava", "Happy birthday Ava", "Ava's 9th birthday", "Ava's B'day"} <= yes
    assert {"Grandma Jo's birthday", "Sam Lee's birthday", "Mary Ann's birthday", "Aunt Rose birthday",
            "Ruby's birthday party", "Buy gift for Ruby's birthday", "Buy Ava birthday present",
            "Ava to Zoe's birthday party", "Ruby's half birthday", "Ava turns 9"} <= no


@pytest.mark.parametrize("words, where", [
    (birthdays.NOT_A_NAME, "BDAY_NOT"), (birthdays.PUBLIC, "BDAY_PUBLIC"), (birthdays.PUBLIC_TITLE, "BDAY_PUBLIC"),
    (birthdays.FAMILY_ALONE, "BDAY_FAMILY"), (birthdays.FAMILY_NAMED, "BDAY_FAMILY")])
def test_the_word_lists_are_the_ones_the_page_uses(words, where):
    line = next(ln for ln in BDAY_JS.splitlines() if ln.startswith(f"const {where} = "))
    assert f"(?:{words})" in line, f"birthdays.py and bday.js {where} have drifted apart"


def test_the_marks_for_someone_missed_are_the_ones_the_page_uses():
    line = next(ln for ln in BDAY_JS.splitlines() if ln.startswith("const BDAY_MISSED = "))
    in_js = re.findall(r"\\u\{?([0-9A-F]{4,5})\}?", line)
    assert in_js == birthdays.MISSED.split()
    assert birthdays.name_in("Ruby's birthday \U0001F54A") is None


def test_a_name_too_long_for_the_clock_is_nobody_and_never_hides_a_birthday():
    long = "Bartholomew Montgomery-Fitzwilliam"
    assert birthdays.name_in(f"{long}'s birthday") == ""
    assert not birthdays.is_theirs(long, f"{long}'s birthday")


def test_already_listed_reads_every_title_of_the_day():
    assert birthdays.already_listed("Ruby", ["Lunch", None, "Ruby's birthday"])
    assert not birthdays.already_listed("Ruby", [])
    assert not birthdays.already_listed("", ["Ruby's birthday"])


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
