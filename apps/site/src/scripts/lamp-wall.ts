import {
  playSession,
  replaySession,
  SESSION_COUNT,
  type SessionOutcome,
} from "../lib/simulation";
import { calm } from "./motion";

const COLUMNS = 50;
const ROWS = SESSION_COUNT / COLUMNS;
const FRAME_BUDGET_MS = 8;
const COLORS = { pending: "#24433a", off: "#476a5e", on: "#f2b65c" };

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
  const xray = wall.querySelector<HTMLElement>("[data-xray]")!;
  let outcomes: SessionOutcome[] = [];
  let run = 0;
  let firstSeed = 1;
  let chosen: number | undefined;

  function paint(from: number): void {
    for (const { canvas, missed } of sides) {
      const context = canvas.getContext("2d")!;
      const cell = canvas.width / COLUMNS;
      if (from === 0) {
        context.clearRect(0, 0, canvas.width, canvas.height);
      }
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
        if (index === chosen) {
          context.lineWidth = cell * 0.14;
          context.strokeStyle = "#ffffff";
          context.beginPath();
          context.arc(
            ((index % COLUMNS) + 0.5) * cell,
            (Math.floor(index / COLUMNS) + 0.5) * cell,
            cell * 0.43,
            0,
            2 * Math.PI,
          );
          context.stroke();
        }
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

  /** Shows one session step by step: what was true, and what each list said. */
  function open(index: number): void {
    if (index >= outcomes.length) {
      return;
    }
    chosen = index;
    paint(0);
    const moments = [...replaySession(firstSeed + index)];
    const { missedByLastEvent, moments: open } = outcomes[index]!;
    xray.querySelector("[data-xray-title]")!.textContent = (
      open === 0
        ? xray.dataset.none!
        : missedByLastEvent > 0
          ? xray.dataset.lost!
          : xray.dataset.kept!
    )
      .replace("{n}", number.format(index + 1))
      .replace("{open}", String(open))
      .replace("{missed}", String(missedByLastEvent));
    for (const key of ["waiting", "lastEvent", "crewlight"] as const) {
      xray.querySelector(`[data-row="${key}"]`)!.replaceChildren(
        ...moments.map((moment, step) => {
          const cell = document.createElement("i");
          cell.toggleAttribute("data-on", moment[key]);
          cell.toggleAttribute("data-missed", moment.waiting && !moment[key]);
          cell.style.animationDelay = `${step * 12}ms`;
          return cell;
        }),
      );
    }
    xray.toggleAttribute("data-empty", false);
  }

  function play(seed: number): void {
    firstSeed = seed;
    chosen = undefined;
    xray.toggleAttribute("data-empty", true);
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
      const deadline = performance.now() + (calm ? Infinity : FRAME_BUDGET_MS);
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
        open(outcomes.findIndex(({ missedByLastEvent }) => missedByLastEvent));
      }
    };
    requestAnimationFrame(step);
  }

  button.addEventListener("click", () =>
    play(1 + Math.floor(Math.random() * 1_000_000_000)),
  );
  for (const { canvas } of sides) {
    canvas.addEventListener("click", ({ offsetX, offsetY }) => {
      const cell = canvas.clientWidth / COLUMNS;
      open(Math.floor(offsetY / cell) * COLUMNS + Math.floor(offsetX / cell));
    });
  }
  xray.querySelector("[data-next]")!.addEventListener("click", () => {
    const from = (chosen ?? 0) + 1;
    const later = outcomes.findIndex(
      ({ missedByLastEvent }, index) => index >= from && missedByLastEvent,
    );
    open(Math.max(0, later));
  });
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
