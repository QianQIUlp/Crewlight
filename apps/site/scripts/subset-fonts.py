#!/usr/bin/env python3
"""Cuts the Noto fonts down to the characters this project uses.

Noto Sans SC: the characters on the Chinese page. Run this after changing the
Chinese text; the site build checks the result.
Noto Sans Mono: printable ASCII, for commands on the site and in the desktop app.

Needs fonttools with brotli, and the fonts themselves (Debian: fonts-noto-cjk
and fonts-noto-mono).
"""

from pathlib import Path

from fontTools import subset

SITE = Path(__file__).resolve().parent.parent
SITE_FONTS = SITE / "src/assets/fonts"
APP_FONTS = SITE.parent.parent / "packages/companion/assets/fonts"
SYSTEM_FONTS = Path("/usr/share/fonts")
SIMPLIFIED_CHINESE = 2  # Position in the .ttc collection.
ASCII = "".join(map(chr, range(0x20, 0x7F)))


def cut(source: str, text: str, targets: list[Path], font_number: int = -1) -> None:
    options = subset.Options(
        flavor="woff2",
        font_number=font_number,
        layout_features=["kern", "locl", "chws", "halt"],
        hinting=False,
    )
    font = subset.load_font(SYSTEM_FONTS / source, options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    for target in targets:
        subset.save_font(font, target, options)
        print(f"{target.name}: {len(text)} characters, {target.stat().st_size} bytes")


def main() -> None:
    text = (SITE / "src/content/zh.ts").read_text(encoding="utf-8")
    text += (SITE / "src/content/en.ts").read_text(encoding="utf-8")
    chinese = "".join(sorted({c for c in text if c > "\u2000"}))
    (SITE_FONTS / "noto-sans-sc-glyphs.txt").write_text(chinese, encoding="utf-8")
    for name, weight in (("Regular", 400), ("Bold", 700)):
        cut(
            f"opentype/noto/NotoSansCJK-{name}.ttc",
            chinese,
            [SITE_FONTS / f"noto-sans-sc-{weight}-subset.woff2"],
            SIMPLIFIED_CHINESE,
        )
    cut(
        "truetype/noto/NotoSansMono-Regular.ttf",
        ASCII,
        [
            SITE_FONTS / "noto-sans-mono-400-subset.woff2",
            APP_FONTS / "noto-sans-mono-400-subset.woff2",
        ],
    )


if __name__ == "__main__":
    main()
