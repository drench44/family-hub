# Setting up config.json

Every key, then each source step by step. A new hub starts from
[`config.starter.json`](../config.starter.json), which is nearly empty and works as it
is. [`config.example.json`](../config.example.json) shows every key filled in, so copy
only the parts you have. Calendars and cameras don't need this file at all, since
Settings can add them.

## Every key

| Key | What it is |
|---|---|
| `port` | Hub port (default 8138) |
| `calendars` | Calendar sources, in display order (see below) |
| `calendar_window_days` / `calendar_past_days` | Sync window forward / back (400 / 45 in the example config). The month view can page anywhere, but only days inside this window are actually fetched. Outside it an empty day is marked "not synced" rather than shown as free. Raising it past 400 also needs `CAL_MAX_DAYS` in `app.py` raised, and the frontend's fixed fetch in `hub.js`. The reported window is additionally capped by what the last SUCCESSFUL sync actually covered, so an install that has never completed one, or whose source keeps failing, marks days as "not synced" even inside this configured window, rather than claiming days it never fetched. |
| `cameras` | go2rtc streams shown as tiles: `{"src","label"}` + optional `"hd"` (higher-res twin used full-screen) |
| `camera_page` | The phone/tablet **Cameras** tab as a 2×2 (row-major) live grid, same entry shape as `cameras`, but its own set and order, so the tab can show cameras the wall column doesn't. Omit to reuse `cameras`. |
| `panels` | Always-on dashboard embeds (see below) |
| `go2rtc_base` | Where the hub reaches go2rtc (`http://go2rtc:1984` in the compose stack; the `GO2RTC_FETCH_BASE` env var overrides it). Browsers never use it: they get the player through the hub. Omit if no cameras |
| `weather_base` | Base URL of a weather JSON feed for the native weather card (the card shows for a configured `weather` panel; empty base = "unavailable" note). See [Weather](#weather-from-weather-almanac) |
| `climate_base` | Base URL of a per-room climate JSON feed for the native climate card (shows for a configured `climate` panel; empty base = "unavailable" note). A room may carry `trend_f`, its change in degrees over the last hour; a number of 1 or more either way draws an arrow, and anything else draws none |
| `laundry` | Washer/dryer status via Home Assistant: `{"ha_base", "machines": [{"id","label","kind","status_entity","remaining_entity"}]}`. `kind` is `washer` or `dryer` (sets the drum tint), the entities are HA sensor ids (LG ThinQ's *Current status* enum + *Remaining time* timestamp, or equivalents). Optional per machine: `total_entity` (cycle length in minutes; LG *Total time*), `start_entity` (LG *Delayed start* timestamp) and `error_entity` (LG *Error* event). Each only adds detail; leave any out. The HA long-lived token comes from the `HA_TOKEN` env var, never this file. Omit to skip the card. |
| `presence` | Optional, for **Dim when nobody is home**: `{"ha_base", "people": ["person.x", ...]}`. Both keys are optional. With no `ha_base` it uses the laundry block's Home Assistant. With no `people` it reads `zone.home`, whose state is how many people are home; with a list, the wall dims only when every listed person reads as away. Uses the same `HA_TOKEN`. The switch shows wherever a Home Assistant is configured. |
| `fleet` | Fleet Console card and the 3D printer card (each with its own Settings switch): `{"base": "http://192.168.1.50:3000"}`, the base URL of a separate home-lab dashboard app exposing a compact `/api/rollup` status endpoint (host + 3D-printer status). Optional `"label"`. Omit to skip the card. Pair with a `"fleet"` entry in `panels` (below) to get the **⛶ Console** full-screen button. |
| `theme` | House default display theme, `{"mode","accent","columns","layout","idleReturn","season"}` (`mode`: light/soft/dark/grey/black/daynight, `accent`: green/cyan/violet/orchid/slate/amber, `columns`: none/wells/lines/spotlight/sheets/banners, `layout`: auto/desktop, `idleReturn`: on/off, `season`: on/off for seasonal looks). Applied on a fresh device with no saved override |

## Calendars: add one from Settings

The easy way, and nothing to edit. Open Settings, **Calendars and lists**, tap
**Add a calendar** and paste the calendar's link. The hub reads it first, says
what it found, and then you pick a name and a color. It is easiest on a phone,
where you can paste.

Where to find the link:

- **Google.** On a computer, open Google Calendar's settings, pick the calendar
  on the left and copy its **Secret address in iCal format**.
- **iPhone or iCloud.** Connect the account instead (below), or share one
  calendar as a **Public Calendar** and copy its link.
- **A school, a team, anything else.** Look for *Subscribe*, *Export* or *iCal*
  on its website.

A private link opens that calendar for anyone who has it, so the hub keeps it in
`data/connections.json` (readable only by the hub, and in the settings backup)
and never sends it back to a screen. With a parent PIN set, adding, changing and
removing ask for it. For safety a typed link has to start with `https://` or
`webcal://` and lead to a public website, never to something on your home
network. For a calendar on your own network, use the setup file as below.

Calendars in `config.json` keep working and come first. Settings shows them
without an Edit button.

## Calendars: Google, with a sign-in

This way also brings each event's own Google color, and needs a one-time setup
on a computer.


Each entry: `{"id": "you@gmail.com", "label": "You", "color": "#5BC9F0"}`.
The `id` is the calendar's ID from Google Calendar settings (your address for
your primary calendar). One-time auth, from any desktop:

1. In the [Google Cloud console](https://console.cloud.google.com): create a
   project → enable the **Google Calendar API** → configure the OAuth consent
   screen (External) → **publish the app to Production** (otherwise tokens
   expire every 7 days) → create an OAuth client of type **Desktop app** and
   download its JSON as `scripts/client_secret.json`.
2. `cd scripts && python3 google-auth.py` (needs
   `pip install google-auth-oauthlib`). Approve read-only access; it writes
   `token.json`.
3. Copy `token.json` into the box's `data/` directory. Done. The next 5-min
   sync picks it up. Your own sidebar colors and per-event colors carry over.

## Calendars: Apple / iCloud / any ICS feed, in the setup file

Add `"kind": "ics"` and a `"url"`. No auth needed:

```json
{ "id": "school", "label": "School", "color": "#C39BEA",
  "kind": "ics", "url": "webcal://p123-caldav.icloud.com/published/2/…" }
```

For iCloud: Calendar app → right-click a calendar → Sharing → **Public
Calendar**, copy the `webcal://` link. Works equally for school calendars,
sports team feeds, national holidays, or anything that publishes ICS.
Recurring events are fully expanded. A feed that goes dark keeps its
last-synced events on the wall instead of vanishing.

## iCloud with your own account

This shows private iCloud calendars and Reminders without publishing them.
Nothing goes in `config.json`; it is all on the wall or a phone.

1. Make an app-specific password at [account.apple.com](https://account.apple.com),
   under Sign-In and Security. Your normal Apple password will not work.
2. Open Settings, **Calendars and lists**, and connect with your Apple ID and that
   password.
3. Turn on the calendars and lists you want to see.
4. To use Reminders as the family to-do list, pick **iCloud Reminders** under
   **To-do list**.

The hub starts read-only. Turn on **Reminders can be checked off here** to send
changes back to iCloud. With that on, a person's chores can also be copied to a
Reminders list. Pick the list by editing the person under **People and chores**.

## Panels: embed any dashboard you already run

Each panel renders a live page at a fixed virtual viewport and scales it to
fit its slot, so a dashboard designed for a big screen reads perfectly in a
column. Optionally crop to just the part you want:

```json
{ "id": "weather", "label": "Weather", "url": "http://192.168.1.50:8137/",
  "vw": 1024, "vh": 600, "full": "fit" }
```

| Field | Meaning |
|---|---|
| `vw`, `vh` | The visible region's design size (px) |
| `page_w` | Lay the page out wider than the visible region (for cropping) |
| `crop_top`, `crop_left` | Pan the visible region to a specific card |
| `full` | Full-screen mode: `"native"` (default; embeds the page raw) or `"fit"` (scales a fixed `vw`×`vh` sheet to fill the screen, for kiosk-style pages) |
| `full_url` | Different URL for full-screen (defaults to `url`) |

## Weather, from Weather Almanac

The weather card reads a small file from
[Weather Almanac](https://github.com/gneitzke/weather-almanac), a free project that
runs on a Raspberry Pi or an Ubuntu PC. It is made for a WeatherFlow Tempest
station. If you don't have one, its setup can pick a public station near you.

1. Follow its [setup guide](https://github.com/gneitzke/weather-almanac/blob/main/design/almanac/kiosk/PI4-SETUP.md).
   If that computer has no screen, do the parts up to and including **Configure**,
   then its
   [headless steps](https://github.com/gneitzke/weather-almanac/blob/main/design/almanac/kiosk/README.md)
   in place of the rest.
2. From another computer, open `http://<its address>:8137/`. When you see the
   weather there, the hub can read it too. If you only see it on the machine
   itself, set `WFP_BIND=0.0.0.0` as its guide says.
3. Put its address in the hub's `config.json`, in both places:

   ```json
   "weather_base": "http://192.168.1.50:8137",
   "panels": [
     { "id": "weather", "label": "Weather", "url": "http://192.168.1.50:8137/",
       "vw": 1024, "vh": 600, "full": "fit" }
   ]
   ```

4. Run `docker compose restart web`.

The card shows the sky, the readings, the coming hours and five days. Tap its
title for the whole Almanac. It has no hourly chance of rain, so the chart has no
rain bars, and the chart starts at the current hour. Any other source works too if
it writes the same file. [What the card reads](weather-feed.md) lists every field.

## Cameras: add one from Settings

Open Settings, **Cameras**, tap **Add a camera** and pick what kind it is. The hub
shows you its picture before anything is saved.

| Camera | What to have ready |
|---|---|
| **UniFi Protect** | The camera's RTSPS link. In Protect, open the camera's settings and turn the stream on (newer versions keep it under *Share Livestream*). The Medium link suits the wall, and High is for full screen |
| **Reolink** | Its address and sign-in, with RTSP turned on under *Network, Advanced, Port Settings*. Not the battery ones |
| **Tapo** | Its address, and a *Camera Account* made in the Tapo app under *Advanced Settings*. Not the battery ones |
| **Amcrest, Dahua, Hikvision** | Its address and the sign-in its own web page uses |
| **Wyze** | Run the bundled bridge (below), pick **Another camera** and paste `rtsp://wyze-bridge:8554/<camera_name>` |
| **Anything else with an RTSP link** | Pick **Another camera** and paste the link |

Give the camera a fixed address in your router, or it can go gray when the router
hands out a new one.

The camera's password stays in `data/connections.json` (readable only by the hub,
and in the settings backup) and never goes back to a screen. With a parent PIN set,
adding, renaming and removing ask for it. Sound is never carried. The hub hands these
cameras to go2rtc, its camera server, and hands them over again whenever go2rtc
restarts, so `go2rtc.yaml` stays as it is.

It needs go2rtc running, which the quick start does. On an older setup, run
`cp go2rtc.yaml.example data/go2rtc.yaml` if you have no such file yet, then
`docker compose up -d go2rtc`. The live video comes from the address in `HUB_BIND`
(`.env`).

## Cameras: by hand

Camera tiles are live sub-second WebRTC streams via
[go2rtc](https://github.com/AlexxIT/go2rtc). Streams can also be written in its own
file, for anything Settings doesn't cover:

1. `cp go2rtc.yaml.example data/go2rtc.yaml` and add your streams.
   The example covers UniFi Protect (including the `rtspx://` fallback) and
   Wyze.
2. `docker compose up -d go2rtc`
3. Add each stream to `cameras` in config.json. These come first on the wall, and
   Settings shows them without an Edit button.

**go2rtc's API stays off your LAN.** It has no login, and it hands anyone who
asks every camera URL it knows (often a password or a per-camera token) and
lets them rewrite its config. So the compose file publishes only go2rtc's
WebRTC port (8555, video only) on the LAN. The hub serves the player itself at
`/go2rtc/` and passes the player's WebSocket through to go2rtc, for the
cameras you added and nothing else. `data/go2rtc.yaml`
is mounted read-only: edit it on the server and `docker compose restart
go2rtc`. To use go2rtc's own web page for debugging, it is on the server's
loopback: `ssh -L 1984:127.0.0.1:1984 <server>`, then open
`http://127.0.0.1:1984/` on your computer.

On phones and tablets the **Cameras** tab shows a 2×2 live grid instead of the
wall's stacked column. It defaults to your `cameras`; set `camera_page` to give
that grid its own set and order (top-left, top-right, bottom-left, bottom-right),
handy for surfacing a camera there that isn't on the wall.

**How a tile decides it is live.** Two signals: a snapshot check of each
camera on screen (every 30 seconds, with a few quick re-checks over the
first minute while a tile is offline or starting), and the tile's own
player, whose count of decoded video frames the wall reads through the
same-origin `/go2rtc/` page. A moving picture is live even if a snapshot is
slow, so a playing camera never blanks. A camera that answers but whose
player gave up, never started, or froze shows "connecting" instead of LIVE
and is reloaded after a short wait, with the wait doubling each time it
doesn't take (up to four minutes; after three tries it says "no video").
"Offline" usually means the camera itself isn't answering. If every camera
is offline at once, check the address you opened the hub by. A public-looking
name has to be listed in `HUB_HOSTS` in `.env`.

> **Slow first picture? Check the camera's keyframe interval.** An H.264
> viewer can only start decoding at a keyframe, and go2rtc passes streams
> through without transcoding, so every viewer that joins an
> already-running stream (the wall keeps tile streams running 24/7) waits
> up to one full keyframe interval showing black. UniFi Protect defaults
> every channel to a **5-second** interval (`idrInterval: 5`), which reads
> as "the cameras take forever to load." Protect's UI doesn't expose the
> setting, but its API does. Drop the interval to 1s on the channel your
> tile embeds (the Medium channel here, which is not the recording stream,
> so recorded footage and storage are untouched):
>
> ```bash
> # cookie login; the x-csrf-token RESPONSE header authorizes the PATCH
> curl -sk -c /tmp/uos -D /tmp/hdrs -H 'Content-Type: application/json' \
>   -d '{"username":"USER","password":"PASS"}' https://CONSOLE/api/auth/login
> CSRF=$(grep -i '^x-csrf-token:' /tmp/hdrs | tr -d '\r' | cut -d' ' -f2)
> # camera ids: GET https://CONSOLE/proxy/protect/api/cameras
> curl -sk -b /tmp/uos -X PATCH -H 'Content-Type: application/json' \
>   -H "X-CSRF-Token: $CSRF" \
>   -d '{"channels":[{"id":1,"idrInterval":1}]}' \
>   https://CONSOLE/proxy/protect/api/cameras/CAMERA_ID
> ```
>
> The camera applies it live (no reboot). Wyze firmware keyframes every 2s
> with no exposed setting to change it. That's the floor for Wyze tiles.

**Wyze** cams have no native RTSP. The bundled `wyze-bridge` service bridges
them: put your Wyze email/password/API-key in `data/wyze.env`
(`WYZE_EMAIL=…`, `WYZE_PASSWORD=…`, `API_ID=…`, `API_KEY=…`; get an API key at
developer-api-console.wyze.com), `docker compose up -d wyze-bridge`, find each
camera's slug in the bridge WebUI, and add it in Settings as
`rtsp://wyze-bridge:8554/<slug>` (or reference it from `go2rtc.yaml` as
`rtsp://wyze-bridge:8554/<slug>#media=video`; Settings adds that ending itself,
and it is what keeps the camera's sound off the hub). The
WebUI has no login, so it is published on the server's loopback only: from
your computer, `ssh -L 5050:127.0.0.1:5050 <server>` and open
`http://127.0.0.1:5050/`. Remove the service from the compose file if you don't need it.

> **Wyze Cam v3/v4 on recent firmware (the IOTC_ER_TIMEOUT problem):** Wyze's
> 2025 firmware (v4 4.52.9+) disabled the local TUTK P2P protocol, so the
> once-standard `mrlt8/wyze-bridge` can no longer connect to these cameras.
> Streams fail with `IOTC_ER_TIMEOUT` even though the Wyze app still plays
> them. The compose here uses the actively-maintained **IDisposable fork**,
> which auto-falls-back to Wyze's WebRTC backend (the path that still works),
> so these cameras stream again with no downgrade. Two gotchas: this fork
> slugs stream names with **underscores** (not the original's dashes), so copy
> the exact slug from the bridge WebUI; and WebRTC streams are **on-demand**
> (they connect when a viewer opens the tile). If one specific camera fails
> its WebRTC handshake while its neighbors work, it's usually that camera's
> cloud session. A full power-cycle (unplug 30s) or remove/re-add in the
> Wyze app clears it.

A camera that's offline shows an honest gray "offline" tile. The hub probes
each stream every 30s and never fakes a LIVE badge.

> **Blurry full-screen?** A camera full-screens the *same* stream its tile
> uses (there's no magic upscaler), so a tile-resolution stream stretched to
> fill the wall looks soft. Give the camera a distinct higher-res twin: add a
> second go2rtc stream (`porch_hd`, `wyze_hd`) pointing at the camera's main /
> 4K channel and reference it as `"hd"` in that camera's `config.json` entry.
> The tile stays on the light stream; full-screen cross-fades up to the twin
> once it's live. One ceiling to know: a **Wyze v4 on recent firmware** runs
> the bridge's WebRTC fallback, and Wyze's cloud WebRTC path is capped at SD.
> For those cameras the main stream is already the sharpest source, so a twin
> won't help. Older Wyze models and UniFi Protect cams expose a real full-res
> channel that does.
