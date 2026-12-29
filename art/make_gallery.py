"""Rebuild the README pictures from the demo.

    python3 art/make_gallery.py            (or --only dark phone, to redo some)

Run it from a Python that has the app's requirements plus Playwright with
Chromium (pip install playwright; python -m playwright install chromium). It
starts the demo itself on 127.0.0.1:8141 (--port to change) and stops it after.

It writes, all from the same demo:
  docs/kitchen.webp                the moving picture at the top of the README, one kitchen after another
  docs/hub.png                     the wall on an ordinary day, straight on: the README's picture to read
  docs/phone.png                   the phone home screen in a phone frame
  docs/seasons.jpg                 the seasonal-looks sheet (Christmas and Halloween)
  docs/streak.jpg                  the 100-day streak celebration, wall and phone
  docs/year.jpg                    the year in review, wall and phone
  docs/settings.jpg                the Settings page, wall and phone
  docs/far.jpg                     the far view on the wall
  docs/pages.jpg                   the chores and to-do pages opened full screen, each in a holiday look
  docs/gallery/<name>.jpg          each shot of art/gallery.json on its kitchen screen
  docs/gallery/<name>-thumb.jpg    the small copy docs/looks.md shows

Rules it keeps (art/README.md has the why): the page is captured at exactly
the screen's shape, so it is never stretched; the picture is cropped around
the screen so the screen fills `zoom` of its width.
"""
import argparse
import datetime
import io
import json
import math
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
ART = ROOT / "art"
DOCS = ROOT / "docs"


# ---- geometry (pure, tested in tests/test_art_gallery.py) ----

def screen_size(quad):
    """Mean width and height of a screen given as TL, TR, BR, BL corners."""
    w = (quad[1][0] - quad[0][0] + quad[2][0] - quad[3][0]) / 2
    h = (quad[3][1] - quad[0][1] + quad[2][1] - quad[1][1]) / 2
    return w, h


def viewport_for(quad, page_width):
    """The browser size whose shape matches the screen, page_width wide."""
    w, h = screen_size(quad)
    return page_width, round(page_width * h / w)


def solve(a, b):
    """Solve a x = b for a small square system (Gaussian elimination with partial pivoting)."""
    n = len(b)
    m = [list(map(float, row)) + [float(v)] for row, v in zip(a, b)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(m[r][c]))
        if abs(m[p][c]) < 1e-12:
            raise ValueError("the four corners do not make a usable screen (three in a line?)")
        m[c], m[p] = m[p], m[c]
        for r in range(n):
            if r != c:
                f = m[r][c] / m[c][c]
                m[r] = [x - f * y for x, y in zip(m[r], m[c])]
    return [m[i][n] / m[i][i] for i in range(n)]


def perspective_coeffs(dst, src):
    """PIL PERSPECTIVE coefficients mapping output points dst onto input points src."""
    m = []
    for (x, y), (u, v) in zip(dst, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    return solve(m, [c for p in src for c in p])


def zoom_box(size, quad, fill):
    """A 16:9 crop box around the screen in which the screen is `fill` of the width."""
    W, H = size
    xs = [p[0] for p in quad]
    ys = [p[1] for p in quad]
    cw = min(W, (max(xs) - min(xs)) / fill)
    ch = min(H, cw * 9 / 16)
    cw = ch * 16 / 9
    cx = (min(xs) + max(xs)) / 2
    cy = (min(ys) + max(ys)) / 2 + ch * 0.06   # a little more room below: the counter, the shelf
    left = min(max(0, cx - cw / 2), W - cw)
    top = min(max(0, cy - ch / 2), H - ch)
    return round(left), round(top), round(left + cw), round(top + ch)


def paste_on_screen(scene, shot, quad, glow=1.0):
    """Warp `shot` onto the screen corners of `scene` (both PIL images).
    `glow` brightens the shot: a lit screen reads brighter than the room in a
    photo, and the dark themes looked murky pasted in as-is (the owner: "those
    look kind of dark")."""
    if glow != 1.0:
        shot = ImageEnhance.Brightness(shot).enhance(glow)
    W, H = scene.size
    w, h = shot.size
    warped = shot.transform((W, H), Image.PERSPECTIVE,
                            perspective_coeffs(quad, [(0, 0), (w, 0), (w, h), (0, h)]), Image.BICUBIC)
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon([tuple(p) for p in quad], fill=255)
    out = scene.copy()
    out.paste(warped, (0, 0), mask.filter(ImageFilter.GaussianBlur(0.8)))
    return out


def phone_frame(shot):
    """The phone screenshot inside a plain black phone body, on a transparent background."""
    w, h = shot.size
    pad = round(w * 0.045)
    r_out, r_in = round(w * 0.14), round(w * 0.1)
    body = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    ImageDraw.Draw(body).rounded_rectangle((0, 0, body.width - 1, body.height - 1), r_out, fill=(18, 18, 20, 255))
    inner = Image.new("L", shot.size, 0)
    ImageDraw.Draw(inner).rounded_rectangle((0, 0, w - 1, h - 1), r_in, fill=255)
    body.paste(shot.convert("RGB"), (pad, pad), inner)
    return body


def sheet(images, cols, gap, bg=(16, 18, 22)):
    """Lay same-size images out in a grid, `gap` px apart (and around)."""
    w, h = images[0].size
    rows = -(-len(images) // cols)
    out = Image.new("RGB", (cols * w + (cols + 1) * gap, rows * h + (rows + 1) * gap), bg)
    for i, im in enumerate(images):
        if im.size != (w, h):
            raise ValueError("every image on a sheet must be the same size")
        out.paste(im, (gap + (i % cols) * (w + gap), gap + (i // cols) * (h + gap)))
    return out


# ---- the day in the picture (pure, tested in tests/test_art_gallery.py) ----

def shift_days(text, days):
    """Every date in a JSON reply moved by whole days. Clock times stay."""
    return re.sub(r'\b\d{4}-\d\d-\d\d(?="|T)',
                  lambda m: (datetime.date.fromisoformat(m[0]) + datetime.timedelta(days=days)).isoformat(), text)


def day_offset(day, today):
    """Whole days from today to the picture's date."""
    return (datetime.date.fromisoformat(day["date"]) - today).days


def day_events(day, date, like):
    """The day's events, each shaped like the demo event `like`."""
    out = []
    for i, (off, title, *when) in enumerate(day["events"]):
        d = date + datetime.timedelta(days=off)
        timed = len(when) == 2
        out.append({**like, "id": f"day-{i}", "title": title, "all_day": 0 if timed else 1,
                    "start_ts": f"{d}T{when[0]}:00" if timed else d.isoformat(),
                    "end_ts": f"{d}T{when[1]}:00" if timed else (d + datetime.timedelta(days=when[0])).isoformat()})
    return sorted(out, key=lambda e: e["start_ts"])


def day_weather(day, date, tile, days=0):
    """The demo's weather tile with the day's numbers, its curve and its week. The
    hourly rain chances are times, so they move by the same `days` as the page."""
    want = day.get("weather", {})
    out = {**tile, **want}
    lo, hi, lo0, hi0 = out["low"], out["high"], tile["low"], tile["high"]

    def fit(v):
        return lo + (v - lo0) * (hi - lo) / (hi0 - lo0)
    out["spark"] = [round(fit(v), 1) for v in tile["spark"]]
    out["spark"][tile["spark_now"]] = out["temp"]
    out["forecast"] = [{"day": (date + datetime.timedelta(days=i)).strftime("%a"),
                        "hi": round(fit(f["hi"])), "lo": round(fit(f["lo"])),
                        "cond": (want["conditions"] if i % 2 == 0 else "Cloudy") if want else f["cond"],
                        # a day of its own has no rain in it, so only the demo's own week keeps its chances
                        "pp": 10 if want else f.get("pp")}
                       for i, f in enumerate(tile["forecast"])]
    out["rain"] = [] if want else [[t + days * 86400, pct] for t, pct in tile.get("rain", [])]
    if want:
        # dew point from temperature and humidity (Magnus), so the card agrees with itself
        t = (out["temp"] - 32) / 1.8
        g = math.log(out["humidity"] / 100) + 17.62 * t / (243.12 + t)
        out["dew_point"] = round(243.12 * g / (17.62 - g) * 1.8 + 32, 1)
        out["feels_desc"] = "Cold" if out["feels"] < 40 else "Cool"
    return out


def lead_frames(pics, hold_ms, fade_ms, steps):
    """Each picture held, then faded into the next, around in a loop: (frames, ms each)."""
    frames, ms = [], []
    for i, pic in enumerate(pics):
        frames.append(pic)
        ms.append(hold_ms)
        for k in range(1, steps + 1):
            frames.append(Image.blend(pic, pics[(i + 1) % len(pics)], k / (steps + 1)))
            ms.append(fade_ms)
    return frames, ms


# ---- capture ----

def prefs_script(theme, look):
    """Page script that sets this device's look before the hub paints (theme.js reads these keys)."""
    # the demo's 100-day streak would cover the page with its celebration: say it was seen
    items = {"fh.theme": theme, "fh.season": "on" if look else "off",
             "fh.moments": json.dumps([f"b{i}" for i in range(1, 10)])}
    if look:
        items["fh.lookPin"] = look
    sets = "".join(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)});" for k, v in items.items())
    # a new tab runs this on about:blank first, where storage throws
    return f'if (location.protocol !== "about:") {{ localStorage.clear(); {sets} }}'


def daytime_zone(now_utc, hour):
    """A fixed time zone in which it is about `hour` o'clock now, as an IANA
    name. The hub dims itself from 22:00 to 06:00 local time (body.is-night),
    so a screenshot taken in the evening came out gray. Pinning the browser's
    clock instead broke every relative time (a washer "553 min" from done), so
    the demo server and the browser both run in this zone: real instants, a
    daytime local hour, and one shared date."""
    off = (hour - now_utc.hour) % 24
    if off > 14:
        off -= 24
    if off == 0:
        return "Etc/GMT"
    return f"Etc/GMT{'-' if off > 0 else '+'}{abs(off)}"   # the Etc/GMT signs are inverted by design


def watch(ctx):
    """Everything that goes wrong on this context's pages from here on, as a
    list that fills up: a reply that failed or never came (a photo and a camera
    still too), an error on the page, and one the hub caught and only logged
    (a card that could not be drawn)."""
    bad = []

    def ours(url):
        return not url.split("?")[0].endswith("/api/laundry/stream")   # set_day stops that one on purpose

    ctx.on("response", lambda r: bad.append(f"{r.status} {r.url}") if r.status >= 400 else None)
    ctx.on("requestfailed", lambda r: bad.append(f"{r.failure} {r.url}") if ours(r.url) else None)
    ctx.on("weberror", lambda e: bad.append(str(e.error)))
    ctx.on("console", lambda m: bad.append(m.text) if m.type == "error" and ours(m.location.get("url", "")) else None)
    return bad


def shoot(ctx, page, check, showing="true"):
    """The picture, or a stop: `check` runs after it, so nothing slips in
    between, and `showing` is what the page must still say is up."""
    png = page.screenshot()
    check()
    if not page.evaluate(showing):
        raise SystemExit(f"this picture would be wrong: not showing {showing}")
    ctx.close()
    return Image.open(io.BytesIO(png)).convert("RGB")


def set_day(ctx, day, zone):
    """Make every page of this context believe it is `day`: the browser's date,
    every date the demo sends, and a calendar, weather and unheated rooms that
    fit. The app is not touched, and the clock still runs, so the washer's
    minutes stay right. (A state fair at 81 degrees sat on the Christmas picture.)
    Returns a check to run before keeping a shot: it stops the script if anything
    failed (`watch`), or if the calendar, weather or rooms never came through here."""
    seen, bad = set(), watch(ctx)
    today = datetime.datetime.now(ZoneInfo(zone)).date()
    days = day_offset(day, today)
    date = today + datetime.timedelta(days=days)
    ctx.add_init_script("(() => { const D = Date, o = %d; window.Date = class extends D {"
                        " constructor(...a) { if (a.length) super(...a); else super(D.now() + o); }"
                        " static now() { return D.now() + o; } }; })();" % (days * 86400000))

    def reply(route):
        path = route.request.url.split("?")[0]
        if path.endswith("/api/laundry/stream"):
            return route.abort()   # it would push today's real date over the page
        r = route.fetch()
        if not r.ok:
            return route.fulfill(response=r)   # watch() sees it
        text = shift_days(r.text(), days)
        if path.endswith("/api/hub"):
            seen.add("hub")
            hub = json.loads(text)
            hub["calendar"]["events"] = day_events(day, date, hub["calendar"]["events"][0])
            text = json.dumps(hub)
        elif path.endswith("/api/tiles/weather"):
            seen.add("tiles/weather")
            text = json.dumps(day_weather(day, date, json.loads(text), days))
        elif path.endswith("/api/tiles/climate"):
            seen.add("tiles/climate")
            tile = json.loads(text)
            for room in tile["rooms"]:
                room["temp_f"] = day.get("rooms", {}).get(room["name"], room["temp_f"])
            text = json.dumps(tile)
        route.fulfill(response=r, body=text)
    ctx.route("**/api/**", reply)

    def check():
        missing = {"hub", "tiles/weather", "tiles/climate"} - seen
        if bad or missing:
            raise SystemExit(f"this picture would be wrong: failed {bad}, never asked for {sorted(missing)}")
    return check


def capture_streak(browser, url, width, height, zone, day, scale=1):
    """The demo's 100-day celebration, caught with its fireworks up. A fresh
    device has not seen it, so it opens by itself."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=scale,
                              timezone_id=zone)
    check = set_day(ctx, day, zone)
    page = ctx.new_page()
    page.goto(url)
    page.wait_for_selector("#streak-moment.landed", timeout=20000)
    page.wait_for_timeout(2600)
    return shoot(ctx, page, check)


def capture_year(browser, url, width, height, zone, turns, scale=1):
    """The year in review, `turns` pages in, at rest (reduced motion). It sums up
    a whole year, so it keeps today's date and set_day is not used."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=scale,
                              timezone_id=zone, reduced_motion="reduce")
    bad = watch(ctx)
    ctx.add_init_script(prefs_script("dark", None))
    page = ctx.new_page()
    page.goto(url)
    page.locator("[data-year-open]:visible").click()
    page.wait_for_selector("#year-review:not(.hidden)", timeout=20000)
    for _ in range(turns):
        page.click("#yr-next")
    page.wait_for_load_state("networkidle")

    def check():
        if bad:
            raise SystemExit(f"this picture would be wrong: failed {bad}")
    return shoot(ctx, page, check, "!document.getElementById('year-review').classList.contains('hidden')")


def capture_settings(browser, url, width, height, zone, group, day, scale=1, theme="dark", look=None):
    """The Settings page on one group, or on its list when group is None."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=scale,
                              timezone_id=zone)
    check = set_day(ctx, day, zone)
    ctx.add_init_script(prefs_script(theme, look))
    page = ctx.new_page()
    page.goto(url)
    page.wait_for_selector(".person-card", timeout=20000)
    page.wait_for_timeout(1500)   # the season's lights are on before Look takes its live picture
    page.click("#wall-gear")
    page.wait_for_selector(".st")
    if group:
        page.click(f'[data-st-go="{group}"]:visible')
    if group == "look":   # with the season's photos open under the live picture
        page.evaluate("document.querySelector('[data-st-looks]').click()")
    page.wait_for_timeout(1500)
    return shoot(ctx, page, check)


def capture_page(browser, url, width, height, zone, name, theme, look, day):
    """One of the hub's own pages (chores, calendar, todos) opened full screen."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, timezone_id=zone)
    check = set_day(ctx, day, zone)
    ctx.add_init_script(prefs_script(theme, look))
    page = ctx.new_page()
    page.goto(url)
    page.wait_for_selector(".person-card", timeout=20000)
    page.wait_for_timeout(1500)
    page.evaluate("(n) => openOverlay(n)", name)
    page.wait_for_timeout(2500)
    return shoot(ctx, page, check, "document.getElementById('overlay').classList.contains('open')"
                 f" && document.documentElement.getAttribute('data-look') === {json.dumps(look)}")


def capture_far(browser, url, zone, theme, look, day):
    """The far view, as the wall looks two minutes after the last touch."""
    ctx = browser.new_context(viewport={"width": 1920, "height": 1080}, timezone_id=zone)
    check = set_day(ctx, day, zone)
    ctx.add_init_script(prefs_script(theme, look))
    page = ctx.new_page()
    page.goto(url)
    page.wait_for_selector(".person-card", timeout=20000)
    page.wait_for_timeout(1500)
    page.evaluate("setFarView('on'); farEnter()")
    page.wait_for_timeout(1500)
    return shoot(ctx, page, check, "document.body.classList.contains('far')")


def side_by_side(shots, conf, out):
    shots = [s.resize((round(s.width * conf["height"] / s.height), conf["height"]), Image.LANCZOS)
             for s in shots]
    pic = Image.new("RGB", (sum(s.width for s in shots) + conf["gap"], conf["height"]), (255, 255, 255))
    pic.paste(shots[0], (0, 0))
    pic.paste(shots[1], (shots[0].width + conf["gap"], 0))
    pic.save(DOCS / out, quality=86)
    print(f"docs/{out}")


def hide_cards(page, ids):
    """Leave these cards off the picture. An id the page lacks stops the
    script: the card was renamed, and would show up in the picture."""
    for card in ids:
        if not page.locator(f"#{card}").count():
            raise SystemExit(f"no card has the id {card!r}, so it can't be left off")
        page.add_style_tag(content=f"#{card} {{ display: none !important; }}")


def capture(browser, url, width, height, theme, look, zone, day, scale=1, leave_off=()):
    """The home page. `leave_off` names cards most homes won't have, by id."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=scale,
                              timezone_id=zone)
    check = set_day(ctx, day, zone)
    ctx.add_init_script(prefs_script(theme, look))
    page = ctx.new_page()
    page.goto(url, wait_until="networkidle")
    page.wait_for_selector(".person-card", timeout=20000)
    # the demo offers the year in review all year; these pictures are an ordinary day
    page.add_style_tag(content=".yr-pill, .yr-row { display: none !important; }")
    hide_cards(page, leave_off)
    page.wait_for_timeout(2500)   # cards, camera stills and the look's picture settle
    if look:
        got = page.evaluate("document.documentElement.getAttribute('data-look')")
        if got != look:
            raise SystemExit(f"the page shows look {got!r}, not {look!r}: is the look id right?")
    if page.evaluate("document.body.classList.contains('is-night')"):
        raise SystemExit(f"the hub is in its night dimming in {zone}: check gallery.json hour")
    return shoot(ctx, page, check)


def serve_demo(port, zone):
    """Start the demo on 127.0.0.1:port in `zone`, wait until it answers, return the process.
    A port that already answers is refused: the shots would come from that
    other server, in its own time zone."""
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2)
        raise SystemExit(f"something already answers on port {port}; stop it or pass --port")
    except OSError:
        pass
    tmp = tempfile.mkdtemp(prefix="fh-gallery-")
    env = {**os.environ, "DEMO": "1", "DISABLE_SYNC": "1", "DB_PATH": f"{tmp}/demo.db",
           "CONFIG_PATH": str(ROOT / "config.demo.json"), "PYTHONPATH": str(ROOT / "src"), "TZ": zone}
    with open(f"{tmp}/demo.log", "w") as log:
        proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "family_hub.app:app", "--host", "127.0.0.1",
                                 "--port", str(port)], cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    try:
        for _ in range(60):
            if proc.poll() is not None:
                raise SystemExit(f"the demo stopped at start; see {tmp}/demo.log")
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2)
                return proc
            except OSError:
                time.sleep(0.5)
        raise SystemExit(f"the demo did not answer in 30 s; see {tmp}/demo.log")
    except BaseException:   # includes Ctrl-C while waiting: never leave the demo running
        stop_demo(proc)
        raise


def stop_demo(proc):
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


def save_shot(pic, gal, name, cfg):
    big = pic.resize((cfg["out_width"], round(cfg["out_width"] * pic.height / pic.width)), Image.LANCZOS)
    big.save(gal / f"{name}.jpg", quality=86)
    big.resize((cfg["thumb_width"], round(cfg["thumb_width"] * big.height / big.width)),
               Image.LANCZOS).save(gal / f"{name}-thumb.jpg", quality=85)


def save_lead(conf, gal, out):
    pics = []
    for n in conf["shots"]:
        im = Image.open(gal / f"{n}.jpg").convert("RGB")
        pics.append(im.resize((conf["width"], round(conf["width"] * 9 / 16)), Image.LANCZOS))
    frames, ms = lead_frames(pics, conf["hold_ms"], conf["fade_ms"], conf["fade_steps"])
    frames[0].save(out, save_all=True, append_images=frames[1:], duration=ms, loop=0,
                   quality=conf["quality"], method=6)


def picked(only, cfg):
    """The names to redo. A name nothing is called stops the script, and the
    moving picture is redone with any kitchen it is made of."""
    only = list(only or [])
    unknown = set(only) - {"lead", "hub", "seasons", "streak", "year", "settings", "far", "pages", cfg["phone"]["name"],
                           *(s["name"] for s in cfg["shots"])}
    if unknown:
        raise SystemExit(f"no picture is called {', '.join(sorted(unknown))}")
    return only + ["lead"] if set(only) & set(cfg["lead"]["shots"]) else only


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8141, help="port for the demo this script starts")
    ap.add_argument("--only", nargs="*", help="shot names to redo: lead, hub, phone, streak, year, settings, far, pages or a gallery.json name")
    a = ap.parse_args()
    cfg = json.loads((ART / "gallery.json").read_text())
    screens = json.loads((ART / "kitchen" / "screens.json").read_text())
    gal = DOCS / "gallery"
    gal.mkdir(exist_ok=True)
    days = cfg["days"]
    a.only = picked(a.only, cfg)
    want = (lambda n: not a.only or n in a.only)
    zone = daytime_zone(datetime.datetime.now(datetime.timezone.utc), cfg["hour"])
    url = f"http://127.0.0.1:{a.port}/"
    from playwright.sync_api import sync_playwright   # before the demo starts, so a missing install leaves nothing running
    demo = serve_demo(a.port, zone)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            if want("hub"):
                hc = cfg["hub"]
                capture(browser, url, *hc["wall"], hc["theme"], None, zone, days["everyday"],
                        leave_off=hc["leave_off"]).save(DOCS / "hub.png", optimize=True)
                print("docs/hub.png")
            se = cfg["seasons"]
            if want("seasons"):
                pw, ph_ = se["page"]
                shots = [capture(browser, url, pw, ph_, s["theme"], s["look"], zone, days[s["day"]])
                         for s in se["shots"]]
                pic = sheet(shots, se["cols"], se["gap"])
                pic.resize((se["out_width"], round(se["out_width"] * pic.height / pic.width)),
                           Image.LANCZOS).save(DOCS / "seasons.jpg", quality=84)
                print("docs/seasons.jpg")
            if want("streak"):
                st = cfg["streak"]
                shots = [capture_streak(browser, url, *st["wall"], zone, days["everyday"]),
                         capture_streak(browser, url, *st["phone"], zone, days["everyday"], scale=2)]
                side_by_side(shots, st, "streak.jpg")
            if want("year"):
                yc = cfg["year"]
                side_by_side([capture_year(browser, url, *yc["wall"], zone, 2),
                              capture_year(browser, url, *yc["phone"], zone, 0, scale=2)], yc, "year.jpg")
            if want("settings"):
                sc = cfg["settings"]
                side_by_side([capture_settings(browser, url, *sc["wall"], zone, sc["group"], days["everyday"],
                                               theme=sc["theme"], look=sc["look"]),
                              capture_settings(browser, url, *sc["phone"], zone, None, days["everyday"],
                                               scale=2, theme=sc["theme"], look=sc["look"])], sc, "settings.jpg")
            if want("far"):
                fc = cfg["far"]
                capture_far(browser, url, zone, fc["theme"], fc["look"], days[fc["day"]]).save(DOCS / "far.jpg", quality=86, optimize=True)
                print("docs/far.jpg")
            if want("pages"):
                pc = cfg["pages"]
                pic = sheet([capture_page(browser, url, *pc["page"], zone, s["page"], s["theme"], s["look"], days[s["day"]])
                             for s in pc["shots"]], pc["cols"], pc["gap"])
                pic.resize((pc["out_width"], round(pc["out_width"] * pic.height / pic.width)),
                           Image.LANCZOS).save(DOCS / "pages.jpg", quality=86)
                print("docs/pages.jpg")
            ph = cfg["phone"]
            if want(ph["name"]):
                shot = capture(browser, url, ph["width"], ph["height"], ph["theme"], ph["look"], zone,
                               days["everyday"], scale=ph["scale"])
                phone_frame(shot).save(DOCS / "phone.png")
                print("docs/phone.png")
            for s in cfg["shots"]:
                if not want(s["name"]):
                    continue
                quad = screens[s["scene"]]
                vw, vh = viewport_for(quad, cfg["page_width"])
                shot = capture(browser, url, vw, vh, s["theme"], s["look"], zone, days[s.get("day", "everyday")])
                scene = Image.open(ART / "kitchen" / f"{s['scene']}.jpg").convert("RGB")
                save_shot(paste_on_screen(scene, shot, quad, s.get("glow", cfg["glow"])).crop(zoom_box(scene.size, quad, cfg["zoom"])),
                          gal, s["name"], cfg)
                print(f"docs/gallery/{s['name']}.jpg")
            browser.close()
    finally:
        stop_demo(demo)
    if want("lead"):   # made from the kitchens above, so it comes last
        save_lead(cfg["lead"], gal, DOCS / "kitchen.webp")
        print("docs/kitchen.webp")


if __name__ == "__main__":
    main()
