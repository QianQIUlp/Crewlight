import {
  AgentHooks,
  AGENTS,
  OPENING_QUESTION,
  OPENING_WAIT_MS,
  type Agent,
} from "../lib/agents";
import { Crew } from "../lib/crew";
import { fill, type Copy } from "../content";
import { mountApp } from "./app-frame";
import { calm, playWhileVisible, setText } from "./motion";

const TICK_MS = 100;
/** A visitor who does not play along gets to see the answer. */
const REVEAL_AFTER_MS = 14_000;
const NEXT_QUESTION_MS = 6_500;
const LINES_KEPT = 9;

type Labels = Copy["stage"];

/** One terminal window with an agent in it. */
class Terminal {
  readonly id: string;
  readonly #agent: Agent;
  readonly #hooks: AgentHooks;
  readonly #window: HTMLElement;
  readonly #lines: HTMLElement;
  #job: number;
  #wait: number;
  #busy = false;
  asking = false;

  constructor(window: HTMLElement, crew: Crew, index: number) {
    this.id = window.dataset.terminal!;
    this.#agent = AGENTS.find(({ id }) => id === this.id)!;
    this.#hooks = new AgentHooks(crew, this.id);
    this.#window = window;
    this.#lines = window.querySelector("[data-lines]")!;
    // The server has already printed the first jobs.
    this.#job = 2;
    this.#wait = 300 + index * 430;

    const now = Date.now();
    if (this.id === OPENING_QUESTION) {
      this.#hooks.startTurn(now - OPENING_WAIT_MS - 60_000);
      this.#hooks.ask(now - OPENING_WAIT_MS);
      this.asking = true;
    } else {
      this.#hooks.startTurn(now - 90_000 - index * 47_000);
    }
  }

  tick(): void {
    this.#wait -= TICK_MS;
    if (this.asking || this.#wait > 0) {
      return;
    }
    const { jobs } = this.#agent;
    const job = jobs[this.#job % jobs.length]!;
    if (this.#busy) {
      this.#print("result", job.result);
      this.#hooks.finishTool();
      this.#job += 1;
      this.#wait = 500 + Math.random() * 1_100;
    } else {
      this.#print("job", `${job.tool} ${job.detail}`);
      this.#hooks.startTool(job.tool);
      this.#wait = 900 + Math.random() * 2_300;
    }
    this.#busy = !this.#busy;
  }

  ask(): void {
    if (this.#busy) {
      this.#hooks.finishTool();
      this.#busy = false;
    }
    const template =
      document.querySelector<HTMLTemplateElement>("#question-template")!;
    const question = template.content.cloneNode(true) as DocumentFragment;
    setText(
      question.querySelector("[data-command]")!,
      this.#agent.question.command,
    );
    this.#add(question.firstElementChild!);
    this.#hooks.ask();
    this.asking = true;
  }

  answer(allowed: boolean): void {
    const { command, result } = this.#agent.question;
    this.#lines.querySelector("[data-question]")?.remove();
    this.#print("job", `Bash ${command}`);
    this.#print("result", allowed ? "running" : "denied by you");
    this.asking = false;
    this.#wait = 1_200;
    if (!allowed) {
      this.#hooks.deny();
      return;
    }
    // No agent reports the approval. Crewlight hears of it when the command
    // has ended, and the lamp goes out then.
    setTimeout(() => {
      setText(this.#lines.lastElementChild!, result);
      this.#hooks.finishTool();
    }, 900);
    this.#wait = 2_100;
  }

  raise(): void {
    for (const other of document.querySelectorAll("[data-terminal]")) {
      other.toggleAttribute("data-front", other === this.#window);
    }
  }

  refuse(): void {
    if (!calm) {
      this.#window.animate(
        { translate: ["0", "-5px", "4px", "-2px", "0"] },
        { duration: 280 },
      );
    }
  }

  #print(kind: "job" | "result", text: string): void {
    const line = document.createElement("p");
    line.className = kind;
    line.textContent = text;
    this.#add(line);
  }

  #add(line: Element): void {
    this.#lines.append(line);
    while (this.#lines.children.length > LINES_KEPT) {
      this.#lines.firstElementChild!.remove();
    }
  }
}

const stage = document.querySelector<HTMLElement>("[data-stage]");
if (stage) {
  start(stage);
}

function start(root: HTMLElement): void {
  const labels = JSON.parse(root.dataset.labels!) as Labels;
  const find = <Type extends HTMLElement>(name: string) =>
    root.querySelector<Type>(`[data-${name}]`)!;
  const message = find("message");
  const clock = find("clock");
  const pause = find<HTMLButtonElement>("pause");
  const companion = find("companion");
  const invitation = find("invitation");
  const turnOff = find<HTMLButtonElement>("turn-off");

  const crew = new Crew(AGENTS);
  const terminals = [
    ...root.querySelectorAll<HTMLElement>("[data-terminal]"),
  ].map((window, index) => new Terminal(window, crew, index));

  let on = false;
  let looking = 0;
  let calmFor = 0;
  let next = 0;
  let mounted = false;

  const asking = () => terminals.find((terminal) => terminal.asking);

  function say(text: string, values: Record<string, string> = {}): void {
    setText(message, fill(text, values));
  }

  /** The page glows with the companion, which only knows what hooks reported. */
  function light(): void {
    const lit = crew.waiting().length > 0;
    companion.toggleAttribute("data-lit", lit);
    root.toggleAttribute("data-lit", lit && on);
    document.body.dataset.lamp = lit ? "on" : "off";
  }

  function switchTo(value: boolean): void {
    on = value;
    companion.hidden = !on;
    invitation.hidden = on;
    turnOff.hidden = !on;
    if (on && !mounted) {
      mounted = true;
      mountApp(companion, crew, "companion");
    }
    light();
    describe();
  }

  function describe(): void {
    const terminal = asking();
    if (!terminal) {
      say(labels.calm);
    } else if (on) {
      say(labels.waiting, { id: terminal.id });
    } else {
      looking = 0;
      say(labels.find);
    }
  }

  function look(terminal: Terminal): void {
    terminal.raise();
    if (on || !asking()) {
      return;
    }
    if (!terminal.asking) {
      terminal.refuse();
      say(labels.wrong, { id: terminal.id });
      return;
    }
    const seconds = (looking / 1_000).toFixed(1);
    switchTo(true);
    say(labels.found, { id: terminal.id, seconds });
  }

  function tick(): void {
    for (const terminal of terminals) {
      terminal.tick();
    }
    const terminal = asking();
    setText(clock, terminal && !on ? `${(looking / 1_000).toFixed(0)} s` : "");
    if (terminal) {
      calmFor = 0;
      looking += TICK_MS;
      if (!on && looking >= REVEAL_AFTER_MS) {
        switchTo(true);
        say(labels.reveal, { id: terminal.id });
      }
      return;
    }
    calmFor += TICK_MS;
    if (calmFor >= NEXT_QUESTION_MS) {
      terminals[next % terminals.length]!.ask();
      next += 1;
      describe();
    }
  }

  crew.onChange(light);
  for (const window of root.querySelectorAll<HTMLElement>("[data-terminal]")) {
    const terminal = terminals.find(
      ({ id }) => id === window.dataset.terminal,
    )!;
    window.addEventListener("click", (event) => {
      const answer = (event.target as Element).closest<HTMLElement>(
        "[data-answer]",
      );
      if (answer && terminal.asking) {
        look(terminal);
        terminal.answer(answer.dataset.answer === "yes");
        say(labels.answered, { id: terminal.id });
        return;
      }
      look(terminal);
    });
  }
  find("turn-on").addEventListener("click", () => switchTo(true));
  turnOff.addEventListener("click", () => switchTo(false));
  companion.addEventListener("dismiss", () => switchTo(false));

  // Without motion the page starts with the answer.
  switchTo(calm);
  playWhileVisible(root, pause, labels, tick, TICK_MS);
}
