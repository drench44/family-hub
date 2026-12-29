"""Who may change things on the hub.

The hub has no login: anyone on the home network may tick a chore, on purpose.
A web page somewhere else is not anyone on the home network. A browser will
happily send a request to the hub on behalf of any page that is open in it, so
without a check a bad page could untick chores or sign the family out of a
calendar. Two checks, both on headers a page cannot forge:

`cross_site`  is every change's check. It follows the usual order (the same as
Go's CrossOriginProtection): Sec-Fetch-Site when the browser sends it (only
over https), else Origin against Host or a name in HUB_HOSTS. A request with
neither did not come from a web page (a script, Home Assistant, curl) and is let through.

`known_host`  is for the few routes that take a password, and for the cameras.
Through DNS rebinding a page can make its own name point at the hub, and then
its requests look same-origin and it can read the answers. That needs a public name, so an address, a plain name and
the usual home-network endings are fine, and any other name has to be listed in
HUB_HOSTS.
"""
from __future__ import annotations

import ipaddress
import logging
import os
import time
from urllib.parse import urlsplit

log = logging.getLogger("family_hub.guard")

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# Names that only mean something at home (or on the owner's own VPN).
HOME_SUFFIXES = (".local", ".lan", ".home", ".home.arpa", ".internal", ".localhost", ".ts.net")
_PORTS = {"http": 80, "https": 443}


def _split(hostport: str) -> tuple[str, int | None]:
    """("host", port or None), or ("", None) for anything that is not one."""
    try:
        u = urlsplit("//" + hostport.strip())
        return (u.hostname or "").lower().rstrip("."), u.port
    except ValueError:
        return "", None


def _same(origin: str, host: str) -> bool:
    """Whether the page at `origin` is the hub at `host`. A Host with no port
    is compared by name alone: a proxy often drops the port it listens on."""
    name, port = _origin(origin)
    h, hp = _split(host)
    return bool(name) and name == h and (hp is None or hp == port)


def _origin(origin: str) -> tuple[str, int | None]:
    """(name, port) of a page's address, the port filled in from its scheme."""
    try:
        o = urlsplit(origin)
        return (o.hostname or "").lower().rstrip("."), o.port or _PORTS.get(o.scheme)
    except ValueError:
        return "", None


def cross_site(method: str, headers, env=None) -> str | None:
    """Why this request is another page's doing, or None. `headers` is any
    case-insensitive mapping."""
    if method.upper() in SAFE_METHODS:
        return None
    site = headers.get("sec-fetch-site")
    if site is not None:
        return None if site in ("same-origin", "none") else f"Sec-Fetch-Site {site!r}"
    origin = headers.get("origin")
    if origin is None:
        return None
    # A proxy that rewrites Host names the real one here. A page cannot add
    # this header to another site's request without asking first (CORS), and
    # the hub never says yes.
    hosts = [headers.get("host", ""), *headers.get("x-forwarded-host", "").split(",")]
    if any(_same(origin, h) for h in hosts if h.strip()):
        return None
    # A proxy that rewrites Host and names it nowhere: the owner's own list
    # says which names are the hub, on the usual ports or the one listed with
    # it. A Host that already has the name was compared above, port and all.
    name, port = _origin(origin)
    listed = _listed(os.environ if env is None else env)
    if name and name != _split(headers.get("host", ""))[0] and any(
            name == n and (port == p if p else port in _PORTS.values()) for n, p in listed):
        return None
    return f"Origin {origin!r} is not Host {headers.get('host')!r}"


def _listed(env) -> set[tuple[str, int | None]]:
    """HUB_HOSTS as (name, port or None)."""
    return {_split(h) for h in env.get("HUB_HOSTS", "").replace(",", " ").split()} - {("", None)}


def known_host(host: str | None, env=None) -> bool:
    """Whether the name the browser used for the hub is one of its own."""
    name, _ = _split(host or "")
    if not name:
        return False
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    return ("." not in name or name.endswith(HOME_SUFFIXES)
            or name in {n for n, _ in _listed(os.environ if env is None else env)})


# Each refusal is logged once in ten minutes: a page that retries, or a proxy
# set up wrong with a wall behind it, must not fill the log.
LOG_EVERY_S = 600.0
_LOG_MAX = 64
_logged: dict[str, float] = {}


def warn(path: str, why: str, what: str = "a change to") -> None:
    now = time.monotonic()
    key = f"{what} {path} {why}"[:300]
    if now - _logged.get(key, -LOG_EVERY_S) < LOG_EVERY_S:
        return
    if len(_logged) >= _LOG_MAX:
        _logged.clear()
    _logged[key] = now
    log.warning("refused %s %s: %s", what, path[:120], why[:300])


def warn_camera_host(host: str | None) -> None:
    """One line per name, whichever camera address was asked for: a page can
    make up addresses without end."""
    warn("the cameras", f"Host {host!r} is not in HUB_HOSTS", what="a request for")
