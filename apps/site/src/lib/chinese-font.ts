import glyphs from "../assets/fonts/noto-sans-sc-glyphs.txt?raw";

/**
 * The Chinese font holds only the characters this site uses. A new character
 * would fall back to whatever font the visitor has, so the build stops instead.
 */
export function assertGlyphs(text: string): void {
  const covered = new Set(glyphs);
  const missing = new Set(
    [...text].filter(
      (character) =>
        character > "\u2000" &&
        // An invisible place to break a line needs no glyph.
        character !== "\u200b" &&
        !covered.has(character),
    ),
  );
  if (missing.size > 0) {
    throw new Error(
      `The Chinese font lacks ${[...missing].join("")}. Run apps/site/scripts/subset-fonts.py.`,
    );
  }
}
