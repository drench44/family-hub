# family-hub

**One screen in the kitchen that answers "what's today?", "whose turn is it?" and "is the laundry done?"**

family-hub turns a cheap touchscreen into your family's wall display. Everyone's
calendars, chores, to-dos, cameras, weather and laundry sit on one page, and the
same page works on every phone in the house. It is free, it runs on your own
computer, and there is no account, no subscription and no tracking.

[![CI](https://github.com/drench44/family-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/drench44/family-hub/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/drench44/family-hub?sort=semver)](https://github.com/drench44/family-hub/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<p align="center"><a href="docs/gallery/dark.jpg"><img src="docs/gallery/dark.jpg" alt="family-hub on a kitchen all-in-one: chores, calendar, cameras, weather and laundry" width="100%"></a></p>

<p align="center">
<a href="docs/gallery/dark.jpg"><img src="docs/gallery/dark-thumb.jpg" alt="Blue theme" width="11%"></a>
<a href="docs/gallery/light.jpg"><img src="docs/gallery/light-thumb.jpg" alt="Light theme" width="11%"></a>
<a href="docs/gallery/christmas.jpg"><img src="docs/gallery/christmas-thumb.jpg" alt="Christmas look" width="11%"></a>
<a href="docs/gallery/newyear.jpg"><img src="docs/gallery/newyear-thumb.jpg" alt="New Year's look" width="11%"></a>
<a href="docs/gallery/winter.jpg"><img src="docs/gallery/winter-thumb.jpg" alt="Winter look" width="11%"></a>
<a href="docs/gallery/halloween.jpg"><img src="docs/gallery/halloween-thumb.jpg" alt="Halloween look" width="11%"></a>
<a href="docs/gallery/thanksgiving.jpg"><img src="docs/gallery/thanksgiving-thumb.jpg" alt="Thanksgiving look" width="11%"></a>
<a href="docs/phone.png"><img src="docs/gallery/phone-thumb.jpg" alt="On a phone" width="11%"></a>
<br><sub><b>Blue</b> · <b>Light</b> · <b>Christmas</b> · <b>New Year's</b> · <b>Winter</b> · <b>Halloween</b> · <b>Thanksgiving</b> · <b>Phone</b>. Tap one to see it full size.</sub>
</p>

**[Try it with a sample family](#try-the-demo)** · **[Set it up](#quick-start)** · **[Put it on a wall](#put-it-on-a-wall)** · **[Everything it does](#everything-it-does)**

## What it changes at home

| At home | With the hub |
|---|---|
| "What's going on this week?" | Google, Apple and school calendars together, each in its own color |
| "Whose turn is it?" | Chores rotate by themselves, and the card shows whose week it is |
| "I already did it!" | One tap checks it off, on the wall or on a phone, and everyone sees it |
| "Do I get paid for this?" | Optional chore money, with a wallet per child and a bonus for long streaks |
| "Did anyone move the wash?" | The laundry card counts down, then waits in amber until the load is moved |
| "Who's at the door?" | Live cameras on the wall and on phones, picture only, never sound |
| "We're away next week" | Tap Trip. Chores pause, and nobody loses a streak |

![The 100-day streak celebration on the wall and on a phone](docs/streak.jpg)

In December the hub looks back with a **year in review**, a few pages to tap
through together with everyone's own numbers.

![Year in review pages on the wall and on a phone](docs/year.jpg)

## Make it yours

- **Show only what you use.** Every card has its own switch. Start with just
  chores and a calendar, and add the rest whenever you like.
- **Pick the look.** Five themes, four accent colors and 57 seasonal looks,
  from falling leaves to northern lights. Each screen keeps its own.
- **Set your own rules.** Choose what a chore pays, how long a streak earns a
  bonus and how big it is, who earns money, and when the screen dims at night.
- **Use what you already have.** Google Calendar, iCloud, any calendar link,
  Home Assistant, UniFi and Wyze cameras, and your own dashboards.
- **Change it from the couch.** People, chores and settings are all edited on
  the wall or a phone. No app to install.

![The Settings page: a switch for every card on the wall, and the list of groups on a phone](docs/settings.jpg)

![Seasonal looks: Christmas (Santa and the Moon, Snow Globe) and Halloween (Lantern Night, Haunted Pines)](docs/seasons.jpg)

## Is it a good fit?

**Yes, if** you have a computer that stays on and can run Docker, and a screen
with a web browser. Our wall is a used all-in-one PC that cost $150.

**Good to know first.** Your chores and cameras stay in your house, and
the hub only talks out to the calendars and services you connect.
There is no login, so anyone on your home network can use it, and it should
never be opened to the internet. Calendars and cameras are connected by editing
a settings file, so somebody at home should be comfortable with that.

## Try the demo

Want to see the whole wall before wiring up anything? Run it with `DEMO=1` and
it comes up as a fully populated sample: a fake family (Ava, Milo, Ruby) with
chores, streaks, a week strip and the chore wallet (demo parent PIN
`1234`), a shared to-do list, a few calendar events,
canned weather and per-room climate cards, and placeholder camera tiles. No
config, no calendars, no cameras, no feeds needed. Nothing reaches the network.

Needs Python 3.12 and the runtime dependencies (a virtualenv is tidiest):

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

DEMO=1 DB_PATH="$(mktemp -d)/demo.db" CONFIG_PATH=config.demo.json \
  PYTHONPATH=src DISABLE_SYNC=1 \
  python3 -m uvicorn family_hub.app:app --port 8139
```

Then open `http://localhost:8139/`. Everything is fake sample data seeded on
first launch, so it's safe to poke at. (`docker compose` users can pass the
same `DEMO=1` in the `web` service's environment.)

## Quick start

```bash
git clone https://github.com/drench44/family-hub.git && cd family-hub
cp config.example.json config.json     # edit: your calendars/cameras/panels
cp .env.example .env                   # edit: your server's LAN IP + timezone
mkdir -p data && chmod 700 data
docker compose up -d --build web       # just the hub; cameras come later
curl -s http://<your-server>:8138/health   # {"status":"ok"}
```

Open the wall at `http://<your-server>:8138/`, open **All chores**, tap **Edit chores**,
and add your people and chores. The wall comes alive. Everything below is
optional and independent, so add the pieces you have.

> The frontend is **baked into the image**: after changing anything under
> `src/family_hub/web/static`, `docker compose build web`. A bare restart
> keeps the old files.

## Put it on a wall

Any always-on browser works. Two setups are written up:

- **A used all-in-one touchscreen PC (what we run).** One box, with the
  screen, touch, speakers and power built in, and nothing to wire up. Ours is
  a used HP All-in-One 24 (23.8", 1920×1080, 10-point touch, Intel i3,
  16 GB), bought for $150. A used all-in-one is often cheaper than a
  Raspberry Pi plus a touchscreen, and faster. See
  **[docs/all-in-one-wall.md](docs/all-in-one-wall.md)** for what to look for
  and the setup tips we learned the hard way (sleep, overnight dimming,
  full screen at login, power-on after an outage).
- **A Raspberry Pi kiosk.** It boots straight into the dashboard, full screen,
  with no browser chrome or cursor, and never sleeps. See
  **[docs/raspberry-pi-kiosk.md](docs/raspberry-pi-kiosk.md)**, with
  copy-paste files in [`docs/kiosk/`](docs/kiosk/).

**Typing on the wall.** A wall has no keyboard, so tapping a text field pops up
a built-in on-screen keyboard (letters, symbols, and emoji). It's for the wall
only (phones and laptops keep their own keyboard), so open the hub on the wall
once with **`?kiosk=1`** to turn it on (the setting is then remembered;
`?kiosk=0` clears it). The same setting hides the mouse pointer after a finger tap
and brings it back when someone uses a mouse. See
**[docs/on-screen-keyboard.md](docs/on-screen-keyboard.md)**.

## Everything it does
<details>
<summary><b>Wall (1920×1080)</b>: one page, five themes, four accent colors</summary>

chores | calendar + to-dos | cameras | weather +
laundry + climate + fleet + 3D printer, all in one card system. **Five display modes** (light, soft, blue,
grey, black) **with a pick-your-accent color** (cyan, violet, amber, or green)
and an optional subtle column
separation, set from the wall itself or any phone and remembered per device.

</details>

<details>
<summary><b>Seasonal looks</b>: 57 looks from fall leaves to northern lights</summary>

tap the gear, open **Look** and pick **Follow the calendar**: a real photograph fills the screen and the dashboard floats
on it as frosted glass in your theme's colors, leaves fall at two depths
(over the cards and softly behind them), and a matching accent and a small
mark sit beside the wordmark. Fall (Sep 1 to
Nov 30) offers **Aspen Grove** (the default), **Misty Road**, **Maple
Sky**, **Golden Light**, **Aspen Sky**, **Autumn Road**, and paintings by
Cropsey, Inness and Monet, and **Halloween** takes October with **Lantern Night** (the
default), **Witching Hour**, **Haunted Pines**, **Moonrise** and **Bare
Branches**. Bats cross the sky, a spider lets itself down on its thread,
another lives on the glass, and webs hang in the corners. **Thanksgiving**
takes November with **Pumpkin Patch** (the default), **Golden Hour**,
**Cranberry Bog**, **Cranberry Harvest**, **Corn Shocks**, **Vine Rows** and **Hudson Autumn**: leaves fall in
each photo's colors and a skein of birds crosses the sky now and then.
**Christmas** runs to December 26 with twenty looks, from festive scenes like
**Santa and the Moon** (the default), North Pole, Christmas Morning, a
gingerbread house and a snow globe to quiet cabins and firesides: windows
and string lights twinkle and snow drifts past. **New Year's** (Dec 27 to
Jan 2) lights fireworks over a **Mountain Village** (the default), a harbor,
a castle, a city and more, eight looks in all, with gold lights under the
top bar, glitter on the cards and foil confetti drifting down. **Winter**
(Jan 3 to the end of February) keeps the falling snow and frosted cards and
puts the lights away, with **Moonlit Forest** (the default), Northern Lights,
Blue Dusk, Cozy Cabin, Frozen Falls, Starry Ice, Birch Lane and Sunrise Peaks.
Each look is picked per device in Settings, under **Look**, from live
preview tiles, and none is locked to its dates: **Follow the calendar**
changes them with the season, while **Keep one look** holds a favorite all year. Each of the five themes keeps its own glass: Light and
Soft show the photo bright and airy, Blue, Gray and Black at dusk. Nothing
moves at night or for reduced motion, and the art (public domain, CC0,
CC-BY and MIT) ships inside the app.
Adding a season or holiday follows [`docs/seasonal-looks.md`](docs/seasonal-looks.md).

</details>

<details>
<summary><b>Dimming</b>: dims at night, and when nobody is home</summary>

every screen dims from 10pm to 6am, and Settings, under
**Dimming**, changes the hours (a window can cross midnight or sit
inside one day) or turns the time-of-day dim off. It is one setting for the
house, so every wall and phone follows it. With Home Assistant connected, the
**Dim when nobody is home** switch (off until you turn it on) also dims the
wall while the house is empty: the hub asks Home Assistant once a minute
(`zone.home`, or the people you list) and dims after two nobody-home
answers in a row. A Home Assistant that is still starting (people read
unknown), no answer, or a wall that can't reach the hub all leave it bright,
and Settings says why. Phones never dim for an empty house.
Whatever night stills or hides, an empty house does too.

</details>

<details>
<summary><b>Phone / tablet (≤1000px)</b>: the same page, with tabs along the bottom</summary>

the same page reflows to bottom tabs:
Chores / To-Dos / Calendar / Cameras / Weather / Laundry. On iPhone, open the
hub in **Safari** and use Share → **Add to Home Screen** for a full-screen
app with no browser toolbar (and no browser quirks); a normal browser tab
also self-heals the occasional stuck-height reload on its own.

</details>

<details>
<summary><b>Calendar</b>: everyone's calendars, by day, week and month</summary>

next-5-days home feed that scrolls in its own box on the wall (a button names the days
still below, and it returns to today by itself), full-screen month grid + week agenda +
day drill-in, tap-any-event detail cards, your own Google sidebar colors,
multi-day events drawn as one bar across their span (Google-style), ended
events struck through. The wall's **↻** button pulls the calendars right
away (it waits up to 10 seconds) and then reloads the page, so a change made
a minute ago shows without waiting for the 5-minute sync.

</details>

<details>
<summary><b>Chores</b>: a card per person, turns that rotate, streaks</summary>

per-person cards in each person's color, streaks (🔥), a 7-day
week strip, deterministic rotations (a new person each time, or one person
for the whole week and the next person next week), every-other-week and
every-few-days schedules, one-time chores due on a single date, a
browsable day history, an away/pause mode so a trip never breaks a streak,
and a one-shot confetti celebration when someone clears their day.

</details>

<details>
<summary><b>Right now line</b>: what matters this minute, readable from the doorway</summary>

one line at the top of the wall, and above the chores on a phone. It names an
event about to start, a load that is done, a washer or printer that needs a
look, and after 4pm a big count of the chores and personal goals still open, with
each person's own number in their color. If the hub stops answering, it says since when. Three things at most, the most pressing first,
and a tap goes to it. When nothing needs you the line is not there. Its switch
is in Settings.

</details>

<details>
<summary><b>Evening view</b>: after 5pm, the wall turns to what is left and what is next</summary>

finished chores and events fold into one line, chores still open move to the
top of each card, and tomorrow takes the highlight once today is over. A tap
opens a folded line, and a chore just ticked stays put for a moment so the next
tap lands right. Every card keeps its place. Its switch is in Settings.

</details>

<details>
<summary><b>Far view</b>: read the wall from across the room</summary>

leave the wall alone for two minutes and the clock, the next event, the
weather, laundry and the first two cameras get big. The chores stay exactly
where they are, and one tap still checks one off. A tap anywhere else brings
the full page back. Off until you turn it on, for each screen, under
**Settings**, **Screen**. Phones never use it.

![The far view: chores on the left, a big clock, next event, weather and laundry, and two large cameras](docs/far.jpg)

</details>

<details>
<summary><b>Year in review</b>: the family's year in a few pages, every December</summary>

from December 15 to January 2 a button on the wall and on phones opens story
pages about the year. The chores everyone did together, the busiest day, the
biggest month and the loads of laundry come first. Then each person gets a
page with their own total, best streak and top three chores, in the hub's
usual order and never ranked. It never opens by itself, reads only history
the hub already has, and waits until there are 25 finished chores to look
back on. Its switch is in Settings.

</details>

<details>
<summary><b>Chore wallet (optional)</b>: pay for chores, bonuses for long streaks, badges to collect</summary>

each house chore adds money to a wallet on
that person's card, and a long streak earns more: a bonus at set days
(default $100 at 100 days), higher pay per chore, or both. Every bonus
reached leaves a gold badge on the streak for good. After the last
bonus the count keeps going, or starts over at 1 if you prefer. Streaks count
calendar days, so a light schedule moves as fast as a full one, and shields
let one missed day pass without starting over. Everyone gets one free
shield to start (once; a reset doesn't bring it back), then earns more.
A missed day uses a shield by itself, and the next day the card asks:
**Keep it**, or **Give it back** to start over at 0 and save the shield
for a longer streak (with an Undo until midnight). A shield is never
used on a streak of 0.
Personal goals (reading, vitamins) stay on the card without earning. Settings shows the projected
cost per week, month and year before you save, and keeps each child's
payouts. Under each wallet it sums up what came in since the last payout
("Since Nov 26: 12 chores, $3.60. Streak 47 days."); tapping Paid zeroes
the wallet and starts that summary over, so there is nothing else to
reset. Paid is also one tap from the wall: tap the wallet on a card to see
what it's for and mark it paid (the parent PIN still applies).
Each person has an **Earns money** switch (on by default): off is
streak only, for someone who keeps a streak but isn't paid. Their card
shows the streak and shields with no wallet, their chores add nothing, no
streak bonus pays, and they drop out of the projected cost. An optional
parent PIN guards the money settings, payouts, the Earns money switch and
fixes to old days. Off until a parent turns it on in Settings.
**Hitting a milestone takes over the whole screen.** Bulbs spell the number
and light one at a time in that person's color, then their name and the money
land with fireworks. Every phone in the house plays it once too, a dark wall
saves it for the next touch, and the card stays gold through the next day with
a button to play it again. The week before, the card counts down the days and
glows a little more each one.

</details>

<details>
<summary><b>To-Dos</b>: one shared list, sorted into now, soon and later</summary>

one shared household list for the stuff that isn't a scheduled
chore. Anyone adds, anyone checks off. Grouped Now / Soon / Later, items
carry over until done. The wall card shows Now and Soon and says how many wait
under Later. A checked item stays struck-through for five minutes
(tap it again to undo) and then moves to a 30-day "recently done" list that
can restore it. In the full list, drag an item by its handle to another
list or another place in its list (touch, mouse or arrow keys), or tap it
to rename it, move it or delete it.

</details>

<details>
<summary><b>Weather & climate</b>: the forecast, plus every room's temperature</summary>

a glanceable weather card (temperature, a 24h
temperature curve, UV index, air quality, humidity, dew point, and a 5-day
high/low strip) and a per-room indoor climate card (temp + humidity, with a
warn state when a room runs hot or a sensor goes stale). Tap **⛶ Full** on
either to open your full weather or climate dashboard. Both fail soft: a dead
feed quietly hides its card, never the wall. The weather feed's shape is
documented in [`docs/weather-feed.md`](docs/weather-feed.md) (the 5-day strip
needs a `dailyForecast` array on the feed and stays hidden without one).

</details>

<details>
<summary><b>Laundry</b>: how long is left, and whether the wash is still waiting</summary>

washer + dryer as porthole cards fed by Home Assistant. The
ring around each door shows how much of the cycle is left (against the
machine's own cycle length when HA reports one, else a 60-minute dial),
the drum tumbles while a cycle runs (wash water and suds in the washer, a
heat glow in the dryer), and the words say what the machine is doing
("Sensing load", "Rinsing", "Cooling, almost done"). A finished load shows
a check with *when* it finished, held for half an hour even after the
machine shuts itself down. After that a finished **wash** turns amber and
reads **Waiting** until the load is moved: the dryer starting, or the
washer being turned on, ends it (a wet load can sit for hours; this
household's median was about 100 minutes). It gives up after 12 hours,
and then the card keeps a quiet "last load" line. Errors name the fault
when the machine does ("won't drain", "load is unbalanced"), and a delayed
start says when it will start. LG's placeholder "1 min left" at the start
of a dryer cycle is caught and replaced with the real length. The card is
real-time: a
server-side watcher re-reads Home Assistant every 5 seconds for the whole
cycle and pushes each change to open walls over a live stream
(`GET /api/laundry/stream`, server-sent events), so a status change shows
in seconds. Machines that power themselves off right after the
end-of-cycle chime can't slip through, and a finish that still lands
between reads is reconstructed and shown as Done. Every observed phase
transition is also logged in the database (`GET /api/laundry/log`, a year
of cycle history, covered by the standard backups) so the finish
heuristics can be tuned from real cycles, and because the server does
the observing, the log fills even with no wall open. Built for LG
ThinQ's sensors, but any HA integration exposing a status enum + a
remaining-time timestamp works. Fails soft like weather/climate.

</details>

<details>
<summary><b>Fleet Console</b>: a health line for your home servers</summary>

an optional card proxying a separate home-lab dashboard's
compact status rollup: a system-health line ("N of M hosts up", the worst
problem in words when something's down), the vitals grid and the internet
line. Rides the panels column under Laundry (and the 3D printer card, when
shown) on the wall and the Weather tab on the phone (no tab of its own). Tap **⛶ Console** to open the full
dashboard full-screen, when configured. Fails soft like weather/climate;
off entirely with no `fleet` config block.

</details>

<details>
<summary><b>3D printer</b>: progress, temperatures and filament</summary>

its own card above Fleet, from the same rollup (a Bambu Lab
printer's live MQTT report, via the fleet console): a progress ring, when
the print will be done, the layer count, nozzle / bed / chamber temps (with
"heating to" while warming up), what the printer is busy with (changing
filament, leveling the bed ...), any error code, the speed mode, and every
AMS spool drawn in its real filament color, with what's left on tagged
spools and the spool feeding the nozzle lit. Has its own switch in
Settings, so either card can be turned off alone.

</details>

<details>
<summary><b>Manage</b>: edit people, chores and trips on the wall or a phone</summary>

tap **Edit chores** on the wall's Chores page to add/edit chores
and people (rename, recolor, deactivate, or delete) right on the touchscreen,
no phone needed. Going out of town? Tap **✈ Trip** on the Chores card, pick
who's going, the day you leave and the day chores resume, and chores pause and
come back on their own. A banner on the card shows the trip with **Back
early** and **Edit**, and a trip can be planned ahead. The same page works
from any browser on the LAN, so a phone or laptop manages everything too. No
app to install. The chore form asks plain questions ("How often?", "Who
does it?"), shows who does the chore on the next few days before you save,
and can add the same chore for several people at once; the page lists
every chore, including the ones not on today.

</details>

<details>
<summary><b>Settings</b>: one page, eleven groups, no junk drawer</summary>

tap the gear. Groups sit on the left and open on the right (on a phone, a
list first, then the group), and each one says who it changes. **Look** and
**Screen** are only for the device you are holding: theme, accent color, column
style, seasonal look, going home when idle, the far view, and the big-wall layout. The rest
are for the whole family: **What's on the wall** (a switch for every card),
**People and chores**, the **Chore wallet**, **Calendars and lists**,
**Dimming** and an optional **Parent PIN**. **Backups**, **How it works** and
**About and health** look after the hub itself. Every setting has one plain
line that says what it does, saves the moment you change it, and says so when
it could not. With a parent PIN set, money, turning a card off, deleting a
person and signing out of iCloud ask for it.

</details>

<details>
<summary><b>How it works</b>: a plain guide built into the hub</summary>

a plain-words guide in Settings (gear → **How it works**),
one tap-to-open topic per feature that is turned on, so anyone in the house
can find out what a card does without asking.

</details>

<details>
<summary><b>Backups</b>: a copy every hour, to wherever you choose</summary>

the hub copies its database every hour into a backup folder,
and with a backup password it also saves its settings files, locked with
that password. Settings → **Backups** shows where they go, the last good
copy and a **Back up now** button. Point the folder at a NAS and the copies
leave the box (see [Backup](#backup)).

</details>

## Architecture & trust model

**Dumb edge, smart box.** One FastAPI + SQLite container does everything; the
frontend is dependency-free vanilla JS baked into the image.

```
Wall / phones ─► http://<your-server>:8138/       family-hub (FastAPI + SQLite)
                          │ server-side sync/proxies
                          ├─► Google Calendar API   (read-only, polled every 5 min + on ↻)
                          ├─► any ICS/webcal feeds  (iCloud, school, holidays…)
                          ├─► iCloud CalDAV         (reminders + chore mirror, two-way, optional)
                          ├─► Home Assistant        (laundry, optional)
                          ├─► weather / climate / fleet feeds (tiles, optional)
                          ├─► go2rtc                (camera tiles, optional; proxied
                          │                          at /go2rtc/, never on the LAN)
                          └─► your own dashboards   (embedded panels, optional)
```

- **No auth, LAN-only — on purpose.** Anyone on your LAN can check off chores;
  that is the point of a family wall. Bind it to a LAN interface (`HUB_BIND`
  in `.env`) and never port-forward it. Away from home, reach it the way you'd
  reach any other LAN-only box: VPN into your home network first (WireGuard,
  Tailscale, or your router's built-in VPN all work), then open the same
  phone URL — that keeps the no-auth trust model intact instead of putting
  the hub on the open internet.
- **Fails soft.** The hub renders fine with zero cameras, zero panels, and no
  calendar configured; a dead upstream grays its tile with a quiet "offline";
  a dead calendar feed keeps showing its last-synced events.
- **Secrets never live in git.** OAuth tokens, camera URLs (Protect RTSPS
  URLs are per-camera capability tokens!), and Wyze credentials all live in
  the git-ignored `data/` directory on the box.
- **No microphones.** Every camera stream is video-only, enforced twice
  (`#media=video` on every go2rtc stream, `ENABLE_AUDIO=False` on the Wyze
  bridge). A family wall should never be a listening device.

## Health: `/health` and `/health/full`

`/health` is liveness for the container healthcheck: the process answers and
can read `hub.db`. It stays `{"status":"ok"}` when an upstream is down, so an
outage never marks the container unhealthy.

`/health/full` answers "does the hub actually work?" and is what a deploy
should gate on. It always returns 200 with a report:

- `sources`: one entry per thing the wall shows (`calendar`, `laundry`,
  `weather`, `climate`, `fleet`, `cameras`, and `presence` while Dim when
  nobody is home is on), each with `ok`, a `status` word
  (`ok`, `off`, `waiting`, `stale`, `needs_auth`, `error`, `upstream_down`,
  `degraded`) and the timestamps that prove freshness. Only reads made by the
  running process count: the calendar's `last_sync` must be newer than
  `process_started_at`, and the laundry watcher's last good Home Assistant
  read must be under a minute old. Where the upstream stamps its own data
  (`wx.json` `ts`, the climate rooms' ages, the fleet rollup's
  `generatedAt`), that stamp is `data_ts` and must be recent too.
- `settings`: `HA_TOKEN` when laundry is configured, the Google token file
  when Google calendars are, and a laundry block that survived validation.
- `config`: the sha256 of `config.json` as loaded, as on disk now, and as the
  deploy recorded it (`matches_deploy`).
- `deploy`: what the deploy baked into `src/family_hub/build_info.json`
  (`engine_commit`, `overlay_commit`, `config_sha256`, `built_at`), or null
  for an image built by hand.
- `status` is `ok` only when nothing above failed; `problems` names each
  failure. `notes` (the backup heartbeat) is information only.

```bash
curl -s http://<your-server>:8138/health/full | jq '{status, problems}'
```

A deploy script can write `build_info.json` into the tree it builds from
(never commit it; it is git-ignored) to make `matches_deploy` and
`deploy.engine_commit` meaningful.

## config.json reference

| Key | What it is |
|---|---|
| `port` | Hub port (default 8138) |
| `calendars` | Calendar sources, in display order (see below) |
| `calendar_window_days` / `calendar_past_days` | Sync window forward / back (400 / 45 in the example config). The month view can page anywhere, but only days inside this window are actually fetched — outside it an empty day is marked "not synced" rather than shown as free. Raising it past 400 also needs `CAL_MAX_DAYS` in `app.py` raised, and the frontend's fixed fetch in `hub.js`. The reported window is additionally capped by what the last SUCCESSFUL sync actually covered, so an install that has never completed one — or whose source keeps failing — marks days as "not synced" even inside this configured window, rather than claiming days it never fetched. |
| `cameras` | go2rtc streams shown as tiles: `{"src","label"}` + optional `"hd"` (higher-res twin used full-screen) |
| `camera_page` | The phone/tablet **Cameras** tab as a 2×2 (row-major) live grid — same entry shape as `cameras`, but its own set and order, so the tab can show cameras the wall column doesn't. Omit to reuse `cameras`. |
| `panels` | Always-on dashboard embeds (see below) |
| `go2rtc_base` | Where the hub reaches go2rtc (`http://go2rtc:1984` in the compose stack; the `GO2RTC_FETCH_BASE` env var overrides it). Browsers never use it: they get the player through the hub. Omit if no cameras |
| `weather_base` | Base URL of a weather JSON feed for the native weather card (the card shows for a configured `weather` panel; empty base = "unavailable" note) |
| `climate_base` | Base URL of a per-room climate JSON feed for the native climate card (shows for a configured `climate` panel; empty base = "unavailable" note) |
| `laundry` | Washer/dryer status via Home Assistant: `{"ha_base", "machines": [{"id","label","kind","status_entity","remaining_entity"}]}` — `kind` is `washer` or `dryer` (sets the drum tint), the entities are HA sensor ids (LG ThinQ's *Current status* enum + *Remaining time* timestamp, or equivalents). Optional per machine: `total_entity` (cycle length in minutes; LG *Total time*), `start_entity` (LG *Delayed start* timestamp) and `error_entity` (LG *Error* event). Each only adds detail; leave any out. The HA long-lived token comes from the `HA_TOKEN` env var, never this file. Omit to skip the card. |
| `presence` | Optional, for **Dim when nobody is home**: `{"ha_base", "people": ["person.x", ...]}`. Both keys are optional. With no `ha_base` it uses the laundry block's Home Assistant. With no `people` it reads `zone.home`, whose state is how many people are home; with a list, the wall dims only when every listed person reads as away. Uses the same `HA_TOKEN`. The switch shows wherever a Home Assistant is configured. |
| `fleet` | Fleet Console card and the 3D printer card (each with its own Settings switch): `{"base": "http://192.168.1.50:3000"}`, the base URL of a separate home-lab dashboard app exposing a compact `/api/rollup` status endpoint (host + 3D-printer status). Optional `"label"`. Omit to skip the card. Pair with a `"fleet"` entry in `panels` (below) to get the **⛶ Console** full-screen button. |
| `theme` | House default display theme — `{"mode","accent","columns","layout","idleReturn","season"}` (`mode`: light/soft/dark/grey/black, `accent`: cyan/violet/amber/green, `columns`: none/wells/lines, `layout`: auto/desktop, `idleReturn`: on/off, `season`: on/off for seasonal looks). Applied on a fresh device with no saved override |

### Calendars: Google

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
3. Copy `token.json` into the box's `data/` directory. Done — the next 5-min
   sync picks it up. Your own sidebar colors and per-event colors carry over.

### Calendars: Apple / iCloud / any ICS feed

Add `"kind": "ics"` and a `"url"` — no auth needed:

```json
{ "id": "school", "label": "School", "color": "#C39BEA",
  "kind": "ics", "url": "webcal://p123-caldav.icloud.com/published/2/…" }
```

For iCloud: Calendar app → right-click a calendar → Sharing → **Public
Calendar**, copy the `webcal://` link. Works equally for school calendars,
sports team feeds, national holidays — anything that publishes ICS.
Recurring events are fully expanded. A feed that goes dark keeps its
last-synced events on the wall instead of vanishing.

### Panels: embed any dashboard you already run

Each panel renders a live page at a fixed virtual viewport and scales it to
fit its slot — so a dashboard designed for a big screen reads perfectly in a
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
| `full` | Full-screen mode: `"native"` (default; embeds the page raw) or `"fit"` (scales a fixed `vw`×`vh` sheet to fill the screen — for kiosk-style pages) |
| `full_url` | Different URL for full-screen (defaults to `url`) |

### Cameras

Camera tiles are live sub-second WebRTC streams via
[go2rtc](https://github.com/AlexxIT/go2rtc):

1. `cp go2rtc.yaml.example data/go2rtc.yaml` and fill in your streams —
   the example covers UniFi Protect (including the `rtspx://` fallback) and
   Wyze. Set `webrtc.candidates` to your server's LAN IP.
2. `docker compose up -d go2rtc`
3. Add each stream to `cameras` in config.json.

**go2rtc's API stays off your LAN.** It has no login, and it hands anyone who
asks every camera URL it knows (often a password or a per-camera token) and
lets them rewrite its config. So the compose file publishes only go2rtc's
WebRTC port (8555, video only) on the LAN. The hub serves the player itself at
`/go2rtc/` and passes the player's WebSocket through to go2rtc, for the
streams in your `cameras` / `camera_page` and nothing else. `data/go2rtc.yaml`
is mounted read-only: edit it on the server and `docker compose restart
go2rtc`. To use go2rtc's own web page for debugging, it is on the server's
loopback: `ssh -L 1984:127.0.0.1:1984 <server>`, then open
`http://127.0.0.1:1984/` on your computer.

On phones and tablets the **Cameras** tab shows a 2×2 live grid instead of the
wall's stacked column. It defaults to your `cameras`; set `camera_page` to give
that grid its own set and order (top-left, top-right, bottom-left, bottom-right)
— handy for surfacing a camera there that isn't on the wall.

**How a tile decides it is live.** Two signals: a snapshot check of each
camera on screen (every 30 seconds, with a few quick re-checks over the
first minute while a tile is offline or starting), and the tile's own
player, whose count of decoded video frames the wall reads through the
same-origin `/go2rtc/` page. A moving picture is live even if a snapshot is
slow, so a playing camera never blanks. A camera that answers but whose
player gave up, never started, or froze shows "connecting" instead of LIVE
and is reloaded after a short wait, with the wait doubling each time it
doesn't take (up to four minutes; after three tries it says "no video").
"Offline" means the camera itself isn't answering.

> **Slow first picture? Check the camera's keyframe interval.** An H.264
> viewer can only start decoding at a keyframe, and go2rtc passes streams
> through without transcoding — so every viewer that joins an
> already-running stream (the wall keeps tile streams running 24/7) waits
> up to one full keyframe interval showing black. UniFi Protect defaults
> every channel to a **5-second** interval (`idrInterval: 5`), which reads
> as "the cameras take forever to load." Protect's UI doesn't expose the
> setting, but its API does — drop the interval to 1s on the channel your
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
> with no exposed setting to change it — that's the floor for Wyze tiles.

**Wyze** cams have no native RTSP — the bundled `wyze-bridge` service bridges
them: put your Wyze email/password/API-key in `data/wyze.env`
(`WYZE_EMAIL=…`, `WYZE_PASSWORD=…`, `API_ID=…`, `API_KEY=…`; get an API key at
developer-api-console.wyze.com), `docker compose up -d wyze-bridge`, find each
camera's slug in the bridge WebUI, and reference it from `go2rtc.yaml`. The
WebUI has no login, so it is published on the server's loopback only: from
your computer, `ssh -L 5050:127.0.0.1:5050 <server>` and open
`http://127.0.0.1:5050/`. Remove the service from the compose file if you don't need it.

> **Wyze Cam v3/v4 on recent firmware (the IOTC_ER_TIMEOUT problem):** Wyze's
> 2025 firmware (v4 4.52.9+) disabled the local TUTK P2P protocol, so the
> once-standard `mrlt8/wyze-bridge` can no longer connect to these cameras —
> streams fail with `IOTC_ER_TIMEOUT` even though the Wyze app still plays
> them. The compose here uses the actively-maintained **IDisposable fork**,
> which auto-falls-back to Wyze's WebRTC backend (the path that still works),
> so these cameras stream again with no downgrade. Two gotchas: this fork
> slugs stream names with **underscores** (not the original's dashes) — copy
> the exact slug from the bridge WebUI; and WebRTC streams are **on-demand**
> (they connect when a viewer opens the tile). If one specific camera fails
> its WebRTC handshake while its neighbors work, it's usually that camera's
> cloud session — a full power-cycle (unplug 30s) or remove/re-add in the
> Wyze app clears it.

A camera that's offline shows an honest gray "offline" tile — the hub probes
each stream every 30s and never fakes a LIVE badge.

> **Blurry full-screen?** A camera full-screens the *same* stream its tile
> uses — there's no magic upscaler — so a tile-resolution stream stretched to
> fill the wall looks soft. Give the camera a distinct higher-res twin: add a
> second go2rtc stream (`porch_hd`, `wyze_hd`) pointing at the camera's main /
> 4K channel and reference it as `"hd"` in that camera's `config.json` entry.
> The tile stays on the light stream; full-screen cross-fades up to the twin
> once it's live. One ceiling to know: a **Wyze v4 on recent firmware** runs
> the bridge's WebRTC fallback, and Wyze's cloud WebRTC path is capped at SD —
> for those cameras the main stream is already the sharpest source, so a twin
> won't help. Older Wyze models and UniFi Protect cams expose a real full-res
> channel that does.

## The chores model

**People** are nicknames with a color — the one expressive hue on the wall.
**A chore** has a schedule (`daily`, specific weekdays, or `once` — a one-time
chore due on a single date, then gone from the wall) and an assignment
(`fixed` to one person, or a `rotation`: an ordered list of people, repeats
allowed, assigned deterministically — `rotation_order[n mod len]` over the
chore's occurrence count, so there is no stored "whose turn" state to drift).
A rotation's `rotate_every` is `turn` (the default: the next person each time
the chore comes up) or `week` (n counts Monday-started weeks instead, so one
person has every occurrence of the week and the next person all of the next
week; on an every-other-week schedule it counts the weeks the chore runs).
A one-time chore is always one person on that date.
Rotations skip deactivated people — their turns fall to the remaining members.
Completion is one tap; past days are read-only. **History is frozen:** each
served day's plan is recorded (the `occurrence_log` table), and past days
render from that record — so editing a schedule, reshuffling a rotation,
deactivating, or even deleting a chore changes today and the future only.
Nobody's streak is rewritten by an edit, and a deleted chore still shows on
the days it was actually done. Streaks count consecutive completed days (rest
days skip, an unfinished today is forgiven).
**Trips (away):** tap **✈ Trip** on the Chores card to mark one person or the
whole family away from a leaving day until the day chores resume (or plan it
ahead), and those days read as rest,
so a trip never breaks their streak; on return they pick up where they left
off, whatever day it is. While away, a rotation turn falls to whoever's home,
and a fixed chore can pass to an optional **backup** who covers it (and gets
the credit). Away is a pure overlay on top of the frozen history — it never
rewrites a recorded day, so clearing an away period restores exactly what was
there, and you can even back-date one to repair a streak after the fact.
People and chores are managed
right on the wall's Chores page (tap **Edit chores**), on the touchscreen or from any
browser on the LAN. Deleting
a person is history-safe: their frozen past days stay recorded, and they're
stripped from every chore's rotation or fixed assignment; **Deactivate** is the
reversible alternative.

**The chore wallet** sits on top of this. Each chore is a house chore or a
personal goal; only house chores earn and count. A day counts as kept when
every house chore was done, or when nothing was due; away days and days the
wall was down neither count nor break a run. Every row the wall serves is
frozen with what it pays, so changing the amounts never rewrites the past.
Bonuses and payouts are a ledger, and a bonus is paid once per run. Settings
sums each wallet since its last payout; its total is the balance itself. With the
wallet on, yesterday can be fixed until a morning cutoff (default 9:00) and
anything older needs the parent PIN. Turning the wallet on keeps everyone's
current streak, starts every wallet at $0 and gives each person one free
shield (someone added later gets theirs the day the wall first shows them). The day after a shield
saves a run, that card asks whether to keep the save or give the shield back
(streak to 0, shield kept); the choice is open until midnight, needs no PIN
and never pays anything. Turning a person's **Earns
money** off never rewrites the past: each row is frozen with whether it
earned, so chores already done keep their pay and the unpaid balance stays
in Settings until it is paid. Their run keeps counting (shields and the
fix-yesterday rule as usual). Turned back on, chores from then pay, and a
streak bonus the run passed while off is never paid. Rules: `rewards.py`; money:
`wallet.py`; PIN: `parent_pin.py`.

## Backup

The database (`data/hub.db`) holds everything that starts in the hub: chores,
people, streaks, to-dos, wallets and history. Calendars re-sync, but a lost
database is gone for good. The hub backs it up on its own, with nothing to
install.

**It works out of the box.** Every hour (first a few minutes after start) the
hub writes a checked copy into `./backups` next to `docker-compose.yml`, and
keeps 48 hourly, 14 daily, 8 weekly and 12 monthly copies. Settings →
**Backups** shows the folder, the last good copy, how many are kept and the
last failure, and has a **Back up now** button. The wall's ⚠ backup warning
shows when the last good copy is more than 36 hours old. The switch at the
top of that page turns it off.

**It proves the copies restore.** Once a month the hub opens its newest copy
in a private temp folder, checks it is sound and holds about as many people,
chores, chore history and wallet rows as the live hub, and (with a backup
password set) opens the newest settings copy in memory. The card shows "Last
restore test passed" with the date, or what went wrong. **Test restore now**
runs it right away. It never changes the database or the backup folder. See
[`docs/backup-and-restore.md`](docs/backup-and-restore.md).

**Send it to a NAS.** `./backups` sits on the same disk as the hub, so it
won't survive that disk dying. Mount a NAS share on the box (any way the box
can mount it: SMB, NFS, a USB disk), then point the hub at it in `.env` and
recreate the container:

```bash
# .env
BACKUP_DIR=/mnt/nas/family-hub
```

```bash
docker compose up -d web
```

The folder must be writable by the hub's user (`HUB_UID`). For an SMB share,
mount it with `uid=<that uid>`. The first good copy leaves a small
`.family-hub-backups` file in the folder. If the share ever drops, the hub sees
that file is gone, stops writing to the box's own disk, and says "Is the NAS
mounted?" on the card, and the wall's backup warning shows once the last good
copy gets old. If you move backups to a new folder on purpose, tap **Use this
folder** on the card.

`.env` must exist, even empty: compose mounts it read-only so the settings
backup can include it, and stops with "bind source path does not exist" if
it is missing. The quick start creates it; on an older install run
`cp .env.example .env` once.

**Save the settings files too.** In Settings → Backups, set a backup password
(8 characters or more). From then on each backup also holds an encrypted copy
of `config.json`, `.env`, `data/pin.key`, `data/wyze.env` and
`data/token.json`, as `settings/settings-<time>.fhb` in the backup folder. A
new copy is written only when one of them changed; the last 14 are kept. The
password is never stored, only a key made from it (`data/backup.key`), so a
copy of the backup folder alone can't be opened. **Write the password down.**
You need it to restore the settings on a new box.

**Restore the database:** stop the hub, remove the old WAL files, copy the
snapshot you want over `data/hub.db`, start it:

```bash
docker compose stop web
rm -f data/hub.db-wal data/hub.db-shm
cp backups/db/daily/hub-20260817.db data/hub.db
docker compose start web
```

**Restore the settings files:** from the project folder, with the backup
folder mounted,

```bash
docker compose run --rm web python -m family_hub.backups --list
mkdir -p restored
docker compose run --rm -v "$PWD/restored:/restored" web \
  python -m family_hub.backups restore-settings /backups/settings/settings-20260817-0900.fhb /restored
```

It asks for the backup password and writes the files into `./restored` (it
never overwrites a file). `config.json` and `.env` go in the project folder,
the rest in `data/`. Full steps: [`docs/backup-and-restore.md`](docs/backup-and-restore.md).

`backup/family-hub-backup.sh` is the older host-side script with systemd
units, for a box that wants its own timer (it also mirrors to a remote path
with rsync). Both can run on one box: they write the same backup record, so
the wall's warning reads whichever ran last.

## Adding a feature

Work through [`docs/adding-a-feature.md`](docs/adding-a-feature.md) as a
checklist — registry toggle, fail-soft backend, demo payload, mobile surface,
tests and guards, visual gates, docs + screenshot, review, and post-deploy
verification. Every item cites the real bug that created it; the wall ships
nothing that skipped a gate.

## Versioning & releases

The hub carries a real [SemVer](https://semver.org) in the root `VERSION` file,
and every change is recorded in [`CHANGELOG.md`](CHANGELOG.md)
([Keep a Changelog](https://keepachangelog.com) format) — that changelog and the
git tags / GitHub Releases are the "what's new". The running app exposes only a
small **debug readout**: `GET /api/version` returns `{version, build}`, and the
Settings overlay shows a quiet `family-hub v1.2.3` line so you can see what's
deployed without a shell. Nothing release-notes-y shows on the family wall.

Every code-changing PR writes its changelog entry in its own file,
`changelog.d/<branch>.md` (the branch name with `/` turned into `-`), starting
with a `### Added`, `### Changed` or `### Fixed` heading. This is enforced: a
CI check and a local `pre-commit` hook both block a `src/**` change that forgot
its entry (docs-only and test-only diffs are exempt). Run
`scripts/install-hooks.sh` once to enable the local hook. Separate files never
touch the same lines of `CHANGELOG.md`, so two open branches cannot conflict on
it (four of four rebases did when both edited `## [Unreleased]`); the release
rolls every fragment into the dated section and deletes them
([`changelog.d/README.md`](changelog.d/README.md)).

Cut a release with one command — it bumps `VERSION`, dates the changelog
section (rolling in `## [Unreleased]` and every `changelog.d/` fragment), stamps the static-asset cache-busts to the new version, commits, and
tags:

```bash
python scripts/release.py {major|minor|patch}   # then: git push --follow-tags
```

Pushing the `vX.Y.Z` tag triggers the `release` workflow, which publishes a
GitHub Release whose notes are that version's changelog section — so the
changelog is the single source for the release notes too. The asset `?v=`
cache-busts are unified to the app version, so one release busts every asset at
once (a test guards against any drift).

The release commit is the only commit that reaches `main` without a pull
request. Two shared checks from
[drench44/ci-shared](https://github.com/drench44/ci-shared) run here:
`pr-policy` on every PR (the body states which review band ran, a PR that says
it fixes a regression changes a test, and a size limit), and `main-watch` on
every push to `main`, which opens an issue labeled `main-watch` for any commit
that did not come through a merged PR with green checks. It needs every check
on the PR head green, waits (an hourly scheduled run re-checks, up to 3 hours)
for checks still running when the PR was merged, and marks each commit it
judges with a `ci-policy/main-watch` status that the hosted audit
reads to notice a main-watch that never ran. Its allowlist accepts
exactly `release: vX.Y.Z` commits that touch only `VERSION`, `CHANGELOG.md` and
`src/family_hub/web/static/index.html`, which is what `release.py` writes.

## Tests

Four layers, no external services needed (Python 3.12):

```bash
pip install -r requirements.txt -c requirements.lock pytest   # pinned deps CI + the image use, + pytest
PYTHONPATH=src python3 -m pytest tests -q
```

Pure chore logic (rotation/streak math) · API (FastAPI + temp SQLite, all
upstreams mocked) · static frontend contracts (every referenced class styled,
no external resources, no hardcoded URLs) · executable JS helpers
(`node --test`, needs Node ≥ 20).

The JS layer runs via `tests/test_js.py`, which shells out to `node` (or a
Docker `node:20-alpine` fallback). If neither is present it **skips** — a skip
means the JS layer went unchecked, not that it passed, so install Node or Docker
to exercise it.

## Support

If Family Hub is useful to you, you can sponsor it on GitHub: https://github.com/sponsors/drench44

## License

MIT.

The seasonal look artwork credits (photographs in the public domain or CC0;
Twemoji and Noto Animated Emoji, CC-BY 4.0; Phosphor Icons and the Bug.js
spider, MIT) are in
[`src/family_hub/web/static/seasons/CREDITS.md`](src/family_hub/web/static/seasons/CREDITS.md).
