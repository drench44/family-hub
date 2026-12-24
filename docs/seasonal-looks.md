# Seasonal looks: design standards and how to add one

A seasonal look turns the whole wall into the season: a real photograph (or
public-domain artwork) fills the screen, the dashboard floats on it as frosted
glass in the colours of your chosen theme, a few leaves drift down over it, and the accent colour and a
small mark by the wordmark match the photo. It follows the calendar when
**Follow the calendar** is picked, and each device picks its own look from
preview tiles in Settings, under **Look**. A row of season buttons there opens
one season's looks at a time, starting with the one showing now (or the next
one coming).

This document is the standard every look is held to. It exists because the
first three attempts at fall missed, for reasons worth not repeating. Read it
before adding Halloween, Christmas, winter, spring, or anything else.

**Shipped so far:** fall (Sep 1 to Nov 30, nine looks), Halloween (Oct 1
to Oct 31, sixteen looks), Thanksgiving (Nov 1 to Nov 30, twelve looks; AI-made pictures
joined the photos and paintings in all three on 2026-12-22, and four weak ones retired),
Christmas (Dec 1 to Dec 26, nineteen looks: two real photos, a painting and sixteen AI-made pictures, see section 5; Fairy Lights was retired as dull on 2026-12-22 and came back two days later because the family missed it, so ask before retiring a look),
New Year's (Dec 27 to Jan 2, nine AI-made looks), winter (Jan 3 to the end
of February, eleven AI-made looks, Christmas's snow and frost with no lights),
Valentine's Day (Feb 14 only, three AI-made looks), spring (Mar 1 to May 31,
nine AI-made looks), Easter (Thursday to Easter Sunday, four AI-made looks), summer
(Jun 1 to Aug 31, ten AI-made looks) and the Fourth of July (Jul 1 to 5, five AI-made
looks). The year is covered. A new season follows the checklist at the
end of section 2. A holiday that sits inside
a broad season (Halloween and Thanksgiving inside fall, Valentine's Day inside winter, Easter inside spring, July inside summer) is listed in
`SEASONS` before it, since the first matching window wins.
**Special days** live in one list, `SPECIAL_DAYS` in `days.js`: the first day of
fall, Halloween night and Thanksgiving Day. Each adds one thing and nothing
else changes. `dayTick` writes the name on `<html data-day>` only while a look
of that season paints, and `styles.css` does the rest, so a new day is one row
there and its rules here. Extra pieces go after the usual ones (the nth-child
rules place by count), never more than double. A piece for empty space goes
through `cornerSpot`, which measures the columns: on a real wall the free space
moves with the day's chores, and a fixed spot ended up under a camera. Every
season has one (`CORNER_PIECES`), and it stays away when no column has room. A
day's own piece peeks over the bottom edge instead (`CORNER_TOPS`).
**A birthday on this hub** has its own season (`birthday: true` in `SEASONS`, no
dates). `bdayTick` hands the day to `setBirthday` (theme.js) while `/api/hub` says
someone has it, and it wins over the season in force until midnight. Off and Keep
one look still win over it. New Year's Eve keeps its countdown.
**Birthdays on the calendar** (`bday.js`) only get a greeting: an all-day event today whose
title says so. The greeting takes the spot by the clock, and a cake with balloons
takes the season's piece. Errands and parties don't count, nor do public holidays
like Washington's Birthday.
**Looks are not locked to their dates** (the owner: "themes shouldn't be
locked by date"). Settings has Off / Follow the calendar / Keep one look: Keep one look
pins the tapped look every day of the year (`fh.lookPin`), and Follow the
calendar goes back to the windows, where a tap picks that season's look.
Windows are month/day and inclusive; a window ending [2, 28] leaves out
Feb 29, so winter ends on [2, 29]. Easter has no fixed dates: `easter: [-3, 0]`
counts days from Easter Sunday and `windowOf` works them out for the year.
Each gets its own photos, its own moving things (leaves and a gust for fall, bats,
spiders and ground fog for Halloween, leaves and a skein of geese for Thanksgiving, snow
and glowing lights for Christmas, snow alone for winter, a few paper hearts
far behind the cards for Valentine's Day, cherry petals there and a visiting
robin for spring, a rabbit in the robin's place for Easter, warm globe lights,
fireflies and a yellow finch for summer, never cartoon props), a matching accent,
and decorations on the wall itself (section 2, the Christmas lessons).

---

## 1. The bar

The owner's words, which are the spec:

- "nice and appealing, pleasing to look at, where you get that holiday or
  seasonal feel, not cheap or cheesy"
- "Apple or Google design standards"
- "keep it happy colors" — with one exception the owner asked for by name:
  **Halloween is allowed to be spooky.** "all the halloween colors, the
  purples, neon green, orange, black... spider webs, spiders crawling on the
  screen, bats flying, spooky and really feels like halloween". Dark and
  moonlit is right for that season; gory never is, and the bar against cheap
  and cheesy still holds.
- "just want it to feel like you are immersed in that holiday or season fully"
- "keep the menu system clean and organized"

## 2. What we tried, and why it failed

| Attempt | What it was | Verdict |
| --- | --- | --- |
| 1 | Layered hill silhouettes (CSS masks) in dusk palettes, cards solid on top | Muddy, barely visible, and the dark reds read as "the whole world is on fire" |
| 2 | Flat illustrated scenes drawn by a generator script (barn, pumpkins, trees as circles) | "too cartoonish", "some of these shapes look too basic" |
| 3 | The same generator with organic shapes (noisy canopies, spruce silhouettes, fractal mountains) | "look like a 3rd grader made them in MS Paint in 2003" |
| 4 | **Real public-domain photos behind glass cards** | "looks better"; refined below, then shipped |

**The lesson: art is not something to generate.** Every premium product uses
professional photography or commissioned illustration. When we cannot
commission art, we use real photographs and public-domain fine art. Never
draw scenes in code, never use clip-art props (cartoon pumpkins, ghosts,
Santa hats), never use emoji as decoration.

**The one exception is a firework** (the 100-day celebration, New Year's
midnight and the soft burst in the New Year sky). It is light, not a picture
of a thing, and `drawBurst` in `streak.js` draws every one. Reuse it.

Santa's sleigh (`xmas.js`) is an outline from the picture model, not a drawn
scene or a cartoon prop. It glides whole, with no leg motion to fake, in the
strip between the top bar and the cards, for 14 seconds at set times and never
more than twice an hour.

Winter's cardinal (`winter.js`) is one still picture, so it never flies: wings
would need drawn frames. It hops up from behind a card's top edge, stands in the
empty stretch between the title and its button, turns around in mid hop and
drops back behind the card. One bird, one minute, four times a day, never on a
camera. The same file twinkles one bulb a minute on every strand of lights.

### Lessons from the fall build

Each of these cost at least one round with the owner, or would have shipped
a bug. Read them before the next season.

**How to work with the owner**
- **Show real candidates and let them pick.** The breakthrough was a
  contact sheet of 16 vetted, licence-clean images, plus trials of the best
  few behind the actual wall. The owner picked in one step. Guessing on
  their behalf burned three rounds.
- **Look at what comparable products do before designing** (section 3).
  "Look at what other apps do so we're not designing from scratch" came
  after two rejected designs.
- **Offer choices as real screenshots, never descriptions.** Offer a spectrum
  (a few looks per season) rather than one bet.

**What "done" means for a look**
- **Look at every combination full size before calling it done.** That's
  every look × all five themes, seasons off, night, reduced motion, the
  phone and Settings. When asked "have you
  looked at all of them?", the honest answer was no. Thumbnails and a
  sample hid these real bugs:
  - a menu from the gear (since replaced by Settings) opened *under* the cards (glass makes the top bar its
    own stacking layer);
  - the phone page spilled sideways, but only from 10 o'clock (a two-digit
    hour on the clock is wider);
  - empty checkbox rings vanished on light glass;
  - with reduced motion, resting leaves covered words forever;
  - Blue, Grey and Black were identical with a season on;
  - photos were soft (compressed too hard) and leaves were invisible
    (behind the glass, same colour as the photo).
- **Compare seasons-off against main pixel for pixel.** A seasonal change
  must not move a single pixel for a family that never turns it on.
- **Sharp beats small.** Never soften or downsize a photo to save bytes. The
  wall is a big screen seen up close, and the home network is fast.
- **Check that the moving parts can actually be seen.** Motion that nobody
  notices (leaves behind glass) is just cost.
- **Every surface belongs to someone.** Give each token a clear owner: the
  theme owns glass, wash and palette; the look owns photo, leaves and accent.
  When a look repainted everything, it flattened the five themes into one.

**Traps on the tooling side**
- **The browser serves stale CSS and JS.** Assets keep `?v=1.4.1` between
  releases, so a test browser can run old code against new files. Twice this
  looked like a bug that wasn't there. Clear the cache (Playwright:
  `Network.clearBrowserCache` + `setCacheDisabled` over CDP) before judging
  any change.
- **The demo only listens on this machine** unless started with
  `--host 0.0.0.0`. The owner couldn't open it from another device until
  that changed.
- **Windows checkouts convert to CRLF.** Multi-line find-and-replace in
  PowerShell silently matches nothing. Use an editor tool, or normalise line
  endings first, and verify every edit landed.
- **Commit, then run the full Python suite again.** The privacy scan only
  reads tracked files (it once read packed SVG path numbers as an IP
  address).

### Lessons from the Halloween build

**Motion has to be real**
- **Never fake an animation by squashing one shape.** The first bats were a
  single silhouette scaled on the Y axis to suggest a wingbeat, and the
  spiders slid along a CSS path. The owner's verdict: "can you make the
  crawling and flying animations better? maybe use something that already has
  that". Both now step through **drawn frames**: Google's animated Noto bat
  (15 of its 30 wingbeat frames) and the Bug.js spider (7 walking poses).
  Look for art that already contains the motion before animating anything
  yourself.
- **Strip a cartoon to its silhouette and it becomes a shape.** The Noto bat
  has a face and brown fur. Keeping only its alpha channel, painted in the
  look's colour, leaves a clean bat in flight with none of the emoji styling,
  and it goes through the same mask pipeline as every other shape.
- **Legs that move while the body is still look broken.** CSS cannot pause a
  step cycle in time with a keyframed path, so the crawling spider is walked
  from `hub.js` (`spiderWalk`): a turn, a dart, a pause, and the
  `.walking` class (the leg cycle) only while it is actually moving. The
  same applies to the one on the thread (`spiderDrop`), which drops in
  jerks, bounces and climbs back.
- **A resident beats a visitor.** The crawler first crossed the screen and
  left for 30 to 90 seconds: "too much time w/out a spider still". It now
  never leaves — short random hops, rests of a few seconds, the odd turn on
  the spot — and reads as something living on the glass. Visitors (the
  spider on its thread) are the exception, not the rule.
- **Ask for the count, don't guess it.** Five bats in front was "a tad less
  bat"; four is right. Sizes too: the crawler went up by a quarter on
  request. Ship the numbers where they are easy to change, and change them
  when asked rather than defending them.

**Readability and the glass**
- **The owner will want to see more of the photo than you think.** "make
  things more transparent so you can see more", for fall as well. Every
  theme's glass dropped about 14 points of opacity (Light 80 to 66, Soft 82
  to 68, Blue 70 to 56, Grey 68 to 54, Black 76 to 62) and the blur went from
  22px to 26px to keep small text clean. Check the empty checkbox rings and
  the struck-through calendar lines after any such change: they go first.
- **Wall sizes swamp a phone.** A 620px web covered the whole first card at
  390px. Every creature is now sized through one `--sn-k` factor that the
  phone block halves, scoped so a forced-Desktop TV keeps the wall's sizes.
- **Preview tiles need their own sizes too.** The same webs and bats at wall
  scale filled a 128px tile.

**What the review caught, and the rules that came out of it**
- **Anything driven from JS must survive its own failures.** One rejected
  animation used to unwind the whole loop with the `.walking` class still
  on, leaving a spider frozen on the wall with its legs cycling until the
  next reload — and it reads as decoration, so nobody would report it. Every
  move now ends in a `finally` that stops the legs and fixes the position,
  races the animation against a deadline (a stalled timeline never settles),
  and logs rather than dying quietly.
- **Ask what a guard means, not where it sits.** The stand-down check walked
  two fixed levels up the tree and read `display` there. Adding one wrapper
  to the markup would have inverted it silently — spiders wandering a
  night-dimmed wall. It now asks the element itself
  (`checkVisibility()`), plus `data-look` and the tab's own visibility.
- **Animate what the compositor can animate.** Stepping a sprite by its
  `mask-position` repaints on the main thread every frame; seven shadowed
  bats doing that all day is real work for the wall's i3. The strip now
  slides behind a window with `transform`, which looks identical and costs
  almost nothing.
- **A test that never runs the code proves nothing.** A reviewer put
  `throw` on the first line of both spider movers and the whole suite
  stayed green: the fake DOM had bailed long before. The motion is now driven
  through a recording `animate()`, which pins the leg cycle to the walking
  speed, the turn to the short way round, the clamp that keeps the whole
  drawing on screen, and that every finished animation is released.
- **Specificity decides who owns a rule.** The phone's web offsets (0,4,0)
  beat the Settings tile's own (0,3,0), so on a phone in October the preview
  tiles showed no webs at all. Every placement now says whether it means the
  wall (`body > .season`) or a tile (`.look-swatch`), and a guard fails
  on any that doesn't.
- **A tile is a preview, not a small wall.** `--sn-k` (the phone's shrink)
  inherits, so the same tile drew at half size in October and full size in
  September. Tiles opt out.

**Things that would have shipped broken**
- **A sprite sheet has three numbers that must agree:** the frame count in
  `steps()`, the `mask-size` percentage that shows exactly one frame, and
  the cells actually in the file — plus the cell's shape must match the box
  it paints into. A guard pins all four.
- **Walk up the DOM defensively.** `el.parentElement.parentElement` threw in
  a fake-DOM test when the markup moved; it now bails instead, and the
  spiders stand down rather than crashing the page.
- **The stale-CSS trap bit again.** Night mode looked broken (creatures on
  top of the gear menu) purely because the browser had cached the old
  stylesheet. Clear the cache before believing any seasonal bug.

### Lessons from the review pass (2026-09-22)

A second look at both seasons, after they shipped, found these:

- **The wall runs Firefox ESR, not Chrome.** Every earlier check was done in
  Chromium. Automation screenshots of Firefox (Playwright, headless or not)
  never paint `backdrop-filter`, so the glass looks unblurred there even on
  a bare test page: judge the glass in Chromium, and judge Firefox by
  looking at the wall itself.
- **Pausing a creature is not stopping it.** The night rule paused the far
  bats' flight, but the wingbeat runs on `b::before`, which the pause never
  named. Some bats hung mid-sky, flapping on the spot, every night. At
  night they now go, like the near layer.
- **Check how the real animal moves.** A spider on silk hangs head-down
  from the tip of its abdomen, and its legs are still while the silk pays
  out; the climb back is leg work. Ours hung head-up and "walked"
  down the air.
- **Mind the frame rate.** One bat stepped 15 frames in 0.19s, faster than
  the screen draws, so it dropped frames and stuttered. Keep a sprite's
  cycle at or under about 60 frames a second.
- **Leaves on a straight lane read as a conveyor.** Real leaves drift and
  tip. The rock is on `rotate`, not `transform`, so it stacks with the
  sway instead of replacing it.

### Lessons from the Thanksgiving build (2026-10-14)

- **A sliding strip under frosted glass flashes black.** The far bats beat
  their wings by sliding a 15-frame strip behind a one-frame window. A
  frosted card re-blurs whatever moves under it, and on the wall (Firefox)
  and a laptop it sometimes blurred the whole strip unclipped: a solid
  near-black bar the height of one bat across a whole row of the To-Do card
  ("black flickering on the whole row"). Recording the screen with GNOME's
  screencast never caught it; the owner's phone photo did. Anything under
  glass (the far bats and geese, and the spiders, which pass under the
  frosted top bar) now steps its MASK through the frames in a frame-sized
  box. Only creatures over the cards slide a strip. A guard pins both.
- **...and that was not the whole story: the live blur itself was the
  trouble.** After v1.10.3 the band kept blinking ("still glitching"). The
  owner's video showed a dark streaky band exactly one To-Do row tall, under
  crisp text, flashing for single frames. Anything moving under a
  `backdrop-filter` card makes the browser re-blur it every frame, and on
  the wall's Firefox and a laptop that re-blur sometimes painted a row of
  the card wrong. Since v1.10.4 wide screens use **still glass**: each look
  ships `seasons/glass/<look-id>.webp`, a small copy of its photo already
  blurred and saturated (`scripts/make-glass.py`), and every glass surface
  paints it with `background-attachment: fixed` at the photo layer's
  focal point and cover size, so it lines up with the photo around the
  cards. Nothing re-blurs, and the wall's GPU stops blurring four big
  cards every frame. The far creatures still fly; they pass behind the
  cards and show in the gaps. Phones keep the live blur (iOS ignores fixed
  backgrounds, and the phone layout scrolls). Night drops the copy (the dim
  filter can unpin a fixed background; night glass is solid anyway).
  Astra ranked this cause first; the strip fix alone did not hold.
- **Ask before taking motion away.** The first fix removed everything
  behind the glass; the owner: "I like them flying in the background
  though". Fix the cause, keep the look.
- **Never size a moving layer with `scale`.** It applies after the
  animation's translate, so a half-size flock only got halfway across.

- **The owner would rather have every good photo than a strict five.**
  Offered a swap ("replace Corn Shocks with Vine Rows?"), the answer was
  "why not just have all backgrounds". Add strong candidates as extra looks
  instead of replacing; the picker scales.
- **Show choices where the owner can see them.** Side-by-side pictures
  ("now" on the left, "option" on the right) and a short GIF of any motion,
  opened on the Mac with `open` and saved to `~/Downloads/<season>-picks/`.
  A file card in the chat alone was missed ("where do I see this").
- **Recording the wall's screen does not catch every glitch.** Nine
  minutes of GNOME screencast showed nothing while the owner watched the
  bar flicker. A phone photo or slow-motion video from the owner is the
  real evidence; ask for one early, plus where on screen and what colour.

### Lessons from the Christmas build (2026-10-14)

- **The owner wants the season ON the wall, not just behind it.** "Drape
  christmas lights around things, put frost on things", "I really want you
  to feel immersed in the holiday/season", "for all of the themes quite
  frankly". A photo behind glass is the backbone; decorations that touch
  the interface are what make it feel lived in: things hang from the top
  bar, settle on the card tops and creep into the card corners. They live in
  `.topbar::before/::after` and `.card::before/::after` (cards become
  `position: relative` only while such a season paints; every absolutely
  placed child inside a card already has a closer containing box, checked).
  Each is `pointer-events: none` and painted by tokens with a neutral
  default on `:root`. Christmas: a strand of bulbs under the top bar (the
  bloom on `::before` breathes, opacity only), frost from a public-domain
  photo of ice on glass turned into an alpha mask in two opposite card
  corners, and a drift of snow along each card's top edge. Halloween: a
  neon strand and quarter cobwebs (spider-web.svg centred on the corner) in
  the corners words rarely reach, bottom right and top right. Fall and
  Thanksgiving: a garland (`leaf-garland.webp`, `harvest-garland.webp`), 30px
  tall at most and still. `finish_trim.py --trapped` opens the black shut in
  between the leaves and the cord.
- **A dark wash turns yellow into brown.** Fall's `--sn-haze` on the dark themes
  puts golden light back over the photo. Lighten the photo, never the wash or
  the card: the haze sits under the cards' tone cap, so words keep their contrast.
- **Halloween on the light themes** gets its own haze, plum above and orange
  below. The purple and green one washed out to lavender there.
- **A room in the photo keeps its weather outside**: Reading Nook, Harvest Table
  and Pie Window have no far leaves, geese or rain. Add a new indoor look to that
  list in `styles.css`.
- **Season colours, said plainly by the owner:** Christmas red, green,
  white and gold; Halloween neon orange, neon green, purple and black; fall
  reds, ambers and golds. The strands use exactly those.
- **"A bit dull" means bigger and hotter.** The first bulbs were 8px with a
  faint halo on every other one. They now have white-hot centres, a glow
  on every bulb and a wider bloom that breathes. The top bar gained 16px of
  margin so the bulbs hang clear of the section titles.
- **On the wall the cards cover most of the photo.** At 1880px only the
  strip under the chores and a little under the cameras is open photo. A
  glow placed behind the cards never showed, so the photo's own lights
  (lit windows, a fire, string lights; `light` in the registry, in photo
  fractions) glow OVER the cards, wide and faint, like a lamp seen through
  frosted glass. hub.js maps each point through the same cover crop as the
  photo layer (`snCoverMap`), so it lands on its light at any screen size.
- **Indoor looks keep the snow outside.** A tree in a living room with snow
  falling on it reads wrong. `indoor: true` hides the snow, or, with
  `panes`, clips the far snow to the window glass (a `clip-path: path()`
  built from the panes). The cards hide most of a window on the wall, and
  the owner asked whether the snow outside was "really visible": it was
  not (a few 2px white dots on a white snowy view). A window look also
  gets its own heavier fall (`.sn-snow.pane`, 90 flakes of 4 to 8px) fitted
  to the panes' box so every flake falls past the glass, with a soft grey
  edge, because white flakes vanish against bright snow.
- **Snow is soft dots, not snowflake symbols.** Six-armed flakes read as
  confetti at wall distance. 64 far and 28 near flakes, seeded, so every
  load gets the same snowfall; the phone shows about a third.
- **Sources that worked:** USFWS Alaska and Yellowstone NPS cabins (public
  domain), pre-2017 Unsplash files on Commons, a White House holiday photo
  for the fireside (public domain), and a 1916 Kustodiev painting for the
  colourful look the owner asked for ("some colorful options that aren't
  super real life looking"). A fire that fills the frame was rejected
  ("washed out and like the whole screen is on fire"): a fireplace needs
  its room.

### Lessons from the season audit (2026-12-22)

- **Still trim never sits on a word.** It is there all day. Two settled leaves
  covered "in 3 days" and the W of "Wallet", and frost was strongest behind
  each card's name. Hang still pieces in the padding, above the card's edge or
  in a stretch no card writes in, and check them on a chores card, a calendar
  day and the To-Do card, on the wall and a phone.
- **A creature on a camera reads as something in the yard.** The spiders keep
  off camera tiles (`spiderNoGo` in hub.js). Anything new that wanders does too.
- **Small dark birds over small print read as bugs.** The geese fly behind the
  cards, bigger, through the open band under the cameras.
- **Check the far view too.** The room sees it most of the day. What hangs from
  the top bar moves to the top of the screen there, the clock card is clearer
  glass, and everything that falls passes behind it.
- **The light and weather follow the real day** (`sky.js`). `--sn-day` cools
  or warms the photo, never under a card's glass (small gray words sank below 4.5
  to 1). It is blended (`soft-light`), so it colors what is lit and leaves black
  black: laid flat, it turned every night picture brown after sunset. And
  `data-sky` is `snow`, `rain` or `wind`, one at a time. New weather has to last
  five minutes before the wall believes it. Look at a new picture at 7 in the
  morning and 9 at night, and an outdoor one in the rain.
- **The whole picture shows twice an hour** (`picture.js`): the cards all but
  go for a few seconds. So the middle of a photo is seen too, not only the
  strip under the cameras. Look at each new picture that way (Settings, Screen,
  Show me).
- **Look at a photo's corners at full size.** Pumpkin Patch shipped with a
  signature in one.

### Before the next season

Read everything above first. Then, in order:

1. **Window:** month/day, inclusive. List a short holiday before the broad
   season it sits in. A winter season after Christmas ends on [2, 29].
2. **Photos and made pictures:** 10 to 15 vetted candidates on one contact
   sheet (section 5 rules). Making some in ComfyUI is a standard step for
   every season (the owner: "make sure comfy is part of our process"), next
   to real photos where good free ones exist. Then side-by-side wall screenshots at 1880px in Firefox. Ship
   most of the good ones; the owner picks fast from pictures and "your top
   8, run with them" is a fine answer.
3. **Motion:** real motion that suits the season (section 4). Nothing with
   drawn frames slides a strip under frosted glass. Every photo needs its
   `seasons/glass/` copy (prep-season-photo.py writes it).
4. **Decorations on the wall:** the season's own touch on the top bar and
   the cards (see the Christmas lessons), in the season's colours. ComfyUI
   makes these too ("can also use it for smaller elements"): ask for the
   piece on pure black and cut it out with `art/finish_trim.py`.
5. **Accent and mark:** from the photo; a Phosphor (MIT) or CC0 mark,
   or the outline of one of the season's own cut-out pieces, credited.
6. **Tests:** its prefix in `_SEASON_SHAPE_TOKENS` (`test_static.py`), its
   dates in `theme.test.mjs`, every new token defaulted on `:root`.
7. **Every combination at full size** (section 6, step 6), then the three
   Claude review agents and an Astra review, then the owner's eye on the
   wall before calling it done.

## 3. What other products do

Surveyed before settling on this design (2026-09):

- **Apple.** macOS dynamic wallpapers are one photographed scene at several
  times of day; Apple TV aerials have day and night variants; StandBy shows
  photos. Apple never puts holiday skins on its UI. Season is carried by
  light and landscape.
- **Google.** Calendar's twelve monthly header illustrations were drawn by a
  named illustrator (Lotta Nieminen) and say the season through palette, not
  props. Nest Hub's photo frame uses curated photography and fine art.
- **DAKboard** (the closest product to this one). A photo background with a
  per-block blur and an adjustable dark gradient overlay so text over a busy
  photo stays readable.
- **Skylight, Echo Show, Samsung Family Hub, Aura, Cozyla.** Photos and
  curated art. Holiday flavour is small accents, not a costume. The clip-art
  end of the market (some Mango Display templates, Etsy screensaver packs,
  licensed cartoon characters) is exactly what we avoid.

Patterns we copied: real photos, a readability layer between the art and the
UI, day and evening moods of one image (a light and a dusk wash per theme), automatic by date with a manual
pick from thumbnails. Pitfall we weigh: animation over the UI. Our leaves
started behind the glass and nobody could see them, so they now drift over
the cards, kept few, small and slow (see Motion below).

## 4. Visual standards

**Image**
- A real photograph or public-domain artwork. The one exception is AI-made looks (section 5), picked by the owner.
- Calm and happy: the season shown through subject and light. Sunlit gold,
  soft fog, backlit leaves. No red washes, no gloom, no clip-art props.
- Immersive: it fills the screen (`cover`), not a strip at the bottom.
- Sharp: the original must be at least 2560px wide, shipped at 2560px, never
  softened. A photo that is soft by nature (fog, a blurred background) still
  needs its subject in focus.
- It must survive being cropped: the wall shows the whole frame, a phone in
  portrait shows roughly the middle third. Set the look's `--sn-pos` to its
  focal point.

**Readability layer** (the wall is a working tool first)
- A **wash** over the photo: a light, airy gradient for Light/Soft and a
  deeper dusk gradient for Blue/Grey/Black. The same photo serves both.
- **Glass** for everything on top: cards, their buttons, the section titles
  and the top bar get a translucent fill (`--glass`) and
  `backdrop-filter: blur(22px) saturate(1.35)`. Below about 70% opacity,
  small details (empty checkbox rings, streak pills) disappear over busy
  photos. Check them.
- **The cap.** `--sn-cap` bounds the photo behind a card, a brightest on the dark
  themes and a darkest on the light ones (`--sn-cap-mode`), and the small grays
  (`--dim`, `--faint`) get stronger while a look paints. Before it, "Humidity" over
  a sunny sky sat at 2 to 1. Phones and iPads blur live, so there `--sn-tame`
  sets the same bound inside the blur. These belong to the theme, so a new look needs nothing.
- **The theme owns the glass and the wash; the look owns the photo.** Every
  theme keeps its character with a season on ("they should still work with
  the seasons on"): Light is 80% white glass, Soft 82% warm cream, Blue 70%
  navy, Grey 68% neutral grey, Black 76% near-black over the deepest dusk.
  Ink, borders and every other colour stay the theme's own. A look sets only
  its photo, focal point, leaf colours and accent; a test fails if a look
  sets a theme-owned token. (An early version let the look repaint
  everything, and Blue, Grey and Black all turned into one charcoal.)
- **Night:** the night dim stops the glass from blurring, so from 22:00 to
  06:00 the glass goes nearly solid (94% of the theme's surface).
- Never put `backdrop-filter` on a fixed or sticky element (iOS tap bug, see
  CLAUDE.md). Glass rules live in `:where()` so sections with their own card
  colour (today's calendar header, the weather sky) keep it.

**Colour**
- The accent comes from the photo (aspen gold, rust, maple orange), in a
  lighter tone for dark themes and a deeper one for Light/Soft so it reads on
  white glass.
- Cards stay in the theme's own colours. The photo carries the season.

**Motion**
- Transform and opacity only, whatever moves.
- **Two ways to move something, and they are not interchangeable.**
  *CSS keyframes* suit anything that travels a fixed path on a loop: the
  leaves, the bats crossing the sky, the corner webs (which never move at
  all). *A sprite sheet stepped by `mask-position`* gives real drawn frames
  (a wingbeat, a walk cycle). *A small JS walker* (`hub.js`'s `snMotion`)
  is for anything whose limbs must keep time with its body, or whose path
  should look unplanned: each move is one Web Animation, so the compositor
  still draws the frames. A JS-walked creature must stand down whenever its
  layer is hidden (no look, night, reduced motion, a background tab) and park
  off-screen, so a browser without `element.animate` shows nothing at all.
- **Two depths** (the owner's idea): four near leaves (22 to 44px, shadowed)
  drift over the cards, clear of the chores column (a Settings tile shows six), and six far leaves (16 to 24px, slower, no shadow)
  fall inside the photo layer, behind the glass, so a card they pass behind
  blurs them. Size, speed and blur together read as depth.
- **How a leaf moves:** it falls, drifts a little sideways on its own
  `--drift` (no dead-straight lanes), sways, and rocks in 3D on the CSS
  `rotate` property (`sn-rock`), timed apart from the sway so the two never
  lock into one beat. The rock stops short of edge-on, so a leaf never
  blinks out.
- **Night:** the near layer is hidden (the night dim makes `.wrap` its own
  stacking layer, which would put the top bar and gear menu under the
  leaves) and the far leaves pause. Halloween's far bats go at night too
  (paused, some stopped mid-sky with their wings still beating).
  **Reduced motion:** the near layer is hidden (still leaves would rest on
  the same words) and the far ones rest behind the glass.
- The near leaves drift **over the cards** in their own layer (`.season-fx`, last in
  `<body>`). Behind the glass they were nearly invisible ("the leaves
  falling are a bit hard to see"), and the same gold as the photo hid them
  further. The layer never takes a tap, stays under the top bar and every
  menu and overlay, and stops above the phone's tab bar. Keep it to a
  handful of slow shapes, so it reads as weather, not as noise over text.
- **Watch the far layer on the wall.** Anything moving behind a glass card
  makes that card re-blur while it moves. The cost couldn't be measured off
  the wall itself, so check it there: if the wall stutters with a look on,
  pause or drop the far layer on wide screens first.
- **Never blend a layer on something as big as the screen, once per card.**
  The still glass painted its six layers, one blended (the tone cap), on
  every pane's screen-sized fixed box. A blended layer is drawn apart at its
  full size first, so a scroll paid for about fifty screens a frame. In the
  wall's own Firefox build (a hidden copy, drawing on the CPU) a frame took
  about 3 s with the blend and 0.3 s without. `hub.js` (`bakeGlass`) now has
  the browser paint that stack once, into one SVG picture, and the panes
  show the picture: same pixels, one plain layer. A new look or theme goes
  back to the live stack until its picture is ready.
- **While anything scrolls, the loops hold still** (`hub.js`, `scrollHold`):
  snow, lights, creatures and the laundry drum stop where they are and go on
  from the same spot about a fifth of a second after the scroll rests. They
  are stopped by a class on the element (`scroll-held`), and a creature's
  scripted move by pausing it. Never `pause()` a CSS animation: that takes it
  away from `animation-play-state` for good, which is what stops the leaves and
  fog at night. Nothing is different at rest.
- Each near leaf gets a small soft drop shadow so it lifts off a photo of the
  same colour. Never blur a moving layer: a blurred moving element makes the
  wall's small GPU (an i3 iGPU) re-blur it every frame.

**Mark**
- A small silhouette beside the wordmark in the accent colour (a leaf for
  fall). One per look, from a licensed icon set.

**Menu**
- The gear opens Settings, and everything is under **Look**: Off, Follow the
  calendar or Keep one look, then one season's tiles at a time, each with a
  live preview, a name and a credit.

## 5. Sourcing and licences

This repo is public and MIT licensed, so every file must be redistributable.

**Use**
- **US federal works** (National Park Service, US Fish and Wildlife, NASA):
  public domain. Wikimedia Commons hosts many NPS photos in full resolution.
- **Wikimedia Commons** files marked CC0 or public domain, after checking
  the licence review on the file page.
- **Museum open access, CC0:** Art Institute of Chicago, The Met, National
  Gallery of Art, Cleveland Museum of Art, Smithsonian. Great for
  illustration-style looks: Hiroshige and Hokusai woodblock prints, Monet,
  Van Gogh, the Hudson River School.
- **Unsplash photos uploaded before June 2017** (CC0 at the time), which
  Commons mirrors as "(Unsplash)" files.
- **Icons and shapes:** Phosphor (MIT), Twemoji (CC-BY 4.0), and
  public-domain or CC0 drawings from Wikimedia Commons, credited.
- **Animation frames:** Noto Animated Emoji (CC-BY 4.0, Google) and the
  Bug.js spider sprite (MIT-style; the original Screen Bug is WTFPL). Both
  ship here as silhouettes: alpha only, so the look paints them. Game-icons
  (CC-BY 3.0) is fine too. OpenGameArt has CC0 sprite sheets, but most are
  pixel art and read as cheap on a 1920px wall.

**AI-made pictures from a permissively licensed model (Christmas, New Year's, winter, Valentine's Day, birthdays, spring, Easter, summer, July, fall, Halloween and Thanksgiving so far)**
- Allowed since 2026-11-26, made on the owner's request, because the
  public-domain Christmas photos were not festive enough. The first looks,
  `christmas-santa-moon` and its neighbors, were made with FLUX.2 klein 4B (Black
  Forest Labs, Apache 2.0) and upscaled with SeedVR2 (Apache 2.0), both run
  locally. Only a model whose licence lets us redistribute its outputs
  qualifies (Apache 2.0 or similar). Check the licence of the exact model
  and its upscaler, and write both in the CREDITS.md row with the date.
- The owner always picks from a contact sheet. Never ship a generated
  picture they have not chosen.
- The prompt and seed of every kept picture are in
  [`art/recipes/`](../art/recipes/), and [`art/README.md`](../art/README.md)
  has the requirements (festive, red, green and gold, lit windows) and the
  steps to remake or add one.
- Put the subject where the wall is empty: low on the left, a fifth of the
  frame wide. The cards cover the middle, so a Santa or a sleigh in the center
  shows as a red blur. The first four Christmas pictures did, and were remade
  on 2026-12-22. Phones still find it, because `--sn-pos` points at it.
  When it lands too far right, crop the left and top away
  (`prep-season-photo.py --crop`, kept as `crop` in the recipe) and place the
  light points after it.
- Check every image for AI flaws before it goes on the sheet: no people, no
  text or logos, no duplicated or impossible objects (extra legs, melted
  hands, mugs that merge into the table, a lamp with two bulbs).
- Credit line on the tile: "Made with FLUX.2 (AI)", so nobody mistakes it
  for a photograph. Prepare, credit, register and style them exactly like
  any other look (section 6); generated 3072px pictures still get the
  2560px prep, and the `light` points are measured on the picture itself.
- The older rule stands for everything else: never draw scenes in code.

**Avoid**
- Freepik and Vecteezy: their free licences forbid redistributing the file.
- The current Unsplash, Pexels and Pixabay licences: free to use, but they
  forbid "compiling" the images into a similar service. That's a grey area
  for a public repo, so don't use them.
- Kawase Hasui and other 1920s–30s Japanese prints: US copyright was likely
  restored under URAA and may still apply.
- **LottieFiles' "simple licence"** animations: free to use, but the terms
  forbid redistributing them in a competing library, the same grey area as
  today's Unsplash. Google's Noto animations are CC-BY and fine.
- Anything share-alike (CC-BY-SA) or non-commercial (NC).

Every file in `static/seasons/` gets a row in `static/seasons/CREDITS.md`:
file, title and creator, source link, licence, and what we changed. A test
fails if one is missing.

**Candidates already vetted for later** (all CC0 or public domain; details
in the 2026-09 sourcing notes): Jasper Cropsey *Autumn on the Hudson* (NGA),
Hiroshige *Maples at Mama* (Met), Tosa Mitsuoki *Autumn
Maples with Poem Slips* screen (AIC), Aaron Burden maple canopy on blue sky (Unsplash 2015,
CC0), Shenandoah NPS rolling hills. Tried and retired on 2026-12-22, because
they turned to mud behind the cards: Inness *Sunny Autumn Day*, Fredrickson
"Trees in Fall", Cheung's cranberry harvest and Budimaier's vine rows.

## 6. Adding a look or a season

1. **Find the image** under the rules above. Download the original and
   write down its title, creator, source URL and licence.
2. **Prepare it:** `pip install pillow`, then
   `python scripts/prep-season-photo.py original.jpg <look-id>`. That writes
   `static/seasons/<look-id>.webp`: 2560px wide, converted to sRGB,
   re-encoded and stripped of metadata, and also its still-glass copy
   `static/seasons/glass/<look-id>.webp` (`scripts/make-glass.py`; run it
   by hand with the look id if you ever replace a photo another way). **Never soften it or make it narrower
   to save bytes.** We tried that on the aspen photo and the wall showed it
   as blur ("some of the pics look blurry"). The hub runs on the home network
   and fetches each photo once per release, so ~2 MB for a leafy photo is
   fine. If a file tops the 2.6 MB guard, lower `--quality` to 76 first. The
   source needs to be at least 2560px wide; smaller originals will look soft.
3. **Credit it:** add a row to `static/seasons/CREDITS.md`.
4. **Register it** in `theme.js`'s `SEASONS`. Give it a name, a blurb and a
   credit, and mark one look per season `default: true`. A new season needs
   its date window. List a short holiday (Halloween) *before* the broad
   season it falls inside (fall), because the first window that matches wins.
5. **Style it** in `styles.css`. Copy an existing look's two blocks: the
   dark-theme block first (photo `--sn-scene`, its glass copy `--sn-glass`,
   focal point `--sn-pos`, leaf
   colours, accent), then the light-theme block (just the deeper accent).
   Add the `.season-mark` rule (one per look, or one for the whole season by
   prefix, as Halloween does). Each season's moving things are shown by its
   own prefix: `data-look^="fall-"` shows `.sn-leaves`,
   `data-look^="halloween-"` shows `.sn-haunt`. A new season needs its own
   set, shown the same way, coloured by tokens set once on a
   `:root[data-look^="<season>-"]` block, and added to
   `seasonFxHtml` in hub.js so both layers carry it. Size anything new
   through `var(--sn-k, 1)` so the phone block can shrink it. Don't touch
   the glass, wash or any surface colour: those belong to the theme. `test_static.py` fails until every look
   token is there, and if a look sets a theme's token.
6. **Check it with your own eyes**, on the demo (`DEMO=1`), at full size:
   - every look × all five themes (Light, Soft, Blue, Grey, Black) at
     1920×1080, and seasons off in all five (it must match main exactly);
   - night mode (add `is-night` to `<body>`) and reduced motion;
   - a phone width (390px and 360px), with a two-digit hour on the clock
     ("12:59:59pm" is the widest; a narrower time hid an overflow);
   - Settings open, on Look and one other group;
   - chores (also while editing), to-dos, the calendar (month, week and one day)
     and one person's page, opened;
   - the empty checkbox rings, the streak pills, the section titles and the
     top-bar text.

   A thumbnail grid is not a review.
7. **Run the gauntlet** in `docs/adding-a-feature.md`. Run the full Python
   suite again **after committing**, because the privacy scan only reads
   tracked files.

## 6b. House looks (a family's own photos, outside this repo)

This repo is public, so it ships only art anyone may redistribute (section
5). A house may also want photos whose licences allow use on its own wall
but not redistribution, such as Pixabay, Unsplash or Pexels pictures; the
owner asked for exactly that style ("still need better christmas images,
more like these": lush storybook cabins, cozy lit rooms, sleighs of gifts).
Those live in the deploy's **private overlay**, never here:

1. Prepare each photo into the overlay's
   `src/family_hub/web/static/seasons/house/` folder:
   `python scripts/prep-season-photo.py original.jpg christmas-house-<name> --out-dir <that folder>`
   (writes the photo and its `glass/` copy there).
2. List them in the overlay's `seasons/house/looks.js`, replacing the
   engine's empty one: `window.FH_HOUSE_LOOKS = [ { id, season, name,
   blurb, credit, file, pos, accent: [dark, darkInk, light], light,
   default } ]`. The id must start with the season's prefix
   (`christmas-`), so every rule of that season (snow, lights, frost)
   applies. `light` works as in the registry (lit windows, fire, string
   lights, `indoor`, `panes`).
3. Credit each file in the overlay's `seasons/house/CREDITS.md` (source page
   and licence). The engine's tests, run on the merged tree at deploy, fail
   on a photo without a credit row or a glass copy.

theme.js merges the list before first paint (`mergeHouseLooks`): house
looks come first in their season, `default: true` makes one the season's
default, and each look's CSS tokens are written into one `<style>` element.
A malformed entry is skipped with a console warning, and every value that
reaches CSS (file name, focal point, colors) must match a strict pattern;
`light` must be fractions of the photo or it is dropped. The light-theme
accent carries white text, so pick one dark enough (a pale one warns).

## 6c. The opened pages

Chores, to-dos, the calendar and one person's page wear the look too (the owner:
"if a holiday's applied, you see it in those when you open it too"). Settings, the
cameras and embedded panels stay solid. How it is done:

- **The same picture, not a second one.** `openOverlay` puts `look-page-open` on
  `<body>`, the page goes clear, and the main page's own `.season` layer shows
  through. The main page is hidden with `visibility`, never `display: none`, so the
  cameras play on and everything keeps its size. The class comes off before the focus
  goes back, because a hidden button cannot take it.
- **Calmer.** Nothing settles on the cards (frost, webs, leaves), nothing passes in
  front of them, and the piece in the corner is off. Everything in the photo layer
  stays, behind the cards: the far snow or leaves, the bats and geese (the owner likes
  them flying by), the webs and the fog. The photo's own lamps still glow.
- **The lights or garland** hang from the top of the screen, right of the home pill
  (`.page-trim`). Each rule that hangs one names `.topbar` and `.page-trim` together,
  so a new season gets both; a test fails if one is left out. The trim is part of the
  page and scrolls away with it, so it never passes over a word.
- **Every word needs glass under it.** Cards have it. Anything else that writes on an
  opened page wears `page-glass` in its markup: the day bar, the add row, the month
  grid, the edit lists, a "couldn't load" line. It gets the same still pane or live
  blur as a card. One pane for the whole month, never one for each day.
- **The glass is about half as clear as the main page's** (`--page-tint`), and words in
  color lean a little toward the ink (`--page-name`, `--accent-text`, `--warn-text`,
  `--crit` on `.look-page`). Names and amber fell to 3.3 to 1 over the busiest photos
  without it. A test holds them at 4.5 to 1 at the photo's cap.
- **Do not fade words to say "less important".** Opacity is fine on a solid page and
  unreadable over a photo.
- **No transform, filter or contain** on anything around the glass, as on the main
  page. A test walks the pages' own boxes. Never put the class on a `<details>`: a
  closed one hides its pane.

## 7. How it works (reference)

- `theme.js` owns the registry, the prefs (`fh.season`, `fh.look.<season>`,
  `fh.lookPin`) and the derived `data-look` attribute on `<html>`. A pinned
  look wins over the date; with no pin the calendar decides. It stamps them before
  first paint, and `tickClock` in hub.js re-derives them when the date turns.
- `hub.js` mounts two layers: `.season` (the photo, the far leaves, the webs
  and the far bats) as the first child of `<body>`, and `.season-fx` (the
  near leaves, the near bats and the two spiders) as the last. It builds the
  Settings tiles from the same markup. `spiderWalk` and `spiderDrop` walk
  the two spiders through `snMotion`, which also decides when they stand
  down (no look, night, reduced motion, a background tab). Christmas and
  winter add the snow (`seasonSnowHtml`, both layers), Valentine's Day its hearts
  (`seasonHeartsHtml`), spring and Easter their petals (`seasonPetalsHtml`), and summer its seeds and
  fireflies (`seasonSeedsHtml`, `seasonFliesHtml`), all in the far layer only. `placeSeasonLights`
  (any look with a `light` entry)
  fills `.season-fx .sn-lights` with glows over the photo's own lights and
  keeps an indoor look's snow outside; it re-runs when the look, the layout
  or the window size changes.
- `styles.css` sets the tokens. The theme owns `--glass`, `--glass-edge`,
  `--sn-wash` and the palette; each look owns the rest:

  | Token | What it is | Set by |
  | --- | --- | --- |
  | `--sn-scene` | the photo | look |
  | `--sn-pos` | where the photo is anchored | look |
  | `--sn-leaf-1`…`4` | the leaf colours (fall) | look |
  | `--sn-bat`, `--sn-spider`, `--sn-web`, their glows | the creature colours (Halloween) | season block |
  | `--sn-haze` | coloured light over the photo, under the wash | look or season block |
  | `--sn-snow`, `--sn-snow-shade` | the snowflakes and their faint edge (Christmas and winter) | season block |
  | `--sn-frost`, `--sn-drift`, `--sn-drift-shade` | frost in the card corners, snow on the card tops (Christmas and winter) | season block, per light/dark theme |
  | `--sn-card-web` | the cobwebs in card corners (Halloween) | season block, per light/dark theme |
  | `--sn-strand`, `--sn-strand-glow` | the strand of lights under the top bar and its bloom | season block |
  | `--sn-k` | one scale for every creature (the phone halves it) | theme-wide, per breakpoint |
  | `--accent`, `--accent-ink`, `--accent-soft` | the accent, matched to the photo | look (light- and dark-theme tones) |
  | `--sn-wash` | the gradient over the photo | theme |
  | `--glass`, `--glass-edge` | the frosted cards | theme |
  | `--ground`, `--surface`, `--ink`, … | the usual palette | theme |

  The scene paints the wash, then the photo, then the ground colour.
- `/seasons/` is served `no-cache`, so a photo swapped under the same name
  reaches phones after a release.
