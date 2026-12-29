import {
  filterSessionViews,
  type CompanionSessionFilter,
  type CompanionSessionView,
  type CompanionViewModel,
} from "./state.js";
import { DisclosureState } from "./interaction.js";

let expanded = false;
let selectedFilter: CompanionSessionFilter = "all";
let latestViewModel: CompanionViewModel | undefined;
let sessionDetailId = 0;
let copyFeedbackTimer: number | undefined;
const sessionDisclosures = new DisclosureState();

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing companion element: ${id}`);
  }
  return element as T;
}

function setText(id: string, value: string): void {
  byId(id).textContent = value;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function isConnectionState(viewModel: CompanionViewModel): boolean {
  return viewModel.state === "offline" || viewModel.state === "api-unavailable";
}

function renderPrimaryDetail(
  session: CompanionSessionView | undefined,
  diagnostic: string | undefined,
): void {
  if (!session) {
    setText("primary-session", diagnostic ?? "No current sessions");
    return;
  }
  setText("primary-session", `${session.title}, ${session.source}`);
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds}s`;
}

function createSessionCard(session: CompanionSessionView): HTMLElement {
  const card = createElement("article", `session-card tone-${session.tone}`);
  card.setAttribute(
    "aria-label",
    `${session.source}, ${session.title}, ${session.statusLabel}, ${session.lastEventLabel}`,
  );

  const lamp = createElement("span", "session-lamp");
  lamp.setAttribute("aria-hidden", "true");

  const identity = createElement("div", "session-identity");
  const elapsed =
    session.elapsedMs > 0 ? `, ${formatDuration(session.elapsedMs)}` : "";
  const remote = session.remoteAlias ? `, on ${session.remoteAlias}` : "";
  identity.append(
    createElement("p", "session-title", session.title),
    createElement(
      "p",
      "session-meta",
      `${session.source} ${session.surface}${remote}${elapsed}`,
    ),
  );

  const state = createElement("div", "session-state");
  state.append(
    createElement("strong", undefined, session.statusLabel),
    createElement(
      "p",
      session.stuckWarning ? "session-meta stuck-warning" : "session-meta",
      session.stuckWarning
        ? "Possibly stuck, no events for 5m"
        : session.lastEventLabel,
    ),
  );

  card.append(lamp, identity, state);

  const detail = createElement("div", "session-detail");
  detail.id = `companion-session-detail-${++sessionDetailId}`;

  const addDetailLine = (label: string, val: string) => {
    const line = createElement("p", "session-detail-text");
    const strong = createElement("strong", undefined, `${label}: `);
    line.append(strong, document.createTextNode(val));
    detail.append(line);
  };

  addDetailLine("Workspace", session.workspace);
  addDetailLine("Status", session.statusLabel);
  addDetailLine("Activity", session.activity);
  if (session.diagnosticHint) {
    addDetailLine("Diagnostic", session.diagnosticHint);
  }

  const toggle = createElement(
    "button",
    "text-button session-detail-toggle",
  ) as HTMLButtonElement;
  toggle.type = "button";
  toggle.dataset.disclosureId = session.id;
  toggle.setAttribute("aria-controls", detail.id);
  const applyExpanded = (isExpanded: boolean) => {
    toggle.setAttribute("aria-expanded", String(isExpanded));
    toggle.textContent = isExpanded ? "Hide" : "Details";
    toggle.setAttribute(
      "aria-label",
      `${isExpanded ? "Hide" : "Show"} details for ${session.title}`,
    );
    detail.hidden = !isExpanded;
  };
  applyExpanded(sessionDisclosures.isExpanded(session.id));
  toggle.addEventListener("click", () => {
    applyExpanded(sessionDisclosures.toggle(session.id));
  });
  card.append(toggle, detail);

  return card;
}

function renderFilters(viewModel: CompanionViewModel): void {
  const connectionUnavailable = isConnectionState(viewModel);
  const filters = document.querySelector<HTMLElement>(".filters");
  if (!filters) {
    throw new Error("Missing companion filter controls.");
  }
  filters.hidden = connectionUnavailable;

  document
    .querySelectorAll<HTMLButtonElement>(".filter-chip")
    .forEach((button) => {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.filter === selectedFilter),
      );
    });
}

function renderSessions(viewModel: CompanionViewModel): void {
  const connectionUnavailable = isConnectionState(viewModel);
  const filteredSessions = filterSessionViews(
    viewModel.sessions,
    selectedFilter,
  );
  const sessionList = byId("session-list");
  sessionDisclosures.retain(viewModel.sessions.map((session) => session.id));
  const activeElement = document.activeElement;
  const focusedDisclosureId =
    activeElement instanceof HTMLButtonElement &&
    sessionList.contains(activeElement)
      ? activeElement.dataset.disclosureId
      : undefined;
  sessionList.hidden = connectionUnavailable;
  sessionList.replaceChildren(
    ...filteredSessions.map((session) => createSessionCard(session)),
  );
  if (focusedDisclosureId) {
    const replacement = Array.from(
      sessionList.querySelectorAll<HTMLButtonElement>(
        "button[data-disclosure-id]",
      ),
    ).find((button) => button.dataset.disclosureId === focusedDisclosureId);
    replacement?.focus();
  }

  const emptyState = byId("empty-sessions");
  const showEmpty = !connectionUnavailable && filteredSessions.length === 0;
  emptyState.hidden = !showEmpty;
  if (showEmpty && selectedFilter === "all") {
    setText("empty-title", "Watching for agents");
    setText(
      "empty-detail",
      "Sessions will appear here as supported coding agents report local activity.",
    );
  } else if (showEmpty) {
    setText("empty-title", "No matching sessions");
    setText(
      "empty-detail",
      "Current activity does not match this filter. Choose All to see every observed session.",
    );
  }
}

function renderConnectionState(viewModel: CompanionViewModel): void {
  const connectionState = byId("connection-state");
  const unavailable = isConnectionState(viewModel);
  connectionState.hidden = !unavailable;
  if (!unavailable) {
    return;
  }

  setText("connection-title", viewModel.summary);
  setText(
    "connection-detail",
    viewModel.diagnostic ??
      "Start the dashboard-enabled daemon. Crewlight will reconnect automatically.",
  );
}

function render(viewModel: CompanionViewModel): void {
  latestViewModel = viewModel;
  expanded = viewModel.expanded;
  document.body.dataset.state = viewModel.state;
  document.body.classList.toggle("expanded", expanded);

  setText("summary", viewModel.summary);
  setText("running-count", String(viewModel.counts.running));
  setText("action-count", String(viewModel.counts.action));
  setText("failed-count", String(viewModel.counts.failed));
  setText(
    "session-total",
    `${viewModel.sessions.length} ${
      viewModel.sessions.length === 1 ? "session" : "sessions"
    }`,
  );
  renderPrimaryDetail(viewModel.mostImportant, viewModel.diagnostic);

  const expandButton = byId<HTMLButtonElement>("expand");
  expandButton.setAttribute("aria-label", expanded ? "Collapse" : "Expand");
  expandButton.setAttribute("aria-expanded", String(expanded));
  expandButton.title = expanded ? "Collapse" : "Expand";
  setText("expand-icon", expanded ? "⌃" : "⌄");

  const alwaysOnTopButton = byId<HTMLButtonElement>("always-on-top");
  alwaysOnTopButton.setAttribute("aria-pressed", String(viewModel.alwaysOnTop));
  alwaysOnTopButton.setAttribute(
    "aria-label",
    viewModel.alwaysOnTop ? "Unpin window" : "Pin window",
  );
  alwaysOnTopButton.title = viewModel.alwaysOnTop
    ? "Disable always on top"
    : "Keep always on top";

  const diagnostic = byId("diagnostic");
  diagnostic.textContent = viewModel.diagnostic ?? "";
  // The summary above already says who waits.
  diagnostic.hidden =
    !viewModel.diagnostic ||
    viewModel.state === "needs-you" ||
    isConnectionState(viewModel);

  renderFilters(viewModel);
  renderConnectionState(viewModel);
  renderSessions(viewModel);
}

function isSessionFilter(
  value: string | undefined,
): value is CompanionSessionFilter {
  return (
    value === "all" ||
    value === "attention" ||
    value === "running" ||
    value === "done" ||
    value === "failed-stale"
  );
}

byId("expand").addEventListener("click", () => {
  window.crewlight.setExpanded(!expanded);
});
byId("hide").addEventListener("click", () => {
  window.crewlight.hide();
});
byId("always-on-top").addEventListener("click", () => {
  window.crewlight.toggleAlwaysOnTop();
});
document
  .querySelectorAll<HTMLButtonElement>(".open-dashboard")
  .forEach((button) => {
    button.addEventListener("click", () => {
      window.crewlight.openDashboard();
    });
  });
byId("quit").addEventListener("click", () => {
  window.crewlight.quit();
});
byId("copy-command").addEventListener("click", async () => {
  const button = byId<HTMLButtonElement>("copy-command");
  if (copyFeedbackTimer !== undefined) {
    window.clearTimeout(copyFeedbackTimer);
  }
  button.textContent = (await window.crewlight.copyDaemonCommand())
    ? "Copied"
    : "Copy failed";
  copyFeedbackTimer = window.setTimeout(() => {
    button.textContent = "Copy daemon command";
  }, 1_800);
});
document
  .querySelectorAll<HTMLButtonElement>(".filter-chip")
  .forEach((button) => {
    button.addEventListener("click", () => {
      const filter = button.dataset.filter;
      if (!isSessionFilter(filter)) {
        return;
      }
      selectedFilter = filter;
      if (latestViewModel) {
        render(latestViewModel);
      }
    });
  });

window.crewlight.onViewModel(render);
void window.crewlight.getViewModel().then(render);
