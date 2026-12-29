import { fill, type Copy } from "../content";
import { MORNING, planMorning } from "../lib/day";
import { setText } from "./motion";

const root = document.querySelector<HTMLElement>("[data-morning]");
if (root) {
  start(root);
}

function start(morning: HTMLElement): void {
  const labels = JSON.parse(morning.dataset.labels!) as Copy["morning"];
  const slider = morning.querySelector<HTMLInputElement>("[data-interval]")!;
  const lanes = [...morning.querySelectorAll("[data-lane]")];
  const looks = [...morning.querySelectorAll("[data-looks] rect")];
  const total = morning.querySelector("[data-total]")!;
  const answered = morning.querySelector("[data-answered]")!;
  const every = morning.querySelector("[data-every]")!;
  const ways = [
    ...morning.querySelectorAll<HTMLInputElement>('input[name="way"]'),
  ];

  function show(): void {
    const crewlight = ways.some(
      ({ checked, value }) => checked && value === "crewlight",
    );
    const interval = Number(slider.value);
    const plan = planMorning(crewlight ? "crewlight" : interval);
    plan.lanes.forEach(({ waits }, lane) => {
      const blocks = lanes[lane]!.querySelectorAll<SVGRectElement>("rect");
      waits.forEach(({ from, to }, index) => {
        place(blocks[index]!, from, Math.max(to - from, 0.8));
      });
    });
    looks.forEach((look, index) => {
      const at = (index + 1) * interval;
      look.toggleAttribute("data-off", crewlight || at > MORNING);
      look.setAttribute("x", String(Math.min(at, MORNING)));
    });
    morning.toggleAttribute("data-crewlight", crewlight);
    slider.disabled = crewlight;
    setText(every, fill(labels.every, { n: slider.value }));
    setText(total, duration(plan.waited, labels));
    setText(answered, fill(labels.answered, { n: String(plan.answered) }));
  }

  slider.addEventListener("input", show);
  for (const way of ways) {
    way.addEventListener("change", show);
  }
  show();
}

function place(block: SVGRectElement, from: number, width: number): void {
  block.style.setProperty("x", `${from}px`);
  block.style.setProperty("width", `${width}px`);
}

export function duration(minutes: number, labels: Copy["morning"]): string {
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? fill(labels.hours, { h: String(hours), m: String(minutes % 60) })
    : fill(labels.minutes, { m: String(minutes) });
}
