#!/usr/bin/env python3
"""Cut a small shiny piece (glitter, foil, sparks) out of its black background.

    python art/finish_trim.py glitter.png glitter-corner --width 420 --fade corner
    python art/finish_trim.py glitter.png glitter-corner-br --width 420 --fade corner --turn
    python art/finish_trim.py confetti.png confetti-edge --crop 0 .62 1 .98 --width 900 --tile

ComfyUI makes these on pure black (recipes/newyear-trim.json). Light is what
we keep: a pixel's alpha is its brightest channel, and its color is divided by
that alpha, so on any theme the piece looks lit rather than edged in gray.
Writes src/family_hub/web/static/seasons/<name>.webp. Credit it in CREDITS.md.
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "src/family_hub/web/static/seasons"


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
    a = ap.parse_args()
    if not 0 <= a.floor < 0.75:
        ap.error("--floor must be 0 or more and under 0.75, or the background turns solid")
    im = Image.open(a.source).convert("RGB")
    x0, y0, x1, y1 = a.crop
    if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
        ap.error("--crop takes fractions of the picture, 0 to 1, left before right and top before bottom")
    im = im.crop((round(x0 * im.width), round(y0 * im.height), round(x1 * im.width), round(y1 * im.height)))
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
    dst = OUT / f"{a.name}.webp"
    if res.getchannel("A").getextrema()[1] < 40:
        raise SystemExit(f"nothing bright enough to keep in that part of {a.source.name}; {dst.name} left as it was")
    res.save(dst, "WEBP", quality=86, method=6)
    print(f"{dst.name}  {res.width}x{res.height}  {dst.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
