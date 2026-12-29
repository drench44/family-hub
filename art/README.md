# Art: how every made picture in this repo is remade

Several kinds of picture in family-hub were made with a local image model, and
the README pictures are built from the demo. This folder holds everything
needed to remake any of them after the app or its look changes: the exact
recipes, the scenes the owner picked, the scripts, and the requirements and
lessons from making them the first time. Read the lessons before making new
ones; each was learned the hard way.

| What | Where it ends up | Recipe | Finish step |
|---|---|---|---|
| Christmas looks (16) | `static/seasons/christmas-*.webp` | `recipes/christmas-looks.json` | `scripts/prep-season-photo.py` (with `--crop` and, for the moon, `art/add_sleigh.py` first, when the recipe has a `crop` or `sleigh`) |
| New Year's looks (9) | `static/seasons/newyear-*.webp` | `recipes/newyear-looks.json` | `scripts/prep-season-photo.py` |
| Winter looks (11) | `static/seasons/winter-*.webp` | `recipes/winter-looks.json` | `scripts/prep-season-photo.py` |
| Halloween looks (11), Thanksgiving looks (6), fall looks (3) | `static/seasons/halloween-*.webp`, `thanksgiving-*.webp`, `fall-*.webp` (the AI ones in `CREDITS.md`) | `recipes/halloween-looks.json`, `thanksgiving-looks.json`, `fall-looks.json` | `scripts/prep-season-photo.py` |
| Summer and July looks (15) | `static/seasons/summer-*.webp`, `july-*.webp` | `recipes/summer-looks.json` | `scripts/prep-season-photo.py` |
| Easter looks (4) | `static/seasons/easter-*.webp` | `recipes/easter-looks.json` | `scripts/prep-season-photo.py` |
| Spring looks (9) | `static/seasons/spring-*.webp` | `recipes/spring-looks.json` | `scripts/prep-season-photo.py` |
| Valentine's looks (3) | `static/seasons/valentine-*.webp` | `recipes/valentine-looks.json` | `scripts/prep-season-photo.py` |
| Birthday looks (6) | `static/seasons/birthday-*.webp` | `recipes/birthday-looks.json` | `scripts/prep-season-photo.py` |
| Birthday trim (the flags, three balloons) | `static/seasons/flag-garland.webp`, `balloon-*.webp` | `recipes/birthday-trim.json` | `art/finish_trim.py` |
| Santa's sleigh (an outline CSS colors) | `static/seasons/sleigh.webp` | `recipes/christmas-trim.json` | `art/finish_trim.py` |
| Winter trim (icicles, the cardinal) | `static/seasons/icicles.webp`, `cardinal.webp` | `recipes/winter-trim.json` | `art/finish_trim.py` |
| Fall trim (the leaf and harvest garlands, ground fog, the eyes) | `static/seasons/leaf-garland.webp`, `harvest-garland.webp`, `ground-fog.webp`, `eyes.webp` | `recipes/fall-trim.json` | `art/finish_trim.py` |
| Special day trim (Thanksgiving Day's pie and steam) | `static/seasons/pie.webp`, `steam.webp` | `recipes/day-trim.json` | `art/finish_trim.py` |
| Corner pieces (one for each season, and a birthday's cake and balloons) | `static/seasons/corner-*.webp` | `recipes/corner-pieces.json` | `art/finish_trim.py --solid` |
| Summer trim (the finch, the dandelion seed) | `static/seasons/finch.webp`, `dandelion-seed.webp` | `recipes/summer-trim.json` | `art/finish_trim.py` |
| Easter trim (the string of eggs, the rabbit, the egg by the name) | `static/seasons/egg-garland.webp`, `bunny.webp`, `easter-egg.webp` | `recipes/easter-trim.json` | `art/finish_trim.py` |
| Spring trim (the branch, three petals, the blossom by the name, the robin) | `static/seasons/blossom-garland.webp`, `petal-*.webp`, `blossom.webp`, `robin.webp` | `recipes/spring-trim.json` | `art/finish_trim.py` |
| Valentine's trim (the garland, three paper hearts) | `static/seasons/heart-garland.webp`, `paper-heart-*.webp` | `recipes/valentine-trim.json` | `art/finish_trim.py` |
| New Year's trim (glitter, confetti) | `static/seasons/glitter-corner*.webp`, `confetti-edge.webp` | `recipes/newyear-trim.json` | `art/finish_trim.py` |
| Weather skies (28) and the clouds, mist and lightning over them | `static/sky/*.webp` | `recipes/weather-sky.json` | `art/finish_sky.py` |
| Calendar day pictures (10: a cake, a tree, a pumpkin and so on) | `static/cal/*.webp` | `recipes/calendar-pictures.json` | `art/finish_calendar.py` |
| Streak badge (1) | `static/badges/seal.webp` | `recipes/streak-badge.json` | `art/finish_trim.py --solid` |
| Demo camera stills (4) | `static/demo-cams/*.webp` | `recipes/demo-cameras.json` | `art/finish_cameras.py` |
| Kitchen scenes (10) | `art/kitchen/*.jpg` | `recipes/kitchen-scenes.json` | `art/find_screen.py` |
| Pictures for the README and the docs | `docs/kitchen.webp`, `docs/gallery/`, `docs/hub.png`, `docs/phone.png` | `art/gallery.json` | `art/make_gallery.py` |

## After a change to the app: rebuild the README pictures

One command, from the repo root, in a Python that has the app's requirements
plus Playwright (`pip install playwright`, then `python -m playwright install chromium`):

    python art/make_gallery.py

It starts the demo itself, photographs it in each look of `art/gallery.json`,
pastes each shot onto its kitchen screen and writes `docs/hub.png`,
`docs/phone.png` and `docs/gallery/`. `--only christmas phone` redoes just
those. To show a different look, theme or scene, edit `art/gallery.json`;
`docs/looks.md` lists the shots by name, and `tests/test_art_gallery.py` checks
that every shot names a scene and a look that exist and that the page shows
each one.

**The README keeps four pictures, each showing something different**: the hub on a
kitchen screen, the screen itself big enough to read, the phone, and the 100-day
celebration. The owner: "I don't think we need 20 pictures that look nearly
identical." A new picture goes in `docs/features.md`, beside what it shows.

What the script holds to, and why:

- **Never stretched.** The browser window is set to the exact shape of the
  screen it lands on (about 1920x1150). The first previews pasted a tall
  full-page screenshot into a wide screen and looked squashed.
- **Zoomed in.** The picture is cropped so the screen is half its width
  (`zoom` 0.5). The owner asked for this: "Maybe want to zoom in a bit."
- **Daytime.** The hub dims itself from 10pm to 6am. The demo and the browser
  both run in a time zone where it is late afternoon now (`hour` 16), so a
  late-evening run is not gray, and relative times (the washer's minutes left)
  stay right. Pinning the browser's clock instead made the washer read "553
  min". The script stops if the page is still dimmed.
- **Real camera pictures** show in the camera cards (the demo stills), led
  by the driveway. A camera looking out from inside the front door looked
  odd to the owner, so that still was retired.
- **A lit screen.** The shot is brightened a little (`glow`), since a screen
  reads brighter than the room; pasted as-is the dark themes looked murky.
  The light theme gets none (`"glow": 1.0` on its shot): brightened, its
  cards wash out.
- **A screen on the counter, not the wall.** The owner: a wall mount "is harder
  for people to plan and setup" than an all-in-one set on a counter, which is
  what the family runs. A black frame also lets the light theme read as a screen.
- **Each holiday in its own kitchen, on its own day.** `days` in
  `gallery.json` gives a picture its date, calendar and weather, and the page is
  fed those while it is photographed. The Christmas picture once showed a state
  fair at 81 degrees. The camera pictures have a green lawn, so no day snows.
- **The seasons lead.** `docs/kitchen.webp` fades from one kitchen to the next,
  Christmas first. Anyone who asked their device for less motion gets the still.

## Remaking or adding a generated picture

The pictures come from **FLUX.2 klein 4B** at 1536x864, then **SeedVR2**
upscaling 2x to 3072x1728. Both are Apache 2.0, so the pictures are ours to
ship. Never use a non-commercial model (Qwen-Image, for one) for anything in
this repo. `docs/seasonal-looks.md` section 5 has the full rule for AI pictures.

1. On the machine running ComfyUI and its `gen.py` helper:
   `python run_recipes.py recipes/<file>.json --gen <path to gen.py> --python <ComfyUI venv python> --out <folder>`.
   A recipe entry holds the prompt and seed, so the same model files remake
   the same picture. To make something new, add an entry with a new seed,
   and make two or three seeds of each to choose from.
2. **Look at every picture at full size**, not a thumbnail. Check for
   people, faces, text, logos, license plates, house numbers and warped
   objects (a second bezel, a melted chair). Redo a bad one with a new seed
   and a sentence in the prompt that forbids the fault.
3. **The owner picks.** Pictures that will be seen on the wall or the GitHub
   page are chosen by the owner from a contact sheet or a phone picker. Never
   ship one the owner has not picked, unless they hand the choice over.
4. Run the finish step from the table, add a row to the matching
   `CREDITS.md`, and update the recipe file to the kept seed and prompt.

### Requirements by kind

**Seasonal looks** (the owner, round 1 rejected: "They need to be more
festive, really feel like the holiday spirit and magic"):

- Festive and magical, not just pretty: classic red, green and warm gold,
  many lit windows and string lights, gentle snow, a storybook feel.
- 16:9, a calm area where the cards float (they cover most of the picture),
  no text, no logos, no people's faces.
- Each look needs `light` points in `theme.js` (lamps, fire, twinkle, panes)
  so its lights glow; `docs/seasonal-looks.md` section 6 covers the rest.

**Small shiny pieces** (glitter, foil, sparks for card corners and edges):

- Ask for the piece alone on a pure solid black background, with no surface
  and no reflection. Bright on black cuts out cleanly, because its own
  brightness becomes its transparency.
- `finish_trim.py` cuts it out, fades it away from its corner and makes an
  edge strip repeat without a seam. Look at it on the Light theme too, where
  pale gold is the first thing to vanish.

**Calendar day pictures** (the small picture beside a holiday or a birthday):

- One matching set: the same flat cut-paper style, bright solid colors, one
  object that fills the square, on pure black, with no text.
- They are shown at 16 to 44 pixels, so judge them at 20 and 28 pixels on a
  dark card AND a white one, never enlarged. A white cake and a pale egg
  vanished on the Light theme; say "nothing white" or "nothing pale".
- Thin parts (a rocket's trail, a party popper's streamers) turn to noise at
  that size. Ask for chunky shapes.
- No SeedVR2 pass: they are saved at 96 pixels.
- A new one needs its name in `CAL_PICS` and a title rule in `CAL_HOLIDAYS`
  (common.js), and a row in `static/cal/CREDITS.md`.

**Demo camera stills:**

- A crisp home security camera view (driveway, back yard, front walk, side
  gate) of one made-up house, daytime, looking out from the house.
- A home people can picture as their own: nice and well kept, never a showpiece.
  A modern house above a lake with an infinity pool was "a bit too luxury"
  (the owner), and a plain house seen from across its yard looked drab. A cedar
  deck, a swing set, flowers and warm late sun sit in between.
- No people, no readable text, no license plates, no house numbers.
- Say "no fisheye ring" in the prompt, or the model draws a black one.

**Kitchen scenes** (for the gallery):

- A real home, warm and a little messy, dressed for the day. The first set, a
  bare counter in a showroom, "looks like a business meeting" (the owner).
- The model likes to draw a maker's mark on the frame under the screen, and
  made-up lettering on packaging. Paint them out with what is beside them.
- The camera stands dead in front of the screen, square to the wall, so the
  screen is a flat rectangle. Opposite edges more than about 5 px apart mean
  it is tilted: remake it. Three of the first six had to be redone for this.
- The screen shows a flat, even **charcoal gray** (not black, which loses its
  edges), with no reflections and no content.
- The bezel is one plain frame: no markings, no printed calendar, no second
  panel. "A single simple flat frame, the same width on all four sides" in
  the prompt fixed a warped double bezel.
- The screen fills about a third of the full picture, so the crop has room.
- `find_screen.py` finds the corners; for a scene whose wall is close to the
  screen's color, give it a rough box (see its help).

## What is not in the repo

The rejected candidates and the full-size originals stay on the owner's
machines (about 750 MB). Everything needed to remake the kept pictures is
here: a recipe and the same model files give the same picture.
