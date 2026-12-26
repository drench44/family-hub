"""A calendar link typed into Settings can only reach a public https site."""
import asyncio
import gzip
import socket
import threading
import time
import zlib

import httpx
import pytest

from family_hub import safe_link as sl

PUBLIC = "93.184.215.14"


def page(body=b"", status=200, **headers):
    """An answer that is still streaming in, the way a real one is."""
    return httpx.Response(status, headers={k.replace("_", "-"): v for k, v in headers.items()},
                          stream=httpx.ByteStream(body))


def _why(link):
    with pytest.raises(sl.LinkError) as e:
        sl.fetch(link)
    return str(e.value)


@pytest.fixture
def web(monkeypatch):
    """A made-up internet: `names` answers lookups, `pages` answers requests."""
    class Web:
        names = {"cal.example.com": [PUBLIC], "other.example.com": ["93.184.215.15"]}
        asked = []
        pages = staticmethod(lambda request: page(b"BEGIN:VCALENDAR"))
    web = Web()
    web.asked = []

    def lookup(host, port, **kw):
        if host not in web.names:
            raise socket.gaierror("no such name")
        return [(None, None, None, "", (a, port)) for a in web.names[host]]

    def answer(request):
        web.asked.append(request)
        return web.pages(request)
    monkeypatch.setattr(sl.socket, "getaddrinfo", lookup)
    monkeypatch.setattr(sl, "_client", lambda: httpx.AsyncClient(
        transport=httpx.MockTransport(answer), follow_redirects=False, trust_env=False))
    return web


@pytest.mark.parametrize("link, out", [
    (" https://cal.example.com/a.ics ", "https://cal.example.com/a.ics"),
    ("webcal://cal.example.com/a.ics?x=1#top", "https://cal.example.com/a.ics?x=1"),
    ("WEBCALS://cal.example.com/a", "https://cal.example.com/a"),
    ("HTTPS://cal.example.com:8443/a", "https://cal.example.com:8443/a"),
])
def test_a_link_is_tidied(link, out):
    assert sl.clean(link) == out


@pytest.mark.parametrize("link, why", [
    ("", sl.NOT_A_LINK), (None, sl.NOT_A_LINK), ("cal.example.com/a.ics", sl.NOT_A_LINK),
    ("file:///etc/passwd", sl.NOT_A_LINK), ("ftp://cal.example.com/a", sl.NOT_A_LINK),
    ("https://", sl.NOT_A_LINK), ("https://cal.example.com:99999/a", sl.NOT_A_LINK),
    ("https://cal.example.com/a b", sl.NOT_A_LINK), ("https://cal.example.com/a\r\nX: y", sl.NOT_A_LINK),
    ("https://cal.example.com/" + "a" * 3000, sl.NOT_A_LINK),
    ("http://cal.example.com/a.ics", sl.NOT_HTTPS),
    ("https://ana:pw@cal.example.com/a.ics", sl.HAS_PASSWORD),
])
def test_a_link_that_is_not_one_is_refused_before_anything_is_looked_up(link, why, web):
    assert _why(link) == why
    assert web.asked == []


@pytest.mark.parametrize("address, ok", [
    (PUBLIC, True), ("2606:4700::1111", True),
    ("127.0.0.1", False), ("192.168.1.50", False), ("169.254.169.254", False),
    ("100.64.0.1", False), ("0.0.0.0", False), ("224.0.0.1", False), ("255.255.255.255", False),
    ("::1", False), ("::", False), ("fe80::1%eth0", False), ("fd00::1", False), ("ff02::1", False),
    ("::ffff:127.0.0.1", False), ("::ffff:192.168.1.50", False), ("::ffff:93.184.215.14", True),
    ("64:ff9b::c0a8:132", False), ("2002:c0a8:132::1", False), ("::7f00:1", False), ("nonsense", False), ("fec0::1", False),
])
def test_which_addresses_are_public(address, ok):
    assert sl.is_public(address) is ok


def test_a_name_that_points_home_is_refused(web):
    web.names["home.example.com"] = ["192.168.1.50"]
    web.names["both.example.com"] = [PUBLIC, "127.0.0.1"]
    assert _why("https://home.example.com/a") == sl.AT_HOME
    assert _why("https://both.example.com/a") == sl.AT_HOME
    assert _why("https://gone.example.com/a") == sl.NO_SUCH_SITE
    assert web.asked == []


def test_it_connects_to_the_address_it_checked_and_asks_for_the_name(web):
    assert sl.fetch("webcal://cal.example.com/private-TOKEN/a.ics?x=1") == b"BEGIN:VCALENDAR"
    r = web.asked[0]
    assert (r.url.host, r.url.port or 443, r.url.raw_path) == (PUBLIC, 443, b"/private-TOKEN/a.ics?x=1")
    assert r.headers["host"] == "cal.example.com"
    assert r.extensions["sni_hostname"] == "cal.example.com"      # what the certificate is checked against
    web.names["six.example.com"] = ["2606:4700::1111"]
    sl.fetch("https://six.example.com:8443/a")
    assert web.asked[1].url.host == "2606:4700::1111" and web.asked[1].headers["host"] == "six.example.com:8443"


def test_a_redirect_goes_through_the_same_checks(web):
    web.names["home.example.com"] = ["192.168.1.50"]
    to = {}

    def pages(request):
        if request.url.path == "/start":
            return httpx.Response(302, headers={"location": to["next"]})
        return page(b"ok")
    web.pages = pages
    to["next"] = "https://other.example.com/end"
    assert sl.fetch("https://cal.example.com/start") == b"ok"
    assert web.asked[-1].headers["host"] == "other.example.com"
    to["next"] = "/end"
    assert sl.fetch("https://cal.example.com/start") == b"ok"
    assert web.asked[-1].headers["host"] == "cal.example.com"
    for where, why in (("https://home.example.com/x", sl.AT_HOME), ("http://other.example.com/x", sl.NOT_HTTPS),
                       ("https://127.0.0.1/x", sl.NO_SUCH_SITE), ("/start", sl.TOO_MANY_HOPS)):
        to["next"] = where
        web.asked.clear()
        assert _why("https://cal.example.com/start") == why, where
        assert len(web.asked) == (sl.MAX_REDIRECTS + 1 if where == "/start" else 1)


@pytest.mark.parametrize("status, why", [(404, sl.REFUSED), (403, sl.REFUSED), (204, sl.REFUSED),
                                         (304, sl.REFUSED), (500, sl.NO_ANSWER), (503, sl.NO_ANSWER)])
def test_a_refusal_is_said_plainly(web, status, why):
    web.pages = lambda request: page(b"token=SECRET", status)
    assert _why("https://cal.example.com/a") == why


def test_a_connection_that_fails_shows_no_address(web):
    def broken(request):
        raise httpx.ConnectError(f"no route to {request.url}")
    web.pages = broken
    assert _why("https://cal.example.com/TOKEN") == sl.NO_ANSWER


def test_the_size_is_capped_zipped_or_not(web, monkeypatch):
    monkeypatch.setattr(sl, "MAX_BYTES", 1000)
    web.pages = lambda request: page(b"x" * 1000)
    assert len(sl.fetch("https://cal.example.com/a")) == 1000
    web.pages = lambda request: page(b"x" * 1001)
    assert _why("https://cal.example.com/a") == sl.TOO_BIG

    def zipped(n):
        body = gzip.compress(b"x" * n)
        return lambda request: page(body, content_encoding="gzip")
    web.pages = zipped(900)
    assert sl.fetch("https://cal.example.com/a") == b"x" * 900
    asked = []
    real = zlib.decompressobj

    class Counting:
        def __init__(self, *a):
            self.z = real(*a)

        def decompress(self, data, limit):
            asked.append(limit)
            return self.z.decompress(data, limit)

        @property
        def unconsumed_tail(self):
            return self.z.unconsumed_tail
    monkeypatch.setattr(sl.zlib, "decompressobj", Counting)
    web.pages = zipped(50_000_000)
    assert _why("https://cal.example.com/a") == sl.TOO_BIG
    assert max(asked) <= 1001          # never unpacked more than the cap


def test_other_packing_and_broken_zips_are_refused(web):
    for enc, body in (("br", b"x"), ("gzip", b"not a zip")):
        web.pages = lambda request, enc=enc, body=body: page(body, content_encoding=enc)
        assert _why("https://cal.example.com/a") == sl.NO_ANSWER


def _took(link):
    start = time.monotonic()
    assert _why(link) == sl.NO_ANSWER
    return time.monotonic() - start


def test_the_time_limit_covers_a_dripping_page_slow_headers_and_every_redirect(web, monkeypatch):
    monkeypatch.setattr(sl, "TIMEOUT_S", 0.3)

    class Drip(httpx.AsyncByteStream):
        async def __aiter__(self):
            for _ in range(100):
                await asyncio.sleep(0.05)
                yield b"x"

    async def headers(request):
        await asyncio.sleep(5)

    async def hop(request):
        await asyncio.sleep(0.12)
        return httpx.Response(302, headers={"location": "/again"})
    monkeypatch.setattr(sl, "MAX_REDIRECTS", 50)
    for pages in (lambda request: httpx.Response(200, stream=Drip()), headers, hop):
        monkeypatch.setattr(sl, "_client", lambda pages=pages: httpx.AsyncClient(
            transport=httpx.MockTransport(pages), trust_env=False))
        assert _took("https://cal.example.com/a") < 1.5


def test_the_time_limit_covers_a_lookup_that_never_answers(web, monkeypatch):
    monkeypatch.setattr(sl, "TIMEOUT_S", 0.2)
    done = threading.Event()
    monkeypatch.setattr(sl.socket, "getaddrinfo", lambda *a, **k: done.wait(5) and [])
    try:
        assert _took("https://cal.example.com/a") < 1.5
    finally:
        done.set()


def test_bytes_after_the_end_of_a_zip_are_never_kept(web, monkeypatch):
    monkeypatch.setattr(sl, "MAX_BYTES", 1000)
    sent = []

    class Trailing(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield gzip.compress(b"BEGIN:VCALENDAR")
            for _ in range(1000):
                sent.append(1)
                yield b"\0" * 1000
    web.pages = lambda request: httpx.Response(200, headers={"content-encoding": "gzip"}, stream=Trailing())
    assert sl.fetch("https://cal.example.com/a") == b"BEGIN:VCALENDAR"
    assert sent == []

    class Empty(httpx.AsyncByteStream):          # a zip that never ends and never says anything
        async def __aiter__(self):
            yield gzip.compress(b"")[:10]
            while True:
                sent.append(1)
                yield b"\0\0\0\xff\xff" * 100      # empty blocks
    web.pages = lambda request: httpx.Response(200, headers={"content-encoding": "gzip"}, stream=Empty())
    assert _why("https://cal.example.com/a") == sl.TOO_BIG
    assert len(sent) < 10


def test_a_zip_cut_off_part_way_is_not_taken_for_the_calendar(web):
    whole = gzip.compress(bytes(range(256)) * 40)
    web.pages = lambda request: page(whole[:-20], content_encoding="gzip")
    assert _why("https://cal.example.com/a") == sl.NO_ANSWER


def test_the_real_client_follows_nothing_and_uses_no_proxy():
    c = sl._client()
    assert c.follow_redirects is False and c.trust_env is False


@pytest.mark.parametrize("link, why", [
    ("https://ana@cal.example.com/a.ics", sl.HAS_PASSWORD),
    ("https://cal.example.com/a\x07b", sl.NOT_A_LINK),
])
def test_more_links_that_are_refused(link, why, web):
    assert _why(link) == why
    assert web.asked == []


def test_reserved_and_site_local_addresses_are_not_public():
    assert sl.is_public("4000::1") is False


@pytest.mark.parametrize("status", [301, 303, 307, 308])
def test_every_kind_of_redirect_is_followed(web, status):
    web.pages = lambda r: (httpx.Response(status, headers={"location": "/end"})
                           if r.url.path == "/start" else page(b"ok"))
    assert sl.fetch("https://cal.example.com/start") == b"ok"


def test_ipv4_is_used_first_and_an_empty_answer_is_no_site(web):
    web.names["dual.example.com"] = ["2606:4700::1111", PUBLIC]
    web.names["none.example.com"] = []
    sl.fetch("https://dual.example.com/a")
    assert web.asked[0].url.host == PUBLIC
    assert _why("https://none.example.com/a") == sl.NO_SUCH_SITE


def test_a_plain_answer_labelled_identity_is_read(web):
    web.pages = lambda r: page(b"ok", content_encoding="identity")
    assert sl.fetch("https://cal.example.com/a") == b"ok"


@pytest.mark.parametrize("error", [httpx.InvalidURL("https://x/TOKEN"), httpx.StreamClosed()])
def test_every_kind_of_failure_is_the_same_plain_sentence(web, error):
    def broken(request):
        raise error
    web.pages = broken
    assert _why("https://cal.example.com/TOKEN") == sl.NO_ANSWER
