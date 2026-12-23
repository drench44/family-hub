"""Put Santa's sleigh (static/seasons/sleigh.webp) on a picture as a dark silhouette.

    python art/add_sleigh.py IN.png OUT.png --at .505 .21 --width .2

The picture model draws reindeer with odd legs, so the moon picture is made
with an empty sky and the hub's own sleigh goes on afterwards. --at is the
middle and --width the size, as fractions of the picture; a recipe keeps them
in its `sleigh` field (x, y, width).
"""
import argparse
from pathlib import Path

from PIL import Image

SLEIGH = Path(__file__).resolve().parents[1] / "src/family_hub/web/static/seasons/sleigh.webp"
INK, CLIMB = (11, 15, 28), 5          # near black, nose up a little


def add(im, x, y, width):
    im = im.convert("RGB")
    mask = Image.open(SLEIGH).convert("RGBA").getchannel("A")
    w = round(width * im.width)
    mask = mask.resize((w, round(w * mask.height / mask.width)), Image.LANCZOS).rotate(CLIMB, Image.BICUBIC, expand=True)
    mask = mask.point(lambda v: max(0, min(255, round((v - 128) * 2.2 + 128))))     # crisp edges after enlarging
    im.paste(INK, (round(x * im.width - mask.width / 2), round(y * im.height - mask.height / 2)), mask)
    return im


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source")
    ap.add_argument("out")
    ap.add_argument("--at", type=float, nargs=2, required=True, metavar=("X", "Y"))
    ap.add_argument("--width", type=float, default=.2)
    a = ap.parse_args()
    add(Image.open(a.source), *a.at, a.width).save(a.out)
