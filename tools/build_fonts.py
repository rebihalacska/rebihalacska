#!/usr/bin/env python3
"""Build rebi-site's self-hosted fonts: 6 OFL families, 400 / 700 / 400 italic.

Sources are google/fonts `main` (cached under ~/.cache/rebi-fonts):
  - Libre Baskerville (variable, wght)
  - EB Garamond (variable, wght)
  - Newsreader (variable, opsz+wght → opsz pinned 36)
  - Spectral (static TTFs, no instancer)
  - Literata (variable, opsz+wght → opsz pinned 24)
  - Lora (variable, wght)

Each face is pinned with fontTools.varLib.instancer (optionally on opsz too),
subset to one fixed charset (ASCII, Latin-1, Latin Extended-A for ő/ű,
punctuation, €), and written as one woff2 — no unicode-range splitting.
Output: fonts/<fontkey>-<wght>[-italic].woff2 + fonts/manifest.json.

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

# One entry per family. Variable families have `normal` + `italic` and an
# optional pinned `opsz`; Spectral ships static TTFs instead (no instancer).
FAMILIES = [
    {
        "key": "librebaskerville", "family": "Libre Baskerville",
        "normal": "ofl/librebaskerville/LibreBaskerville[wght].ttf",
        "italic": "ofl/librebaskerville/LibreBaskerville-Italic[wght].ttf",
    },
    {
        "key": "ebgaramond", "family": "EB Garamond",
        "normal": "ofl/ebgaramond/EBGaramond[wght].ttf",
        "italic": "ofl/ebgaramond/EBGaramond-Italic[wght].ttf",
    },
    {
        "key": "newsreader", "family": "Newsreader", "opsz": 36,
        "normal": "ofl/newsreader/Newsreader[opsz,wght].ttf",
        "italic": "ofl/newsreader/Newsreader-Italic[opsz,wght].ttf",
    },
    {
        "key": "spectral", "family": "Spectral",
        "static": {
            (400, "normal"): "ofl/spectral/Spectral-Regular.ttf",
            (700, "normal"): "ofl/spectral/Spectral-Bold.ttf",
            (400, "italic"): "ofl/spectral/Spectral-Italic.ttf",
        },
    },
    {
        "key": "literata", "family": "Literata", "opsz": 24,
        "normal": "ofl/literata/Literata[opsz,wght].ttf",
        "italic": "ofl/literata/Literata-Italic[opsz,wght].ttf",
    },
    {
        "key": "lora", "family": "Lora",
        "normal": "ofl/lora/Lora[wght].ttf",
        "italic": "ofl/lora/Lora-Italic[wght].ttf",
    },
]

# (wght, style, which source: normal|italic)
VAR_FACES = [(400, "normal", "normal"), (700, "normal", "normal"), (400, "italic", "italic")]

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


def set_names(font, family, wght, style):
    """Give every face the same clean, deterministic name table entries."""
    if style == "italic":
        sub = "Bold Italic" if wght == 700 else "Italic"
    else:
        sub = "Bold" if wght == 700 else "Regular"
    full = f"{family} {sub}"
    ps = family.replace(" ", "") + "-" + sub.replace(" ", "")
    name = font["name"]
    for record in list(name.names):
        if record.nameID in (1, 2, 3, 4, 6, 16, 17):
            name.names.remove(record)
    for name_id, value in ((1, family), (2, sub), (3, ps + ";rebi-site"), (4, full),
                           (6, ps), (16, family), (17, sub)):
        name.setName(value, name_id, 3, 1, 0x409)
        name.setName(value, name_id, 1, 0, 0)


def subset_font(font, family, wght, style, dst, wanted):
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
    set_names(font, family, wght, style)
    font.flavor = "woff2"
    # Deterministic bytes: no save-time timestamp / checksum drift.
    font.recalcTimestamp = False
    font["head"].modified = font["head"].created
    font.save(dst)
    cmap = TTFont(dst).getBestCmap()
    missing = [ch for ch in "ŐőŰűéÉ„”–—€" if ord(ch) not in cmap]
    if missing:
        raise SystemExit(f"{dst.name} missing glyphs: {missing}")


def build_variable(src, family, wght, style, opsz, dst, wanted):
    source = fetch(src)
    font = TTFont(source)
    axes = {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes}
    lo, _, hi = axes["wght"]
    if not lo <= wght <= hi:
        raise SystemExit(f"wght {wght} outside {lo}..{hi} for {src}")
    pins = {"wght": wght}
    if opsz is not None:
        if "opsz" not in axes:
            raise SystemExit(f"{src} has no opsz axis (axes: {sorted(axes)})")
        olo, _, ohi = axes["opsz"]
        if not olo <= opsz <= ohi:
            raise SystemExit(f"opsz {opsz} outside {olo}..{ohi} for {src}")
        pins["opsz"] = opsz
    # Naming is set explicitly below: instancer's updateFontNames chokes when
    # the pinned opsz value is not one of the STAT axis values (Newsreader 36).
    font = instancer.instantiateVariableFont(font, pins, inplace=False, updateFontNames=False)
    subset_font(font, family, wght, style, dst, wanted)


def build_static(src, family, wght, style, dst, wanted):
    source = fetch(src)
    font = TTFont(source)
    subset_font(font, family, wght, style, dst, wanted)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = unicodes()
    manifest = []
    for fam in FAMILIES:
        key, family, opsz = fam["key"], fam["family"], fam.get("opsz")
        if "static" in fam:
            jobs = [(wght, style, fam["static"][(wght, style)]) for wght, style, _ in VAR_FACES]
        else:
            jobs = [(wght, style, fam[which]) for wght, style, which in VAR_FACES]
        for wght, style, src in jobs:
            suffix = "-italic" if style == "italic" else ""
            face_key = f"{key}-{wght}{suffix}"
            dst = OUT / f"{face_key}.woff2"
            if "static" in fam:
                build_static(src, family, wght, style, dst, wanted)
                pin = ""
            else:
                build_variable(src, family, wght, style, opsz, dst, wanted)
                pin = (f"opsz={opsz}," if opsz is not None else "") + f"wght={wght}"
            manifest.append({
                "key": face_key, "family": family, "weight": str(wght), "style": style,
                "file": dst.name, "source": f"{src}#{pin}" if pin else src,
                "bytes": dst.stat().st_size,
                "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()[:16],
            })
            print(f"{dst.name:34} {dst.stat().st_size:7} bytes  {family} {wght} {style}")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(manifest)} files, {sum(m['bytes'] for m in manifest)} bytes")


if __name__ == "__main__":
    main()
