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
