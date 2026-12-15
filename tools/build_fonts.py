#!/usr/bin/env python3
"""Build rebi-site's self-hosted fonts (Cormorant Garamond, Libre Baskerville, Lora).

One woff2 per weight, one fixed charset (ASCII, Latin-1, Latin Extended-A,
punctuation, €) so Hungarian ő/ű are always present. Sources come from
google/fonts, cached under ~/.cache/rebi-fonts.

Run with the interpreter that has fontTools:
    /usr/bin/python3.12 tools/build_fonts.py
"""
from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "fonts"
CACHE = Path.home() / ".cache" / "rebi-fonts"
RAW = "https://raw.githubusercontent.com/google/fonts/main/"

# key -> (source, css family, [(weight, axes)])
FAMILIES = {
    "cormorant": ("ofl/cormorantgaramond/CormorantGaramond[wght].ttf", "Cormorant Garamond",
                  [(500, {"wght": 500}), (600, {"wght": 600})]),
    "libre": ("ofl/librebaskerville/LibreBaskerville[wght].ttf", "Libre Baskerville",
              [(400, {"wght": 400}), (600, {"wght": 600})]),
    "libre-italic": ("ofl/librebaskerville/LibreBaskerville-Italic[wght].ttf",
                     "Libre Baskerville", [(400, {"wght": 400})]),
    "lora": ("ofl/lora/Lora[wght].ttf", "Lora",
             [(400, {"wght": 400}), (500, {"wght": 500}), (600, {"wght": 600})]),
    "lora-italic": ("ofl/lora/Lora-Italic[wght].ttf", "Lora",
                    [(400, {"wght": 400})]),
}

# Variable fonts kept as one file (all weights + optical size axis).
VARIABLE = {
    "fraunces": ("ofl/fraunces/Fraunces[SOFT,WONK,opsz,wght].ttf", "Fraunces", "normal"),
    "fraunces-italic": ("ofl/fraunces/Fraunces-Italic[SOFT,WONK,opsz,wght].ttf", "Fraunces", "italic"),
}

RANGES = [
    (0x0020, 0x007E),   # ASCII
    (0x00A0, 0x00FF),   # Latin-1
    (0x0100, 0x017F),   # Latin Extended-A (Ő ő Ű ű)
    (0x2000, 0x206F),   # „ ” · – — … •
    (0x20AC, 0x20AC),   # €
]
LAYOUT_FEATURES = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk",
                   "tnum", "pnum", "frac", "sups", "ordn"]


def unicodes():
    out = []
    for a, b in RANGES:
        out.extend(range(a, b + 1))
    return sorted(set(out))


def fetch(src):
    CACHE.mkdir(parents=True, exist_ok=True)
    local = CACHE / Path(src).name.replace("%5B", "[").replace("%5D", "]")
    if not local.exists():
        print("fetch", src)
        url = RAW + urllib.request.quote(src)
        req = urllib.request.Request(url, headers={"User-Agent": "rebi-site-fonts/1"})
        local.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return local


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = unicodes()
    manifest = []
    for key, (src, family, weights) in FAMILIES.items():
        source = fetch(src)
        for weight, axes in weights:
            stem = f"{key}-{weight}"
            dst = OUT / f"{stem}.woff2"
            font = TTFont(source)
            if axes and "fvar" in font:
                font = instancer.instantiateVariableFont(font, axes, inplace=False)
            opts = subset.Options()
            opts.layout_features = LAYOUT_FEATURES
            opts.name_IDs = ["*"]
            opts.notdef_outline = True
            opts.recalc_bounds = True
            opts.recalc_timestamp = False
            opts.drop_tables += ["DSIG"]
            sub = subset.Subsetter(options=opts)
            sub.populate(unicodes=wanted)
            sub.subset(font)
            font["OS/2"].usWeightClass = weight
            font.flavor = "woff2"
            font.save(dst)
            cmap = TTFont(dst).getBestCmap()
            missing = [ch for ch in "ŐőŰű„”–—" if ord(ch) not in cmap]
            if missing:
                raise SystemExit(f"{dst.name} missing glyphs: {missing}")
            manifest.append({
                "key": key, "family": family, "weight": weight, "file": dst.name,
                "source": src, "bytes": dst.stat().st_size,
                "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()[:16],
            })
            print(f"{dst.name:26} {dst.stat().st_size:7} bytes  {family} {weight}")

    for key, (src, family, style) in VARIABLE.items():
        source = fetch(src)
        dst = OUT / f"{key}-var.woff2"
        font = TTFont(source)
        opts = subset.Options()
        opts.layout_features = LAYOUT_FEATURES
        opts.name_IDs = ["*"]
        opts.notdef_outline = True
        opts.recalc_bounds = True
        opts.recalc_timestamp = False
        opts.drop_tables += ["DSIG"]
        sub = subset.Subsetter(options=opts)
        sub.populate(unicodes=wanted)
        sub.subset(font)
        font.flavor = "woff2"
        font.save(dst)
        manifest.append({
            "key": key, "family": family, "weight": "variable", "style": style,
            "file": dst.name, "source": src, "bytes": dst.stat().st_size,
            "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()[:16],
        })
        print(f"{dst.name:26} {dst.stat().st_size:7} bytes  {family} {style} variable")

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(manifest)} files, {sum(m['bytes'] for m in manifest)} bytes")


if __name__ == "__main__":
    main()
