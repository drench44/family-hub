"""DEMO=1 sample-wall tests.

Reloads the app with DEMO=1 against a temp DB + a demo config (weather/climate
panels present so the native cards have a slot) and proves the wall comes up
fully populated with the fake family, and that an unset DEMO seeds nothing.
"""
import datetime as dt
import importlib
import json

import pytest
from fastapi.testclient import TestClient

from family_hub import chores as chlogic
from family_hub import db
from family_hub import demo
from family_hub.config import Config


def _write_cfg(tmp_path):
    p = tmp_path / "config.json"
    p.write_text(json.dumps({
        "port": 8138,
        "calendars": [{"id": "demo-home", "label": "Home", "color": "#5BC9F0"}],
        "cameras": [],
        "panels": [
            {"id": "weather", "label": "Weather", "url": "http://localhost/",
             "vw": 1024, "vh": 600, "full": "fit"},
            {"id": "climate", "label": "House Climate", "url": "http://localhost/",
             "vw": 1024, "vh": 600, "full": "fit"},
        ],
    }))
    return str(p)


@pytest.fixture
def demo_app(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "hub.db"))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("DEMO", "1")
    monkeypatch.setenv("CONFIG_PATH", _write_cfg(tmp_path))
    import family_hub.app as appmod
    importlib.reload(appmod)
    return appmod


@pytest.fixture
def demo_client(demo_app):
    with TestClient(demo_app.app) as c:
        yield c


def test_demo_hub_seeds_the_sample_family(demo_client):
    hub = demo_client.get("/api/hub").json()
    names = [row["person"]["name"] for row in hub["people"]]
    assert names == ["Ava", "Milo", "Ruby"], names
    milo = next(r for r in hub["people"] if r["person"]["name"] == "Milo")
    # Ava has her four chores today, three of them done (Brush the dog not),
    # plus a fifth row: Milo's daily "Feed the fish", which she's covering
    # since he's seeded away (see test_demo_seeds_an_away_person_with_backup).
    ava = next(r for r in hub["people"] if r["person"]["name"] == "Ava")
    titles = {c["title"] for c in ava["chores"]}
    assert {"Laundry", "Clean rabbit cage", "Workout", "Brush the dog",
            "Feed the fish"} <= titles
    assert ava["done_count"] == 3 and ava["total"] == 5
    # her plain streak broke yesterday; the wallet run (a shield saved it) goes on
    assert ava["reward"]["streak"] >= 1 and len(ava["week"]) == 7
    covering = next(c for c in ava["chores"] if c["title"] == "Feed the fish")
    assert covering["covering_for"] == milo["person"]["id"]
    # Milo's own two chores are scheduled off today AND he's away, so his card
    # shows the away badge (never his own chore rows) regardless.
    assert milo["chores"] == []
    assert milo["away"] is True


def test_demo_hub_has_calendar_and_todos(demo_client):
    hub = demo_client.get("/api/hub").json()
    assert hub["calendar"]["status"]["ok"] is True
    titles = {e["title"] for e in hub["calendar"]["events"]}
    assert "Guitar lesson" in titles
    # events carry the seeded rail color from calendar_colors
    guitar = next(e for e in hub["calendar"]["events"] if e["title"] == "Guitar lesson")
    assert guitar["color"] == "#5BC9F0"
    todos = hub["todos"]
    assert [t["title"] for t in todos["now"]] and len(todos["later"]) == 5
    assert hub["todos_ok"] is True


def test_demo_coverage_record_itself_does_not_over_claim(demo_app):
    """Assert the RECORD, not just the window. /api/calendar reports
    min(fetch, config, coverage), so a seeded record reaching years past config
    is clamped on the way out and stays invisible through the endpoint - a
    mutation widening it by 10,000 days passed every API-level assertion. The
    record is the thing that must not claim days nothing fetched, so read it."""
    cov = demo_app.fdb.kv_get(demo_app._db(), "calendar_covered")
    assert cov is not None, "DEMO never syncs; without this record every day hatches"
    today = demo_app._today()
    assert cov["to"] == (today + dt.timedelta(days=Config.calendar_window_days)).isoformat()
    assert cov["from"] == (today - dt.timedelta(days=Config.calendar_past_days)).isoformat()


def test_demo_reopen_restamps_a_missing_coverage_record(demo_app):
    """A persisted demo volume seeded by a build predating this record has demo
    rows but no calendar_covered. Gating the stamp on the fresh-seed path left
    that db inverted forever: every day hatched "not synced" with status.ok true,
    so no banner explained it. Reopening must re-stamp. (is_unseeded means "empty
    db", which is why it is the wrong gate for this.)"""
    conn = demo_app._db()
    demo_app.fdb.kv_set(conn, "calendar_covered", None)   # the upgraded-volume state
    assert demo_app.fdb.kv_get(conn, "calendar_covered") is None

    demo_app._ensure_demo_seed(conn)                      # what the next open does

    cov = demo_app.fdb.kv_get(conn, "calendar_covered")
    assert cov is not None, "an already-seeded demo db must be re-stamped"
    assert cov["from"] < cov["to"], "an inverted window hatches the whole wall"
    today = demo_app._today()
    assert cov["to"] == (today + dt.timedelta(days=Config.calendar_window_days)).isoformat(), \
        "re-stamped against TODAY, so the span cannot rot as the volume ages"


def test_demo_calendar_window_matches_the_demo_config_exactly(demo_client):
    """Vouching is not licence to over-claim: the seeded record must span the
    demo's OWN configured window, no wider. A demo record reaching further than
    config would be the same confident lie on the wall used for the README
    screenshot and every visual gate."""
    today = dt.date.fromisoformat(demo_client.get("/api/hub").json()["date"])
    # Ask /api/calendar, not /api/hub: the hub payload deliberately fetches a
    # narrow home-feed range, and the window is min(fetch, config, coverage), so
    # that fetch legitimately narrows it. The full fetch is what exposes whether
    # the seeded coverage record itself over-claims.
    win = demo_client.get("/api/calendar").json()["window"]
    # The demo fixture's config sets no calendar keys, so the dataclass defaults
    # apply and the seeded record must span exactly those - no wider.
    assert win["to"] == (today + dt.timedelta(days=Config.calendar_window_days)).isoformat()
    assert win["from"] == (today - dt.timedelta(days=Config.calendar_past_days)).isoformat()


def test_demo_calendar_window_vouches_for_the_demo_days(demo_client):
    """DEMO never runs a sync, so with no seeded coverage record the window comes
    back INVERTED and every empty day on the demo wall hatches "not synced" —
    while status.ok stays true, so nothing explains it. That wall is the README
    screenshot and every visual gate, so pin it."""
    hub = demo_client.get("/api/hub").json()
    win = hub["calendar"]["window"]
    assert win["from"] < win["to"], "an inverted window hatches every day"
    assert win["from"] <= hub["date"] <= win["to"], "today must be vouched for"


def test_demo_links_are_placeholder_cameras(demo_client):
    links = demo_client.get("/api/hub").json()["links"]
    cams = links["cameras"]
    assert [c["label"] for c in cams] == ["Driveway", "Back Yard"]
    assert all(c["demo"] is True for c in cams)
    assert all("tile" not in c for c in cams)   # no go2rtc URLs in demo


def test_demo_camera_page_is_a_four_tile_grid(demo_client):
    """The Cameras-tab 2x2 grid renders four placeholder cameras in DEMO so a
    screenshot shows a full grid; all four are placeholders with no go2rtc URLs."""
    grid = demo_client.get("/api/hub").json()["links"]["camera_page"]
    assert [c["label"] for c in grid] == ["Driveway", "Front Walk", "Back Yard", "Side Gate"]
    assert all(c["demo"] is True and "tile" not in c for c in grid)


def test_demo_climate_shows_both_arrows_and_both_kinds_of_none(demo_client):
    """The README picture and every visual check read this: one room a degree
    or more up, one down, one steady, one with no history."""
    rooms = demo_client.get("/api/tiles/climate").json()["rooms"]
    trends = [r["trend_f"] for r in rooms]
    assert any(t is not None and t >= 1 for t in trends)
    assert any(t is not None and t <= -1 for t in trends)
    assert any(t is not None and abs(t) < 1 for t in trends)
    assert any(t is None for t in trends)
    assert all(set(r) == {"name", "channel", "temp_f", "humidity", "stale", "trend_f"} for r in rooms)


def test_demo_weather_and_climate_tiles_are_canned(demo_client):
    wj = demo_client.get("/api/tiles/weather").json()
    assert wj["available"] is True and wj["temp"] == 74.8 and wj["uv"] == 6
    assert wj["spark"] and wj["spark_now"] == 8
    # the 5-day strip's demo data rides along too (a demo-side rename/drop would
    # silently render a strip-less card in docs/hub.png — same trap as the sky
    # fields below)
    assert len(wj["forecast"]) == 5
    assert wj["forecast"][0] == {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & sunny", "pp": 5}
    # the chart's rain bars are placed by time, so the demo's hours must start
    # with the hour in progress or the demo card would draw none
    # (read the clock on both sides of nothing: the request was made a moment
    # ago, so if the hour turned since, the first bar's hour has just ended)
    import time
    ends = [e[0] for e in wj["rain"]]
    assert -60 < ends[0] - time.time() <= 3600 and ends == sorted(ends)
    assert ends[0] % 3600 == 0, "each entry is the END of a clock hour"
    assert all(b - a == 3600 for a, b in zip(ends, ends[1:]))
    assert max(e[1] for e in wj["rain"]) >= 30, "the demo chart should show some rain bars"
    assert wj["wind_dir"] == "NW" and wj["wind_gust"] is None and wj["alert"] is None
    # sky-scene fields ride along (a demo-side rename would silently render
    # the fallback full moon / fixed phase boundaries in demo screenshots)
    assert wj["sunrise"] == "06:15" and wj["sunset"] == "20:15"
    assert wj["moon_phase"] == "Waxing Gibbous" and wj["moon_illum"] == 68
    cj = demo_client.get("/api/tiles/climate").json()
    assert cj["available"] is True
    assert [r["name"] for r in cj["rooms"]] == \
        ["Upstairs", "Downstairs", "Garage", "Crawl Space"]


def test_demo_seed_is_idempotent_across_reopen(demo_app):
    """Re-opening the connection must not double-seed (guarded on no people)."""
    with TestClient(demo_app.app) as c:
        first = len(c.get("/api/hub").json()["people"])
    demo_app._db_initialized = False   # force the one-time seed to re-run
    with TestClient(demo_app.app) as c:
        second = len(c.get("/api/hub").json()["people"])
    assert first == 3 and second == 3


def test_demo_seed_skips_when_any_seeded_table_nonempty(demo_app, tmp_path):
    """Regression for issue #36: a real db that is people-less but holds todos or
    events must NOT be seeded or wiped by DEMO mode (the old guard checked only
    people)."""
    from family_hub import db as fdb, demo as fdemo
    c = fdb.connect(str(tmp_path / "real.db"))
    fdb.ensure_schema(c)
    fdb.add_todo(c, "Real user todo", "now")
    fdb.replace_events(c, [{"id": "real", "calendar_id": "real-cal",
                            "title": "Real event", "start_ts": "2026-08-20",
                            "end_ts": "2026-08-21", "all_day": 1}])
    assert fdemo.is_unseeded(c) is False
    demo_app._ensure_demo_seed(c)   # must be a no-op, not a wipe
    assert [t["title"] for t in fdb.list_todos(c)] == ["Real user todo"]
    assert fdb.list_events(c)[0]["title"] == "Real event"
    assert fdb.list_people(c) == []   # nothing seeded over the real data
    c.close()


def test_no_demo_env_seeds_nothing(tmp_path, monkeypatch):
    """The whole feature is gated: with DEMO unset the db stays empty."""
    monkeypatch.setenv("DB_PATH", str(tmp_path / "hub.db"))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.delenv("DEMO", raising=False)
    monkeypatch.setenv("CONFIG_PATH", _write_cfg(tmp_path))
    import family_hub.app as appmod
    importlib.reload(appmod)
    with TestClient(appmod.app) as c:
        hub = c.get("/api/hub").json()
        # the weather/climate demo payloads are gated too: with DEMO unset and no
        # real feed configured, the tiles report unavailable, never the canned
        # 74.8 / Upstairs demo values leaking into a real deployment.
        wj = c.get("/api/tiles/weather").json()
        cj = c.get("/api/tiles/climate").json()
    assert hub["people"] == [] and hub["links"]["cameras"] == []
    assert wj.get("temp") != 74.8 and wj.get("available") is not True
    assert cj.get("available") is not True


def test_demo_integrations_list_includes_cameras_weather_climate(demo_client):
    """DEMO serves placeholder cameras and canned weather/climate (see
    test_demo_links_are_placeholder_cameras and
    test_demo_weather_and_climate_tiles_are_canned) even though the demo config
    leaves go2rtc_base/weather_base/climate_base unset (_write_cfg above sets
    none of them). The registry must reflect that reality: /api/hub's
    integrations list needs cameras/weather/climate present and enabled, or the
    layout engine and tab bar (which key off this list) hide the demo's own
    columns/tabs."""
    ids = {i["id"]: i for i in demo_client.get("/api/hub").json()["integrations"]}
    for iid in ("cameras", "weather", "climate"):
        assert iid in ids, f"{iid} missing from demo /api/hub integrations"
        assert ids[iid]["enabled"] is True, f"{iid} not enabled in demo"


def test_demo_calendar_dates_are_relative_to_today(demo_client):
    """The demo must always look current: events are dated off today, not a
    hardcoded/stale date that would fall out of the calendar window over time."""
    hub = demo_client.get("/api/hub").json()
    today = dt.date.fromisoformat(hub["date"])
    guitar = next(e for e in hub["calendar"]["events"] if e["title"] == "Guitar lesson")
    assert guitar["start_ts"][:10] == (today + dt.timedelta(days=3)).isoformat()


def test_demo_does_not_stamp_coverage_into_a_real_db(tmp_path, monkeypatch):
    """The demo's coverage seed sits BELOW the empty-db guard, with the rest of
    the seeding. DEMO=1 pointed at a real family's db — which README tells compose
    users to do, on a service using the real volume — must not stamp a
    config-derived coverage record there: nothing fetched those days, and the
    record would outlive switching DEMO back off."""
    from fastapi.testclient import TestClient
    import family_hub.db as fdb

    db = tmp_path / "hub.db"
    monkeypatch.setenv("DB_PATH", str(db))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("CONFIG_PATH", _write_cfg(tmp_path))
    conn = fdb.connect(str(db))
    fdb.ensure_schema(conn)
    fdb.add_person(conn, "RealKid", "#123456")     # a real db, not an empty one
    conn.close()

    monkeypatch.setenv("DEMO", "1")
    import family_hub.app as appmod
    importlib.reload(appmod)
    with TestClient(appmod.app) as c:
        c.get("/api/hub")

    conn = fdb.connect(str(db))
    try:
        assert fdb.kv_get(conn, "calendar_covered") is None, \
            "a real db must never be handed coverage that nothing fetched"
    finally:
        conn.close()


def test_demo_never_clobbers_an_existing_real_db(tmp_path, monkeypatch):
    """DEMO=1 accidentally pointed at a real family's db must not seed into it
    or wipe it: the empty-db guard protects the real people already there."""
    db = tmp_path / "hub.db"
    monkeypatch.setenv("DB_PATH", str(db))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("CONFIG_PATH", _write_cfg(tmp_path))
    # pre-populate one real person straight into the db
    import family_hub.db as fdb
    conn = fdb.connect(str(db))
    fdb.ensure_schema(conn)
    fdb.add_person(conn, "RealKid", "#123456")
    conn.close()
    # now open the SAME db under DEMO=1
    monkeypatch.setenv("DEMO", "1")
    import family_hub.app as appmod
    importlib.reload(appmod)
    with TestClient(appmod.app) as c:
        names = [r["person"]["name"] for r in c.get("/api/hub").json()["people"]]
    assert names == ["RealKid"]   # untouched; no Ava/Milo/Ruby seeded in


def test_partial_demo_seed_is_wiped_so_the_next_open_retries(tmp_path, monkeypatch):
    """A seed that raises partway must leave the db EMPTY (not half-populated),
    so the empty-db guard fires again and the next open re-seeds cleanly."""
    monkeypatch.setenv("DB_PATH", str(tmp_path / "hub.db"))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("DEMO", "1")
    monkeypatch.setenv("CONFIG_PATH", _write_cfg(tmp_path))
    import family_hub.app as appmod
    importlib.reload(appmod)
    import family_hub.db as fdb

    def flaky_seed(conn, today):
        fdb.add_person(conn, "Ava", "#E86A9E")   # commits a partial row, then dies
        raise RuntimeError("boom")
    monkeypatch.setattr(appmod.fdemo, "seed_demo", flaky_seed)

    # first open: the seed fails, so the request 500s...
    with TestClient(appmod.app, raise_server_exceptions=False) as c:
        assert c.get("/api/hub").status_code == 500
    # ...but the half-written person was wiped back out, leaving an empty db.
    probe = fdb.connect(str(tmp_path / "hub.db"))
    assert probe.execute("SELECT COUNT(*) FROM people").fetchone()[0] == 0
    probe.close()


def test_demo_seeds_an_away_person_with_backup(tmp_path):
    """Task 8: the DEMO seed marks one demo person away with a real backup, so
    the away card and 'covering for' tag are visible with no real data."""
    c = db.connect(str(tmp_path / "t.db"))
    db.ensure_schema(c)
    demo.seed_demo(c, dt.date(2026, 8, 17))
    periods = db.list_away_periods(c)
    assert periods, "demo should seed at least one away period"
    assert any(p["backup_person_id"] is not None for p in periods)
    c.close()


@pytest.mark.parametrize("offset", range(14))
def test_demo_dishes_are_rubys_this_week_on_any_date(tmp_path, offset):
    """The weekly Dishes turn is Ruby's on whatever day the demo is seeded.
    A fixed rotation order handed it to Ava every other week, so her card
    (and test_demo_hub_seeds_the_sample_family) flipped between five and six
    chores depending on the date CI ran. Two weeks of start dates cover both
    week parities and every weekday."""
    today = dt.date(2026, 10, 26) + dt.timedelta(days=offset)
    c = db.connect(str(tmp_path / "t.db"))
    db.ensure_schema(c)
    demo.seed_demo(c, today)
    ruby = next(p["id"] for p in db.list_people(c) if p["name"] == "Ruby")
    dishes = next(ch for ch in db.list_chores(c) if ch["title"] == "Dishes")
    assert chlogic.assignee_id(dishes, today) == ruby
    c.close()


def test_demo_away_state_is_coherent_for_today(tmp_path):
    """Row-count-of-away_periods is not enough: prove the seed is actually
    coherent by resolving today's live plan (the same call app.py's
    _people_day makes for d == today) and checking the away person has no rows
    of their own while the backup carries a row tagged covering_for back to
    them."""
    c = db.connect(str(tmp_path / "t.db"))
    db.ensure_schema(c)
    today = dt.date(2026, 8, 17)
    demo.seed_demo(c, today)

    people = db.list_people(c)
    by_name = {p["name"]: p["id"] for p in people}
    milo_id, ava_id = by_name["Milo"], by_name["Ava"]

    periods = db.list_away_periods(c)
    away_period = next(p for p in periods if p["person_id"] == milo_id)
    assert away_period["backup_person_id"] == ava_id
    # a dated trip still running today: the banner's "Away until" state
    assert away_period["start_date"] < today.isoformat() <= away_period["end_date"]

    today_str = today.isoformat()
    amap = db.away_map(c, today_str, today_str)
    # via the shared helper, exactly as app._away_view and the mirror do -- an
    # inline reshape here could pass while the real render diverged
    away_view = chlogic.away_view_on(amap, today_str)
    assert away_view["ids"] == {milo_id}
    rows = chlogic.plan_rows(db.list_chores(c), people, today, away_view)

    milo_rows = [r for r in rows if r["person_id"] == milo_id]
    assert milo_rows == [], "away person must have no own rows on an away day"
    covering = [r for r in rows if r["covering_for"] == milo_id]
    assert covering, "the backup must carry at least one covering row"
    assert all(r["person_id"] == ava_id for r in covering)
    c.close()


def test_demo_laundry_tile_is_canned_and_live_shaped(demo_client):
    """DEMO serves a canned laundry tile with no HA hit: the washer mid-cycle
    (finishing in the future) and the dryer freshly done — both signature
    card states for a screenshot. The integration is also forced available so
    the panel and settings row show."""
    import datetime as dt
    t = demo_client.get("/api/tiles/laundry").json()
    assert t["available"] is True
    w, d = t["machines"]
    assert (w["id"], w["kind"], w["phase"]) == ("washer", "washer", "running")
    assert dt.datetime.fromisoformat(w["finishes_at"]) \
        > dt.datetime.now(dt.timezone.utc)
    assert (d["id"], d["kind"], d["phase"]) == ("dryer", "dryer", "done")
    assert d["last_done"] == d["status_since"]
    # every key the live tile carries, so the demo can't drift from it
    for m in (w, d):
        assert {"total_min", "starts_at", "error"} <= set(m), m
    assert w["total_min"] > 0     # the demo ring shows real progress
    ids = {i["id"]: i for i in
           demo_client.get("/api/hub").json()["integrations"]}
    assert "laundry" in ids and ids["laundry"]["enabled"] is True


def test_demo_fleet_tile_is_canned_and_live_shaped(demo_client):
    """DEMO serves a canned fleet rollup with no fleet console hit: a fully
    healthy fleet plus a printer mid-print, both signature card states
    for a screenshot. The integration is also forced available so the wall
    card and settings row show even though no ``fleet`` config block exists."""
    t = demo_client.get("/api/tiles/fleet").json()
    assert t["available"] is True
    assert set(t["fleet"]) == {"health", "hostsUp", "hostsTotal", "worstProblem",
                               "alerts", "cpuPercent", "memPercent",
                               "storageUsedBytes", "storageTotalBytes",
                               "hottestTempF"}
    assert set(t["internet"]) == {"up", "downMbps", "upMbps"}
    assert set(t["printer"]) == {"health", "state", "job", "progressPercent",
                                  "remainingMinutes", "nozzleF", "bedF", "online",
                                  "nozzleTargetF", "bedTargetF", "chamberF",
                                  "layerCurrent", "layerTotal", "speed", "stage",
                                  "errorCode", "ams"}
    assert t["fleet"]["health"] == "ok"
    assert t["fleet"]["hostsUp"] == t["fleet"]["hostsTotal"] == 3
    assert t["fleet"]["worstProblem"] is None
    # the enriched vitals are present and live-shaped (finite, not fabricated)
    assert 0 <= t["fleet"]["cpuPercent"] <= 100
    assert 0 <= t["fleet"]["memPercent"] <= 100
    assert t["fleet"]["storageUsedBytes"] < t["fleet"]["storageTotalBytes"]
    assert t["fleet"]["hottestTempF"] > 0
    assert t["internet"]["up"] is True
    assert t["internet"]["downMbps"] > 0 and t["internet"]["upMbps"] > 0
    # the console's raw Bambu state word, as the live rollup sends it
    assert t["printer"]["state"] == "RUNNING"
    # the printer card's showpiece: AMS spools in real colors, one feeding
    ams = t["printer"]["ams"]
    assert len(ams) == 2 and all(len(u["trays"]) == 4 for u in ams)
    trays = [tr for u in ams for tr in u["trays"]]
    assert sum(tr["active"] for tr in trays) == 1
    assert any(not tr["loaded"] for tr in trays)
    assert all(tr["color"].startswith("#") for tr in trays if tr["loaded"])
    assert 0 < t["printer"]["layerCurrent"] < t["printer"]["layerTotal"]
    assert 0 < t["printer"]["progressPercent"] < 100
    assert t["printer"]["online"] is True
    ids = {i["id"]: i for i in
           demo_client.get("/api/hub").json()["integrations"]}
    assert "fleet" in ids and ids["fleet"]["enabled"] is True
    assert "printer" in ids and ids["printer"]["enabled"] is True


def test_demo_laundry_log_is_canned_and_live_shaped(demo_client):
    """DEMO serves a canned cycle log matching the live endpoint's row shape
    (both signature rows: an observed finish and a missed_finish), no DB.
    The expected keys come from a REAL row, not a hardcoded copy — so a
    live-schema change that forgets the demo fails here in either
    direction."""
    from family_hub import db as fdb
    c = fdb.connect(":memory:")
    fdb.ensure_schema(c)
    fdb.laundry_log_add(c, "washer", "running", "done", "end", None, None)
    real_keys = set(fdb.laundry_log_recent(c)[0])
    c.close()
    entries = demo_client.get("/api/laundry/log").json()["entries"]
    assert entries, "demo cycle log must not be empty"
    assert all(set(e) == real_keys for e in entries)
    notes = {e["note"] for e in entries}
    assert None in notes and "missed_finish" in notes


def test_demo_multi_day_events_are_all_day_with_exclusive_ends(demo_client):
    """The README screenshot's spanning bars come from these; an inclusive
    end or a time suffix would silently shorten a bar or turn it timed."""
    hub = demo_client.get("/api/hub").json()
    today = dt.date.fromisoformat(hub["date"])
    by = {e["title"]: e for e in hub["calendar"]["events"]}
    want = {
        "State fair": (2, 8),
        "Grandma visiting": (3, 6),
        "Aunt Jo's birthday": (1, 2),
    }
    for title, (s, e) in want.items():
        ev = by[title]
        assert ev["all_day"] == 1, title
        assert ev["start_ts"] == (today + dt.timedelta(days=s)).isoformat(), title
        assert ev["end_ts"] == (today + dt.timedelta(days=e)).isoformat(), title
    # the fair and the visit overlap so the month view stacks them in lanes
    assert by["Grandma visiting"]["start_ts"] < by["State fair"]["end_ts"]


def test_demo_refresh_button_sync_is_a_noop(demo_client, demo_app, monkeypatch):
    """The wall's refresh button asks for a sync before it reloads. In DEMO the
    canned calendar must never be replaced by a real sync."""
    ran = []
    monkeypatch.setattr(demo_app, "sync_once", lambda *a, **k: ran.append(1) or {"ok": True})
    r = demo_client.post("/api/calendar/sync")
    assert r.status_code == 200
    assert r.json() == {"synced": False, "reason": "demo"}
    assert ran == []


def test_demo_payload_has_rewards(demo_client):
    """The demo wall shows the chore wallet on: a child part way to the
    $100 whose shield saved yesterday (so the card asks to keep it or give
    it back), one who reached 100 yesterday and is paid today, a personal
    goal, and an away child whose streak is paused."""
    hub = demo_client.get("/api/hub").json()
    by = {p["person"]["name"]: p for p in hub["people"]}
    ava, ruby, milo = by["Ava"]["reward"], by["Ruby"]["reward"], by["Milo"]["reward"]
    assert ava["streak"] == 46 and ava["goal"] == 100 and ava["wallet_cents"] > 0
    assert ava["outcomes7"][-2] == "saved" and ava["shields"] == 0
    assert ava["shield_offer"]["state"] == "saved" and ava["shield_offer"]["streak"] == 46
    assert ruby["shield_offer"] is None and milo["shield_offer"] is None
    workout = next(c for c in by["Ava"]["chores"] if c["title"] == "Workout")
    assert workout["kind"] == "personal" and workout["cents"] == 0
    assert ruby["streak"] == 100 and ruby["bonus_today_cents"] == 10000
    assert ruby["moment"]["at"] == 100 and ruby["moment"]["gold"] is True
    assert ava["moment"] is None
    # an old streak's badge stays on a card whose streak is 46 today
    assert ava["badges"] == ruby["badges"] == [{"at": 100, "times": 1}]
    assert milo["badges"] == []
    assert milo["streak"] == 12
    # every PIN action works in the demo with the documented demo PIN
    assert demo_client.post("/api/rewards/pin/check",
                            headers={"X-Parent-Pin": "1234"}).status_code == 204


def test_clear_demo_also_clears_the_wallet(demo_app, demo_client):
    c = demo_app._db()
    assert db.kv_get(c, "rewards.free_shield")        # the demo gave them
    ava = next(p for p in demo_client.get("/api/hub").json()["people"]
               if p["person"]["name"] == "Ava")
    day = ava["reward"]["shield_offer"]["day"]
    assert demo_client.post(f"/api/rewards/shield/{ava['person']['id']}",
                            json={"day": day, "choice": "give_back"}).status_code == 200
    assert db.kv_get(c, "rewards.shield_choice")       # a tap on the demo wall
    demo.clear_demo(c)
    assert db.kv_get(c, "rewards.launch") is None
    assert db.kv_get(c, "rewards.free_shield") is None
    assert db.kv_get(c, "rewards.shield_choice") is None
    assert db.kv_get(c, "rewards.badges") is None
    assert db.kv_get(c, "rewards.pin") is None
    assert db.ledger_for(c) == []
    assert demo.is_unseeded(c)


def test_demo_cameras_show_a_still_photo(demo_client):
    """Demo cameras show a realistic still instead of a gradient (owner,
    2026-11-26), so the README screenshot looks like a real wall. Every
    still exists, is credited, and is styled."""
    import pathlib
    import re
    links = demo_client.get("/api/hub").json()["links"]
    static = pathlib.Path(__file__).resolve().parents[1] / "src/family_hub/web/static"
    credits = (static / "demo-cams" / "CREDITS.md").read_text()
    css = (static / "styles.css").read_text()
    stills = {c["label"]: c["still"] for c in links["cameras"] + links["camera_page"]}
    assert stills == {"Back Yard": "back-yard", "Driveway": "driveway",
                      "Front Walk": "front-walk", "Side Gate": "side-gate"}
    # the front-door still (a camera looking out from inside the door) was
    # retired at the owner's word: "It looks weird having a camera inside the
    # front door." No file, credit or style for it may linger.
    assert not (static / "demo-cams" / "front-door.webp").exists()
    assert "front-door" not in credits and "front-door" not in css
    for still in stills.values():
        assert re.fullmatch(r"[a-z0-9-]+", still)
        assert (static / "demo-cams" / f"{still}.webp").is_file()
        assert f"`{still}.webp`" in credits
        assert f'.cam-demo-photo[data-still="{still}"]' in css


@pytest.mark.parametrize("day,year", [("2027-04-02", 2026), ("2026-12-21", 2026)])
def test_demo_year_in_review_is_open_any_day_and_adds_up(demo_app, demo_client, monkeypatch, day, year):
    monkeypatch.setattr(demo_app, "_today", lambda: dt.date.fromisoformat(day))
    d = demo_client.get("/api/year").json()
    assert demo_client.get("/api/hub").json()["year"] == d["year"] == year
    assert d["total"] == sum(p["total"] for p in d["people"]) == sum(m["n"] for m in d["months"])
    assert [(p["name"], p["color"]) for p in d["people"]] == list(demo._PEOPLE)


# ---- birthdays on the calendar ----------------------------------------------

def test_demo_shows_a_family_birthday_on_the_calendar(demo_client):
    """The demo is the reference rendering: one person has a birthday set a few
    days out, so the card, the month and the day list all show the cake."""
    import datetime as dt
    hub = demo_client.get("/api/hub").json()
    mine = [e for e in hub["calendar"]["events"] if e.get("kind") == "birthday"]
    assert [e["title"] for e in mine] == ["Ruby\u2019s birthday"]
    assert mine[0]["start_ts"] == (dt.date.fromisoformat(hub["date"]) + dt.timedelta(days=4)).isoformat()
    assert next(i for i in hub["integrations"] if i["id"] == "calendar_birthdays")["enabled"] is True
