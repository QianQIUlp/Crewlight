const { userAgent } = navigator;
const system = userAgent.includes("Windows")
  ? "windows"
  : userAgent.includes("Mac OS")
    ? "mac"
    : "linux";

/**
 * Radio buttons that choose what a section shows. Each part of the section
 * names the answers it belongs to, such as data-for="codex windows".
 */
for (const form of document.querySelectorAll<HTMLElement>("[data-choices]")) {
  const show = () => {
    const chosen = new Set(
      [...form.querySelectorAll<HTMLInputElement>("input:checked")].map(
        ({ value }) => value,
      ),
    );
    for (const part of form.querySelectorAll<HTMLElement>("[data-for]")) {
      part.hidden = !part.dataset
        .for!.split(" ")
        .every((value) => chosen.has(value));
    }
  };
  const own = form.querySelector<HTMLInputElement>(
    `input[name="system"][value="${system}"]`,
  );
  if (own) {
    own.checked = true;
  }
  form.addEventListener("change", show);
  show();
}
