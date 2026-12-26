"""Only the hub's own pages may change things (request_guard)."""
import importlib
import json
import logging

import pytest
from fastapi.testclient import TestClient
from starlette.datastructures import Headers

from family_hub import request_guard as rg

HUB = "192.168.1.50:8138"


@pytest.mark.parametrize("headers", [
    {},                                                            # curl, Home Assistant
    {"origin": f"http://{HUB}"},                                   # the wall and phones
    {"origin": "http://hub.local", "host": "hub.local"},
    {"origin": "http://HUB.local:80", "host": "hub.local"},
    {"origin": "https://hub.example.com", "host": "hub.example.com"},
    {"origin": "http://hub.example.com:9000", "host": "hub.example.com"},   # a proxy that drops the port
    {"origin": "https://hub.example.com", "x-forwarded-host": "hub.example.com"},
    {"origin": "https://hub.example.com", "x-forwarded-host": "inner.example, hub.example.com"},
    {"origin": "https://hub.example.com", "host": "hub.example.com:443"},
    {"origin": "http://[fd00::5]:8138", "host": "[fd00::5]:8138"},
    {"origin": "https://hub.example.com", "sec-fetch-site": "same-origin"},  # a proxy that rewrites Host
    {"sec-fetch-site": "none"},
])
def test_the_hubs_own_pages_and_scripts_pass(headers):
    assert rg.cross_site("POST", Headers({"host": HUB, **headers})) is None


@pytest.mark.parametrize("headers", [
    {"origin": "https://evil.example"},
    {"origin": "null"},                                            # a sandboxed frame
    {"origin": ""},
    {"origin": "http://192.168.1.50:9000"},                        # another app on the same box
    {"origin": "http://192.168.1.50"},
    {"origin": "http://192.168.1.50.evil.example:8138"},
    {"origin": "http://[bad"},
    {"origin": "https://evil.example", "x-forwarded-host": "hub.example.com"},
    {"origin": f"http://{HUB}", "sec-fetch-site": "cross-site"},
    {"origin": f"http://{HUB}", "sec-fetch-site": "same-site"},
])
@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE", "post"])
def test_any_other_page_is_refused(headers, method):
    assert rg.cross_site(method, Headers({"host": HUB, **headers}))


def test_a_listed_name_passes_behind_a_proxy_that_hides_it():
    env = {"HUB_HOSTS": "hub.example.com"}
    here = {"host": "127.0.0.1:8138"}
    assert rg.cross_site("POST", Headers({**here, "origin": "http://Hub.example.com"}), env) is None
    for origin in ("http://evil.example", "http://hub.example.com.evil.example", "http://[bad", "null", ""):
        assert rg.cross_site("POST", Headers({**here, "origin": origin}), env)
    # another app on the same name, on another port, is not the hub
    assert rg.cross_site("POST", Headers({**here, "origin": "http://hub.example.com:9000"}), env)
    assert rg.cross_site("POST", Headers({"host": "hub.example.com:8138", "origin": "http://hub.example.com"}), env)
    ported = {"HUB_HOSTS": "hub.example.com:9000"}
    assert rg.cross_site("POST", Headers({**here, "origin": "http://hub.example.com:9000"}), ported) is None
    assert rg.cross_site("POST", Headers({**here, "origin": "http://hub.example.com"}), ported)
    # a browser that says outright it is another site is still believed
    assert rg.cross_site("POST", Headers({**here, "origin": "https://hub.example.com",
                                          "sec-fetch-site": "cross-site"}), env)


def test_reading_is_never_refused():
    for method in ("GET", "HEAD", "OPTIONS"):
        assert rg.cross_site(method, Headers({"host": HUB, "origin": "https://evil.example"})) is None


@pytest.mark.parametrize("host, ok", [
    (HUB, True), ("[fd00::5]:8138", True), ("localhost:8138", True), ("familyhub", True),
    ("hub.local:8138", True), ("hub.home.arpa", True), ("hub.internal", True), ("hub.localhost", True), ("hub.home", True), ("Hub.LAN.", True), ("box.tail1.ts.net", True),
    ("hub.example.com", False), ("evil.example:8138", False), ("local.evil.example", False),
    ("notlocal", True), ("evil-local.example", False), ("", False), (None, False), ("[bad", False),
])
def test_which_names_are_the_hubs_own(host, ok):
    assert rg.known_host(host, {}) is ok


def test_another_name_can_be_listed():
    env = {"HUB_HOSTS": "hub.example.com, Second.example.com:8443"}
    assert rg.known_host("hub.example.com:443", env)
    assert rg.known_host("second.example.com", env)
    assert not rg.known_host("third.example.com", env)
    assert not rg.known_host("", {"HUB_HOSTS": " , "})


def test_a_refusal_is_logged_once_and_the_memory_stays_small(caplog, monkeypatch):
    monkeypatch.setattr(rg, "_logged", {})
    with caplog.at_level(logging.WARNING, logger="family_hub.guard"):
        rg.warn("/api/x", "why")
        rg.warn("/api/x", "why")
        assert len(caplog.records) == 1
        for i in range(200):
            rg.warn(f"/api/{i}", "why")
    assert len(rg._logged) <= rg._LOG_MAX


@pytest.fixture
def client(tmp_path, monkeypatch):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({"calendars": []}))
    monkeypatch.setenv("DB_PATH", str(tmp_path / "hub.db"))
    monkeypatch.setenv("CALDAV_CREDS_PATH", str(tmp_path / "caldav.json"))
    monkeypatch.setenv("DISABLE_SYNC", "1")
    monkeypatch.setenv("CONFIG_PATH", str(cfg))
    monkeypatch.delenv("HUB_HOSTS", raising=False)
    import family_hub.app as appmod
    importlib.reload(appmod)
    with TestClient(appmod.app) as c:
        yield c


def test_the_guard_stands_in_front_of_every_route_that_changes_something(client):
    """Walk the app's own routes, so a new one can never be left out."""
    evil = {"origin": "https://evil.example"}
    walked = 0
    for route in client.app.routes:
        for method in getattr(route, "methods", None) or ():
            if method in rg.SAFE_METHODS:
                continue
            path = route.path.replace("{", "").replace("}", "")
            r = client.request(method, path, headers=evil)
            assert r.status_code == 403 and "HUB_HOSTS" in r.json()["detail"], (method, path)
            walked += 1
    assert walked > 40
    assert client.get("/api/hub", headers=evil).status_code == 200


def test_nothing_was_changed_by_a_refused_request(client):
    body = {"name": "Ana", "color": "#5BC9F0"}
    assert client.post("/api/admin/people", json=body, headers={"origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/hub").json()["people"] == []
    assert client.post("/api/admin/people", json=body, headers={"origin": "http://testserver"}).status_code == 200
    assert client.post("/api/admin/people", json={**body, "name": "Bo"}).status_code == 200


def test_a_password_is_only_taken_on_a_name_of_the_hubs_own(client, tmp_path, monkeypatch):
    """DNS rebinding: a page's own name pointed at the hub looks same-origin."""
    path, body = "/api/integrations/icloud_caldav/credentials", {"user": "ana@example.com", "app_password": "x"}
    rebound = {"host": "evil.example:8138", "origin": "http://evil.example:8138"}
    r = client.post(path, json=body, headers=rebound)
    assert r.status_code == 403 and "HUB_HOSTS" in r.json()["detail"]
    assert not (tmp_path / "caldav.json").exists()
    monkeypatch.setenv("HUB_HOSTS", "evil.example")
    assert client.post(path, json=body, headers=rebound).status_code == 200
    assert (tmp_path / "caldav.json").exists()


@pytest.mark.parametrize("path, body", [
    ("/api/rewards/pin", {"pin": "1234"}),
    ("/api/backups/password", {"password": "correct horse battery"}),
])
def test_a_rebound_page_cannot_set_the_pin_or_the_backup_password(client, path, body):
    rebound = {"host": "evil.example:8138", "origin": "http://evil.example:8138"}
    r = client.post(path, json=body, headers=rebound)
    assert r.status_code == 403 and "HUB_HOSTS" in r.json()["detail"]
    assert client.get("/api/rewards").json()["pin_set"] is False
    assert client.get("/api/backups").json()["password_set"] is False


@pytest.mark.parametrize("method, path", [
    ("DELETE", "/api/rewards/pin"), ("POST", "/api/backups/adopt"),
    ("DELETE", "/api/integrations/icloud_caldav/credentials"),
])
def test_a_rebound_page_cannot_undo_them_either(client, method, path):
    r = client.request(method, path, headers={"host": "evil.example", "origin": "http://evil.example"})
    assert r.status_code == 403 and "home network" in r.json()["detail"]


def test_signing_out_of_icloud_takes_its_login_off_the_backup_list(client):
    import family_hub.app as appmod
    path, body = "/api/integrations/icloud_caldav/credentials", {"user": "ana@example.com", "app_password": "x"}
    assert "caldav.json" in appmod._backup_sources()      # so a lost one is noticed
    assert client.post(path, json=body).status_code == 200
    assert "caldav.json" in appmod._backup_sources()
    assert client.delete(path).status_code == 200
    assert "caldav.json" not in appmod._backup_sources()
    client.post(path, json=body)
    assert "caldav.json" in appmod._backup_sources()


def test_the_backup_saves_every_settings_file_from_where_the_hub_uses_it(client, tmp_path):
    import family_hub.app as appmod
    from family_hub import backups
    src = appmod._backup_sources()
    assert set(src) == set(backups.SETTINGS_FILES)
    assert src["go2rtc.yaml"] == str(tmp_path / "go2rtc.yaml")      # data/, beside the database
    client.post("/api/integrations/icloud_caldav/credentials", json={"user": "ana@example.com", "app_password": "x"})
    with open(src["caldav.json"], encoding="utf-8") as f:
        assert "ana@example.com" in f.read()
