"""Cameras added in Settings: looked through first, saved privately, handed to
the camera server, and handed back when it forgets them."""
import asyncio
import importlib
import json
import logging
import stat

import httpx
import pytest
from fastapi.testclient import TestClient

from family_hub import camera_setup as cs, connections as cn

BASE = "/api/connections/cameras"
JPEG = b"\xff\xd8\xff\xe0picture"
SIGN = {"brand": "tapo", "address": "192.168.1.50", "user": "wall", "password": "p@ss/w#rd"}
LINK = "rtsps://console.example.com:7441/TOKEN?enableSrtp"


class Camera:
    """A stand-in for go2rtc 1.9.14: streams in memory, and a picture only from
    the links in `works`. It answers 400 to a delete it did, like the real one."""

    def __init__(self):
        self.streams = {"porch": "rtsp://old.example.com/porch-secret"}
        self.works, self.asked, self.down = set(), [], False

    def answer(self, request):
        if self.down:
            raise httpx.ConnectError("down")
        q, path = request.url.params, request.url.path
        self.asked.append((request.method, path))
        if path == "/api/frame.jpeg":
            ok = self.streams.get(q["src"]) in self.works
            return httpx.Response(200, content=JPEG if ok else b"")
        assert path == "/api/streams", path
        if request.method == "PATCH":
            self.streams[q["name"]] = q["src"]
            return httpx.Response(200)
        if request.method == "DELETE":
            self.streams.pop(q["src"], None)
            return httpx.Response(400)
        return httpx.Response(200, json={k: {"producers": [{"url": v}]} for k, v in self.streams.items()})


@pytest.fixture
def hub(tmp_path, monkeypatch):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({"go2rtc_base": "http://go2rtc.example.com:1984",
                               "cameras": [{"src": "porch", "label": "Porch"}]}))
    for k, v in {"DB_PATH": tmp_path / "hub.db", "CONFIG_PATH": cfg, "DISABLE_SYNC": "1",
                 "CALDAV_CREDS_PATH": tmp_path / "caldav.json"}.items():
        monkeypatch.setenv(k, str(v))
    for k in ("DEMO", "HUB_HOSTS", "GO2RTC_FETCH_BASE"):
        monkeypatch.delenv(k, raising=False)
    import family_hub.app as appmod
    importlib.reload(appmod)
    cam = Camera()
    monkeypatch.setattr(appmod, "_http", httpx.AsyncClient(transport=httpx.MockTransport(cam.answer)))

    async def reach(link):
        if "nobody.example.com" in link:
            raise cs.LinkError(cs.NO_ANSWER)
    monkeypatch.setattr(cs, "_reach", reach)

    async def where(link):
        return ["192.168.1.50"]
    monkeypatch.setattr(cs, "_where", where)
    with TestClient(appmod.app) as c:
        c.mod, c.cam, c.tmp = appmod, cam, tmp_path
        yield c


def _works(hub, body=SIGN):
    pair = cs.from_brand(body["brand"], body["address"], body["user"], body["password"])
    hub.cam.works |= set(pair)
    return pair


def _add(hub, **more):
    return hub.post(BASE, json={**SIGN, "name": "Front door", **more})


# ---- links ----

@pytest.mark.parametrize("link", [
    "", "camera", "http://192.168.1.50/", "exec:ffmpeg -i x", "ffmpeg:rtsp://192.168.1.50/x", "echo:rtsp://a",
    "file:///etc/passwd", "rtsp://", "rtsp:///x", "rtsp://a b/", "rtsp://a:99999/", "rtsp://[::1", "rtsp://a/\nx",
    "rtsp://a/" + "x" * 1000])
def test_only_a_camera_link_is_ever_passed_on(link):
    with pytest.raises(cs.LinkError) as e:
        cs.clean(link)
    assert str(e.value) == cs.NOT_A_LINK


@pytest.mark.parametrize("host", ["localhost", "go2rtc", "GO2RTC.", "127.0.0.1", "[::1]", "0.0.0.0",
                                  "[::ffff:127.0.0.1]", "web", "x.localhost"])
def test_the_hubs_own_computer_is_not_a_camera(host):
    with pytest.raises(cs.LinkError) as e:
        cs.clean(f"rtsp://{host}:8554/x")
    assert str(e.value) == cs.HUBS_OWN


def test_every_link_is_video_only_whatever_was_typed():
    assert cs.clean(" RTSP://192.168.1.50/a?b=1#media=audio#input=file ") == "rtsp://192.168.1.50/a?b=1#media=video"
    assert cs.clean("rtsp://wyze-bridge:8554/yard") == "rtsp://wyze-bridge:8554/yard#media=video"


def test_each_makers_links():
    def pair(brand, address="192.168.1.50"):
        return cs.from_brand(brand, address, " u@x ", "p/w:1#")
    at = "rtsp://u%40x:p%2Fw%3A1%23@192.168.1.50:"
    assert pair("tapo") == (at + "554/stream2#media=video", at + "554/stream1#media=video")
    assert pair("reolink", "192.168.1.50:8554") == (
        at + "8554/Preview_01_sub#media=video", at + "8554/Preview_01_main#media=video")
    assert pair("amcrest")[0] == at + "554/cam/realmonitor?channel=1&subtype=1#media=video"
    assert pair("hikvision")[1] == at + "554/Streaming/Channels/101#media=video"
    for bad in ("", "a b", "x@y", "192.168.1.50/x", "192.168.1.50:0", "192.168.1.50:x", "http://a"):
        with pytest.raises(cs.LinkError):
            pair("tapo", bad)


# ---- looking ----

def test_a_look_sends_a_picture_and_saves_nothing(hub):
    _works(hub)
    r = hub.post(BASE + "/test", json=SIGN)
    assert r.status_code == 200 and r.json()["sharper"] is True
    assert r.json()["picture"].startswith("data:image/jpeg;base64,")
    assert set(hub.cam.streams) == {"porch"}             # what it tried with is gone
    assert not (hub.tmp / "connections.json").exists()
    assert hub.mod._camera_trying == set()


def test_what_goes_wrong_is_said_in_words(hub, monkeypatch):
    def why(**body):
        r = hub.post(BASE + "/test", json={**SIGN, **body})
        assert r.status_code == 422
        return r.json()["detail"]
    assert why() == cs.NO_PICTURE
    assert why(address="nobody.example.com") == cs.NO_ANSWER
    assert why(password="") == "Type the camera’s user name and password."
    assert why(brand="nope") == "Pick what kind of camera it is."
    assert why(brand="", link="exec:x") == cs.NOT_A_LINK
    # its last part names a stream the server has: it would show that one
    for same in ("porch", "%70orch", "p%6Frch"):         # it undoes %-codes first
        assert why(brand="", link="rtsp://192.168.1.50/" + same) == cs.SAME_NAME
    assert set(hub.cam.streams) == {"porch"}
    hub.cam.down = True
    assert why() == cs.NO_SERVER


def test_the_sharp_stream_does_for_both_when_only_it_plays(hub):
    light, full = _works(hub)
    hub.cam.works = {full}
    assert hub.post(BASE + "/test", json=SIGN).json()["sharper"] is False
    cid = _add(hub).json()["id"]
    assert hub.cam.streams[cid] == full and cid + "_hd" not in hub.cam.streams


def test_a_unifi_link_that_needs_the_plain_kind_still_works(hub):
    plain = "rtspx://console.example.com:7441/TOKEN#media=video"
    hub.cam.works = {plain}
    r = hub.post(BASE, json={"link": LINK, "name": "Yard"})
    assert r.status_code == 200
    assert hub.cam.streams[r.json()["id"]] == plain


@pytest.mark.parametrize("ip,said", [
    ("127.0.0.1", cs.HUBS_OWN), ("::1", cs.HUBS_OWN), ("::ffff:127.0.0.1", cs.HUBS_OWN), ("0.0.0.0", cs.HUBS_OWN),
    ("192.168.1.50", None)])
def test_a_name_that_leads_to_the_hub_itself_is_refused(monkeypatch, ip, said):
    async def run():
        async def lookup(host, port, **kw):
            assert (host, port) == ("sneaky.example.com", 554)
            return [(2, 1, 6, "", ("192.168.1.50", port)), (2, 1, 6, "", (ip, port))]
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", lookup, raising=False)
        return await cs._where("rtsp://sneaky.example.com/x")
    if said is None:
        assert asyncio.run(run()) == ["192.168.1.50", ip]
    else:
        with pytest.raises(cs.LinkError) as e:
            asyncio.run(run())
        assert str(e.value) == said


@pytest.mark.parametrize("ips,kept", [
    (["fe80::1%en0", "192.168.1.50"], ["192.168.1.50"]), (["fe80::1%en0"], None)])
def test_a_link_local_address_beside_a_good_one_is_passed_over(monkeypatch, ips, kept):
    async def run():
        async def lookup(host, port, **kw):
            return [(2, 1, 6, "", (ip, port)) for ip in ips]
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", lookup, raising=False)
        return await cs._where("rtsp://porch.example.com/x")
    if kept:
        assert asyncio.run(run()) == kept
    else:
        with pytest.raises(cs.LinkError) as e:
            asyncio.run(run())
        assert str(e.value) == cs.NOT_AN_ADDRESS


def test_a_hash_in_a_pasted_password_is_explained():
    with pytest.raises(cs.LinkError) as e:
        cs.clean("rtsp://admin:12#34@192.168.1.50/s")
    assert str(e.value) == cs.HASH


def test_cleaning_twice_changes_nothing():
    once = cs.clean("rtsp://a/" + "x" * (cs.MAX_LINK - 9))
    assert cs.clean(once) == once


def test_a_sharper_link_that_does_not_play_is_said(hub):
    light, bad = "rtsp://192.168.1.50/low", "rtsp://192.168.1.50/hgih"
    hub.cam.works = {cs.clean(light)}
    r = hub.post(BASE + "/test", json={"link": light, "hd": bad}).json()
    assert (r["sharper"], r["sharper_failed"]) == (False, "It sent no picture.")
    for other, why in (("rtsp://nobody.example.com/x", cs.NO_ANSWER), ("rtsp://192.168.1.50/porch", cs.SAME_NAME)):
        r = hub.post(BASE + "/test", json={"link": light, "hd": other}).json()
        assert (r["sharper"], r["sharper_failed"]) == (False, why)
    hub.cam.works.add(cs.clean(bad))
    assert hub.post(BASE + "/test", json={"link": light}).json()["sharper_failed"] == ""
    # a maker's second stream is the hub's own guess: nothing to say
    hub.cam.works = {_works(hub)[0]}
    assert hub.post(BASE + "/test", json=SIGN).json()["sharper_failed"] == ""


# ---- adding ----

def test_adding_one_puts_it_on_the_wall_and_keeps_its_password_private(hub, caplog):
    caplog.set_level(logging.DEBUG)
    light, full = _works(hub)
    hub.mod.fdb.set_integration_enabled(hub.mod._db(), "cameras", False)
    build = hub.get("/api/version").json()["build"]
    hub.post(BASE + "/test", json=SIGN)
    looked = sum(p == "/api/frame.jpeg" for _, p in hub.cam.asked)
    r = _add(hub)
    cid = r.json()["id"]
    assert sum(p == "/api/frame.jpeg" for _, p in hub.cam.asked) == looked, "it was not started twice"
    assert hub.cam.streams == {"porch": hub.cam.streams["porch"], cid: light, cid + "_hd": full}
    links = hub.get("/api/hub").json()["links"]
    for key in ("cameras", "camera_page"):
        assert [(k["src"], k["label"]) for k in links[key]] == [("porch", "Porch"), (cid, "Front door")]
    assert links["cameras"][1]["hd_src"] == cid + "_hd"
    assert hub.get("/api/version").json()["build"] != build, "open screens reload to draw it"
    assert hub.get("/api/tiles/camera.jpg", params={"src": cid}).status_code == 200
    seen = hub.get("/api/integrations").json()
    assert seen["cameras"] == [{"name": "Porch"}, {"name": "Front door", "id": cid}]
    file = hub.tmp / "connections.json"
    assert stat.S_IMODE(file.stat().st_mode) == 0o600
    assert hub.mod._looked is None
    everything = r.text + json.dumps(seen) + hub.get("/api/hub").text + hub.get("/health/full").text + "".join(
        rec.getMessage() for rec in caplog.records)      # every logger: a request's address holds the link
    for secret in ("p@ss", "p%40ss", "192.168.1.50"):
        assert secret not in everything


def test_the_same_camera_twice(hub):
    _works(hub)
    first = _add(hub).json()["id"]
    assert _add(hub).json()["id"] == first               # the same tap sent again
    r = _add(hub, name="Other")
    assert r.status_code == 422 and r.json()["detail"] == "That camera is already here."
    assert len(hub.mod.cfg.cameras) == 2


def test_a_camera_that_shows_nothing_is_not_saved(hub):
    assert _add(hub).status_code == 422
    _works(hub)
    assert _add(hub, name="  ").json()["detail"] == "Give the camera a name."
    assert len(hub.mod.cfg.cameras) == 1


def test_there_is_a_most(hub, monkeypatch):
    monkeypatch.setattr(cn, "MAX_CAMERAS", 1)
    _works(hub)
    _add(hub)
    other = {**SIGN, "address": "second.example.com"}
    _works(hub, other)
    r = hub.post(BASE, json={**other, "name": "B"})
    assert r.status_code == 422 and r.json()["detail"] == cn.CAMERAS_FULL


def test_rename_and_remove(hub):
    _works(hub)
    cid = _add(hub).json()["id"]
    assert hub.patch(f"{BASE}/{cid}", json={"name": " Side  gate "}).status_code == 200
    assert hub.mod.cfg.cameras[-1]["label"] == "Side gate"
    assert hub.delete(f"{BASE}/{cid}").status_code == 200
    assert set(hub.cam.streams) == {"porch"}
    assert hub.get("/api/tiles/camera.jpg", params={"src": cid}).status_code == 404
    for r in (hub.delete(f"{BASE}/{cid}"), hub.patch(f"{BASE}/{cid}", json={"name": "x"})):
        assert r.status_code == 404
    assert hub.delete(f"{BASE}/porch").status_code == 404      # the setup file's own is not ours


def test_when_the_cards_switch_cannot_be_turned_on_it_is_said(hub, monkeypatch):
    _works(hub)

    def locked(*a):
        raise hub.mod.sqlite3.OperationalError("locked")
    monkeypatch.setattr(hub.mod.fdb, "set_integration_enabled", locked)
    r = _add(hub)
    assert r.status_code == 200 and r.json()["shown"] is False


def test_a_camera_page_of_its_own_gets_the_new_one_too(hub):
    merged = cn.merged(hub.mod.dataclasses.replace(hub.mod._file_cfg, camera_page=[{"src": "yard"}]),
                       {"calendars": [], "cameras": [{"id": "hub_0123456789ab", "label": "A", "url": "rtsp://a", "hd": ""}]})
    assert [c["src"] for c in merged.camera_page] == ["yard", "hub_0123456789ab"]
    assert "hd" not in merged.cameras[-1] and "url" not in merged.cameras[-1]


# ---- the camera server forgets ----

def test_a_restarted_camera_server_gets_them_back_and_loses_only_ours(hub):
    _works(hub)
    cid = _add(hub).json()["id"]
    mine = {"porch": "rtsp://a", "hub_porch": "rtsp://b", "hub_ffffffffffff": "rtsp://old",
            "hub_try_ffffffffffff": "rtsp://left-over"}
    hub.cam.streams = dict(mine)
    hub.portal.call(hub.mod._keep_cameras)
    assert set(hub.cam.streams) == {"porch", "hub_porch", cid, cid + "_hd"}


def test_one_being_looked_at_is_left_alone(hub):
    hub.cam.streams["hub_try_ffffffffffff"] = "rtsp://x"
    hub.mod._camera_trying.add("hub_try_ffffffffffff")
    hub.portal.call(hub.mod._keep_cameras)
    assert "hub_try_ffffffffffff" in hub.cam.streams


def test_a_change_while_the_camera_server_is_down_is_saved_and_arrives_later(hub, monkeypatch, caplog):
    _works(hub)
    cid = _add(hub).json()["id"]
    caplog.set_level(logging.INFO)
    hub.cam.down = True
    assert hub.patch(f"{BASE}/{cid}", json={"name": "Gate"}).status_code == 200
    hub.cam.streams = {"porch": "rtsp://a"}
    monkeypatch.setattr(hub.mod, "CAMERA_KEEP_S", 0.01)

    async def run():
        task = asyncio.create_task(hub.mod.camera_keep_loop())
        await asyncio.sleep(0.1)
        hub.cam.down = False
        await asyncio.sleep(0.1)
        task.cancel()
    hub.portal.call(run)
    assert cid in hub.cam.streams
    said = [r.getMessage() for r in caplog.records if "camera server" in r.getMessage()]
    assert sum("it is not answering" in s for s in said) == 1      # once, not every round
    assert sum("camera server again" in s for s in said) == 1


def _rounds(hub, monkeypatch, then=None):
    monkeypatch.setattr(hub.mod, "CAMERA_KEEP_S", 0.01)

    async def run():
        task = asyncio.create_task(hub.mod.camera_keep_loop())
        await asyncio.sleep(0.05)
        if then:
            then()
            await asyncio.sleep(0.1)
        task.cancel()
    hub.portal.call(run)


def test_removing_the_last_one_while_the_camera_server_is_down_still_happens(hub, monkeypatch):
    _works(hub)
    cid = _add(hub).json()["id"]
    hub.cam.down = True
    assert hub.delete(f"{BASE}/{cid}").status_code == 200
    assert cid in hub.cam.streams and hub.mod._cameras_owed
    _rounds(hub, monkeypatch, lambda: setattr(hub.cam, "down", False))
    assert set(hub.cam.streams) == {"porch"} and not hub.mod._cameras_owed


def test_a_removal_cut_short_by_a_restart_is_finished_at_the_next_start(hub):
    _works(hub)
    cid = _add(hub).json()["id"]
    hub.cam.down = True
    hub.delete(f"{BASE}/{cid}")
    importlib.reload(hub.mod)
    assert hub.mod._cameras_owed is True
    (hub.tmp / "connections.json").unlink()
    importlib.reload(hub.mod)
    assert hub.mod._cameras_owed is False              # nothing was ever added: nothing to ask


def test_a_removal_the_camera_server_ignores_is_tried_again(hub, monkeypatch):
    _works(hub)
    cid = _add(hub).json()["id"]
    real, hub.cam.streams = hub.cam.streams, type("Stuck", (dict,), {"pop": lambda *a: None})(hub.cam.streams)
    hub.delete(f"{BASE}/{cid}")
    assert hub.mod._cameras_owed
    hub.cam.streams = real
    _rounds(hub, monkeypatch)
    assert set(hub.cam.streams) == {"porch"}


def test_a_name_that_moved_to_the_hub_itself_is_not_handed_over(hub, monkeypatch, caplog):
    _works(hub)
    cid = _add(hub).json()["id"]
    hub.cam.streams = {"porch": "rtsp://a"}

    async def moved(link):
        raise cs.LinkError(cs.HUBS_OWN)
    monkeypatch.setattr(cs, "_where", moved)
    for _ in range(2):
        assert hub.portal.call(hub.mod._keep_cameras) == [cid, cid + "_hd"]
    said = [r.getMessage() for r in caplog.records if f"camera {cid} is off" in r.getMessage()]
    assert said == [f"camera {cid} is off: {cs.HUBS_OWN}"]         # once, with the reason
    assert set(hub.cam.streams) == {"porch"}


def test_the_loop_leaves_a_hub_with_none_added_alone(hub, monkeypatch):
    monkeypatch.setattr(hub.mod, "CAMERA_KEEP_S", 0.01)

    async def run():
        task = asyncio.create_task(hub.mod.camera_keep_loop())
        await asyncio.sleep(0.05)
        task.cancel()
    hub.portal.call(run)
    assert hub.cam.asked == []


# ---- who may ----

def test_a_parent_a_known_address_and_never_the_demo(hub, monkeypatch):
    _works(hub)
    calls = [("POST", BASE + "/test", SIGN), ("POST", BASE, {**SIGN, "name": "A"}),
             ("PATCH", BASE + "/hub_0123456789ab", {"name": "A"}), ("DELETE", BASE + "/hub_0123456789ab", None)]
    for m, u, b in calls:
        r = hub.request(m, u, json=b, headers={"host": "evil.example.com"})
        assert r.status_code in (403, 421), (m, u, r.status_code)
    monkeypatch.setattr(hub.mod, "require_parent", lambda r: (_ for _ in ()).throw(hub.mod.HTTPException(401, "parent")))
    for m, u, b in calls:
        assert hub.request(m, u, json=b).status_code == 401
    monkeypatch.setattr(hub.mod, "DEMO", True)
    for m, u, b in calls:
        assert hub.request(m, u, json=b).status_code == 409
    assert hub.cam.asked == []


@pytest.mark.parametrize("bad", [{"id": "../x"}, {"url": "exec:x"}, {"url": "rtsp://["}, {"url": ""}, {"hd": "file:///x"}])
def test_a_damaged_entry_is_never_written_over(hub, bad):
    path = hub.tmp / "connections.json"
    text = json.dumps({"cameras": [{"id": "hub_0123456789ab", "label": "A", "url": "rtsp://a", "hd": "", **bad}]})
    path.write_text(text)
    _works(hub)
    r = _add(hub)
    assert r.status_code == 503 and r.json()["detail"] == cn.BROKEN
    assert path.read_text() == text


@pytest.mark.engine_checkout
def test_the_example_file_works_untouched():
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    live = [ln for ln in (root / "go2rtc.yaml.example").read_text().splitlines() if ln.strip() and not ln.strip().startswith("#")]
    assert "streams:" in live and not any("YOUR" in ln or "PASTE" in ln for ln in live)
    assert any("${HUB_BIND:127.0.0.1}:8555" in ln for ln in live)
    assert "- HUB_BIND=${HUB_BIND:-}" in (root / "docker-compose.yml").read_text()


# ---- link rules and the own-host rule ----

@pytest.mark.parametrize("link", ["rtsp://a/\x00x", "rtsp://a/x\x7f", "rtsp://a/\u200bx"])
def test_a_link_with_unprintable_characters_is_refused(link):
    with pytest.raises(cs.LinkError) as e:
        cs.clean(link)
    assert str(e.value) == cs.NOT_A_LINK


@pytest.mark.parametrize("host", ["family-hub", "family-hub-go2rtc", "host.docker.internal"])
def test_every_name_of_the_hubs_own_containers_is_refused(host):
    with pytest.raises(cs.LinkError) as e:
        cs.clean(f"rtsp://{host}:8554/x")
    assert str(e.value) == cs.HUBS_OWN


@pytest.mark.parametrize("user", ["", "   "])
def test_a_maker_needs_a_user_name_too(user):
    with pytest.raises(cs.LinkError) as e:
        cs.from_brand("tapo", "192.168.1.50", user, "pw")
    assert str(e.value) == "Type the camera’s user name and password."


# ---- what the camera server is told and what it says ----

def test_only_exactly_our_names_are_ever_dropped(hub):
    theirs = {"hub_ffffffffffff_backup", "hub_ffffffffffff_hd2"}
    hub.cam.streams = {n: "rtsp://a.example.com/x" for n in theirs}
    hub.portal.call(hub.mod._keep_cameras)
    assert set(hub.cam.streams) == theirs


def _around(hub, monkeypatch, change):
    """Let `change(request)` answer first; None goes on to the stand-in."""
    def answer(request):
        got = change(request)
        return hub.cam.answer(request) if got is None else got
    monkeypatch.setattr(hub.mod, "_http", httpx.AsyncClient(transport=httpx.MockTransport(answer)))


def _why(hub, **body):
    r = hub.post(BASE + "/test", json={**SIGN, **body})
    assert r.status_code == 422, r.text
    return r.json()["detail"]


def test_only_a_jpeg_counts_as_a_picture(hub, monkeypatch):
    _around(hub, monkeypatch, lambda r: httpx.Response(200, content=b"<html>oops</html>")
            if r.url.path == "/api/frame.jpeg" else None)
    assert _why(hub) == cs.NO_PICTURE


@pytest.mark.parametrize("code, said", [(400, cs.NOT_A_LINK), (500, cs.NO_SERVER)])
def test_a_stream_the_server_will_not_take_is_said_in_words(hub, monkeypatch, code, said):
    _works(hub)
    _around(hub, monkeypatch, lambda r: httpx.Response(code) if r.method == "PATCH" else None)
    assert _why(hub) == said


def test_a_refused_list_of_streams_is_not_read_as_names(hub, monkeypatch):
    _around(hub, monkeypatch, lambda r: httpx.Response(401, json={})
            if r.method == "GET" and r.url.path == "/api/streams" else None)
    assert _why(hub) == cs.NO_SERVER


def test_a_drop_that_cannot_be_sent_does_not_lose_the_picture(hub, monkeypatch):
    _works(hub)

    def change(r):
        if r.method == "DELETE":
            raise httpx.ConnectError("gone")
    _around(hub, monkeypatch, change)
    assert hub.post(BASE + "/test", json=SIGN).status_code == 200


def test_a_stream_is_marked_as_being_tried_while_it_is_looked_at(hub, monkeypatch):
    _works(hub)
    seen = []

    def change(r):
        if r.url.path == "/api/frame.jpeg":
            seen.append(r.url.params["src"] in hub.mod._camera_trying)
    _around(hub, monkeypatch, change)
    hub.post(BASE + "/test", json=SIGN)
    assert seen == [True, True]


def test_only_an_encrypted_link_is_tried_a_second_way(hub):
    assert _why(hub, brand="", link="rtsp://192.168.1.50/a") == cs.NO_PICTURE
    assert sum(m == "PATCH" for m, _ in hub.cam.asked) == 1


def test_the_same_link_twice_is_looked_at_once(hub):
    one = "rtsp://192.168.1.50/a#media=video"
    hub.cam.works = {one}
    r = hub.post(BASE + "/test", json={"link": one, "hd": one})
    assert r.json()["sharper"] is False
    assert sum(m == "PATCH" for m, _ in hub.cam.asked) == 1


def test_a_sharp_link_that_cannot_be_used_still_leaves_the_light_one(hub):
    hub.cam.works = {"rtsp://192.168.1.50/a#media=video"}
    r = hub.post(BASE + "/test", json={"link": "rtsp://192.168.1.50/a", "hd": "rtsp://192.168.1.50/porch"})
    assert r.status_code == 200 and r.json()["sharper"] is False


def test_a_blank_sharp_link_is_no_sharp_link(hub):
    hub.cam.works = {"rtsp://192.168.1.50/a#media=video"}
    r = hub.post(BASE + "/test", json={"link": "rtsp://192.168.1.50/a", "hd": "  "})
    assert r.status_code == 200, r.text


def test_a_fault_of_our_own_is_not_called_a_dead_camera(hub, monkeypatch):
    async def boom(self, name, left):
        raise RuntimeError("bug")
    monkeypatch.setattr(cs.Server, "picture", boom)
    server = cs.Server(hub.mod._http, "http://go2rtc.example.com:1984")

    async def run():
        with pytest.raises(RuntimeError):
            await cs.check(server, "rtsp://192.168.1.50/a#media=video", "", set())
    hub.portal.call(run)


@pytest.mark.parametrize("link, port", [("rtsp://192.168.1.50/a", 554), ("rtsps://192.168.1.50/a", 322),
                                        ("rtsps://192.168.1.50:7441/a", 7441)])
def test_the_address_is_knocked_on_at_the_right_door(monkeypatch, link, port):
    asked = []

    async def connect(host, at):
        asked.append((host, at))
        raise OSError("closed")
    monkeypatch.setattr(asyncio, "open_connection", connect)
    with pytest.raises(cs.LinkError) as e:
        asyncio.run(cs._reach(link))
    assert str(e.value) == cs.NO_ANSWER and asked == [("192.168.1.50", port)]


# ---- the look that is remembered ----

def test_a_remembered_look_is_only_for_that_camera_and_not_for_ever(hub):
    _works(hub)
    frames = lambda: sum(p == "/api/frame.jpeg" for _, p in hub.cam.asked)
    assert hub.post(BASE + "/test", json=SIGN).status_code == 200
    assert _why(hub, address="second.example.com") == cs.NO_PICTURE
    hub.post(BASE + "/test", json=SIGN)
    before = frames()
    at, pair, got = hub.mod._looked
    hub.mod._looked = (at - hub.mod.CHECKED_FOR_S - 1, pair, got)
    hub.post(BASE + "/test", json=SIGN)
    assert frames() > before


# ---- handing them over ----

def test_one_refused_camera_is_named_and_the_rest_still_arrive():
    took = []

    class Fake:
        async def names(self):
            return {"porch", "hub_aaaaaaaaaaaa"}

        async def put(self, name, link):
            if name == "hub_bbbbbbbbbbbb":
                raise cs.LinkError(cs.NOT_A_LINK)
            took.append(name)

        async def drop(self, name):
            raise AssertionError(name)
    wanted = {n: f"rtsp://192.168.1.50/{n}" for n in ("hub_aaaaaaaaaaaa", "hub_bbbbbbbbbbbb", "hub_cccccccccccc")}
    assert asyncio.run(cs.keep(Fake(), wanted, set())) == ["hub_bbbbbbbbbbbb"]
    assert took == ["hub_cccccccccccc"]           # one already there is not sent again


def test_a_typed_link_that_ends_in_a_stream_name_is_never_handed_over():
    class Fake:
        async def names(self):
            return {"porch"}

        async def put(self, name, link):
            raise AssertionError("handed over: it would show the porch")
    wanted = {"hub_aaaaaaaaaaaa": "rtsp://192.168.1.50/porch"}
    assert asyncio.run(cs.keep(Fake(), wanted, set())) == ["hub_aaaaaaaaaaaa"]


def test_a_change_the_server_misses_wakes_the_loop(hub):
    _works(hub)
    cid = _add(hub).json()["id"]
    hub.mod._camera_wake.clear()
    hub.cam.down = True
    hub.patch(f"{BASE}/{cid}", json={"name": "Gate"})
    assert hub.mod._camera_wake.is_set()


def _run_loop(hub, monkeypatch, keep, seconds=3600, wake=False):
    """Run the loop over a stand-in for one round's work; the rounds it made."""
    rounds = []

    async def one():
        rounds.append(1)
        return keep(len(rounds))
    monkeypatch.setattr(hub.mod, "_keep_cameras", one)
    monkeypatch.setattr(hub.mod, "CAMERA_KEEP_S", seconds)
    monkeypatch.setattr(hub.mod, "_connected", {"calendars": [], "cameras": [{}]})

    async def run():
        task = asyncio.create_task(hub.mod.camera_keep_loop())
        await asyncio.sleep(0.05)
        if wake:
            hub.mod._camera_wake.set()
            await asyncio.sleep(0.05)
        task.cancel()
    hub.portal.call(run)
    return len(rounds)


def test_a_wake_does_not_wait_out_the_half_minute(hub, monkeypatch):
    assert _run_loop(hub, monkeypatch, lambda n: [], wake=True) == 2


def test_the_loop_outlives_a_fault_and_says_it_once(hub, monkeypatch, caplog):
    def keep(n):
        raise RuntimeError("bug")
    assert _run_loop(hub, monkeypatch, keep, seconds=0.01) > 1
    assert sum("handing them over failed" in r.getMessage() for r in caplog.records) == 1


def test_a_camera_the_server_will_not_take_is_warned_about(hub, monkeypatch, caplog):
    _run_loop(hub, monkeypatch, lambda n: ["hub_aaaaaaaaaaaa"])
    assert any("it would not take every camera" in r.getMessage() for r in caplog.records)


def test_the_hub_starts_the_loop_with_itself(hub, monkeypatch):
    started = []

    async def loop():
        started.append(1)
        await asyncio.sleep(3600)
    monkeypatch.setattr(hub.mod, "camera_keep_loop", loop)
    monkeypatch.setattr(hub.mod, "_sync_enabled", lambda: True)
    monkeypatch.setattr(hub.mod, "_backup_loop_enabled", lambda: False)
    with TestClient(hub.mod.app):
        pass
    assert started == [1]


# ---- the saved file and what reloads ----

GOOD_CAM = {"id": "hub_0123456789ab", "label": "A", "url": "rtsp://192.168.1.50/a#media=video", "hd": ""}


@pytest.mark.parametrize("cameras", [
    {}, [{**GOOD_CAM, "id": "porch"}], [{**GOOD_CAM, "id": "hub_porch"}], [{**GOOD_CAM, "url": None}],
    [{**GOOD_CAM, "hd": 1}], [{**GOOD_CAM, "label": None}]])
def test_a_camera_entry_that_is_not_ours_makes_the_file_broken(tmp_path, cameras):
    p = tmp_path / "c.json"
    p.write_text(json.dumps({"cameras": cameras}))
    with pytest.raises(cn.Broken):
        cn.load(str(p))


def test_extra_camera_fields_are_dropped(tmp_path):
    p = tmp_path / "c.json"
    p.write_text(json.dumps({"cameras": [{**GOOD_CAM, "typed": False, "stream_url": "x"}]}))
    assert cn.load(str(p))["cameras"] == [GOOD_CAM]


def test_a_calendar_change_does_not_reload_the_screens(hub):
    build = hub.mod.BUILD
    hub.mod._change_connections("calendars", lambda cals: cals.append(
        {"id": "ui-0123456789ab", "label": "A", "color": "#C39BEA", "url": "https://example.com/a.ics"}))
    assert hub.mod.BUILD == build


def test_settings_is_told_whether_there_is_a_camera_server(hub, monkeypatch):
    assert hub.get("/api/integrations").json()["camera_server"] is True
    monkeypatch.setattr(hub.mod, "_fetch_cfg", hub.mod.dataclasses.replace(hub.mod._fetch_cfg, go2rtc_base=""))
    assert hub.get("/api/integrations").json()["camera_server"] is False


def test_the_demo_lists_its_made_up_cameras_with_nothing_to_edit(hub, monkeypatch):
    monkeypatch.setattr(hub.mod, "DEMO", True)
    seen = hub.get("/api/integrations").json()
    assert seen["cameras"] == [{"name": k["label"]} for k in hub.mod.fdemo.demo_cameras()]
    assert seen["camera_server"] is True


# ---- the newer rules ----

def test_cameras_gone_from_the_file_are_taken_back_off_the_camera_server(hub, monkeypatch):
    _works(hub)
    _add(hub)
    with hub.mod._connections_lock:          # what healing a restored file does
        hub.mod._use_connections({"calendars": [], "cameras": []})
    _rounds(hub, monkeypatch)
    assert set(hub.cam.streams) == {"porch"}


def test_every_address_a_name_leads_to_is_knocked_on(monkeypatch):
    asked = []

    async def where(link):
        return ["first.example.com", "second.example.com"]

    class Door:
        def close(self):
            pass

    async def connect(host, port):
        asked.append(host)
        if host == "first.example.com":
            raise OSError("closed")
        return None, Door()
    monkeypatch.setattr(cs, "_where", where)
    monkeypatch.setattr(asyncio, "open_connection", connect)
    asyncio.run(cs._reach("rtsp://cam.example.com/a"))
    assert asked == ["first.example.com", "second.example.com"]


def test_a_sharper_link_on_another_machine_is_checked_before_it_is_used(hub):
    hub.cam.works = {cs.clean("rtsp://192.168.1.50/low"), cs.clean("rtsp://nobody.example.com/high")}
    r = hub.post(BASE + "/test", json={"link": "rtsp://192.168.1.50/low", "hd": "rtsp://nobody.example.com/high"}).json()
    assert (r["sharper"], r["sharper_failed"]) == (False, cs.NO_ANSWER)
