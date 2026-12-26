"""Error text that is safe to show on the wall and keep in the log.

An upstream error quotes the address it was asking for, and here an address is
often the secret itself: a calendar's private link opens that calendar for
anyone who has it, and a Google address carries the family's email. Sync errors
reach every browser on the LAN (/api/hub) and the log, so every one goes
through `plain` first.
"""
from __future__ import annotations

import re

HIDDEN = "(address hidden)"

_PATTERNS = (
    # any link, to the next space, quote, bracket or comma
    re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s'\"<>,)]+", re.I),
    # urllib3 names the path on its own: "Max retries exceeded with url: /x"
    re.compile(r"(?<=with url: )\S+"),
    re.compile(r"[\w.+%-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+"),
)


def plain(error: object) -> str:
    """The text of an error with every link, link path and email taken out."""
    text = str(error)
    for pattern in _PATTERNS:
        text = pattern.sub(HIDDEN, text)
    return text
