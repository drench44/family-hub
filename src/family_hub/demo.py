"""Sample-family fixtures for DEMO mode (env DEMO=1).

Everything here is fake and self-contained: a fully populated wall a stranger
can spin up for a README screenshot or a "try it" run with no calendars,
cameras, feeds, or config secrets. Dates are computed RELATIVE to a passed-in
``today`` so the demo always looks current, and the seeding runs against an
EMPTY db (guarded by app.py checking there are no people yet).

The weather/climate payloads mirror the exact dict shapes ``tiles.weather_tile``
and ``tiles.climate_tile`` return, so the frontend renders a demo wall
identically to a live one. The camera entries mirror ``_links()`` cameras but
carry ``demo: True`` (no go2rtc URLs) so the frontend paints a static
placeholder instead of a live stream.
"""
from __future__ import annotations

import datetime as dt
import time

from . import chores as chlogic
from . import db as fdb

# One demo calendar; its rail color is seeded into the kv `calendar_colors`
# map so events pick up a color exactly the way a synced Google calendar would.
DEMO_CALENDAR_ID = "demo-home"
DEMO_CALENDAR_COLOR = "#5BC9F0"

# The sample family: nicknames + their one expressive hue on the wall.
_PEOPLE = [
    ("Ava", "#E86A9E"),
    ("Milo", "#3E9BE8"),
    ("Ruby", "#E39A2A"),
]

# Weekdays Mon..Fri as a days_mask (bit 0 = Monday .. bit 6 = Sunday); Milo's
# chores ride this minus today's bit, so his card always reads "nothing this
# day" while still having a real record on the other days.
_WEEKDAYS_MASK = 0b0011111


def _add_daily_fixed(conn, title, icon, person_id, epoch):
    return fdb.add_chore(
        conn, title=title, icon=icon, schedule_kind="daily", days_mask=0,
        assign_kind="fixed", fixed_person_id=person_id, rotation_order=[],
        rotation_epoch=epoch)


# Every table seed_demo writes into; children (FK holders) before parents.
# away_periods holds a NOT NULL FK to people, so it's deleted before people.
_SEEDED_TABLES = ("completions", "occurrence_log", "served_days", "ledger",
                  "todos", "events", "chores", "away_periods", "people")
# The chore wallet's kv keys the demo writes (its PIN, settings, launch).
_SEEDED_KV = ("calendar_status", "calendar_colors", "rewards.pin",
              "rewards.pin_lock", "rewards.settings", "rewards.launch", "rewards.badges",
              "rewards.shield_rules", "rewards.ms_floor", "rewards.free_shield",
              "rewards.shield_choice")
# The demo's parent PIN, so anyone trying the demo can open every money
# setting. Printed in the README's demo section; never a real wall's PIN.
DEMO_PIN = "1234"


def is_unseeded(conn) -> bool:
    """True only if EVERY table seed_demo writes into is empty. The seed (and the
    clear_demo it triggers on a partial failure) must run only against a truly
    empty db: a real family's db can be people-less while still holding todos,
    events, or chore history (todos need no people; or every person was deleted),
    and seeding would then wipe real events and mix demo rows into real ones
    (issue #36). Guard on all seeded tables, not just people."""
    for tbl in _SEEDED_TABLES:
        if conn.execute(f"SELECT 1 FROM {tbl} LIMIT 1").fetchone() is not None:
            return False
    return True


def is_demo_seeded(conn) -> bool:
    """True if THIS db was seeded by seed_demo.

    is_unseeded() answers a different question — "is this db empty" — and using
    that as a demo marker is wrong in both directions: it calls a real family's
    fresh db a demo, and it calls an already-populated demo db not-a-demo. Keyed
    instead on the demo calendar id every seeded event carries, so it stays true
    across reopens of a persisted demo volume (including one seeded by a build
    that predates this check) and false for any real db. clear_demo empties
    `events`, so a wiped demo db correctly reads false again."""
    return conn.execute(
        "SELECT 1 FROM events WHERE calendar_id = ? LIMIT 1",
        (DEMO_CALENDAR_ID,)).fetchone() is not None


def clear_demo(conn) -> None:
    """Undo everything seed_demo writes, back to an empty db. app.py calls this
    when a seed raises partway: the fdb helpers each self-commit, so a failed
    seed can leave people/chores already written, and the "no people yet" guard
    would then treat that half-written db as already seeded. Wiping lets the
    guard fire again and the next open re-seed cleanly. Only ever runs against a
    db app.py already found empty, so it never deletes a real family's data."""
    with conn:
        for tbl in _SEEDED_TABLES:
            conn.execute(f"DELETE FROM {tbl}")
        conn.execute(
            f"DELETE FROM kv WHERE key IN ({', '.join('?' * len(_SEEDED_KV))})",
            _SEEDED_KV)


def seed_demo(conn, today: dt.date) -> None:
    """Seed the whole sample wall (people, chores, ~6 days of history, todos and
    calendar events) into an EMPTY db. Intended to run once, on first open."""
    epoch = (today - dt.timedelta(days=30)).isoformat()   # every chore predates the window

    ava, milo, ruby = (fdb.add_person(conn, name, color) for name, color in _PEOPLE)
    # Ruby's birthday is typed in (Settings, People) and falls in four days, so
    # the calendar shows it with its cake. No year: the demo never states an age.
    fdb.update_person(conn, ruby, birthday=(today + dt.timedelta(days=4)).strftime("%m-%d"))

    # Ava: four daily chores. Three are done today, "Brush the dog" is not, so
    # her card reads 3/4 today and her streak (which forgives an unfinished
    # today) counts back through the completed past days -> ~3.
    ava_laundry = _add_daily_fixed(conn, "Laundry", "🧺", ava, epoch)
    ava_cage = _add_daily_fixed(conn, "Clean rabbit cage", "🐰", ava, epoch)
    ava_workout = _add_daily_fixed(conn, "Workout", "🏃", ava, epoch)
    # a personal goal: on her card, but it earns nothing in the chore wallet
    fdb.update_chore(conn, ava_workout, kind="personal")
    ava_dog = _add_daily_fixed(conn, "Brush the dog", "🐶", ava, epoch)

    # Milo: two chores on weekdays that are NOT today (mask excludes today's
    # bit), so today's card shows "nothing this day".
    milo_mask = _WEEKDAYS_MASK & ~(1 << today.weekday())
    fdb.add_chore(conn, title="Set the table", icon="🍴", schedule_kind="days",
                  days_mask=milo_mask, assign_kind="fixed", fixed_person_id=milo,
                  rotation_order=[], rotation_epoch=epoch)
    fdb.add_chore(conn, title="Sort recycling", icon="♻️", schedule_kind="days",
                  days_mask=milo_mask, assign_kind="fixed", fixed_person_id=milo,
                  rotation_order=[], rotation_epoch=epoch)
    # Milo's one DAILY fixed chore -- unlike the two above (scheduled off
    # today), this one occurs every day, including today and any away day.
    # That's what makes his away period below always have a chore for Ava to
    # cover, whatever day of the week the demo happens to be seeded on.
    _add_daily_fixed(conn, "Feed the fish", "🐟", milo, epoch)

    # Ruby: two daily chores. "Water plants" is done today, "Trash out" is not,
    # so her streak counts back through her completed past days -> ~2.
    ruby_trash = _add_daily_fixed(conn, "Trash out", "🗑️", ruby, epoch)
    ruby_plants = _add_daily_fixed(conn, "Water plants", "🌱", ruby, epoch)

    # Ava and Ruby take turns on the dishes a WEEK at a time (rotate_every
    # 'week'): one of them has every day of this week, the other all of next
    # week. Always finished in the history below, so it never moves a streak.
    # Ruby always has THIS week, whatever the date: the order is picked from
    # the week's parity. A fixed order flipped Ava's card between five and six
    # chores every other week (and the demo test with it).
    weeks_in = chlogic._week_index(today, dt.date.fromisoformat(epoch))
    dishes_order = [ruby, ava] if weeks_in % 2 == 0 else [ava, ruby]
    dishes = fdb.add_chore(conn, title="Dishes", icon="🍽️", schedule_kind="daily",
                           days_mask=0, assign_kind="rotation", fixed_person_id=None,
                           rotation_order=dishes_order, rotation_epoch=epoch,
                           rotate_every="week")

    people = fdb.list_people(conn)
    chores = fdb.list_chores(conn)

    # Milo is on a trip: away since 2 days ago, back the day after tomorrow
    # (his last away day is tomorrow), with Ava as his backup. The dated end is
    # what makes the Chores card's trip banner show "Away until ...". Seeded here, before the history freeze below, so both the frozen
    # past days AND the live 'today' render (app.py resolves 'today' itself,
    # straight from this same away_periods row) agree: Milo's away badge, his
    # paused-not-broken streak, and Ava's "covering for Milo" tag on Feed the
    # fish are all visible the moment someone loads the demo wall.
    away_start = (today - dt.timedelta(days=2)).isoformat()
    away_end = (today + dt.timedelta(days=1)).isoformat()
    fdb.add_away_period(conn, milo, away_start, away_end, backup_person_id=ava)
    amap = fdb.away_map(conn, (today - dt.timedelta(days=6)).isoformat(),
                        today.isoformat())

    def away_view(d: dt.date) -> dict:
        """The plan_rows() away overlay for day ``d`` -- via the SAME shared
        helper the wall and the iCloud mirror use, so the demo can never drift
        from what the real render produces. A day nobody is away yields an
        empty overlay, which resolves exactly as it did before this feature."""
        return chlogic.away_view_on(amap, d.isoformat())

    # Which chore_ids count as "completed" on a day offset i days before today.
    # Ava fully completes the last 3 days then slips one earlier (capping her
    # streak at 3); Ruby fully completes the last 2 then slips (streak 2); Milo
    # completes everything that occurs. Anything not listed is left undone so a
    # day reads "partial" and the week strip looks like a real household's.
    def completed_for(i: int) -> set[int]:
        done: set[int] = set()
        # Ava: all four on days 2..3, three of four on days 1 and 4..6 (dog
        # skipped). Yesterday's miss spends her free shield, so her card asks
        # whether to keep the save or give the shield back.
        if 2 <= i <= 3:
            done |= {ava_laundry, ava_cage, ava_workout, ava_dog}
        else:
            done |= {ava_laundry, ava_cage, ava_workout}
        # Ruby: both on days 1..2, only plants from day 3 back.
        if i <= 2:
            done |= {ruby_trash, ruby_plants}
        else:
            done |= {ruby_plants}
        return done

    # Freeze the past ~6 days into the occurrence log (the same rows the wall
    # would have written live on each of those days) and record completions, so
    # streaks and the 7-day week strip render from real history.
    for i in range(6, 0, -1):
        d = today - dt.timedelta(days=i)
        # Pass the away view for any day inside Milo's away window so the
        # FROZEN log itself already reflects away: his own rows are absent
        # and his fixed chore's row belongs to Ava, tagged covering_for. If
        # this were plain plan_rows(chores, people, d), a past day drilled
        # into from the day browser would show Milo doing chores on a day he
        # was recorded away -- exactly the contradiction this task exists to
        # avoid.
        rows = chlogic.plan_rows(chores, people, d, away_view(d))
        fdb.replace_day_log(conn, d.isoformat(), rows)
        done = completed_for(i)
        for r in rows:
            # Milo has no explicit entry above, so complete his occurring rows
            # here (he's the reliable one); Ava/Ruby follow the `done` set;
            # and whoever is covering for Milo while he's away completes that
            # row too, so the covering day still reads fully "done" -- an
            # uncompleted covering row would otherwise turn one of Ava's
            # already-scripted "fully done" streak days into "partial".
            if r["person_id"] == milo or r["chore_id"] in done \
                    or r["chore_id"] == dishes or r["covering_for"] is not None:
                fdb.set_completion(conn, r["chore_id"], d.isoformat(), r["person_id"])

    _seed_wallet(conn, today, {ava: 45, ruby: 98, milo: 12})

    # Today's completions: three of Ava's four, and Ruby's plants (today's
    # occurrence log itself is written live by the hub on the first serve).
    today_str = today.isoformat()
    for chore_id, person_id in ((ava_laundry, ava), (ava_cage, ava),
                                (ava_workout, ava), (ruby_plants, ruby)):
        fdb.set_completion(conn, chore_id, today_str, person_id)

    _seed_todos(conn)
    _seed_calendar(conn, today)


def _seed_wallet(conn, today: dt.date, seeds: dict) -> None:
    """Turn the chore wallet on for the demo, two days ago, with carried-over
    streaks: Ava is part way to 100 (45, +1 kept day = 46, then yesterday's
    miss saved by her free shield), Ruby reached 100 yesterday so the first
    serve pays her $100 today, and Milo's 12 is paused while he is away.
    The two days since launch pay 30 cents a house chore."""
    from . import parent_pin, wallet
    launch = today - dt.timedelta(days=2)
    for i in range(1, 7):
        fdb.mark_served(conn, (today - dt.timedelta(days=i)).isoformat())
    with conn:
        conn.execute("UPDATE occurrence_log SET cents = 30 "
                     "WHERE kind = 'house' AND date >= ?", (launch.isoformat(),))
    parent_pin.set_pin(conn, DEMO_PIN, current=None)
    wallet.launch(conn, launch, {"bonus_on": True, "milestones": [[100, 10000]]},
                  seeds)
    # Ava reached 100 on an earlier streak: the badge outlives it
    ava = next(p["id"] for p in fdb.list_people(conn) if p["name"] == "Ava")
    past = (today - dt.timedelta(days=60)).isoformat()
    fdb.kv_set(conn, wallet.BADGES_KEY, {str(ava): [[past, 100, past]]})


def _seed_todos(conn) -> None:
    """A shared household list that reads roughly 3 now / 2 soon / 5 later."""
    for title in ("Clean the recycling bin", "Return the bottles",
                  "Order more dog food"):
        fdb.add_todo(conn, title, "now")
    for title in ("Book the dentist checkup", "Replace the porch light bulb"):
        fdb.add_todo(conn, title, "soon")
    for title in ("Plan Ava's birthday party", "Deep-clean the garage",
                  "Sort the winter clothes", "Research summer camps",
                  "Fix the squeaky back gate"):
        fdb.add_todo(conn, title, "later")


def _seed_calendar(conn, today: dt.date) -> None:
    """A handful of demo events on one calendar. Timestamps carry no timezone
    offset on purpose: fmtTime reads the wall-clock digits and the "ended" strike
    compares against the viewer's local clock, so the demo renders sensibly in
    any timezone without knowing the box's TZ here."""
    today_str = today.isoformat()
    plus3 = (today + dt.timedelta(days=3)).isoformat()

    def ev(eid, day, start, end, title):
        return {"id": eid, "calendar_id": DEMO_CALENDAR_ID, "title": title,
                "start_ts": f"{day}T{start}:00", "end_ts": f"{day}T{end}:00",
                "all_day": 0}

    def allday(eid, day, ndays, title):
        # All-day ends are exclusive (Google's convention).
        end = (day + dt.timedelta(days=ndays)).isoformat()
        return {"id": eid, "calendar_id": DEMO_CALENDAR_ID, "title": title,
                "start_ts": day.isoformat(), "end_ts": end, "all_day": 1}

    events = [
        # All-day events: the month grid draws each as a bar spanning the
        # days it covers, and the agenda tags a multi-day run "day N of M".
        # The 6-day fair usually crosses a week boundary (the clipped-arrow
        # bar); the birthday is a plain one-day all-day event.
        allday("demo-fair", today + dt.timedelta(days=2), 6, "State fair"),
        allday("demo-grandma", today + dt.timedelta(days=3), 3, "Grandma visiting"),
        allday("demo-bday", today + dt.timedelta(days=1), 1, "Aunt Jo's birthday"),
        # Ended earlier today -> renders struck through on the wall.
        ev("demo-eye", today_str, "11:30", "12:15", "Eye appointment"),
        ev("demo-pest", today_str, "14:30", "15:15",
           "Pest control: crawl space quote"),
        ev("demo-crawl", plus3, "09:00", "11:00", "Crawl space service"),
        ev("demo-guitar", plus3, "11:30", "12:15", "Guitar lesson"),
    ]
    fdb.replace_events(conn, events)
    # Mark the calendar healthy and give it a rail color, mirroring a real sync.
    fdb.kv_set(conn, "calendar_status", {"ok": True})
    fdb.kv_set(conn, "calendar_colors", {DEMO_CALENDAR_ID: DEMO_CALENDAR_COLOR})


def demo_weather() -> dict:
    """A live-shaped weather tile (matches tiles.weather_tile) for a clear,
    mild summer afternoon. The spark is a plausible 24h curve, oldest->newest,
    with ``spark_now`` marking the current hour."""
    # ~12h of "observations" behind and ~12h of "forecast" ahead; the values
    # sweep the seeded low (59) to high (81).
    spark = [62.0, 60.0, 59.0, 59.0, 61.0, 64.0, 68.0, 72.0, 74.8, 77.0,
             79.0, 80.0, 81.0, 80.0, 78.0, 75.0, 72.0, 69.0, 66.0, 64.0,
             62.0, 61.0, 60.0, 59.0]
    hour_end = (int(time.time()) // 3600 + 1) * 3600
    return {
        "available": True,
        "temp": 74.8,
        "unit": "F",
        "conditions": "Clear & sunny",
        "feels": 78,
        "feels_desc": "Warm",
        "low": 59,
        "high": 81,
        "uv": 6,
        "uv_desc": "High",
        "aqi": 42,
        "aqi_cat": "Good",
        "humidity": 57,
        "dew_point": 58.5,
        "spark": spark,
        "spark_now": 8,
        # 5-day daily forecast strip (weather card foot); first entry is today,
        # so its hi/lo echo the "high"/"low" above. Shapes tiles.weather_tile's
        # 'forecast' list: [{day, hi, lo, cond}, ...].
        # `pp` is the day's chance of rain; the strip shows it from 20% up.
        "forecast": [
            {"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & sunny", "pp": 5},
            {"day": "Tue", "hi": 84, "lo": 62, "cond": "Partly cloudy", "pp": 15},
            {"day": "Wed", "hi": 78, "lo": 61, "cond": "Scattered showers", "pp": 60},
            {"day": "Thu", "hi": 73, "lo": 57, "cond": "Thunderstorms", "pp": 85},
            {"day": "Fri", "hi": 79, "lo": 58, "cond": "Mostly sunny", "pp": 10},
        ],
        "stale": False,
        "sunrise": "06:15",
        "sunset": "20:15",
        "moon_phase": "Waxing Gibbous",
        "moon_illum": 68,
        "wind": 4,
        "wind_unit": "mph",
        "wind_gust": None,
        "wind_dir": "NW",
        # hourly chance of rain, [[end-of-hour epoch, percent], ...] from the
        # hour in progress: a dry afternoon with showers building overnight
        "rain": [[hour_end + i * 3600, pct] for i, pct in enumerate(
            [0, 0, 0, 5, 5, 10, 20, 30, 45, 55, 60, 50, 35, 20, 10, 5])],
        "alert": None,
    }


def demo_climate() -> dict:
    """A live-shaped climate tile (matches tiles.climate_tile): four rooms, all
    fresh, plus indoor RH / dew point. ``trend_f`` is each room's change in
    temperature: one room warming, one cooling, one steady and one with no
    history yet, so the card shows both arrows and both ways of drawing none."""
    return {
        "available": True,
        "rooms": [
            {"name": "Upstairs", "channel": 1, "temp_f": 75.0,
             "humidity": 48, "stale": False, "trend_f": 1.6},
            {"name": "Downstairs", "channel": 2, "temp_f": 75.0,
             "humidity": 51, "stale": False, "trend_f": 0.2},
            {"name": "Garage", "channel": 3, "temp_f": 77.0,
             "humidity": 55, "stale": False, "trend_f": -1.4},
            {"name": "Crawl Space", "channel": 4, "temp_f": 68.0,
             "humidity": 62, "stale": False, "trend_f": None},
        ],
        "indoor_rh": 51,
        "indoor_dp": 55.5,
    }


def demo_cameras() -> list[dict]:
    """Camera link entries shaped like ``_links()`` cameras but each flagged
    ``demo: True`` (no go2rtc URLs). The frontend renders a static gradient
    placeholder tile for these and skips the liveness probe. ``tone`` steers the
    placeholder's gradient (cool for the driveway, warm for the back yard);
    ``still`` names a made-up camera photo in static/demo-cams/ that the tile
    shows instead, so the README screenshot looks like a real wall. The wall
    leads with the driveway: the old front-door still looked out from inside
    the door, which the owner found odd."""
    return [
        {"src": "demo-drive", "label": "Driveway", "demo": True, "tone": "cool",
         "still": "driveway"},
        {"src": "demo-yard", "label": "Back Yard", "demo": True, "tone": "warm",
         "still": "back-yard"},
    ]


def demo_camera_page() -> list[dict]:
    """Four placeholder cameras for the Cameras-tab 2x2 grid (row-major:
    top-left, top-right, bottom-left, bottom-right). Same shape as
    ``demo_cameras()`` so DEMO renders a full grid for a README screenshot."""
    return [
        {"src": "demo-drive", "label": "Driveway", "demo": True, "tone": "cool",
         "still": "driveway"},
        {"src": "demo-walk", "label": "Front Walk", "demo": True, "tone": "cool",
         "still": "front-walk"},
        {"src": "demo-yard", "label": "Back Yard", "demo": True, "tone": "warm",
         "still": "back-yard"},
        {"src": "demo-side", "label": "Side Gate", "demo": True, "tone": "warm",
         "still": "side-gate"},
    ]


def demo_laundry() -> dict:
    """A live-shaped laundry tile (matches tiles.laundry_tile plus the route's
    ``last_done`` annotation): the washer mid-cycle finishing soon and the
    dryer freshly done, so a demo screenshot shows both signature states.
    Times are computed relative to now so the countdown always looks live."""
    now = dt.datetime.now(dt.timezone.utc)

    def iso(minutes: float) -> str:
        return (now + dt.timedelta(minutes=minutes)).isoformat()

    return {
        "available": True,
        "machines": [
            {"id": "washer", "label": "Washer", "kind": "washer",
             "phase": "running", "status": "rinsing",
             "finishes_at": iso(23), "status_since": iso(-8),
             "total_min": 48, "starts_at": None, "error": None,
             "last_done": iso(-26 * 60)},
            {"id": "dryer", "label": "Dryer", "kind": "dryer",
             "phase": "done", "status": "end",
             "finishes_at": None, "status_since": iso(-12),
             "total_min": None, "starts_at": None, "error": None,
             "last_done": iso(-12)},
        ],
    }


def _demo_tray(slot, ftype, color, name=None, remain=None, active=False) -> dict:
    """One loaded AMS slot in the fleet tile's trimmed shape."""
    return {"slot": slot, "loaded": True, "type": ftype, "color": color,
            "name": name, "remainPercent": remain, "active": active}


def demo_fleet() -> dict:
    """A live-shaped fleet tile (matches tiles.fleet_tile's trimmed contract):
    a fully healthy fleet with real-looking vitals (CPU/RAM/storage/hottest
    temp), the ISP link up at its measured capacity, and a printer mid-print,
    so a demo screenshot shows the enriched card's best state.
    ``remainingMinutes`` is a fixed count (not relative to ``now`` the way
    laundry's timestamps are; the printer contract carries a duration, not
    an ISO instant, so there is nothing to re-anchor)."""
    return {
        "available": True,
        "fleet": {
            "health": "ok",
            "hostsUp": 3,
            "hostsTotal": 3,
            "worstProblem": None,
            "alerts": 0,
            "cpuPercent": 17,
            "memPercent": 44,
            "storageUsedBytes": 3_800_000_000_000,
            "storageTotalBytes": 8_000_000_000_000,
            "hottestTempF": 121.0,
        },
        "internet": {
            "up": True,
            "downMbps": 2358.0,
            "upMbps": 2086.0,
        },
        "printer": {
            "health": "ok",
            "state": "RUNNING",
            "job": "Desk_lamp_4_colors.3mf",
            "progressPercent": 45,
            "remainingMinutes": 96,
            "nozzleF": 428,
            "bedF": 149,
            "online": True,
            "nozzleTargetF": 428,
            "bedTargetF": 149,
            "chamberF": 88,
            "layerCurrent": 187,
            "layerTotal": 412,
            "speed": "Standard",
            "stage": None,
            "errorCode": None,
            "ams": [
                {"id": 0, "humidityPercent": 21, "trays": [
                    _demo_tray(0, "PLA", "#1F8A5B"),
                    _demo_tray(1, "PLA", "#F4F1EA", "PLA Basic", 62, active=True),
                    _demo_tray(2, "PLA", "#D6372E"),
                    _demo_tray(3, "PETG", "#2C6BD1", "PETG HF", 88),
                ]},
                {"id": 1, "humidityPercent": 34, "trays": [
                    _demo_tray(0, "PLA", "#1B1B1F"),
                    {"slot": 1, "loaded": False, "type": None, "color": None,
                     "name": None, "remainPercent": None, "active": False},
                    _demo_tray(2, "PLA", "#F2B33D", "PLA Matte", 35),
                    _demo_tray(3, "TPU", "#8E5BD0"),
                ]},
            ],
        },
    }


def demo_laundry_log() -> dict:
    """A live-shaped cycle log (matches /api/laundry/log): the dryer's
    observed finish plus a washer missed-finish — the two row shapes the
    real endpoint produces. Times relative to now, like demo_laundry."""
    now = dt.datetime.now(dt.timezone.utc)

    def iso(minutes: float) -> str:
        return (now + dt.timedelta(minutes=minutes)).isoformat()

    return {"entries": [
        {"ts": iso(-47), "machine": "dryer", "prev_phase": "running",
         "phase": "done", "status": "end", "finishes_at": None,
         "status_since": iso(-47), "note": None},
        {"ts": iso(-26 * 60), "machine": "washer", "prev_phase": "running",
         "phase": "idle", "status": "power_off",
         "finishes_at": iso(-26 * 60 - 2), "status_since": iso(-26 * 60),
         "note": "missed_finish"},
    ]}


def demo_backups() -> dict:
    """A live-shaped Settings > Backups state (matches GET /api/backups): the
    hourly copy 20 minutes ago, a few days of copies on hand, and the settings
    files saved with a password. Times relative to now, like demo_laundry."""
    now = dt.datetime.now(dt.timezone.utc)
    at = (now - dt.timedelta(minutes=20)).isoformat()
    stamp = (dt.datetime.now() - dt.timedelta(minutes=20)).strftime("%Y%m%d-%H%M")
    tested = (dt.datetime.now() - dt.timedelta(days=12)).strftime("%Y%m%d-%H%M")
    return {
        "enabled": True, "why_off": None, "switch_on": True, "scheduled": True,
        "every_s": 3600, "dir": "/mnt/nas/family-hub", "running": False,
        "last_ok": {"at": at, "snapshot": f"hub-{stamp}.db", "bytes": 1843200},
        "last_error": None,
        "settings": {"at": at, "file": f"settings-{stamp}.fhb",
                     "files": ["config.json", "env", "pin.key", "token.json", "wyze.env"]},
        "settings_error": None,
        "counts": {"hourly": 48, "daily": 9, "weekly": 2, "monthly": 1, "settings": 3},
        "counts_error": None,
        "keep": {"hourly": 48, "daily": 14, "weekly": 8, "monthly": 12, "settings": 14},
        "password_set": True, "password_problem": False,
        "password_set_at": (now - dt.timedelta(days=3)).isoformat(),
        # the monthly restore test, passed twelve days ago
        "restore_test": {"at": (now - dt.timedelta(days=12)).isoformat(), "ok": True,
                         "snapshot": f"hub-{tested}.db", "reason": None,
                         "settings_file": f"settings-{tested}.fhb", "settings_checked": True,
                         "settings_skip": None,
                         "last_pass_at": (now - dt.timedelta(days=12)).isoformat()},
        "restore_test_overdue": False,
    }


def demo_year(today: dt.date) -> dict:
    """A full, made-up year for the year in review. The demo's own history is
    a week long, so the real maths would have nothing to say. Open all year
    here, so anyone trying the demo can see it."""
    year = today.year if today.month >= 7 else today.year - 1
    months = [231, 244, 262, 255, 281, 268, 249, 240, 276, 312, 291, 275]

    def person(i, total, best, top):
        name, color = _PEOPLE[i - 1]
        return {"id": i, "name": name, "color": color, "total": total, "best": best,
                "top": [{"icon": ic, "title": t, "n": n} for ic, t, n in top]}
    return {
        "year": year, "total": sum(months), "since": None,
        "months": [{"m": i + 1, "n": n} for i, n in enumerate(months)],
        "busiest": {"day": f"{year}-10-10", "n": 19}, "washed": 214, "dried": 207,
        "laundry_since": None,
        "people": [
            person(1, 1208, 100,
                   [("\U0001F9FA", "Laundry", 301), ("\U0001F430", "Clean rabbit cage", 288),
                    ("\U0001F436", "Brush the dog", 274)]),
            person(2, 1012, 64,
                   [("\U0001F41F", "Feed the fish", 322), ("\U0001F4DA", "Reading", 247),
                    ("\U0001F9F9", "Sweep the kitchen", 180)]),
            person(3, 964, 100,
                   [("\U0001F331", "Water plants", 296), ("\U0001F37D\uFE0F", "Dishes", 251),
                    ("\U0001F5D1\uFE0F", "Trash out", 160)]),
        ]}
