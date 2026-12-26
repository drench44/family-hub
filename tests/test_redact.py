"""Sync errors reach every browser and the log, so they never carry a private link."""
import datetime as dt
import json

import httpx
import pytest

from family_hub import calendar_sync as cs, db as fdb
from family_hub.redact import HIDDEN, plain, trace

SECRET = "https://calendar.google.com/calendar/ical/ana%40example.com/private-0123abcd/basic.ics"


@pytest.mark.parametrize("text, gone", [
    (f"Client error '404 Not Found' for url '{SECRET}'\nFor more information check: x", "private-0123abcd"),
    ("webcal://p01.example/published/2/TOKEN failed", "TOKEN"),
    ("rtsps://cam:hunter2@192.168.1.50:7441/abc?x", "hunter2"),
    ("Max retries exceeded with url: /published/2/TOKEN (Caused by X)", "TOKEN"),
    ("<HttpError 403 when requesting https://x.example/a/TOKEN?alt=json returned \"no\">", "TOKEN"),
    ("GET https://x.example/a(1),b/TOKEN failed", "TOKEN"),
    ("no access to ana.b+c@example.com", "ana"),
    ("calendars/ana%40example.com/events", "ana"),
])
def test_links_paths_and_emails_come_out(text, gone):
    out = plain(RuntimeError(text))
    assert gone not in out and HIDDEN in out


def test_the_words_around_them_stay():
    out = plain(f"Client error '404 Not Found' for url '{SECRET}'")
    assert out == f"Client error '404 Not Found' for url '{HIDDEN}'"
    assert plain("[Errno 111] connection reset, try 3:30") == "[Errno 111] connection reset, try 3:30"


class _NoGoogle:
    def configured(self):
        return False


def test_a_refused_calendar_link_never_reaches_the_status(tmp_path, caplog):
    """The real httpx message, through the real sync, with no label to fall back on."""
    import types
    conn = fdb.connect(str(tmp_path / "hub.db"))
    fdb.ensure_schema(conn)
    cfg = types.SimpleNamespace(calendars=[{"id": "ana@example.com", "kind": "ics", "url": SECRET}],
                                calendar_past_days=1, calendar_window_days=30)

    def refused(url):
        httpx.Response(404, request=httpx.Request("GET", url)).raise_for_status()
    cs.sync_once(_NoGoogle(), conn, cfg, dt.datetime(2026, 8, 13, 9), ics_fetch=refused)
    kept = json.dumps(fdb.kv_get(conn, "calendar_status")) + caplog.text
    assert "404" in kept
    assert "private-0123abcd" not in kept and "ana" not in kept
    assert "Calendar 1:" in fdb.kv_get(conn, "calendar_status")["error"]
    assert "Calendar 1 did not load" in caplog.text


def test_a_traceback_keeps_its_lines_and_loses_the_address():
    try:
        try:
            raise ValueError(SECRET)
        except ValueError as e:
            raise RuntimeError(f"while reading {SECRET}") from e
    except RuntimeError as e:
        out = trace(e)
    assert "test_redact.py" in out and "direct cause" in out and out.count(HIDDEN) >= 2
    assert "private-0123abcd" not in out


@pytest.mark.parametrize("parked", [False, True])
def test_a_change_icloud_refuses_never_shows_its_address(caplog, monkeypatch, parked):
    from family_hub import caldav_sync as cv
    from family_hub.caldav_service import CalDavRejected
    stored = []
    monkeypatch.setattr(fdb, "record_cal_object_error",
                        lambda c, oid, text, now, permanent: stored.append(text) or parked)
    errors = []
    exc = CalDavRejected(403, "PUT https://p01.example/12345/calendars/x -> 403 Forbidden")
    cv._record_push_failure(None, {"id": "x"}, "", exc, "now", errors)
    assert ("not retried" in errors[0]) is parked
    assert "403" in errors[0] and "403" in stored[0]
    assert "12345" not in errors[0] + stored[0] + caplog.text


ICLOUD = "https://p01.example/12345/calendars/x"


def _raise(*a, **k):
    raise RuntimeError(f"GET {ICLOUD} -> 500 for ana@example.com")


@pytest.fixture
def conn(tmp_path):
    c = fdb.connect(str(tmp_path / "hub.db"))
    fdb.ensure_schema(c)
    return c


def _clean(conn, caplog, key, says="500"):
    status = fdb.kv_get(conn, key)
    assert says in status["error"]
    kept = json.dumps(status) + caplog.text
    assert "12345" not in kept and "ana@" not in kept


@pytest.mark.parametrize("broken", ["discover", "fetch_ics", "fetch_todos"])
def test_no_failing_icloud_call_shows_its_address(conn, caplog, broken):
    import types
    from family_hub import caldav_sync as cv
    client = types.SimpleNamespace(
        configured=lambda: True,
        discover=lambda: [{"id": "e", "name": "Family", "comp": "VEVENT", "color": None},
                          {"id": "t", "name": "Chores", "comp": "VTODO", "color": None}],
        fetch_ics=lambda *a: [], fetch_todos=lambda *a: [])
    setattr(client, broken, _raise)
    cfg = types.SimpleNamespace(calendar_window_days=28, calendar_past_days=45)
    cv.sync_once(client, conn, cfg, dt.datetime(2026, 8, 17, 12))
    _clean(conn, caplog, "caldav_status")


@pytest.mark.parametrize("broken", ["fetch_calendar_colors", "fetch_events", "configured"])
def test_no_failing_google_call_shows_its_address(conn, caplog, broken):
    import types
    client = types.SimpleNamespace(configured=lambda: True, fetch_calendar_colors=lambda: {},
                                   fetch_events=lambda *a, **k: [])
    setattr(client, broken, _raise)
    cfg = types.SimpleNamespace(calendars=[{"id": "ana@example.com"}],
                                calendar_past_days=1, calendar_window_days=30)
    cs.sync_once(client, conn, cfg, dt.datetime(2026, 8, 13, 9))
    if broken == "fetch_calendar_colors":     # never breaks the sync, only the log
        assert "500" in caplog.text and "12345" not in caplog.text and "ana@" not in caplog.text
    else:
        _clean(conn, caplog, "calendar_status")


def test_a_calendar_color_that_fails_logs_no_address(caplog):
    import types
    from family_hub import caldav_service
    fn = next(v for k, v in vars(caldav_service.CalDavClient).items() if "color" in k)
    fn = getattr(fn, "__func__", fn)
    cal = types.SimpleNamespace(get_properties=_raise)
    args = (cal,) if fn.__code__.co_argcount == 1 else (None, cal)
    assert fn(*args) is None
    assert "500" in caplog.text and "12345" not in caplog.text
