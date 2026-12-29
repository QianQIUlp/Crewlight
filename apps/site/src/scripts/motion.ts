/** The visitor asked for less motion. */
export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setText(element: Element, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

/** Calls tick while the element is on screen and the visitor has not paused. */
export function playWhileVisible(
  element: Element,
  button: HTMLButtonElement,
  labels: { pause: string; resume: string },
  tick: () => void,
  everyMs: number,
): void {
  let visible = false;
  let paused = calm;
  const show = () => setText(button, paused ? labels.resume : labels.pause);
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
  }).observe(element);
  button.addEventListener("click", () => {
    paused = !paused;
    show();
  });
  button.hidden = false;
  show();
  setInterval(() => {
    if (visible && !paused && !document.hidden) {
      tick();
    }
  }, everyMs);
}

/** Runs once, when the element is well inside the window. */
export function whenSeen(element: Element, run: () => void): void {
  new IntersectionObserver(
    (entries, observer) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        run();
      }
    },
    { rootMargin: "0px 0px -30% 0px" },
  ).observe(element);
}
