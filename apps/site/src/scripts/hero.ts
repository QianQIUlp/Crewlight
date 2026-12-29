import { AgentHooks, AGENTS } from "../lib/agents";
import { Crew } from "../lib/crew";
import { calm, setText } from "./motion";

const NEXT_QUESTION_MS = 6_000;

const hero = document.querySelector<HTMLElement>("[data-hero]");
if (hero) {
  start(hero);
}

/** Five agents. A click lets one of them stop and ask, or answers it. */
function start(root: HTMLElement): void {
  const sentences = JSON.parse(root.dataset.waiting!) as string[];
  const title = root.querySelector<HTMLElement>("[data-title]")!;
  const status = root.querySelector<HTMLElement>("[data-status]")!;
  const crew = new Crew(AGENTS);
  const lamps = [...root.querySelectorAll<HTMLElement>("[data-agent]")].map(
    (column) => ({
      column,
      hooks: new AgentHooks(crew, column.dataset.agent!),
    }),
  );
  let last = lamps.findIndex(({ column }) => column.hasAttribute("data-lit"));
  let timer = 0;

  for (const { hooks } of lamps) {
    hooks.startTurn();
  }
  lamps[last]!.hooks.ask();

  /** The light follows Crewlight, which only knows what the hooks reported. */
  crew.onChange(() => {
    const waiting = crew.waiting();
    for (const { column, hooks } of lamps) {
      column.toggleAttribute("data-lit", waiting.includes(hooks.agent.id));
    }
    const sentence = sentences[waiting.length]!;
    if (title.textContent !== sentence) {
      setText(title, sentence);
      setText(status, sentence);
      if (!calm) {
        title.animate({ opacity: [0, 1] }, { duration: 260 });
      }
    }
    clearTimeout(timer);
    if (waiting.length === 0) {
      timer = window.setTimeout(() => {
        last = (last + 2) % lamps.length;
        lamps[last]!.hooks.ask();
      }, NEXT_QUESTION_MS);
    }
  });

  for (const { column, hooks } of lamps) {
    column.querySelector("button")!.addEventListener("click", () => {
      if (column.hasAttribute("data-lit")) {
        hooks.finishTool();
      } else {
        hooks.ask();
      }
    });
  }
}
