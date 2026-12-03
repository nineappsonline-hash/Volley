#!/usr/bin/env python3
"""Generate PWA and iOS app icons from the exact blue Playza icon chosen by
the site owner. Keep the artwork intact (not the wordmark). The source is a
checked-in base64 WebP so GitHub's text-only connection can deploy it.
"""
import base64
from io import BytesIO
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "icons"
SOURCE = ROOT / "scripts" / "assets" / "playza-selected-home-icon.webp.b64"

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    data = base64.b64decode(SOURCE.read_text(encoding="ascii").strip(), validate=True)
    with Image.open(BytesIO(data)) as im:
        artwork = im.convert("RGBA")
    assert artwork.width == artwork.height, "Home screen artwork must be square"
    # Image supplied by the user contains transparent outside corners of its
    # blue rounded-square graphic. iOS can draw white behind transparency, so
    # use matching deep blue across the entire square, never white padding.
    background = (1, 28, 65, 255)
    for filename, size in [
        ("apple-touch-icon.png", 180),
        ("icon-192.png", 192),
        ("icon-512.png", 512),
        ("icon-maskable-512.png", 512),
    ]:
        resized = artwork.resize((size, size), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (size, size), background)
        canvas.alpha_composite(resized)
        image = canvas.convert("RGB")
        dest = OUT / filename
        image.save(dest, format="PNG", optimize=True)
        assert image.getpixel((0, 0)) == background[:3]
        print(f"Wrote selected Playza home icon: {dest.relative_to(ROOT)} ({size}x{size})")

if __name__ == "__main__":
    main()
