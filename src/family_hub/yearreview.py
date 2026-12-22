"""The year in review: what the family got done this year, as story pages.

Open from December 15 through January 2 (January still looks back on the year
that just ended). Read-only: every number comes from history the hub already
keeps, and nothing here writes. People come in the hub's own order with their
own numbers. Nobody is ranked (owner, 2026-12-21).
"""
from __future__ import annotations

import datetime as dt
import logging

from . import chores as chlogic
from . import db as fdb
from . import rewards as rw
from . import wallet

log = logging.getLogger("family_hub")

OPENS, CLOSES = (12, 15), (1, 2)
MIN_CHORES = 25     # fewer than this is a hub just set up: nothing to look back on
TOP = 3


def year_open(today: dt.date) -> int | None:
    """The year to look back on, or None outside the season."""
    if (today.month, today.day) >= OPENS:
        return today.year
    if (today.month, today.day) <= CLOSES:
        return today.year - 1
    return None


def _span(year: int, today: dt.date) -> tuple[str, str]:
    return f"{year}-01-01", min(dt.date(year, 12, 31), today).isoformat()


def enough(conn, year: int, today: dt.date) -> bool:
    return conn.execute(
        "SELECT COUNT(*) n FROM completions WHERE date BETWEEN ? AND ?",
        _span(year, today)).fetchone()["n"] >= MIN_CHORES


def _best_plain(occ: dict, done: dict, away: set, first: str, last: str) -> int:
    """The longest run of finished chore days, counted like chores.streak: a
    day off or away neither counts nor breaks it. A run that came in from the
    year before keeps its days, as it did on the card (which stops counting
    at 365; this does not)."""
    best = n = 0
    for ds in sorted(d for d in occ if d <= last and d not in away):
        n = n + 1 if chlogic._all_done(occ[ds], done, dt.date.fromisoformat(ds)) else 0
        if ds >= first:
            best = max(best, n)
    return best


def _best_wallet(conn, pid: int, today: dt.date, settings: dict, launch: dict,
                 away: set, first: str, last: str) -> int:
    """The longest streak the wallet's own rules counted within the span: the
    number that stood on the card, shields and all."""
    run = wallet.person_run(conn, pid, today, settings, launch, away)
    n = int((launch.get("seeds") or {}).get(str(pid)) or 0)
    best = n if first <= launch["day"] <= last else 0
    for ds in sorted(run.outcomes):
        if run.outcomes[ds] == rw.KEPT:
            n += 1
        elif run.outcomes[ds] in (rw.MISSED, rw.GIVEN_BACK):
            n = 0
        if first <= ds <= last:
            best = max(best, n)
    return best


def _laundry(conn, tz, year: int) -> dict:
    """Finished loads per machine, and the month the log began if that was
    this year. A finish is a machine reaching done, or the watcher's
    missed_finish note (it powered off between two looks). Home Assistant
    dropping out while a load sits done is not a second load, so what came
    before is the last phase seen that was not offline. The log is stamped in
    UTC; each row goes on the house's own calendar before it counts."""
    out = {"washer": 0, "dryer": 0, "since": None}
    was: dict[str, str] = {}
    began = None
    for r in conn.execute("SELECT id, ts, machine, prev_phase, phase, note FROM laundry_log ORDER BY ts, id"):
        try:
            at = dt.datetime.fromisoformat(r["ts"]).astimezone(tz)
        except (ValueError, TypeError):
            log.warning("year in review: skipping laundry row id=%s with an "
                        "unreadable time %r", r["id"], r["ts"])
            continue
        began = began or at
        finished = (r["phase"] == "done" and was.get(r["machine"]) != "done") \
            or (r["note"] or "").startswith("missed_finish")
        # a note row (idle to idle) is not the machine changing
        if r["phase"] != "offline" and r["phase"] != r["prev_phase"]:
            was[r["machine"]] = r["phase"]
        if finished and r["machine"] in out and at.year == year:
            out[r["machine"]] += 1
    if began and began.year == year:
        out["since"] = began.month
    return out


def build(conn, today: dt.date, year: int, tz, *, settings: dict | None,
          launch: dict | None, laundry_on: bool) -> dict:
    """Everything the pages show. ``launch`` is None with the wallet off."""
    first, last = _span(year, today)
    before = f"{year - 1}-01-01"     # a streak may have started last year
    # (chore, day) -> the row the wall served, for its title and who did it
    logs = {(r["chore_id"], r["date"]): r for r in fdb.logs_between(conn, first, last)}
    titles = {r["id"]: (r["title"], r["icon"])
              for r in conn.execute("SELECT id, title, icon FROM chores")}
    total, months, days = 0, [0] * 12, {}
    who: dict[int, dict] = {}
    for c in fdb.completions_between(conn, first, last):
        row = logs.get((c["chore_id"], c["date"]))
        title, icon = (row["title"], row["icon"]) if row else \
            titles.get(c["chore_id"], (None, None))
        pid = (row and row.get("earner")) or c["person_id"]
        total += 1
        months[int(c["date"][5:7]) - 1] += 1
        days[c["date"]] = days.get(c["date"], 0) + 1
        me = who.setdefault(pid, {"total": 0, "top": {}})
        me["total"] += 1
        if title:       # a chore deleted before the log existed has no name left
            # one chore set up twice under the same name is one line
            t = me["top"].setdefault(title.strip().lower(), {"n": 0})
            t.update(title=title, icon=icon or "", n=t["n"] + 1)

    away_by = {pid: v.get("dates", set())
               for pid, v in fdb.away_map(conn, before, last).items()}
    occ: dict[int, dict] = {}
    for r in fdb.logs_between(conn, before, last):
        occ.setdefault(r["person_id"], {}).setdefault(r["date"], set()).add(r["chore_id"])
    done: dict[str, set] = {}
    for c in fdb.completions_between(conn, before, last):
        done.setdefault(c["date"], set()).add(c["chore_id"])
    wallet_away = ({pid: v.get("dates", set()) for pid, v in
                    fdb.away_map(conn, launch["day"], today.isoformat()).items()}
                   if launch else {})

    # Someone taken off the hub gets no page, like everywhere else on it. What
    # they did stays in the family's total.
    people = []
    for p in fdb.list_people(conn):
        me = who.get(p["id"])
        if not me:
            continue
        # before the wallet the card counted chore days, so look at both
        until = min(last, launch["day"]) if launch else last
        best = _best_plain(occ.get(p["id"], {}), done, away_by.get(p["id"], set()),
                           first, until)
        if launch:
            try:
                best = max(best, _best_wallet(conn, p["id"], today, settings, launch,
                                              wallet_away.get(p["id"], set()), first, last))
            except Exception:
                # no streak line is better than a short one, or no pages at all
                log.error("year in review: streak unreadable for person %s", p["id"],
                          exc_info=True)
                best = 0
        top = sorted(me["top"].values(), key=lambda t: (-t["n"], t["title"]))[:TOP]
        people.append({"id": p["id"], "name": p["name"], "color": p["color"],
                       "total": me["total"], "best": best, "top": top})

    began = min(days) if days else first
    busiest = max(sorted(days), key=lambda d: days[d]) if days else None
    loads = _laundry(conn, tz, year) if laundry_on else {"washer": 0, "dryer": 0, "since": None}
    began_m = int(began[5:7])
    return {"year": year, "total": total,
            # a hub that started partway says so, instead of claiming the year
            "since": began_m if began_m > 1 else None,
            "months": [{"m": i + 1, "n": n} for i, n in enumerate(months)
                       if began_m <= i + 1 <= int(last[5:7])],
            "busiest": {"day": busiest, "n": days[busiest]} if busiest else None,
            "washed": loads["washer"], "dried": loads["dryer"],
            # laundry connected later than the chores says so too
            "laundry_since": loads["since"] if (loads["since"] or 0) > began_m else None,
            "people": people}
