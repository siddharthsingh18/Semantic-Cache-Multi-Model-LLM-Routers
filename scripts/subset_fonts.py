"""Subset Fraunces (variable) and Inter font files into compact self-hosted WOFF2 assets."""

from __future__ import annotations

import pathlib

from fontTools.subset import Options, Subsetter, parse_unicodes
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "frontend" / "src" / "assets" / "fonts"
FRAUNCES_SRC = (
    ROOT
    / "frontend"
    / "node_modules"
    / "@fontsource-variable"
    / "fraunces"
    / "files"
    / "fraunces-latin-full-normal.woff2"
)
INTER_DIR = ROOT / "frontend" / "node_modules" / "@fontsource" / "inter" / "files"

# Basic Latin printable + typography/currency/math symbols used across the dashboard
UNICODES_SPEC = (
    "U+0020-007E,U+00A0,U+00B0,U+00B7,U+00D7,"
    "U+2013-2014,U+2018-201D,U+2022,U+2026,"
    "U+2190-2193,U+2212,U+2248,U+2264-2265,U+2318"
)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    unicodes = parse_unicodes(UNICODES_SPEC)

    # 1. Fraunces light (300) used by hero/display headings, keeping optical sizing variable
    for fname, axes in (
        ("fraunces-300.woff2", {"wght": 300, "opsz": (24, 72), "SOFT": 40, "WONK": 1}),
        ("fraunces-400.woff2", {"wght": 400, "opsz": (24, 72), "SOFT": 35, "WONK": 0}),
    ):
        font = TTFont(str(FRAUNCES_SRC))
        compact = instantiateVariableFont(font, axes)
        sub = Subsetter(
            Options(
                layout_features=["kern", "liga", "clig", "calt", "tnum"],
                flavor="woff2",
            )
        )
        sub.populate(unicodes=unicodes)
        sub.subset(compact)
        compact.flavor = "woff2"
        out = OUT_DIR / fname
        compact.save(str(out))
        print(f"{fname}: {FRAUNCES_SRC.stat().st_size:,} -> {out.stat().st_size:,} B")

    # 2. Inter body & UI weights (400, 500, 600) subsetted to dashboard charset
    for weight in (400, 500, 600):
        src = INTER_DIR / f"inter-latin-{weight}-normal.woff2"
        inf = TTFont(str(src))
        i_sub = Subsetter(
            Options(
                layout_features=["kern", "liga", "calt", "tnum"],
                flavor="woff2",
            )
        )
        i_sub.populate(unicodes=unicodes)
        i_sub.subset(inf)
        inf.flavor = "woff2"
        out = OUT_DIR / f"inter-ui-{weight}.woff2"
        inf.save(str(out))
        print(f"{out.name}: {src.stat().st_size:,} -> {out.stat().st_size:,} B")


if __name__ == "__main__":
    main()
