const RESET_MS = 2_000;

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-copy]",
)) {
  // Clipboard access needs a secure context.
  if (!navigator.clipboard) {
    continue;
  }
  const { copy, copied } = button.dataset;
  const code = button.parentElement!.querySelector("code")!;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent!);
    } catch {
      return;
    }
    button.textContent = copied!;
    setTimeout(() => (button.textContent = copy!), RESET_MS);
  });
}
