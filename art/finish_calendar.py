#!/usr/bin/env python3
"""Cut one small calendar picture (a cake, a tree, a pumpkin) out of its black background.

    python art/finish_calendar.py birthday.png birthday

ComfyUI makes these on pure black (recipes/calendar-pictures.json). The
calendar shows them at 16 to 44 pixels beside a day's number, so the outline
has to be clean and the picture has to fill its square. The outline is found
from the corners: black that a corner reaches is background, so the dark
parts inside the object (a pumpkin's eyes) stay. The edge is pulled in by two
pixels and eased, so no black rim shows on the Light theme.
Writes src/family_hub/web/static/cal/<name>.webp, 96 pixels square. Credit it
in that folder's CREDITS.md.
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "src/family_hub/web/static/cal"
SIZE = 96        # shown at 44px at most, so this is sharp on a phone's dense screen
MARGIN = 0.04    # of the object's size, clear on every side


def cut(im, dark=46):
    """The object alone on a clear square."""
    im = im.convert("RGB")
    corners = [(0, 0), (im.width - 1, 0), (0, im.height - 1), (im.width - 1, im.height - 1)]
    if max(max(im.getpixel(xy)) for xy in corners) > dark:
        raise SystemExit("the background is not black, so the outline can't be found")
    lit = Image.fromarray(((np.asarray(im).max(axis=2) > dark) * 255).astype("uint8")).copy()   # a copy, so the fill below can write to it
    for xy in corners:
        if lit.getpixel(xy) == 0:
            ImageDraw.floodfill(lit, xy, 128)
    inside = np.asarray(lit) != 128
    alpha = (Image.fromarray((inside * 255).astype("uint8"))
             .filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(1.2)))
    box = alpha.point(lambda v: 255 if v > 128 else 0).getbbox()
    if not box:
        raise SystemExit("nothing but black in this picture")
    if box == (0, 0, im.width, im.height):
        raise SystemExit("the outline was not found: the picture would ship on a black square")
    out = im.convert("RGBA")
    out.putalpha(alpha)
    out = out.crop(box)
    side = max(out.size)
    pad = round(side * MARGIN)
    square = Image.new("RGBA", (side + 2 * pad, side + 2 * pad), (0, 0, 0, 0))
    square.paste(out, (pad + (side - out.width) // 2, pad + (side - out.height) // 2))
    return square


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("source", type=Path, help="the picture as ComfyUI made it")
    ap.add_argument("name", help="birthday, christmas, ... (common.js CAL_PICS)")
    ap.add_argument("--dark", type=int, default=46, help="how bright still counts as background")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    picture = cut(Image.open(args.source), args.dark).resize((SIZE, SIZE), Image.LANCZOS)
    dest = OUT / f"{args.name}.webp"
    picture.save(dest, "WEBP", quality=92, method=6, exact=True)
    print(f"{dest} {dest.stat().st_size} bytes")


if __name__ == "__main__":
    main()
