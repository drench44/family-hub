"""Calendars added in Settings: checked first, saved privately, live at once."""
import datetime as dt
import importlib
import json
import logging
import os
import stat

import httpx
import pytest
from fastapi.testclient import TestClient

from family_hub import connections as cn, safe_link as sl

LINK = "https://cal.example.com/private-TOKEN/basic.ics"
BASE = "/api/connections/calendars"


def _ics(*events, name="School"):
    out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t", f"X-WR-CALNAME:{name}"]
    for i, (title, day) in enumerate(events):
        d = day.strftime("%Y%m%d")
        end = (day + dt.timedelta(days=1)).strftime("%Y%m%d")
        out += ["BEGIN:VEVENT", f"UID:u{i}", f"SUMMARY:{title}", f"DTSTART;VALUE=DATE:{d}",
                f"DTEND;VALUE=DATE:{end}", "END:VEVENT"]
    return "\r\n".join([*out, "END:VCALENDAR", ""]).encode()


@pytest.fixture
def hub(tmp_path, monkeypatch):
    """The app, with typed links answered from `sites` instead of the internet."""
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({"calendars": [
        {"id": "ana@example.com", "label": "Ana", "color": "#5BC9F0"},
        {"id": "team", "label": "Team", "color": "#8AE0AD", "kind": "ics", "url": "webcal://team.example.com/t.ics"}]}))
    for k, v in {"DB_PATH": tmp_path / "hub.db", "CONFIG_PATH": cfg, "DISABLE_SYNC": "1",
                 "CALDAV_CREDS_PATH": tmp_path / "caldav.json"}.items():
        monkeypatch.setenv(k, str(v))
    monkeypatch.delenv("DEMO", raising=False)
    monkeypatch.delenv("HUB_HOSTS", raising=False)
    import family_hub.app as appmod
    importlib.reload(appmod)
    today = appmod._today()
    sites = {LINK: _ics(("Old", today - dt.timedelta(days=9)), ("Science fair", today + dt.timedelta(days=2)),
                        ("Recital", today + dt.timedelta(days=5)))}

    def fetch(link):
        got = sites.get(sl.clean(link))
        if isinstance(got, bytes):
            return got
        raise sl.LinkError(got or sl.REFUSED)
    monkeypatch.setattr(sl, "fetch", fetch)

    def no_internet(*a, **k):           # the setup file's own link
        raise httpx.ConnectError("offline in test")
    monkeypatch.setattr(httpx, "get", no_internet)
    with TestClient(appmod.app) as c:
        c.mod, c.sites, c.tmp, c.today = appmod, sites, tmp_path, today
        yield c


def _add(hub, link=LINK, name="School", color="#C39BEA"):
    return hub.post(BASE, json={"link": link, "name": name, "color": color})


def _shown(hub):
    return hub.get("/api/integrations").json()["calendars"]


def test_a_link_is_checked_before_anything_is_saved(hub):
    r = hub.post(BASE + "/test", json={"link": LINK})
    assert r.status_code == 200
    assert r.json() == {"name": "School", "count": 2, "next": {
        "title": "Science fair", "start_ts": (hub.today + dt.timedelta(days=2)).isoformat(), "all_day": True}}
    assert not (hub.tmp / "connections.json").exists()


def test_adding_one_puts_it_to_work_and_keeps_its_link_private(hub, caplog):
    caplog.set_level(logging.DEBUG)
    hub.mod.fdb.set_integration_enabled(hub.mod._db(), "ics_calendar", False)
    r = _add(hub)
    assert r.status_code == 200
    cid = r.json()["id"]
    path = hub.tmp / "connections.json"
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    assert json.loads(path.read_text())["calendars"] == [
        {"id": cid, "label": "School", "color": "#C39BEA", "url": LINK}]
    # the setup file's own come first and are not touched
    assert [c.get("id") for c in hub.mod.cfg.calendars] == ["ana@example.com", "team", cid]
    assert hub.mod._sync_wake.is_set()
    assert hub.mod.fdb.integration_enabled(hub.mod._db(), "ics_calendar")
    assert _shown(hub) == [{"name": "Ana", "color": "#5BC9F0", "kind": "google"},
                           {"name": "Team", "color": "#8AE0AD", "kind": "ics"},
                           {"name": "School", "color": "#C39BEA", "kind": "ics", "id": cid}]
    seen = {"add": r.text, "log": caplog.text,
            **{p: hub.get(p).text for p in ("/api/integrations", "/api/hub", "/health/full")}}
    for where, text in seen.items():
        for secret in ("private-TOKEN", "cal.example.com"):
            at = text.find(secret)
            assert at < 0, (where, text[max(0, at - 150):at + 60])


def test_its_events_reach_the_wall_through_the_real_sync_and_leave_with_it(hub):
    cid = _add(hub).json()["id"]
    app, conn = hub.mod, hub.mod._db()

    class NoGoogle:
        def configured(self):
            return False
    from family_hub import calendar_sync
    calendar_sync.sync_once(NoGoogle(), conn, app.cfg, app._now_local())     # the Team link is not on `sites`

    def titles():
        return {e["title"]: e["label"] for e in hub.get("/api/calendar?days=30").json()["events"]}
    assert titles() == {"Old": "School", "Science fair": "School", "Recital": "School"}
    assert hub.delete(f"{BASE}/{cid}").status_code == 200
    assert titles() == {} and app.fdb.list_events(conn) == []
    assert [c["name"] for c in _shown(hub)] == ["Ana", "Team"]
    # a sync that was already running may write them once more: still not shown
    app.fdb.replace_events(conn, [{"id": "x", "calendar_id": cid, "title": "Ghost", "start_ts": app._today().isoformat(),
                                   "end_ts": (app._today() + dt.timedelta(days=1)).isoformat(), "all_day": 1,
                                   "updated": None, "location": "", "description": "", "color_id": None}])
    assert titles() == {}


def test_only_a_typed_link_goes_through_the_careful_fetch(hub, monkeypatch):
    from family_hub import calendar_sync
    _add(hub)
    plain, careful = [], []
    monkeypatch.setattr(calendar_sync, "fetch_ics", lambda u: plain.append(u) or _ics())
    monkeypatch.setattr(sl, "fetch", lambda u: careful.append(u) or _ics())

    class NoGoogle:
        def configured(self):
            return False
    calendar_sync.sync_once(NoGoogle(), hub.mod._db(), hub.mod.cfg, hub.mod._now_local())
    assert plain == ["webcal://team.example.com/t.ics"] and careful == [LINK]


def test_one_that_stops_working_is_named_without_its_link(hub):
    from family_hub import calendar_sync
    cid = _add(hub).json()["id"]
    hub.sites[LINK] = sl.NO_ANSWER

    class NoGoogle:
        def configured(self):
            return False
    calendar_sync.sync_once(NoGoogle(), hub.mod._db(), hub.mod.cfg, hub.mod._now_local())
    assert [c.get("failing") for c in _shown(hub)] == [None, None, True]
    status = hub.mod.fdb.kv_get(hub.mod._db(), "calendar_status")
    assert cid in status["failing"] and f"School: {sl.NO_ANSWER}" in status["error"]


@pytest.mark.parametrize("body, why", [
    ({"link": "https://nope.example.com/a.ics"}, sl.REFUSED),
    ({"link": "nonsense"}, sl.NOT_A_LINK),
    ({"name": "   "}, "Give the calendar a name."),
    ({"name": "x" * 41}, "too long"),
    ({"color": "red"}, "Pick a color."),
    ({"color": "#ff0000\n"}, "Pick a color."),
])
def test_a_bad_one_is_refused_in_words_and_not_saved(hub, body, why):
    r = hub.post(BASE, json={"link": LINK, "name": "School", "color": "#C39BEA", **body})
    assert r.status_code == 422 and why in r.json()["detail"]
    assert not (hub.tmp / "connections.json").exists() or \
        json.loads((hub.tmp / "connections.json").read_text())["calendars"] == []
    assert len(hub.mod.cfg.calendars) == 2


def test_the_same_link_is_not_added_twice(hub):
    hub.sites["https://team.example.com/t.ics"] = _ics()
    assert _add(hub).status_code == 200
    for link in (LINK, LINK.replace("https", "webcal"), "https://team.example.com/t.ics"):
        r = _add(hub, link=link, name="Again")
        assert r.status_code == 422 and r.json()["detail"] == cn.TAKEN
    assert len(hub.mod.cfg.calendars) == 3


def test_the_same_tap_sent_again_is_the_same_calendar(hub):
    """An answer that never arrived: the page tries again, and it isn't an error."""
    first = _add(hub).json()["id"]
    r = _add(hub, color="#8AE0AD")
    assert r.status_code == 200 and r.json()["id"] == first
    assert [(c["id"], c["color"]) for c in _shown(hub)[2:]] == [(first, "#8AE0AD")]


def test_adding_reads_the_website_once_and_shows_its_events_at_once(hub, monkeypatch):
    asked = []
    real = sl.fetch
    monkeypatch.setattr(sl, "fetch", lambda u: asked.append(u) or real(u))
    hub.post(BASE + "/test", json={"link": LINK})
    cid = _add(hub).json()["id"]
    assert asked == [LINK]
    # with no sync yet, and past days too
    assert {e["calendar_id"] for e in hub.mod.fdb.list_events(hub.mod._db())} == {cid}
    assert {e["title"] for e in hub.get("/api/calendar?days=30").json()["events"]} == {"Old", "Science fair", "Recital"}
    assert hub.mod._checked is None                 # the link is not kept around
    other = "https://b.example.com/b"
    hub.sites[other] = _ics()
    hub.post(BASE + "/test", json={"link": LINK})
    assert _add(hub, link=other, name="B").status_code == 200
    assert asked[-1] == other                       # an earlier check never stands in for another link
    hub.post(BASE + "/test", json={"link": LINK})
    monkeypatch.setattr(hub.mod, "CHECKED_FOR_S", -1)
    hub.post(BASE + "/test", json={"link": LINK})
    assert _add(hub, link=other, name="C").status_code == 422
    assert asked[-3:] == [LINK, LINK, other]        # nor for long


def test_checking_again_always_asks_the_website_again(hub):
    assert hub.post(BASE + "/test", json={"link": LINK}).status_code == 200
    hub.sites[LINK] = sl.NO_ANSWER
    assert hub.post(BASE + "/test", json={"link": LINK}).status_code == 422


def test_a_new_link_drops_the_old_calendars_events_at_once(hub):
    old = _add(hub).json()["id"]
    new = "https://b.example.com/right"
    hub.sites[new] = _ics()                          # the right one, with nothing on it yet
    r = hub.patch(f"{BASE}/{old}", json={"link": new})
    assert r.json()["id"] != old
    assert hub.get("/api/calendar?days=30").json()["events"] == []
    assert hub.mod.fdb.list_events(hub.mod._db()) == []


def test_a_busy_database_does_not_say_a_saved_calendar_was_not(hub, monkeypatch, caplog):
    import sqlite3

    def busy(*a, **k):
        raise sqlite3.OperationalError("database is locked")
    hub.mod._db()               # the one-time setup is done by now
    for name in ("seed_integration", "add_calendar_events", "delete_calendar_events"):
        monkeypatch.setattr(hub.mod.fdb, name, busy)
    r = _add(hub)
    assert r.status_code == 200 and "could not be switched on" in caplog.text
    assert hub.delete(f"{BASE}/{r.json()['id']}").status_code == 200
    assert len(hub.mod.cfg.calendars) == 2


def test_a_sync_that_crashes_keeps_saying_which_calendar_is_failing(hub, monkeypatch):
    from family_hub import calendar_sync
    conn = hub.mod._db()
    hub.mod.fdb.kv_set(conn, "calendar_status", {"ok": False, "failing": ["ui-1"]})
    monkeypatch.setattr(calendar_sync, "cached_ids_in_window", lambda *a: 1 / 0)

    class NoGoogle:
        def configured(self):
            return False
    assert calendar_sync.sync_once(NoGoogle(), conn, hub.mod.cfg, hub.mod._now_local())["failing"] == ["ui-1"]


def test_there_is_a_most(hub, monkeypatch):
    monkeypatch.setattr(cn, "MAX_CALENDARS", 1)
    hub.sites["https://b.example.com/b"] = _ics()
    assert _add(hub).status_code == 200
    assert _add(hub, link="https://b.example.com/b").json()["detail"] == cn.FULL


def test_name_color_and_link_can_change_and_a_bad_link_changes_nothing(hub):
    cid = _add(hub).json()["id"]
    new = "https://cal.example.com/private-NEW/basic.ics"
    hub.sites[new] = _ics(("Play", hub.today + dt.timedelta(days=1)))
    r = hub.patch(f"{BASE}/{cid}", json={"name": "Middle  school", "color": "#8AE0AD"})
    assert r.json() == {"id": cid}
    assert hub.patch(f"{BASE}/{cid}", json={"link": new}).json()["count"] == 1
    cid = hub.mod.cfg.calendars[-1]["id"]          # a new link is a new calendar
    saved = {"id": cid, "label": "Middle school", "color": "#8AE0AD", "url": new}
    assert cn.load(str(hub.tmp / "connections.json"))["calendars"] == [saved]
    assert hub.patch(f"{BASE}/{cid}", json={"link": new}).json()["id"] == cid      # its own link is no twin
    r = hub.patch(f"{BASE}/{cid}", json={"name": "Other", "link": "https://nope.example.com/a"})
    assert r.status_code == 422
    assert cn.load(str(hub.tmp / "connections.json"))["calendars"] == [saved]
    assert hub.mod.cfg.calendars[-1]["label"] == "Middle school"


@pytest.mark.parametrize("cid", ["ui-000000000000", "team", "ana@example.com"])
def test_only_a_typed_calendar_can_be_changed_or_taken_off(hub, cid):
    _add(hub)
    assert hub.patch(f"{BASE}/{cid}", json={"name": "X"}).status_code == 404
    assert hub.delete(f"{BASE}/{cid}").status_code == 404
    assert [c["name"] for c in _shown(hub)] == ["Ana", "Team", "School"]


CALLS = [("POST", BASE + "/test", {"link": LINK}),
         ("POST", BASE, {"link": LINK, "name": "A", "color": "#C39BEA"}),
         ("PATCH", BASE + "/ui-000000000000", {"name": "A"}), ("DELETE", BASE + "/ui-000000000000", None)]


@pytest.mark.parametrize("method, path, body", CALLS)
def test_every_call_needs_the_pin_and_a_home_address(hub, monkeypatch, method, path, body):
    asked = []
    monkeypatch.setattr(sl, "fetch", lambda u: asked.append(u) or _ics())
    r = hub.request(method, path, json=body, headers={"host": "evil.example", "origin": "http://evil.example"})
    assert r.status_code == 403 and "home network" in r.json()["detail"]
    assert hub.post("/api/rewards/pin", json={"pin": "4821"}).status_code == 204
    r = hub.request(method, path, json=body)
    assert r.status_code == 403 and r.json()["detail"]["pin"] == "required"
    assert asked == []          # nothing is fetched for somebody without it
    r = hub.request(method, path, json=body, headers={hub.mod.PIN_HEADER: "4821"})
    assert r.status_code in (200, 404)


def test_they_are_there_after_a_restart(hub):
    cid = _add(hub).json()["id"]
    importlib.reload(hub.mod)
    assert [c["id"] for c in hub.mod.cfg.calendars] == ["ana@example.com", "team", cid]
    assert hub.mod.cfg.calendars[-1]["typed"] is True


@pytest.mark.parametrize("text", ["{half", "[]", '{"calendars": {}}', '{"calendars": [{"id": "ui-1"}]}'])
def test_a_damaged_file_is_said_and_never_written_over(hub, caplog, text):
    path = hub.tmp / "connections.json"
    path.write_text(text)
    importlib.reload(hub.mod)
    assert "can't be read" in caplog.text
    with TestClient(hub.mod.app) as c:
        assert c.get("/api/hub").status_code == 200        # the wall carries on without them
        r = c.post(BASE, json={"link": LINK, "name": "A", "color": "#C39BEA"})
        assert r.status_code == 503 and r.json()["detail"] == cn.BROKEN
        assert c.get("/health/full").json()["settings"]["connections"]["ok"] is False
        assert c.get("/api/integrations").json()["connections_problem"] == cn.BROKEN
        assert path.read_text() == text
        # put right by hand: the next sync takes it up, with no restart
        hub.mod._heal_connections()
        assert len(hub.mod.cfg.calendars) == 2
        cn.save(str(path), {"calendars": [{"id": "ui-0123456789ab", "label": "A", "color": "#C39BEA", "url": LINK}]})
        hub.mod._heal_connections()
        assert hub.mod.cfg.calendars[-1]["label"] == "A"
        assert "connections_problem" not in c.get("/api/integrations").json()


def test_a_save_that_fails_changes_nothing(hub, monkeypatch):
    def full(path, text):
        raise OSError(28, "No space left on device")
    monkeypatch.setattr(cn, "_write_secret_atomic", full)
    r = _add(hub)
    assert r.status_code == 503 and "disk" in r.json()["detail"]
    assert len(hub.mod.cfg.calendars) == 2


def test_what_a_newer_hub_wrote_is_kept(hub):
    path = hub.tmp / "connections.json"
    path.write_text(json.dumps({"calendars": [], "doors": [1]}))
    _add(hub)
    assert json.loads(path.read_text())["doors"] == [1]


def test_the_demo_saves_nothing(hub, monkeypatch):
    monkeypatch.setattr(hub.mod, "DEMO", True)
    for method, path, body in CALLS:
        assert hub.request(method, path, json=body).status_code == 409


def _check(data, monkeypatch, link=LINK, now=dt.datetime(2026, 12, 26, 12, tzinfo=dt.timezone.utc)):
    def fetch(url):
        if isinstance(data, str):
            raise sl.LinkError(data)
        return data
    monkeypatch.setattr(sl, "fetch", fetch)
    return cn.check(link, now, 30)


def test_what_a_check_counts(monkeypatch):
    day = dt.date(2026, 12, 26)
    got = _check(_ics(("Yesterday", day - dt.timedelta(days=1)), ("Today", day), name="ana@example.com"), monkeypatch)
    assert got["count"] == 1 and got["next"]["title"] == "Today"
    assert got["name"] == ""                    # an address is not a name to suggest
    got = _check(_ics(), monkeypatch)
    assert got["count"] == 0 and got["next"] is None


@pytest.mark.parametrize("data", [b"<html>sign in</html>", b"", b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n"])
def test_a_page_that_is_no_calendar_is_said(monkeypatch, data):
    with pytest.raises(sl.LinkError, match="no calendar behind it"):
        _check(data, monkeypatch)


@pytest.mark.parametrize("link, why", [
    ("https://calendar.google.com/calendar/embed?src=x", cn.GOOGLE_PAGE),
    ("https://calendar.google.com/calendar/ical/x/public/basic.ics", cn.GOOGLE_PRIVATE),
    ("https://calendar.google.com/calendar/ical/x/private-1/basic.ics", sl.REFUSED),
    ("https://cal.example.com/public/x", sl.REFUSED),
])
def test_google_mistakes_get_their_own_help(monkeypatch, link, why):
    with pytest.raises(sl.LinkError) as e:
        _check(sl.REFUSED, monkeypatch, link=link)
    assert str(e.value) == why


def test_the_sync_loop_wakes_for_a_change(hub, monkeypatch):
    app, seen = hub.mod, []

    class Stop(BaseException):
        pass

    def tick(client, conn, cfg):
        seen.append(len(cfg.calendars))
        if len(seen) == 1:
            _add(hub)           # changed while a sync is running: the next one starts at once
            return conn
        raise Stop
    monkeypatch.setattr(app, "_open_sync_conn", lambda: None)
    monkeypatch.setattr(app, "_sync_tick", tick)
    with pytest.raises(Stop):
        app.sync_loop()
    assert seen == [2, 3]


GOOD = {"id": "ui-0123456789ab", "label": "A", "color": "#C39BEA", "url": "https://cal.example.com/a"}


@pytest.mark.parametrize("field, bad", [
    ("id", "ui-1"), ("id", "team"), ("color", "red;}"), ("url", None), ("label", 5)])
def test_one_bad_field_makes_the_file_broken(tmp_path, field, bad):
    p = tmp_path / "c.json"
    p.write_text(json.dumps({"calendars": [{**GOOD, field: bad}]}))
    with pytest.raises(cn.Broken):
        cn.load(str(p))


def test_extra_entry_fields_are_dropped_and_an_unreadable_file_is_broken(tmp_path):
    p = tmp_path / "c.json"
    p.write_text(json.dumps({"calendars": [{**GOOD, "kind": "google", "typed": False}]}))
    assert cn.load(str(p)) == {"calendars": [GOOD], "cameras": []}
    with pytest.raises(cn.Broken):
        cn.load(str(tmp_path))          # a folder: there, and can't be read


def test_next_is_the_earliest_still_ahead_and_past_ones_are_not_counted(monkeypatch):
    now = dt.datetime(2026, 12, 26, 12, tzinfo=dt.timezone.utc)

    def ev(uid, title, a, b):
        return ["BEGIN:VEVENT", f"UID:{uid}", f"SUMMARY:{title}", a, b, "END:VEVENT"]
    data = "\r\n".join([
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//t", "X-WR-CALNAME:" + "n" * 60,
        *ev("l", "Later", "DTSTART:20261229T100000Z", "DTEND:20261229T110000Z"),
        *ev("s", "S" * 200, "DTSTART:20261227T100000Z", "DTEND:20261227T110000Z"),
        *ev("d", "Done this morning", "DTSTART:20261226T080000Z", "DTEND:20261226T090000Z"),
        *ev("y", "Ended at midnight", "DTSTART;VALUE=DATE:20261225", "DTEND;VALUE=DATE:20261226"),
        "END:VCALENDAR", ""]).encode()
    got = _check(data, monkeypatch, now=now)
    assert got["count"] == 2
    assert got["next"]["title"] == "S" * 120
    assert got["name"] == "n" * cn.MAX_NAME


@pytest.mark.parametrize("link", ["https://calendar.google.com/calendar/u/0/r",
                                  "https://calendar.google.com/calendar/u/0?cid=abc"])
def test_any_google_page_is_called_a_page(monkeypatch, link):
    with pytest.raises(sl.LinkError) as e:
        _check(b"", monkeypatch, link=link)
    assert str(e.value) == cn.GOOGLE_PAGE


def test_a_change_is_held_to_the_same_rules_as_an_add(hub):
    other = "https://b.example.com/b"
    hub.sites[other] = _ics()
    _add(hub)
    cid = _add(hub, link=other).json()["id"]
    for body, why in (({"link": LINK}, cn.TAKEN), ({"color": "red"}, "Pick a color.")):
        r = hub.patch(f"{BASE}/{cid}", json=body)
        assert r.status_code == 422 and r.json()["detail"] == why
    assert hub.mod.cfg.calendars[-1]["url"] == other


def test_one_failing_among_working_ones_is_marked_and_its_link_stays_private(hub, caplog):
    from family_hub import calendar_sync
    cid = _add(hub).json()["id"]
    other = "https://b.example.com/b"
    hub.sites[other] = _ics(("Play", hub.today + dt.timedelta(days=1)))
    _add(hub, link=other)
    hub.sites[LINK] = sl.NO_ANSWER
    caplog.set_level(logging.DEBUG)

    class NoGoogle:
        def configured(self):
            return False
    status = calendar_sync.sync_once(NoGoogle(), hub.mod._db(), hub.mod.cfg, hub.mod._now_local())
    assert status["events"] == 1 and status["failing"] == [cid]      # the other one still loaded
    assert [c.get("failing") for c in _shown(hub)] == [None, None, True, None]
    seen = caplog.text + json.dumps(status) + hub.get("/api/hub").text + hub.get("/health/full").text
    assert "private-TOKEN" not in seen


def test_the_saved_links_are_backed_up(hub):
    from family_hub import backups
    assert hub.mod._backup_sources()["connections.json"] == str(hub.tmp / "connections.json")
    assert "connections.json" in backups.SETTINGS_FILES and "connections.json" in backups.OPTIONAL_FILES


def test_adding_the_first_link_shows_even_with_no_card_yet(hub):
    with hub.mod._db() as c:
        c.execute("DELETE FROM integrations WHERE id = 'ics_calendar'")
    assert _add(hub).status_code == 200
    assert c.execute("SELECT enabled FROM integrations WHERE id = 'ics_calendar'").fetchone()[0] == 1


def test_a_change_during_a_sync_leaves_the_loop_awake(hub, monkeypatch):
    app, woke = hub.mod, []

    class Stop(BaseException):
        pass

    def tick(client, conn, cfg):
        if not woke:
            _add(hub)
        return conn

    def wait(timeout=None):
        woke.append(app._sync_wake.is_set())
        raise Stop
    monkeypatch.setattr(app, "_open_sync_conn", lambda: None)
    monkeypatch.setattr(app, "_sync_tick", tick)
    monkeypatch.setattr(app._sync_wake, "wait", wait)
    with pytest.raises(Stop):
        app.sync_loop()
    assert woke == [True]


def test_two_adds_at_once_both_stay(hub, monkeypatch):
    import threading
    import time
    other = "https://b.example.com/b"
    hub.sites[other] = _ics()
    real = cn.load

    def slow(path):
        got = real(path)
        time.sleep(0.2)
        return got
    monkeypatch.setattr(cn, "load", slow)
    ts = [threading.Thread(target=_add, args=(hub,), kwargs={"link": u}) for u in (LINK, other)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert len(json.loads((hub.tmp / "connections.json").read_text())["calendars"]) == 2
