"""The picture tool (art/make_gallery.py) and the art it reads.

The geometry is what made the first previews look wrong: a tall page squeezed
into a wide screen. These pin the rules that fixed it."""
import datetime
import importlib.util
import io
import json
import pathlib
import re
from types import SimpleNamespace

import pytest
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
ART = ROOT / "art"
spec = importlib.util.spec_from_file_location("make_gallery", ART / "make_gallery.py")
mg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mg)

QUAD = [[1000, 400], [2100, 400], [2100, 1060], [1000, 1060]]   # 1100 x 660, like the kitchen screens


def test_the_page_is_captured_at_the_screens_shape_so_it_is_never_stretched():
    w, h = mg.viewport_for(QUAD, 1920)
    assert w == 1920
    assert abs(w / h - 1100 / 660) < 0.002


def test_the_perspective_maps_each_screen_corner_to_the_shots_corner():
    src = [(0, 0), (1920, 0), (1920, 1152), (0, 1152)]
    a, b, c, d, e, f, g, h = mg.perspective_coeffs(QUAD, src)
    for (x, y), (u, v) in zip(QUAD, src):
        den = g * x + h * y + 1
        assert abs((a * x + b * y + c) / den - u) < 1e-6
        assert abs((d * x + e * y + f) / den - v) < 1e-6


def test_corners_in_a_line_are_refused_not_turned_into_garbage():
    flat = [[0, 0], [10, 0], [20, 0], [30, 0]]
    with pytest.raises(ValueError):
        mg.perspective_coeffs(flat, [(0, 0), (1, 0), (1, 1), (0, 1)])


def test_the_zoom_box_is_16_9_inside_the_scene_with_the_screen_at_the_asked_share():
    l, t, r, b = mg.zoom_box((3072, 1728), QUAD, 0.5)
    assert 0 <= l < r <= 3072 and 0 <= t < b <= 1728
    assert abs((r - l) / (b - t) - 16 / 9) < 0.01
    assert abs(1100 / (r - l) - 0.5) < 0.01
    assert l <= 1000 and r >= 2100 and t <= 400 and b >= 1060


def test_the_zoom_box_never_leaves_the_scene_for_a_screen_near_the_edge():
    near = [[20, 30], [1120, 30], [1120, 690], [20, 690]]
    l, t, r, b = mg.zoom_box((3072, 1728), near, 0.5)
    assert l == 0 and t == 0 and r <= 3072 and b <= 1728


def test_the_shot_lands_inside_the_screen_and_nowhere_else():
    scene = Image.new("RGB", (3072, 1728), (200, 200, 200))
    shot = Image.new("RGB", (1920, 1152), (255, 0, 0))
    out = mg.paste_on_screen(scene, shot, QUAD)
    assert out.getpixel((1550, 730)) == (255, 0, 0)
    assert out.getpixel((900, 730)) == (200, 200, 200)
    assert out.getpixel((1550, 1200)) == (200, 200, 200)


def test_glow_brightens_the_screen_only():
    scene = Image.new("RGB", (3072, 1728), (200, 200, 200))
    shot = Image.new("RGB", (1920, 1152), (40, 50, 60))
    out = mg.paste_on_screen(scene, shot, QUAD, glow=1.5)
    assert out.getpixel((1550, 730)) == (60, 75, 90)
    assert out.getpixel((900, 730)) == (200, 200, 200)


def test_a_sheet_lays_shots_in_a_grid_with_even_gaps():
    a = Image.new("RGB", (100, 60), (255, 0, 0))
    b = Image.new("RGB", (100, 60), (0, 255, 0))
    out = mg.sheet([a, b, a, b], 2, 10)
    assert out.size == (2 * 100 + 3 * 10, 2 * 60 + 3 * 10)
    assert out.getpixel((15, 15)) == (255, 0, 0)
    assert out.getpixel((125, 15)) == (0, 255, 0)
    assert out.getpixel((5, 5)) == (16, 18, 22)
    with pytest.raises(ValueError):
        mg.sheet([a, Image.new("RGB", (50, 60))], 2, 10)


def test_the_seasons_sheet_shows_only_christmas_and_halloween_looks_the_hub_knows():
    # the owner: "Our seasonal one should really showcase the best, which is
    # Christmas and Halloween."
    cfg = json.loads((ART / "gallery.json").read_text())["seasons"]
    theme_js = (ROOT / "src/family_hub/web/static/theme.js").read_text()
    looks = [s["look"] for s in cfg["shots"]]
    assert {l.split("-")[0] for l in looks} == {"christmas", "halloween"}
    for s in cfg["shots"]:
        assert f'id: "{s["look"]}"' in theme_js and f'"{s["theme"]}"' in theme_js, s


def test_the_phone_frame_keeps_the_screenshot_and_has_clear_corners():
    shot = Image.new("RGB", (390, 844), (0, 128, 0))
    framed = mg.phone_frame(shot)
    assert framed.mode == "RGBA" and framed.width > 390 and framed.height > 844
    assert framed.getpixel((0, 0))[3] == 0
    assert framed.getpixel((framed.width // 2, framed.height // 2))[:3] == (0, 128, 0)


@pytest.mark.parametrize("utc_hour", range(24))
def test_screenshots_run_in_a_zone_where_it_is_daytime_now_so_the_night_dimming_never_shows(utc_hour):
    from zoneinfo import ZoneInfo
    hour = json.loads((ART / "gallery.json").read_text())["hour"]
    now = datetime.datetime(2026, 11, 27, utc_hour, 17, tzinfo=datetime.timezone.utc)
    zone = mg.daytime_zone(now, hour)
    local = now.astimezone(ZoneInfo(zone))   # a real zone name, or this raises
    assert local.hour == hour
    assert not (local.hour >= 22 or local.hour < 6)   # common.js nightClass


def test_the_look_script_sets_theme_and_pins_the_look_with_seasons_on():
    s = mg.prefs_script("dark", "halloween-moonrise")
    assert 'setItem("fh.theme", "dark")' in s
    assert 'setItem("fh.season", "on")' in s and 'setItem("fh.lookPin", "halloween-moonrise")' in s
    plain = mg.prefs_script("light", None)
    assert 'setItem("fh.season", "off")' in plain and "fh.lookPin" not in plain


def test_every_gallery_shot_names_a_scene_that_exists_and_a_look_the_hub_knows():
    cfg = json.loads((ART / "gallery.json").read_text())
    screens = json.loads((ART / "kitchen" / "screens.json").read_text())
    theme_js = (ROOT / "src/family_hub/web/static/theme.js").read_text()
    names = [s["name"] for s in cfg["shots"]] + [cfg["phone"]["name"]]
    assert len(names) == len(set(names))
    for s in cfg["shots"]:
        assert s["scene"] in screens, s
        assert (ART / "kitchen" / f"{s['scene']}.jpg").exists(), s
        assert f'"{s["theme"]}"' in theme_js, s
        if s["look"]:
            assert f'id: "{s["look"]}"' in theme_js, s


def test_each_scene_has_four_corners_inside_its_picture():
    screens = json.loads((ART / "kitchen" / "screens.json").read_text())
    for name, quad in screens.items():
        with Image.open(ART / "kitchen" / f"{name}.jpg") as im:
            W, H = im.size
        assert len(quad) == 4
        assert all(0 <= x < W and 0 <= y < H for x, y in quad), name


def test_every_kept_picture_has_a_recipe_that_can_remake_it():
    for f in sorted((ART / "recipes").glob("*.json")):
        doc = json.loads(f.read_text())
        assert doc["generator"]["width"] % 32 == 0 and doc["generator"]["height"] % 32 == 0
        assert doc["pictures"], f.name
        for p in doc["pictures"]:
            assert p["prompt"].strip() and isinstance(p["seed"], int) and p["output"], (f.name, p)
    kitchen = json.loads((ART / "recipes" / "kitchen-scenes.json").read_text())
    screens = json.loads((ART / "kitchen" / "screens.json").read_text())
    assert {p["output"] for p in kitchen["pictures"]} == set(screens)
    cams = json.loads((ART / "recipes" / "demo-cameras.json").read_text())
    for p in cams["pictures"]:
        assert (ROOT / "src/family_hub/web/static/demo-cams" / f"{p['output']}.webp").exists(), p["output"]


def test_the_looks_page_shows_every_gallery_picture_and_each_file_exists():
    page = (ROOT / "docs" / "looks.md").read_text()
    cfg = json.loads((ART / "gallery.json").read_text())
    for s in cfg["shots"]:
        assert f"gallery/{s['name']}-thumb.jpg" in page, s["name"]
        assert f"gallery/{s['name']}.jpg" in page, s["name"]
        assert (ROOT / "docs/gallery" / f"{s['name']}.jpg").exists(), s["name"]
        assert (ROOT / "docs/gallery" / f"{s['name']}-thumb.jpg").exists(), s["name"]


CFG = json.loads((ART / "gallery.json").read_text())
TILE = {"available": True, "temp": 74.8, "low": 59, "high": 81, "spark": [59.0, 70.0, 74.8, 81.0], "spark_now": 2,
        "conditions": "Clear & sunny", "feels": 78, "feels_desc": "Warm", "humidity": 57, "dew_point": 58.5,
        "forecast": [{"day": "Mon", "hi": 81, "lo": 59, "cond": "Clear & sunny"}, {"day": "Tue", "hi": 84, "lo": 62, "cond": "Partly cloudy"}]}


def test_every_picture_has_a_day_that_fits_its_look():
    # "State fair" at 81 degrees sat on the Christmas picture
    for s in CFG["shots"] + CFG["seasons"]["shots"] + [CFG["far"]]:
        assert s.get("day", "everyday") in CFG["days"], s
        if s["look"]:
            assert s["day"] == s["look"].split("-")[0], s
            assert f'id: "{s["look"]}"' in (ROOT / "src/family_hub/web/static/theme.js").read_text(), s
    assert set(CFG["lead"]["shots"]) <= {s["name"] for s in CFG["shots"]}


def test_a_day_moves_dates_by_whole_days_and_leaves_clock_times():
    today = datetime.date(2026, 12, 22)
    assert mg.day_offset({"date": "2026-10-29"}, today) == -54
    text = '{"date": "2026-12-22", "at": "2026-12-22T14:30:00", "done": "2026-12-22T22:31:17.03+00:00", "end": "2027-01-05", "tel": "2026-12-2299"}'
    assert mg.shift_days(text, -54) == ('{"date": "2026-10-29", "at": "2026-10-29T14:30:00", "done": "2026-10-29T22:31:17.03+00:00", '
                                        '"end": "2026-11-12", "tel": "2026-12-2299"}')


@pytest.mark.parametrize("name", sorted(CFG["days"]))
def test_each_days_events_and_weather_have_the_shape_the_page_reads(name):
    day = CFG["days"][name]
    date = datetime.date.fromisoformat(day["date"])
    evs = mg.day_events(day, date, {"id": "x", "color": "#fff", "title": "old", "start_ts": "", "end_ts": "", "all_day": 0})
    assert len(evs) == len(day["events"]) and len({e["id"] for e in evs}) == len(evs)
    assert evs == sorted(evs, key=lambda e: e["start_ts"])
    for e in evs:
        assert e["color"] == "#fff" and e["title"] != "old"
        assert e["start_ts"] < e["end_ts"] and ("T" in e["start_ts"]) == (not e["all_day"]), e
    w = mg.day_weather(day, date, TILE)
    assert w["low"] <= w["temp"] <= w["high"] and w["spark"][2] == w["temp"]
    assert w["low"] == min(w["spark"]) and w["high"] == max(w["spark"])
    assert w["forecast"][0]["hi"] == w["high"] and w["forecast"][0]["day"] == date.strftime("%a")
    assert w["dew_point"] < w["temp"]
    assert w["forecast"][1]["day"] == (date + datetime.timedelta(days=1)).strftime("%a")
    if day.get("weather"):
        assert w["forecast"][0]["cond"] == w["conditions"] == day["weather"]["conditions"]
        assert w["feels_desc"] in ("Cold", "Cool")
    # the demo's own weather is a warm day, so only the warm days may lean on it
    assert (not day.get("weather")) == (name in ("everyday", "summer", "july"))
    if not day.get("weather"):
        assert w["dew_point"] == TILE["dew_point"] and w["high"] > 75
    else:
        assert w["high"] < (70 if name == "spring" else 60) and w["dew_point"] < 50


def test_the_demos_rain_chances_reach_the_pictures_on_the_pictures_own_date():
    # the forecast is rebuilt here, and once lost its chance of rain on the README
    tile = importlib.import_module("family_hub.demo").demo_weather()
    date = datetime.date(2026, 6, 16)
    w = mg.day_weather({}, date, tile, days=-3)
    assert [f["pp"] for f in w["forecast"]] == [f["pp"] for f in tile["forecast"]]
    assert max(f["pp"] for f in w["forecast"]) >= 60
    assert w["rain"] == [[t - 3 * 86400, pct] for t, pct in tile["rain"]] and w["rain"]
    dry = mg.day_weather(CFG["days"]["christmas"], date, tile, days=-3)
    assert dry["rain"] == [] and all(f["pp"] < 20 for f in dry["forecast"])


def test_the_lead_picture_holds_each_kitchen_and_loops_back_to_the_first():
    pics = [Image.new("RGB", (4, 4), c) for c in ((0, 0, 0), (120, 0, 0))]
    frames, ms = mg.lead_frames(pics, 3000, 90, 2)
    assert ms == [3000, 90, 90, 3000, 90, 90]
    reds = [f.getpixel((0, 0))[0] for f in frames]
    assert reds == pytest.approx([0, 40, 80, 120, 80, 40], abs=1)   # PIL rounds down


def test_the_lead_picture_moves_and_the_readme_shows_a_still_one_to_those_who_ask():
    with Image.open(ROOT / "docs/kitchen.webp") as im:
        assert im.n_frames == len(CFG["lead"]["shots"]) * (1 + CFG["lead"]["fade_steps"])
    assert (ROOT / "docs/kitchen.webp").stat().st_size < 5_000_000
    readme = (ROOT / "README.md").read_text()
    if not readme.startswith("# family-hub\n"):
        pytest.skip("not the engine's README (a staged deploy tree)")
    still = f'<source media="(prefers-reduced-motion: reduce)" srcset="docs/gallery/{CFG["lead"]["shots"][0]}.jpg">'
    assert still in readme and '<img src="docs/kitchen.webp"' in readme


def test_an_event_starts_and_ends_when_it_says():
    day = {"events": [[2, "Trip", 3], [1, "Lesson", "11:30", "12:15"]]}
    a, b = mg.day_events(day, datetime.date(2026, 12, 30), {"id": "x"})
    assert (a["title"], a["start_ts"], a["end_ts"], a["all_day"]) == ("Lesson", "2026-12-31T11:30:00", "2026-12-31T12:15:00", 0)
    assert (b["title"], b["start_ts"], b["end_ts"], b["all_day"]) == ("Trip", "2027-01-01", "2027-01-04", 1)


class Page:
    """Enough of a Playwright context to run set_day's replies."""
    def __init__(self):
        self.script, self.reply, self.on_event = "", None, {}

    def add_init_script(self, s):
        self.script += s

    def route(self, _pattern, reply):
        self.reply = reply

    def on(self, event, f):
        self.on_event[event] = f

    def ask(self, path, body, status=200):
        """What the page gets back for `path`: its JSON, or None when refused."""
        got = {}

        class Route:
            request = type("Q", (), {"url": f"http://127.0.0.1:1{path}?x=1"})

            def abort(self):
                got["body"] = "null"

            def fetch(self):
                return type("R", (), {"ok": status < 400, "status": status, "text": lambda s: json.dumps(body)})()

            def fulfill(self, response, body=None):
                got["body"] = body or response.text()
        self.reply(Route())
        self.on_event["response"](SimpleNamespace(status=status, url=path))
        return json.loads(got["body"])


def test_the_page_is_fed_the_day_and_a_shot_with_anything_missing_is_refused():
    demo = importlib.import_module("family_hub.demo")
    app = (ROOT / "src/family_hub/app.py").read_text()
    day, today = CFG["days"]["christmas"], datetime.datetime.now(datetime.timezone.utc).date()
    page = Page()
    check = mg.set_day(page, day, "Etc/GMT")
    off = (datetime.date(2026, 12, 22) - today).days
    assert f"o = {off * 86400000};" in page.script and "D.now() + o" in page.script
    with pytest.raises(SystemExit, match="never asked for"):
        check()
    hub = page.ask("/api/hub", {"date": today.isoformat(), "calendar": {"events": [{"id": "a", "title": "State fair"}]}})
    assert hub["date"] == "2026-12-22" and "Christmas Day" in [e["title"] for e in hub["calendar"]["events"]]
    assert "State fair" not in [e["title"] for e in hub["calendar"]["events"]]
    assert page.ask("/api/tiles/weather", demo.demo_weather())["temp"] == day["weather"]["temp"]
    rooms = {r["name"]: r["temp_f"] for r in page.ask("/api/tiles/climate", demo.demo_climate())["rooms"]}
    assert rooms["Garage"] == day["rooms"]["Garage"] and rooms["Upstairs"] == 75.0
    assert page.ask("/api/laundry/stream", {}) is None
    check()
    for path in ("/api/hub", "/api/tiles/weather", "/api/tiles/climate", "/api/laundry/stream"):
        assert f'"{path}"' in app, path
    page.ask("/api/tiles/laundry", {}, status=500)
    with pytest.raises(SystemExit, match="500"):
        check()


def test_every_room_a_day_names_is_a_demo_room():
    rooms = {r["name"] for r in importlib.import_module("family_hub.demo").demo_climate()["rooms"]}
    for name, day in CFG["days"].items():
        assert set(day.get("rooms", {})) <= rooms, name


def test_the_lead_picture_is_saved_moving(tmp_path):
    for n, c in (("a", (0, 0, 0)), ("b", (200, 0, 0))):
        Image.new("RGB", (64, 36), c).save(tmp_path / f"{n}.jpg")
    out = tmp_path / "k.webp"
    mg.save_lead({"shots": ["a", "b"], "width": 32, "hold_ms": 500, "fade_ms": 50, "fade_steps": 2, "quality": 70}, tmp_path, out)
    with Image.open(out) as im:
        assert im.size == (32, 18) and im.n_frames == 6 and im.info["loop"] == 0


def test_a_misspelled_picture_name_is_refused(monkeypatch):
    monkeypatch.setattr("sys.argv", ["make_gallery.py", "--only", "chrismas"])
    with pytest.raises(SystemExit, match="chrismas"):
        mg.main()


def test_the_look_is_not_set_on_the_blank_tab_where_storage_throws():
    # a new tab runs the script on about:blank first; the error there refused every picture
    s = mg.prefs_script("dark", None)
    assert s.startswith('if (location.protocol !== "about:") {') and s.endswith("}")
    assert s.index("about:") < s.index("localStorage.clear()") < s.index("localStorage.setItem")


@pytest.mark.parametrize("event, what", [
    ("response", SimpleNamespace(status=404, url="http://h/static/seasons/fall.webp")),
    ("requestfailed", SimpleNamespace(failure="net::ERR", url="http://h/static/demo-cams/driveway.webp")),
    ("weberror", SimpleNamespace(error="boom")),
    ("console", SimpleNamespace(type="error", text="card failed", location={"url": "http://h/static/hub.js"})),
])
def test_anything_that_fails_on_the_page_is_noted(event, what):
    page = Page()
    bad = mg.watch(page)
    page.on_event[event](what)
    assert len(bad) == 1


def test_what_is_meant_to_happen_is_not_noted():
    page = Page()
    bad = mg.watch(page)
    stream = "http://h/api/laundry/stream"
    page.on_event["response"](SimpleNamespace(status=200, url="http://h/"))
    page.on_event["requestfailed"](SimpleNamespace(failure="net::ERR_FAILED", url=stream))
    page.on_event["console"](SimpleNamespace(type="error", text="Failed to load resource", location={"url": stream}))
    page.on_event["console"](SimpleNamespace(type="warning", text="hm", location={}))
    assert bad == []


def test_a_shot_is_kept_only_when_the_check_passes_and_the_page_still_shows_it():
    png = io.BytesIO()
    Image.new("RGB", (4, 3)).save(png, "PNG")
    order = []
    ctx = SimpleNamespace(close=lambda: order.append("close"))

    def page(up):
        return SimpleNamespace(screenshot=lambda: order.append("shot") or png.getvalue(), evaluate=lambda js: up)
    assert mg.shoot(ctx, page(True), lambda: order.append("check")).size == (4, 3)
    assert order == ["shot", "check", "close"]
    with pytest.raises(SystemExit):
        mg.shoot(ctx, page(False), lambda: None)

    def fails():
        raise SystemExit("bad")
    with pytest.raises(SystemExit, match="bad"):
        mg.shoot(ctx, page(True), fails)


def test_cards_left_off_the_main_picture_are_hidden_and_a_renamed_one_stops_it():
    styles = []
    page = SimpleNamespace(locator=lambda sel: SimpleNamespace(count=lambda: int(sel == "#printer-slot")),
                           add_style_tag=lambda content: styles.append(content))
    mg.hide_cards(page, ["printer-slot"])
    assert styles == ["#printer-slot { display: none !important; }"]
    with pytest.raises(SystemExit, match="old-name"):
        mg.hide_cards(page, ["old-name"])


def test_the_cards_left_off_are_ones_the_hub_draws():
    hub_js = (ROOT / "src/family_hub/web/static/hub.js").read_text()
    assert CFG["hub"]["leave_off"]
    for card in CFG["hub"]["leave_off"]:
        assert f'id="{card}"' in hub_js, card


def test_every_capture_goes_through_the_check():
    src = (ART / "make_gallery.py").read_text()
    assert src.count(".screenshot(") == 1
    bodies = re.findall(r"^def (capture\w*)\(.*?(?=^def )", src, re.M | re.S)
    assert len(bodies) == 6
    for name in bodies:
        body = re.search(rf"^def {name}\(.*?(?=^def )", src, re.M | re.S).group(0)
        assert "return shoot(ctx, page, check" in body, name
        assert "check = set_day(" in body or "bad = watch(ctx)" in body, name


def test_the_moving_picture_is_redone_with_a_kitchen_it_is_made_of():
    assert mg.picked(["christmas"], CFG) == ["christmas", "lead"]
    assert mg.picked(["far", "pages"], CFG) == ["far", "pages"]
    assert mg.picked(None, CFG) == []


@pytest.mark.parametrize("size", [(400, 100), (100, 400), (320, 180)])
def test_a_camera_still_is_cut_not_squeezed(tmp_path, size):
    spec = importlib.util.spec_from_file_location("finish_cameras", ART / "finish_cameras.py")
    fc = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fc)
    im = Image.new("RGB", size, (0, 0, 0))
    cx, cy = size[0] // 2, size[1] // 2
    im.paste((255, 255, 255), (cx - 10, cy - 10, cx + 10, cy + 10))   # a square stays a square
    im.save(tmp_path / "a.png")
    fc.finish(tmp_path / "a.png", tmp_path / "a.webp")
    with Image.open(tmp_path / "a.webp") as out:
        assert out.size == (1280, 720)
        l, t, r, b = out.convert("L").point(lambda v: 255 * (v > 128)).getbbox()
    assert abs((r - l) - (b - t)) <= 12
