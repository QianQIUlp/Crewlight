import { describeRow } from "../lib/board-view";
import { Scenario } from "../lib/scenario";
import type { Copy } from "../content";

const TICK_MS = 1_800;
const NEXT_QUESTION_MS = 7_000;
const LAMP_COLOR = "#ffb000";
const GROUND_COLOR = "#dfe3e2";

interface Labels {
  states: Copy["board"]["states"];
  pause: string;
  resume: string;
  terminal: Copy["terminal"];
  lamp: Copy["lamp"];
}

const root = document.querySelector<HTMLElement>("[data-board]");
if (root) {
  start(root);
}

function start(board: HTMLElement): void {
  const labels = JSON.parse(board.dataset.labels!) as Labels;
  const find = <Type extends Element>(name: string) =>
    board.querySelector<Type>(`[data-${name}]`)!;
  const list = find<HTMLOListElement>("strips");
  const toggle = find<HTMLButtonElement>("toggle");
  const status = find<HTMLElement>("status");
  const prompt = find<HTMLElement>("prompt");
  const reply = find<HTMLElement>("reply");
  const strips = new Map(
    [...list.children].map((strip) => [
      (strip as HTMLElement).dataset.id!,
      strip as HTMLElement,
    ]),
  );
  const themeColor = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )!;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const scenario = new Scenario(Date.now());
  let paused = still;
  let visible = false;
  let turn = 0;
  let asked = 0;
  /** Time that has passed on the board since the last answer. */
  let calmFor = 0;

  function render(): void {
    const now = Date.now();
    const before = new Map(
      [...strips].map(([id, strip]) => [id, strip.offsetTop]),
    );
    for (const row of scenario.rows(now)) {
      const view = describeRow(row, labels.states, now);
      const strip = strips.get(row.id)!;
      strip.toggleAttribute("data-lamp", view.lamp);
      setText(strip.querySelector("[data-state]")!, view.state);
      setText(strip.querySelector("[data-wait]")!, view.wait);
      list.append(strip);
    }
    if (!still) {
      for (const [id, strip] of strips) {
        const moved = before.get(id)! - strip.offsetTop;
        if (moved) {
          strip.animate(
            [{ transform: `translateY(${moved}px)` }, { transform: "none" }],
            { duration: 260, easing: "cubic-bezier(0.2, 0, 0, 1)" },
          );
        }
      }
    }
  }

  function showLamp(): void {
    const id = scenario.waiting;
    const on = id !== undefined;
    document.body.dataset.lamp = on ? "on" : "off";
    themeColor.content = on ? LAMP_COLOR : GROUND_COLOR;
    for (const text of document.querySelectorAll("[data-lamp-text]")) {
      setText(text, on ? labels.lamp.on : labels.lamp.off);
    }
    prompt.hidden = !on;
    reply.hidden = on;
    if (id === undefined) {
      return;
    }
    const { agent, command } = Scenario.sample(id);
    setText(find("terminal-title"), labels.terminal.title.replace("{id}", id));
    setText(
      find("question"),
      labels.terminal.question.replace("{agent}", agent),
    );
    setText(find("command"), command);
  }

  function answer(allowed: boolean): void {
    const id = scenario.waiting;
    if (id === undefined) {
      return;
    }
    scenario.answer(id, allowed, Date.now());
    calmFor = 0;
    const text = allowed ? labels.terminal.allowed : labels.terminal.denied;
    setText(reply, text.replace("{id}", id));
    setText(status, `${reply.textContent} ${labels.lamp.off}`);
    showLamp();
    render();
  }

  function tick(): void {
    if (paused || !visible || document.hidden) {
      return;
    }
    const now = Date.now();
    if (scenario.waiting === undefined) {
      calmFor += TICK_MS;
      if (calmFor >= NEXT_QUESTION_MS) {
        asked += 1;
        const id = Scenario.ids[asked % Scenario.ids.length]!;
        scenario.ask(id, now);
        setText(status, labels.terminal.announceAsk.replace("{id}", id));
        showLamp();
        render();
        return;
      }
    }
    turn += 1;
    scenario.advance(Scenario.ids[(turn * 2) % Scenario.ids.length]!, now);
    render();
  }

  function setPaused(value: boolean): void {
    paused = value;
    setText(toggle, paused ? labels.resume : labels.pause);
  }

  find("allow").addEventListener("click", () => answer(true));
  find("deny").addEventListener("click", () => answer(false));
  toggle.addEventListener("click", () => setPaused(!paused));
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
  }).observe(board);

  setPaused(paused);
  render();
  toggle.hidden = false;
  setInterval(tick, TICK_MS);
  // The clock of the open question.
  setInterval(() => {
    if (!paused && visible && !document.hidden && scenario.waiting) {
      render();
    }
  }, 1_000);
}

function setText(element: Element, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}
