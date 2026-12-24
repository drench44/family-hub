#!/usr/bin/env python3
"""Turn the kept weather sky pictures into the files the weather card loads.

    python art/finish_sky.py <folder of the recipe's PNGs>

The folder holds one PNG for each picture of recipes/weather-sky.json, named
by its `output`. Writes src/family_hub/web/static/sky/:

- A sky plate for each kind of weather at each time of day, in two sizes:
  `<weather>-<time>-720.webp` for the wall and `<weather>-<time>-1200.webp`
  for phones and sharp screens. `partly-dawn` is `partly-dusk` mirrored.
  The dawn and dusk plates of the other weathers keep only their lower two
  thirds (CUT_TOP), where the light is.
  The card's words are white, so a plate that came out nearly white is
  brought down to a cloud gray here (DIM), never in the page with a filter.
- Cloud, mist and lightning pieces. They are made bright on black, so their
  brightness becomes their transparency, in the few tones the card uses, so
  the page never has to tint one.

Credit every file in static/sky/CREDITS.md.
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

OUT = Path(__file__).resolve().parents[1] / "src/family_hub/web/static/sky"
WEATHER = ("clear", "partly", "cloudy", "rain", "storm", "snow", "fog")
TIMES = ("day", "dawn", "dusk", "night")
SIZES = ((720, 360), (1200, 600))

# plates multiplied by a flat color: white words need a darker sky behind them,
# and falling snow needs something darker than itself to show against
DIM = {
    "snow-day": (176, 184, 198),
    "fog-day": (186, 192, 202), "cloudy-day": (186, 192, 202), "rain-day": (186, 192, 202),
    "fog-dawn": (196, 198, 208), "cloudy-dawn": (214, 216, 224), "cloudy-dusk": (222, 222, 228),
}

# dawn and dusk happen at the horizon: these keep only the lower part of the
# picture (this much is cut off the top), so the glow fills the card's sky
# instead of sitting hidden under the words at its foot
CUT_TOP = {f"{w}-{t}": 0.34 for w in ("clear", "cloudy", "rain", "storm", "snow", "fog") for t in ("dawn", "dusk")}

TONES = {"white": ((255, 255, 255), 1.0), "warm": ((255, 216, 196), 0.95),
         "night": ((158, 172, 206), 0.6), "dark": ((74, 84, 102), 0.92)}


def plate(src, name):
    if name == "partly-dawn":
        im = ImageOps.mirror(Image.open(src / "partly-dusk.png").convert("RGB"))
    else:
        im = Image.open(src / f"{name}.png").convert("RGB")
    if name in CUT_TOP:
        im = im.crop((0, round(im.height * CUT_TOP[name]), im.width, im.height))
    for w, _ in SIZES:
        h = round(im.height * w / im.width)
        small = im.resize((w, h), Image.LANCZOS)
        if name in DIM:
            small = ImageChops.multiply(small, Image.new("RGB", (w, h), DIM[name]))
        small.save(OUT / f"{name}-{w}.webp", quality=80, method=6)


def piece(src, name, dst, tones, width, mirror=False, gain=1.0, keep_color=False, feather=0.0):
    im = Image.open(src / f"{name}.png").convert("RGB")
    if mirror:
        im = ImageOps.mirror(im)
    lum = im.convert("L").point(lambda v: max(0, min(255, round((v - 14) / 241 * 255 * gain))))
    box = lum.point(lambda v: 255 if v > 10 else 0).getbbox()
    im, lum = im.crop(box), lum.crop(box)
    h = round(im.height * width / im.width)
    im, lum = im.resize((width, h), Image.LANCZOS), lum.resize((width, h), Image.LANCZOS)
    if feather:   # fade the picture's own edges out, so a stretched piece never shows its box
        fx, fy = max(1, round(width * feather)), max(1, round(h * feather))
        mask = Image.new("L", (width, h), 255)
        px = mask.load()
        for y in range(h):
            ky = min(1, y / fy, (h - 1 - y) / fy)
            for x in range(width):
                px[x, y] = round(255 * ky * min(1, x / fx, (width - 1 - x) / fx))
        lum = ImageChops.multiply(lum, mask)
    for tone in tones:
        col, k = TONES[tone]
        if keep_color:
            rgba = im.copy()
        else:   # keep the cloud's own shading: mix its gray into the tone
            shade = ImageOps.autocontrast(im.convert("L")).point(lambda v: round(150 + v * 105 / 255))
            rgba = Image.merge("RGB", [shade.point(lambda v, c=c: round(v * c / 255)) for c in col])
        rgba.putalpha(lum.point(lambda v, k=k: round(v * k)))
        rgba.save(OUT / (f"{dst}.webp" if keep_color else f"{dst}-{tone}.webp"), quality=82, method=6)


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    src = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for weather in WEATHER:
        for time in TIMES:
            plate(src, f"{weather}-{time}")
    piece(src, "cumulus-0", "cumulus-a", ["white", "warm", "night"], 520)
    piece(src, "cumulus-1", "cumulus-b", ["white", "warm", "night"], 520)
    piece(src, "cumulus-0", "cumulus-c", ["white", "warm", "night"], 520, mirror=True)
    piece(src, "mist-0", "mist-a", ["white", "night", "dark"], 900, feather=0.22)
    piece(src, "bolt-1", "bolt-a", ["white"], 260, gain=1.6, keep_color=True)
    files = sorted(OUT.glob("*.webp"))
    print(len(files), "files,", sum(f.stat().st_size for f in files) // 1024, "KB")


if __name__ == "__main__":
    main()
