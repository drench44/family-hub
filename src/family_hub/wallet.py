"""The chore wallet's money: the glue between the database and rewards.py.

- A child's run (streak, shields) is worked out from the frozen log, the
  completions and the served days since launch, never stored.
- Chore earnings are summed from the log's frozen ``cents`` on house rows
  that were done. Streak bonuses and payouts are ledger rows.
- Wallet = all chore earnings + all bonuses - all payouts. An old-day edit
  after a payout (PIN-guarded) moves the wallet, even below zero.
- The summary (``summary``) splits that same balance into what came in
  since the last full payout. Paid zeroes the wallet, so it starts over by itself.
- A bonus is paid once per (child, run, streak length) and never clawed back.
- "Earns money" off (people.earns 0) is streak only. Their rows are served
  at 0 and frozen ``earning`` 0, so they are left out of the money and the
  chore count; no bonus is paid. The run counts as usual. The switch never
  rewrites a frozen row: a chore done while earning keeps its pay, and the
  unpaid balance stays until Paid. Back on, only milestones still ahead pay.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re

from . import db as fdb
from . import parent_pin
from . import rewards as rw

LAUNCH_KEY = "rewards.launch"
SHIELD_RULES_KEY = "rewards.shield_rules"
MS_FLOOR_KEY = "rewards.ms_floor"
SETTINGS_KEY = "rewards.settings"
FREE_SHIELD_KEY = "rewards.free_shield"
SHIELD_CHOICE_KEY = "rewards.shield_choice"
BADGES_KEY = "rewards.badges"
KEEP, GIVE_BACK = "kept", "given_back"
FIX_CUTOFF_DEFAULT = "09:00"

log = logging.getLogger("family_hub")
_logged_mismatch: set = set()     # (person, payout id) already logged


def edit_floor(conn, now: dt.datetime) -> dt.date | None:
    """The oldest day a tick may still change without the parent PIN, or
    None when the wallet is off or no PIN is set (then any day may change,
    as on the wall). Today,
    or yesterday until the morning cutoff. For callers outside the web app
    (the iPhone reminder sync); the app's own guards use the same rule."""
    if not (fdb.kv_get(conn, LAUNCH_KEY) and parent_pin.is_set(conn)
            and fdb.integration_enabled(conn, "rewards", default=True)):
        return None
    cut = ((fdb.kv_get(conn, SETTINGS_KEY) or {}).get("fix_cutoff")
           or FIX_CUTOFF_DEFAULT)
    hh, mm = (int(x) for x in cut.split(":"))
    y = now.date() - dt.timedelta(days=1)
    return y if (now.hour, now.minute) < (hh, mm) else now.date()


def shield_rules(conn, settings: dict, launch: dict) -> list:
    """The shield settings in force on each day since launch, oldest first:
    [[from_day, on, every, max], ...]. A wallet launched before rules were
    recorded uses today's settings from launch day."""
    rules = fdb.kv_get(conn, SHIELD_RULES_KEY)
    if rules:
        return [tuple(r) for r in rules]
    return [(launch["day"], bool(settings.get("shields_on", True)),
             int(settings.get("shield_every", 20)),
             int(settings.get("shield_max", 2)))]


def record_shield_rule(conn, settings: dict, launch: dict, today: dt.date) -> None:
    """New shield settings apply from today on; earlier days keep theirs."""
    rules = [list(r) for r in shield_rules(conn, settings, launch)
             if r[0] < today.isoformat()]
    rules.append([today.isoformat(), bool(settings["shields_on"]),
                  int(settings["shield_every"]), int(settings["shield_max"])])
    fdb.kv_set(conn, SHIELD_RULES_KEY, rules)


def record_milestone_floor(conn, pid: int, run) -> None:
    """Milestones changed while this run was going: whatever the run already
    passed is behind it, so only milestones still ahead can pay."""
    floors = fdb.kv_get(conn, MS_FLOOR_KEY) or {}
    if run.run_key:
        floors[str(pid)] = [run.run_key, int(run.streak)]
    else:
        floors.pop(str(pid), None)
    fdb.kv_set(conn, MS_FLOOR_KEY, floors)


def record_earning_on(conn, pid: int, run) -> None:
    """Earning switched back on during this run: the milestones it passed
    while streak only are behind it and never pay. Only milestones still
    ahead do. A floor already further along the same run is kept."""
    if not run.run_key:
        return
    floors = fdb.kv_get(conn, MS_FLOOR_KEY) or {}
    cur = floors.get(str(pid))
    if cur and cur[0] == run.run_key and int(cur[1]) >= int(run.streak):
        return
    floors[str(pid)] = [run.run_key, int(run.streak)]
    fdb.kv_set(conn, MS_FLOOR_KEY, floors)


def grant_free_shields(conn, today: dt.date) -> None:
    """Give every person who has never had one their one free shield, dated
    ``today`` (owner, 2026-12-04: "give everyone one freebie to start
    with"). Stored as {person id: day}; the run adds it on that day, so it
    is given once and a reset never brings it back. Writes only when someone
    is new, and never inside a run read (a payout reads runs in its own
    transaction).

    The read and the write are one IMMEDIATE transaction, so two hub builds
    at once cannot drop each other's grants. A connection already inside a
    transaction is left alone (committing would commit the caller's work):
    it raises, and the caller logs it and tries again on the next build."""
    if conn.in_transaction:
        raise RuntimeError("free shield grant inside an open transaction")
    conn.execute("BEGIN IMMEDIATE")
    try:
        gifts = _gift_map(conn)
        new = {str(p["id"]): today.isoformat()
               for p in fdb.list_people(conn, include_inactive=True)
               if str(p["id"]) not in gifts}
        if new:
            conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?, ?)",
                         (FREE_SHIELD_KEY, json.dumps({**gifts, **new})))
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def _gift_map(conn) -> dict:
    gifts = fdb.kv_get(conn, FREE_SHIELD_KEY)
    if gifts is None:
        return {}
    if not isinstance(gifts, dict):
        raise ValueError(f"{FREE_SHIELD_KEY} is not a map: {gifts!r:.80}")
    return gifts


def free_shield_day(conn, pid: int) -> str | None:
    """The day this person's free shield was given, or None. A corrupt map
    is logged and read as no gift, so one bad value never hides the wallet."""
    try:
        return _gift_map(conn).get(str(pid))
    except ValueError:
        log.error("free shield map unreadable; no gift counted", exc_info=True)
        return None


def shield_choices(conn, pid: int) -> dict:
    """This person's answers about saved days: {'YYYY-MM-DD': 'kept' |
    'given_back'}. Stored as {person id: {day: choice}}. A corrupt map
    raises ValueError: a give-back is history, so reading it as "no
    choices" would quietly bring an ended run back (and could pay a bonus
    on it). The card says "Wallet unavailable" instead, like any other
    wallet failure."""
    choices = fdb.kv_get(conn, SHIELD_CHOICE_KEY) or {}
    if not isinstance(choices, dict):
        raise ValueError(f"{SHIELD_CHOICE_KEY} is not a map: {choices!r:.80}")
    mine = choices.get(str(pid)) or {}
    if not isinstance(mine, dict):
        raise ValueError(f"{SHIELD_CHOICE_KEY}[{pid}] is not a map: {mine!r:.80}")
    return mine


def bonus_paid_today(conn, pid: int, run_key: str | None, today: dt.date) -> bool:
    """A streak bonus was paid today on this run. Then yesterday's save has
    already paid off, so its shield can no longer be given back (a child
    would keep both the bonus and the shield)."""
    ts = today.isoformat()
    return bool(run_key) and any(
        r["kind"] == "bonus" and r["run_key"] == run_key and r["day"] == ts
        for r in fdb.ledger_for(conn, pid))


def given_back_days(conn, pid: int) -> set:
    return {d for d, ch in shield_choices(conn, pid).items() if ch == GIVE_BACK}


def set_shield_choice(conn, pid: int, day: str, choice: str | None) -> None:
    """Record (or with None, clear) this person's answer for a saved day.
    The read and the write are one IMMEDIATE transaction, so two taps at
    once cannot drop each other's answers. A corrupt map refuses the write
    rather than overwrite what is there."""
    if choice not in (KEEP, GIVE_BACK, None):
        raise ValueError(f"unknown shield choice {choice!r}")
    if conn.in_transaction:
        raise RuntimeError("shield choice inside an open transaction")
    conn.execute("BEGIN IMMEDIATE")
    try:
        choices = fdb.kv_get(conn, SHIELD_CHOICE_KEY) or {}
        if not isinstance(choices, dict):
            raise ValueError(f"{SHIELD_CHOICE_KEY} is not a map: {choices!r:.80}")
        mine = dict(choices.get(str(pid)) or {})
        if choice is None:
            mine.pop(day, None)
        else:
            mine[day] = choice
        choices[str(pid)] = mine
        conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?, ?)",
                     (SHIELD_CHOICE_KEY, json.dumps(choices)))
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def earns(conn, pid: int) -> bool:
    """The person's "Earns money" switch (a person who is gone earns nothing)."""
    return bool(fdb.get_person_earns(conn, pid))


PACE_DAYS = 56


def _seed(launch: dict, pid: int) -> tuple[int, str]:
    return (int((launch.get("seeds") or {}).get(str(pid), 0)),
            "seed:" + launch["day"])


PAUSED_KEY = "rewards.paused"


def record_active_change(conn, pid: int, active: bool, today: dt.date) -> None:
    """A person switched off from ``today`` (or back on from ``today``). The
    days they were off count like away days: their chores left the wall, so
    those days must not count as kept rest days."""
    paused = fdb.kv_get(conn, PAUSED_KEY) or {}
    spans = [list(s) for s in paused.get(str(pid), [])]
    ts = today.isoformat()
    if not active:
        if not (spans and spans[-1][1] is None):
            spans.append([ts, None])
    elif spans and spans[-1][1] is None:
        end = (today - dt.timedelta(days=1)).isoformat()
        if end < spans[-1][0]:
            spans.pop()                  # off and back on the same day
        else:
            spans[-1][1] = end
    paused[str(pid)] = spans
    fdb.kv_set(conn, PAUSED_KEY, paused)


def paused_days(conn, pid: int, today: dt.date) -> set:
    out = set()
    for lo, hi in (fdb.kv_get(conn, PAUSED_KEY) or {}).get(str(pid), []):
        d, end = dt.date.fromisoformat(lo), dt.date.fromisoformat(hi) if hi else today
        while d <= min(end, today):
            out.add(d.isoformat())
            d += dt.timedelta(days=1)
    return out


def person_run(conn, pid: int, today: dt.date, settings: dict, launch: dict,
               away: set) -> rw.Run:
    """The run as of today. A run only starts once a person has house chores:
    someone with none yet (added after launch, personal goals only, a parent
    on the wall) has no streak until their first house chore day, so empty
    days before it never count as kept. A seeded run starts on launch day."""
    start = launch["day"]
    rows: dict[str, list] = {}
    for r in fdb.logs_between(conn, start, today.isoformat()):
        if r["person_id"] == pid:
            rows.setdefault(r["date"], []).append(r)
    seed, seed_key = _seed(launch, pid)
    if not seed:
        house = sorted(ds for ds, rs in rows.items()
                       if any((r.get("kind") or "house") == "house" for r in rs))
        if not house:
            return rw.Run(0, 0, None, {})
        start = house[0]
    done = {(r["chore_id"], r["date"])
            for r in fdb.completions_between(conn, start, today.isoformat())}
    return rw.run_state(
        rows, done, start=dt.date.fromisoformat(start), today=today,
        away=set(away) | paused_days(conn, pid, today),
        served=fdb.served_between(conn, start, today.isoformat()),
        seed=seed, seed_key=seed_key,
        shield_rules=shield_rules(conn, settings, launch),
        gift_day=free_shield_day(conn, pid),
        given_back=given_back_days(conn, pid))


def _run_start(run_key: str, launch_day: str) -> str:
    return launch_day if run_key.startswith("seed:") else run_key


def award(conn, pid: int, run: rw.Run, settings: dict, today: dt.date) -> list:
    """Pay every milestone this run has reached and not been paid for.

    A run's floor is what is already paid on it (for the seeded run, never
    below the seed: launch() paid whatever the seed had passed). A milestone
    already paid at the same streak length on or after this run's first day
    is skipped too, so a late fix that re-keys a run cannot pay it twice."""
    if not settings.get("bonus_on") or not run.run_key or run.streak <= 0:
        return []
    if not earns(conn, pid):
        return []                       # streak only: no bonus
    launch = fdb.kv_get(conn, LAUNCH_KEY)
    if not launch:
        return []
    ledger = [r for r in fdb.ledger_for(conn, pid) if r["kind"] == "bonus"]
    floor = max([r["at_streak"] for r in ledger if r["run_key"] == run.run_key],
                default=0)
    seed, seed_key = _seed(launch, pid)
    if run.run_key == seed_key:
        floor = max(floor, seed)
    changed = (fdb.kv_get(conn, MS_FLOOR_KEY) or {}).get(str(pid))
    if changed and changed[0] == run.run_key:
        floor = max(floor, int(changed[1]))
    start = _run_start(run.run_key, launch["day"])
    taken = {r["at_streak"] for r in ledger if r["day"] >= start}
    paid = []
    for at, cents in rw.milestones_crossed(floor, run.streak,
                                           settings.get("milestones") or []):
        if at in taken:
            continue
        rid = fdb.add_ledger(conn, person_id=pid, kind="bonus", cents=cents,
                             day=today.isoformat(), run_key=run.run_key,
                             at_streak=at,
                             note=f"{rw.lap(at, settings)}-day streak")
        if rid:
            paid.append({"id": rid, "at_streak": at, "cents": cents})
    return paid


def _shown_at(row: dict) -> int:
    """The number a paid milestone was shown as the day it was paid (its
    note), so changing the steps later never renames it: with the count
    starting over, day 200 was paid as "100-day streak"."""
    m = re.match(r"(\d+)-day streak", row.get("note") or "")
    return int(m[1]) if m else int(row["at_streak"])


MOMENT_DAYS = 7   # how long the hub still names a milestone it reached
GOLD_DAYS = 2     # how long the card stays gold: the day itself and all of the next


def moment(conn, pid: int, run: rw.Run, settings: dict, today: dt.date,
           earning: bool) -> dict | None:
    """The newest streak milestone reached in the last MOMENT_DAYS days, for
    the wall's full-screen celebration, or None.

    ``id`` is stable for one milestone. A screen plays it only when it is
    reached (hub.js noteMoments), never because it is still here on a load.
    ``gold`` marks the card that day and the GOLD_DAYS - 1 after it. A paid
    milestone comes from the ledger (two paid the same day are one moment: the
    higher count, the money together), so it stays gold even if the streak
    breaks in between: the bonus was earned. Someone on streak only has no ledger row, so theirs is
    read back from the run's own kept days, and shows no money."""
    since = (today - dt.timedelta(days=MOMENT_DAYS - 1)).isoformat()
    gold_since = (today - dt.timedelta(days=GOLD_DAYS - 1)).isoformat()
    paid = [r for r in fdb.ledger_for(conn, pid)
            if r["kind"] == "bonus" and since <= r["day"] <= today.isoformat()]
    if paid:
        day = max(r["day"] for r in paid)
        rows = [r for r in paid if r["day"] == day]
        return {"id": f"b{max(r['id'] for r in rows)}", "day": day,
                "at": _shown_at(max(rows, key=lambda r: int(r["at_streak"]))),
                "cents": sum(int(r["cents"]) for r in rows) if earning else 0,
                "gold": day >= gold_since}
    if earning or not settings.get("bonus_on"):
        return None
    n = run.streak
    for ds in sorted(run.outcomes, reverse=True):
        if ds < since or n <= 0:
            break
        if run.outcomes[ds] != rw.KEPT:
            continue
        if rw.milestones_crossed(n - 1, n, settings.get("milestones") or []):
            return {"id": f"s{pid}:{run.run_key}:{n}", "day": ds,
                    "at": rw.lap(n, settings),
                    "cents": 0, "gold": ds >= gold_since}
        n -= 1
    return None


def _stored_badges(conn, pid: int) -> tuple[dict, list]:
    """(the whole stored map, this person's [(run key, at, day, shown)]).
    ``shown`` is only stored when the count had started over (day 200, shown
    as 100). Raises on anything unreadable, so nobody writes over it."""
    store = fdb.kv_get(conn, BADGES_KEY) or {}
    if not isinstance(store, dict):
        raise ValueError(f"{BADGES_KEY} is not a map: {store!r:.80}")
    mine = [(str(k), int(at), str(day), int(shown[0]) if shown else int(at))
            for k, at, day, *shown in store.get(str(pid), [])]
    return store, mine


def _keep_badges(conn, pid: int, new: list) -> None:
    """Add to this person's stored badges. One IMMEDIATE transaction, so two
    hub builds at once cannot drop each other's."""
    if conn.in_transaction:
        raise RuntimeError("badge write inside an open transaction")
    conn.execute("BEGIN IMMEDIATE")
    try:
        store, mine = _stored_badges(conn, pid)
        have = {(b[0], b[1]) for b in mine}
        store[str(pid)] = [b if b[3] != b[1] else b[:3]
                           for b in mine + [b for b in new if (b[0], b[1]) not in have]]
        conn.execute("INSERT OR REPLACE INTO kv(key, value) VALUES(?, ?)",
                     (BADGES_KEY, json.dumps(store)))
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def badges(conn, pid: int, run: rw.Run, settings: dict, earning: bool,
           today: dt.date, *, settle: bool = False) -> list:
    """Every streak milestone this person has ever reached, for good: a run
    that breaks takes nothing away (owner, 2026-12-21). [{"at", "times"}],
    lowest first; reaching 100 on two runs is one badge, times 2. ``at`` is
    the number the card showed that day, kept with the record, so changing
    the steps later never renames a badge.

    A paid milestone is a ledger row already. Someone on streak only has
    none, so theirs is written down here, in kv as {person id: [[run key,
    at, day], ...]} (see _stored_badges). It shows the moment the run reaches it, but is written
    only once that day is over: until midnight a wrong tick can be undone and
    a saved day given back. ``settle`` writes today's too, for a caller about
    to put the run's milestones behind it (record_milestone_floor,
    record_earning_on). Milestones behind that floor don't count, as in
    ``award``."""
    launch = fdb.kv_get(conn, LAUNCH_KEY)
    first = launch["day"] if launch else ""
    got = [(r["run_key"], int(r["at_streak"]), r["day"], _shown_at(r))
           for r in fdb.ledger_for(conn, pid) if r["kind"] == "bonus"]
    try:
        kept, readable = _stored_badges(conn, pid)[1], True
    except (ValueError, TypeError) as ex:
        # what was paid is still known: show that, and leave the record alone
        log.error("stored streak badges for person %s are unreadable: %s", pid, ex)
        kept, readable = [], False
    if (not earning and launch and settings.get("bonus_on") and run.run_key
            and run.streak > 0):
        changed = (fdb.kv_get(conn, MS_FLOOR_KEY) or {}).get(str(pid))
        floor = int(changed[1]) if changed and changed[0] == run.run_key else 0
        start = _run_start(run.run_key, first)
        have = {at for k, at, day, _ in got + kept
                if k == run.run_key or day >= start}
        new = [(run.run_key, at, today.isoformat(), rw.lap(at, settings))
               for at, _ in rw.milestones_crossed(floor, run.streak,
                                                  settings.get("milestones") or [])
               if at not in have]
        over = run.streak - (run.outcomes.get(today.isoformat()) == rw.KEPT)
        done = [b for b in new if settle or b[1] <= over]
        if done and readable:
            _keep_badges(conn, pid, done)
        kept = kept + new
    # Two runs never share a day, so records of one milestone whose runs
    # overlap are one run seen twice: held by both records, or re-keyed by a
    # late fix.
    count: dict[int, int] = {}
    until: dict[int, str] = {}
    for start, day, at, shown in sorted((min(_run_start(k, first), day), day, at, s)
                                        for k, at, day, s in got + kept):
        if at not in until or start > until[at]:
            count[shown] = count.get(shown, 0) + 1
        until[at] = max(until.get(at, day), day)
    return [{"at": at, "times": n} for at, n in sorted(count.items())]


_EARNED = ("FROM occurrence_log o "
           "JOIN completions c ON c.chore_id = o.chore_id AND c.date = o.date "
           "WHERE COALESCE(o.earner, o.person_id) = ? AND o.kind = 'house' "
           "AND o.earning = 1 AND o.date >= ?")


def chores_earned(conn, pid: int, launch_day: str) -> tuple[int, int]:
    """(how many, cents) of the done house chores this person earned since
    launch. Done house chores pay their earner: who owned the row when it
    was ticked (``earner``), else its owner (``person_id``). A row served
    while its owner was streak only (``earning`` 0) is not counted."""
    n, cents = conn.execute(
        "SELECT COUNT(*), COALESCE(SUM(o.cents), 0) " + _EARNED,
        (pid, launch_day)).fetchone()
    return int(n), int(cents)


def earned_cents(conn, pid: int, launch_day: str) -> int:
    return chores_earned(conn, pid, launch_day)[1]


def balance_cents(conn, pid: int, launch_day: str) -> int:
    bonus = payout = 0
    for r in fdb.ledger_for(conn, pid):
        if r["kind"] == "bonus":
            bonus += r["cents"]
        else:
            payout += r["cents"]
    return earned_cents(conn, pid, launch_day) + bonus - payout


def _instant(ts: str) -> dt.datetime:
    t = dt.datetime.fromisoformat(ts)
    return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)


def _ticked_after(conn, pid: int, launch_day: str, at: str) -> tuple[int, int]:
    """(how many, cents) of this person's done house chores ticked after the
    instant ``at``. Compared as instants, not text: isoformat drops the
    fraction on a whole second, and a stamp may carry another offset."""
    cut = _instant(at)
    n = cents = 0
    for done_at, c in conn.execute("SELECT c.done_at, o.cents " + _EARNED,
                                   (pid, launch_day)):
        if _instant(done_at) > cut:
            n, cents = n + 1, cents + int(c)
    return n, cents


def _chore_unit(conn, pid: int) -> int:
    """What one of this person's house chores paid most recently (done or
    not: the log keeps the price), for turning money into a count."""
    row = conn.execute(
        "SELECT cents FROM occurrence_log WHERE COALESCE(earner, person_id) = ? "
        "AND kind = 'house' AND cents > 0 ORDER BY date DESC, chore_id DESC "
        "LIMIT 1", (pid,)).fetchone()
    return int(row[0]) if row else 0


def _legacy_count(conn, pid: int, launch_day: str, payout: dict,
                  chore_cents: int) -> int:
    """Chores since a payout written before payouts kept their count.

    The ticks after it are a start, but they cannot see a paid chore that
    was unticked (its row is gone) and they count a paid chore ticked again.
    The money can: what the chores since are worth beyond those ticks is
    turned into chores at the person's chore price. So it never says
    "0 chores, -30¢" or "1 chore, 0¢". Logged once if it still can't agree."""
    n, cents = _ticked_after(conn, pid, launch_day, payout["created_at"])
    gap = chore_cents - cents
    unit = _chore_unit(conn, pid)
    if gap and unit:
        n += round(gap / unit)
    agree = (gap % unit == 0 if unit else gap == 0) and (
        (n > 0) == (chore_cents > 0) and (n < 0) == (chore_cents < 0))
    key = (pid, payout["id"])
    if not agree and key not in _logged_mismatch:
        _logged_mismatch.add(key)
        log.warning("wallet summary: chore count and money disagree for "
                    "person %s since payout %s (%s chores, %s cents)",
                    pid, payout["id"], n, chore_cents)
    return n


def summary(conn, pid: int, launch_day: str, streak) -> dict:
    """What the wallet holds since the last full payout (rewards.since_payout).
    The total is ``balance_cents``, the number the card shows."""
    ledger = fdb.ledger_for(conn, pid)
    n, _ = chores_earned(conn, pid, launch_day)
    bal = balance_cents(conn, pid, launch_day)
    out = rw.since_payout(ledger, chores_done=n, balance_cents=bal,
                          launch_day=launch_day, streak=streak)
    last = rw.last_full_payout(ledger)
    if last and last.get("chores_n") is None:
        out["chores"] = _legacy_count(conn, pid, launch_day, last,
                                      out["chore_cents"])
    return out


class BalanceChanged(Exception):
    """pay_out was told what the parent saw, and the wallet has changed since
    (a chore ticked, or a payout from another screen, in between).
    ``paid_since`` is the amounts paid after the last payout they saw."""

    def __init__(self, cents: int, paid_since: list | None = None):
        super().__init__(f"the wallet is now {cents} cents")
        self.cents = cents
        self.paid_since = paid_since or []


def pay_out(conn, pid: int, today: dt.date, expect_cents: int | None = None,
            cents: int | None = None, last_payout: int | None = None) -> dict | None:
    """Pay out the whole balance, or only ``cents`` of it: the rest stays in
    the wallet (``left_cents``). More than the balance is never paid: that
    raises ValueError. The read and the write are one IMMEDIATE
    transaction, so two taps at once (two requests, two connections) see
    one balance: the second waits, then finds $0 and pays nothing.

    With ``expect_cents`` (the amount the parent was shown), a different
    balance pays nothing and raises BalanceChanged with the balance now, so
    nobody marks paid money they never handed over. With ``last_payout`` (the
    id of the newest payout they were shown, 0 for none), a newer payout does
    the same, even when chores since have brought the balance back to the same
    number: that is what stops a repeated part payout.

    The payout row keeps the chore count it paid for (``chores_n``), so the
    summary starts over from it, and the result carries the summary of what
    was paid (``summary``)."""
    launch = fdb.kv_get(conn, LAUNCH_KEY)
    if not launch:
        return None
    if conn.in_transaction:
        conn.commit()
    conn.execute("BEGIN IMMEDIATE")
    try:
        paid_for = summary(conn, pid, launch["day"], None)
        bal = paid_for["total_cents"]
        since = [] if last_payout is None else [int(r["cents"]) for r in conn.execute(
            "SELECT cents FROM ledger WHERE person_id = ? AND kind = 'payout' AND id > ? ORDER BY id",
            (pid, last_payout))]
        if since or (expect_cents is not None and bal != expect_cents):
            conn.rollback()
            raise BalanceChanged(bal, since)
        if bal <= 0:
            conn.rollback()
            return None
        pay = bal if cents is None else int(cents)
        if not 0 < pay <= bal:
            raise ValueError(f"cannot pay {pay} cents out of {bal}")
        left = bal - pay
        n, _ = chores_earned(conn, pid, launch["day"])
        cur = conn.execute(
            "INSERT INTO ledger(person_id, kind, cents, run_key, at_streak, day, "
            "created_at, note, chores_n, left_cents) "
            "VALUES(?, 'payout', ?, NULL, NULL, ?, ?, 'Paid', ?, ?)",
            (pid, pay, today.isoformat(), fdb._now_iso(), n, left))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return {"id": int(cur.lastrowid), "kind": "payout", "cents": pay,
            "left_cents": left, "day": today.isoformat(), "summary": paid_for}


def launch(conn, today: dt.date, settings: dict, seeds: dict) -> dict:
    """Turn the wallet on, once. ``seeds`` maps person id -> the streak the
    wall showed that day under the old rules; each run carries on from it.
    Milestones a seed has already passed are paid now, on that run, so the
    total by each milestone is what was promised. A second call returns the
    existing record and changes nothing."""
    rec = fdb.kv_get(conn, LAUNCH_KEY)
    if rec:
        return rec
    rec = {"day": today.isoformat(),
           "seeds": {str(pid): int(n) for pid, n in seeds.items()}}
    fdb.kv_set(conn, LAUNCH_KEY, rec)
    for p in fdb.list_people(conn, include_inactive=True):
        if not p["active"]:
            record_active_change(conn, p["id"], False, today)
    fdb.kv_set(conn, SHIELD_RULES_KEY, [[rec["day"],
                                         bool(settings.get("shields_on", True)),
                                         int(settings.get("shield_every", 20)),
                                         int(settings.get("shield_max", 2))]])
    grant_free_shields(conn, today)
    if settings.get("bonus_on"):
        for pid, n in seeds.items():
            if not earns(conn, int(pid)):
                continue                # streak only: the run carries, no bonus
            for at, cents in rw.milestones_crossed(
                    0, int(n), settings.get("milestones") or []):
                fdb.add_ledger(conn, person_id=int(pid), kind="bonus",
                               cents=cents, day=rec["day"],
                               run_key="seed:" + rec["day"], at_streak=at,
                               note=f"{rw.lap(at, settings)}-day streak (before the wallet)")
    return rec


def cents_for_today(conn, pid: int, today: dt.date, settings: dict,
                    launch: dict, away: set) -> int:
    """What one house chore pays today: the rate for the streak as it stood
    at the end of yesterday, so today's own ticks never change today's rate.
    Nothing for someone on streak only."""
    if not earns(conn, pid):
        return 0
    run = person_run(conn, pid, today, settings, launch, away)
    streak = run.streak - (1 if run.outcomes.get(today.isoformat()) == rw.KEPT
                           else 0)
    return rw.rate_for(streak, settings)


def pace(conn, pid: int, today: dt.date) -> dict:
    """House chores a week and the share done, over the last 8 weeks
    (today not included). No chores on record: 0 a week, a perfect share."""
    lo = (today - dt.timedelta(days=PACE_DAYS)).isoformat()
    hi = (today - dt.timedelta(days=1)).isoformat()
    n, done = conn.execute(
        "SELECT COUNT(*), COUNT(c.chore_id) FROM occurrence_log o "
        "LEFT JOIN completions c ON c.chore_id = o.chore_id AND c.date = o.date "
        "WHERE o.person_id = ? AND o.kind = 'house' AND o.date BETWEEN ? AND ?",
        (pid, lo, hi)).fetchone()
    return {"chores_per_week": round(n * 7 / PACE_DAYS, 2),
            "done_share": round(done / n, 4) if n else 1.0}


def history(conn, pid: int, launch_day: str) -> dict:
    """Earnings by week (Monday start) and every ledger row, newest first."""
    weeks: dict[str, int] = {}
    for ds, cents in conn.execute(
            "SELECT o.date, o.cents FROM occurrence_log o "
            "JOIN completions c ON c.chore_id = o.chore_id AND c.date = o.date "
            "WHERE COALESCE(o.earner, o.person_id) = ? AND o.kind = 'house' "
            "AND o.earning = 1 AND o.date >= ?",
            (pid, launch_day)):
        d = dt.date.fromisoformat(ds)
        wk = (d - dt.timedelta(days=d.weekday())).isoformat()
        weeks[wk] = weeks.get(wk, 0) + int(cents)
    return {"weeks": [{"week_start": k, "earned_cents": v}
                      for k, v in sorted(weeks.items(), reverse=True)],
            "ledger": list(reversed(fdb.ledger_for(conn, pid)))}
