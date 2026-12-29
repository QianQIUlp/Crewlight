import type { DesktopAction } from "@companion/desktop-bridge";
import type { DesktopPreferences } from "@companion/desktop-preferences";
import {
  deriveDesktopViewModel,
  type DesktopNotice,
  type DesktopViewModel,
} from "@companion/desktop-state";

import { links } from "../content/links";
import { currentHost, type AppHost } from "./app-frame";

const POLL_MS = 2_000;
const VERSION = "v0.5.0";
const ADDRESS = { host: "127.0.0.1", port: 3768, notifier: "os" } as const;

const SETUP = {
  antigravityProbe: "crewlight setup antigravity --print",
  claudeCode: "crewlight setup claude-code --print",
  codex: "crewlight setup codex --print",
  codexHooks: "crewlight setup codex-hooks --print",
  cursor: "crewlight setup cursor --print",
  openCode: "crewlight setup opencode --print",
  verification: {
    antigravityProbe: "crewlight doctor",
    claudeCode: "crewlight doctor",
    codex: "crewlight doctor",
    cursor: "crewlight doctor",
  },
};

const host = currentHost();
if (host) {
  // The view model asks Node.js for the platform.
  Object.assign(globalThis, { process: { platform: visitorPlatform() } });
  start(host);
  await import("@companion/desktop-renderer");
} else {
  location.replace("/");
}

function start({ snapshot, onChange, companion }: AppHost): void {
  let render = (_state: DesktopViewModel): void => undefined;
  let running = true;
  let notice: DesktopNotice | undefined;
  let preferences: DesktopPreferences = {
    version: 1,
    theme: "light",
    accent: "amber",
    density: "comfortable",
    locale: "en",
    lastSection: "home",
    companionVisibilityPreference: true,
    serviceAutoStart: true,
    preferredIntegration: "claude-code",
    integrationSetupCompleted: true,
    onboardingCompleted: true,
    remoteHosts: [],
  };

  const state = () =>
    deriveDesktopViewModel(
      {
        companion: { ...companion, alwaysOnTop: true },
        doctorReport: {
          ok: true,
          checks: [
            {
              id: "browser-demo",
              status: "ok",
              message: "This copy of the app runs in a web page.",
            },
          ],
        },
        ...(notice ? { notice } : {}),
        preferences,
        runtimeSettings: ADDRESS,
        serviceState: {
          phase: running ? "running" : "stopped",
          managed: running,
          ...ADDRESS,
          stdoutSummary: [],
          stderrSummary: [],
        },
        snapshot: running
          ? snapshot()
          : { kind: "offline", diagnostic: "The local service is stopped." },
        version: VERSION,
        remoteHosts: [],
      },
      SETUP,
    );
  const refresh = () => render(state());
  const set = (change: Partial<DesktopPreferences>) => {
    preferences = { ...preferences, ...change };
  };

  function act(action: DesktopAction): boolean {
    switch (action.type) {
      case "companion:show":
      case "companion:bring-to-front":
        companion.set({ visible: true });
        return true;
      case "companion:hide":
        companion.set({ visible: false });
        return true;
      case "companion:set-expanded":
        companion.set({ expanded: action.expanded });
        return true;
      case "copy:text":
        void navigator.clipboard?.writeText(action.text);
        return true;
      case "home:clear-ready":
        set({ readyDismissedBefore: Date.now() });
        return true;
      case "preferences:set-accent":
        set({ accent: action.accent });
        return true;
      case "preferences:set-companion-visibility":
        set({ companionVisibilityPreference: action.visible });
        return true;
      case "preferences:set-density":
        set({ density: action.density });
        return true;
      case "preferences:set-last-section":
        set({ lastSection: action.section });
        return true;
      case "preferences:set-service-auto-start":
        set({ serviceAutoStart: action.enabled });
        return true;
      case "preferences:set-theme":
        set({ theme: action.theme });
        return true;
      case "service:start":
      case "service:restart":
        running = true;
        return true;
      case "service:stop":
        running = false;
        return true;
      case "shell:open-repository":
        window.open(links.repository, "_blank", "noopener");
        return true;
      default:
        notice = {
          tone: "info",
          message:
            "This button needs the installed app. Here it runs in a web page.",
        };
        return true;
    }
  }

  window.crewlightDesktop = {
    getState: () => Promise.resolve(state()),
    onState: (listener) => {
      render = listener;
    },
    perform: (action) => {
      notice = undefined;
      const done = act(action);
      refresh();
      return Promise.resolve(done);
    },
  };
  onChange(refresh);
  setInterval(refresh, POLL_MS);
}

function visitorPlatform(): string {
  const { userAgent } = navigator;
  if (userAgent.includes("Windows")) {
    return "win32";
  }
  return userAgent.includes("Mac OS") ? "darwin" : "linux";
}
