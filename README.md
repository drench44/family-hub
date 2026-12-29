# family-hub

**One screen in the kitchen that shows your whole family's day.** Who has practice,
whose turn it is to do the dishes, what's left to do, and whether the laundry is done.

It takes the place of the paper calendar, the chore chart and the list on the
fridge. Everyone sees it as they walk by, and the same page works on every phone in
the house. It's free and it runs on your own computer, with no account, no
subscription, no ads and no tracking.

<p align="center"><a href="docs/gallery/christmas.jpg"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/gallery/christmas.jpg"><img src="docs/kitchen.webp" alt="family-hub on a touchscreen PC on a kitchen counter, dressed for Christmas, Halloween, summer, Thanksgiving, New Year's and an ordinary day" width="100%"></picture></a></p>

<p align="center">Any screen with a web browser works. Ours is a used all-in-one PC that cost $150.<br>The look can follow the calendar, from Halloween to Christmas to summer. <a href="docs/looks.md"><b>See the looks up close</b></a></p>

**[What's on the screen](#whats-on-the-screen)** · **[Why have one](#why-have-one)** · **[Try the demo](#try-the-demo)** · **[Set it up](#quick-start)**

## What's on the screen

![The whole screen on an ordinary day: a chore card for each person, the week's calendar and a to-do list, two live cameras, the weather, the washer and dryer, and each room's temperature](docs/hub.png)

From left to right:

- **Chores.** A card for each person. Tap a circle to check one off. Turns rotate by themselves, and streaks count up.
- **Calendar and to-dos.** Everyone's calendars in one list, and one shared to-do list.
- **Cameras.** The driveway and the back yard, live. Tap one to fill the screen.
- **Weather, laundry and rooms.** The forecast, how long the washer has left, and which room is too warm or too damp.
- **Across the top.** The few things that matter right now, big enough to read from the doorway.

Use only the parts you want. A calendar and chores are enough to start.

## Why have one

| At home | With the hub |
|---|---|
| "What's going on this week?" | Google, Apple and school calendars together, each in its own color |
| "Whose turn is it?" | Chores rotate by themselves, and the card shows whose week it is |
| "I already did it!" | One tap checks it off, on the wall or on a phone, and everyone sees it |
| "Do I get paid for this?" | Optional chore money, with a wallet per child and a bonus for long streaks |
| "Did anyone move the wash?" | The laundry card counts down, then waits in amber until the load is moved |
| "Who's at the door?" | Live cameras on the wall and on phones, picture only, never sound |
| "We're away next week" | Tap Trip. Chores pause, and nobody loses a streak |

## On every phone too

<table><tr>
<td width="34%"><img src="docs/phone.png" alt="The hub on a phone: what's next at the top, then the chore cards, with tabs along the bottom" width="100%"></td>
<td>

**The same hub, in your pocket.** Check off a chore from the couch, add milk to the
list, or see who's at the door.

- A change on a phone shows up on the wall, and the other way around.
- There's no app to install. Open the page and add it to your home screen.
- Parents can add chores, calendars and cameras from here. An optional PIN guards money, cameras and calendar links.

It works on your home Wi-Fi, and the hub itself is never put on the internet.

</td></tr></table>

## Chores worth finishing

Every finished day adds to a streak. A shield can save a missed day, and a trip
pauses chores without breaking anyone's streak. If you like, chores earn money, with a wallet for each child and a bonus for a long streak. At 100 days
in a row, the whole screen celebrates.

![The 100-day celebration: a big 100 in lights with fireworks, the child's name and the bonus they earned, on the wall and on a phone](docs/streak.jpg)

## Everything it does

Every card has its own switch, so the wall shows only what you use. There are six
themes, six accent colors and 113 seasonal looks, and all of it is changed on the
screen or from a phone.

<details>
<summary><b>The full list</b></summary>

| | |
|---|---|
| **Chores** | A card per person that opens big with a tap on the name, turns that rotate, streaks, one-time chores, and a pause for trips |
| **Chore wallet** | Optional pay per chore, streak bonuses, shields for a missed day, and a payout button |
| **Calendar** | Google Calendar, iCloud and any ICS feed, by day, week and month, with family birthdays and a small picture on holidays |
| **To-Dos** | One shared list, sorted into now, soon and later, dragged into any order. Two-way with iCloud Reminders if you like |
| **Cameras** | Live UniFi, Reolink, Tapo, Amcrest, Hikvision, Wyze and other cameras, added in Settings, video only, full screen with a tap, pinch to zoom in |
| **Laundry** | How long is left, and whether the wash is still waiting |
| **Weather and climate** | A sky that matches the weather outside, the forecast and air quality, plus every room's temperature and whether it is warming or cooling |
| **Right now line** | The one thing that matters this minute, readable from the doorway |
| **Evening view** | After 5pm the wall turns to what is left and what is next |
| **Far view** | Leave the wall alone and it grows big enough to read from across the room |
| **Seasonal looks** | Photographs, paintings and pictures made for each holiday, with falling leaves, snow, bats and fireworks, by the calendar or all year |
| **Year in review** | The family's year in a few pages, every December |
| **Dimming** | Dims at night, and can dim when nobody is home |
| **Home lab** | A Fleet Console health line for your servers, and a 3D printer card that fills in as it prints |
| **Backups** | A copy every hour, to wherever you choose, with a monthly test that it restores |

</details>

**[Read about each one, with pictures](docs/features.md)**

## Is it a good fit?

**Yes, if** you have a computer that stays on and can run Docker, and a screen
with a web browser.

**Good to know first.** Setting it up takes a few typed commands. After that,
people, chores, calendars and cameras are all added on the screen. Your chores and
cameras stay in your house, and the hub only talks out to the calendars and services
you connect. There is no login, so anyone on your home network can use it, and it
should never be opened to the internet.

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
cp config.starter.json config.json     # works as it is
cp .env.example .env                   # edit: your server's LAN IP + timezone
mkdir -p data && chmod 700 data
cp go2rtc.yaml.example data/go2rtc.yaml   # works as it is; for the cameras
docker compose up -d --build --wait web go2rtc   # comes back when it is ready
curl -s http://<your-server>:8138/health   # {"status":"ok"}
```

Open the wall at `http://<your-server>:8138/` and tap **Add your family**. Then add
the pieces you have, right on the screen or from your phone:

- **Calendars.** Settings, **Calendars and lists**, **Add a calendar**, and paste its link.
- **Cameras.** Settings, **Cameras**, **Add a camera**. You see its picture before you add it.
- **[Weather](docs/configuration.md#weather-from-weather-almanac).** It comes from
  [Weather Almanac](https://github.com/gneitzke/weather-almanac), a free project that
  runs on a Raspberry Pi or a PC. You don't need your own weather station.
- **[Laundry, dashboards and the rest](docs/configuration.md)**, step by step
- **[Backups](docs/backup-and-restore.md)**. The hub copies its database every hour
  and tests once a month that a copy restores. Point it at a NAS to keep the
  copies off the box.

## Put it on a wall

Any always-on browser works. Two setups are written up, start to finish:

- **[A used all-in-one touchscreen PC](docs/all-in-one-wall.md)**, which is what we
  run. The screen, touch, speakers and power are one box. Ours is a used HP
  All-in-One 24, bought for $150.
- **[A Raspberry Pi and a screen](docs/raspberry-pi-kiosk.md)**. It boots straight
  into the hub, full screen, and never sleeps.

Open the hub on the wall once with **`?kiosk=1`** at the end of the address. That
turns on the [built-in keyboard](docs/on-screen-keyboard.md) for typing by touch.

## Under the hood

[![CI](https://github.com/drench44/family-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/drench44/family-hub/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/drench44/family-hub?sort=semver)](https://github.com/drench44/family-hub/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The hub is one small container (FastAPI and SQLite), and cameras add their own. The
page is plain JavaScript with no build step. When something goes down the wall stays
up. A camera grays out, a calendar keeps its last events, and a dead weather feed
just hides its card.

- [How it works](docs/how-it-works.md): what talks to what, health checks, and the
  rules behind chores, streaks and the wallet
- [Working on it](CONTRIBUTING.md): adding a feature, tests and releases
- [What's new](CHANGELOG.md)

## Support

If Family Hub is useful to you, you can sponsor it on GitHub: https://github.com/sponsors/drench44

## License

MIT.

The seasonal look artwork credits (photographs in the public domain or CC0;
Twemoji and Noto Animated Emoji, CC-BY 4.0; Phosphor Icons and the Bug.js
spider, MIT) are in
[`src/family_hub/web/static/seasons/CREDITS.md`](src/family_hub/web/static/seasons/CREDITS.md).
