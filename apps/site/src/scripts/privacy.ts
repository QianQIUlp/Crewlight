import { fill, type Copy } from "../content";
import { keep, SAMPLE_CONTENT } from "../lib/payload";
import { calm, setText, whenSeen } from "./motion";

const root = document.querySelector<HTMLElement>("[data-privacy]");
if (root) {
  start(root);
}

function start(section: HTMLElement): void {
  const labels = JSON.parse(section.dataset.labels!) as Copy["privacy"];
  const find = <Type extends HTMLElement>(name: string) =>
    section.querySelector<Type>(`[data-${name}]`)!;
  const input = section.querySelector("textarea")!;
  const ink = find("ink");
  const sheet = find("sheet");
  const reference = keep(SAMPLE_CONTENT);

  input.readOnly = false;
  input.addEventListener("input", (event) => {
    write(input.value);
    const { data } = event as InputEvent;
    if (data && !calm) {
      bounce(data.slice(-1));
    }
    // The adapter runs again on every key.
    const kept = keep(input.value);
    setText(find("output"), kept);
    setText(
      find("verdict"),
      kept === reference
        ? fill(labels.same, { n: String([...input.value].length) })
        : labels.different,
    );
  });
  if (!calm) {
    sheet.dataset.waiting = "";
    whenSeen(sheet, () => delete sheet.dataset.waiting);
  }

  /**
   * Shows the text behind the transparent field. A new letter can be read for
   * a moment and is then blacked out, so letters that stay keep their element.
   */
  function write(text: string): void {
    const letters = [...text];
    const old = [...ink.children];
    let same = 0;
    while (same < letters.length && letters[same] === old[same]?.textContent) {
      same += 1;
    }
    let tail = 0;
    while (
      tail < letters.length - same &&
      tail < old.length - same &&
      letters.at(-1 - tail) === old.at(-1 - tail)!.textContent
    ) {
      tail += 1;
    }
    for (const letter of old.slice(same, old.length - tail)) {
      letter.remove();
    }
    const before = ink.children[same] ?? null;
    for (const letter of letters.slice(same, letters.length - tail)) {
      const element = document.createElement("s");
      element.textContent = letter;
      ink.insertBefore(element, before);
    }
  }

  /** What was typed flies to the other side, is turned away and falls. */
  function bounce(text: string): void {
    const base = section.getBoundingClientRect();
    const from = input.getBoundingClientRect();
    const wall = find("kept").getBoundingClientRect();
    const beside = wall.left > from.left;
    const start = {
      x: Math.min(from.right, from.left + 260) - base.left,
      y: from.top - base.top + 10,
    };
    const hit = beside
      ? { x: wall.left - base.left - 22, y: start.y - 60 }
      : { x: start.x - 40, y: wall.top - base.top - 30 };
    const letter = document.createElement("span");
    letter.className = "letter";
    letter.ariaHidden = "true";
    letter.textContent = text;
    section.append(letter);
    letter
      .animate(
        [
          { translate: `${start.x}px ${start.y}px`, opacity: 1 },
          {
            translate: `${hit.x}px ${hit.y}px`,
            opacity: 1,
            offset: 0.4,
            easing: "ease-in",
          },
          {
            translate: `${hit.x - 46}px ${hit.y + 190}px`,
            rotate: "-140deg",
            opacity: 0,
          },
        ],
        { duration: 850, easing: "ease-out" },
      )
      .finished.finally(() => letter.remove());
  }
}
