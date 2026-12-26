import asyncio
import json
import logging
import time

import httpx
import pytest

from family_hub import tiles
from family_hub.config import Config


def cfg():
    return Config(climate_base="http://climate", weather_base="http://weather",
                  go2rtc_base="http://cam")


def make_client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def run_tile(coro_fn, handler):
    async def run():
        async with make_client(handler) as c:
            return await coro_fn(c, cfg())
    return asyncio.run(run())


# Synthetic /api/rooms + /api/humidity payloads — generic room labels only, no
# house data. "Outside" is a generic sensor label; it is included in the
# passthrough on purpose (Task 9 filters it in the frontend, not this proxy).
ROOMS_OK = {"available": True, "rooms": [
    {"name": "Living Room", "channel": 1, "temp_f": 71.0, "humidity": 48,
     "stale": False, "battery_low": False},
    {"name": "Garage", "channel": 2, "temp_f": 66.5, "humidity": 52,
     "stale": True, "battery_low": True},
    {"name": "Outside", "channel": 3, "temp_f": 84.0, "humidity": 40,
     "stale": False, "battery_low": False}]}
HUMIDITY_OK = {"indoor_rh": 45, "indoor_dp": 51.2, "outdoor_aqi": 30}


def test_climate_passes_a_room_trend_through_only_when_it_is_a_finite_number():
    """The card draws an arrow from trend_f, so anything that is not a real
    number must arrive as None: a string, a bool, NaN, an infinity, a list."""
    tiles.reset_caches()
    sent = [1.6, -2, 0, 0.2, None, "1.5", True, float("nan"), float("inf"), [1], {"f": 1}]
    want = [1.6, -2, 0, 0.2, None, None, None, None, None, None, None]

    def handler(req):
        if req.url.path == "/api/rooms":
            rooms = [{"name": f"Room {i}", "channel": i, "temp_f": 70, "humidity": 45,
                      "stale": False, "trend_f": v} for i, v in enumerate(sent)]
            # NaN and Infinity are not JSON, but a careless service writes them anyway
            body = json.dumps({"available": True, "rooms": rooms}, allow_nan=True)
            return httpx.Response(200, content=body, headers={"content-type": "application/json"})
        return httpx.Response(200, json=HUMIDITY_OK)
    t = run_tile(tiles.climate_tile, handler)
    assert [rm["trend_f"] for rm in t["rooms"]] == want
    assert all(rm["trend_f"] is None or type(rm["trend_f"]) in (int, float) for rm in t["rooms"])
    # and the tile still goes out as strict JSON (NaN would break the page's parse)
    json.dumps(t, allow_nan=False)


def test_climate_happy_maps_rooms_and_humidity():
    tiles.reset_caches()

    def handler(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json=ROOMS_OK)
        if req.url.path == "/api/humidity":
            return httpx.Response(200, json=HUMIDITY_OK)
        return httpx.Response(404)
    t = run_tile(tiles.climate_tile, handler)
    assert t["available"] is True
    # each room trimmed to name/channel/temp_f/humidity/stale/trend_f (no
    # battery_low); a service that sends no trend reads as none
    assert t["rooms"] == [
        {"name": "Living Room", "channel": 1, "temp_f": 71.0,
         "humidity": 48, "stale": False, "trend_f": None},
        {"name": "Garage", "channel": 2, "temp_f": 66.5,
         "humidity": 52, "stale": True, "trend_f": None},
        {"name": "Outside", "channel": 3, "temp_f": 84.0,
         "humidity": 40, "stale": False, "trend_f": None}]
    # the Outside sensor is PRESENT in the passthrough — T9 filters it, not T8
    assert any(rm["name"] == "Outside" for rm in t["rooms"])
    # stale flags survive per-room
    assert t["rooms"][1]["stale"] is True
    # indoor RH/DP come from the secondary /api/humidity fetch
    assert t["indoor_rh"] == 45
    assert t["indoor_dp"] == 51.2


def test_climate_humidity_down_still_returns_rooms_rh_dp_none():
    # The SECONDARY /api/humidity fetch fails: indoor_rh/indoor_dp degrade to
    # None but the rooms (the PRIMARY) still come through — a secondary failure
    # must NOT sink the whole card.
    tiles.reset_caches()

    def handler(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json=ROOMS_OK)
        return httpx.Response(500)   # /api/humidity down
    t = run_tile(tiles.climate_tile, handler)
    assert t["available"] is True
    assert len(t["rooms"]) == 3
    assert t["indoor_rh"] is None and t["indoor_dp"] is None


def test_climate_humidity_non_dict_body_degrades_to_none():
    # /api/humidity served as valid-but-non-dict JSON must degrade indoor_rh/dp
    # to None, not throw — the rooms still come through.
    tiles.reset_caches()

    def handler(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json=ROOMS_OK)
        return httpx.Response(200, json=[])   # non-dict humidity body
    t = run_tile(tiles.climate_tile, handler)
    assert t["available"] is True
    assert len(t["rooms"]) == 3
    assert t["indoor_rh"] is None and t["indoor_dp"] is None


def test_climate_non_dict_rooms_body_unavailable():
    # A flaky LAN device can serve valid-but-non-dict JSON from /api/rooms.
    # rooms.get(...) would raise AttributeError; the tile must fail soft.
    for body in ([], None, "error", 42):
        tiles.reset_caches()

        def handler(req, _b=body):
            if req.url.path == "/api/rooms":
                return httpx.Response(200, json=_b)
            return httpx.Response(404)
        assert run_tile(tiles.climate_tile, handler) == {"available": False}


def test_climate_rooms_list_and_items_guarded():
    # A non-list "rooms" -> empty list; non-dict room items are skipped. Neither
    # throws (which would 500 the route).
    tiles.reset_caches()

    def not_a_list(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json={"available": True, "rooms": "oops"})
        return httpx.Response(200, json=HUMIDITY_OK)
    t = run_tile(tiles.climate_tile, not_a_list)
    assert t["available"] is True and t["rooms"] == []

    tiles.reset_caches()

    def mixed_items(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json={"available": True, "rooms": [
                {"name": "Kitchen", "channel": 4, "temp_f": 70.0,
                 "humidity": 44, "stale": False},
                "not-a-dict", None]})
        return httpx.Response(200, json=HUMIDITY_OK)
    t = run_tile(tiles.climate_tile, mixed_items)
    assert [rm["name"] for rm in t["rooms"]] == ["Kitchen"]


def test_climate_base_unset_no_fetch():
    tiles.reset_caches()

    def fail(req):
        raise AssertionError("must not fetch when climate_base is empty")

    async def run():
        async with make_client(fail) as c:
            return await tiles.climate_tile(c, Config(climate_base=""))
    assert asyncio.run(run()) == {"available": False}


def test_climate_rooms_500_unavailable():
    tiles.reset_caches()

    def handler(req):
        return httpx.Response(500)
    assert run_tile(tiles.climate_tile, handler) == {"available": False}


def test_climate_connect_error_unavailable_not_cached():
    tiles.reset_caches()

    def boom(req):
        raise httpx.ConnectError("refused")
    assert run_tile(tiles.climate_tile, boom) == {"available": False}

    # a transient blip must not poison the cache: the next poll succeeds
    def ok(req):
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json=ROOMS_OK)
        return httpx.Response(200, json=HUMIDITY_OK)
    assert len(run_tile(tiles.climate_tile, ok)["rooms"]) == 3


# Synthetic wx.json summary — generic values only, no house data. Includes a
# tempSeries so the temperature-chart mapping path is exercised.
WX_OK = {
    "temp": 72.0, "tempUnit": "F", "conditions": "Partly Cloudy",
    "feelsLike": 74.0, "feelsDesc": "Comfortable",
    "fcLow": 58.0, "fcHigh": 81.0,
    "uvIndex": 6, "uvDesc": "High",
    "aqi": 42, "aqiCategory": "Good",
    "humidity": 55, "dewPoint": 54.0,
    "weatherStale": False,
    "tempSeries": {"temps": [70.0, 71.5, 73.0, 74.0, 72.0], "nowIndex": 2},
    "dailyForecast": [
        {"day": "Mon", "hi": 81, "lo": 58, "cond": "Partly Cloudy"},
        {"day": "Tue", "hi": 84, "lo": 60, "cond": "Rain"},
    ],
    "sunrise": "06:15", "sunset": "20:15",
    "moonPhase": "Waxing Crescent", "moonIllum": 29.1,
    "windAvg": 6.5, "windSpd": 9.0, "windUnit": "mph",
}


def test_weather_maps_wx_json_to_trimmed_shape():
    tiles.reset_caches()

    def ok(req):
        assert req.url.path == "/wx.json"
        return httpx.Response(200, json=WX_OK)
    t = run_tile(tiles.weather_tile, ok)
    assert t == {
        "available": True, "temp": 72.0, "unit": "F",
        "conditions": "Partly Cloudy", "feels": 74.0, "feels_desc": "Comfortable",
        "low": 58.0, "high": 81.0, "uv": 6, "uv_desc": "High",
        "aqi": 42, "aqi_cat": "Good", "humidity": 55, "dew_point": 54.0,
        "spark": [70.0, 71.5, 73.0, 74.0, 72.0], "spark_now": 2, "stale": False,
        "forecast": [
            {"day": "Mon", "hi": 81, "lo": 58, "cond": "Partly Cloudy", "pp": None},
            {"day": "Tue", "hi": 84, "lo": 60, "cond": "Rain", "pp": None},
        ],
        "sunrise": "06:15", "sunset": "20:15",
        "moon_phase": "Waxing Crescent", "moon_illum": 29.1,
        "wind": 6.5, "wind_unit": "mph",
        # the card's newer inputs: all empty on a feed that carries none of them
        "wind_gust": None, "wind_dir": None, "rain": [], "alert": None,
    }


def test_weather_missing_keys_become_none_not_crash():
    tiles.reset_caches()

    def sparse(req):
        return httpx.Response(200, json={"temp": 60.0})
    t = run_tile(tiles.weather_tile, sparse)
    assert t["available"] is True
    assert t["temp"] == 60.0
    assert t["unit"] is None and t["high"] is None and t["stale"] is None
    assert t["spark"] == []   # no tempSeries -> empty, frontend hides the chart
    assert t["spark_now"] is None
    # sky-scene fields degrade to None too: the frontend then uses its fixed
    # phase boundaries and draws a full moon
    assert t["sunrise"] is None and t["sunset"] is None
    assert t["moon_phase"] is None and t["moon_illum"] is None
    assert t["wind"] is None and t["wind_unit"] is None
    assert t["wind_gust"] is None and t["wind_dir"] is None
    assert t["rain"] == [] and t["alert"] is None


@pytest.mark.parametrize("age, flag, want", [
    (60, False, False), (3600, False, True), (3600, None, True), (60, True, True), (None, False, False),
])
def test_weather_from_a_feed_that_stopped_being_written_is_stale(age, flag, want):
    """A dead adapter's last wx.json still says it is fresh."""
    tiles.reset_caches()
    feed = {"temp": 60.0, "weatherStale": flag, "ts": None if age is None else time.time() - age}
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=feed))
    assert t["stale"] is want


@pytest.mark.parametrize("feed, want", [
    ({"windAvg": 0.0, "windSpd": 9.0}, 0.0),   # a calm average is an answer
    ({"windAvg": None, "windSpd": 9.0}, 9.0),
    ({"windSpd": 9.0}, 9.0),
    ({"windAvg": "", "windSpd": 9.0}, 9.0),
    ({"windAvg": True, "windSpd": "14 mph"}, None),
])
def test_weather_wind_is_the_average_or_the_speed_right_now(feed, want):
    tiles.reset_caches()
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json={"temp": 60.0, **feed}))
    assert t["wind"] == want


@pytest.mark.parametrize("raw, want", [
    ("06:15", "06:15"), ("6:15", "06:15"), ("20:15", "20:15"),
    # the weather feed's 12-hour clock (a no-break space before AM/PM)
    ("6:15\u00a0AM", "06:15"), ("8:15\u00a0PM", "20:15"), ("8:15 pm", "20:15"),
    ("12:05\u00a0AM", "00:05"), ("12:05\u00a0PM", "12:05"),
    # on the hour, the feed can drop the minutes
    ("6\u00a0AM", "06:00"), ("12\u00a0PM", "12:00"),
    # junk degrades to None (the card then uses its fixed phase boundaries)
    (None, None), ("", None), ("sunrise", None), ("25:00", None), ("13:00 PM", None),
    ("0:30 AM", None), (615, None), ("6:60 AM", None), ("6", None),
    # trailing junk must not be half-read ("8:15 p.m." as 08:15 is 12 h off)
    ("8:15 p.m.", None), ("06:15:30", None),
    # the narrow no-break space JS/ICU put before AM/PM
    ("6:58\u202fAM", "06:58"),
])
def test_weather_sun_times_are_24h_whatever_clock_the_feed_uses(raw, want):
    # 2026-09-17: the weather feed gained a 12-hour clock setting. The card's
    # sky phase parses "HH:MM" only, so "6:58 AM" would quietly drop it to the
    # fixed dawn/dusk hours. The tile normalizes both shapes to "HH:MM".
    tiles.reset_caches()
    body = dict(WX_OK, sunrise=raw, sunset=raw)
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=body))
    assert t["sunrise"] == want and t["sunset"] == want


def test_an_unreadable_sun_time_is_logged_once_and_a_missing_one_never(caplog):
    tiles._warned_clock_values.clear()
    for body in (dict(WX_OK, sunrise="6:58 a.m."), dict(WX_OK, sunrise="6:58 a.m."),
                 dict(WX_OK, sunrise=None, sunset=None)):
        tiles.reset_caches()
        run_tile(tiles.weather_tile, lambda req, b=body: httpx.Response(200, json=b))
    warns = [r for r in caplog.records if "unknown clock shape" in r.getMessage()]
    assert len(warns) == 1, [r.getMessage() for r in warns]
    assert "sunrise" in warns[0].getMessage()


def test_weather_non_dict_body_unavailable_not_500():
    # A flaky LAN device can serve valid-but-non-dict JSON. wx.get(...) would
    # raise AttributeError; the tile must still fail soft to {available:false}.
    for body in ([], None, "error", 42):
        tiles.reset_caches()

        def served(req, _b=body):
            return httpx.Response(200, json=_b)
        assert run_tile(tiles.weather_tile, served) == {"available": False}


def test_weather_spark_handles_tempseries_shapes():
    # valid series -> temps + now passed through
    assert tiles._weather_spark(
        {"tempSeries": {"temps": [70.0, 71.0, 72.0], "nowIndex": 1}}
    ) == {"temps": [70.0, 71.0, 72.0], "now": 1}
    # out-of-range / non-int / bool nowIndex -> now is None (never a bad marker)
    for bad in (5, -1, "1", True, None):
        assert tiles._weather_spark(
            {"tempSeries": {"temps": [70.0, 71.0], "nowIndex": bad}}
        )["now"] is None
    # ANY non-numeric point makes the whole series malformed -> hidden, rather
    # than silently dropped (which would shift the positional nowIndex marker)
    assert tiles._weather_spark(
        {"tempSeries": {"temps": [70.0, "x", 72.0], "nowIndex": 0}}
    ) == {"temps": [], "now": None}
    # a non-iterable / non-list / empty temps degrades to empty, never crashes
    for temps in (42, True, None, "70", {}, []):
        assert tiles._weather_spark(
            {"tempSeries": {"temps": temps, "nowIndex": 0}}
        ) == {"temps": [], "now": None}
    # absent / non-dict tempSeries (and an empty dict) -> empty, no marker
    for wx in ({}, {"tempSeries": None}, {"tempSeries": [70, 71]}, {"tempSeries": {}}):
        assert tiles._weather_spark(wx) == {"temps": [], "now": None}


def test_weather_spark_warns_on_good_temps_with_bad_now_index(caplog):
    # A valid series whose nowIndex is missing/malformed renders UNANCHORED on
    # the wall (no time ticks, no "now" marker) — legitimate fail-soft, but a
    # feed-shape drift (like the hourlyTemps guess before it) must be loud in
    # the logs, not discovered by squinting at a chart with no clock labels.
    import logging
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        out = tiles._weather_spark(
            {"tempSeries": {"temps": [70.0, 71.0, 72.0], "nowIndex": "2"}})
    assert out == {"temps": [70.0, 71.0, 72.0], "now": None}
    assert any("nowIndex" in r.message for r in caplog.records)
    # a fully valid anchor stays quiet
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        tiles._weather_spark(
            {"tempSeries": {"temps": [70.0, 71.0, 72.0], "nowIndex": 1}})
    assert not caplog.records


def test_weather_warns_when_temp_present_but_no_chart_series(caplog):
    # The original bug: a valid temp with no usable series silently blanked the
    # chart and nobody noticed. A recurrence must now show up in the logs.
    tiles.reset_caches()

    def served(req):
        return httpx.Response(200, json={"temp": 61.0, "tempUnit": "F"})  # no tempSeries
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        t = run_tile(tiles.weather_tile, served)
    assert t["available"] is True and t["spark"] == [] and t["spark_now"] is None
    assert any("no usable tempSeries" in r.getMessage() for r in caplog.records), \
        "a valid-temp-but-empty-chart feed must warn (the original silent bug)"


# The shape Weather Almanac writes (lib/almanac_emit.py), made-up numbers.
ALMANAC_NOW = 1_798_308_900   # 25 minutes to the next full hour


def _almanac(**change):
    top = ALMANAC_NOW - ALMANAC_NOW % 3600
    return {"ts": ALMANAC_NOW, "obsAgeSec": 40, "temp": 43.8, "tempUnit": "°F", "conditions": "Fog",
            "fcLow": 36, "fcHigh": 48, "fcStale": False,
            "fcDaily": [
                {"day": "SAT", "date": "2026-12-26", "today": True, "hi": 48, "lo": 36, "code": 45, "pp": 10,
                 "qpf": 0.0, "gust": 12},
                {"day": "SUN", "date": "2026-12-27", "today": False, "hi": 50, "lo": 41, "code": 63, "pp": 95,
                 "qpf": 0.6, "gust": 40},
                {"day": "MON", "date": "2026-12-28", "today": False, "hi": 39, "lo": 30, "code": 1234, "pp": None,
                 "qpf": None, "gust": None}],
            "fcHourly": [[top + 3600 * i, 40.0 + i, 10 + i] for i in range(38)], **change}


def test_weather_almanac_feed_fills_the_strip_and_the_chart(monkeypatch):
    monkeypatch.setattr(tiles.time, "time", lambda: ALMANAC_NOW)
    tiles.reset_caches()
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=_almanac()))
    assert t["forecast"] == [
        {"day": "Sat", "hi": 48, "lo": 36, "cond": "Fog", "pp": 10},
        {"day": "Sun", "hi": 50, "lo": 41, "cond": "Rain", "pp": 95},
        {"day": "Mon", "hi": 39, "lo": 30, "cond": None, "pp": None}]
    # now, then the next 23 hours: the hour already begun is the reading itself
    assert t["spark"] == [43.8, *(41.0 + i for i in range(23))] and t["spark_now"] == 0
    assert t["stale"] is False


def test_weather_a_feed_with_its_own_keys_keeps_them():
    own = _almanac(dailyForecast=[], tempSeries=None, weatherStale=False, obsAgeSec=9e9)
    got = tiles._weather_adopt(own, ALMANAC_NOW)
    assert got == own
    assert "dailyForecast" not in _almanac()   # the sample really lacks them


@pytest.mark.parametrize("age,want", [(1800, False), (1801, True)])
def test_weather_almanac_station_gone_quiet_is_stale(age, want):
    assert tiles._weather_adopt(_almanac(obsAgeSec=age), ALMANAC_NOW)["weatherStale"] is want


@pytest.mark.parametrize("change", [
    {"fcStale": True}, {"fcDaily": None}, {"fcDaily": []}, {"fcDaily": "soon"}, {"fcDaily": ["x"]},
    {"fcDaily": [{"day": "SUN", "today": False, "hi": 50, "lo": 41, "code": 63}]},   # first column would say Today
    {"fcDaily": [{"day": "SAT", "today": True, "hi": None, "lo": None}, {"day": "SUN", "hi": 50, "lo": 41}]},   # and so would this one's second
])
def test_weather_almanac_days_are_left_out_when_in_doubt(change):
    assert "dailyForecast" not in tiles._weather_adopt(_almanac(**change), ALMANAC_NOW)


@pytest.mark.parametrize("change", [
    {"fcStale": True}, {"fcHourly": None}, {"fcHourly": []}, {"fcHourly": "x"}, {"fcHourly": [["soon", 40]]},
    {"temp": None},
    {"fcHourly": [[ALMANAC_NOW - 7200, 40], [ALMANAC_NOW - 3600, 41]]},             # all in the past
    {"fcHourly": [[ALMANAC_NOW + 7000, 40], [ALMANAC_NOW + 10600, 41]]},            # the next hour is missing
])
def test_weather_almanac_chart_is_left_out_when_in_doubt(change):
    assert "tempSeries" not in tiles._weather_adopt(_almanac(**change), ALMANAC_NOW)


@pytest.mark.parametrize("codes,word", [
    ((0, 1), "Clear"), ((2,), "Partly Cloudy"), ((3,), "Overcast"), ((45, 48), "Fog"),
    ((51, 57, 61, 67, 80, 82), "Rain"), ((71, 77, 85, 86), "Snow"), ((95, 96, 99), "Thunderstorm")])
def test_weather_almanac_codes_become_words_the_card_draws(codes, word):
    for code in codes:
        row = {"day": "SAT", "today": True, "hi": 48, "lo": 36, "code": code}
        got = tiles._weather_adopt(_almanac(fcDaily=[row]), ALMANAC_NOW)["dailyForecast"]
        assert got == [{"day": "Sat", "hi": 48, "lo": 36, "cond": word}], code


def test_weather_almanac_chart_ends_at_a_missing_hour():
    top = ALMANAC_NOW - ALMANAC_NOW % 3600
    hours = [[top + 3600 * i, 40.0 + i] for i in range(10) if i != 4]
    assert tiles._weather_adopt(_almanac(fcHourly=hours), ALMANAC_NOW)["tempSeries"] == {
        "temps": [43.8, 41.0, 42.0, 43.0], "nowIndex": 0}


@pytest.mark.parametrize("change,word", [({"fcDaily": "soon"}, "fcDaily"), ({"fcHourly": "x"}, "fcHourly"),
                                         ({"fcHourly": [[ALMANAC_NOW - 60, 40]]}, "clock")])
def test_weather_almanac_odd_shape_is_logged_once(change, word, caplog):
    tiles._weather_warned.clear()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        for _ in range(3):
            tiles._weather_adopt(_almanac(**change), ALMANAC_NOW)
    assert sum(word in r.getMessage() for r in caplog.records) == 1


def test_weather_forecast_normalizes_daily_array():
    # the contract shape (docs/weather-feed.md): today first, {day, hi, lo, cond}
    assert tiles._weather_forecast({"dailyForecast": [
        {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & Sunny"},
        {"day": "Tue", "hi": 84.0, "lo": 62, "cond": "Partly Cloudy"},
    ]}) == [
        {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & Sunny", "pp": None},
        {"day": "Tue", "hi": 84.0, "lo": 62, "cond": "Partly Cloudy", "pp": None},
    ]
    # capped at 7 (the card shows 5, the payload keeps a little slack)
    big = [{"day": str(i), "hi": 70, "lo": 50} for i in range(10)]
    assert len(tiles._weather_forecast({"dailyForecast": big})) == 7
    # obvious producer aliases are accepted (high/low, conditions)
    assert tiles._weather_forecast({"dailyForecast": [
        {"day": "Mon", "high": 80, "low": 60, "conditions": "Rain"}]}) == [
        {"day": "Mon", "hi": 80, "lo": 60, "cond": "Rain", "pp": None}]
    # one end missing keeps the other (the card dashes the absent end)
    assert tiles._weather_forecast({"dailyForecast": [{"day": "Mon", "hi": 80}]}) == [
        {"day": "Mon", "hi": 80, "lo": None, "cond": None, "pp": None}]
    # a day with NEITHER end is dropped (no dashed-out empty column)
    assert tiles._weather_forecast({"dailyForecast": [
        {"day": "Mon", "cond": "Rain"}, {"day": "Tue", "hi": 70, "lo": 50}]}) == [
        {"day": "Tue", "hi": 70, "lo": 50, "cond": None, "pp": None}]
    # bool must not read as a temperature (bool is an int subclass)
    assert tiles._weather_forecast({"dailyForecast": [{"day": "Mon", "hi": True, "lo": 50}]}) == [
        {"day": "Mon", "hi": None, "lo": 50, "cond": None, "pp": None}]
    # non-string day/cond are coerced to str (an int day must not leak to the
    # frontend, which would render it raw)
    assert tiles._weather_forecast({"dailyForecast": [{"day": 1, "cond": 5, "hi": 70}]}) == [
        {"day": "1", "hi": 70, "lo": None, "cond": "5", "pp": None}]


def test_weather_forecast_absent_or_malformed_is_empty():
    # a daily forecast is OPTIONAL — absent/non-list/garbage entries -> [], never
    # a crash. Absent/non-list is SILENT (no expected key); a present-but-all-
    # unusable array is the loud case, checked separately below.
    for wx in ({}, {"dailyForecast": None}, {"dailyForecast": "soon"},
               {"dailyForecast": {}}):
        assert tiles._weather_forecast(wx) == []


def test_weather_forecast_warns_when_present_but_unusable(caplog):
    # ABSENT dailyForecast stays quiet (it's optional)...
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        assert tiles._weather_forecast({}) == []
        assert tiles._weather_forecast({"dailyForecast": None}) == []
    assert not caplog.records, "an absent daily forecast must not log (it's optional)"
    # ...but a PRESENT, non-empty array that normalizes to nothing means the
    # producer wired the wrong shape — that must be LOUD (the hourlyTemps trap),
    # not a silent blank strip.
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        assert tiles._weather_forecast(
            {"dailyForecast": [{"tempHigh": 80, "tempLow": 60}, "x", None]}) == []
    assert any("dailyForecast" in r.getMessage() for r in caplog.records), \
        "a present-but-unusable dailyForecast must warn (shape drift), not blank silently"
    # a good array stays quiet
    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        tiles._weather_forecast({"dailyForecast": [{"day": "Mon", "hi": 80, "lo": 60}]})
    assert not caplog.records


def test_weather_tile_carries_forecast_through(monkeypatch):
    tiles.reset_caches()

    def served(req):
        return httpx.Response(200, json={
            "temp": 70.0, "tempUnit": "F",
            "tempSeries": {"temps": [70.0, 71.0, 72.0], "nowIndex": 1},
            "dailyForecast": [
                {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear"},
                {"day": "Tue", "hi": 84, "lo": 62, "cond": "Rain"},
            ],
        })
    t = run_tile(tiles.weather_tile, served)
    assert t["available"] is True
    assert t["forecast"] == [
        {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear", "pp": None},
        {"day": "Tue", "hi": 84, "lo": 62, "cond": "Rain", "pp": None},
    ]
    # a feed with no dailyForecast still serves a card, forecast just empty
    tiles.reset_caches()
    t2 = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json={
        "temp": 70.0, "tempUnit": "F",
        "tempSeries": {"temps": [70.0, 71.0], "nowIndex": 0}}))
    assert t2["available"] is True and t2["forecast"] == []


def _today_tile(temp, *, stale=False, today=True, lo=42.0, hi=46.8):
    tiles.reset_caches()
    return run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json={
        "temp": temp, "tempUnit": "F", "fcLow": lo, "fcHigh": hi, "weatherStale": stale,
        "tempSeries": {"temps": [46.0, 48.0, 46.0], "nowIndex": 1},
        "fcDaily": [{"day": "THU", "today": today, "pp": 99}, {"day": "FRI", "today": False, "pp": 73}],
        "dailyForecast": [{"day": "Thu", "hi": 47, "lo": 42, "cond": "Rain"},
                          {"day": "Fri", "hi": 45, "lo": 41, "cond": "Clear"}]}))


def test_weather_todays_range_reaches_the_temperature_right_now():
    # the live wall said 48.2 beside "H 46.8" on its first day
    t = _today_tile(48.5)
    assert (t["high"], t["low"]) == (48.5, 42.0)
    assert [(d["hi"], d["lo"]) for d in t["forecast"]] == [(49, 42), (45, 41)]
    t = _today_tile(39.5)
    assert (t["high"], t["low"]) == (46.8, 39.5)
    assert [(d["hi"], d["lo"]) for d in t["forecast"]] == [(47, 40), (45, 41)]
    t = _today_tile(44.0)
    assert (t["high"], t["low"], t["forecast"][0]["hi"], t["forecast"][0]["lo"]) == (46.8, 42.0, 47, 42)


def test_weather_todays_range_is_left_alone_when_the_reading_or_the_day_is_in_doubt():
    t = _today_tile(48.2, stale=True)
    assert t["high"] == 46.8 and t["forecast"][0]["hi"] == 47
    # the first day is not marked as today: only the hero range moves
    t = _today_tile(48.2, today=False)
    assert t["high"] == 48.2 and t["forecast"][0]["hi"] == 47
    t = _today_tile(48.2, lo=None, hi=None)
    assert t["high"] is None and t["low"] is None


@pytest.mark.parametrize("change", [
    {"dailyForecast": [{"day": "Thu", "hi": None, "lo": None}, {"day": "Fri", "hi": 45, "lo": 41}]},   # today dropped
    {"dailyForecast": [{"day": "Fri", "hi": 45, "lo": 41}, {"day": "Sat", "hi": 45, "lo": 41}]},       # rolled over early
    {"dailyForecast": [{"day": "2026-12-25", "hi": 45, "lo": 41}, {"day": "2026-12-26", "hi": 45, "lo": 41}]},
    {"dailyForecast": [{"day": None, "hi": 45, "lo": 41}, {"day": "Fri", "hi": 45, "lo": 41}]},
    {"fcStale": True}, {"fcDaily": None}, {"fcDaily": []}, {"fcDaily": ["THU"]}, {"fcDaily": {"x": 1}},
])
def test_weather_never_puts_the_temperature_right_now_on_another_day(change):
    wx = {"fcDaily": [{"day": "THU", "date": "2026-12-24", "today": True}],
          "dailyForecast": [{"day": "Thu", "hi": 45, "lo": 41}, {"day": "Fri", "hi": 45, "lo": 41}], **change}
    tile = {"temp": 60.0, "stale": False, "high": 45, "low": 41, "forecast": tiles._weather_forecast(wx)}
    tiles._weather_widen_today(tile, wx)
    assert tile["high"] == 60.0 and tile["forecast"][0]["hi"] == 45


def test_weather_todays_range_with_no_strip_or_one_missing_end():
    row = {"day": "THU", "date": "2026-12-24", "today": True}
    tile = {"temp": 60.0, "high": 45, "low": 41, "forecast": []}
    tiles._weather_widen_today(tile, {"fcDaily": [row]})
    assert tile["high"] == 60.0 and tile["forecast"] == []
    for end, other, now in (("hi", "lo", 30.0), ("lo", "hi", 60.0)):
        wx = {"fcDaily": [row], "dailyForecast": [{"day": "Thu", other: 45}]}
        tile = {"temp": now, "high": None, "low": None, "forecast": tiles._weather_forecast(wx)}
        tiles._weather_widen_today(tile, wx)
        assert tile["forecast"][0][end] is None and tile["forecast"][0][other] == now


def test_weather_todays_range_is_joined_by_date_when_the_days_are_dates():
    wx = {"fcDaily": [{"day": "THU", "date": "2026-12-24", "today": True}],
          "dailyForecast": [{"day": "2026-12-24", "hi": 45, "lo": 41}, {"day": "2026-12-25", "hi": 45, "lo": 41}]}
    tile = {"temp": 60.0, "stale": False, "high": 45, "low": 41, "forecast": tiles._weather_forecast(wx)}
    tiles._weather_widen_today(tile, wx)
    assert [d["hi"] for d in tile["forecast"]] == [60, 45]


# ---- the card's newer inputs: rain by the hour and by the day, gust, alert ----

def _days(*names):
    return [{"day": n, "hi": 50, "lo": 40, "cond": "Rain"} for n in names]


def _rows(*rows):
    """fcDaily rows the way the live feed sends them: the first is marked today."""
    return [{"day": d, "pp": pp, "today": i == 0, "gust": 40} for i, (d, pp) in enumerate(rows)]


def _warnings(caplog):
    return [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING and "weather feed" in r.getMessage()]


def test_weather_day_rain_chance_joins_fcdaily_by_place_and_weekday():
    # the live shape (2026-12-24): fcDaily rows carry "THU", a date, today and pp; dailyForecast "Thu"
    wx = {"dailyForecast": _days("Thu", "Fri", "Sat"),
          "fcDaily": [{"day": "THU", "date": "2026-12-24", "today": True, "pp": 95, "gust": 40},
                      {"day": "FRI", "date": "2026-12-25", "today": False, "pp": 20.4},
                      {"day": "SAT", "date": "2026-12-26", "today": False, "pp": 0},
                      {"day": "SUN", "date": "2026-12-27", "today": False, "pp": 60}]}
    assert [d["pp"] for d in tiles._weather_forecast(wx)] == [95, 20, 0]
    # fcDaily's gust is km/h and is never passed on as anything
    assert all(set(d) == {"day", "hi", "lo", "cond", "pp"} for d in tiles._weather_forecast(wx))


@pytest.mark.parametrize("fc_daily", [
    None, "soon", [], _rows(("THU", 95)),                               # missing, wrong type, too short
    _rows(("FRI", 95), ("SAT", 20)),                                    # a day ahead of dailyForecast
    [{"day": "THU", "pp": 95, "today": True}, "FRI"],                   # a row that is not a dict
    [{"day": "THU", "pp": 95, "today": True}, {"pp": 20}],              # a row with no day
    [{"day": 4, "pp": 95, "today": True}, {"day": "FRI", "pp": 20}],    # a day that is not text
    # a date that is not on the weekday its row names: the rows cannot be trusted
    [{"day": "THU", "date": "2026-12-25", "pp": 95, "today": True}, {"day": "FRI", "date": "2026-12-26", "pp": 20}],
])
def test_weather_day_rain_chance_is_dropped_whole_when_the_lists_do_not_line_up(fc_daily):
    tiles.reset_caches()
    wx = {"dailyForecast": _days("Thu", "Fri"), "fcDaily": fc_daily}
    got = tiles._weather_forecast(wx)
    assert [d["day"] for d in got] == ["Thu", "Fri"], "the days themselves still show"
    assert [d["pp"] for d in got] == [None, None]


@pytest.mark.parametrize("pp", [None, "95", True, -1, 101, float("nan"), float("inf"), [95]])
def test_weather_day_rain_chance_drops_only_a_bad_percent(pp):
    wx = {"dailyForecast": _days("Thu", "Fri"), "fcDaily": _rows(("THU", pp), ("FRI", 30))}
    assert [d["pp"] for d in tiles._weather_forecast(wx)] == [None, 30]


def test_weather_day_rain_chance_stays_on_its_own_day_when_a_day_is_dropped():
    # Fri has no temperatures and is dropped from the strip; Sat keeps Sat's percent
    wx = {"dailyForecast": [{"day": "Thu", "hi": 50, "lo": 40}, {"day": "Fri"},
                            {"day": "Sat", "hi": 51, "lo": 41}],
          "fcDaily": _rows(("THU", 10), ("FRI", 20), ("SAT", 30))}
    assert [(d["day"], d["pp"]) for d in tiles._weather_forecast(wx)] == [("Thu", 10), ("Sat", 30)]


@pytest.mark.parametrize("today", [False, None, "true", 1, "missing"])
def test_today_only_carries_a_chance_from_the_row_the_feed_marks_today(today):
    # The card labels the first column "Today". Without the feed's own word
    # that its first row IS today (in the feed's local date), that column
    # shows no percent; the later days keep theirs.
    rows = [{"day": "THU", "date": "2026-12-24", "pp": 95}, {"day": "FRI", "date": "2026-12-25", "pp": 20}]
    if today != "missing":
        rows[0]["today"] = today
    wx = {"dailyForecast": _days("Thu", "Fri"), "fcDaily": rows}
    assert [d["pp"] for d in tiles._weather_forecast(wx)] == [None, 20]
    rows[0]["today"] = True
    assert [d["pp"] for d in tiles._weather_forecast(wx)] == [95, 20]


def test_weather_day_rain_chance_matches_by_date_when_the_days_are_dates():
    # the contract lets dailyForecast.day be an ISO date: then each day takes
    # the fcDaily row of that date, whatever the order or length of fcDaily
    rows = [{"day": "FRI", "date": "2026-12-25", "today": False, "pp": 20},
            {"day": "THU", "date": "2026-12-24", "today": True, "pp": 95},
            {"day": "SUN", "date": "2026-12-27T00:00:00-08:00", "today": False, "pp": 60}]
    wx = {"dailyForecast": _days("2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"), "fcDaily": rows}
    assert [d["pp"] for d in tiles._weather_forecast(wx)] == [95, 20, None, 60]
    # a first day that is not the feed's today shows no percent as "Today"
    late = {"dailyForecast": _days("2026-12-25", "2026-12-27"), "fcDaily": rows}
    assert [d["pp"] for d in tiles._weather_forecast(late)] == [None, 60]
    # dated days but rows with no dates: nothing to match on
    tiles.reset_caches()
    bare = {"dailyForecast": _days("2026-12-24", "2026-12-25"), "fcDaily": _rows(("THU", 95), ("FRI", 20))}
    assert [d["pp"] for d in tiles._weather_forecast(bare)] == [None, None]


@pytest.mark.parametrize("flag", [True, "true", 1, "yes"])
def test_a_stale_forecast_shows_no_rain_chances(flag, caplog):
    # fcStale: the feed could not refresh its forecast. Old chances must not
    # be drawn as if current, by the hour or by the day; the days still show.
    tiles.reset_caches()
    t0 = 1_798_000_000
    wx = {"fcStale": flag, "fcAgeSec": 90000, "fcHourlyPct": [[t0, 80]],
          "dailyForecast": _days("Thu", "Fri"), "fcDaily": _rows(("THU", 95), ("FRI", 20))}
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        assert tiles._weather_rain(wx) == []
        got = tiles._weather_forecast(wx)
    assert [(d["day"], d["pp"]) for d in got] == [("Thu", None), ("Fri", None)]
    assert _warnings(caplog) == [], "a stale forecast is an ordinary state, not a broken feed"
    # fresh, or an older feed with no flag: shown
    for fresh in ({"fcStale": False}, {}):
        ok = {**{k: v for k, v in wx.items() if k != "fcStale"}, **fresh}
        assert tiles._weather_rain(ok) == [[t0, 80]]
        assert [d["pp"] for d in tiles._weather_forecast(ok)] == [95, 20]


def test_the_tile_hides_rain_chances_from_a_stale_forecast():
    tiles.reset_caches()
    t0 = (int(time.time()) // 3600 + 1) * 3600
    feed = {**WX_OK, "ts": time.time(), "fcStale": True, "fcHourlyPct": [[t0, 80]],
            "dailyForecast": _days("Mon", "Tue"), "fcDaily": _rows(("MON", 90), ("TUE", 40))}
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=feed))
    assert t["rain"] == [] and [d["pp"] for d in t["forecast"]] == [None, None]
    assert [d["day"] for d in t["forecast"]] == ["Mon", "Tue"]


def test_rain_data_that_is_there_but_unusable_is_logged_once(caplog):
    tiles.reset_caches()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        for _ in range(5):   # the tile is rebuilt every poll: one line, not five
            assert tiles._weather_rain({"fcHourlyPct": [{"t": 1, "p": 2}, "x"]}) == []
            assert tiles._weather_rain({"fcHourlyPct": "soon"}) == []
            tiles._weather_forecast({"dailyForecast": _days("Thu", "Fri"), "fcDaily": _rows(("FRI", 95), ("SAT", 20))})
            tiles._weather_forecast({"dailyForecast": _days("Thu", "Fri"), "fcDaily": [{"day": "THU"}, {"day": "FRI"}]})
    got = _warnings(caplog)
    assert len(got) == 4, got
    assert sum("fcHourlyPct" in m for m in got) == 2 and sum("fcDaily" in m for m in got) == 2
    # nothing to say about a feed that simply has none, or an empty list
    caplog.clear()
    tiles.reset_caches()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        assert tiles._weather_rain({}) == [] and tiles._weather_rain({"fcHourlyPct": []}) == []
        tiles._weather_forecast({"dailyForecast": _days("Thu", "Fri")})
        tiles._weather_forecast({"dailyForecast": _days("Thu", "Fri"), "fcDaily": []})
        # and nothing when it all works
        tiles._weather_forecast({"dailyForecast": _days("Thu", "Fri"), "fcDaily": _rows(("THU", 95), ("FRI", 20))})
    assert _warnings(caplog) == []
    # after a reset (a restart) the same fault is reported again
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        tiles._weather_rain({"fcHourlyPct": "soon"})
        tiles.reset_caches()
        tiles._weather_rain({"fcHourlyPct": "soon"})
    assert len(_warnings(caplog)) == 2


def test_weather_hourly_rain_is_cleaned_sorted_and_capped():
    t0 = 1_798_000_000
    assert tiles._weather_rain({"fcHourlyPct": [[t0, 10], [t0 + 3600, 55.6], [t0 + 7200, 0]]}) == \
        [[t0, 10], [t0 + 3600, 56], [t0 + 7200, 0]]
    # a missing hour is simply absent; the gap is kept, nothing is filled in
    assert tiles._weather_rain({"fcHourlyPct": [[t0, 10], [t0 + 7200, 30]]}) == [[t0, 10], [t0 + 7200, 30]]
    # out of order and repeated times: sorted, the later entry wins
    assert tiles._weather_rain({"fcHourlyPct": [[t0 + 3600, 20], [t0, 10], [t0 + 3600, 40]]}) == \
        [[t0, 10], [t0 + 3600, 40]]
    # at most 48
    many = [[t0 + i * 3600, 5] for i in range(60)]
    got = tiles._weather_rain({"fcHourlyPct": many})
    assert len(got) == 48 and got[0][0] == t0


@pytest.mark.parametrize("raw", [None, "soon", 5, {}, {"a": 1}, True])
def test_weather_hourly_rain_missing_or_not_a_list_is_empty(raw):
    assert tiles._weather_rain({"fcHourlyPct": raw}) == []
    assert tiles._weather_rain({}) == []


def test_weather_hourly_rain_drops_each_bad_entry_alone():
    t0 = 1_798_000_000
    bad = [None, "x", [t0], [t0, 10, 3], {"t": t0}, [None, 10], ["now", 10], [True, 10],
           [t0, None], [t0, "10"], [t0, True], [t0, -5], [t0, 140], [t0, float("nan")],
           [float("inf"), 10], [-5, 10], [0, 10]]
    assert tiles._weather_rain({"fcHourlyPct": bad}) == []
    assert tiles._weather_rain({"fcHourlyPct": bad + [[t0 + 3600, 70]]}) == [[t0 + 3600, 70]]


def _alert(**over):
    return {"event": "Winter Storm Warning", "level": "warning", "tone": "red", "priority": 4,
            "until": time.time() + 3600, "untilText": "until 6 PM", "headline": "x", **over}


def test_weather_alert_is_the_first_live_warning_watch_or_advisory():
    until = time.time() + 3600
    got = tiles._weather_alert({"alertsStale": False, "alerts": [
        _alert(event="Special Weather Statement", level="statement"),
        _alert(event="Wind Advisory", level="advisory", until=until),
        _alert()]})
    assert got == {"event": "Wind Advisory", "level": "advisory", "until": until}
    # no end time at all is a live alert with no end
    assert tiles._weather_alert({"alertsStale": False, "alerts": [_alert(until=None)]})["until"] is None
    # the name is cut short, never passed on whole
    long = tiles._weather_alert({"alertsStale": False, "alerts": [_alert(event="W" * 200)]})
    assert len(long["event"]) == 40


@pytest.mark.parametrize("stale", [True, None, "false", 0, 1])
def test_weather_alert_is_never_shown_from_a_stale_or_unflagged_list(stale):
    wx = {"alerts": [_alert()]}
    if stale is not None:
        wx["alertsStale"] = stale
    assert tiles._weather_alert(wx) is None


def test_weather_alert_drops_ended_unreadable_and_malformed_entries():
    past = time.time() - 5
    for entry in (_alert(until=past), _alert(until="6 PM"), _alert(until=True), _alert(until=float("nan")),
                  _alert(level="outlook"), _alert(level="statement"), _alert(level="Outlook"), _alert(level="severe"),
                  _alert(level=None), _alert(level=3), _alert(event=None), _alert(event=""), _alert(event=7),
                  "Winter Storm Warning", None, 5, []):
        assert tiles._weather_alert({"alertsStale": False, "alerts": [entry]}) is None, entry
    for alerts in (None, "none", {}, 5):
        assert tiles._weather_alert({"alertsStale": False, "alerts": alerts}) is None
    assert tiles._weather_alert({"alertsStale": False, "alerts": []}) is None
    # an ended one does not hide the live one behind it
    assert tiles._weather_alert({"alertsStale": False, "alerts": [_alert(until=past), _alert(event="Flood Watch", level="watch")]})["event"] == "Flood Watch"


@pytest.mark.parametrize("level", ["WARNING", "Warning", " watch ", "Advisory"])
def test_weather_alert_level_is_read_in_any_letter_case(level):
    got = tiles._weather_alert({"alertsStale": False, "alerts": [_alert(level=level)]})
    assert got is not None and got["level"] == level.strip().lower()


def test_an_alert_skipped_for_its_shape_is_logged_once_and_ordinary_skips_never(caplog):
    past = time.time() - 5
    odd = [
        {"alertsStale": False, "alerts": [_alert(level="severe")]},            # a level word we do not know
        {"alertsStale": False, "alerts": [_alert(until="6 PM")]},              # the end time as text
        {"alertsStale": False, "alerts": [_alert(event=None, name="Winter Storm Warning")]},   # a renamed event
        {"alertsStale": False, "alerts": {"0": _alert()}},                     # alerts not a list
        {"alerts": [_alert()]},                                                # no stale flag beside real alerts
        {"alertsStale": False, "alerts": ["Winter Storm Warning"]},            # an entry that is not an object
    ]
    tiles.reset_caches()
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        for _ in range(4):
            for wx in odd:
                assert tiles._weather_alert(wx) is None
    got = _warnings(caplog)
    assert len(got) == len(odd), got
    # the ordinary reasons to show nothing say nothing
    caplog.clear()
    tiles.reset_caches()
    quiet = [
        {"alertsStale": True, "alerts": [_alert()]},                           # truly stale
        {"alertsStale": False, "alerts": [_alert(until=past)]},                # ended
        {"alertsStale": False, "alerts": [_alert(level="statement"), _alert(level="outlook")]},
        {"alertsStale": False, "alerts": []}, {"alertsStale": False}, {}, {"alerts": []},
        {"alertsStale": False, "alerts": [_alert()]},                          # and one that shows
    ]
    with caplog.at_level(logging.WARNING, logger="family_hub.tiles"):
        for wx in quiet:
            tiles._weather_alert(wx)
    assert _warnings(caplog) == []
    # an odd entry does not hide the good one after it
    assert tiles._weather_alert({"alertsStale": False, "alerts": [_alert(level="severe"), _alert(event="Flood Watch", level="watch")]})["event"] == "Flood Watch"


def test_weather_tile_carries_rain_gust_direction_and_alert(monkeypatch):
    tiles.reset_caches()
    t0 = (int(time.time()) // 3600 + 1) * 3600
    feed = {**WX_OK, "ts": time.time(), "windGust": 21.5, "windCardinal": "se", "windDir": 130.0,
            "fcHourlyPct": [[t0, 80], [t0 + 3600, 60]],
            "fcStale": False,
            "fcDaily": [{"day": "MON", "pp": 90, "gust": 40, "today": True}, {"day": "TUE", "pp": 40, "gust": 12, "today": False}],
            "alertsStale": False, "alerts": [_alert(until=t0 + 7200)]}
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=feed))
    assert t["wind_gust"] == 21.5 and t["wind_dir"] == "SE"
    assert t["rain"] == [[t0, 80], [t0 + 3600, 60]]
    assert [d["pp"] for d in t["forecast"]] == [90, 40]
    assert t["alert"] == {"event": "Winter Storm Warning", "level": "warning", "until": float(t0 + 7200)}


@pytest.mark.parametrize("gust", [None, "21", True, -3, float("nan")])
def test_weather_gust_that_is_null_or_not_a_speed_is_none(gust):
    tiles.reset_caches()
    feed = {**WX_OK, "windGust": gust}
    body = json.dumps(feed).encode()   # NaN goes over the wire the way a sloppy feed sends it
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, content=body))
    assert t["available"] is True and t["wind_gust"] is None


@pytest.mark.parametrize("raw", [None, "", "southeast", "SE!", 130, "NSEW", ["SE"]])
def test_weather_wind_direction_is_a_compass_point_or_nothing(raw):
    assert tiles._weather_cardinal(raw) is None
    assert tiles._weather_cardinal(" nnw ") == "NNW"


def test_weather_alert_from_a_frozen_feed_is_dropped():
    # the feed stopped being written an hour ago: its alert list is that old too
    tiles.reset_caches()
    feed = {**WX_OK, "ts": time.time() - 3600, "alertsStale": False, "alerts": [_alert()]}
    t = run_tile(tiles.weather_tile, lambda req: httpx.Response(200, json=feed))
    assert t["stale"] is True and t["alert"] is None


def test_weather_base_unset_no_fetch():
    tiles.reset_caches()

    def fail(req):
        raise AssertionError("must not fetch when weather_base is empty")

    async def run():
        async with make_client(fail) as c:
            return await tiles.weather_tile(c, Config(weather_base=""))
    assert asyncio.run(run()) == {"available": False}


def test_weather_fetch_error_unavailable_not_cached():
    tiles.reset_caches()

    def boom(req):
        raise httpx.ConnectError("refused")
    assert run_tile(tiles.weather_tile, boom) == {"available": False}

    # a transient blip must not poison the cache: the next poll succeeds
    def ok(req):
        return httpx.Response(200, json=WX_OK)
    assert run_tile(tiles.weather_tile, ok)["temp"] == 72.0


def test_weather_200_but_empty_temp_is_unavailable_and_not_cached():
    # A 200 response that is a dict but carries no usable temperature ({},
    # {"error": ...}, or temp missing/null) must be treated as OFFLINE, not
    # painted as a live all-dashes card. It must also NOT be cached as good, so
    # a subsequent good poll returns real data (a warming-up feed recovers).
    for body in ({}, {"error": "warming up"}, {"temp": None, "tempUnit": "F"}):
        tiles.reset_caches()

        def empty(req, _b=body):
            return httpx.Response(200, json=_b)
        assert run_tile(tiles.weather_tile, empty) == {"available": False}

        # the empty read was NOT cached: the next (good) poll returns real data
        def ok(req):
            return httpx.Response(200, json=WX_OK)
        assert run_tile(tiles.weather_tile, ok)["temp"] == 72.0


def test_weather_success_is_cached_within_ttl_no_refetch():
    # PT2: prove SUCCESS is cached — a second poll within the TTL returns the
    # FIRST cached result without re-fetching (call count stays 1).
    tiles.reset_caches()
    calls = {"n": 0}

    def ok(req):
        calls["n"] += 1
        return httpx.Response(200, json=WX_OK)
    first = run_tile(tiles.weather_tile, ok)
    assert first["temp"] == 72.0 and calls["n"] == 1

    # within the TTL, swap in a handler that would raise if hit — the cache must
    # serve the first result and never call it.
    def boom(req):
        calls["n"] += 1
        raise AssertionError("must not re-fetch within the TTL")
    second = run_tile(tiles.weather_tile, boom)
    assert second == first and calls["n"] == 1


def test_climate_success_is_cached_within_ttl_no_refetch():
    # PT2: same success-is-cached proof for the climate tile.
    tiles.reset_caches()
    calls = {"n": 0}

    def ok(req):
        calls["n"] += 1
        if req.url.path == "/api/rooms":
            return httpx.Response(200, json=ROOMS_OK)
        return httpx.Response(200, json=HUMIDITY_OK)
    first = run_tile(tiles.climate_tile, ok)
    assert len(first["rooms"]) == 3 and calls["n"] >= 1
    seen = calls["n"]

    def boom(req):
        calls["n"] += 1
        raise AssertionError("must not re-fetch within the TTL")
    second = run_tile(tiles.climate_tile, boom)
    assert second == first and calls["n"] == seen


JPEG = b"\xff\xd8\xff\xe0jpegbytes"


@pytest.fixture
def fresh_cameras():
    """The snapshot cache and in-flight table are module state: start and end
    every camera test empty, so no test sees another's cached frame."""
    tiles.reset_caches()
    yield
    tiles.reset_caches()


def test_camera_happy_and_error(fresh_cameras):
    def ok(req):
        assert req.url.path == "/api/frame.jpeg"
        assert req.url.params["src"] == "cam"
        return httpx.Response(200, content=JPEG)
    assert run_tile(tiles.camera_snapshot, ok) == (JPEG, "image/jpeg")

    tiles.reset_caches()
    def boom(req):
        return httpx.Response(502)
    assert run_tile(tiles.camera_snapshot, boom) is None

    # go2rtc answers 200 with an EMPTY body while a producer is connected but
    # frameless (camera down behind the bridge) — that is NOT a live camera
    def empty(req):
        return httpx.Response(200, content=b"")
    assert run_tile(tiles.camera_snapshot, empty) is None


def _gated_go2rtc(responses):
    """A go2rtc stand-in that holds every request until `gate` is set, so a
    test can pile up concurrent callers first. `responses` is a list of
    callables (req -> Response); the Nth request gets the Nth."""
    state = {"n": 0, "gate": None}

    async def handler(req):
        i = state["n"]
        state["n"] += 1
        await state["gate"].wait()
        return responses[min(i, len(responses) - 1)](req)
    return state, handler


def _run_concurrent(handler, state, callers=6, src="cam", cancel_first=False):
    async def run():
        state["gate"] = asyncio.Event()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            tasks = [asyncio.create_task(tiles.camera_snapshot(c, cfg(), src))
                     for _ in range(callers)]
            for _ in range(5):
                await asyncio.sleep(0)   # let every caller reach the fetch
            if cancel_first:
                tasks[0].cancel()
            state["gate"].set()
            return await asyncio.gather(*tasks, return_exceptions=True)
    return asyncio.run(run())


def test_camera_concurrent_probes_share_one_go2rtc_fetch(fresh_cameras):
    """Every screen probes every camera at once; each go2rtc snapshot is an
    ffmpeg. N screens must cost ONE fetch per camera, not N (go2rtc was
    OOM-killed with ~20 ffmpegs running, 2026-09-17)."""
    state, handler = _gated_go2rtc([lambda req: httpx.Response(200, content=JPEG)])
    results = _run_concurrent(handler, state, callers=6)
    assert state["n"] == 1
    assert results == [(JPEG, "image/jpeg")] * 6


def test_camera_concurrent_failure_is_shared_and_not_cached(fresh_cameras):
    state, handler = _gated_go2rtc([lambda req: httpx.Response(502),
                                    lambda req: httpx.Response(200, content=JPEG)])
    assert _run_concurrent(handler, state, callers=4) == [None] * 4
    assert state["n"] == 1
    # the failure was not cached: the very next probe asks go2rtc again
    assert _run_concurrent(handler, state, callers=1) == [(JPEG, "image/jpeg")]
    assert state["n"] == 2


def test_camera_one_caller_giving_up_does_not_cancel_the_shared_fetch(fresh_cameras):
    state, handler = _gated_go2rtc([lambda req: httpx.Response(200, content=JPEG)])
    results = _run_concurrent(handler, state, callers=3, cancel_first=True)
    assert isinstance(results[0], asyncio.CancelledError)
    assert results[1:] == [(JPEG, "image/jpeg")] * 2
    assert state["n"] == 1


def test_camera_streams_are_fetched_separately(fresh_cameras):
    seen = []

    def handler(req):
        seen.append(req.url.params["src"])
        return httpx.Response(200, content=req.url.params["src"].encode())

    async def run():
        async with make_client(handler) as c:
            return await asyncio.gather(
                tiles.camera_snapshot(c, cfg(), "cam"),
                tiles.camera_snapshot(c, cfg(), "cam_hd"))
    assert asyncio.run(run()) == [(b"cam", "image/jpeg"), (b"cam_hd", "image/jpeg")]
    assert sorted(seen) == ["cam", "cam_hd"]


def test_camera_good_frame_cached_for_ttl_then_refetched(fresh_cameras, monkeypatch):
    clock = {"t": 1000.0}
    monkeypatch.setattr(tiles.time, "monotonic", lambda: clock["t"])
    calls = {"n": 0}

    def ok(req):
        calls["n"] += 1
        return httpx.Response(200, content=JPEG)
    assert run_tile(tiles.camera_snapshot, ok) == (JPEG, "image/jpeg")
    # the next screen's probe inside the TTL is served from the cache
    clock["t"] += tiles.CAMERA_TTL - 0.1
    assert run_tile(tiles.camera_snapshot, ok) == (JPEG, "image/jpeg")
    assert calls["n"] == 1
    # past the TTL go2rtc is asked again, so a camera that died shows offline
    clock["t"] += 0.2
    def down(req):
        calls["n"] += 1
        return httpx.Response(200, content=b"")
    assert run_tile(tiles.camera_snapshot, down) is None
    assert calls["n"] == 2


def test_camera_go2rtc_down_warns_once_and_recovery_is_noted(fresh_cameras, caplog):
    """go2rtc not answering at all blacks out every tile: one warning when it
    starts, one line when it ends, not one per probe."""
    caplog.set_level(logging.DEBUG, logger="family_hub.tiles")

    def refused(req):
        raise httpx.ConnectError("refused")
    for _ in range(3):
        assert run_tile(tiles.camera_snapshot, refused) is None
    warns = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warns) == 1 and "not answering" in warns[0].getMessage()

    def ok(req):
        return httpx.Response(200, content=JPEG)
    assert run_tile(tiles.camera_snapshot, ok) == (JPEG, "image/jpeg")
    assert any("answering again" in r.getMessage() for r in caplog.records)


def test_camera_sleeping_camera_stays_at_debug(fresh_cameras, caplog):
    caplog.set_level(logging.DEBUG, logger="family_hub.tiles")

    def timeout(req):
        raise httpx.ReadTimeout("slow")
    assert run_tile(tiles.camera_snapshot, timeout) is None
    assert run_tile(tiles.camera_snapshot, lambda req: httpx.Response(500)) is None
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


def test_camera_a_bug_is_not_swallowed_as_offline(fresh_cameras):
    """Only HTTP failures mean "offline". A bug must surface (a 500 the server
    logs), not mark every tile offline forever at debug level."""
    def bug(req):
        raise KeyError("oops")
    with pytest.raises(KeyError):
        run_tile(tiles.camera_snapshot, bug)


def test_camera_ttl_is_well_under_the_wall_probe_cadence():
    """Each screen probes every 30 s (hub.js CAM_PROBE_MS). A cache as long as
    that would let one screen see its own previous answer again and hide a
    camera that went offline for a whole extra cycle."""
    import pathlib
    import re
    hub = (pathlib.Path(tiles.__file__).parent / "web" / "static" / "hub.js").read_text()
    probe_ms = int(re.search(r"const CAM_PROBE_MS = (\d+);", hub).group(1))
    assert 0 < tiles.CAMERA_TTL <= probe_ms / 1000 / 4


# ---------------- laundry (washer/dryer via Home Assistant) ----------------

LAUNDRY_CFG = {"ha_base": "http://ha", "machines": [
    {"id": "washer", "label": "Washer", "kind": "washer",
     "status_entity": "sensor.w_status", "remaining_entity": "sensor.w_rem"},
    {"id": "dryer", "label": "Dryer", "kind": "dryer",
     "status_entity": "sensor.d_status", "remaining_entity": "sensor.d_rem"}]}

FINISH = "2026-08-17T22:45:00+00:00"
SINCE = "2026-08-17T21:02:00+00:00"


def laundry_cfg():
    return Config(laundry=LAUNDRY_CFG)


def run_laundry(handler, token="tok"):
    async def run():
        async with make_client(handler) as c:
            return await tiles.laundry_tile(c, laundry_cfg(), token)
    return asyncio.run(run())


def ha_state(state, last_changed=SINCE):
    return {"state": state, "last_changed": last_changed, "attributes": {}}


def laundry_handler(states):
    """states: {entity_id: response}. A missing entity 404s (HA's behavior for
    an unknown entity)."""
    def handler(req):
        assert req.headers.get("Authorization") == "Bearer tok"
        entity = req.url.path.rsplit("/", 1)[-1]
        if entity in states:
            body = states[entity]
            return (body if isinstance(body, httpx.Response)
                    else httpx.Response(200, json=body))
        return httpx.Response(404)
    return handler


def test_laundry_happy_two_machines():
    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": ha_state("rinsing"),
        "sensor.w_rem": ha_state(FINISH),
        "sensor.d_status": ha_state("end"),
        "sensor.d_rem": ha_state("unknown"),
    }))
    assert t["available"] is True
    w, d = t["machines"]
    assert w == {"id": "washer", "label": "Washer", "kind": "washer",
                 "phase": "running", "status": "rinsing",
                 "finishes_at": FINISH, "status_since": SINCE,
                 "total_min": None, "starts_at": None, "error": None}
    assert d["phase"] == "done" and d["finishes_at"] is None
    assert d["status_since"] == SINCE   # WHEN it finished (last_changed of end)


def _cfg_with(**extra):
    """LAUNDRY_CFG with optional entities added to the washer."""
    washer = {**LAUNDRY_CFG["machines"][0], **extra}
    return Config(laundry={"ha_base": "http://ha",
                           "machines": [washer, LAUNDRY_CFG["machines"][1]]})


def run_laundry_cfg(cfg, handler, token="tok"):
    async def run():
        async with make_client(handler) as c:
            return await tiles.laundry_tile(c, cfg, token)
    return asyncio.run(run())


def _counting(states, seen):
    inner = laundry_handler(states)

    def handler(req):
        seen.append(req.url.path.rsplit("/", 1)[-1])
        return inner(req)
    return handler


def test_laundry_total_minutes_parsed_and_refused():
    assert tiles._laundry_minutes("54") == 54.0
    assert tiles._laundry_minutes("104.0") == 104.0
    for bad in ("0", "-3", "unknown", "", None, "2000", [], "nan?"):
        assert tiles._laundry_minutes(bad) is None, bad


def test_laundry_total_entity_read_every_poll_when_configured():
    tiles.reset_caches()
    seen = []
    cfg = _cfg_with(total_entity="sensor.w_total")
    t = run_laundry_cfg(cfg, _counting({
        "sensor.w_status": ha_state("running"), "sensor.w_rem": ha_state(FINISH),
        "sensor.w_total": ha_state("104"),
        "sensor.d_status": ha_state("power_off"), "sensor.d_rem": ha_state("unknown"),
    }, seen))
    w, d = t["machines"]
    assert w["total_min"] == 104.0 and d["total_min"] is None
    assert "sensor.w_total" in seen


def test_laundry_start_entity_read_only_while_reserved():
    # sensor.washer_delayed_start is lg_thinq's relative-to-start timer made
    # absolute (now + delta, read from its sensor.py): WHEN the cycle starts
    start = "2026-08-18T13:00:00+00:00"
    for status, want in (("reserved", start), ("running", None)):
        tiles.reset_caches()
        seen = []
        cfg = _cfg_with(start_entity="sensor.w_start")
        t = run_laundry_cfg(cfg, _counting({
            "sensor.w_status": ha_state(status), "sensor.w_rem": ha_state(FINISH),
            "sensor.w_start": ha_state(start),
            "sensor.d_status": ha_state("power_off"), "sensor.d_rem": ha_state("unknown"),
        }, seen))
        assert t["machines"][0]["starts_at"] == want, status
        assert ("sensor.w_start" in seen) == (status == "reserved"), \
            "no extra HA read on an ordinary poll"


def _err_event(fired, code):
    return {"state": fired, "last_changed": fired,
            "attributes": {"event_type": code}}


def test_laundry_error_entity_names_the_current_fault_only():
    since = "2026-08-17T21:02:00+00:00"
    cases = [
        (_err_event("2026-08-17T21:01:30+00:00", "water_drain_error"), "water_drain_error"),
        (_err_event("2026-08-17T21:03:00+00:00", "door_open_error"), "door_open_error"),
        # a fault from an earlier episode must not be named now
        (_err_event("2026-08-17T20:00:00+00:00", "water_drain_error"), None),
        (_err_event("unknown", "water_drain_error"), None),
        (_err_event("2026-08-17T21:01:30+00:00", "<script>"), None),
        ({"state": "2026-08-17T21:01:30+00:00", "attributes": None}, None),
    ]
    for event, want in cases:
        tiles.reset_caches()
        seen = []
        cfg = _cfg_with(error_entity="event.w_error")
        t = run_laundry_cfg(cfg, _counting({
            "sensor.w_status": ha_state("error", last_changed=since),
            "sensor.w_rem": ha_state("unknown"),
            "event.w_error": event,
            "sensor.d_status": ha_state("power_off"), "sensor.d_rem": ha_state("unknown"),
        }, seen))
        assert t["machines"][0]["error"] == want, event
        assert "event.w_error" in seen


def test_laundry_error_entity_not_read_when_no_error():
    tiles.reset_caches()
    seen = []
    cfg = _cfg_with(error_entity="event.w_error")
    run_laundry_cfg(cfg, _counting({
        "sensor.w_status": ha_state("running"), "sensor.w_rem": ha_state(FINISH),
        "sensor.d_status": ha_state("power_off"), "sensor.d_rem": ha_state("unknown"),
    }, seen))
    assert "event.w_error" not in seen


def test_laundry_optional_entity_failure_never_sinks_the_machine():
    tiles.reset_caches()
    cfg = _cfg_with(total_entity="sensor.w_total", error_entity="event.w_error")
    t = run_laundry_cfg(cfg, laundry_handler({       # both optional ids 404
        "sensor.w_status": ha_state("error"), "sensor.w_rem": ha_state("unknown"),
        "sensor.d_status": ha_state("power_off"), "sensor.d_rem": ha_state("unknown"),
    }))
    w = t["machines"][0]
    assert t["available"] is True and w["phase"] == "error"
    assert w["total_min"] is None and w["error"] is None


def test_laundry_phase_mapping():
    cases = {
        "running": "running", "spinning": "running", "drying": "running",
        "cooling": "running", "wrinkle_care": "running", "prewash": "running",
        "pause": "paused", "rinse_hold": "paused",
        "end": "done", "error": "error", "reserved": "reserved",
        "initial": "idle", "power_off": "idle",
        "unknown": "offline", "unavailable": "offline",
    }
    for status, phase in cases.items():
        assert tiles._laundry_phase(status, None) == phase, status
    # unrecognized status: active only on a FUTURE finish time — a remaining
    # sensor that latches a stale (past) value must not pin an off machine in
    # a perpetual "running"; and a firmware vocabulary drift mid-cycle (future
    # finish) must never hide the active cycle
    import datetime as dt
    future = (dt.datetime.now(dt.timezone.utc)
              + dt.timedelta(minutes=30)).isoformat()
    past = (dt.datetime.now(dt.timezone.utc)
            - dt.timedelta(minutes=30)).isoformat()
    assert tiles._laundry_phase("mystery_new_state", future) == "running"
    assert tiles._laundry_phase("mystery_new_state", past) == "idle"
    assert tiles._laundry_phase("mystery_new_state", "2026-01-01T00:00:00") == "idle"  # naive ts refused
    assert tiles._laundry_phase("mystery_new_state", None) == "idle"


def test_laundry_past_mirrors_future_refusals():
    # _laundry_past is NOT `not _laundry_future`: both refuse naive and
    # unparseable timestamps, so both are False there. The missed-finish
    # stamp (app._laundry_annotate) leans on that — a garbage projected finish
    # must fall through to status_since, not be stamped as the completion.
    import datetime as dt
    future = (dt.datetime.now(dt.timezone.utc)
              + dt.timedelta(minutes=30)).isoformat()
    past = (dt.datetime.now(dt.timezone.utc)
            - dt.timedelta(minutes=30)).isoformat()
    assert tiles._laundry_past(past) is True
    assert tiles._laundry_past(future) is False
    assert tiles._laundry_past("2026-01-01T00:00:00") is False   # naive refused
    assert tiles._laundry_past("not-a-time") is False
    assert tiles._laundry_past(None) is False
    assert tiles._laundry_future("2026-01-01T00:00:00") is False  # both sides refuse
    # the shared signed-minutes helper both are built on
    assert tiles._laundry_minutes_to(None) is None
    assert tiles._laundry_minutes_to("not-a-time") is None
    assert tiles._laundry_minutes_to("2026-01-01T00:00:00") is None  # naive
    mt = tiles._laundry_minutes_to(future)
    assert mt is not None and 29 < mt < 31


def test_laundry_cache_ttl_matches_watcher_cadence():
    # One flat TTL, sized just under the background watcher's 5s cadence
    # (app.LAUNDRY_WATCH_S): each watcher tick reaches HA while any request
    # landing between ticks reuses the still-warm cache. The old two-speed
    # endgame TTL is gone — the watcher IS the fast lane now, everywhere,
    # not just near a projected finish.
    import time as _time

    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": ha_state("running"),
        "sensor.w_rem": ha_state("unknown"),
        "sensor.d_status": ha_state("power_off"),
        "sensor.d_rem": ha_state("unknown")}))
    assert t["machines"][0]["phase"] == "running"
    ttl = tiles._laundry_cache["http://ha"][0] - _time.monotonic()
    assert ttl <= tiles.LAUNDRY_TTL + 0.5
    assert tiles.LAUNDRY_TTL <= 5.0, \
        "cache TTL must stay under the watcher cadence or ticks re-read a warm cache"
    # the endgame machinery must be fully retired, not half-removed
    assert not hasattr(tiles, "LAUNDRY_ENDGAME_TTL")
    assert not hasattr(tiles, "_laundry_endgame")


def test_laundry_ha_outage_logging_is_edge_triggered(caplog):
    # driven every 5s by the background watcher, per-failure warnings would
    # turn a prolonged HA outage into ~48 log lines a minute — one warning
    # on the way DOWN, one info on recovery, and the next outage warns anew
    import logging

    tiles.reset_caches()
    fail = lambda req: httpx.Response(500)
    ok = lambda req: httpx.Response(200, json={"state": "running"})

    async def probe(handler):
        async with make_client(handler) as client:
            return await tiles._ha_state(client, "http://ha", "t", "sensor.x")

    with caplog.at_level(logging.DEBUG, logger="family_hub.tiles"):
        assert asyncio.run(probe(fail)) is None
        assert asyncio.run(probe(fail)) is None    # same outage: quiet
        assert asyncio.run(probe(ok)) is not None  # recovery: one info
        assert asyncio.run(probe(fail)) is None    # NEW outage: warns again
    warns = [r for r in caplog.records if r.levelno == logging.WARNING
             and "unavailable" in r.getMessage()]
    infos = [r for r in caplog.records if r.levelno == logging.INFO
             and "recovered" in r.getMessage()]
    assert len(warns) == 2 and len(infos) == 1


@pytest.mark.parametrize("code", [401, 403])
def test_a_rejected_token_is_an_error_not_a_quiet_outage(caplog, code):
    # The edge-triggered WARNING above is right for HA rebooting and wrong for
    # a revoked token: that one fails forever, so the card reads "unavailable"
    # for good while the log says the same thing it says about a 20-second
    # blip. Credential rejections get their own level, their own latch, and a
    # recovery line when a new token lands.
    #
    # But not on the FIRST refusal: HA's own ip_ban and any reverse proxy in
    # front of it also answer 403, and those heal. Three in a row is a revoked
    # token; one is noise, and an ERROR that is wrong twice a minute is how the
    # whole lane gets tuned out.
    tiles.reset_caches()
    denied = lambda req: httpx.Response(code)
    ok = lambda req: httpx.Response(200, json={"state": "running"})

    async def probe(handler):
        async with make_client(handler) as client:
            return await tiles._ha_state(client, "http://ha", "t", "sensor.x")

    def errors():
        return [r for r in caplog.records if r.levelno >= logging.ERROR]

    with caplog.at_level(logging.DEBUG, logger="family_hub.tiles"):
        for _ in range(tiles.HA_AUTH_STRIKES - 1):
            assert asyncio.run(probe(denied)) is None
        assert not errors(), "called it revoked on the first refusal"
        assert asyncio.run(probe(denied)) is None      # the strike that counts
        assert len(errors()) == 1, [r.getMessage() for r in errors()]
        assert "revoked" in errors()[0].getMessage()
        assert asyncio.run(probe(denied)) is None      # still the same token
        assert len(errors()) == 1, "re-alerted on an open incident"
        assert tiles.laundry_auth_rejected() is True

        assert asyncio.run(probe(ok)) is not None      # a new token lands
        assert tiles.laundry_auth_rejected() is False
        recovery = [r for r in caplog.records
                    if "accepted our token" in r.getMessage()]
        assert recovery and recovery[-1].levelno >= logging.WARNING, \
            "the recovery must be visible wherever the alert was"
        for _ in range(tiles.HA_AUTH_STRIKES):         # revoked again: loud again
            assert asyncio.run(probe(denied)) is None
        assert len(errors()) == 2


def test_an_isolated_refusal_never_becomes_a_revoked_token_alert(caplog):
    # A 403 from a reverse proxy or HA's ip_ban, with good reads in between,
    # must never accumulate into "your token is revoked".
    tiles.reset_caches()
    denied = lambda req: httpx.Response(403)
    ok = lambda req: httpx.Response(200, json={"state": "running"})

    async def probe(handler):
        async with make_client(handler) as client:
            return await tiles._ha_state(client, "http://ha", "t", "sensor.x")

    with caplog.at_level(logging.DEBUG, logger="family_hub.tiles"):
        for _ in range(tiles.HA_AUTH_STRIKES * 2):
            asyncio.run(probe(denied))
            asyncio.run(probe(ok))
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert tiles.laundry_auth_rejected() is False


def test_reset_caches_clears_the_auth_latch(caplog):
    # Test-hygiene infrastructure nothing else holds in place: if reset_caches
    # forgets this set, auth state bleeds between tests and shows up later as
    # an intermittent missing-ERROR failure.
    tiles.reset_caches()
    denied = lambda req: httpx.Response(401)

    async def probe():
        async with make_client(denied) as client:
            return await tiles._ha_state(client, "http://ha", "t", "sensor.x")

    with caplog.at_level(logging.DEBUG, logger="family_hub.tiles"):
        for _ in range(tiles.HA_AUTH_STRIKES):
            asyncio.run(probe())
        assert tiles.laundry_auth_rejected() is True
        tiles.reset_caches()
        assert tiles.laundry_auth_rejected() is False
        caplog.clear()
        for _ in range(tiles.HA_AUTH_STRIKES):
            asyncio.run(probe())
    assert len([r for r in caplog.records if r.levelno >= logging.ERROR]) == 1


def test_a_whitespace_token_is_treated_as_no_token(caplog):
    # A token of "   " reached HA as a malformed Authorization header while the
    # app's own startup guard called it empty. The tile and the guard must
    # agree, and neither should send the request.
    tiles.reset_caches()
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(200, json={"state": "running"})

    assert run_laundry(handler, token="   ") == {"available": False}
    assert calls["n"] == 0, "a blank token must not be sent to Home Assistant"


def test_laundry_unconfigured_or_tokenless_unavailable():
    tiles.reset_caches()
    async def run(c, t):
        async with make_client(lambda req: httpx.Response(500)) as client:
            return await tiles.laundry_tile(client, c, t)
    assert asyncio.run(run(Config(), "tok")) == {"available": False}
    assert asyncio.run(run(laundry_cfg(), "")) == {"available": False}


def test_laundry_ha_down_unavailable_and_not_cached():
    tiles.reset_caches()
    calls = {"n": 0}
    def handler(req):
        calls["n"] += 1
        return httpx.Response(500)
    assert run_laundry(handler) == {"available": False}
    first = calls["n"]
    # a failure is never cached: the next poll retries the fetch
    assert run_laundry(handler) == {"available": False}
    assert calls["n"] == 2 * first


def test_laundry_one_machine_offline_other_fine():
    # one machine's status entity failing marks THAT machine offline; the
    # other still renders — a flaky sensor can't sink the whole card.
    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": ha_state("running"),
        "sensor.w_rem": ha_state(FINISH),
        # dryer entities 404
    }))
    assert t["available"] is True
    w, d = t["machines"]
    assert w["phase"] == "running"
    assert d["phase"] == "offline" and d["finishes_at"] is None


def test_laundry_remaining_fetch_failure_keeps_status():
    # the SECONDARY remaining-time read failing only drops finishes_at; the
    # cycle still shows as running.
    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": ha_state("running"),
        "sensor.w_rem": httpx.Response(500),
        "sensor.d_status": ha_state("initial"),
        "sensor.d_rem": ha_state("unknown"),
    }))
    w, d = t["machines"]
    assert w["phase"] == "running" and w["finishes_at"] is None
    assert d["phase"] == "idle"


def test_laundry_garbage_bodies_and_timestamps_guarded():
    # valid-but-wrong JSON shapes and unparseable timestamps must degrade,
    # never throw (the route has no global handler; a raise would 500).
    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": httpx.Response(200, json=[]),      # non-dict body
        "sensor.w_rem": ha_state("not-a-timestamp"),
        "sensor.d_status": ha_state("end", last_changed="also-bad"),
        "sensor.d_rem": ha_state("unknown"),
    }))
    assert t["available"] is True    # dryer status still read
    w, d = t["machines"]
    assert w["phase"] == "offline" and w["finishes_at"] is None
    assert d["phase"] == "done" and d["status_since"] is None


def test_laundry_success_cached():
    tiles.reset_caches()
    calls = {"n": 0}
    inner = laundry_handler({
        "sensor.w_status": ha_state("running"), "sensor.w_rem": ha_state(FINISH),
        "sensor.d_status": ha_state("initial"), "sensor.d_rem": ha_state("unknown")})
    def handler(req):
        calls["n"] += 1
        return inner(req)
    t1 = run_laundry(handler)
    n = calls["n"]
    t2 = run_laundry(handler)
    assert t2 == t1 and calls["n"] == n   # served from cache, no refetch


# --- fleet console ----------------------------------------------------

ROLLUP_OK = {
    "generatedAt": "2026-08-25T12:00:00Z",
    "fleet": {"health": "ok", "hostsUp": 5, "hostsTotal": 5,
              "worstProblem": None, "alerts": 0, "cpuPercent": 17,
              "memPercent": 44, "storageUsedBytes": 3_800_000_000_000,
              "storageTotalBytes": 8_000_000_000_000, "hottestTempF": 121.0},
    "internet": {"up": True, "downMbps": 2358.0, "upMbps": 2086.0},
    "printer": {"health": "ok", "state": "printing", "job": "benchy.gcode",
                "progressPercent": 42, "remainingMinutes": 18,
                "nozzleF": 410.0, "bedF": 140.0, "online": True},
}

FLEET_KEYS = {"health", "hostsUp", "hostsTotal", "worstProblem", "alerts",
              "cpuPercent", "memPercent", "storageUsedBytes",
              "storageTotalBytes", "hottestTempF"}
PRINTER_KEYS = {"health", "state", "job", "progressPercent",
                "remainingMinutes", "nozzleF", "bedF", "online",
                "nozzleTargetF", "bedTargetF", "chamberF", "layerCurrent",
                "layerTotal", "speed", "stage", "errorCode", "ams"}
# what an older console (before the printer detail) leaves the new keys as
PRINTER_DETAIL_NONE = {"nozzleTargetF": None, "bedTargetF": None,
                       "chamberF": None, "layerCurrent": None,
                       "layerTotal": None, "speed": None, "stage": None,
                       "errorCode": None, "ams": []}
INTERNET_KEYS = {"up", "downMbps", "upMbps"}


def fleet_cfg(base="http://fleet"):
    return Config(fleet={"base": base})


def run_fleet(handler, cfg_obj=None):
    async def run():
        async with make_client(handler) as c:
            return await tiles.fleet_tile(c, cfg_obj or fleet_cfg())
    return asyncio.run(run())


def test_fleet_happy_trims_to_contract_fields():
    tiles.reset_caches()

    def handler(req):
        assert req.url.path == "/api/rollup"
        return httpx.Response(200, json=ROLLUP_OK)
    t = run_fleet(handler)
    assert t == {
        "available": True,
        "fleet": {"health": "ok", "hostsUp": 5, "hostsTotal": 5,
                  "worstProblem": None, "alerts": 0, "cpuPercent": 17,
                  "memPercent": 44, "storageUsedBytes": 3_800_000_000_000,
                  "storageTotalBytes": 8_000_000_000_000, "hottestTempF": 121.0},
        "internet": {"up": True, "downMbps": 2358.0, "upMbps": 2086.0},
        "printer": {"health": "ok", "state": "printing", "job": "benchy.gcode",
                    "progressPercent": 42, "remainingMinutes": 18,
                    "nozzleF": 410.0, "bedF": 140.0, "online": True,
                    **PRINTER_DETAIL_NONE},
    }
    assert "generatedAt" not in t   # not part of the tile contract


PRINTER_DETAIL = {
    "nozzleTargetF": 410, "bedTargetF": 149, "chamberF": 88,
    "layerCurrent": 187, "layerTotal": 412, "speed": "Standard",
    "stage": "Changing filament", "errorCode": None,
    "ams": [
        {"id": 0, "humidityPercent": 42, "trays": [
            {"slot": 0, "loaded": True, "type": "PLA", "color": "#057748",
             "name": None, "remainPercent": None, "active": False},
            {"slot": 1, "loaded": True, "type": "PETG", "color": "#688197",
             "name": "PETG Basic", "remainPercent": 75, "active": True},
            {"slot": 2, "loaded": False, "type": None, "color": None,
             "name": None, "remainPercent": None, "active": False},
        ]},
    ],
}


def test_fleet_printer_detail_passes_through_when_well_formed():
    tiles.reset_caches()
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], **PRINTER_DETAIL))
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    for key, value in PRINTER_DETAIL.items():
        assert t["printer"][key] == value, key


def test_fleet_printer_ams_is_checked_field_by_field():
    """The AMS colors land in an inline style, so only a literal #RRGGBB
    survives; a bad unit or slot is dropped on its own; nothing raises."""
    tiles.reset_caches()
    tray = {"slot": 0, "loaded": True, "type": "PLA", "color": "#057748",
            "name": None, "remainPercent": 40, "active": True}
    ams = [
        {"id": 0, "humidityPercent": 250, "trays": [
            dict(tray, color="red;background:url(x)"),     # not a hex color
            dict(tray, slot=1, color="#12345"),               # too short
            dict(tray, slot=2, remainPercent=140),            # out of range
            dict(tray, slot=3, loaded="yes"),                 # not literal True
            dict(tray, slot=-1),                              # bad slot: dropped
            "junk",                                           # dropped
        ]},
        {"id": "x", "trays": []},                             # bad id: dropped
        {"id": 1},                                            # no trays: dropped
        "junk",                                               # dropped
        {"id": 2, "humidityPercent": 30, "trays": [
            dict(tray, type="P" * 40, name=12345, active="true")]},
    ]
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], ams=ams,
                                        speed=3, stage={"x": 1}, errorCode=""))
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    p = t["printer"]
    assert p["speed"] is None and p["stage"] is None and p["errorCode"] is None
    assert [u["id"] for u in p["ams"]] == [0, 2]
    u0 = p["ams"][0]
    assert u0["humidityPercent"] is None
    # slots 0-3 kept; bad slots inside the cap are covered by
    # test_fleet_printer_ams_drops_bad_trays_and_units_inside_the_cap
    assert [tr["slot"] for tr in u0["trays"]] == [0, 1, 2, 3]
    assert u0["trays"][0]["color"] is None
    assert u0["trays"][1]["color"] is None
    assert u0["trays"][2]["remainPercent"] is None
    assert u0["trays"][3] == {"slot": 3, "loaded": False, "type": None,
                              "color": None, "name": None,
                              "remainPercent": None, "active": False}
    t2 = p["ams"][1]["trays"][0]
    assert len(t2["type"]) == 12 and t2["name"] is None and t2["active"] is False


def test_fleet_printer_ams_caps_units_and_trays():
    tiles.reset_caches()
    ams = [{"id": i, "trays": [{"slot": n, "loaded": False} for n in range(6)]}
           for i in range(12)]
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], ams=ams))
    p = run_fleet(lambda req: httpx.Response(200, json=body))["printer"]
    assert [u["id"] for u in p["ams"]] == list(range(tiles.AMS_MAX_UNITS))
    assert all([tr["slot"] for tr in u["trays"]] == [0, 1, 2, 3] for u in p["ams"])


def test_fleet_printer_ams_drops_bad_trays_and_units_inside_the_cap():
    tiles.reset_caches()
    trays = ["junk", {"slot": -1, "loaded": True}, {"slot": 1.5, "loaded": True},
             {"slot": 3, "loaded": True, "remainPercent": 0}]
    ams = [{"id": 0, "humidityPercent": 0, "trays": trays},
           {"id": 1.5, "trays": []}, {"id": True, "trays": []},
           {"id": 2, "humidityPercent": 100, "trays": [{"slot": 0, "loaded": True,
                                                        "remainPercent": 100}]}]
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], ams=ams))
    p = run_fleet(lambda req: httpx.Response(200, json=body))["printer"]
    assert [u["id"] for u in p["ams"]] == [0, 2]
    assert [tr["slot"] for tr in p["ams"][0]["trays"]] == [3]
    assert p["ams"][0]["trays"][0]["remainPercent"] == 0      # edge kept
    assert p["ams"][0]["humidityPercent"] == 0
    assert p["ams"][1]["humidityPercent"] == 100
    assert p["ams"][1]["trays"][0]["remainPercent"] == 100
    # NaN can't ride JSON, but the helper must still refuse it
    assert tiles._printer_ams([{"id": float("nan"), "trays": []}]) == []


def test_fleet_printer_color_must_be_exactly_rrggbb():
    tiles.reset_caches()
    tray = {"slot": 0, "loaded": True, "type": "PLA", "remainPercent": None}
    for bad in ("#AABBCC\n", "#AABBCCDD", "AABBCC", " #AABBCC"):
        body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], ams=[
            {"id": 0, "trays": [dict(tray, color=bad)]}]))
        tiles.reset_caches()
        p = run_fleet(lambda req: httpx.Response(200, json=body))["printer"]
        assert p["ams"][0]["trays"][0]["color"] is None, repr(bad)


def test_fleet_printer_error_code_is_none_only_for_zero_or_nothing(caplog):
    cases = (
        # no error
        ("0", None), ("00000000", None), ("000000000", None), ("0x0", None),
        (0, None), (0.0, None), (None, None), ("   ", None), (True, None),
        ("none", None), ("N/A", None), ("null", None), ("false", None),
        ("no error", None), ("No", None), ("--", None),
        # the console's shape, and the same code in other spellings
        ("03008001", "03008001"), ("3008001", "03008001"), ("0500c010", "0500C010"),
        ("0300-8001", "03008001"), ("0x03008001", "03008001"),
        (50364417, "03008001"), (50364417.0, "03008001"),
        # an unfamiliar non-empty code is still an error: shown, never dropped
        ("nope", "nope"), ("ERR-12", "ERR-12"),
        # can't be a Bambu code: logged and left off rather than made up
        (2**32, None), (1e30, None), (3008001.5, None), ([1], None), ({"a": 1}, None),
        ("123456789A", "123456789A"),
        # a stray sign or space is not a code: shown as sent, never reshaped
        ("-1", "-1"), ("1-2", "1-2"), ("12 34", "12 34"), ("0x", "0x"),
    )
    for raw, want in cases:
        tiles.reset_caches()
        body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], errorCode=raw))
        p = run_fleet(lambda req: httpx.Response(200, json=body))["printer"]
        assert p["errorCode"] == want, repr(raw)


def test_fleet_printer_impossible_error_code_is_logged_not_silent(caplog):
    tiles._error_warned.clear()
    with caplog.at_level("WARNING", logger="family_hub.tiles"):
        for raw in (2**32, 3008001.5, [1]):
            assert tiles._error_code(raw) is None
    logged = " ".join(r.message for r in caplog.records)
    for raw in ("4294967296", "3008001.5", "[1]"):
        assert raw in logged, raw


def test_fleet_printer_odd_error_code_is_logged_once_not_every_poll(caplog):
    tiles._error_warned.clear()
    with caplog.at_level("WARNING", logger="family_hub.tiles"):
        for _ in range(3):
            assert tiles._error_code("weird-code") == "weird-code"
    hits = [r for r in caplog.records if "unexpected printer error code" in r.message]
    assert len(hits) == 1


def test_fleet_printer_text_fields_are_trimmed_and_capped():
    tiles.reset_caches()
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], speed="  Standard ",
                                        stage="x" * 100))
    p = run_fleet(lambda req: httpx.Response(200, json=body))["printer"]
    assert p["speed"] == "Standard"
    assert len(p["stage"]) == 48


def test_fleet_printer_ams_non_list_is_empty_and_tile_stays_available():
    tiles.reset_caches()
    body = dict(ROLLUP_OK, printer=dict(ROLLUP_OK["printer"], ams={"x": 1}))
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    assert t["available"] is True and t["printer"]["ams"] == []


def test_fleet_extra_upstream_keys_dropped():
    tiles.reset_caches()
    body = {
        "generatedAt": "x",
        "fleet": dict(ROLLUP_OK["fleet"], extraField="nope"),
        "internet": dict(ROLLUP_OK["internet"], extraNet="nope"),
        "printer": dict(ROLLUP_OK["printer"], secretToken="nope"),
    }

    def handler(req):
        return httpx.Response(200, json=body)
    t = run_fleet(handler)
    assert "extraField" not in t["fleet"]
    assert "extraNet" not in t["internet"]
    assert "secretToken" not in t["printer"]
    assert set(t["fleet"]) == FLEET_KEYS
    assert set(t["internet"]) == INTERNET_KEYS
    assert set(t["printer"]) == PRINTER_KEYS


def test_fleet_not_configured_no_fetch():
    tiles.reset_caches()

    def fail(req):
        raise AssertionError("must not fetch when fleet is not configured")
    assert run_fleet(fail, Config()) == {"available": False}


def test_fleet_dead_upstream_unavailable_not_raise():
    tiles.reset_caches()

    def boom(req):
        raise httpx.ConnectError("refused")
    assert run_fleet(boom) == {"available": False}


def test_fleet_500_unavailable():
    tiles.reset_caches()
    assert run_fleet(lambda req: httpx.Response(500)) == {"available": False}


def test_fleet_non_dict_body_unavailable():
    for body in ([], None, "error", 42):
        tiles.reset_caches()

        def handler(req, _b=body):
            return httpx.Response(200, json=_b)
        assert run_fleet(handler) == {"available": False}


def test_fleet_missing_printer_block_unavailable():
    tiles.reset_caches()
    body = {"generatedAt": "x", "fleet": ROLLUP_OK["fleet"]}   # no printer
    assert run_fleet(lambda req: httpx.Response(200, json=body)) \
        == {"available": False}


def test_fleet_missing_fleet_block_unavailable():
    tiles.reset_caches()
    body = {"generatedAt": "x", "printer": ROLLUP_OK["printer"]}   # no fleet
    assert run_fleet(lambda req: httpx.Response(200, json=body)) \
        == {"available": False}


def test_fleet_internet_passthrough():
    # The internet sub-block is trimmed to exactly {up, downMbps, upMbps} and
    # rides through as-is (downMbps/upMbps are the ISP link capacity, not live
    # throughput; the tile doesn't interpret them, only passes them).
    tiles.reset_caches()

    def handler(req):
        return httpx.Response(200, json=ROLLUP_OK)
    t = run_fleet(handler)
    assert t["internet"] == {"up": True, "downMbps": 2358.0, "upMbps": 2086.0}


def test_fleet_missing_internet_block_soft_muted_not_unavailable():
    # A missing/non-dict internet block must NOT make the tile unavailable
    # (unlike fleet/printer): the block is normalized to all-null and the
    # card just omits the internet line. Tile stays available.
    tiles.reset_caches()
    body = {"generatedAt": "x", "fleet": ROLLUP_OK["fleet"],
            "printer": ROLLUP_OK["printer"]}   # no internet at all
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    assert t["available"] is True
    assert t["internet"] == {"up": None, "downMbps": None, "upMbps": None}

    tiles.reset_caches()
    body2 = dict(body, internet="not-a-dict")   # wrong-typed internet block
    t2 = run_fleet(lambda req: httpx.Response(200, json=body2))
    assert t2["available"] is True
    assert t2["internet"] == {"up": None, "downMbps": None, "upMbps": None}


def test_fleet_null_vitals_pass_through_as_none_not_zero():
    # Every new numeric vital is nullable; a rollup omitting them yields None
    # (the card renders "n/a"), never a fabricated 0.
    tiles.reset_caches()
    body = {
        "generatedAt": "x",
        "fleet": {"health": "warn", "hostsUp": 4, "hostsTotal": 5,
                  "worstProblem": "OMEN Server /mnt/bulk full 100%"},
        "internet": {"up": False, "downMbps": None, "upMbps": None},
        "printer": ROLLUP_OK["printer"],
    }
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    assert t["available"] is True
    for k in ("alerts", "cpuPercent", "memPercent", "storageUsedBytes",
              "storageTotalBytes", "hottestTempF"):
        assert t["fleet"][k] is None
    assert t["fleet"]["worstProblem"] == "OMEN Server /mnt/bulk full 100%"
    assert t["internet"]["up"] is False


def test_fleet_non_string_state_guarded_not_raise():
    # A flaky upstream serving a wrong-typed value (a number for `state`, a
    # string where a number belongs) must degrade the display, never raise
    # out of the fail-soft tile — the laundry numeric-state lesson.
    tiles.reset_caches()
    body = {
        "generatedAt": "x",
        "fleet": {"health": "ok", "hostsUp": 5, "hostsTotal": 5,
                  "worstProblem": None},
        "printer": {"health": "ok", "state": 12345, "job": None,
                    "progressPercent": "not-a-number", "remainingMinutes": None,
                    "nozzleF": None, "bedF": None, "online": False},
    }
    t = run_fleet(lambda req: httpx.Response(200, json=body))
    assert t["available"] is True
    assert t["printer"]["state"] == 12345
    assert t["printer"]["progressPercent"] == "not-a-number"


def test_fleet_success_cached_within_ttl_no_refetch():
    tiles.reset_caches()
    calls = {"n": 0}

    def ok(req):
        calls["n"] += 1
        return httpx.Response(200, json=ROLLUP_OK)
    first = run_fleet(ok)
    assert first["available"] is True
    seen = calls["n"]

    def boom(req):
        calls["n"] += 1
        raise AssertionError("must not re-fetch within the TTL")
    second = run_fleet(boom)
    assert second == first and calls["n"] == seen


def test_fleet_error_not_cached_retries_next_poll():
    tiles.reset_caches()

    def boom(req):
        raise httpx.ConnectError("refused")
    assert run_fleet(boom) == {"available": False}

    def ok(req):
        return httpx.Response(200, json=ROLLUP_OK)
    assert run_fleet(ok)["available"] is True


def test_fleet_label_passthrough_when_configured():
    # fleet.label is accepted+validated by config._clean_fleet and documented
    # in the README, but was dropped on the floor before reaching the tile
    # payload/card header. It must now ride straight through.
    tiles.reset_caches()
    cfg = Config(fleet={"base": "http://fleet", "label": "Print Farm"})

    def handler(req):
        return httpx.Response(200, json=ROLLUP_OK)
    t = run_fleet(handler, cfg)
    assert t["label"] == "Print Farm"


def test_fleet_no_label_key_when_not_configured():
    tiles.reset_caches()

    def handler(req):
        return httpx.Response(200, json=ROLLUP_OK)
    t = run_fleet(handler)   # fleet_cfg() has no "label"
    assert "label" not in t


def test_laundry_non_string_states_guarded():
    # A flaky upstream serving a NUMBER (or null) as the state must degrade,
    # never raise TypeError/AttributeError out of the fail-soft tile.
    tiles.reset_caches()
    t = run_laundry(laundry_handler({
        "sensor.w_status": {"state": 5, "last_changed": 7, "attributes": {}},
        "sensor.w_rem": {"state": None, "last_changed": None, "attributes": {}},
        "sensor.d_status": ha_state("end"),
        "sensor.d_rem": ha_state("unknown"),
    }))
    assert t["available"] is True
    w, d = t["machines"]
    assert w["finishes_at"] is None and w["status_since"] is None
    assert d["phase"] == "done"


def test_laundry_error_code_needs_a_comparable_episode_start():
    ev = _err_event("2026-08-17T21:01:30+00:00", "water_drain_error")
    assert tiles._laundry_error_code(ev, None) is None, "no episode start: no name"
    assert tiles._laundry_error_code(ev, "2026-08-17T21:02:00") is None, "naive vs aware"
    assert tiles._laundry_error_code(ev, "2026-08-17T21:02:00+00:00") == "water_drain_error"
