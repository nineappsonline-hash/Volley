#!/usr/bin/env python3
"""Generate full-bleed Playza home-screen icons from the official repo logo.

iOS uses the apple-touch-icon PNG itself; a transparent/white outer canvas
gets rendered as an unwanted white frame. Use a solid navy-purple canvas
through the outermost pixels and place the actual brand logo in the middle.
Runs before Cloudflare deployment so the published assets are regenerated
on every build without editing the source files.
"""
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
BACKGROUND = (18, 10, 30)  # Playza navy, never white or transparent
SOURCES = [ROOT / "Logo.webp", ROOT / "public" / "logo.png"]

def remove_edge_background(src: Image.Image) -> Image.Image:
    """Only flood-remove near-white background connected to image edges.

    Preserve white lettering / white borders *inside* the official logo.
    Transparent logo sources need no processing at all.
    """
    im = src.convert("RGBA")
    w, h = im.size
    alpha = im.getchannel("A")
    if alpha.getextrema()[0] < 255:
        return im
    pix = im.load()
    corners = [pix[0,0][:3], pix[w-1,0][:3], pix[0,h-1][:3], pix[w-1,h-1][:3]]
    if not all(min(rgb) >= 235 for rgb in corners):
        return im
    queue = deque()
    for x in range(w):
        queue.extend([(x,0),(x,h-1)])
    for y in range(h):
        queue.extend([(0,y),(w-1,y)])
    seen = bytearray(w*h)
    while queue:
        x,y = queue.popleft()
        i = y*w+x
        if seen[i]:
            continue
        seen[i] = 1
        r,g,b,a = pix[x,y]
        if min(r,g,b) < 235 or max(r,g,b)-min(r,g,b) > 20:
            continue
        pix[x,y] = (r,g,b,0)
        if x>0: queue.append((x-1,y))
        if x+1<w: queue.append((x+1,y))
        if y>0: queue.append((x,y-1))
        if y+1<h: queue.append((x,y+1))
    return im

def load_brand() -> Image.Image:
    options = []
    for path in SOURCES:
        if not path.is_file():
            continue
        original = Image.open(path).convert("RGBA")
        mark = remove_edge_background(original)
        alpha = mark.getchannel("A")
        bbox = alpha.getbbox()
        if not bbox:
            continue
        # Prefer brand assets that truly have a transparent background.
        transparent = alpha.getextrema()[0] < 255
        cropped = mark.crop(bbox)
        options.append((int(transparent), cropped, path))
        print(f"Source {path.name}: {original.size}, transparent={transparent}, crop={bbox}")
    if not options:
        raise RuntimeError("No valid Playza brand logo found")
    options.sort(key=lambda item:item[0], reverse=True)
    logo, source = options[0][1:]
    print(f"Using official logo: {source}")
    return logo

def save_icon(logo: Image.Image, size: int, filename: str, scale: float):
    canvas = Image.new("RGB", (size,size), BACKGROUND)
    # Keep the complete official mark centered, but never a pale frame
    # around the outside of the home-screen icon.
    available_w = round(size * scale)
    available_h = round(size * .68)
    factor = min(available_w/logo.width, available_h/logo.height)
    mark = logo.resize((max(1,round(logo.width*factor)),max(1,round(logo.height*factor))),Image.Resampling.LANCZOS)
    x = (size-mark.width)//2
    y = (size-mark.height)//2
    canvas.paste(mark, (x,y), mark)
    dest = OUT / filename
    canvas.save(dest, optimize=True)
    print(f"Wrote {dest.relative_to(ROOT)}: {size}x{size}, edge={canvas.getpixel((0,0))}")

def main():
    logo = load_brand()
    save_icon(logo,180,"apple-touch-icon.png",.88)
    save_icon(logo,192,"icon-192.png",.88)
    save_icon(logo,512,"icon-512.png",.88)
    save_icon(logo,512,"icon-maskable-512.png",.70)

if __name__=="__main__":
    main()
