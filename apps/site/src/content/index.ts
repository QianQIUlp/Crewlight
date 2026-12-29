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
