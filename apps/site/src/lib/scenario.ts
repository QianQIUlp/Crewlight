import {
  ATTENTION_PRIORITY_ORDER,
  evaluateAttention,
  type AttentionPriority,
} from "@core/attention";
import { SessionStore } from "@core/session-store";
import type { AgentActivity, AgentSource, AgentStatus } from "@core/types";

/** One session as the board shows it. */
export interface BoardRow {
  id: string;
  agent: string;
  priority: AttentionPriority;
  /** Tool the session is waiting for, or using right now. */
  tool?: string;
  /** When the open prompt appeared. */
  waitingSince?: number;
}

interface SampleSession {
  id: string;
  agent: string;
  source: AgentSource;
  tools: readonly string[];
  command: string;
}

/** Sample work. The status of each session comes from the real engine. */
const SESSIONS: readonly SampleSession[] = [
  {
    id: "checkout-api",
    agent: "Claude Code",
    source: "claude-code",
    tools: ["Read", "Edit", "Bash"],
    command: "pnpm db:migrate",
  },
  {
    id: "web-client",
    agent: "Codex",
    source: "codex",
    tools: ["Bash", "apply_patch"],
    command: "git push origin main",
  },
  {
    id: "billing-worker",
    agent: "Claude Code",
    source: "claude-code",
    tools: ["Grep", "Read", "Edit"],
    command: "terraform apply",
  },
  {
    id: "docs-site",
    agent: "Claude Code",
    source: "claude-code",
    tools: ["Write", "Read"],
    command: "pnpm run deploy",
  },
  {
    id: "search-index",
    agent: "Codex",
    source: "codex",
    tools: ["Bash", "Bash", "apply_patch"],
    command: "docker compose down -v",
  },
];

const STATUS: Partial<Record<AgentActivity["kind"], AgentStatus>> = {
  turn_started: "running",
  tool_started: "using_tool",
  tool_finished: "running",
  batch_settled: "running",
  permission_requested: "waiting_permission",
};

const OPENING_WAIT_MS = 252_000;

export class Scenario {
  readonly #store = new SessionStore();
  readonly #openTools = new Map<string, Map<string, string>>();
  readonly #prompts = new Map<string, { callId: string; since: number }>();
  readonly #turns = new Map<string, number>();
  #count = 0;

  constructor(now: number) {
    const asked = now - OPENING_WAIT_MS;
    for (const { id } of SESSIONS) {
      this.#send(id, { kind: "turn_started" }, asked - 60_000);
    }
    // The first session asks while a second tool runs. That tool then finishes,
    // which must not clear the prompt.
    this.#start("checkout-api", "Read", asked - 2);
    this.ask("checkout-api", asked);
    this.#finishOne("checkout-api", asked + 1);
    for (const { id } of SESSIONS.slice(1)) {
      this.advance(id, now - 1_000);
    }
    // One session is between two tools.
    this.advance("docs-site", now - 500);
  }

  static get ids(): string[] {
    return SESSIONS.map(({ id }) => id);
  }

  static sample(id: string): { agent: string; command: string } {
    return SESSIONS.find((session) => session.id === id)!;
  }

  get waiting(): string | undefined {
    return this.#prompts.keys().next().value;
  }

  /** Starts the next tool of a session, or finishes the one that is open. */
  advance(id: string, at: number): void {
    if (this.#prompts.has(id)) {
      return;
    }
    if (!this.#finishOne(id, at)) {
      const turn = this.#turns.get(id) ?? 0;
      const { tools } = SESSIONS.find((session) => session.id === id)!;
      this.#start(id, tools[turn % tools.length]!, at);
      this.#turns.set(id, turn + 1);
    }
  }

  /** A Bash call that needs the user's permission. */
  ask(id: string, at: number): void {
    const callId = this.#start(id, "Bash", at);
    this.#send(id, { kind: "permission_requested", toolName: "Bash" }, at);
    this.#prompts.set(id, { callId, since: at });
  }

  /** The user answers in the terminal. A denied call reports only its batch. */
  answer(id: string, allowed: boolean, at: number): void {
    const prompt = this.#prompts.get(id);
    if (!prompt) {
      return;
    }
    this.#prompts.delete(id);
    this.#openTools.get(id)?.delete(prompt.callId);
    this.#send(
      id,
      allowed
        ? { kind: "tool_finished", callId: prompt.callId, toolName: "Bash" }
        : { kind: "batch_settled" },
      at,
    );
  }

  rows(now: number): BoardRow[] {
    return this.#store
      .list()
      .map((session) => {
        const id = session.sessionId!;
        const { priority } = evaluateAttention({
          currentSession: session,
          now,
        });
        const waiting = session.status === "waiting_permission";
        const tool = waiting
          ? "Bash"
          : [...(this.#openTools.get(id)?.values() ?? [])].at(-1);
        return {
          id,
          agent: SESSIONS.find((sample) => sample.id === id)!.agent,
          priority,
          ...(tool ? { tool } : {}),
          ...(waiting ? { waitingSince: this.#prompts.get(id)!.since } : {}),
        };
      })
      .sort(
        (left, right) =>
          ATTENTION_PRIORITY_ORDER.indexOf(left.priority) -
            ATTENTION_PRIORITY_ORDER.indexOf(right.priority) ||
          Scenario.ids.indexOf(left.id) - Scenario.ids.indexOf(right.id),
      );
  }

  #start(id: string, toolName: string, at: number): string {
    const callId = `call-${++this.#count}`;
    const open = this.#openTools.get(id) ?? new Map<string, string>();
    open.set(callId, toolName);
    this.#openTools.set(id, open);
    this.#send(id, { kind: "tool_started", callId, toolName }, at);
    return callId;
  }

  #finishOne(id: string, at: number): boolean {
    const [call] = this.#openTools.get(id) ?? [];
    if (!call) {
      return false;
    }
    const [callId, toolName] = call;
    this.#openTools.get(id)!.delete(callId);
    this.#send(id, { kind: "tool_finished", callId, toolName }, at);
    return true;
  }

  #send(id: string, activity: AgentActivity, at: number): void {
    this.#store.apply({
      id: `event-${++this.#count}`,
      sessionKey: `session:${id}`,
      sessionId: id,
      source: SESSIONS.find((session) => session.id === id)!.source,
      surface: "cli",
      status: STATUS[activity.kind]!,
      urgency: "low",
      timestamp: at,
      activity,
    });
  }
}
