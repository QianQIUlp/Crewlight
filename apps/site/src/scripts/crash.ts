import { fill, type Copy } from "../content";
import { AgentHooks, AGENTS } from "../lib/agents";
import { Crew } from "../lib/crew";
import { mountApp } from "./app-frame";
import { calm, playWhileVisible, setText, whenSeen } from "./motion";

const TICK_MS = 1_100;
/** The three agents of this section. The second one waits for the user. */
const IDS = ["web-client", "checkout-api", "billing-worker"];
const COMMANDS = {
  kill: "pkill -9 -f crewlight",
  restart: "crewlight daemon --dashboard",
};

const root = document.querySelector<HTMLElement>("[data-crash]");
if (root) {
  whenSeen(root, () => start(root));
}

function start(demo: HTMLElement): void {
  const labels = JSON.parse(demo.dataset.labels!) as Copy["crash"]["demo"];
  const find = <Type extends HTMLElement>(name: string) =>
    demo.querySelector<Type>(`[data-${name}]`)!;
  const kill = find<HTMLButtonElement>("kill");
  const message = find("message");
  const app = find("companion");
  const queue = find("spool");
  const scene = find("scene");

  const crew = new Crew(AGENTS);
  const workers = IDS.map((id) => ({
    id,
    hooks: new AgentHooks(crew, id),
    jobs: AGENTS.find((agent) => agent.id === id)!.jobs,
    job: 0,
    busy: false,
    done: false,
  }));
  const now = Date.now();
  workers.forEach(({ hooks }, index) =>
    hooks.startTurn(now - 60_000 - index * 45_000),
  );
  workers[1]!.hooks.ask(now - 95_000);
  report("checkout-api", "PermissionRequest");

  let killedAt = 0;
  let turn = 0;

  function report(id: string, text: string): void {
    const agent = demo.querySelector(`[data-agent="${id}"]`)!;
    setText(agent.querySelector("[data-sent]")!, text);
  }

  /** A hook call on its way: to Crewlight, or straight to the disk. */
  function send(id: string, event: string, apply: () => void): void {
    report(id, event);
    const from = demo.querySelector(`[data-agent="${id}"]`)!;
    const to = crew.running ? app : queue;
    apply();
    show();
    if (calm) {
      return;
    }
    fly(from, to);
    if (crew.running) {
      setTimeout(() => fly(app, find("saved")), 380);
    }
  }

  function fly(from: Element, to: Element): void {
    const base = scene.getBoundingClientRect();
    const [start, end] = [from, to].map((element) => {
      const box = element.getBoundingClientRect();
      return {
        x: box.left + box.width / 2 - base.left,
        y: box.top + Math.min(box.height / 2, 60) - base.top,
      };
    });
    const dot = document.createElement("span");
    dot.className = "parcel";
    scene.append(dot);
    const at = ({ x, y }: { x: number; y: number }) => `${x}px ${y}px`;
    dot
      .animate(
        {
          translate: [at(start!), at(end!)],
          scale: ["0.4", "1", "1", "0.3"],
          opacity: [0, 1, 1, 0],
        },
        { duration: 520, easing: "cubic-bezier(0.4, 0, 0.3, 1)" },
      )
      .finished.finally(() => dot.remove());
  }

  function show(): void {
    demo.toggleAttribute("data-down", !crew.running);
    list(
      find("saved-list"),
      crew.saved.map(({ session, turn, work }) => [
        session.projectPath!,
        // The file keeps an open question apart from the turn it stops.
        work?.scopes.some(({ waits }) => waits.length > 0)
          ? "waiting_permission"
          : turn.status,
      ]),
    );
    list(
      find("spool-list"),
      crew.spool.map(({ projectPath, title }) => [projectPath!, title!]),
    );
    if (!crew.running) {
      setText(message, fill(labels.down, { n: String(crew.spooled) }));
    }
  }

  /** What is in the file, one line each. Old lines keep their elements. */
  function list(file: HTMLElement, lines: [string, string][]): void {
    while (file.children.length > lines.length) {
      file.lastElementChild!.remove();
    }
    lines.forEach(([folder, text], index) => {
      const line =
        file.children[index] ?? file.appendChild(document.createElement("i"));
      const name = folder.replace("/work/", "");
      line.toggleAttribute("data-lit", text === "waiting_permission");
      setText(line, `${name.padEnd(15)}${text}`);
    });
  }

  function advance(): void {
    turn += 1;
    const [first, , third] = workers;
    const worker = turn % 2 === 0 || first!.done ? third! : first!;
    if (!crew.running && worker === first && crew.spooled >= 2) {
      // One agent finishes while nobody listens.
      worker.done = true;
      send(worker.id, "Stop", () => worker.hooks.finishTurn());
      return;
    }
    const { tool } = worker.jobs[worker.job % worker.jobs.length]!;
    if (worker.busy) {
      send(worker.id, "PostToolUse", () => worker.hooks.finishTool());
      worker.job += 1;
    } else {
      send(worker.id, `PreToolUse ${tool}`, () => worker.hooks.startTool(tool));
    }
    worker.busy = !worker.busy;
  }

  kill.addEventListener("click", () => {
    if (crew.running) {
      killedAt = Date.now();
      crew.kill();
      setText(kill, COMMANDS.restart);
      kill.ariaLabel = labels.restart;
      show();
      return;
    }
    const replayed = crew.spooled;
    crew.restart();
    setText(kill, COMMANDS.kill);
    kill.ariaLabel = labels.kill;
    show();
    if (!calm) {
      fly(find("saved"), app);
      setTimeout(() => fly(queue, app), 160);
    }
    setText(
      message,
      fill(labels.back, {
        seconds: ((Date.now() - killedAt) / 1_000).toFixed(0),
        n: String(replayed),
        waiting: crew.waiting().join(", "),
      }),
    );
    const finished = workers[0]!;
    if (finished.done) {
      // Later the user gives the finished agent something new.
      setTimeout(() => {
        finished.done = false;
        send(finished.id, "UserPromptSubmit", () => finished.hooks.startTurn());
      }, 9_000);
    }
  });

  const { companion } = mountApp(app, crew, "companion");
  // On a phone the small window leaves room for what happens around it.
  companion.set({ expanded: matchMedia("(min-width: 52rem)").matches });
  setText(message, labels.up);
  kill.disabled = false;
  show();
  playWhileVisible(
    demo,
    find<HTMLButtonElement>("pause"),
    labels,
    advance,
    TICK_MS,
  );
}
