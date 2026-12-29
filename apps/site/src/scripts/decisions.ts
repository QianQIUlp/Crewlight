import { calm, whenSeen } from "./motion";

/** Every idea is struck out when the visitor gets to it. */
if (!calm) {
  for (const idea of document.querySelectorAll<HTMLElement>("[data-idea]")) {
    idea.dataset.waiting = "";
    whenSeen(idea, () => delete idea.dataset.waiting);
  }
}
