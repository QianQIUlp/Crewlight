import { en } from "./en";
import { zh, type Copy } from "./zh";

export type { Copy };
export type Locale = "en" | "zh";
export type { TranscriptLine } from "./en";
export { links } from "./links";

export const copy: Record<Locale, Copy> = { en, zh };

/** Replaces {name} with its value. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
}

export interface Piece {
  /** The words before the name. */
  text: string;
  /** The last of them, if a no-break space ties it to the name. */
  word?: string | undefined;
  name?: string | undefined;
  /** Punctuation that must stay on the same line as the name. */
  mark?: string | undefined;
}

/** Cuts a text at its {names}, so that each name can become an element. */
export function pieces(text: string): Piece[] {
  const parts = text.split(/\{(\w+)\}([,.，。、]?)/);
  return Array.from({ length: Math.ceil(parts.length / 3) }, (_, index) => {
    const [before, name, mark] = parts.slice(index * 3, index * 3 + 3);
    const [, text, word] = /^(.*?)([^ ，]*\u00a0)?$/.exec(before!)!;
    return { text: text!, word, name, mark };
  });
}
