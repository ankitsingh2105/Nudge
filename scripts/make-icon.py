#!/usr/bin/env python3
"""Draws build/icon.ico, the Windows app icon.

It is the same pixel blob as trayIcon() in src/main/index.ts (the BLOB_BODY and
BLOB_EYES rectangles on a 100x100 grid), in the brand green on a transparent
background. macOS keeps using build/icon.icns; this file is only for Windows.

Run from the repo root:  python3 scripts/make-icon.py
Needs Pillow (pip install pillow).
"""
import os
import sys

from PIL import Image, ImageDraw

# Keep these two lists the same as BLOB_BODY / BLOB_EYES in src/main/index.ts.
# Each rectangle is (x, y, width, height) on a 100x100 grid.
BLOB_BODY = [(28, 24, 44, 10), (20, 34, 60, 38), (28, 72, 44, 8)]
BLOB_EYES = [(34, 44, 9, 14), (57, 44, 9, 14)]

GREEN = (0x4A, 0xDE, 0x80, 255)  # brand green #4ade80
CLEAR = (0, 0, 0, 0)
SIZES = [16, 24, 32, 48, 64, 128, 256]

# Drawn large and shrunk, so the edges come out smooth at every size.
CANVAS = 1600
UNIT = CANVAS // 100


def blob() -> Image.Image:
    image = Image.new("RGBA", (CANVAS, CANVAS), CLEAR)
    draw = ImageDraw.Draw(image)
    for rects, colour in ((BLOB_BODY, GREEN), (BLOB_EYES, CLEAR)):
        for x, y, w, h in rects:
            # PIL's rectangle includes its last pixel, hence the -1.
            draw.rectangle(
                [x * UNIT, y * UNIT, (x + w) * UNIT - 1, (y + h) * UNIT - 1],
                fill=colour,
            )
    return image


def main() -> None:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "build", "icon.ico")
    big = blob()
    frames = [big.resize((s, s), Image.LANCZOS) for s in SIZES]
    # The largest frame is the base image; the others are stored as drawn
    # rather than letting PIL shrink the 256px one again.
    frames[-1].save(
        out,
        format="ICO",
        sizes=[(s, s) for s in SIZES],
        append_images=frames[:-1],
    )
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
