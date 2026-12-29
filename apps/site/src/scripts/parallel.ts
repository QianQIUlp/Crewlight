import { calm, setText, whenSeen } from "./motion";

/** How long the whole example takes. */
const LENGTH_MS = 7_000;

interface Frame {
  at: number;
  event: string;
  lastEvent: string;
  crewlight: string;
  wrong: boolean;
  asking: boolean;
  read: string;
  bash: string;
}

const root = document.querySelector<HTMLElement>("[data-parallel]");
if (root) {
  start(root);
}

function start(demo: HTMLElement): void {
  const { frames, stop, labels } = JSON.parse(demo.dataset.frames!) as {
    frames: Frame[];
    /** Where the demo waits for the visitor's answer. */
    stop: number;
    labels: { play: string; allow: string; again: string };
  };
  const find = <Type extends Element>(name: string) =>
    demo.querySelector<Type>(`[data-${name}]`)!;
  const slider = find<HTMLInputElement>("time");
  const button = find<HTMLButtonElement>("play");
  const tracks = [...demo.querySelectorAll<HTMLElement>("[data-done]")];
  const head = find<HTMLElement>("head");
  let playing = 0;

  function show(time: number): void {
    const frame = frames.findLast(({ at }) => at <= time) ?? frames[0]!;
    slider.value = String(time);
    for (const track of tracks) {
      track.style.clipPath = `inset(0 ${100 - time}% 0 0)`;
    }
    head.style.left = `${time}%`;
    setText(find("event"), frame.event);
    setText(find("last-event"), frame.lastEvent);
    setText(find("crewlight"), frame.crewlight);
    setText(find("read"), frame.read);
    setText(find("bash"), frame.bash);
    demo.toggleAttribute("data-wrong", frame.wrong);
    demo.toggleAttribute("data-asking", frame.asking);
    setText(
      button,
      time >= 100 ? labels.again : time === stop ? labels.allow : labels.play,
    );
  }

  function playTo(target: number): void {
    const from = Number(slider.value);
    const run = (playing += 1);
    const began = performance.now();
    const step = (now: number) => {
      if (run !== playing) {
        return;
      }
      const time = Math.min(target, from + ((now - began) / LENGTH_MS) * 100);
      show(time);
      if (time < target) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  slider.addEventListener("input", () => {
    playing += 1;
    show(Number(slider.value));
  });
  button.addEventListener("click", () => {
    const time = Number(slider.value);
    if (time >= 100) {
      show(0);
    }
    playTo(Number(slider.value) < stop ? stop : 100);
  });
  button.hidden = false;
  show(stop);
  if (!calm) {
    whenSeen(demo, () => {
      show(0);
      playTo(stop);
    });
  }
}
