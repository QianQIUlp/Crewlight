import { fill, type Copy } from "../content";
import { MORNING, planMorning } from "../lib/day";
import { calm, setText, whenSeen } from "./motion";

const root = document.querySelector<HTMLElement>("[data-morning]");
if (root) {
  start(root);
}

function start(morning: HTMLElement): void {
  const labels = JSON.parse(morning.dataset.labels!) as Copy["morning"];
  const find = <Type extends Element>(name: string) =>
    morning.querySelector<Type>(`[data-${name}]`)!;
  const slider = find<HTMLInputElement>("interval");
  const lanes = [...morning.querySelectorAll("[data-lane]")];
  const looks = [...morning.querySelectorAll<SVGLineElement>("line")];
  const flag = find<HTMLElement>("flag");
  const button = find<HTMLButtonElement>("tell");
  const title = morning.querySelector("h2")!;
  let myself = slider.value;
  let settled = 0;

  /** At zero there is no time between two looks: Crewlight tells the user. */
  function show(): void {
    const interval = Number(slider.value);
    const told = interval === 0;
    const plan = planMorning(told ? "crewlight" : interval);
    plan.lanes.forEach(({ waits }, lane) => {
      const blocks = lanes[lane]!.querySelectorAll<SVGRectElement>("rect");
      waits.forEach(({ from, to }, index) => {
        const { style } = blocks[index]!;
        style.setProperty("x", `${from}px`);
        style.setProperty("width", `${Math.max(to - from, 0.8)}px`);
      });
    });
    looks.forEach((look, index) => {
      const at = Math.min((index + 1) * interval, MORNING);
      look.toggleAttribute("data-off", told || at >= MORNING);
      look.style.transform = `translate(${at}px)`;
    });

    const every = fill(labels.every, { n: slider.value });
    const total = duration(plan.waited, labels);
    for (const value of morning.querySelectorAll<HTMLElement>("[data-value]")) {
      setText(value, value.dataset.value === "every" ? every : total);
    }
    setText(flag, told ? "Crewlight" : every);
    flag.style.left = `${(100 * interval) / MORNING}%`;
    slider.ariaValueText = told ? "Crewlight" : every;
    morning.toggleAttribute("data-told", told);
    setText(button, told ? labels.back : labels.tell);
    if (!told) {
      myself = slider.value;
    }
    clearTimeout(settled);
    settled = window.setTimeout(
      () => setText(find("status"), title.innerText),
      600,
    );
  }

  slider.addEventListener("input", show);
  button.addEventListener("click", () => {
    slider.value = slider.value === "0" ? myself : "0";
    show();
  });
  button.hidden = false;
  if (calm) {
    return;
  }
  // The line arrives from a longer interval, which shows that it can move.
  const target = slider.value;
  slider.value = slider.max;
  show();
  whenSeen(find("looks"), () => {
    slider.value = target;
    show();
  });
}

function duration(minutes: number, labels: Copy["morning"]): string {
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? fill(labels.hours, { h: String(hours), m: String(minutes % 60) })
    : fill(labels.minutes, { m: String(minutes) });
}
