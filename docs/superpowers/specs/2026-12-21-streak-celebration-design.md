# Streak celebration: design and plan

Approved by the owner 2026-12-21.

**Changed 2026-12-29 (owner):** it plays "only when the 100 is first achieved. Or
when the replay is hit". A screen that is open when the milestone is reached plays
it. Opening the hub later never does, so there is no per-device seen list, no week
to catch up in, and a dim wall doesn't save it for the morning. Where the text
below says otherwise, this wins.

## Why

A streak bonus is weeks of work, and today it gets under two seconds of
confetti on one card, only on a screen that was already open when it landed.
The celebration should feel as big as the effort, and nobody should miss theirs.

## What happens

- **The last seven days build up.** The card says how many days are left for
  the bonus and its glow grows each day.
- **The day it lands, the whole screen celebrates** for about 15 seconds. Dim
  bulbs spell the number. They light one at a time in that person's color while
  a day counter climbs. When the last one lights, the name, the streak and the
  money land, with fireworks. A tap or Escape closes it.
- **Every device plays it once**, a phone included, up to a week later. The
  phone layout is its own: number in the upper part, words under it.
- **A dimmed wall waits.** A wall that is dim (night hours, or nobody home)
  holds it, then plays it on the first touch, so it never plays to an empty
  kitchen at 6am.
- **The card stays gold** that day and the next, with a button to play it again.
- **It never interrupts.** An open editor, prompt, camera or a text field holds
  it until that closes. The All chores page doesn't, since that is where the
  last chore may be ticked.
- **Streak only** people get it at the same milestones, with no money shown.
- **Reduced motion** shows the finished picture, still.

## Approaches

1. **A full-screen scene drawn on a canvas, words in the page (picked).** Uses
   the person's own color and number, and one canvas is light on wall hardware.
2. A longer burst on the card. Too small for the moment.
3. A video. The same for everyone, and heavy.

## Parts

- `wallet.moment(conn, pid, run, settings, today, earning) -> dict | None`:
  `{id, day, at, cents, gold}` for the newest milestone in the last 7 days.
  Paid ones come from the ledger, streak-only ones from the run's own days.
  `/api/hub` carries it as `reward.moment`.
- `common.js`: `bonusCountdown(r)`, the wallet line and the card's classes.
- `streak.js` (new): `streakBulbs(text, n)` (pure) and `streakScene(canvas, o)`.
- `hub.js`: when to play, the per-device seen list (`fh.moments`), open/close.
  The dialog is in `MODAL_CLOSERS`, so idle, Escape and deploy reloads treat it
  like every other modal.

## Plan

1. Server: `wallet.moment` and the hub field, tests first.
2. Pure helpers and card states, tests first.
3. Scene and dialog, tests first, then looked at on the demo.
4. Demo, README picture, changelog, review, release.

## Review focus

- Two people land on the same day: one plays after the other.
- Storage blocked (private mode): plays once per page load, never every poll.
- A tap already in flight when it opens must not close it.
- The tab goes to the background midway: it pauses, and is not marked seen.
- A milestone like 7 or 365 still draws a readable number.
