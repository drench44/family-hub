"""The year in review (yearreview.py, GET /api/year)."""
import datetime as dt
import importlib
import json
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from family_hub import db as fdb
from family_hub import rewards as rw
from family_hub import wallet
from family_hub import yearreview as yr

TODAY = dt.date(2026, 12, 21)
UTC = ZoneInfo("UTC")


@pytest.fixture
def app_mod(tmp_path, monkeypatch):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({"port": 8138, "calendars": [], "cameras": [], "panels": []}))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "hub.db"))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("CONFIG_PATH", str(cfg))
    monkeypatch.delenv("DEMO", raising=False)
    import family_hub.app as appmod
    importlib.reload(appmod)
    monkeypatch.setattr(appmod, "_today", lambda: TODAY)
    return appmod


@pytest.fixture
def conn(app_mod):
    with TestClient(app_mod.app):
        yield app_mod._db()


def _log(conn, cid, day, pid, title="Dishes", done=True, earner=None):
    with conn:
        conn.execute("INSERT INTO occurrence_log(date, chore_id, person_id, title, icon, earner)"
                     " VALUES(?,?,?,?,?,?)", (day, cid, pid, title, "x", earner))
        if done:
            conn.execute("INSERT INTO completions(chore_id, date, person_id, done_at)"
                         " VALUES(?,?,?,?)", (cid, day, pid, day + "T12:00:00+00:00"))


def _days(start, n):
    d = dt.date.fromisoformat(start)
    return [(d + dt.timedelta(days=i)).isoformat() for i in range(n)]


def _build(conn, year=2026, today=TODAY, tz=UTC, **kw):
    kw = {"settings": None, "launch": None, "laundry_on": True, **kw}
    return yr.build(conn, today, year, tz, **kw)


@pytest.mark.parametrize("day,year", [
    ("2026-12-14", None), ("2026-12-15", 2026), ("2026-12-31", 2026),
    ("2027-01-01", 2026), ("2027-01-02", 2026), ("2027-01-03", None), ("2027-07-04", None)])
def test_open_from_mid_december_through_january_2(day, year):
    assert yr.year_open(dt.date.fromisoformat(day)) == year


def test_totals_months_busiest_day_and_top_chores(conn):
    ava, milo = fdb.add_person(conn, "Ava", "#111111"), fdb.add_person(conn, "Milo", "#222222")
    for ds in _days("2026-08-30", 5):              # 2 in August, 3 in September
        _log(conn, 1, ds, ava, "Dishes")
    _log(conn, 2, "2026-09-01", ava, " dishes")    # the same chore, set up twice
    _log(conn, 3, "2026-09-01", milo, "Trash")
    _log(conn, 4, "2026-09-02", milo, "Trash", done=False)
    _log(conn, 1, "2025-12-31", ava, "Dishes")     # last year is not this year
    d = _build(conn)
    assert (d["year"], d["total"], d["since"]) == (2026, 7, 8)
    assert d["months"] == [{"m": 8, "n": 2}, {"m": 9, "n": 5}, {"m": 10, "n": 0},
                           {"m": 11, "n": 0}, {"m": 12, "n": 0}]
    assert d["busiest"] == {"day": "2026-09-01", "n": 3}
    by = {p["name"]: p for p in d["people"]}
    assert by["Ava"]["total"] == 6 and by["Ava"]["best"] == 6   # 5 and last December's
    assert [(t["title"].strip().lower(), t["n"]) for t in by["Ava"]["top"]] == [("dishes", 6)]
    assert by["Milo"]["total"] == 1
    assert d["total"] == sum(p["total"] for p in d["people"]) == sum(m["n"] for m in d["months"])


def test_people_keep_the_hub_order_not_a_ranking(conn):
    a, b = fdb.add_person(conn, "Ava", "#111111"), fdb.add_person(conn, "Milo", "#222222")
    _log(conn, 1, "2026-09-01", a)
    for ds in _days("2026-09-01", 4):
        _log(conn, 2, ds, b)
    assert [p["name"] for p in _build(conn)["people"]] == ["Ava", "Milo"]


def test_a_chore_someone_else_did_counts_for_who_did_it(conn):
    a, b = fdb.add_person(conn, "Ava", "#111111"), fdb.add_person(conn, "Milo", "#222222")
    _log(conn, 1, "2026-09-01", a, earner=b)
    assert [(p["name"], p["total"]) for p in _build(conn)["people"]] == [("Milo", 1)]


def test_best_streak_skips_days_off_and_away_and_breaks_on_a_miss(conn):
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in ("2026-09-01", "2026-09-02", "2026-09-05"):   # 3 and 4 off
        _log(conn, 1, ds, a)
    _log(conn, 1, "2026-09-06", a, done=False)
    _log(conn, 1, "2026-09-07", a)
    assert _build(conn)["people"][0]["best"] == 3
    assert yr._best_plain({"2026-09-01": {1}, "2026-09-02": {1}, "2026-09-03": {1}},
                          {"2026-09-01": {1}, "2026-09-03": {1}},
                          {"2026-09-02"}, "2026-01-01", "2026-12-31") == 2


def test_best_streak_with_the_wallet_is_the_number_on_the_card(conn, monkeypatch):
    """A shield keeps the run without adding a day, a miss ends it, and a day
    past the year never counts for it."""
    out = {"2026-12-28": rw.KEPT, "2026-12-29": rw.KEPT, "2026-12-30": rw.SAVED,
           "2026-12-31": rw.KEPT, "2027-01-01": rw.KEPT, "2027-01-02": rw.MISSED}
    monkeypatch.setattr(wallet, "person_run", lambda *a: rw.Run(0, 0, None, out))
    launch = {"day": "2026-12-28", "seeds": {"7": 10}}
    got = yr._best_wallet(conn, 7, dt.date(2027, 1, 2), {}, launch, set(),
                          "2026-01-01", "2026-12-31")
    assert got == 13


def _laundry(conn, *rows):
    with conn:
        conn.executemany("INSERT INTO laundry_log(ts, machine, prev_phase, phase, note)"
                         " VALUES(?,?,?,?,?)", [(*r, None)[:5] for r in rows])


def test_laundry_counts_each_finished_load_on_the_house_calendar(conn):
    _laundry(conn,
             ("2026-01-01T03:00:00+00:00", "dryer", "running", "done"),   # Dec 31 at home
             ("2026-01-01T03:30:00+00:00", "dryer", "done", "idle", "auto_off_hold"),
             ("2026-09-01T10:00:00+00:00", "washer", "running", "done"),
             ("2026-09-01T10:03:00+00:00", "washer", "idle", "idle", "wait_cleared_by_dryer"),
             ("2026-09-01T10:05:00+00:00", "washer", "done", "offline"),  # a blip, same load
             ("2026-09-01T10:06:00+00:00", "washer", "offline", "done"),
             ("2026-09-01T11:00:00+00:00", "washer", "done", "idle", "auto_off_hold"),
             ("2026-09-01T12:00:00+00:00", "dryer", "running", "done"))
    d = _build(conn, tz=ZoneInfo("America/New_York"))
    assert (d["washed"], d["dried"]) == (1, 1)
    off = _build(conn, laundry_on=False)
    assert (off["washed"], off["dried"], off["laundry_since"]) == (0, 0, None)


def test_laundry_counts_finishes_the_watcher_missed_or_saw_late(conn):
    _laundry(conn,
             ("2026-09-01T10:00:00+00:00", "washer", "running", "idle", "missed_finish"),
             ("2026-09-02T10:00:00+00:00", "washer", "offline", "idle", "missed_finish+offline_bridge"),
             ("2026-09-03T09:00:00+00:00", "washer", "idle", "running"),
             ("2026-09-03T10:00:00+00:00", "washer", "running", "offline"),
             ("2026-09-03T10:05:00+00:00", "washer", "offline", "done"),
             ("2026-09-04T10:00:00+00:00", "washer", "running", "idle", "cycle_exit"))  # canceled
    assert _build(conn)["washed"] == 3


def test_one_unreadable_laundry_row_costs_only_itself(conn, caplog):
    _laundry(conn, ("garbage", "washer", "running", "done"),
             ("2026-09-01T10:00:00+00:00", "washer", "running", "done"))
    assert _build(conn)["washed"] == 1
    assert "garbage" in caplog.text


def test_laundry_connected_later_than_the_chores_says_since_when(conn):
    a = fdb.add_person(conn, "Ava", "#111111")
    _log(conn, 1, "2026-01-05", a)
    _laundry(conn, ("2026-11-03T10:00:00+00:00", "washer", "running", "done"))
    d = _build(conn)
    assert (d["since"], d["laundry_since"]) == (None, 11)
    _log(conn, 1, "2026-02-05", a)
    with conn:
        conn.execute("DELETE FROM completions WHERE date < '2026-11-01'")
    _log(conn, 1, "2026-11-01", a)
    assert _build(conn)["laundry_since"] is None


def test_a_streak_that_came_in_from_last_year_keeps_its_days(conn):
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2025-12-20", 20):      # 12 in December, 8 in January
        _log(conn, 1, ds, a)
    d = _build(conn)["people"][0]
    assert (d["total"], d["best"]) == (8, 20)
    with conn:
        conn.execute("DELETE FROM completions WHERE date = '2026-01-01'")
    assert _build(conn)["people"][0]["best"] == 7, "last year's own best is not this year's"


def test_someone_taken_off_the_hub_stays_in_the_total_without_a_page(conn):
    a, b = fdb.add_person(conn, "Ava", "#111111"), fdb.add_person(conn, "Milo", "#222222")
    _log(conn, 1, "2026-09-01", a)
    _log(conn, 2, "2026-09-01", b)
    fdb.update_person(conn, b, active=0)
    d = _build(conn)
    assert d["total"] == 2 and [p["name"] for p in d["people"]] == ["Ava"]


def test_an_unreadable_streak_leaves_out_only_that_line(conn, monkeypatch, caplog):
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2026-09-01", 3):
        _log(conn, 1, ds, a)

    def boom(*x):
        raise ValueError("bad map")
    monkeypatch.setattr(wallet, "person_run", boom)
    p = _build(conn, launch={"day": "2026-09-01", "seeds": {}})["people"][0]
    assert (p["total"], p["best"]) == (3, 0)
    assert "streak unreadable" in caplog.text


def test_the_hub_offers_it_only_in_season_with_history_and_the_switch_on(app_mod, conn, monkeypatch):
    client = TestClient(app_mod.app)
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2026-09-01", yr.MIN_CHORES - 1):
        _log(conn, 1, ds, a)
    assert "year" not in client.get("/api/hub").json()
    assert client.get("/api/year").status_code == 404
    _log(conn, 1, "2026-10-20", a)
    assert client.get("/api/hub").json()["year"] == 2026
    got = client.get("/api/year").json()
    assert got["total"] == yr.MIN_CHORES and got["people"][0]["name"] == "Ava"
    fdb.set_integration_enabled(conn, "year_review", False)
    assert "year" not in client.get("/api/hub").json()
    assert client.get("/api/year").status_code == 404
    fdb.set_integration_enabled(conn, "year_review", True)
    fdb.set_integration_enabled(conn, "chores", False)
    assert "year" not in client.get("/api/hub").json()
    assert client.get("/api/year").status_code == 404
    fdb.set_integration_enabled(conn, "chores", True)
    monkeypatch.setattr(app_mod, "_today", lambda: dt.date(2027, 1, 3))
    assert "year" not in client.get("/api/hub").json()


def test_with_the_wallet_on_the_route_uses_its_streak(app_mod, conn, monkeypatch):
    client = TestClient(app_mod.app)
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2026-09-01", 30):
        _log(conn, 1, ds, a)
    with conn:
        conn.executemany("INSERT INTO served_days(date) VALUES(?)",
                         [(ds,) for ds in _days("2026-09-10", 21)])
    fdb.kv_set(conn, wallet.LAUNCH_KEY, {"day": "2026-09-10", "seeds": {str(a): 40}})
    monkeypatch.setattr(app_mod, "rewards_active", lambda c: True)
    assert client.get("/api/year").json()["people"][0]["best"] == 61
    monkeypatch.setattr(app_mod, "rewards_active", lambda c: False)
    assert client.get("/api/year").json()["people"][0]["best"] == 30


def test_a_failure_hides_the_button_and_never_the_wall(app_mod, conn, monkeypatch, caplog):
    def boom(*a):
        raise RuntimeError("no")
    monkeypatch.setattr(yr, "enough", boom)
    r = TestClient(app_mod.app).get("/api/hub")
    assert r.status_code == 200 and "year" not in r.json()
    assert "year in review" in caplog.text


@pytest.mark.parametrize("ender", [rw.MISSED, rw.GIVEN_BACK])
def test_a_wallet_run_that_ended_last_year_is_not_this_years_best(conn, monkeypatch, ender):
    out = {"2025-12-01": rw.KEPT, "2025-12-02": ender, "2026-01-01": rw.KEPT,
           "2026-01-02": rw.KEPT, "2026-01-03": ender, "2026-01-04": rw.KEPT}
    monkeypatch.setattr(wallet, "person_run", lambda *a: rw.Run(0, 0, None, out))
    got = yr._best_wallet(conn, 7, TODAY, {}, {"day": "2025-12-01", "seeds": {"7": 80}},
                          set(), "2026-01-01", "2026-12-31")
    assert got == 2


def test_streaks_inside_the_pages_honor_away_days_and_the_wallet_start(conn, monkeypatch):
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2026-09-01", 9):
        _log(conn, 1, ds, a, done=ds != "2026-09-04")
    monkeypatch.setattr(yr.fdb, "away_map", lambda *x: {a: {"dates": {"2026-09-04"}}})
    assert _build(conn)["people"][0]["best"] == 8
    seen = {}

    def run(conn, pid, today, settings, launch, away):
        seen["away"] = away
        return rw.Run(0, 0, None, {"2026-09-06": rw.KEPT, "2026-09-07": rw.MISSED})
    monkeypatch.setattr(wallet, "person_run", run)
    # to launch day the card counted chore days (5 here); after it, the wallet's word
    got = _build(conn, launch={"day": "2026-09-06", "seeds": {}})["people"][0]["best"]
    assert got == 5 and seen["away"] == {"2026-09-04"}


def test_top_three_chores_most_done_first_with_a_name_from_the_chore_when_the_log_has_none(conn):
    a = fdb.add_person(conn, "Ava", "#111111")
    for cid, (title, n) in enumerate([("Dishes", 2), ("Trash", 4), ("Mail", 1), ("Beds", 3)], 1):
        for ds in _days("2026-09-01", n):
            _log(conn, cid, ds, a, title)
    top = _build(conn)["people"][0]["top"]
    assert [(t["title"], t["n"]) for t in top] == [("Trash", 4), ("Beds", 3), ("Dishes", 2)]
    with conn:
        conn.execute("INSERT INTO chores(id, title, icon, schedule_kind, assign_kind, rotation_epoch)"
                     " VALUES(9, 'Old job', 'x', 'daily', 'fixed', '2026-01-01')")
        conn.executemany("INSERT INTO completions(chore_id, date, person_id, done_at)"
                         " VALUES(9,?,?,'')", [(ds, a) for ds in _days("2026-08-12", 6)])
    assert _build(conn)["people"][0]["top"][0] == {"title": "Old job", "icon": "x", "n": 6}


def test_new_years_day_still_looks_back_on_the_year_that_ended(app_mod, conn, monkeypatch):
    client = TestClient(app_mod.app)
    a = fdb.add_person(conn, "Ava", "#111111")
    for ds in _days("2026-12-01", 32):          # 31 in December, one on January 1
        _log(conn, 1, ds, a)
    monkeypatch.setattr(app_mod, "_today", lambda: dt.date(2027, 1, 1))
    assert client.get("/api/hub").json()["year"] == 2026
    d = client.get("/api/year").json()
    assert (d["year"], d["total"], d["people"][0]["best"]) == (2026, 31, 31)
    assert d["months"] == [{"m": 12, "n": 31}]
