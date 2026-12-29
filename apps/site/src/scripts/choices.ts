const { userAgent } = navigator;
const system = userAgent.includes("Windows")
  ? "windows"
  : userAgent.includes("Mac OS")
    ? "mac"
    : "linux";

/**
 * Lists that choose what a section shows. Each part of the section names the
 * answers it belongs to, such as data-for="codex windows".
 */
for (const form of document.querySelectorAll<HTMLElement>("[data-choices]")) {
  const lists = [...form.querySelectorAll("select")];
  const show = () => {
    const chosen = new Set(lists.map(({ value }) => value));
    for (const part of form.querySelectorAll<HTMLElement>("[data-for]")) {
      part.hidden = !part.dataset
        .for!.split(" ")
        .every((value) => chosen.has(value));
    }
  };
  const own = lists.find(({ name }) => name === "system");
  if (own) {
    own.value = system;
  }
  form.addEventListener("change", show);
  show();
}
