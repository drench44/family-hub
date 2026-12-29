# How family-hub works

For whoever runs the box: what talks to what, how the hub reports its own
health, and the rules behind chores, streaks and the wallet.

## Architecture & trust model

**Dumb edge, smart box.** One FastAPI + SQLite container does everything; the
frontend is dependency-free vanilla JS baked into the image, so after changing
anything under `src/family_hub/web/static`, run `docker compose up -d --build web`. A bare
restart keeps the old files.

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

- **No auth, LAN-only, on purpose.** Anyone on your LAN can check off chores;
  that is the point of a family wall. Bind it to a LAN interface (`HUB_BIND`
  in `.env`) and never port-forward it. Away from home, reach it the way you'd
  reach any other LAN-only box: VPN into your home network first (WireGuard,
  Tailscale, or your router's built-in VPN all work), then open the same
  phone URL. That keeps the no-auth trust model intact instead of putting
  the hub on the open internet.
- **Only the hub's own pages can change things.** No login means a web page
  open in somebody's browser could otherwise send the hub a change behind
  their back. Any change that comes from another site is refused, and scripts
  and Home Assistant, which are not web pages, work as before. Passwords can be
  typed in, and the cameras watched, only when the hub is opened by an address
  or name from your home network (or one you list in `HUB_HOSTS`). Error messages from a calendar never
  show its private link, on the wall or in the log.
- **Fails soft.** The hub renders fine with zero cameras, zero panels, and no
  calendar configured; a dead upstream grays its tile with a quiet "offline";
  a dead calendar feed keeps showing its last-synced events.
- **Secrets never live in git.** OAuth tokens, camera URLs (Protect RTSPS
  URLs are per-camera capability tokens!), and Wyze credentials all live in
  the git-ignored `data/` directory on the box.
- **No microphones.** Every camera stream on the hub is video-only.
  `#media=video` on each go2rtc stream does that. The setup page adds it, so
  keep it on any stream you write by hand. The Wyze bridge itself does receive
  its cameras' sound, and the default 4.5.0 has no setting that stops it; the
  hub does not ask it for the sound. (From 5.4 `AUDIO=false` does stop it for
  cameras on Wyze's older direct connection. Its docs do not promise that for
  WebRTC ones such as the v4.) From 5.1 it can also save Wyze's motion and sound clips to
  disk, and the compose file turns that off (`ALERTS_INTERVAL=0`). A family
  wall should never be a listening device.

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

## The chores model

**People** are nicknames with a color, the one expressive hue on the wall.
**A chore** has a schedule (`daily`, specific weekdays, or `once`, a one-time
chore due on a single date, then gone from the wall) and an assignment
(`fixed` to one person, or a `rotation`: an ordered list of people, repeats
allowed, assigned deterministically as `rotation_order[n mod len]` over the
chore's occurrence count, so there is no stored "whose turn" state to drift).
A rotation's `rotate_every` is `turn` (the default: the next person each time
the chore comes up) or `week` (n counts Monday-started weeks instead, so one
person has every occurrence of the week and the next person all of the next
week; on an every-other-week schedule it counts the weeks the chore runs).
A one-time chore is always one person on that date.
Rotations skip deactivated people. Their turns fall to the remaining members.
Completion is one tap; past days are read-only. **History is frozen:** each
served day's plan is recorded (the `occurrence_log` table), and past days
render from that record, so editing a schedule, reshuffling a rotation,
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
the credit). Away is a pure overlay on top of the frozen history. It never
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
sums each wallet since it was last paid out in full; its total is the balance itself. With the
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
