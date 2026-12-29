"""The chore wallet's rules. Pure, stdlib only, no I/O (like chores.py).

A child's streak counts CALENDAR days, so a child with chores twice a week
moves toward a goal as fast as one with chores every day:

- **kept**: every house chore assigned that day was done, or nothing was
  assigned (a rest day counts);
- **away** / **unserved**: the child was away, or the wall never served the
  day (an outage). Neither counts nor breaks;
- **saved**: a miss that spent a shield. Doesn't count, doesn't break;
- **given back**: a saved day the child chose not to save, the day after
  (``given_back``). The run ends and the shield stays held for later;
- **missed**: a miss with no shield. The run ends. A miss with no streak to
  save (0 days) is missed too, and any shield held stays held;
- **open**: today, not finished yet. Not judged until it ends.

Only rows frozen with kind 'house' count. 'personal' (a personal goal) and
'once' (a one-time item) never earn or touch the streak.

Shields: one for every ``shield_every`` kept days in the run, holding at most
``shield_max``. A miss spends one automatically. A free shield
(``gift_day``) is a one-time gift: it lands on that day, or on the first
day after it with shields on and room under the cap, and once spent it is
gone.

A child may give a saved day's shield back (owner, 2026-12-07: a shield
spent on a 2-day streak was not worth it to them). The shield is spent
automatically, so a child who never looks never loses a long run; the day
after, they can choose to start over instead and keep the shield.

Money is integer cents. The streak reward is one of two styles or both:
milestone bonuses (``milestones``: [[days, cents], ...], repeating every cycle
of the largest day count) and higher pay per chore (``levels``: [[days,
cents per chore], ...], the highest level reached applies).
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field

KEPT, SAVED, GIVEN_BACK, MISSED, AWAY, UNSERVED, OPEN = (
    "kept", "saved", "given_back", "missed", "away", "unserved", "open")


@dataclass(frozen=True)
class Run:
    streak: int
    shields: int
    run_key: str | None
    outcomes: dict = field(default_factory=dict)


def _counts(row: dict) -> bool:
    return (row.get("kind") or "house") == "house"


def run_state(rows_by_date: dict, done: set, *, start: dt.date, today: dt.date,
              away: set, served: set, seed: int = 0,
              seed_key: str | None = None, shield_every: int = 20,
              shield_max: int = 2, shields_on: bool = True,
              shield_rules: list | None = None,
              gift_day: str | None = None,
              given_back: frozenset | set = frozenset()) -> Run:
    """Walk ``start`` .. ``today`` and return the run as of today.

    ``rows_by_date`` maps 'YYYY-MM-DD' -> the child's frozen rows that day
    (each with ``chore_id`` and ``kind``); ``done`` holds (chore_id, date)
    pairs that were completed. ``seed`` is a streak carried in from before
    ``start`` (the launch carry-over); its run is keyed ``seed_key``.

    ``shield_rules`` (optional) is [(from 'YYYY-MM-DD', on, every, max), ...]:
    each day is judged by the newest rule on or before it, so changing the
    shield settings never rewrites a day already behind it. Without it the
    shields_on / shield_every / shield_max arguments apply to every day.

    ``gift_day`` ('YYYY-MM-DD' or None) is the person's one free shield: it
    is added once, on the first day on or after it with shields on and
    room under the cap (it never pushes past the cap, and never vanishes).

    ``given_back`` holds the days whose shield the child gave back: a miss
    on one of them ends the run as a miss does, but the shields held stay
    held. A day in it that was kept, or had no shield to give, is judged as
    usual."""
    rules = sorted(shield_rules or [(start.isoformat(), shields_on,
                                     shield_every, shield_max)])

    def rule_on(ds):
        cur = rules[0]
        for r in rules:
            if r[0] <= ds:
                cur = r
        return bool(cur[1]), max(1, int(cur[2])), max(0, int(cur[3]))
    streak = seed
    run_key = seed_key if seed else None
    kept_in_run = shields = 0
    gift_due = gift_day is not None
    outcomes: dict[str, str] = {}
    d = start
    while d <= today:
        ds = d.isoformat()
        d += dt.timedelta(days=1)
        if gift_due and ds >= gift_day:
            on, _every, cap = rule_on(ds)
            if on and shields < cap:     # else it waits for room
                shields += 1
                gift_due = False
        if ds in away:
            outcomes[ds] = AWAY
            continue
        if ds not in served:
            outcomes[ds] = UNSERVED
            continue
        items = [r for r in rows_by_date.get(ds, ()) if _counts(r)]
        kept = all((r["chore_id"], ds) in done for r in items)
        if not kept and ds == today.isoformat():
            outcomes[ds] = OPEN
            break
        on, every, cap = rule_on(ds)
        if kept:
            outcomes[ds] = KEPT
            streak += 1
            kept_in_run += 1
            run_key = run_key or ds
            if on and kept_in_run % every == 0 and shields < cap:
                shields += 1
        elif streak == 0:
            # nothing to save: a shield is never spent on a 0-day streak,
            # and the shields held stay held
            outcomes[ds] = MISSED
            kept_in_run = 0
            run_key = None
        elif on and shields and ds in given_back:
            outcomes[ds] = GIVEN_BACK
            streak = kept_in_run = 0
            run_key = None
        elif on and shields:
            outcomes[ds] = SAVED
            shields -= 1
        else:
            outcomes[ds] = MISSED
            streak = kept_in_run = shields = 0
            run_key = None
    return Run(streak, shields, run_key, outcomes)


def _cycle(milestones) -> int:
    return max((int(m[0]) for m in milestones), default=0)


def _thresholds(milestones, lo: int, hi: int):
    """(at, cents) for every repeating milestone with lo < at <= hi, sorted."""
    cycle = _cycle(milestones)
    if cycle <= 0 or hi <= lo:
        return []
    out = []
    for n in range(lo // cycle, hi // cycle + 1):
        for days, cents in milestones:
            at = n * cycle + int(days)
            if lo < at <= hi:
                out.append((at, int(cents)))
    return sorted(out)


def milestones_crossed(prev_streak: int, streak: int, milestones) -> list:
    return _thresholds(milestones, prev_streak, streak)


def next_milestone(streak: int, milestones):
    cycle = _cycle(milestones)
    if cycle <= 0:
        return None
    nxt = _thresholds(milestones, streak, streak + cycle)
    return nxt[0] if nxt else None


def lap(n: int, settings: dict) -> int:
    """The streak number to SHOW for a run of ``n`` days. With ``restart_on``
    (off by default) the count starts over once the biggest bonus step is
    reached: 100 shows as 100, the day after it as 1. Only the shown
    number: the run itself keeps counting, and bonuses, shields and pay all
    go by the run."""
    cycle = (_cycle(settings.get("milestones") or [])
             if settings.get("bonus_on") and settings.get("restart_on") else 0)
    return (n - 1) % cycle + 1 if cycle > 0 and n > 0 else n


def lap_goal(streak: int, goal: int, settings: dict) -> int:
    """The goal that goes with lap(streak): the same number of days away, and
    the step itself (100 / 100) while the shown count still stands on it."""
    shown = lap(streak, settings)
    if shown == streak and lap(streak + 1, settings) == streak + 1:
        return goal                     # not restarting, or still on the first lap
    if lap(streak + 1, settings) == 1:
        return shown
    return shown + goal - streak


def _levels(settings: dict) -> list:
    if not settings.get("levels_on"):
        return []
    return sorted((int(d), int(c)) for d, c in settings.get("levels") or [])


def rate_for(streak: int, settings: dict) -> int:
    rate = int(settings["cents_per_chore"])
    for days, cents in _levels(settings):
        if streak >= days:
            rate = cents
    return rate


def next_level(streak: int, settings: dict):
    for days, cents in _levels(settings):
        if days > streak:
            return (days, cents)
    return None


def goal_for(streak: int, settings: dict) -> int:
    if settings.get("bonus_on"):
        nm = next_milestone(streak, settings.get("milestones") or [])
        if nm:
            return nm[0]
    nl = next_level(streak, settings)
    if nl:
        return nl[0]
    return (streak // 100 + 1) * 100


def _bonus_per_week(settings: dict) -> float:
    ms = settings.get("milestones") or []
    if not settings.get("bonus_on") or not ms:
        return 0.0
    return sum(int(c) for _, c in ms) * 7 / _cycle(ms)


def _span(week: int) -> dict:
    return {"week": week, "month": round(week * 52 / 12), "year": week * 52}


def project(per_child: list, settings: dict) -> dict:
    """What the wallet costs, per child and for the family, in cents.

    perfect: every chore done, at the top pay level, every milestone hit on
    its cycle: the most it can cost. usual: each child's own pace (share of
    chores done, current streak's rate); bonuses scaled by the chance of a
    clean week (``done_share ** 7``, shields ignored), so it is labeled
    "about" and errs low on bonus money."""
    top = max([int(settings["cents_per_chore"])]
              + [c for _, c in _levels(settings)])
    bonus_week = _bonus_per_week(settings)
    children = []
    tot = {"perfect": {"week": 0, "month": 0, "year": 0},
           "usual": {"week": 0, "month": 0, "year": 0}}
    for k in per_child:
        n, share = float(k["chores_per_week"]), float(k["done_share"])
        perfect = _span(round(n * top) + round(bonus_week))
        usual = _span(round(n * share * rate_for(int(k["streak"]), settings))
                      + round(bonus_week * share ** 7))
        children.append({"id": k["id"], "perfect": perfect, "usual": usual})
        for row, vals in (("perfect", perfect), ("usual", usual)):
            for span in vals:
                tot[row][span] += vals[span]
    return {"children": children, "total": tot}


def format_cents(c: int) -> str:
    if 0 < c < 100:
        return f"{c}¢"
    sign = "-" if c < 0 else ""
    c = abs(c)
    return f"{sign}${c // 100}.{c % 100:02d}"


def last_full_payout(ledger: list) -> dict | None:
    """The latest payout that emptied the wallet. One that paid only part of
    it (``left_cents``) starts nothing over."""
    full = [r for r in ledger if r["kind"] == "payout" and not r.get("left_cents")]
    return max(full, key=lambda r: r["id"]) if full else None


def since_payout(ledger: list, *, chores_done: int, balance_cents: int,
                 launch_day: str, streak, legacy_chores: int | None = None) -> dict:
    """What a wallet holds now, counted from the last payout that emptied it
    (or from launch when none has). Paid takes the wallet to $0, so this
    starts over by itself: there is nothing else to reset. A payout of only
    part of the wallet doesn't start it over: the chores and bonuses still
    count from before it, and what has been paid out since is ``paid_cents``.

    ``ledger`` is the person's bonus and payout rows, oldest first.
    ``chores_done`` is every done house chore this person has earned since
    launch; a payout row keeps that count as it stood when it was paid
    (``chores_n``), so the chores since are the difference. An old-day fix
    after a payout moves both the count and the money. ``legacy_chores`` is
    the count for a payout recorded before the count was kept.

    The money comes from the balance itself: the bonuses since the payout
    are the bonus rows after it, and the chores are the rest (plus what was
    paid out in part). So the total is always the balance the card shows,
    never a second sum that can drift.
    """
    last = last_full_payout(ledger)
    after = last["id"] if last else 0
    bonus = sum(int(r["cents"]) for r in ledger
                if r["kind"] == "bonus" and r["id"] > after)
    paid = sum(int(r["cents"]) for r in ledger
               if r["kind"] == "payout" and r["id"] > after)
    if last is None:
        chores = int(chores_done)
    elif last.get("chores_n") is not None:
        chores = int(chores_done) - int(last["chores_n"])
    else:
        chores = int(legacy_chores or 0)
    return {"since": last["day"] if last else launch_day,
            "paid_before": last is not None,
            "chores": chores,
            "chore_cents": int(balance_cents) + paid - bonus,
            "bonus_cents": bonus,
            "paid_cents": paid,
            "total_cents": int(balance_cents),
            "streak": streak}
