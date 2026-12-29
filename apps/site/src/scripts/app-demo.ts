import { AgentHooks, AGENTS } from "../lib/agents";
import { Crew } from "../lib/crew";
import { mountApp } from "./app-frame";
import { playWhileVisible } from "./motion";

const TICK_MS = 1_700;

const root = document.querySelector<HTMLElement>("[data-app]");
if (root) {
  // The app is only loaded when the visitor gets near it.
  new IntersectionObserver(
    (entries, observer) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        start(root);
      }
    },
    { rootMargin: "400px 0px" },
  ).observe(root);
}

type State = "working" | "asking" | "failed" | "finished";

function start(section: HTMLElement): void {
  const find = <Type extends HTMLElement>(name: string) =>
    section.querySelector<Type>(`[data-${name}]`)!;
  const labels = JSON.parse(section.dataset.labels!) as {
    pause: string;
    resume: string;
  };
  const act = (name: string) =>
    section.querySelector<HTMLButtonElement>(`[data-act="${name}"]`)!;
  const buttons = {
    ask: act("ask"),
    fail: act("fail"),
    finish: act("finish"),
    allow: act("allow"),
  };

  const crew = new Crew(AGENTS);
  const agents = AGENTS.map(({ id, agent, jobs }) => ({
    hooks: new AgentHooks(crew, id),
    canFail: agent === "Claude Code",
    jobs,
    job: 0,
    busy: false,
    state: "working" as State,
  }));
  type Worker = (typeof agents)[number];
  let turn = 0;

  const now = Date.now();
  agents.forEach(({ hooks }, index) =>
    hooks.startTurn(now - 70_000 - index * 53_000),
  );
  agents[3]!.hooks.ask(now - 130_000);
  agents[3]!.state = "asking";
  agents[4]!.hooks.finishTurn(now - 40_000);
  agents[4]!.state = "finished";

  /** The next agent in line, so that every click hits another one. */
  function pick(...tests: ((worker: Worker) => boolean)[]): Worker | undefined {
    for (const test of tests) {
      for (let step = 1; step <= agents.length; step += 1) {
        const worker = agents[(turn + step) % agents.length]!;
        if (test(worker)) {
          turn += step;
          return worker;
        }
      }
    }
    return undefined;
  }
  const working = ({ state }: Worker) => state === "working";
  const idle = ({ state }: Worker) => state !== "working" && state !== "asking";

  function resume(worker: Worker): void {
    if (idle(worker)) {
      worker.hooks.startTurn();
    }
    worker.state = "working";
    worker.busy = false;
  }

  function advance(worker: Worker): void {
    if (worker.busy) {
      worker.hooks.finishTool();
      worker.job += 1;
    } else {
      worker.hooks.startTool(
        worker.jobs[worker.job % worker.jobs.length]!.tool,
      );
    }
    worker.busy = !worker.busy;
  }

  function showButtons(): void {
    buttons.ask.disabled = !agents.some(({ state }) => state !== "asking");
    buttons.fail.disabled = !agents.some(
      (worker) => worker.canFail && worker.state !== "failed",
    );
    buttons.finish.disabled = !agents.some(
      ({ state }) => state !== "finished" && state !== "asking",
    );
    buttons.allow.disabled = !agents.some(({ state }) => state === "asking");
  }

  function onClick(button: HTMLButtonElement, change: () => void): void {
    button.addEventListener("click", () => {
      change();
      showButtons();
    });
  }

  onClick(buttons.ask, () => {
    const worker = pick(working, idle);
    if (worker) {
      resume(worker);
      worker.hooks.finishTool();
      worker.hooks.ask();
      worker.state = "asking";
    }
  });
  onClick(buttons.fail, () => {
    const worker = pick(
      (one) => one.canFail && working(one),
      (one) => one.canFail && one.state !== "failed",
    );
    if (worker) {
      worker.hooks.fail();
      worker.state = "failed";
    }
  });
  onClick(buttons.finish, () => {
    const worker = pick(working, ({ state }) => state === "failed");
    if (worker) {
      resume(worker);
      worker.hooks.finishTurn();
      worker.state = "finished";
    }
  });
  onClick(buttons.allow, () => {
    const worker = pick(({ state }) => state === "asking");
    if (worker) {
      worker.hooks.finishTool();
      resume(worker);
    }
  });

  const { companion } = mountApp(find("companion"), crew, "companion");
  // On a phone the companion is all there is. Beside the desktop it is small.
  companion.set({
    expanded: getComputedStyle(find("desktop")).display === "none",
  });
  mountApp(find("desktop"), crew, "desktop", companion);
  showButtons();
  playWhileVisible(
    section,
    find<HTMLButtonElement>("pause"),
    labels,
    () => {
      const worker = pick(working);
      if (worker) {
        advance(worker);
      }
    },
    TICK_MS,
  );
}
