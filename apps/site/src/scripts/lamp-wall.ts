import {
  playSession,
  SESSION_COUNT,
  type SessionOutcome,
} from "../lib/simulation";

const COLUMNS = 50;
const ROWS = SESSION_COUNT / COLUMNS;
const FRAME_BUDGET_MS = 8;
const COLORS = { pending: "#1e2221", off: "#454d4a", on: "#ffb000" };

type Missed = (outcome: SessionOutcome) => boolean;

const root = document.querySelector<HTMLElement>("[data-wall]");
if (root) {
  start(root);
}

function start(wall: HTMLElement): void {
  const { count, again, running } = wall.dataset as Record<string, string>;
  const button = wall.querySelector<HTMLButtonElement>("[data-again]")!;
  const panels: { side: string; missed: Missed }[] = [
    { side: "last-event", missed: (outcome) => outcome.missedByLastEvent > 0 },
    { side: "crewlight", missed: (outcome) => outcome.missedByCrewlight > 0 },
  ];
  const sides = panels.map(({ side, missed }) => {
    const panel = wall.querySelector(`[data-side="${side}"]`)!;
    return {
      canvas: panel.querySelector("canvas")!,
      counter: panel.querySelector("[data-count]")!,
      missed,
    };
  });
  const number = new Intl.NumberFormat("en");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let outcomes: SessionOutcome[] = [];
  let run = 0;

  function paint(from: number): void {
    for (const { canvas, missed } of sides) {
      const context = canvas.getContext("2d")!;
      const cell = canvas.width / COLUMNS;
      for (let index = from; index < SESSION_COUNT; index += 1) {
        const outcome = outcomes[index];
        context.fillStyle = !outcome
          ? COLORS.pending
          : missed(outcome)
            ? COLORS.off
            : COLORS.on;
        context.beginPath();
        context.arc(
          ((index % COLUMNS) + 0.5) * cell,
          (Math.floor(index / COLUMNS) + 0.5) * cell,
          cell * 0.36,
          0,
          2 * Math.PI,
        );
        context.fill();
        if (!outcome && from > 0) {
          // Lamps behind the current one have not changed.
          break;
        }
      }
    }
  }

  function resize(): void {
    for (const { canvas } of sides) {
      const width = Math.round(canvas.clientWidth * devicePixelRatio);
      if (width > 0 && width !== canvas.width) {
        canvas.width = width;
        canvas.height = Math.round((width * ROWS) / COLUMNS);
      }
    }
    paint(0);
  }

  function showCounts(): void {
    for (const { counter, missed } of sides) {
      counter.textContent = count!
        .replace("{missed}", number.format(outcomes.filter(missed).length))
        .replace("{total}", number.format(outcomes.length));
    }
  }

  function play(firstSeed: number): void {
    run += 1;
    const current = run;
    outcomes = [];
    button.disabled = true;
    button.textContent = running!;
    paint(0);

    const step = () => {
      if (current !== run) {
        return;
      }
      const from = outcomes.length;
      const deadline = performance.now() + (still ? Infinity : FRAME_BUDGET_MS);
      while (outcomes.length < SESSION_COUNT && performance.now() < deadline) {
        outcomes.push(playSession(firstSeed + outcomes.length));
      }
      paint(from);
      showCounts();
      if (outcomes.length < SESSION_COUNT) {
        requestAnimationFrame(step);
      } else {
        button.disabled = false;
        button.textContent = again!;
      }
    };
    requestAnimationFrame(step);
  }

  button.addEventListener("click", () =>
    play(1 + Math.floor(Math.random() * 1_000_000_000)),
  );
  new ResizeObserver(resize).observe(wall);
  resize();
  new IntersectionObserver(
    (entries, observer) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        play(1);
      }
    },
    { rootMargin: "0px 0px -25% 0px" },
  ).observe(sides[0]!.canvas);
}
