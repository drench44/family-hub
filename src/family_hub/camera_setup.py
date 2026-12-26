"""Cameras set up in the browser (Settings, Cameras).

The camera server (go2rtc) reads its own file, data/go2rtc.yaml, which the hub
never writes. A camera typed into Settings is handed to it while it runs
(PATCH /api/streams, which keeps it in memory only) and handed over again
whenever it is found missing, so a restarted camera server gets it back.

Only rtsp links are ever passed on: other kinds of source can run a program or
read a file on the camera server. Every link ends in #media=video, so no camera
on the hub carries a microphone. A link holds the camera's password, so it is
never logged and never goes back to a browser.
"""
from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import secrets
import socket
import time
from urllib.parse import quote, unquote, urlsplit

import httpx

from .safe_link import LinkError

log = logging.getLogger("family_hub.camera_setup")

MAX_LINK = 1000
VIDEO_ONLY = "#media=video"
REACH_S = 3.0
PICTURE_S = 18.0          # a sleeping camera can take several seconds to start
TRY_PREFIX = "hub_try_"
# The names this makes on the camera server, a stream being tried included. Only
# these are ever dropped: a hub_ name somebody wrote in go2rtc.yaml is theirs.
OURS = re.compile(r"hub_(?:try_)?[0-9a-f]{12}(?:_hd)?\Z")

# The path each maker gives for its light stream (the tile) and its full one.
BRANDS = {
    "reolink": ("/Preview_01_sub", "/Preview_01_main"),
    "tapo": ("/stream2", "/stream1"),
    "amcrest": ("/cam/realmonitor?channel=1&subtype=1", "/cam/realmonitor?channel=1&subtype=0"),
    "hikvision": ("/Streaming/Channels/102", "/Streaming/Channels/101"),
}

NOT_A_LINK = "That doesn’t look like a camera link. It should start with rtsp:// or rtsps://."
HASH = ("That link has a # in the middle. If the camera’s password has a # in it, write it as %23 in the link.")
NOT_AN_ADDRESS = "Type the camera’s address, such as 192.168.1.50."
HUBS_OWN = "That address is the hub’s own computer, not a camera."
NO_ANSWER = "Nothing answered at that address. Check that the camera is on, and that the address is right."
NO_PICTURE = ("The camera is there, but it sent no picture. Check the user name and password, and that "
              "RTSP is turned on in the camera’s own app.")
SAME_NAME = ("That link ends in the name of a camera the hub already has, so the two would be mixed up. "
             "Add this one in the setup file instead.")
NO_SERVER = "The camera server isn’t answering. Check that it is running on the hub’s computer."

# Names inside the hub's own set of containers, which are not cameras. (The
# Wyze bridge is one too, and does have cameras.)
_OWN = {"localhost", "go2rtc", "web", "family-hub", "family-hub-go2rtc", "host.docker.internal"}
_HOST = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9.\-]{0,251}[A-Za-z0-9])?\Z")


def _host_ok(host: str) -> None:
    host = host.lower().rstrip(".")
    if host in _OWN or host.endswith(".localhost"):
        raise LinkError(HUBS_OWN)
    try:
        ipaddress.ip_address(host.partition("%")[0])
    except ValueError:      # a name: _where checks what it leads to
        return
    _ip_ok(host)


def _ip_ok(text: str) -> None:
    ip = ipaddress.ip_address(text.partition("%")[0])
    ip = getattr(ip, "ipv4_mapped", None) or ip
    if ip.is_loopback or ip.is_unspecified or ip.is_multicast or ip.is_link_local:
        raise LinkError(HUBS_OWN if ip.is_loopback or ip.is_unspecified else NOT_AN_ADDRESS)


def clean(link: str) -> str:
    """A pasted camera link, checked and video only, or a LinkError."""
    link = (link or "").strip().removesuffix(VIDEO_ONLY)
    if not link or len(link) > MAX_LINK or any(c.isspace() or not c.isprintable() for c in link):
        raise LinkError(NOT_A_LINK)
    if "@" in link.partition("#")[2]:
        raise LinkError(HASH)
    try:
        parts = urlsplit(link)
        host, _ = parts.hostname, parts.port
    except ValueError:
        raise LinkError(NOT_A_LINK) from None
    if parts.scheme.lower() not in ("rtsp", "rtsps", "rtspx") or not host:
        raise LinkError(NOT_A_LINK)
    _host_ok(host)
    # what follows a # tells the camera server how to treat a source: only ours
    return parts._replace(scheme=parts.scheme.lower(), fragment="").geturl() + VIDEO_ONLY


def from_brand(brand: str, address: str, user: str, password: str) -> tuple[str, str]:
    """(the tile's link, the full screen one) for a maker the hub knows."""
    light, full = BRANDS[brand]
    host, _, port = (address or "").strip().partition(":")
    if not _HOST.match(host) or (port and not (port.isdigit() and 0 < int(port) < 65536)):
        raise LinkError(NOT_AN_ADDRESS)
    if not (user or "").strip() or not password:
        raise LinkError("Type the camera’s user name and password.")
    base = f"rtsp://{quote(user.strip(), safe='')}:{quote(password, safe='')}@{host}:{port or 554}"
    return clean(base + light), clean(base + full)


def aliased(link: str, names) -> bool:
    """The camera server reads an rtsp link whose path is the name of a stream
    it has as "use that one", and would show the wrong camera. It reads the path
    with its %-codes undone."""
    return unquote(urlsplit(link).path)[1:] in names


class Server:
    """go2rtc, as much of it as this needs."""

    def __init__(self, client: httpx.AsyncClient, base: str):
        self.client, self.base = client, (base or "").rstrip("/")

    async def names(self) -> set[str]:
        """Its streams' names. The answer holds every camera's password: only
        the names leave this function."""
        if not self.base:
            raise LinkError(NO_SERVER)
        try:
            r = await self.client.get(f"{self.base}/api/streams", timeout=5)
            r.raise_for_status()
            return set(r.json())
        except (httpx.HTTPError, ValueError, TypeError):
            raise LinkError(NO_SERVER) from None

    async def put(self, name: str, link: str) -> None:
        try:
            r = await self.client.patch(f"{self.base}/api/streams",
                                        params={"name": name, "src": link}, timeout=5)
        except httpx.HTTPError:
            raise LinkError(NO_SERVER) from None
        if r.status_code != 200:
            log.warning("the camera server would not take %s (%s)", name, r.status_code)
            raise LinkError(NOT_A_LINK if r.status_code == 400 else NO_SERVER)

    async def drop(self, name: str) -> None:
        """Best effort. It answers 400 because it can't write its file, and has
        dropped the stream all the same."""
        try:
            await self.client.delete(f"{self.base}/api/streams", params={"src": name}, timeout=5)
        except httpx.HTTPError as e:
            log.info("the camera server did not drop %s: %s", name, type(e).__name__)

    async def picture(self, name: str, left: float) -> bytes:
        """One still, or b"" when the camera sends none."""
        try:
            r = await self.client.get(f"{self.base}/api/frame.jpeg", params={"src": name},
                                      timeout=max(0.1, left))
        except httpx.HTTPError:
            return b""
        return r.content if r.status_code == 200 and r.content[:2] == b"\xff\xd8" else b""


def _place(link: str) -> tuple[str, int]:
    parts = urlsplit(link)
    return parts.hostname, parts.port or (554 if parts.scheme == "rtsp" else 322)


async def _where(link: str) -> list[str]:
    """The addresses a link's name leads to right now. A name for the hub's own
    computer is refused like its address is."""
    host, port = _place(link)
    try:
        found = await asyncio.wait_for(
            asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM), REACH_S)
    except (OSError, TimeoutError, UnicodeError):
        raise LinkError(NO_ANSWER) from None
    ips, bad = [], None
    for f in found:
        try:
            _ip_ok(f[4][0])
            ips.append(f[4][0])
        except LinkError as e:
            if str(e) == HUBS_OWN:
                raise
            bad = e         # a link-local one beside a good one is common
    if bad and not ips:
        raise bad
    return ips


async def _reach(link: str) -> None:
    """Is anything at the camera's address? Tells "wrong address" from "wrong
    password", which the camera server can't."""
    for ip in await _where(link):
        try:
            _, writer = await asyncio.wait_for(asyncio.open_connection(ip, _place(link)[1]), REACH_S)
        except (OSError, TimeoutError):
            continue
        writer.close()
        return
    raise LinkError(NO_ANSWER)


async def _still(server: Server, link: str, names: set[str], trying: set[str], deadline: float) -> tuple[str, bytes]:
    """(the link that works, its picture), or ("", b""). A UniFi console's link
    sometimes only plays without its extra encryption, so that is tried too."""
    links = [link]
    if link.startswith("rtsps://"):
        links.append(clean(urlsplit(link)._replace(scheme="rtspx", query="", fragment="").geturl()))
    for n, one in enumerate(links):
        if aliased(one, names):
            raise LinkError(SAME_NAME)
        left = deadline - time.monotonic()
        if left <= 0:
            break
        name = TRY_PREFIX + secrets.token_hex(6)
        trying.add(name)
        try:
            await server.put(name, one)
            shot = await server.picture(name, left / (len(links) - n))
        finally:
            await server.drop(name)
            trying.discard(name)
        if shot:
            return one, shot
    return "", b""


async def check(server: Server, light: str, full: str, trying: set[str]) -> dict:
    """Look through the camera: {url, hd, picture, missed}. `hd` is '' when the
    full screen stream is the same one or doesn't play; `missed` is then why, in
    words. LinkError in words when there is no picture at all."""
    deadline = time.monotonic() + PICTURE_S
    names = await server.names()
    await _reach(light)

    async def sharp():
        if _place(full) != _place(light):
            await _reach(full)
        return await _still(server, full, names, trying, deadline)
    jobs = [_still(server, light, names, trying, deadline)]
    if full and full != light:
        jobs.append(sharp())
    got = await asyncio.gather(*jobs, return_exceptions=True)
    for g in got:
        if isinstance(g, BaseException) and not isinstance(g, LinkError):
            raise g
    if isinstance(got[0], LinkError):
        raise got[0]
    tile, shot = got[0]
    hd = got[1][0] if len(got) > 1 and not isinstance(got[1], LinkError) else ""
    missed = ""
    if len(got) > 1 and not hd:
        missed = str(got[1]) if isinstance(got[1], LinkError) else "It sent no picture."
    if not tile and hd:         # only the full one plays: it does for both
        tile, shot, hd = hd, got[1][1], ""
    if not tile:
        raise LinkError(NO_PICTURE)
    return {"url": tile, "hd": hd, "picture": shot, "missed": missed}


_refused: dict[str, str] = {}      # why a camera is not handed over, so it is logged once


def _refuse(name: str, why: str) -> None:
    if _refused.get(name) != why:
        log.error("camera %s is off: %s", name, why)
    _refused[name] = why


async def keep(server: Server, wanted: dict[str, str], trying: set[str]) -> list[str]:
    """Make the camera server hold exactly the typed cameras in `wanted` (name
    to link), beside its own. Returns the names it could not take, or drop."""
    names = await server.names()
    gone = {n for n in names if OURS.match(n) and n not in wanted and n not in trying}
    for old in gone:
        await server.drop(old)
    failed = sorted(gone & await server.names()) if gone else []
    for name, link in wanted.items():
        if name in names:
            continue
        if aliased(link, names):
            _refuse(name, "its link ends in the name of another camera in go2rtc.yaml")
            failed.append(name)
            continue
        try:
            await _where(link)          # the name may lead somewhere else by now
            await server.put(name, link)
            _refused.pop(name, None)
            log.info("camera %s handed to the camera server", name)
        except LinkError as e:
            _refuse(name, str(e))
            failed.append(name)
    return failed
