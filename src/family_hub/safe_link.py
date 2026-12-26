"""Fetch a calendar link somebody typed into Settings.

A link in config.json was put there by whoever runs the server, so it is
trusted (calendar_sync.fetch_ics). One typed into a page is not: the hub sits
inside the home network, and must not be talked into reading a router page or
another box on somebody else's behalf. So a typed link has to be https, every
address its name resolves to has to be a public one, the connection goes to the
address that was checked (never a second lookup that could answer differently),
and each redirect goes through the same checks. Size and time are capped: the
whole hub runs in 256 MB.

Every failure is a `LinkError` with a fixed sentence that is safe to show. The
upstream's own words, and the link, never leave this file.
"""
from __future__ import annotations

import ipaddress
import socket
import time
import zlib
from urllib.parse import urljoin, urlsplit

MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 3
MAX_LINK = 2000
# Under the 12 s a page waits for the hub (J_TIMEOUT_MS in common.js).
TIMEOUT_S = 8.0

NOT_A_LINK = "That doesn’t look like a calendar link. It should start with https:// or webcal://."
NOT_HTTPS = "That link isn’t secure. Use one that starts with https:// or webcal://."
HAS_PASSWORD = "That link has a sign-in in it, which the hub can’t use. Look for a link that works without one."
AT_HOME = ("That link points at your own home network. Those go in the setup file on the "
           "hub’s computer instead.")
NO_SUCH_SITE = "The hub couldn’t find that website. Check the link for a typing mistake."
NO_ANSWER = "That website didn’t answer. Try again in a minute."
REFUSED = "That website wouldn’t give the hub the calendar. Copy the link again, in case it changed."
TOO_BIG = "That calendar is too big for the hub to read."
TOO_MANY_HOPS = "That link keeps sending the hub somewhere else. Copy the calendar’s own link."


class LinkError(ValueError):
    """A typed link that can't be used. str() is the sentence to show."""


def clean(link: str) -> str:
    """The link as https, or a LinkError. Looks nothing up."""
    link = (link or "").strip()
    if not link or len(link) > MAX_LINK or any(c.isspace() or not c.isprintable() for c in link):
        raise LinkError(NOT_A_LINK)
    head, sep, rest = link.partition("://")
    if not sep:
        raise LinkError(NOT_A_LINK)
    if head.lower() in ("webcal", "webcals"):
        link = f"https://{rest}"
    elif head.lower() == "http":
        raise LinkError(NOT_HTTPS)
    elif head.lower() != "https":
        raise LinkError(NOT_A_LINK)
    try:
        parts = urlsplit(link)
        host, _ = parts.hostname, parts.port
    except ValueError:
        raise LinkError(NOT_A_LINK) from None
    if not host:
        raise LinkError(NOT_A_LINK)
    if parts.username is not None or parts.password is not None:
        raise LinkError(HAS_PASSWORD)
    return parts._replace(scheme="https", fragment="").geturl()


# Ranges that carry an IPv4 address inside an IPv6 one. A home router may turn
# them back into the private address, so none is ever used.
_WRAPPED = tuple(ipaddress.ip_network(n) for n in
                 ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "2001::/32", "::/96"))


def is_public(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.partition("%")[0])
    except ValueError:
        return False
    if ip.version == 6:
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif any(ip in n for n in _WRAPPED):
            return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def _address(host: str, port: int) -> str:
    """The checked address to connect to. Every answer has to be public: a name
    with one public and one private address is not a normal website."""
    try:
        found = [a[4][0] for a in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
    except (OSError, UnicodeError):
        raise LinkError(NO_SUCH_SITE) from None
    if not found:
        raise LinkError(NO_SUCH_SITE)
    if not all(is_public(a) for a in found):
        raise LinkError(AT_HOME)
    # IPv4 first: a container often has no IPv6 route
    return next((a for a in found if ":" not in a), found[0])


def _client():
    import httpx
    # trust_env off: a proxy from the environment would do its own lookup
    return httpx.Client(follow_redirects=False, trust_env=False)


def _read(response, deadline: float) -> bytes:
    """The body, unzipped as it comes in, so a small zip can't fill the memory."""
    packed = response.headers.get("content-encoding", "").strip().lower()
    if packed not in ("", "identity", "gzip"):
        raise LinkError(NO_ANSWER)
    unzip = zlib.decompressobj(31) if packed == "gzip" else None
    out = bytearray()
    for chunk in response.iter_raw():       # as it arrives: a chunk size would wait to fill it
        out += unzip.decompress(chunk, MAX_BYTES + 1 - len(out)) if unzip else chunk
        if len(out) > MAX_BYTES or (unzip and unzip.unconsumed_tail):
            raise LinkError(TOO_BIG)
        if time.monotonic() > deadline:
            raise LinkError(NO_ANSWER)
    return bytes(out)


def fetch(link: str) -> bytes:
    """The calendar file behind a typed link, or a LinkError."""
    import httpx
    url = clean(link)
    deadline = time.monotonic() + TIMEOUT_S
    try:
        with _client() as client:
            for _ in range(MAX_REDIRECTS + 1):
                parts = urlsplit(url)
                host, port = parts.hostname, parts.port or 443
                at = _address(host, port)
                left = deadline - time.monotonic()
                if left <= 0:
                    raise LinkError(NO_ANSWER)
                # Connect to the address, and still ask for (and check the
                # certificate of) the name.
                to = parts._replace(netloc=f"[{at}]:{port}" if ":" in at else f"{at}:{port}")
                name = f"[{host}]" if ":" in host else host.encode("idna").decode()
                request = client.build_request(
                    "GET", to.geturl(), timeout=left,
                    headers={"Host": name if port == 443 else f"{name}:{port}",
                             "Accept-Encoding": "gzip", "Accept": "text/calendar, */*",
                             "User-Agent": "family-hub"},
                    extensions={"sni_hostname": name.strip("[]")})
                r = client.send(request, stream=True)
                try:
                    if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("location"):
                        url = clean(urljoin(url, r.headers["location"]))
                        continue
                    if r.status_code != 200:
                        raise LinkError(NO_ANSWER if r.status_code >= 500 else REFUSED)
                    return _read(r, deadline)
                finally:
                    r.close()
            raise LinkError(TOO_MANY_HOPS)
    except LinkError:
        raise
    except (httpx.HTTPError, httpx.StreamError, httpx.InvalidURL, UnicodeError, zlib.error, ValueError):
        raise LinkError(NO_ANSWER) from None
