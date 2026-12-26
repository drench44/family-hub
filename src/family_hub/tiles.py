"""Server-side proxies for the hub tiles. Each fetches an upstream on the box's
LAN and returns a small dict the frontend renders natively (no CORS, no iframes
on the home screen). Every fetch fails soft: a dead upstream yields an
``{"available": False}`` tile, never an exception."""
from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import math
import re
import time

import httpx

log = logging.getLogger("family_hub.tiles")

TIMEOUT = 3.0
# A cold go2rtc snapshot must first start the camera's RTSP producer, which
# takes >3s; once the wall's live tile is attached the stream stays warm.
CAMERA_TIMEOUT = 10.0

# Short in-process cache so repeated wall polls (every 60s, plus every device on
# the wall) don't hammer the almanac feed. Keyed by weather_base -> (expiry
# monotonic, trimmed result). Only successful reads are cached; a fetch error is
# never cached so a transient blip retries on the next poll.
WEATHER_TTL = 60.0
WEATHER_FROZEN_S = 30 * 60   # wx.json is rewritten about every minute
_weather_cache: dict[str, tuple[float, dict]] = {}

# Same short-cache discipline for the climate service proxy, keyed by climate_base.
CLIMATE_TTL = 60.0
_climate_cache: dict[str, tuple[float, dict]] = {}

# Laundry cache, keyed by ha_base. Sized just UNDER the background watcher's
# cadence (app.LAUNDRY_WATCH_S, 5s): every watcher tick gets a genuinely
# fresh HA read, while any request landing between ticks (the route's
# fallback fetch when the watcher is disabled or hasn't produced a snapshot
# yet) reuses the still-warm result instead of doubling the HA traffic. The
# old two-speed endgame TTL is gone — the watcher polls at finish-catching
# speed all cycle long, so the brief lg_thinq "end" status can't slip
# between reads anywhere, not just near the projected finish.
LAUNDRY_TTL = 4.0
# How long a finished-but-uncollected load keeps presenting as Done — for a
# MISSED finish (running -> idle with the projection passed) AND for an
# observed "end" followed by the machine's own auto power-off (these LG
# machines turn themselves off 30-90s after the chime, so waiting for a
# person-shaped signal before decaying would wait until the NEXT cycle);
# both in app._laundry_annotate. A
# person powering the machine on clears the hold; otherwise it decays to
# idle + the "last load" line after this window — long enough to be seen
# across the kitchen, not forever.
LAUNDRY_MISSED_DONE_HOLD_MIN = 30.0
# How long a finished WASHER load keeps presenting as "waiting" when nothing
# shows it was moved (no dryer start, no washer power-on). Mildew starts to
# matter around here, and a load that was hung to dry leaves no signal at
# all, so the claim has to expire. See app._laundry_present_waiting.
LAUNDRY_WAIT_MAX_H = 12.0
# Minutes of disagreement between "cycle length minus time left" and "time
# since the cycle started" before a finish time is treated as LG's start-of-
# cycle placeholder. See app._laundry_fix_placeholder.
LAUNDRY_PLACEHOLDER_SLACK_MIN = 5.0
_laundry_cache: dict[str, tuple[float, dict]] = {}


# Fleet Console cache, keyed by fleet.base. A separate app on the LAN (not
# this repo); its rollup is cheap to poll but still gets the same short-cache
# discipline as climate/weather so repeated wall polls don't hammer it.
FLEET_TTL = 30.0
_fleet_cache: dict[str, tuple[float, dict]] = {}

# Camera snapshots (the liveness and HD-readiness probes behind
# /api/tiles/camera.jpg). Every go2rtc /api/frame.jpeg of an H.264/H.265
# camera spawns an ffmpeg to turn one keyframe into a JPEG. Every open screen
# probes every camera at once every 30 s (hub.js CAM_PROBE_MS), again on each
# Cameras tab or camera page open, and polls an HD twin every 0.7 s while a
# full-screen view warms up (CAM_HD_POLL_MS), so N screens meant N ffmpegs
# per camera. go2rtc was OOM-killed six times in ten days (2026-09-13..22),
# once with ~20 ffmpegs running. So:
#   - single-flight: concurrent probes of one stream share ONE go2rtc fetch
#     (keyed by go2rtc base + stream name), however many screens ask;
#   - a short cache of a GOOD frame: CAMERA_TTL is well under the 30 s probe
#     cadence, so each screen's own next probe is always a fresh read and a
#     camera that drops shows offline within one probe cycle, while the burst
#     of every screen, surface and tab probing together costs one ffmpeg.
# A failure is shared with the requests that were waiting on it, never
# cached: the next probe tries again, the same rule as the other tiles.
CAMERA_TTL = 5.0
# go2rtc bases that did not answer at all on their last fetch (connection
# refused: go2rtc itself is down, not a camera). Logged once when that
# starts and once when it ends, not on every probe.
_camera_unreachable: set[str] = set()
_camera_cache: dict[tuple[str, str], tuple[float, tuple[bytes, str]]] = {}
_camera_inflight: dict[tuple[str, str], asyncio.Task] = {}


# The last REAL fetch of each proxied upstream in this process (a cache hit
# records nothing), for /health/full: {name: {"last_ok", "data_ts",
# "last_error", "last_error_kind", "last_error_at"}}, times in epoch seconds.
# data_ts is the upstream's own stamp on its data (wx.json `ts`, the freshest
# climate room, the fleet rollup's generatedAt), so a feed that answers with
# old data shows as old, not as fine. In memory on purpose: a new container
# starts empty, so nothing the previous one read can pass for its own.
SOURCE_STATE: dict[str, dict] = {}


def error_kind(e: BaseException) -> str:
    """unreachable (no answer: down, wrong host, network), upstream (it
    answered with a 5xx), or invalid (it answered, and the hub could not use
    the answer: a 4xx, a body of the wrong shape). Only for the reader of
    /health/full; every kind fails the gate the same way."""
    if isinstance(e, (httpx.TransportError, OSError)):
        return "unreachable"
    if isinstance(e, httpx.HTTPStatusError) and e.response.status_code >= 500:
        return "upstream"
    return "invalid"


def _note_ok(name: str, data_ts: float | None, **extra) -> None:
    """A good fetch. Clears the previous error, so a later verdict never
    quotes an old, unrelated one as its reason."""
    st = SOURCE_STATE.setdefault(name, {})
    st["last_ok"] = time.time()
    st["data_ts"] = data_ts
    for k in ("last_error", "last_error_kind", "last_error_at"):
        st.pop(k, None)
    st.update(extra)


def _note_error(name: str, e: BaseException | str) -> None:
    st = SOURCE_STATE.setdefault(name, {})
    st["last_error"] = str(e)[:200] if not isinstance(e, str) else e
    st["last_error_kind"] = error_kind(e) if not isinstance(e, str) else "invalid"
    st["last_error_at"] = time.time()


def _epoch(value) -> float | None:
    """An upstream timestamp (epoch seconds or ms, or ISO 8601) as epoch
    seconds; None for anything else."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return value / 1000.0 if value > 100_000_000_000 else float(value)
    if isinstance(value, str):
        try:
            t = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return (t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)).timestamp()
    return None


def reset_caches() -> None:
    """Clear the in-process tile caches. Tests call this for deterministic
    behavior when they monkeypatch the HTTP client and poll more than once."""
    SOURCE_STATE.clear()
    _weather_cache.clear()
    _climate_cache.clear()
    _laundry_cache.clear()
    _fleet_cache.clear()
    _camera_cache.clear()
    _camera_inflight.clear()
    _camera_unreachable.clear()
    _ha_warned.clear()
    _weather_warned.clear()
    _ha_auth_failed.clear()
    _ha_auth_strikes.clear()


def _room_trend(value):
    """A room's temperature change (degrees F) as the climate service sent it,
    or None. Only a real, finite number counts: the card draws an arrow from
    it, so a string, a bool, NaN or an infinity must read as "no trend"."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) else None


async def climate_tile(client, cfg) -> dict:
    """Proxy the climate service into a trimmed, fail-soft tile.

    PRIMARY: ``{climate_base}/api/rooms`` -> ``{available, rooms:[{name, channel,
    temp_f, humidity, stale, battery_low, trend_f, ...}]}``. Each room is trimmed to
    ``{name, channel, temp_f, humidity, stale, trend_f}``; ``trend_f`` is None
    unless it is a finite number (an older service sends none). This is a FAITHFUL passthrough:
    every room (including any "Outside" sensor) is included — the frontend filters
    which sensors it shows, not this proxy.

    SECONDARY (best-effort): ``{climate_base}/api/humidity`` ->
    ``{indoor_rh, indoor_dp, ...}`` supplies ``indoor_rh``/``indoor_dp``. A
    secondary failure degrades those to None but must NOT sink the whole card.

    Returns ``{"available": False}`` when ``climate_base`` is unset or the PRIMARY
    fetch fails/returns a non-dict body — never raises (the route has no global
    exception handler, so a raise would 500)."""
    base = cfg.climate_base
    if not base:
        return {"available": False}   # climate proxy off; no fetch attempted
    cached = _climate_cache.get(base)
    if cached is not None and cached[0] > time.monotonic():
        return cached[1]
    try:
        r = await client.get(f"{base}/api/rooms", timeout=TIMEOUT)
        r.raise_for_status()
        rooms = r.json()
        # Build the trimmed shape INSIDE the try: a flaky LAN device can serve
        # valid-but-non-dict JSON (``[]``, ``null``, a scalar, an error string).
        # ``rooms.get(...)`` then raises AttributeError, and a non-list ``rooms``
        # or a non-dict room item would raise too — catching here keeps the
        # fail-soft contract instead of letting it propagate out of the route.
        raw_rooms = rooms.get("rooms", [])
        if not isinstance(raw_rooms, list):
            raw_rooms = []
        mapped = [
            {"name": rm.get("name"), "channel": rm.get("channel"),
             "temp_f": rm.get("temp_f"), "humidity": rm.get("humidity"),
             "stale": rm.get("stale"),
             "trend_f": _room_trend(rm.get("trend_f"))}
            for rm in raw_rooms if isinstance(rm, dict)
        ]
        # The freshest room says when the sensors last reported (age_s is
        # the climate service's own "seconds since this room's reading").
        ages = [rm["age_s"] for rm in raw_rooms if isinstance(rm, dict)
                and isinstance(rm.get("age_s"), (int, float))
                and not isinstance(rm.get("age_s"), bool)]
    except Exception as e:
        log.warning("climate tile /api/rooms unavailable: %s", e)
        _note_error("climate", e)
        return {"available": False}   # not cached: retry on the next poll
    # Secondary indoor humidity/dew-point: best-effort. A failure — or a
    # valid-but-non-dict body — leaves indoor_rh/indoor_dp None and still returns
    # the rooms; it must never sink the card the primary already built.
    indoor_rh = None
    indoor_dp = None
    try:
        r = await client.get(f"{base}/api/humidity", timeout=TIMEOUT)
        r.raise_for_status()
        hum = r.json()
        if isinstance(hum, dict):
            indoor_rh = hum.get("indoor_rh")
            indoor_dp = hum.get("indoor_dp")
    except Exception as e:
        log.warning("climate tile /api/humidity unavailable "
                    "(indoor RH/DP unknown): %s", e)
    result = {
        "available": True,
        "rooms": mapped,
        "indoor_rh": indoor_rh,
        "indoor_dp": indoor_dp,
    }
    # One live sensor must not hide dead rooms: name the ones the climate service
    # itself calls stale.
    _note_ok("climate", time.time() - min(ages) if ages else None,
             stale_items=sorted(str(r.get("name")) for r in mapped if r.get("stale") is True))
    _climate_cache[base] = (time.monotonic() + CLIMATE_TTL, result)
    return result


def _weather_spark(wx: dict) -> dict:
    """Temperature curve for the weather card from the almanac feed's
    ``tempSeries`` (``{"temps": [hourly °, oldest->newest], "nowIndex": i}``).
    The adapter builds a 24h window — ~12h of real observations behind and ~12h
    of model forecast ahead — with ``nowIndex`` marking the current hour so the
    chart can dot "now" and split solid-past / dashed-future.

    Returns ``{"temps": [...], "now": i|None}``; an absent or malformed series
    yields ``{"temps": [], "now": None}`` (the frontend hides the chart below 2
    points). Verified against the live feed 2026-08-14 — the prior
    ``hourlyTemps`` key was a guess that never existed in the feed."""
    ts = wx.get("tempSeries")
    if not isinstance(ts, dict):
        return {"temps": [], "now": None}
    raw = ts.get("temps")
    raw = raw if isinstance(raw, list) else []   # a non-list (scalar/dict) => empty, not a crash
    # Require EVERY point to be a real number (bool is an int subclass, so exclude
    # it). Dropping interior points would shift nowIndex — a POSITIONAL marker —
    # off its hour and render a plausible but WRONG "now" dot, so a single bad
    # point makes the whole series malformed: hide the chart rather than
    # misplace the marker.
    temps = [t for t in raw if isinstance(t, (int, float)) and not isinstance(t, bool)]
    if len(temps) != len(raw):
        temps = []
    raw_now = ts.get("nowIndex")
    now = raw_now if (isinstance(raw_now, int) and not isinstance(raw_now, bool)
                      and 0 <= raw_now < len(temps)) else None
    # A good series with a bad/missing anchor deserves a loud log: the chart
    # falls back to an unanchored render (no time ticks, no "now" marker), and
    # the next feed-shape drift (like the hourlyTemps guess before it) should
    # be caught here, not by someone squinting at a wall with no clock labels.
    if temps and now is None:
        log.warning("weather feed tempSeries has %d temps but no usable "
                    "nowIndex (%r); temp chart renders unanchored", len(temps), raw_now)
    return {"temps": temps, "now": now}


# Unparseable sunrise/sunset values already warned about, so a feed that
# drifts to a new clock shape is logged once per shape, not once a minute.
_warned_clock_values: set = set()

_CLOCK_RE = re.compile(r"^\s*(\d{1,2})(?::(\d{2}))?\s*([AaPp][Mm])?\s*$")


def _clock_24h(value):
    """The feed's local sunrise/sunset as "HH:MM", or None.

    The weather feed writes either "06:58" (24-hour) or "6:58 AM" / "6 AM"
    (12-hour, a no-break space before the meridiem) depending on its clock
    setting. The card's sky phase parses "HH:MM" only, so normalize here and
    the card keeps its real dawn/dusk whichever clock the feed is set to.
    Anything else is None (the card falls back to fixed phase boundaries)."""
    if not isinstance(value, str):
        return None
    m = _CLOCK_RE.match(value.replace("\u00a0", " "))
    if not m:
        return None
    h, mins, mer = int(m.group(1)), int(m.group(2) or 0), m.group(3)
    if mins > 59:
        return None
    if mer:
        if not 1 <= h <= 12:
            return None
        h = h % 12 + (12 if mer.lower() == "pm" else 0)
    elif m.group(2) is None or h > 23:
        return None
    return f"{h:02d}:{mins:02d}"


def _feed_clock(wx: dict, key: str):
    """_clock_24h of a feed field, warning (once per distinct value) when the
    field is present but in a shape we cannot read: the card then quietly
    falls back to fixed dawn/dusk, which is exactly the drift to catch."""
    raw = wx.get(key)
    out = _clock_24h(raw)
    if out is None and raw is not None:
        seen = (key, repr(raw))
        if seen not in _warned_clock_values:
            _warned_clock_values.add(seen)
            log.warning("weather feed %s %r is in an unknown clock shape; the "
                        "card's sky phase falls back to fixed dawn/dusk", key, raw)
    return out


def _weather_frozen(wx: dict) -> bool:
    """Whether wx.json itself stopped being written. The feed's own stale flag
    cannot say so: a dead adapter's last file still reads fresh."""
    written = _epoch(wx.get("ts"))
    return written is not None and time.time() - written > WEATHER_FROZEN_S


def _real(v) -> bool:
    """A finite number that is not a bool (bool is an int subclass)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _pct(v):
    """A whole percent from 0 to 100, or None. A NaN or an off-scale number is
    a broken feed, not a chance of rain."""
    return round(v) if _real(v) and 0 <= v <= 100 else None


# One log line for each distinct odd shape the weather feed shows, not one a
# minute: the tile is rebuilt on every poll, and a feed that renamed a field
# would otherwise fill the log (or, said nothing, hide the cause for weeks).
_weather_warned: set = set()


def _weather_warn_once(key: str, message: str) -> None:
    if key not in _weather_warned:
        _weather_warned.add(key)
        log.warning("weather feed: %s", message)


def _forecast_stale(wx: dict) -> bool:
    """True when the feed says its forecast could not be refreshed
    (``fcStale``). A missing flag (an older feed) or a plain ``False`` is
    fresh; anything else is treated as stale, so a flag in a shape we do not
    know never passes old chances off as current."""
    return wx.get("fcStale") not in (None, False)


def _iso_day(value):
    """The date in a ``YYYY-MM-DD`` string (a longer ISO stamp counts by its
    date part), or None."""
    if not isinstance(value, str):
        return None
    try:
        return dt.date.fromisoformat(value.strip()[:10])
    except ValueError:
        return None


_WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _weather_day_pops(wx: dict, days: list) -> list:
    """Each ``dailyForecast`` day's chance of rain, in the same order, from the
    feed's ``fcDaily`` rows (``{"day": "THU", "date": "2026-12-24", "today":
    true, "pp": 95, ...}``), which sit beside ``dailyForecast`` but are a
    separate list. ``[]`` when there is nothing to give.

    A percent on the wrong day is worse than none, so the join is strict:

    - A stale forecast (``fcStale``) gives none at all.
    - When ``dailyForecast`` labels its days with ISO dates (the contract
      allows it), each day takes the row with the same ``date``.
    - Otherwise they are joined by position AND weekday name, and one row
      that does not line up drops every percent (a day rolled over in one
      list and not yet in the other).
    - A row's ``date`` must fall on the weekday its ``day`` names.
    - The first column is labeled "Today" by the card, so it only ever takes
      the row the feed itself marks ``today`` (the feed's own local date,
      which a hub in another timezone cannot work out for itself)."""
    rows = wx.get("fcDaily")
    if rows is None or _forecast_stale(wx):
        return []
    if not isinstance(rows, list) or any(not isinstance(r, dict) for r in rows):
        _weather_warn_once("fcDaily:shape", "fcDaily is not a list of rows; no daily rain chances are shown")
        return []
    if not rows or not days:
        return []

    def give_up(key, why):
        _weather_warn_once(f"fcDaily:{key}", f"fcDaily {why}; no daily rain chances are shown")
        return []

    for r in rows:
        when = _iso_day(r.get("date"))
        name = r.get("day")
        if when is not None and isinstance(name, str) and name.strip()[:3].lower() in _WEEKDAYS \
                and _WEEKDAYS[when.weekday()] != name.strip()[:3].lower():
            return give_up("weekday", "has a date that is not on the weekday it names")

    labels = [d.get("day") if isinstance(d, dict) else None for d in days]
    out = []
    if all(_iso_day(x) is not None for x in labels):
        by_date = {_iso_day(r.get("date")): r for r in rows if _iso_day(r.get("date")) is not None}
        if not by_date:
            return give_up("nodates", "rows carry no date to match the dated dailyForecast")
        picked = [by_date.get(_iso_day(x)) for x in labels]
    else:
        if len(rows) < len(days):
            return give_up("short", "has fewer days than dailyForecast")
        picked = []
        for d, row in zip(days, rows):
            a, b = (d.get("day") if isinstance(d, dict) else None), row.get("day")
            if not isinstance(a, str) or not isinstance(b, str) or not a.strip() \
                    or a.strip()[:3].lower() != b.strip()[:3].lower():
                return give_up("order", "does not line up with dailyForecast day by day")
            picked.append(row)
    for i, row in enumerate(picked):
        if row is None or (i == 0 and row.get("today") is not True):
            out.append(None)
        else:
            out.append(_pct(row.get("pp")))
    if all(v is None for v in out):
        return give_up("empty", "gave no usable rain chance (no row marked today, or no pp)")
    return out


RAIN_HOURS_MAX = 48


def _weather_rain(wx: dict) -> list:
    """Hourly chance of rain for the card's chart, from the feed's
    ``fcHourlyPct``: ``[[epoch_seconds, percent], ...]``, oldest first, where
    the epoch is the END of the hour the percent describes. Returned in the
    same shape, cleaned: an entry that is not a pair of a real time and a
    0 to 100 percent is dropped on its own (the card places each bar by its
    time, never by its position, so a gap is harmless), times are kept in
    order with no repeats, and at most 48 are kept. A missing key (an older
    feed) is ``[]``: the chart just has no bars. So is a stale forecast
    (``fcStale``): old chances are not drawn as if current. Data that is
    there but yields nothing is logged once."""
    raw = wx.get("fcHourlyPct")
    if raw is None or _forecast_stale(wx):
        return []
    if not isinstance(raw, list):
        _weather_warn_once("fcHourlyPct:shape", "fcHourlyPct is not a list; the chart has no rain bars")
        return []
    seen = {}
    for e in raw:
        if not isinstance(e, (list, tuple)) or len(e) != 2:
            continue
        t, pct = e[0], _pct(e[1])
        if not _real(t) or t <= 0 or pct is None:
            continue
        seen[int(t)] = pct
    if raw and not seen:
        _weather_warn_once("fcHourlyPct:empty",
                           "fcHourlyPct has entries but none is a [time, percent] pair; the chart has no rain bars")
    return [[t, seen[t]] for t in sorted(seen)][:RAIN_HOURS_MAX]


# NWS product levels the card shows, as the feed spells them. "statement" and
# "outlook" are left off the wall on purpose: they are not something to act on.
_ALERT_LEVELS = ("warning", "watch", "advisory")
_ALERT_QUIET_LEVELS = ("statement", "outlook")


def _weather_alert(wx: dict):
    """The one weather alert the card shows, or None: the first entry of the
    feed's ``alerts`` (already sorted worst first) that is a warning, watch or
    advisory and has not ended. ``{"event", "level", "until"}`` with ``until``
    in epoch seconds or None, so the page can drop it the moment it ends
    without waiting for the next poll. The level is matched in any letter
    case and returned in lower case.

    Never a stale one: the feed marks its alert list ``alertsStale`` when it
    could not be refreshed, and an alert that may have been cancelled must not
    stay on the wall. Only a plain ``False`` counts as fresh, so a feed with no
    flag at all shows none.

    Skipping quietly is right for a stale list, an ended alert and a
    statement or outlook. An alert skipped because the feed's SHAPE is not
    what this expects (no stale flag beside real alerts, a list that is not a
    list, an unknown level word, an end time as text, no event name) is
    logged once for each shape: a renamed field would otherwise hide a real
    warning with nothing to show why."""
    raw = wx.get("alerts")
    stale = wx.get("alertsStale")
    if stale is not False:
        if stale is not True and raw:
            _weather_warn_once(f"alertsStale:{type(stale).__name__}",
                               "alerts are present but alertsStale is not true or false; no alert is shown")
        return None
    if raw is None:
        return None
    if not isinstance(raw, list):
        _weather_warn_once(f"alerts:{type(raw).__name__}", "alerts is not a list; no alert is shown")
        return None
    now = time.time()
    for a in raw:
        if not isinstance(a, dict):
            _weather_warn_once(f"alert:{type(a).__name__}", "an alert entry is not an object; it is skipped")
            continue
        level = a.get("level")
        level = level.strip().lower() if isinstance(level, str) else None
        if level in _ALERT_QUIET_LEVELS:
            continue
        if level not in _ALERT_LEVELS:
            _weather_warn_once(f"alert:level:{str(a.get('level'))[:24]}",
                               f"an alert has a level this card does not know ({str(a.get('level'))[:24]!r}); it is skipped")
            continue
        event = _short_text(a.get("event"), 40)
        if event is None:
            _weather_warn_once("alert:event", "an alert has no event name; it is skipped")
            continue
        until = a.get("until")
        if until is not None:
            if not _real(until):
                # an end time we cannot read: do not guess it is live
                _weather_warn_once(f"alert:until:{type(until).__name__}",
                                   "an alert's end time is not a number of seconds; it is skipped")
                continue
            if until <= now:
                continue
            until = float(until)
        return {"event": event, "level": level, "until": until}
    return None


def _weather_cardinal(value):
    """A compass point ("SE", "NNW") or None."""
    if isinstance(value, str) and re.fullmatch(r"[NESW]{1,3}", value.strip().upper()):
        return value.strip().upper()
    return None


# WMO weather codes (what Open-Meteo sends) as the words the card draws a mark
# from. A code not listed here gives no words, and the card draws a plain mark.
_WMO_WORDS = {
    **dict.fromkeys((0, 1), "Clear"), 2: "Partly Cloudy", 3: "Overcast",
    **dict.fromkeys((45, 48), "Fog"),
    **dict.fromkeys((51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82), "Rain"),
    **dict.fromkeys((71, 73, 75, 77, 85, 86), "Snow"),
    **dict.fromkeys((95, 96, 99), "Thunderstorm"),
}


def _almanac_days(wx: dict) -> list:
    """``dailyForecast`` rows made from ``fcDaily`` (``{"day": "THU", "today":
    true, "hi": 48, "lo": 41, "code": 61, "pp": 95}``), or ``[]``. The card
    calls the first column "Today", so the first row has to be the one the
    feed marks ``today``. A stale forecast gives none, as on the Almanac's
    own page."""
    rows = wx.get("fcDaily")
    if not rows or _forecast_stale(wx):
        return []
    if not isinstance(rows, list) or any(not isinstance(r, dict) for r in rows):
        _weather_warn_once("fcDaily:rows", "fcDaily is not a list of rows; the 5-day strip stays hidden")
        return []
    if rows[0].get("today") is not True:
        _weather_warn_once("fcDaily:today", "the first fcDaily row is not marked today; the 5-day strip stays hidden")
        return []
    out = []
    if not _real(rows[0].get("hi")) and not _real(rows[0].get("lo")):
        return []   # the strip drops such a day, and tomorrow would be called Today
    for r in rows:
        day, code = r.get("day"), r.get("code")
        out.append({"day": day.strip().title() if isinstance(day, str) else None,
                    "hi": r.get("hi"), "lo": r.get("lo"),
                    "cond": _WMO_WORDS.get(code) if _real(code) else None})
    return out


def _almanac_series(wx: dict, now: float):
    """A ``tempSeries`` made from the temperature right now and ``fcHourly``
    (``[[epoch, temp, ...], ...]``, on the hour, from the current one on), or
    None. There is no past in that feed, so the chart starts at "now". The
    card places each point by its position, so the chart ends at the first
    missing hour: past a gap every hour would sit at the wrong time."""
    raw, temp = wx.get("fcHourly"), wx.get("temp")
    if not raw or not _real(temp) or _forecast_stale(wx):
        return None
    ahead = []
    for e in raw if isinstance(raw, list) else [None]:
        if not isinstance(e, (list, tuple)) or len(e) < 2 or not _real(e[0]) or not _real(e[1]):
            _weather_warn_once("fcHourly:shape", "fcHourly is not a list of [time, temperature]; "
                                                 "the temperature chart stays hidden")
            return None
        if e[0] > now:
            ahead.append((e[0], e[1]))
    if not ahead or ahead[0][0] - now > 3600:
        _weather_warn_once("fcHourly:next", "fcHourly has nothing for the next hour (is this computer's clock "
                                            "right?); the temperature chart stays hidden")
        return None
    temps, last = [temp], None
    for t, v in ahead[:23]:
        if last is not None and t - last != 3600:
            break
        temps.append(v)
        last = t
    return {"temps": temps, "nowIndex": 0}


def _weather_adopt(wx, now: float | None = None) -> dict:
    """The feed, with the three things Weather Almanac spells its own way
    filled in under the names the card reads (docs/weather-feed.md). A feed
    that has a key of its own keeps it, whatever is in it."""
    if not isinstance(wx, dict):
        raise ValueError("wx.json is not an object")
    out = dict(wx)
    if "dailyForecast" not in wx:
        days = _almanac_days(wx)
        if days:
            out["dailyForecast"] = days
    if "tempSeries" not in wx:
        series = _almanac_series(wx, time.time() if now is None else now)
        if series:
            out["tempSeries"] = series
    # its ``ts`` keeps ticking when the station goes quiet; this is the reading's own age
    if "weatherStale" not in wx and _real(wx.get("obsAgeSec")):
        out["weatherStale"] = wx["obsAgeSec"] > WEATHER_FROZEN_S
    return out


def _weather_forecast(wx: dict) -> list:
    """Daily forecast for the weather card's 5-day strip, from the feed's
    ``dailyForecast`` — a list of ``{day, hi, lo, cond}`` dicts, today first (see
    docs/weather-feed.md for the full contract). Normalizes each entry and keeps
    at most 7 (the card shows 5); an absent or malformed array yields ``[]`` and
    the strip hides (the frontend needs >= 2 usable days). Each day also gets
    ``pp``, its chance of rain, when ``fcDaily`` lines up (_weather_day_pops).

    A daily forecast is OPTIONAL: the single-station feed did not carry one as of
    2026-08-24, and older feeds won't either, so a missing key is SILENT — unlike
    the always-expected ``tempSeries`` (``_weather_spark``), whose absence logs
    loudly. Accepts a couple of obvious aliases (``high``/``low``,
    ``conditions``) so a slightly different producer shape still works; the names
    in the contract are what to emit."""
    raw = wx.get("dailyForecast")
    if not isinstance(raw, list):
        return []

    def _num(v):
        # bool is an int subclass — exclude it so True never reads as 1°
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

    out = []
    pops = _weather_day_pops(wx, raw[:7])
    for i, d in enumerate(raw[:7]):
        if not isinstance(d, dict):
            continue
        hi = _num(d.get("hi", d.get("high")))
        lo = _num(d.get("lo", d.get("low")))
        # a day with neither end is nothing to show — drop it (the frontend does
        # the same), so it can't leave a dashed-out "– –" column
        if hi is None and lo is None:
            continue
        day = d.get("day")
        cond = d.get("cond", d.get("conditions"))
        out.append({
            "day": str(day) if day is not None else None,
            "hi": hi,
            "lo": lo,
            "cond": str(cond) if cond is not None else None,
            "pp": pops[i] if i < len(pops) else None,
        })
    # ABSENT dailyForecast is silent (handled above — a daily forecast is
    # optional). But a PRESENT, non-empty array that yields nothing means the
    # producer wired the wrong shape (temps under an unrecognized key, a list of
    # scalars, ...): the operator adds forecast data, sees no strip, and has
    # nothing to debug. Say so LOUDLY — the same discipline _weather_spark uses
    # for a present-but-malformed tempSeries, and the exact silent-blank-on-
    # shape-drift trap the hourlyTemps bug set (see docs/weather-feed.md).
    if raw and not out:
        log.warning("weather feed dailyForecast has %d entr%s but none were "
                    "usable (bad keys/shape? expected {day,hi,lo,cond} — see "
                    "docs/weather-feed.md); 5-day strip stays hidden",
                    len(raw), "y" if len(raw) == 1 else "ies")
    return out


def _weather_widen_today(tile: dict, wx: dict) -> None:
    """Today's high is never below the temperature right now, nor its low above
    it. The feed widens its range to the hourly readings, but the current one
    is newer, so the card could say "48.2" beside "H 46.8". Changes ``tile`` in
    place, and the strip's first day too, but only when that day really is
    today: the feed's first row is marked today, both lists name the same day,
    and it was not dropped from the strip. A stale tile or a missing number is
    left as it is."""
    now = tile.get("temp")
    if tile.get("stale") or not _real(now):
        return
    if _real(tile.get("high")):
        tile["high"] = max(tile["high"], now)
    if _real(tile.get("low")):
        tile["low"] = min(tile["low"], now)
    if not tile.get("forecast") or _forecast_stale(wx):
        return
    rows, first = wx.get("fcDaily"), tile["forecast"][0]
    row = rows[0] if isinstance(rows, list) and rows else None
    raw = wx["dailyForecast"][0]
    if not isinstance(row, dict) or row.get("today") is not True \
            or not isinstance(raw, dict) or not isinstance(raw.get("day"), str) or raw["day"] != first["day"]:
        return
    when = _iso_day(first["day"])
    same = when == _iso_day(row.get("date")) if when is not None else \
        first["day"].strip()[:3].lower() == str(row.get("day")).strip()[:3].lower() != ""
    if not same:
        return
    if _real(first["hi"]):
        first["hi"] = max(first["hi"], math.floor(now + 0.5))
    if _real(first["lo"]):
        first["lo"] = min(first["lo"], math.floor(now + 0.5))


async def weather_tile(client, cfg) -> dict:
    base = cfg.weather_base
    if not base:
        return {"available": False}   # weather proxy off; no fetch attempted
    cached = _weather_cache.get(base)
    if cached is not None and cached[0] > time.monotonic():
        return cached[1]
    try:
        r = await client.get(f"{base}/wx.json", timeout=TIMEOUT)
        r.raise_for_status()
        wx = r.json()
        # Build the trimmed shape INSIDE the try: a flaky LAN device can serve
        # valid-but-non-dict JSON (``[]``, ``null``, a scalar, an error string),
        # which would make wx.get(...) raise AttributeError. Catching it here
        # keeps the fail-soft contract (never a 500) instead of letting it
        # propagate out of the route.
        wx = _weather_adopt(wx)
        spark = _weather_spark(wx)
        result = {
            "available": True,
            "temp": wx.get("temp"),
            "unit": wx.get("tempUnit"),
            "conditions": wx.get("conditions"),
            "feels": wx.get("feelsLike"),
            "feels_desc": wx.get("feelsDesc"),
            "low": wx.get("fcLow"),
            "high": wx.get("fcHigh"),
            "uv": wx.get("uvIndex"),
            "uv_desc": wx.get("uvDesc"),
            "aqi": wx.get("aqi"),
            "aqi_cat": wx.get("aqiCategory"),
            "humidity": wx.get("humidity"),
            "dew_point": wx.get("dewPoint"),
            "spark": spark["temps"],
            "spark_now": spark["now"],
            # 5-day daily forecast strip (weather card foot). Empty until the
            # feed grows a `dailyForecast` array (see docs/weather-feed.md); the
            # card hides the strip below 2 days, so [] is a valid steady state.
            "forecast": _weather_forecast(wx),
            "stale": True if _weather_frozen(wx) else wx.get("weatherStale"),
            # Sky-scene inputs (verified against the live feed 2026-08-17):
            # sunrise/sunset are "HH:MM" local strings (normalized from the
            # feed's 24- or 12-hour clock by _clock_24h) that drive the sky's
            # dawn/day/dusk/night phase (absent -> the frontend's fixed civil
            # boundaries); moonPhase is a name ("Waxing Crescent") and
            # moonIllum a lit percentage that shape the drawn moon (absent ->
            # a full disc).
            "sunrise": _feed_clock(wx, "sunrise"),
            "sunset": _feed_clock(wx, "sunset"),
            "moon_phase": wx.get("moonPhase"),
            "moon_illum": wx.get("moonIllum"),
            # a seasonal look leans its leaves or snow in a real wind (sky.js):
            # the average, since one gust is over before the page hears of it
            "wind": next((v for v in (wx.get("windAvg"), wx.get("windSpd"))
                          if isinstance(v, (int, float)) and not isinstance(v, bool)), None),
            "wind_unit": wx.get("windUnit"),
            # the gust is often null (calm air has none); the card then says
            # where the wind is from instead
            "wind_gust": wx.get("windGust") if _real(wx.get("windGust"))
            and wx.get("windGust") >= 0 else None,
            "wind_dir": _weather_cardinal(wx.get("windCardinal")),
            # hourly chance of rain for the chart, [[end-of-hour epoch, %], ...]
            "rain": _weather_rain(wx),
            # a frozen feed's alert list is as old as the rest of it
            "alert": None if _weather_frozen(wx) else _weather_alert(wx),
        }
        # A 200-but-empty upstream ({}, {"error": "warming up"}, temp
        # missing/null) would paint an all-dashes card that still looks LIVE.
        # Treat a non-finite temp as offline so it is neither shown as good nor
        # cached as good. bool is an int subclass — exclude it explicitly.
        temp = result.get("temp")
        if not isinstance(temp, (int, float)) or isinstance(temp, bool):
            _note_error("weather", "wx.json has no usable temp")
            return {"available": False}
        _weather_widen_today(result, wx)
        if not result["spark"]:
            # A valid temp but no chart series is exactly the silent failure that
            # hid the temp chart for weeks (the old code read a feed key that
            # never existed). Say so LOUDLY so the next feed-shape drift is caught
            # in the logs instead of just quietly blanking the chart.
            log.warning("weather feed has a valid temp but no usable tempSeries "
                        "(temp chart hidden); wx keys: %s", sorted(wx)[:20])
    except Exception as e:
        log.warning("weather tile wx.json unavailable: %s", e)
        _note_error("weather", e)
        return {"available": False}   # not cached: retry on the next poll
    # wx.json's `ts` is when the weather adapter wrote it (epoch seconds).
    _note_ok("weather", _epoch(wx.get("ts")))
    _weather_cache[base] = (time.monotonic() + WEATHER_TTL, result)
    return result


# Printer AMS shape limits: an H2D takes up to four AMS units plus AMS HTs;
# anything past these is a bad upstream, not a bigger printer.
AMS_MAX_UNITS = 8
AMS_MAX_TRAYS = 4
_HEX_COLOR = re.compile(r"#[0-9A-Fa-f]{6}")   # used with fullmatch only


def _short_text(value, limit: int = 24):
    """A display string from the rollup, or None. Non-strings (a flaky
    upstream's number or dict) are dropped, never str()-ed into the card."""
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()[:limit]


# "no error" as some upstreams spell it; anything else non-empty is a code
_NO_ERROR_WORDS = {"none", "null", "n/a", "na", "false", "ok", "-", "--", "no",
                   "no error", "no_error", "normal"}
# a Bambu code: up to 8 hex digits, optionally 0x-prefixed or in the
# 4-4 dashed form the wall itself prints ("0300-8001"); nothing looser, so a
# stray sign or space never turns into a made-up code
_HEX_CODE = re.compile(r"(?:0[xX])?([0-9A-Fa-f]{1,8}|[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4})")
_error_warned: set = set()


def _warn_error_code_once(value) -> None:
    """Log an unexpected printer error code once per distinct value, not on
    every 30 s fleet poll."""
    key = repr(value)[:64]
    if key not in _error_warned:
        _error_warned.add(key)
        log.warning("fleet tile: unexpected printer error code %s", key)


def _error_code(value):
    """The printer's error code for the card, or None for "no error".

    The fleet console sends Bambu's print_error as 8 hex digits (its
    printer-words.ts), and an int is the same number before formatting.
    Zero, nothing, or a "no error" word means no error. A non-empty code in
    some other text shape is still an error, so it is passed on as text
    (and logged once) rather than dropped, which would show a failing
    printer as fine. A value that can't be a Bambu code at all (a list, an
    out-of-range or fractional number) is logged and left off the card:
    showing it would be a made-up code."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")) or not value.is_integer():
            _warn_error_code_once(value)
            return None
        value = int(value)   # 3008001.0 is the same code
    if isinstance(value, int):
        if value == 0:
            return None
        if 0 < value < 2**32:
            return f"{value:08X}"
        _warn_error_code_once(value)
        return None
    if not isinstance(value, str):
        _warn_error_code_once(value)
        return None
    text = value.strip()
    # zero in any length or spelling is no error
    if not text or text.lower() in _NO_ERROR_WORDS or re.fullmatch(r"(?:0[xX])?0+", text):
        return None
    m = _HEX_CODE.fullmatch(text)
    if m:
        n = int(m.group(1).replace("-", ""), 16)
        return None if n == 0 else f"{n:08X}"
    _warn_error_code_once(text)
    return text[:16]


def _finite(value):
    """A real number (not bool, not NaN/inf) or None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if value == value and abs(value) != float("inf") else None


def _printer_ams(raw) -> list:
    """The rollup's AMS list trimmed to the card's needs: unit id, humidity,
    and per slot {slot, loaded, type, color, name, remainPercent, active}.
    Every field is checked here, not passed through, because `color` lands
    in an inline style: only a literal ``#RRGGBB`` survives. A malformed
    unit or slot is dropped on its own; a non-list is an empty AMS, never a
    reason to mark the tile unavailable."""
    if not isinstance(raw, list):
        return []
    units = []
    for unit in raw[:AMS_MAX_UNITS]:
        if not isinstance(unit, dict) or not isinstance(unit.get("trays"), list):
            continue
        uid = _finite(unit.get("id"))
        if uid is None or uid != int(uid) or uid < 0:
            continue
        humidity = _finite(unit.get("humidityPercent"))
        trays = []
        for tray in unit["trays"][:AMS_MAX_TRAYS]:
            if not isinstance(tray, dict):
                continue
            slot = _finite(tray.get("slot"))
            if slot is None or slot != int(slot) or slot < 0:
                continue
            loaded = tray.get("loaded") is True
            color = tray.get("color")
            remain = _finite(tray.get("remainPercent"))
            trays.append({
                "slot": int(slot),
                "loaded": loaded,
                "type": _short_text(tray.get("type"), 12) if loaded else None,
                "color": color if loaded and isinstance(color, str)
                and _HEX_COLOR.fullmatch(color) else None,
                "name": _short_text(tray.get("name")) if loaded else None,
                "remainPercent": remain if loaded and remain is not None
                and 0 <= remain <= 100 else None,
                "active": loaded and tray.get("active") is True,
            })
        units.append({
            "id": int(uid),
            "humidityPercent": humidity if humidity is not None
            and 0 <= humidity <= 100 else None,
            "trays": trays,
        })
    return units


async def fleet_tile(client, cfg) -> dict:
    """Proxy the separate fleet console app's compact rollup into a
    trimmed, fail-soft tile: ``{available, label?, fleet: {health, hostsUp,
    hostsTotal, worstProblem, alerts, cpuPercent, memPercent,
    storageUsedBytes, storageTotalBytes, hottestTempF}, internet: {up,
    downMbps, upMbps}, printer: {health, state, job, progressPercent,
    remainingMinutes, nozzleF, bedF, online, nozzleTargetF, bedTargetF,
    chamberF, layerCurrent, layerTotal, speed, stage, errorCode, ams}}``.
    The printer's text fields and its ``ams`` list are the exception to
    "passed through as-is": they are checked and trimmed (``_short_text``,
    ``_printer_ams``) because a color lands in an inline style. ``label`` is only present
    when ``fleet.label`` is set in config - it rides straight through to the
    card header (``renderFleet``/``fleetCardHtml`` fall back to "Fleet" when
    it's absent).

    Upstream: ``GET {fleet.base}/api/rollup`` -> ``{generatedAt, fleet:
    {...}, internet: {...}, printer: {...}}``. Each sub-block is trimmed to
    exactly the fields above (extra upstream keys, and ``generatedAt``
    itself, are dropped, never passed through); values are passed through
    as-is with no type coercion, so a flaky upstream serving a wrong-typed
    field (a number where a string state belongs, and vice versa) degrades
    the display, not the tile; the laundry lesson: never let a value's TYPE
    raise out of a fail-soft proxy. Every new numeric vital is nullable: the
    card renders a missing one as "n/a", never as 0.

    The ``internet`` sub-block is soft: a missing/non-dict ``internet`` is
    normalized to all-null (the card just omits the internet line), it does
    NOT make the tile unavailable. Only ``fleet``/``printer`` are required.

    Returns ``{"available": False}`` when ``fleet`` is unset, the fetch
    fails, the body isn't a dict, or either ``fleet``/``printer`` sub-block
    is missing/non-dict — never raises (the route has no global exception
    handler, so a raise would 500). Errors are never cached, so a transient
    blip retries on the next poll.

    The ``try`` only wraps the actual fetch/decode and the explicit
    ``ValueError`` guards below (a flaky LAN app can serve valid-but-non-dict
    JSON, or a dict missing the fleet/printer sub-blocks). The result dict
    itself is built AFTER the try, once those guards have already proven
    ``raw_fleet``/``raw_printer`` are dicts — so a bug in that construction
    surfaces as a real exception instead of being silently swallowed as
    "unavailable" by an overly broad catch."""
    fleet_cfg = getattr(cfg, "fleet", None)
    if not fleet_cfg:
        return {"available": False}   # fleet proxy off; no fetch attempted
    base = fleet_cfg["base"]
    cached = _fleet_cache.get(base)
    if cached is not None and cached[0] > time.monotonic():
        return cached[1]
    try:
        r = await client.get(f"{base}/api/rollup", timeout=TIMEOUT)
        r.raise_for_status()
        body = r.json()
        if not isinstance(body, dict):
            raise ValueError(f"non-dict body {type(body).__name__}")
        raw_fleet = body.get("fleet")
        raw_printer = body.get("printer")
        if not isinstance(raw_fleet, dict) or not isinstance(raw_printer, dict):
            raise ValueError("rollup missing fleet/printer block")
    except (httpx.HTTPError, ValueError, json.JSONDecodeError) as e:
        log.warning("fleet tile /api/rollup unavailable: %s", e)
        _note_error("fleet", e)
        return {"available": False}   # not cached: retry on the next poll
    # internet is a SOFT sub-block: a missing/non-dict one is muted (all-null),
    # never a reason to mark the whole tile unavailable; the card just omits
    # the internet line. Only fleet/printer are hard-required (guarded above).
    raw_internet = body.get("internet")
    if not isinstance(raw_internet, dict):
        raw_internet = {}
    result = {
        "available": True,
        "fleet": {
            "health": raw_fleet.get("health"),
            "hostsUp": raw_fleet.get("hostsUp"),
            "hostsTotal": raw_fleet.get("hostsTotal"),
            "worstProblem": raw_fleet.get("worstProblem"),
            "alerts": raw_fleet.get("alerts"),
            "cpuPercent": raw_fleet.get("cpuPercent"),
            "memPercent": raw_fleet.get("memPercent"),
            "storageUsedBytes": raw_fleet.get("storageUsedBytes"),
            "storageTotalBytes": raw_fleet.get("storageTotalBytes"),
            "hottestTempF": raw_fleet.get("hottestTempF"),
        },
        "internet": {
            "up": raw_internet.get("up"),
            "downMbps": raw_internet.get("downMbps"),
            "upMbps": raw_internet.get("upMbps"),
        },
        "printer": {
            "health": raw_printer.get("health"),
            "state": raw_printer.get("state"),
            "job": raw_printer.get("job"),
            "progressPercent": raw_printer.get("progressPercent"),
            "remainingMinutes": raw_printer.get("remainingMinutes"),
            "nozzleF": raw_printer.get("nozzleF"),
            "bedF": raw_printer.get("bedF"),
            "online": raw_printer.get("online"),
            "nozzleTargetF": raw_printer.get("nozzleTargetF"),
            "bedTargetF": raw_printer.get("bedTargetF"),
            "chamberF": raw_printer.get("chamberF"),
            "layerCurrent": raw_printer.get("layerCurrent"),
            "layerTotal": raw_printer.get("layerTotal"),
            "speed": _short_text(raw_printer.get("speed")),
            "stage": _short_text(raw_printer.get("stage"), 48),
            "errorCode": _error_code(raw_printer.get("errorCode")),
            "ams": _printer_ams(raw_printer.get("ams")),
        },
    }
    if fleet_cfg.get("label"):
        result["label"] = fleet_cfg["label"]
    _note_ok("fleet", _epoch(body.get("generatedAt")))
    _fleet_cache[base] = (time.monotonic() + FLEET_TTL, result)
    return result


# --- laundry (washer/dryer via Home Assistant) -----------------------------
#
# Phase sets for the lg_thinq "Current status" enum, verified live against
# HA 2026.8.1 + an LG washer/dryer pair (2026-08-17). A state none of these
# sets has seen (firmware vocabulary drift) fails toward "running" when a
# finish time exists — never hide an active cycle — and to "idle" otherwise
# (see _laundry_phase).
LAUNDRY_DONE = {"end"}
LAUNDRY_PAUSED = {"pause", "frozen_prevent_pause", "rinse_hold"}
LAUNDRY_IDLE = {"initial", "power_off", "frozen_prevent_initial"}
LAUNDRY_ERROR = {"error"}
# HA's own not-a-reading states (integration lost the appliance / entity gone)
LAUNDRY_GONE = {"unknown", "unavailable", ""}
# The in-cycle vocabulary observed on the live pair.
LAUNDRY_RUNNING = {
    "running", "spinning", "rinsing", "prewash", "detecting", "drying",
    "cooling", "wrinkle_care", "refreshing", "add_drain", "detergent_amount",
    "frozen_prevent_running",
}


def _laundry_phase(status: str | None, finishes_at: str | None) -> str:
    s = str(status or "").strip().lower()   # str(): a non-string state must not raise
    if s in LAUNDRY_GONE:
        return "offline"
    if s in LAUNDRY_DONE:
        return "done"
    if s in LAUNDRY_PAUSED:
        return "paused"
    if s in LAUNDRY_ERROR:
        return "error"
    if s in LAUNDRY_IDLE:
        return "idle"
    if s == "reserved":          # delayed start scheduled, drum not yet moving
        return "reserved"
    if s in LAUNDRY_RUNNING:
        return "running"
    # An unrecognized status (firmware vocabulary drift) fails toward
    # "running" when a FUTURE finish time exists — never hide an active
    # cycle — and "idle" otherwise. Future matters: remaining-time sensors
    # that latch their last value instead of going unknown would otherwise
    # pin an off machine in a perpetual tumbling "Any minute".
    log.warning("laundry: unrecognized status %r (phase from finish time)", s)
    return "running" if _laundry_future(finishes_at) else "idle"


def _laundry_minutes_to(iso: str | None) -> float | None:
    """Signed minutes from now until the ISO instant (negative = already
    passed). None for anything unparseable — and for naive (no offset)
    timestamps, which cannot honestly be compared to now."""
    if not iso:
        return None
    try:
        t = dt.datetime.fromisoformat(iso)
    except ValueError:
        return None
    if t.tzinfo is None:
        return None
    return (t - dt.datetime.now(dt.timezone.utc)).total_seconds() / 60.0


def _laundry_future(iso: str | None) -> bool:
    """True iff the instant parses and lies in the future. NOT the negation
    of _laundry_past: both are False for naive/unparseable timestamps."""
    mt = _laundry_minutes_to(iso)
    return mt is not None and mt > 0


def _laundry_past(iso: str | None) -> bool:
    """True iff the instant parses and has already passed."""
    mt = _laundry_minutes_to(iso)
    return mt is not None and mt <= 0


def _laundry_ts(raw: object) -> str | None:
    """An HA timestamp state, validated: the ISO string as-is when it parses,
    else None. HA reports 'unknown'/'unavailable' as states too — those are
    not timestamps. Non-strings (a flaky upstream serving a number/null) are
    refused here rather than raising TypeError out of the fail-soft tile."""
    if not isinstance(raw, str) or not raw or raw in LAUNDRY_GONE:
        return None
    try:
        dt.datetime.fromisoformat(raw)
    except ValueError:
        return None
    return raw


def _laundry_minutes(raw: object) -> float | None:
    """A cycle-length sensor state ("54", "104.0") as minutes, or None. Zero,
    negative and absurd (> a day) values are refused: lg_thinq reports 0 and
    `unknown` when the machine is off, and neither is a cycle length."""
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return None
    return v if 0 < v <= 24 * 60 else None


# How far BEFORE the status went to "error" an error event may have fired and
# still describe this error episode (the event and the status arrive as two
# separate pushes, in either order). Older events are a previous episode.
LAUNDRY_ERROR_EVENT_WINDOW_MIN = 10.0
_ERROR_CODE_RE = re.compile(r"^[a-z0-9_]{1,64}$")


def _laundry_error_code(event: dict | None, status_since: str | None) -> str | None:
    """The error type from an HA event entity (state = when it fired,
    attributes.event_type = which error), only if it belongs to the CURRENT
    error episode. None when unknown: the card then says the generic thing
    rather than naming a stale fault the machine has since cleared."""
    if not event:
        return None
    fired = _laundry_ts(event.get("state"))
    attrs = event.get("attributes")
    code = attrs.get("event_type") if isinstance(attrs, dict) else None
    if not fired or not isinstance(code, str) or not _ERROR_CODE_RE.match(code):
        return None
    if not status_since:
        return None          # can't tell this episode from an old one
    try:
        gap = (dt.datetime.fromisoformat(status_since)
               - dt.datetime.fromisoformat(fired)).total_seconds() / 60.0
    except TypeError:        # one naive, one aware: can't be ordered
        return None
    if gap > LAUNDRY_ERROR_EVENT_WINDOW_MIN:
        return None
    return code


# Entities currently in a warned-about outage — failure logging is EDGE-
# triggered (one warning going down, one info coming back) because the 5s
# background watcher would otherwise turn a prolonged HA outage into ~48
# warning lines a minute, drowning the log used to diagnose that very
# outage (and burying any one-time crash line under the flood).
_ha_warned: set[str] = set()
# Entities whose failure was a CREDENTIAL rejection, latched separately so the
# one-and-only ERROR line isn't re-armed by an unrelated blip in between.
_ha_auth_failed: set[str] = set()
# How many consecutive credential rejections before we call it a rejected
# token. HA's own ip_ban and any reverse proxy in front of it also answer 403,
# and a one-off from those heals on the next poll; a genuinely revoked token
# produces one of these every LAUNDRY_WATCH_S for as long as it stays revoked.
HA_AUTH_STRIKES = 3
_ha_auth_strikes: dict[str, int] = {}


def laundry_auth_rejected() -> bool:
    """True while Home Assistant is rejecting our token (not merely failing).
    The registry reads this so the settings row can say "reconnect" for a
    REVOKED token, not just a missing one."""
    return bool(_ha_auth_failed)


async def _ha_state(client, base: str, token: str, entity: str) -> dict | None:
    """One HA entity state, or None on any failure (auth, LAN, non-dict body).
    Failures are per-entity so one flaky sensor can't sink the whole card, and
    a rejected token is told apart from a transient outage (see below)."""
    try:
        r = await client.get(f"{base}/api/states/{entity}", timeout=TIMEOUT,
                             headers={"Authorization": f"Bearer {token}"})
        r.raise_for_status()
        body = r.json()
        if not isinstance(body, dict):
            raise ValueError(f"non-dict body {type(body).__name__}")
    except Exception as e:
        # A credential error is NOT transient: a revoked, expired or wrong
        # token returns 401/403 on every future call too, so the "quiet until
        # it recovers" treatment below would bury a permanently dead card under
        # one warning that reads exactly like HA rebooting for 20 seconds.
        # Those get their own latch and ERROR level; everything else (LAN
        # blips, HA restarts, a renamed entity's 404) keeps the quiet path.
        status = getattr(getattr(e, "response", None), "status_code", None)
        if status in (401, 403):
            strikes = _ha_auth_strikes.get(entity, 0) + 1
            _ha_auth_strikes[entity] = strikes
            if strikes >= HA_AUTH_STRIKES and entity not in _ha_auth_failed:
                _ha_auth_failed.add(entity)
                log.error("laundry: Home Assistant has rejected our token for "
                          "%s %d times in a row (HTTP %s). A revoked or "
                          "expired HA_TOKEN looks exactly like this and will "
                          "not recover on its own; the card reads "
                          "'unavailable' until it is replaced.",
                          entity, strikes, status)
            elif strikes < HA_AUTH_STRIKES:
                log.warning("laundry: Home Assistant refused our token for %s "
                            "(HTTP %s); retrying before calling it revoked",
                            entity, status)
            return None
        _ha_auth_strikes.pop(entity, None)   # a non-auth failure breaks the run
        if entity not in _ha_warned:
            _ha_warned.add(entity)
            log.warning("laundry: HA state %s unavailable: %s "
                        "(quiet until it recovers)", entity, e)
        else:
            log.debug("laundry: HA state %s still unavailable: %s", entity, e)
        return None
    _ha_auth_strikes.pop(entity, None)
    if entity in _ha_auth_failed:
        _ha_auth_failed.discard(entity)
        # WARNING, not INFO: the alert it closes is an ERROR, and a box running
        # at LOG_LEVEL=WARNING would otherwise show the incident and never its
        # resolution.
        log.warning("laundry: Home Assistant accepted our token for %s again",
                    entity)
    if entity in _ha_warned:
        _ha_warned.discard(entity)
        log.info("laundry: HA state %s recovered", entity)
    return body


async def laundry_tile(client, cfg, token: str) -> dict:
    """Washer/dryer status proxied from Home Assistant into a trimmed,
    fail-soft tile: ``{available, machines: [{id, label, kind, phase, status,
    finishes_at, status_since, total_min, starts_at, error}]}``.

    Per machine, two entity reads (concurrent across all machines): the
    Current-status enum drives ``phase`` (running / paused / done / idle /
    reserved / error / offline) with the raw ``status`` passed through for the
    label; the Remaining-time timestamp sensor becomes ``finishes_at`` (an
    absolute ISO "finishes at" moment — the frontend counts down against it
    live between polls). ``status_since`` is the status entity's
    ``last_changed``, so a machine sitting in "end" carries WHEN it finished.

    A failed status read marks that machine ``offline``; a failed remaining
    read only drops ``finishes_at``. The optional entities (see config.py)
    only ever add detail: ``total_min`` (cycle length, read every poll when
    configured), ``starts_at`` (read only while ``reserved``) and ``error``
    (the error event's type, read only while in ``error``); a failed or
    absent read leaves them None. Only the whole-HA case — every status
    read failing at once — returns ``{"available": False}``, and errors are
    never cached, so a transient blip retries on the next poll."""
    laundry = getattr(cfg, "laundry", None)
    token = (token or "").strip()   # a whitespace-only token is NO token: it
    if not laundry or not token:    # would otherwise reach HA as a malformed
        return {"available": False}  # header, and the app would report the
                                     # opposite ("HA_TOKEN is empty") in its log
    base = laundry["ha_base"]
    cached = _laundry_cache.get(base)
    if cached is not None and cached[0] > time.monotonic():
        return cached[1]
    machines = laundry["machines"]
    async def _none():
        return None

    def _opt(m, key):
        return (_ha_state(client, base, token, m[key]) if m.get(key)
                else _none())

    fetches = []
    for m in machines:
        fetches.append(_ha_state(client, base, token, m["status_entity"]))
        fetches.append(_ha_state(client, base, token, m["remaining_entity"]))
        fetches.append(_opt(m, "total_entity"))
    states = await asyncio.gather(*fetches)
    out = []
    any_status = False
    for i, m in enumerate(machines):
        st, rem, tot = states[3 * i], states[3 * i + 1], states[3 * i + 2]
        status = st.get("state") if st else None
        finishes = _laundry_ts(rem.get("state") if rem else None)
        if st is not None:
            any_status = True
        phase = _laundry_phase(status, finishes)
        out.append({
            "id": m["id"], "label": m["label"], "kind": m["kind"],
            "phase": phase,
            "status": str(status or "").strip().lower() or None,
            "finishes_at": finishes,
            "status_since": _laundry_ts(st.get("last_changed") if st else None),
            "total_min": _laundry_minutes(tot.get("state") if tot else None),
            "starts_at": None,
            "error": None,
        })
    # Phase-dependent detail, second round: only the machines that need it,
    # so a normal poll costs no extra HA reads.
    extra = []
    for m, o in zip(machines, out):
        if o["phase"] == "reserved" and m.get("start_entity"):
            extra.append((o, "starts_at",
                          _ha_state(client, base, token, m["start_entity"])))
        elif o["phase"] == "error" and m.get("error_entity"):
            extra.append((o, "error",
                          _ha_state(client, base, token, m["error_entity"])))
    if extra:
        got = await asyncio.gather(*(f for _, _, f in extra))
        for (o, key, _), body in zip(extra, got):
            if key == "starts_at":
                o["starts_at"] = _laundry_ts(body.get("state") if body else None)
            else:
                o["error"] = _laundry_error_code(body, o["status_since"])
    if not any_status:
        # HA itself is unreachable (or the token is dead): the whole card is
        # offline. Not cached, so recovery shows on the next poll.
        return {"available": False}
    result = {"available": True, "machines": out}
    _laundry_cache[base] = (time.monotonic() + LAUNDRY_TTL, result)
    return result


async def camera_snapshot(client, cfg, src: str = "cam") -> tuple[bytes, str] | None:
    """One JPEG from go2rtc for stream `src`, or None when the camera is not
    live. Single-flight plus a CAMERA_TTL cache of good frames (see above)."""
    key = (cfg.go2rtc_base, src)
    hit = _camera_cache.get(key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    loop = asyncio.get_running_loop()
    task = _camera_inflight.get(key)
    # A task from another event loop (a test's finished asyncio.run) can never
    # complete here; start a fresh fetch instead of awaiting it forever.
    if task is None or task.get_loop() is not loop:
        task = loop.create_task(_camera_fetch(client, cfg, src))
        _camera_inflight[key] = task

        def _done(t, key=key):
            if _camera_inflight.get(key) is t:
                del _camera_inflight[key]
        task.add_done_callback(_done)
    # shield: one caller giving up (its browser went away) must not cancel the
    # fetch the other callers are still waiting on.
    return await asyncio.shield(task)


async def _camera_fetch(client, cfg, src: str) -> tuple[bytes, str] | None:
    base = cfg.go2rtc_base
    try:
        r = await client.get(f"{base}/api/frame.jpeg",
                             params={"src": src}, timeout=CAMERA_TIMEOUT)
    except httpx.ConnectError as e:
        # go2rtc itself is not answering: every tile goes offline. Warn once
        # when that starts (and once when it ends, below).
        if base not in _camera_unreachable:
            _camera_unreachable.add(base)
            log.warning("camera snapshots: go2rtc at %s is not answering: %s", base, e)
        return None
    except httpx.HTTPError as e:
        log.debug("camera %s snapshot unavailable: %s", src, e)
        return None
    if base in _camera_unreachable:
        _camera_unreachable.discard(base)
        log.info("camera snapshots: go2rtc at %s is answering again", base)
    # debug, not warning, for a camera that is off or asleep: it answers this
    # way (an error status, an empty body) on every probe, and the tile
    # already shows it as offline. Anything that is not an HTTP error is a
    # bug and propagates (a 500 from the route, logged by the server).
    if r.status_code != 200:
        log.debug("camera %s snapshot unavailable: go2rtc answered %s", src, r.status_code)
        return None
    if not r.content:
        return None   # go2rtc 200s with an empty body when the camera
                      # behind it is down: that's offline
    result = (r.content, "image/jpeg")
    _camera_cache[(cfg.go2rtc_base, src)] = (time.monotonic() + CAMERA_TTL, result)
    return result
