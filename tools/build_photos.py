#!/usr/bin/env python3
"""Responsive photo set builder.

For every JPEG in assets/photos/ writes width variants next to it:

    0328-480.webp, 0328-800.webp, 0328-1200.webp
    (and .avif when Pillow encodes AVIF)

and prints the <img ...> markup for the page (srcset / sizes / width /
height / decoding / loading).  The original JPEG stays the fallback src.

    python3 tools/build_photos.py [--force]
"""
import os
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTO_DIR = os.path.join(ROOT, "assets", "photos")
WIDTHS = (480, 800, 1200)
# A hero a 3:4 keretben 2x DPR-en ~1536 px szélességet kér, ezért a
# legfelső variáns a 1536-os (a forrás 1024x1536, a 3:4 keretbe vágva).
QUALITY = {"webp": 78, "avif": 60}


def variants(src):
    """Yield (width, ext) files that exist for a given source jpg."""
    base = os.path.splitext(os.path.basename(src))[0]
    for w in WIDTHS:
        for ext in ("avif", "webp"):
            p = os.path.join(PHOTO_DIR, f"{base}-{w}.{ext}")
            if os.path.exists(p):
                yield w, ext, p


def build(path, force=False):
    im = Image.open(path)
    im = im.convert("RGB")
    w0, h0 = im.size
    base = os.path.splitext(os.path.basename(path))[0]
    # 3:4 hero crop (the mobile hero frame is aspect-ratio 3/4, cover) at
    # 1200x1600 — the largest variant phones actually ask for.
    hero = im
    if abs(w0 / h0 - 3 / 4) > 0.01:
        tw = w0
        th = round(w0 * 4 / 3)
        if th > h0:
            th = h0
            tw = round(h0 * 3 / 4)
        left = (w0 - tw) // 2
        hero = im.crop((left, 0, left + tw, th))
    for ext in ("webp", "avif"):
        out = os.path.join(PHOTO_DIR, f"{base}-1200.{ext}")
        if os.path.exists(out) and not force:
            continue
        try:
            hero.resize((1200, 1600), Image.Resampling.LANCZOS).save(out, ext.upper(), quality=QUALITY[ext])
        except Exception as e:  # pragma: no cover
            print(f"skip {ext}: {e}")
    for w in WIDTHS:
        if w > w0 and w != WIDTHS[-1]:
            continue
        h = round(h0 * w / w0)
        for ext in ("webp", "avif"):
            out = os.path.join(PHOTO_DIR, f"{base}-{w}.{ext}")
            if os.path.exists(out) and not force:
                continue
            try:
                im.resize((w, h), Image.Resampling.LANCZOS).save(out, ext.upper(), quality=QUALITY[ext])
            except Exception as e:  # pragma: no cover
                print(f"skip {ext}: {e}")


def markup(base, alt, en_alt=None, loading="lazy"):
    """The one <img> snippet every page uses for this photo."""
    sets = {}
    for w, ext, p in variants(os.path.join(PHOTO_DIR, base + ".jpg")):
        sets.setdefault(ext, []).append(f"/assets/photos/{base}-{w}.{ext} {w}w")
    srcset = ", ".join(sets.get("webp", []))
    sizes = "(max-width: 960px) 100vw, 50vw"
    en = f' data-en-alt="{en_alt}"' if en_alt else ""
    return (f'<img src="/assets/photos/{base}.jpg" alt="{alt}"{en} width="1024" height="1536" '
            f'srcset="{srcset}" sizes="{sizes}" decoding="async" loading="{loading}">')


if __name__ == "__main__":
    force = "--force" in sys.argv
    for f in sorted(os.listdir(PHOTO_DIR)):
        if f.lower().endswith(".jpg") and "-" not in os.path.splitext(f)[0]:
            build(os.path.join(PHOTO_DIR, f), force)
            print("built", f, "variants:", len(list(variants(os.path.join(PHOTO_DIR, f)))))
