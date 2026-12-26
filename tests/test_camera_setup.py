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
    assert why(brand="", link="rtsp://192.168.1.50/porch") == cs.SAME_NAME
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
        rec.getMessage() for rec in caplog.records if rec.name.startswith("family_hub"))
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


def test_a_damaged_entry_is_never_written_over(hub):
    path = hub.tmp / "connections.json"
    text = json.dumps({"cameras": [{"id": "../x", "label": "A", "url": "rtsp://a", "hd": ""}]})
    path.write_text(text)
    _works(hub)
    r = _add(hub)
    assert r.status_code == 503 and r.json()["detail"] == cn.BROKEN
    assert path.read_text() == text


def test_the_example_file_works_untouched():
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    live = [ln for ln in (root / "go2rtc.yaml.example").read_text().splitlines() if ln.strip() and not ln.strip().startswith("#")]
    assert "streams:" in live and not any("YOUR" in ln or "PASTE" in ln for ln in live)
    assert any("${HUB_BIND:127.0.0.1}:8555" in ln for ln in live)
    assert "- HUB_BIND=${HUB_BIND:-}" in (root / "docker-compose.yml").read_text()
