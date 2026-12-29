import type { Crew, Snapshot } from "../lib/crew";

/** What the page offers to an app that runs in one of its frames. */
export interface AppHost {
  snapshot(): Snapshot;
  onChange(listener: () => void): void;
  companion: {
    visible: boolean;
    expanded: boolean;
    set(state: { visible?: boolean; expanded?: boolean }): void;
  };
}

interface AppFrame extends HTMLIFrameElement {
  host?: AppHost;
}

/** The host of the frame that this script runs in. */
export function currentHost(): AppHost | undefined {
  return (window.frameElement as AppFrame | null)?.host;
}

/** Puts the real companion, or the real desktop window, into a slot. */
export function mountApp(
  slot: HTMLElement,
  crew: Crew,
  app: "companion" | "desktop",
  companion: AppHost["companion"] = companionIn(slot),
): AppHost {
  const frame = document.createElement("iframe") as AppFrame;
  const host: AppHost = {
    snapshot: () => crew.snapshot(),
    onChange: (listener) => {
      crew.onChange(listener);
      companionListeners.add(listener);
    },
    companion,
  };
  frame.host = host;
  frame.title = slot.dataset.title!;
  frame.src = `/play/${app}/`;
  frame.addEventListener("load", () => (slot.dataset.ready = ""));
  slot.append(frame);
  return host;
}

const companionListeners = new Set<() => void>();

/** The floating window: its size and whether it is there at all. */
function companionIn(slot: HTMLElement): AppHost["companion"] {
  const companion: AppHost["companion"] = {
    visible: !slot.hidden,
    expanded: slot.dataset.expanded !== undefined,
    set({ visible = companion.visible, expanded = companion.expanded }) {
      companion.visible = visible;
      companion.expanded = expanded;
      if (!visible && !slot.hidden) {
        slot.dispatchEvent(new Event("dismiss"));
      }
      slot.hidden = !visible;
      slot.toggleAttribute("data-expanded", expanded);
      for (const listener of companionListeners) {
        listener();
      }
    },
  };
  return companion;
}
