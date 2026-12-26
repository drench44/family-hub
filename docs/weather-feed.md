# The weather feed (`wx.json`) — contract & gotchas

The native weather card (`tiles.weather_tile` → `renderWeather`/`weatherCardHtml`)
is fed by **one external JSON document**, `GET {weather_base}/wx.json`. This page
exists so nobody has to re-discover the feed's shape by guessing — a mistake this
repo has already paid for (a since-removed `hourlyTemps` key that the feed never
had silently blanked the temp chart for weeks; see `_weather_spark`).

**If you're about to read a field off the feed, it must appear in the inventory
below.** If it doesn't, the feed does not provide it — do not guess a key name.

## Where the feed lives / how to read it

- `weather_base` is set in the operator's **private** `config.json` (never in this
  public repo — it's a LAN URL, and LAN addresses stay out of the repo). It is not
  on your dev checkout either.
- The feed is a **separate service** from family-hub — a different port on the LAN.
  The producer is the operator's own weather script (a WeatherFlow Tempest station
  plus derived almanac fields). The operator keeps the real host/port in the
  private deploy notes.
- To see the live feed during development, read `weather_base` out of the deploy
  box's config and curl it (no address hardcoded here):

  ```sh
  ssh <deploy-box> 'cd <app-dir> && curl -s \
    "$(python3 -c "import json;print(json.load(open(\"config.json\"))[\"weather_base\"])")/wx.json"' \
    | python3 -m json.tool
  ```

- A seasonal look reads the weather too (`sky.js`): `conditions`, `sunrise`,
  `sunset`, and the wind as `wind` (`windAvg`, or `windSpd` without it) with
  `wind_unit`.
- The family-hub endpoint `/api/tiles/weather` returns the **trimmed** shape
  (only the keys `weather_tile` copies), not the raw feed — so it is NOT the place
  to look for fields the card doesn't yet use.

## What the feed provides (verified 2026-12-24)

It is a real-time feed for one location, plus a multi-day forecast:

| Horizon | What exists | Field(s) |
|---|---|---|
| Now | current conditions | `temp` `tempUnit` `feelsLike` `feelsDesc` `conditions` `humidity` `dewPoint` `uvIndex` `uvDesc` `aqi` `aqiCategory` `windSpd`/`windGust`/`windCardinal` `slp` `rainToday`/`rainRate` |
| Today | observed + forecast high/low | `obsLow`/`obsHigh` (observed so far), `fcLow`/`fcHigh` (today's forecast) |
| ±12h | hourly **temperature** curve | `tempSeries` = `{"temps": [24 hourly °, oldest→newest], "nowIndex": i}` |
| +48h | hourly **forecast** | `fcHourly` = 48 of `[epoch, temp]` (temperature only, read when the feed has no `tempSeries`; see [Weather Almanac's own spelling](#weather-almanacs-own-spelling)). `fcHourlyPct` = up to 48 of `[epoch, percent]`, the chance of rain for each hour (the chart's rain bars; see below) |
| +7d | **daily forecast** | `dailyForecast` = `[{day, hi, lo, cond}, …]` (7 entries, today first; feeds the 5-day strip). `fcDaily` carries the same days with more fields (`day, date, today, hi, lo, code, pp, qpf, gust`); the card reads `pp`, the day's chance of rain, and uses `day`, `date` and `today` to put it (and the temperature right now) on the right day (see below) |
| +12h | hourly **AQI** curve | `aqiForecast` = `[[epoch, aqi], …]` (12 points), plus `aqiPeak`/`aqiPeakTime`/`aqiTrend` |
| Astronomy | sun/moon | `sunrise` `sunset` `daylight` `moonPhase` `moonIllum` `moonrise` `moonset` `nextFull` `nextNew` |
| Meta | staleness/alerts | `weatherStale` `weatherAgeSec` `aqiStale` `alerts` `alertsStale` `alertCount` |

**Clock strings follow the feed's own clock setting.** `sunrise`, `sunset`,
`moonrise`, `moonset`, `time` and every other clock string come out as
`"06:58"` (24-hour) or `"6:58 AM"` / `"6 AM"` (12-hour, a no-break space before
the meridiem), depending on how the feed is configured. Never parse them
directly on the client: the tile normalizes `sunrise`/`sunset` to `"HH:MM"`
(`tiles._clock_24h`) before the card's sky phase reads them. Any new clock
field needs the same treatment.

Full key list (for reference — types/notes): `ts, station, date, time,
locationLine, temp, tempUnit, feelsLike, feelsDesc, tempTrendPerHr, temp24hDelta,
obsLow, obsLowTime, obsHigh, obsHighTime, tempSeries, fcLow, fcHigh, humidity,
dewPoint, conditions, conditionsNote, fcHour, fcWind, fcPrecipPct, fcDailyPct,
windSpd, windUnit, windAvg, windGust, windMax, windDir, windCardinal, windStatus,
slp, slpUnit, slpTrendPerHr, slpTrendDesc, slp24High, slp24Low, rainToday,
rainYest, rainMonth, rainYear, rainUnit, rainRate, rainStatus, drySpellDays,
lastRainDate, lastRainAmt, uvIndex, uvDesc, radiation, radUnit, sunrise, sunset,
sunFrac, daylight, peakSun, aqi, aqiCategory, aqiPm25, aqiForecast, aqiPeak,
aqiPeakTime, aqiForecastCat, aqiTrend, aqiTrendText, aqiStale, weatherStale,
weatherAgeSec, alerts, alertCount, alertsStale, alertsAsOf, moonPhase, moonIllum,
moonrise, moonset, nextFull, nextNew, lightning*, sager*, fcHourly, fcHourlyPct, fcDaily,
dailyForecast, fcStale, fcModel, fcAgeSec, aqiAgeSec, alertsAgeSec, obsSource,
obsFields, obsTs, obsAgeSec, dayStartTs, conditionsSource, stationDerived,
slpSeries, slpOutlook, rain* (Source, TotalsFrom, SeamAdjusted, Fields,
RateAgeSec, MissingDays, RateMm), radar`.

### The multi-day forecast arrived in late August 2026

Until then the feed had no daily forecast, and this page said so. It now emits
`dailyForecast` (the contract below) and the richer `fcDaily`/`fcHourly`
arrays. The 5-day strip reads `dailyForecast`, plus `pp` from `fcDaily`.
A feed without `dailyForecast` or `tempSeries` gets them made from these two
(see [Weather Almanac's own spelling](#weather-almanacs-own-spelling)). Before reading anything else off `fcDaily` or
`fcHourly`, check its shape against the live feed as described above.

## What the card reads besides the basics (added 2026-12-24)

Each of these is optional. A feed without it gives a card without that part,
never an error and never a made-up value.

- **`fcHourlyPct`**: the chance of rain by the hour, a list of
  `[epoch_seconds, whole percent 0 to 100]`, oldest first, up to 48 entries.
  The epoch is the END of the hour the percent describes, so the first entry
  is the hour in progress and its bar runs from `epoch - 3600` to `epoch`. An
  hour with no figure is left out of the list (never `null`), so bars are
  placed by their epoch and not by their place in the list. It is `[]` when
  there is no data, and an older feed has no such key. The tile cleans it into
  `rain` (`tiles._weather_rain`: whole seconds, whole percents, sorted, one
  entry an hour, at most 48) and the chart draws a bar for each coming hour
  at 20% or more. `fcHourly` itself has no rain chance in it. A list with
  entries of which none is usable is logged once.
- **`fcStale`** (bool, with `fcAgeSec` beside it): true when the feed could
  not refresh its forecast. The tile then gives no hourly rain bars and no
  daily chances, so an old forecast is never drawn as if current; the days'
  highs and lows still show. A missing flag (an older feed) counts as fresh.
- **`fcDaily[].pp`**, with **`date`** and **`today`**: the day's chance of
  rain, 0 to 100, on a row like `{"day": "THU", "date": "2026-12-24",
  "today": true, "pp": 95}`. `date` is the day in the feed's own local date,
  and `today` is the feed saying which row that is. The tile
  (`tiles._weather_day_pops`) joins the rows to `dailyForecast` strictly,
  because a percent on the wrong day is worse than none:
  - when `dailyForecast[].day` is an ISO date, each day takes the row with
    the same `date`;
  - otherwise by position, checking each pair's weekday (`THU` against
    `Thu`); one pair that disagrees drops every percent;
  - a row whose `date` is not on the weekday its `day` names drops them all;
  - the first column, which the card labels "Today", only ever takes the row
    marked `today: true`. The hub cannot work out the feed's local date for
    itself (it may run in another timezone), so it takes the feed's word and
    shows no percent there without it.

  `fcDaily[].gust` is in km/h, not the feed's `windUnit`; the card does not
  read it. Rows that are there but give nothing are logged once.
- **`windGust`**, **`windCardinal`**: the gust in `windUnit` (often `null`,
  which is normal) and the compass point the wind blows from (`"SE"`). The
  wind reading says "Gusts 25" only when the gust is well above the steady
  wind, else "From SE", else nothing. The steady wind (`windAvg`, or `windSpd`
  without it) also sets how fast the sky's clouds drift and how far its rain
  leans, in four steps. The page turns the speed into mph first, from
  `windUnit` (`mph`, `km/h`, `m/s` or `kn`), for those steps and the gust
  rule; the number shown stays in the feed's unit.
- **`alerts`**, **`alertsStale`**: the weather alerts in force, worst first,
  each like `{event, level, until, …}`. `level` is one of `warning`, `watch`,
  `advisory`, `statement`, `outlook`; `until` is the end as epoch seconds, or
  `null`. The card shows the first one whose level is a warning, a watch or an
  advisory, and only when `alertsStale` is exactly `false`, the alert has not
  ended, and the feed itself is not frozen (`tiles._weather_alert`). The page
  checks the end time again at every redraw, so an alert goes the minute it
  ends even between polls. Never show an alert the feed cannot vouch for.
  The level is read in any letter case. A stale list, an ended alert and a
  statement or outlook are skipped quietly; an alert skipped because of its
  SHAPE (an unknown level word, an end time as text, no `event`, `alerts`
  not a list, no `alertsStale` beside real alerts) is logged once for each
  shape, so a renamed field cannot hide a real warning without a trace.
- **`moonPhase`**, **`moonIllum`**: the night sky's moon.

## The 5-day forecast strip — the contract it waits for

The weather card renders a 5-day strip (`wxForecastHtml`) from a
`weather_tile` payload key **`forecast`**, and `weather_tile` builds that from a
feed key **`dailyForecast`** (each day also gets `pp`, the chance of rain
joined from `fcDaily` as described above, or `null`). If the key is ever missing, the strip is absent
by design (fail-soft: fewer than 2 usable days → nothing renders, exactly like the
temp chart's <2-point rule).

**The contract** (the live feed follows it): a `dailyForecast` array, today
first, up to ~7 entries (the card shows the first 5):

```json
"dailyForecast": [
  {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & Sunny"},
  {"day": "Tue", "hi": 84, "lo": 62, "cond": "Partly Cloudy"},
  {"day": "Wed", "hi": 78, "lo": 61, "cond": "Scattered Showers"}
]
```

- `day` — a short weekday label (`"Mon"`) or an ISO date; the card relabels the
  first entry "Today" itself. Optional (a column with no label still shows temps).
- `hi` / `lo` — daily high / low, numbers in the same unit as `temp` (`tempUnit`).
  Either may be null/absent; the card dashes the missing end and still shows the
  other. If BOTH are missing the entry is dropped.
- `cond` — the day's conditions **text** (same vocabulary as `conditions`). The
  card maps it to a drawn glyph via `wxCondKey` (clear/partly/cloudy/rain/storm/
  snow/fog; unknown → partly). Optional → a plain cloud glyph.

For a WeatherFlow Tempest producer this maps directly from the
`better_forecast` endpoint's `forecast.daily[]`
(`day_start_local`→`day`, `air_temp_high`→`hi`, `air_temp_low`→`lo`,
`conditions`→`cond`).

### Weather Almanac's own spelling

[Weather Almanac](https://github.com/gneitzke/weather-almanac) is the public feed the
setup guide points to. It has no `dailyForecast`, `tempSeries` or `weatherStale`, so
`tiles._weather_adopt` fills those in before the card is built. A feed that has one of
these keys keeps its own.

| The card reads | Made from | Left out when |
|---|---|---|
| `dailyForecast` | `fcDaily` (`day`, `hi`, `lo`, and `code`, a WMO weather code, turned into words) | `fcStale`, or the first row is not marked `today` or has no temperatures |
| `tempSeries` | `temp`, then the next 23 entries of `fcHourly` (`[epoch, temp, ...]`), with `nowIndex` 0 | `fcStale`, or the next hour is missing. A later gap ends the chart there |
| `weatherStale` | `obsAgeSec` over 30 minutes. Its `ts` keeps ticking when the station goes quiet | there is no `obsAgeSec` |

`tiles._weather_forecast` accepts a few obvious aliases too (`high`/`low`,
`conditions`) so a slightly different producer shape still works, but the names
above are the contract — emit those.
