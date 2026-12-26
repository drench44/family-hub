"""Calendars set up in the browser (Settings, Calendars and lists).

config.json stays the owner's own file and the hub never writes it. What is
typed into Settings lives beside the database in `connections.json`, readable
only by the hub, because a calendar's private link opens that calendar for
anyone who has it. The two are put together in memory (`merged`): config.json's
entries first and untouched, the typed ones after, each marked `typed`.

A link never goes back to a browser. What a page sees of a typed calendar is
its made-up id, its name and its color (`shown`).
"""
from __future__ import annotations

import dataclasses
import datetime as dt
import json
import logging
import os
import re
import secrets

from . import safe_link
from .calendar_sync import _write_secret_atomic, ics_events
from .safe_link import LinkError

log = logging.getLogger("family_hub.connections")

ID_PREFIX = "ui-"
MAX_CALENDARS = 20
MAX_NAME = 40
_COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")
_ID = re.compile(r"ui-[0-9a-f]{12}\Z")

NOT_A_CALENDAR = "That link opens, but there is no calendar behind it."
GOOGLE_PAGE = ("That is the calendar’s page, not its link. In Google Calendar’s settings for the "
               "calendar, copy the Secret address in iCal format.")
GOOGLE_PRIVATE = ("Google says that calendar isn’t public. Copy the Secret address in iCal "
                  "format instead of the public one.")
TAKEN = "That calendar is already here."
FULL = f"The hub can hold {MAX_CALENDARS} calendar links."
BROKEN = ("The hub can’t read its saved calendar links (data/connections.json), so it can’t change "
          "them, and the calendars added here may be missing. On the hub’s computer, restore that file from a backup, or delete "
          "it to start over.")


class Broken(Exception):
    """connections.json is there and can't be used. Never written over."""


def load(path: str) -> dict:
    """{"calendars": [...]} from the file. Nothing there is an empty one."""
    try:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
    except FileNotFoundError:
        return {"calendars": []}
    except (OSError, ValueError) as e:
        raise Broken(f"{type(e).__name__}") from None
    if not isinstance(raw, dict) or not isinstance(raw.get("calendars", []), list):
        raise Broken("not the shape the hub writes")
    good = []
    for c in raw.get("calendars", []):
        if (isinstance(c, dict) and _ID.match(str(c.get("id"))) and isinstance(c.get("url"), str)
                and isinstance(c.get("label"), str) and _COLOR.match(str(c.get("color")))):
            good.append({k: c[k] for k in ("id", "label", "color", "url")})
        else:
            raise Broken("an entry is not the shape the hub writes")
    # anything a newer hub wrote is kept as it is
    return {**raw, "calendars": good}


def save(path: str, data: dict) -> None:
    _write_secret_atomic(path, json.dumps(data, indent=2, ensure_ascii=False))


def merged(cfg, data: dict):
    """The config with the typed calendars after its own."""
    typed = [{**c, "kind": "ics", "typed": True} for c in data["calendars"]]
    return dataclasses.replace(cfg, calendars=[*cfg.calendars, *typed])


def shown(cal: dict) -> dict:
    """What a page may know about one calendar."""
    out = {"name": str(cal.get("label") or "Calendar"), "color": str(cal.get("color") or ""),
           "kind": "ics" if cal.get("kind") == "ics" else "google"}
    if cal.get("typed"):
        out["id"] = cal["id"]
    return out


def clean_name(name: str) -> str:
    name = " ".join((name or "").split())
    if not name:
        raise LinkError("Give the calendar a name.")
    if len(name) > MAX_NAME:
        raise LinkError(f"That name is too long. Keep it to {MAX_NAME} characters.")
    return name


def clean_color(color: str) -> str:
    if not _COLOR.match(color or ""):
        raise LinkError("Pick a color.")
    return color


def _google(url: str) -> bool:
    return url.startswith("https://calendar.google.com/")


def _calendar_name(data: bytes) -> str:
    """The name the calendar gives itself, for the name field."""
    import icalendar
    try:
        name = icalendar.Calendar.from_ical(data).get("X-WR-CALNAME")
    except Exception:       # noqa: BLE001 - only a suggestion
        return ""
    name = " ".join(str(name or "").split())
    # Google names a person's own calendar after their address
    return "" if "@" in name else name[:MAX_NAME]


def check(link: str, now: dt.datetime, days: int, read=None) -> dict:
    """Read a typed calendar link and say what is in it: {url, name, count,
    next, data}. LinkError with a sentence to show when it can't be used.
    `read` is an earlier check of the same link, to use instead of fetching."""
    url = safe_link.clean(link)
    if read and read["url"] == url:
        return read
    if _google(url) and "/ical/" not in url:
        raise LinkError(GOOGLE_PAGE)
    try:
        data = safe_link.fetch(url)
    except LinkError as e:
        if str(e) == safe_link.REFUSED and _google(url) and "/public/" in url:
            raise LinkError(GOOGLE_PRIVATE) from None
        raise
    today = now.date()
    try:
        if b"BEGIN:VCALENDAR" not in data[:4096].upper():
            raise ValueError("no calendar")
        events = ics_events(data, "check", today, today + dt.timedelta(days=days), now.tzinfo)
    except Exception:       # noqa: BLE001 - whatever is wrong with it, it isn't one
        raise LinkError(NOT_A_CALENDAR) from None
    here = now.isoformat()
    ahead = sorted((e for e in events
                    if (e["end_ts"] > today.isoformat() if e["all_day"] else e["end_ts"] >= here)),
                   key=lambda e: e["start_ts"])
    first = ahead[0] if ahead else None
    return {"url": url, "data": data, "name": _calendar_name(data), "count": len(ahead),
            "next": {"title": first["title"][:120], "start_ts": first["start_ts"],
                     "all_day": bool(first["all_day"])} if first else None}


def new_id() -> str:
    return f"{ID_PREFIX}{secrets.token_hex(6)}"


def problem(path: str) -> str | None:
    """Why connections.json can't be used, for /health/full, or None."""
    if not os.path.exists(path):
        return None
    try:
        load(path)
    except Broken as e:
        return f"data/connections.json can't be read ({e})"
    return None
