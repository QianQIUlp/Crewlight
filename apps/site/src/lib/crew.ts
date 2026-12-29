import type { UnfinishedSession } from "@core/unfinished-session";
import { SessionStore } from "@core/session-store";
import type { AgentEventInput } from "@core/types";
import { mapClaudeEvent } from "@crewlight/adapter-claude-code";
import { mapCodexHook } from "@crewlight/adapter-codex";
import {
  sanitizeDashboardSnapshot,
  type SanitizedDashboardSnapshot,
} from "@companion/sanitize";
import { serializeDashboardSession } from "@daemon/dashboard";

export interface Member {
  id: string;
  agent: "Claude Code" | "Codex";
}

/** The fields of a hook call that matter here. */
export interface Hook {
  hook_event_name: string;
  tool_name?: string;
  tool_use_id?: string;
  error?: string;
}

interface SentEvent {
  id: string;
  sessionKey: string;
  at: number;
  input: AgentEventInput;
}

export type Snapshot =
  | { kind: "online"; data: SanitizedDashboardSnapshot }
  | { kind: "offline"; diagnostic: string };

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * A crew of agents and the Crewlight that watches them. Hook calls take the way
 * they take on a real computer: the adapter picks the allowed fields, the
 * session store tracks the work, and the dashboard code prepares what the apps
 * show. All of that is Crewlight's own source. Only the HTTP request and the
 * disk between them are replaced.
 */
export class Crew {
  readonly members: readonly Member[];
  readonly #listeners = new Set<() => void>();
  /** The daemon. Its memory is gone when it is killed. */
  #daemon: SessionStore | undefined = new SessionStore();
  /** The disk: the last snapshot, and events that found no daemon. */
  #saved = "[]";
  #spool: SentEvent[] = [];
  #count = 0;

  constructor(members: readonly Member[]) {
    this.members = members;
  }

  get running(): boolean {
    return this.#daemon !== undefined;
  }

  get spooled(): number {
    return this.#spool.length;
  }

  /** The events that wait on the disk. */
  get spool(): AgentEventInput[] {
    return this.#spool.map(({ input }) => input);
  }

  get saved(): UnfinishedSession[] {
    return JSON.parse(this.#saved) as UnfinishedSession[];
  }

  report(id: string, hook: Hook, at = Date.now()): void {
    const { agent } = this.members.find((member) => member.id === id)!;
    const payload = { session_id: id, cwd: `/work/${id}`, ...hook };
    const result =
      agent === "Codex"
        ? mapCodexHook(payload, undefined, "cli")
        : mapClaudeEvent(payload);
    if (result.kind !== "event") {
      throw new Error(`Crewlight did not accept ${hook.hook_event_name}.`);
    }
    this.#count += 1;
    const event: SentEvent = {
      id: `event-${this.#count}`,
      sessionKey: `session:${id}`,
      at,
      input: result.event,
    };
    if (this.#daemon) {
      this.#apply(this.#daemon, event);
      this.#save(this.#daemon);
    } else {
      this.#spool.push(event);
    }
    this.#changed();
  }

  kill(): void {
    this.#daemon = undefined;
    this.#changed();
  }

  /** Reads the snapshot, then replays what was sent in the meantime. */
  restart(now = Date.now()): void {
    const daemon = new SessionStore();
    daemon.restoreUnfinished(this.saved, { maxAgeMs: DAY_MS, now });
    for (const event of this.#spool.splice(0)) {
      this.#apply(daemon, event);
    }
    this.#daemon = daemon;
    this.#save(daemon);
    this.#changed();
  }

  snapshot(now = Date.now()): Snapshot {
    if (!this.#daemon) {
      return {
        kind: "offline",
        diagnostic:
          "Run crewlight daemon --dashboard. The companion will retry.",
      };
    }
    const data = sanitizeDashboardSnapshot({
      health: { status: "ok" },
      sessions: this.#daemon
        .list()
        .map((session) => serializeDashboardSession(session, now)),
    });
    if (!data) {
      throw new Error("The app rejected its own data.");
    }
    return { kind: "online", data };
  }

  /** The sessions that wait for the user, as Crewlight sees them. */
  waiting(now = Date.now()): string[] {
    const snapshot = this.snapshot(now);
    return snapshot.kind === "online"
      ? snapshot.data.sessions
          .filter(({ priority }) => priority === "needs_action")
          .map(({ displayWorkspace }) => displayWorkspace)
      : [];
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #apply(daemon: SessionStore, { id, sessionKey, at, input }: SentEvent): void {
    daemon.apply({ urgency: "low", ...input, id, sessionKey, timestamp: at });
  }

  #save(daemon: SessionStore): void {
    this.#saved = JSON.stringify(daemon.exportUnfinished());
  }

  #changed(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
