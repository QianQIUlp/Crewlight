import { fill, type Copy } from "../content";
import { keep, SAMPLE_CONTENT } from "../lib/payload";
import { calm, setText } from "./motion";

const root = document.querySelector<HTMLElement>("[data-privacy]");
if (root) {
  start(root);
}

function start(demo: HTMLElement): void {
  const labels = JSON.parse(demo.dataset.labels!) as Copy["privacy"];
  const input = demo.querySelector<HTMLTextAreaElement>("textarea")!;
  const output = demo.querySelector("[data-output]")!;
  const verdict = demo.querySelector("[data-verdict]")!;
  const reference = keep(SAMPLE_CONTENT);

  input.readOnly = false;
  input.addEventListener("input", (event) => {
    const { data } = event as InputEvent;
    if (data && !calm) {
      bounce(data.slice(-1));
    }
    // The adapter runs again on every key.
    const kept = keep(input.value);
    setText(output, kept);
    setText(
      verdict,
      kept === reference
        ? fill(labels.same, { n: String([...input.value].length) })
        : labels.different,
    );
  });

  /** What was typed flies to the other side, is turned away and falls. */
  function bounce(text: string): void {
    const base = demo.getBoundingClientRect();
    const from = input.getBoundingClientRect();
    const wall = output.closest(".card")!.getBoundingClientRect();
    const beside = wall.left > from.right;
    const start = {
      x: from.right - base.left - 60,
      y: from.top - base.top + from.height / 2,
    };
    const hit = beside
      ? { x: wall.left - base.left - 14, y: start.y - 30 }
      : { x: start.x - 40, y: wall.top - base.top - 24 };
    const letter = document.createElement("span");
    letter.className = "letter";
    letter.ariaHidden = "true";
    letter.textContent = text;
    demo.append(letter);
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
            translate: `${hit.x - 36}px ${hit.y + 130}px`,
            rotate: "-140deg",
            opacity: 0,
          },
        ],
        { duration: 800, easing: "ease-out" },
      )
      .finished.finally(() => letter.remove());
  }
}
