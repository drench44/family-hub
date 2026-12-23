#!/usr/bin/env python3
"""Cut a small shiny piece (glitter, foil, sparks) out of its black background.

    python art/finish_trim.py glitter.png glitter-corner --width 420 --fade corner
    python art/finish_trim.py glitter.png glitter-corner-br --width 420 --fade corner --turn
    python art/finish_trim.py confetti.png confetti-edge --crop 0 .62 1 .98 --width 900 --tile

    python art/finish_trim.py seal.png ../badges/seal --solid --width 144

ComfyUI makes these on pure black (recipes/newyear-trim.json). Light is what
we keep: a pixel's alpha is its brightest channel, and its color is divided by
that alpha, so on any theme the piece looks lit rather than edged in gray.
A solid object (a badge) would turn see-through in its shadows that way, so
--solid keeps everything inside its outline and trims to a square. If the object
itself is nearly black at its edge (a robin's face), lower --dark to keep it.
Writes src/family_hub/web/static/seasons/<name>.webp. Credit it in CREDITS.md.
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "src/family_hub/web/static/seasons"


def level(im, dark):
    """A string that sags, pulled straight: every column slides up by the curve its cord follows."""
    px = np.asarray(im)
    lit = px.max(axis=2) > dark
    xs = np.flatnonzero(lit.any(axis=0))
    n = max(1, im.width // 200)
    if len(xs) < im.width * 0.9 or xs[0] > n or xs[-1] < im.width - 1 - n:
        raise SystemExit("--level: the cord has to run across the whole piece; crop closer")
    top = np.interp(np.arange(im.width), xs, lit.argmax(axis=0)[xs])     # a break in the cord takes its neighbors' height
    cord, xs, top = top, np.arange(im.width), top
    for _ in range(3):                               # leave out the knots and loose threads that stick up
        curve = np.polyfit(xs, top, 2)
        off = np.abs(np.polyval(curve, xs) - top)
        keep = off <= max(4, np.percentile(off, 85))
        xs, top = xs[keep], top[keep]
    line = np.polyval(curve, np.arange(im.width))
    # the two ends meet when it repeats, so what is left between them is spread along the string
    tops = cord - line
    line = line + np.linspace(0, np.median(tops[-n:]) - np.median(tops[:n]), im.width)
    slide = np.round(line - line.min()).astype(int)
    left = np.percentile(np.abs(cord - line - np.median(cord - line)), 90)
    if left > im.height * 0.05:
        raise SystemExit(f"--level: the cord is still {left:.0f}px off straight; one sag at a time")
    out = np.zeros_like(px)
    for x, dy in enumerate(slide):
        out[:im.height - dy, x] = px[dy:, x]
    return Image.fromarray(out)


def solid(im, width, dark=62, strip=False, gaps=False, trapped=False, specks=0):
    """The object with its outline cut clean: what black reaches from the corner is background."""
    edge = [im.getpixel((x, y)) for x in (0, im.width - 1) for y in (0, im.height - 1)]
    if max(max(p) for p in edge) > dark:
        raise SystemExit("the background is not black, so the outline can't be found")
    side = max(im.size) + 40
    big = Image.new("RGB", (side, side))
    big.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
    lit = Image.fromarray(np.where(np.asarray(big).max(axis=2) > dark, 255, 0).astype(np.uint8)).copy()   # a view of the array is read-only
    if gaps:                                         # between two cords there is no object, only background
        # only up by the cord: dark paint lower down, on an egg, is part of the egg
        ImageDraw.floodfill(lit, (0, 0), 128)
        rows = np.asarray(lit).copy()
        first = int(np.flatnonzero((rows == 255).any(axis=1))[0])
        band = rows[:first + im.height // 6]
        band[band == 0] = 128
        lit = Image.fromarray(rows)
    else:
        ImageDraw.floodfill(lit, (0, 0), 128)
    if trapped:                                      # black shut in between leaves and a cord is background too
        pure = Image.fromarray(np.where(np.asarray(big).max(axis=2) <= 12, 255, 0).astype(np.uint8))
        for y, x in np.argwhere(np.asarray(pure.filter(ImageFilter.MinFilter(9))) == 255):
            if lit.getpixel((int(x), int(y))) == 0:
                ImageDraw.floodfill(lit, (int(x), int(y)), 128)
    if specks:                                       # a piece with no black in it: the last black flecks go too
        flecks = np.asarray(big).max(axis=2) <= 22
        flecks[(side - im.height) // 2 + round(im.height * specks):] = False
        rows = np.asarray(lit).copy()
        rows[flecks] = 128
        lit = Image.fromarray(rows)
    alpha = lit.point(lambda v: 0 if v == 128 else 255).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(2))
    box = alpha.getbbox()
    if box is None:
        raise SystemExit("no object found on the black background")
    big.putalpha(alpha)
    if strip:                                        # a branch or garland that runs edge to edge
        x = (side - im.width) // 2 + 4               # past the outline's own soft end, so tiles meet
        big = big.crop((x, box[1], side - x, box[3]))
        ends = [big.getchannel("A").crop((e, 0, e + 1, big.height)).getextrema()[1] for e in (0, big.width - 1)]
        if min(ends) < 128:
            raise SystemExit("--strip: the piece stops short of an edge, so it would repeat with a gap; crop closer")
        return big.resize((width, round(width * big.height / big.width)), Image.LANCZOS)
    big = big.crop(box)
    s = max(big.size)
    out = Image.new("RGBA", (s, s))
    out.paste(big, ((s - big.width) // 2, (s - big.height) // 2))
    return out.resize((width, width), Image.LANCZOS)


def save(res, a):
    dst = OUT / f"{a.name}.webp"
    if res.getchannel("A").getextrema()[1] < 40:
        raise SystemExit(f"nothing bright enough to keep in that part of {a.source.name}; {dst.name} left as it was")
    res.save(dst, "WEBP", quality=86, method=6)
    print(f"{dst.name}  {res.width}x{res.height}  {dst.stat().st_size // 1024} KB")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path)
    ap.add_argument("name")
    ap.add_argument("--crop", type=float, nargs=4, metavar=("X0", "Y0", "X1", "Y1"), default=(0, 0, 1, 1),
                    help="the part to keep, as fractions of the picture")
    ap.add_argument("--width", type=int, default=420, help="output width, twice the size it shows at")
    ap.add_argument("--floor", type=float, default=0.10, help="darker than this is background")
    ap.add_argument("--fade", choices=["corner", "none"], default="none", help="fade out away from the top left corner")
    ap.add_argument("--turn", action="store_true", help="turn it 180 degrees (the bottom right corner)")
    ap.add_argument("--tile", action="store_true", help="blend the two ends so it repeats sideways without a seam")
    ap.add_argument("--solid", action="store_true", help="one solid object: cut around its outline instead")
    ap.add_argument("--dark", type=int, default=62, help="with --solid: this dark (0 to 255) or darker, reached from outside, is background")
    ap.add_argument("--strip", action="store_true", help="with --solid: a piece that runs edge to edge keeps its shape, so it repeats")
    ap.add_argument("--level", action="store_true", help="with --strip: a garland that sags is pulled straight first, and the gaps between its cords stay open")
    ap.add_argument("--trapped", action="store_true", help="with --solid: black shut in between parts of the piece is background too (look closely after: it also opens a black patch inside the piece)")
    ap.add_argument("--specks", type=float, nargs="?", const=1, default=0, metavar="DOWN_TO",
                    help="with --solid: nothing in the piece is black, so every black fleck is background; a fraction stops partway down (above the soil in a pot)")
    a = ap.parse_args()
    if a.level and not a.strip:
        ap.error("--level only works with --strip")
    if (a.strip or a.trapped or a.specks or a.dark != ap.get_default("dark")) and not a.solid:
        ap.error("--strip, --trapped, --specks and --dark only work with --solid")
    if not 0 <= a.specks <= 1:
        ap.error("--specks takes a fraction from 0 to 1")
    if not 0 <= a.floor < 0.75:
        ap.error("--floor must be 0 or more and under 0.75, or the background turns solid")
    im = Image.open(a.source).convert("RGB")
    x0, y0, x1, y1 = a.crop
    if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
        ap.error("--crop takes fractions of the picture, 0 to 1, left before right and top before bottom")
    im = im.crop((round(x0 * im.width), round(y0 * im.height), round(x1 * im.width), round(y1 * im.height)))
    if a.solid:
        save(solid(level(im, a.dark) if a.level else im, a.width, a.dark, a.strip, a.level, a.trapped, a.specks), a)
        return
    px = np.asarray(im).astype(np.float32) / 255
    alpha = np.clip((px.max(axis=2) - a.floor) / (0.75 - a.floor), 0, 1)
    rgb = np.clip(px / np.maximum(px.max(axis=2, keepdims=True), 1e-3), 0, 1)
    rgb = rgb * 0.8 + px * 0.2                       # keep some of the piece's own shading
    h, w = alpha.shape
    if a.fade == "corner":
        yy, xx = np.mgrid[0:h, 0:w]
        far = np.hypot(xx / w, yy / h)
        alpha *= np.clip((1.0 - far) / 0.75, 0, 1) ** 1.3
    out = np.dstack([rgb, alpha])
    if a.tile:
        n = w // 8                                   # the last eighth crossfades into the start
        mix = np.linspace(0, 1, n)[None, :, None]
        head = out[:, :n] * mix + out[:, w - n:] * (1 - mix)
        out = np.concatenate([head, out[:, n:w - n]], axis=1)
    # shrink with the color weighted by alpha, or black bleeds into the edges
    pre = out.copy()
    pre[..., :3] *= out[..., 3:]
    size = (a.width, max(1, round(a.width * out.shape[0] / out.shape[1])))
    small = np.dstack([np.asarray(Image.fromarray(pre[..., c]).resize(size, Image.LANCZOS)) for c in range(4)])
    small = np.clip(small, 0, 1)
    small[..., :3] = np.clip(small[..., :3] / np.maximum(small[..., 3:], 1e-3), 0, 1)
    res = Image.fromarray((small * 255).round().astype(np.uint8))
    if a.turn:
        res = res.rotate(180)
    save(res, a)

if __name__ == "__main__":
    main()
