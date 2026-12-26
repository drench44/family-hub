"""Sync errors reach every browser and the log, so they never carry a private link."""
import datetime as dt
import json

import httpx
import pytest

from family_hub import calendar_sync as cs, db as fdb
from family_hub.redact import HIDDEN, plain

SECRET = "https://calendar.google.com/calendar/ical/ana%40example.com/private-0123abcd/basic.ics"


@pytest.mark.parametrize("text, gone", [
    (f"Client error '404 Not Found' for url '{SECRET}'\nFor more information check: x", "private-0123abcd"),
    ("webcal://p01.example/published/2/TOKEN failed", "TOKEN"),
    ("rtsps://cam:hunter2@10.0.0.9:7441/abc?x", "hunter2"),
    ("Max retries exceeded with url: /published/2/TOKEN (Caused by X)", "TOKEN"),
    ("<HttpError 403 when requesting https://x.example/a/TOKEN?alt=json returned \"no\">", "TOKEN"),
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
