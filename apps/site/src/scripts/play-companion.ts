import type { CompanionBridge } from "@companion/bridge";
import { deriveCompanionViewModel } from "@companion/state";
import type { CompanionViewModel } from "@companion/state";

import { currentHost } from "./app-frame";

// The companion asks the daemon for news this often.
const POLL_MS = 2_000;

const host = currentHost();
if (host) {
  let alwaysOnTop = true;
  let render = (_view: CompanionViewModel): void => undefined;
  const view = () =>
    deriveCompanionViewModel(host.snapshot(), Date.now(), {
      expanded: host.companion.expanded,
      alwaysOnTop,
    });
  const refresh = () => render(view());

  const bridge: CompanionBridge = {
    getViewModel: () => Promise.resolve(view()),
    onViewModel: (listener) => {
      render = listener;
    },
    setExpanded: (expanded) => host.companion.set({ expanded }),
    hide: () => host.companion.set({ visible: false }),
    quit: () => host.companion.set({ visible: false }),
    toggleAlwaysOnTop: () => {
      alwaysOnTop = !alwaysOnTop;
      refresh();
    },
    copyDaemonCommand: async () => {
      try {
        await navigator.clipboard.writeText(
          "crewlight daemon --dashboard --notifier none",
        );
        return true;
      } catch {
        return false;
      }
    },
    // There is no local dashboard behind a web page.
    openDashboard: () => undefined,
  };
  window.crewlight = bridge;
  host.onChange(refresh);
  setInterval(refresh, POLL_MS);
  await import("@companion/renderer");
} else {
  location.replace("/");
}
