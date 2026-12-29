#!/usr/bin/env python3
"""Cuts the fonts down to the characters this project uses.

Noto Sans SC: the characters on the Chinese page. Run this after changing the
Chinese text; the site build checks the result.
IBM Plex Sans and Mono: Latin, for the site and the desktop app. Their license
reserves the name "Plex" for the originals, so the cut fonts get another one.

Needs fonttools with brotli, and the fonts themselves (Debian: fonts-noto-cjk
and fonts-ibm-plex).
"""

from pathlib import Path

from fontTools import subset

SITE = Path(__file__).resolve().parent.parent
SITE_FONTS = SITE / "src/assets/fonts"
APP_FONTS = SITE.parent.parent / "packages/companion/assets/fonts"
SYSTEM_FONTS = Path("/usr/share/fonts")
SIMPLIFIED_CHINESE = 2  # Position in the .ttc collection.
LATIN = "".join(map(chr, [*range(0x20, 0x7F), *range(0xA0, 0x180)]))
LATIN += "\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u2212"
NAMES = {1, 3, 4, 6, 16}  # The entries of the name table that name the font.


def cut(
    source: str,
    text: str,
    targets: list[Path],
    font_number: int = -1,
    name: str | None = None,
) -> None:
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
    if name:
        for record in font["name"].names:
            if record.nameID in NAMES:
                text_name = name.replace(" ", "") if record.nameID == 6 else name
                record.string = text_name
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
    for source, family, weight in (
        ("IBMPlexSans-Regular", "Crewlight Sans", 400),
        ("IBMPlexSans-SemiBold", "Crewlight Sans", 600),
        ("IBMPlexMono-Regular", "Crewlight Mono", 400),
    ):
        file = f"{family.lower().replace(' ', '-')}-{weight}.woff2"
        cut(
            f"truetype/ibm-plex/{source}.ttf",
            LATIN,
            [SITE_FONTS / file, APP_FONTS / file],
            name=family,
        )


if __name__ == "__main__":
    main()
