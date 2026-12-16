#!/usr/bin/env python3
"""Build rebi-site's self-hosted font: Libre Baskerville (400, 700, 400 italic).

google/fonts ships Libre Baskerville as two variable files with a single `wght`
axis (LibreBaskerville[wght].ttf and LibreBaskerville-Italic[wght].ttf), not
static TTFs. We pin 400 and 700 with fontTools.varLib.instancer, subset to one
fixed charset (ASCII, Latin-1, Latin Extended-A for ő/ű, punctuation, €), and
write one woff2 per face — no unicode-range splitting. Sources are cached under
~/.cache/rebi-fonts.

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

NORMAL_SRC = "ofl/librebaskerville/LibreBaskerville[wght].ttf"
ITALIC_SRC = "ofl/librebaskerville/LibreBaskerville-Italic[wght].ttf"

# (key, source, wght, style, output file)
FACES = [
    ("librebaskerville-400", NORMAL_SRC, 400, "normal", "librebaskerville-400.woff2"),
    ("librebaskerville-700", NORMAL_SRC, 700, "normal", "librebaskerville-700.woff2"),
    ("librebaskerville-400-italic", ITALIC_SRC, 400, "italic", "librebaskerville-400-italic.woff2"),
]
FAMILY = "Libre Baskerville"

RANGES = [
    (0x0020, 0x007E),   # ASCII
    (0x00A0, 0x00FF),   # Latin-1
    (0x0100, 0x017F),   # Latin Extended-A (Ő ő Ű ű)
    (0x2000, 0x206F),   # „ ” · – — … •
    (0x20AC, 0x20AC),   # €
]
LAYOUT_FEATURES = ["kern", "liga", "ccmp", "locl", "mark", "mkmk", "tnum", "pnum"]


def unicodes():
    out = []
    for a, b in RANGES:
        out.extend(range(a, b + 1))
    return sorted(set(out))


def fetch(src):
    CACHE.mkdir(parents=True, exist_ok=True)
    local = CACHE / Path(src).name
    if not local.exists():
        print("fetch", src)
        url = RAW + urllib.request.quote(src)
        req = urllib.request.Request(url, headers={"User-Agent": "rebi-site-fonts/1"})
        local.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return local


def build(src, wght, dst, wanted):
    source = fetch(src)
    font = TTFont(source)
    axes = {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes}
    lo, _, hi = axes["wght"]
    if not lo <= wght <= hi:
        raise SystemExit(f"wght {wght} outside {lo}..{hi} for {src}")
    font = instancer.instantiateVariableFont(font, {"wght": wght}, inplace=False, updateFontNames=True)
    opts = subset.Options()
    opts.layout_features = LAYOUT_FEATURES
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    opts.recalc_bounds = True
    opts.recalc_timestamp = False
    opts.drop_tables += ["DSIG", "STAT", "MVAR", "HVAR", "avar", "fvar", "gvar"]
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=wanted)
    sub.subset(font)
    font.flavor = "woff2"
    # Deterministic bytes: no save-time timestamp / checksum drift.
    font.recalcTimestamp = False
    font["head"].modified = font["head"].created
    font.save(dst)
    cmap = TTFont(dst).getBestCmap()
    missing = [ch for ch in "ŐőŰűéÉ„”–—€" if ord(ch) not in cmap]
    if missing:
        raise SystemExit(f"{dst.name} missing glyphs: {missing}")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = unicodes()
    manifest = []
    for key, src, wght, style, filename in FACES:
        dst = OUT / filename
        build(src, wght, dst, wanted)
        manifest.append({
            "key": key, "family": FAMILY, "weight": str(wght), "style": style,
            "file": dst.name, "source": f"{src}#wght={wght}",
            "bytes": dst.stat().st_size,
            "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()[:16],
        })
        print(f"{dst.name:32} {dst.stat().st_size:7} bytes  {FAMILY} {wght} {style}")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(manifest)} files, {sum(m['bytes'] for m in manifest)} bytes")


if __name__ == "__main__":
    main()
