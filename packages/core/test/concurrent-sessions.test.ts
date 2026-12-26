import { describe, expect, it } from "vitest";

import {
  evaluateAttention,
  normalizeAgentEvent,
  SessionStore,
  type AgentActivity,
  type AgentEventInput,
  type AgentSession,
  type AgentStatus,
} from "../src/index.js";
import {
  createRandom,
  simulateSession,
  type GroundTruth,
  type SimulatedStep,
} from "./support/concurrent-work.js";

const STATUS_BY_KIND: Record<AgentActivity["kind"], AgentStatus> = {
  tool_started: "using_tool",
  tool_finished: "running",
  permission_requested: "waiting_permission",
  permission_observed: "waiting_permission",
  batch_settled: "running",
  turn_started: "running",
  turn_settled: "completed",
  all_settled: "running",
};

function createSession(store = new SessionStore(), sessionId = "session") {
  let clock = 1_000;
  let previous: AgentSession | undefined;

  function apply(
    activity: AgentActivity | undefined,
    overrides: Partial<AgentEventInput> = {},
  ) {
    clock += 1;
    const event = normalizeAgentEvent({
      source: "claude-code",
      surface: "cli",
      sessionId,
      status:
        activity?.scopeId && activity.kind === "turn_settled"
          ? "running"
          : activity
            ? STATUS_BY_KIND[activity.kind]
            : "running",
      timestamp: clock,
      ...(activity ? { activity } : {}),
      ...overrides,
    });
    const result = store.applyWithResult(event);
    const { shouldNotify, notificationKind } = evaluateAttention({
      currentSession: result.session,
      previousSession: previous,
      event,
      now: clock,
      ...(result.promptRaised ? { promptRaised: true } : {}),
      ...(result.turnEnded ? { turnEnded: true } : {}),
    });
    previous = result.session;
    return {
      ...result,
      notified: result.applied && shouldNotify && notificationKind,
    };
  }

  return { apply, now: () => clock };
}

const start = (callId: string, toolName: string, scopeId?: string) => ({
  kind: "tool_started" as const,
  callId,
  toolName,
  ...(scopeId ? { scopeId } : {}),
});
const finish = (callId: string, toolName: string, scopeId?: string) => ({
  kind: "tool_finished" as const,
  callId,
  toolName,
  ...(scopeId ? { scopeId } : {}),
});
const ask = (toolName: string, scopeId?: string) => ({
  kind: "permission_requested" as const,
  toolName,
  ...(scopeId ? { scopeId } : {}),
});

describe("concurrent work in one session", () => {
  it("keeps waiting while an unrelated parallel tool finishes", () => {
    const { apply } = createSession();
    apply(start("read", "Read"));
    apply(start("bash", "Bash"));
    apply(ask("Bash"));

    expect(apply(finish("read", "Read")).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("bash", "Bash")).session.status).toBe("running");
  });

  it("keeps waiting when same-tool calls make the prompt ambiguous", () => {
    const { apply } = createSession();
    apply(start("one", "Bash"));
    apply(start("two", "Bash"));
    apply(ask("Bash"));

    // Either call may own the prompt, so the first result proves nothing.
    expect(apply(finish("one", "Bash")).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("two", "Bash")).session.status).toBe("running");
  });

  it("clears a denied call, which has no finish event, with its batch", () => {
    const { apply } = createSession();
    apply(start("bash", "Bash"));
    apply(ask("Bash"));

    expect(apply({ kind: "batch_settled" }).session.status).toBe("running");
  });

  it("reports a tool still running after a sibling finished", () => {
    const { apply } = createSession();
    apply(start("build", "Bash"), { title: "PreToolUse" });
    apply(start("read", "Read"), { title: "PreToolUse" });

    const { session } = apply(finish("read", "Read"), { title: "PostToolUse" });
    expect(session.status).toBe("using_tool");
    expect(session.title).toBe("PreToolUse");
  });

  it("surfaces a background subagent prompt after the main turn completed", () => {
    const { apply } = createSession();
    apply({ kind: "turn_started" });
    apply(start("bg", "Bash", "agent-1"));
    const done = apply({ kind: "turn_settled" });
    expect(done.session.status).toBe("completed");

    const asked = apply(ask("Bash", "agent-1"));
    expect(asked.session.status).toBe("waiting_permission");
    expect(asked.session).not.toHaveProperty("completedAt");
    expect(asked.notified).toBe("permission");

    const answered = apply(finish("bg", "Bash", "agent-1"));
    expect(answered.session.status).toBe("completed");
    expect(answered.session.completedAt).toBe(done.session.completedAt);
    expect(answered.notified).toBe(false);
  });

  it("does not let the end of the main turn hide an open subagent prompt", () => {
    const { apply } = createSession();
    apply(start("bg", "Bash", "agent-1"));
    apply(ask("Bash", "agent-1"));

    expect(apply({ kind: "turn_settled" }).session.status).toBe(
      "waiting_permission",
    );
    expect(
      apply({ kind: "turn_settled", scopeId: "agent-1" }).session.status,
    ).toBe("completed");
  });

  it.each([
    ["completed", "ready"],
    ["failed", "failed"],
    ["rate_limited", "rate_limit"],
  ] as const)(
    "announces a %s turn although a subagent prompt hides it",
    (status, kind) => {
      const { apply } = createSession();
      apply(start("bg", "Bash", "agent-1"));
      apply(ask("Bash", "agent-1"));

      const ended = apply({ kind: "turn_settled" }, { status });
      expect(ended.session.status).toBe("waiting_permission");
      expect(ended.notified).toBe(kind);
      const answered = apply(finish("bg", "Bash", "agent-1"));
      expect(answered.session.status).toBe(status);
      expect(answered.notified).toBe(false);
    },
  );

  it("does not label the main turn with subagent activity", () => {
    const { apply } = createSession();
    apply({ kind: "turn_started" }, { title: "UserPromptSubmit" });
    const { session } = apply(
      { kind: "turn_settled", scopeId: "agent-1" },
      { title: "SubagentStop" },
    );
    expect(session).toMatchObject({
      status: "running",
      title: "UserPromptSubmit",
    });
  });

  it("does not reopen or relabel a completed turn for subagent work", () => {
    const { apply } = createSession();
    apply({ kind: "turn_settled" }, { projectPath: "/repo", title: "Stop" });

    const { session } = apply(start("bg", "Read", "agent-1"), {
      projectPath: "/repo/worktrees/agent-1",
      title: "PreToolUse",
    });
    expect(session).toMatchObject({ status: "completed", title: "Stop" });
    expect(session.projectPath).toMatch(/repo$/u);
  });

  it("keeps the failure detail when other work reports afterwards", () => {
    const { apply } = createSession();
    apply({ kind: "turn_settled" }, { status: "failed", title: "StopFailure" });
    apply({ kind: "permission_observed" }, { title: "Notification" });
    const { session } = apply(
      { kind: "turn_settled" },
      { status: "idle", title: "Interrupt" },
    );
    expect(session).toMatchObject({ status: "failed", error: "StopFailure" });
  });

  it("does not invent a running session from a subagent ending", () => {
    const { apply } = createSession();
    const { session } = apply({ kind: "turn_settled", scopeId: "internal" });
    expect(session.status).toBe("unknown");
    expect(apply(start("bg", "Read", "agent-1")).session.status).toBe(
      "using_tool",
    );
    // Nothing would ever end a turn that was only guessed to be running.
    apply(finish("bg", "Read", "agent-1"));
    expect(
      apply({ kind: "turn_settled", scopeId: "agent-1" }).session.status,
    ).toBe("unknown");
  });

  it("notifies for each distinct prompt, not for a repeated report", () => {
    const { apply } = createSession();
    apply(start("one", "Bash"));
    expect(apply(ask("Bash")).notified).toBe("permission");
    // The delayed notification and a hook registered twice repeat the prompt.
    expect(apply({ kind: "permission_observed" }).notified).toBe(false);
    expect(apply(ask("Bash")).notified).toBe(false);

    apply(start("two", "WebFetch", "agent-1"));
    const second = apply(ask("WebFetch", "agent-1"));
    expect(second.notified).toBe("permission");
    expect(second.promptRaised).toBe(true);
  });

  it("notifies for the next prompt of the calls that remain", () => {
    const { apply } = createSession();
    apply(start("one", "Bash"));
    apply(start("two", "Bash"));
    expect(apply(ask("Bash")).notified).toBe("permission");
    apply(finish("one", "Bash"));
    expect(apply(ask("Bash")).notified).toBe("permission");
    expect(apply(finish("two", "Bash")).session.status).toBe("running");
  });

  it("holds an unattributed prompt until everything open then has closed", () => {
    const { apply } = createSession();
    apply(start("bash", "Bash"));
    apply(start("read", "Read"));
    expect(apply({ kind: "permission_observed" }).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("read", "Read")).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("bash", "Bash")).session.status).toBe("running");
  });

  it("clears an unattributed prompt with no open call on the next progress", () => {
    const { apply } = createSession();
    apply({ kind: "permission_observed" });
    expect(apply(start("read", "Read")).session.status).toBe("using_tool");
  });

  it("works without call identifiers by matching tool names", () => {
    const { apply } = createSession();
    apply(ask("Bash"));
    expect(
      apply({ kind: "tool_finished", toolName: "Read" }).session.status,
    ).toBe("waiting_permission");
    expect(
      apply({ kind: "tool_finished", toolName: "Bash" }).session.status,
    ).toBe("running");
  });

  it("ignores a start delivered after its own finish", () => {
    const { apply } = createSession();
    apply(finish("read", "Read"));
    expect(apply(start("read", "Read")).session.status).toBe("running");
  });

  it("closes work from a late event without moving the turn back", () => {
    const { apply, now } = createSession();
    const opened = now();
    apply(start("read", "Read"));
    apply(start("bash", "Bash"));
    apply(ask("Bash"));

    const late = apply(finish("bash", "Bash"), { timestamp: opened + 2 });
    expect(late.session.status).toBe("using_tool");
    expect(late.session.lastEventAt).toBe(opened + 3);
  });

  it("completes a turn whose end arrives after newer subagent work", () => {
    const { apply, now } = createSession();
    apply({ kind: "turn_started" }, { title: "UserPromptSubmit" });
    apply(start("bg", "Read", "agent-1"));
    const ended = apply(
      { kind: "turn_settled" },
      { timestamp: now() - 1, title: "Stop" },
    );
    expect(ended.session).toMatchObject({ status: "completed", title: "Stop" });
    expect(ended.notified).toBe("ready");
  });

  it("does not reopen a turn for its own late events", () => {
    const { apply, now } = createSession();
    apply(start("read", "Read"));
    const finished = now();
    apply({ kind: "turn_settled" });
    for (const activity of [finish("read", "Read"), ask("Read")]) {
      const late = apply(activity, { timestamp: finished });
      expect(late.session.status).toBe("completed");
      expect(late.notified).toBe(false);
    }
  });

  it("keeps newer calls open when an older batch settles late", () => {
    const { apply, now } = createSession();
    apply(start("one", "Read"));
    apply(finish("one", "Read"));
    const settled = now();
    apply(start("two", "Bash"));
    apply(ask("Bash"));
    expect(
      apply({ kind: "batch_settled" }, { timestamp: settled }).session.status,
    ).toBe("waiting_permission");
  });

  it("drops late subagent work once the whole session was quiet", () => {
    const { apply, now } = createSession();
    const started = now();
    apply({ kind: "all_settled" }, { status: "waiting_input" });
    const late = apply(start("bg", "Read", "agent-1"), { timestamp: started });
    expect(late.session.status).toBe("waiting_input");
    apply({ kind: "turn_started" });
    expect(apply(finish("other", "Read")).session.status).toBe("running");
  });

  it("drops a late prompt that a settled batch already answered", () => {
    const { apply, now } = createSession();
    apply(start("bash", "Bash"));
    const asked = now();
    apply({ kind: "batch_settled" });
    expect(apply(ask("Bash"), { timestamp: asked }).session.status).toBe(
      "running",
    );
  });

  it("drops a late start that a settled batch already covered", () => {
    const { apply, now } = createSession();
    apply({ kind: "turn_started" });
    const started = now();
    apply({ kind: "batch_settled" });
    expect(
      apply(start("read", "Read"), { timestamp: started }).session.status,
    ).toBe("running");
  });

  it("clears a prompt without a known call when its batch settles", () => {
    const { apply } = createSession();
    apply(ask("Bash"));
    expect(apply({ kind: "batch_settled" }).session.status).toBe("running");
  });

  it("treats the next tool as the answer only where the platform needs it", () => {
    const codex = createSession();
    codex.apply({ ...ask("Bash"), clearedByNextTool: true });
    expect(codex.apply(start("next", "Read")).session.status).toBe(
      "using_tool",
    );

    const claude = createSession();
    claude.apply(start("bash", "Bash"));
    claude.apply(ask("Bash"));
    expect(claude.apply(start("read", "Read")).session.status).toBe(
      "waiting_permission",
    );
  });

  it("degrades safely for hooks installed before batch signals existed", () => {
    const { apply } = createSession();
    apply({ kind: "turn_started" });
    apply(start("one", "Read"));
    apply(finish("one", "Read"));
    // A denied subagent call never closes: its batch end is not reported.
    apply(start("denied", "Bash", "agent-1"));
    apply(ask("Bash", "agent-1"));
    expect(apply({ kind: "turn_settled" }).session.status).toBe("completed");

    // From here on, the next tool of an agent answers its previous prompt.
    apply({ kind: "turn_started" });
    apply(start("two", "Bash"));
    apply(ask("Bash"));
    expect(apply(start("three", "Read")).session.status).toBe("using_tool");

    // Regenerated hooks restore precise tracking.
    apply({ kind: "batch_settled" });
    apply(start("four", "Bash"));
    apply(ask("Bash"));
    expect(apply(start("five", "Read")).session.status).toBe(
      "waiting_permission",
    );
    // One lost batch report is not evidence of old hooks again.
    apply({ kind: "batch_settled" });
    apply(start("bg", "Bash", "agent-1"));
    apply(ask("Bash", "agent-1"));
    apply(finish("six", "Read"));
    expect(apply({ kind: "turn_settled" }).session.status).toBe(
      "waiting_permission",
    );
  });

  it("applies what one session showed about its hooks to the next", () => {
    const store = new SessionStore();
    const first = createSession(store, "first");
    first.apply(start("one", "Read"));
    first.apply(finish("one", "Read"));
    first.apply({ kind: "turn_settled" });

    // A failed call is not reported either, so it stays a candidate.
    const second = createSession(store, "second");
    second.apply(start("failed", "Bash"));
    second.apply(start("next", "Bash"));
    second.apply(ask("Bash"));
    second.apply(finish("next", "Bash"));
    expect(second.apply(start("read", "Read")).session.status).toBe(
      "using_tool",
    );
    // It was over by then, and must not hold the following prompt too.
    second.apply(finish("read", "Read"));
    second.apply(start("last", "Bash"));
    second.apply(ask("Bash"));
    expect(second.apply(finish("last", "Bash")).session.status).toBe("running");

    second.apply({ kind: "batch_settled" });
    const third = createSession(store, "third");
    third.apply(start("bash", "Bash"));
    third.apply(ask("Bash"));
    expect(third.apply(start("read", "Read")).session.status).toBe(
      "waiting_permission",
    );
  });

  it("does not let a denied Codex call hold the next prompt", () => {
    const { apply } = createSession();
    const askCodex = { ...ask("Bash"), clearedByNextTool: true };
    apply(start("denied", "Bash"));
    apply(askCodex);
    apply(start("next", "Bash"));
    expect(apply(askCodex).notified).toBe("permission");
    expect(apply(finish("next", "Bash")).session.status).toBe("running");
  });

  it("recognises old hooks when every call was denied", () => {
    const { apply } = createSession();
    apply(start("denied", "Bash"));
    apply(ask("Bash"));
    apply({ kind: "turn_settled" });
    apply({ kind: "turn_started" });
    apply(start("two", "Bash"));
    apply(ask("Bash"));
    expect(apply(start("three", "Read")).session.status).toBe("using_tool");
  });

  it("does not mistake an interrupted turn for missing batch signals", () => {
    const { apply } = createSession();
    apply(start("one", "Read"));
    apply(finish("one", "Read"));
    apply(start("bg", "Bash", "agent-1"));
    apply(ask("Bash", "agent-1"));

    expect(
      apply({ kind: "turn_settled" }, { status: "idle" }).session.status,
    ).toBe("waiting_permission");
    // Nor a later turn without tools for one that had them.
    apply({ kind: "turn_started" });
    expect(apply({ kind: "turn_settled" }).session.status).toBe(
      "waiting_permission",
    );
  });

  it("clears every agent's work when the session is known to be quiet", () => {
    const { apply } = createSession();
    apply(start("bg", "Bash", "agent-1"));
    apply(ask("Bash", "agent-1"));
    expect(
      apply({ kind: "all_settled" }, { status: "waiting_input" }).session
        .status,
    ).toBe("waiting_input");
  });

  it("settles open work when a completion arrives without activity", () => {
    const { apply } = createSession();
    apply(start("bash", "Bash"));
    apply({ ...ask("Bash"), clearedByNextTool: true });
    expect(apply(undefined, { status: "completed" }).session.status).toBe(
      "completed",
    );
  });

  it("bounds unreported calls without losing an open prompt", () => {
    const { apply } = createSession();
    apply(start("asking", "Bash"));
    apply(ask("Bash"));
    for (let index = 0; index < 600; index += 1) {
      apply(start(`leak-${index}`, "Read"));
    }
    // Only the newest 256 calls are still known, so closing those is enough.
    for (let index = 600 - 255; index < 600; index += 1) {
      expect(apply(finish(`leak-${index}`, "Read")).session.status).toBe(
        "waiting_permission",
      );
    }
    expect(apply(finish("asking", "Bash")).session.status).toBe("running");
  });

  it("bounds the finished calls it remembers", () => {
    const { apply } = createSession();
    for (let index = 0; index < 257; index += 1) {
      apply(finish(`call-${index}`, "Read"));
    }
    expect(apply(start("call-1", "Read")).session.status).toBe("running");
    expect(apply(start("call-0", "Read")).session.status).toBe("using_tool");
  });

  it("bounds the prompts of one agent", () => {
    const { apply } = createSession();
    const raised = Array.from({ length: 70 }, (_, index) =>
      apply(ask(`tool-${index}`)),
    ).filter((result) => result.notified);
    expect(raised).toHaveLength(64);
  });

  it("bounds subagents without forgetting the main agent", () => {
    const { apply } = createSession();
    apply(start("main", "Bash"));
    for (let index = 0; index < 100; index += 1) {
      apply(start(`call-${index}`, "Read", `agent-${index}`));
    }
    for (let index = 0; index < 100; index += 1) {
      apply(finish(`call-${index}`, "Read", `agent-${index}`));
    }
    expect(
      apply({ kind: "permission_observed" }, { title: "Notification" }).session
        .status,
    ).toBe("waiting_permission");
    // The open call it holds on to is the main agent's, which is still known.
    expect(apply(finish("other", "Read")).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("main", "Bash")).session.status).toBe("running");
  });

  it("bounds subagents without forgetting one that waits", () => {
    const { apply } = createSession();
    apply(start("main", "Bash"));
    apply(ask("Bash"));
    apply(start("bg", "Bash", "waiting"));
    apply(ask("Bash", "waiting"));
    for (let index = 0; index < 100; index += 1) {
      apply(start(`call-${index}`, "Read", `agent-${index}`));
    }
    expect(apply(finish("main", "Bash")).session.status).toBe(
      "waiting_permission",
    );
    expect(apply(finish("bg", "Bash", "waiting")).session.status).toBe(
      "using_tool",
    );
    // 64 agents are known: the main one, the waiting one, and the newest 62.
    for (let index = 38; index < 100; index += 1) {
      apply(finish(`call-${index}`, "Read", `agent-${index}`));
    }
    expect(apply({ kind: "batch_settled" }).session.status).toBe("running");
  });
});

// CPU-bound: a loaded CI machine can need far longer than the default limit.
describe("randomly interleaved agents", { timeout: 30_000 }, () => {
  const RUNS = 200;

  /** Returns the first violation; the seed reproduces it. */
  function findViolation(
    options: { deliveries: number; distinctTools: boolean },
    isValid: (status: AgentStatus | undefined, truth: GroundTruth) => boolean,
  ): string | undefined {
    let openPrompts = 0;
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const { apply } = createSession();
      let status: AgentStatus | undefined;
      let index = 0;
      for (const step of simulateSession({
        distinctTools: options.distinctTools,
        seed,
        subagents: seed % 4,
      })) {
        for (
          let copy = 0;
          step.activity && copy < options.deliveries;
          copy += 1
        ) {
          status = apply(step.activity, { status: step.status! }).session
            .status;
        }
        index += 1;
        openPrompts += step.truth.unanswered;
        if (!isValid(status, step.truth)) {
          return `seed ${seed}, step ${index}: ${status} for ${JSON.stringify(step.truth)}`;
        }
      }
      if (status !== "completed") {
        return `seed ${seed}: ended as ${status}`;
      }
    }
    return openPrompts > RUNS ? undefined : "the simulation raised no prompts";
  }

  it.each([1, 2])(
    "never hides an unanswered prompt and never outlives its explanation (delivered %i times)",
    (deliveries) => {
      const violation = findViolation(
        { deliveries, distinctTools: false },
        (status, truth) =>
          status === "waiting_permission"
            ? truth.explainable > 0
            : truth.unanswered === 0,
      );
      expect(violation).toBeUndefined();
    },
  );

  it("survives permission reports that arrive after later events", () => {
    // Other hooks block their agent. This one runs beside the dialog, so its
    // process can lose the race against everything that follows the answer.
    let overtaken = 0;
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = createRandom(seed);
      const { apply } = createSession();
      const delayed: Array<{ due: number; deliver(): void }> = [];
      let status: AgentStatus | undefined;
      let completions = 0;
      let index = 0;
      const deliver = (step: SimulatedStep, timestamp: number) => {
        const result = apply(step.activity, {
          status: step.status!,
          timestamp,
        });
        status = result.session.status;
        completions += result.notified === "ready" ? 1 : 0;
      };
      for (const step of simulateSession({
        distinctTools: false,
        seed,
        subagents: seed % 4,
      })) {
        index += 1;
        const at = index;
        while (delayed[0] && delayed[0].due <= index) {
          delayed.shift()!.deliver();
        }
        if (step.activity?.kind === "permission_requested") {
          delayed.push({
            due: index + Math.floor(random() * 6),
            deliver: () => deliver(step, at),
          });
          delayed.sort((left, right) => left.due - right.due);
          overtaken += 1;
        } else if (step.activity) {
          deliver(step, at);
        }
        if (delayed.length === 0 && step.truth.unanswered > 0) {
          expect(status, `seed ${seed}, step ${index}`).toBe(
            "waiting_permission",
          );
        }
      }
      delayed.forEach((event) => event.deliver());
      expect(status, `seed ${seed}`).toBe("completed");
      expect(completions, `seed ${seed}`).toBe(1);
    }
    expect(overtaken).toBeGreaterThan(RUNS);
  });

  it("is exact when parallel calls use different tools", () => {
    const violation = findViolation(
      { deliveries: 1, distinctTools: true },
      (status, truth) =>
        (status === "waiting_permission") === truth.unresolved > 0,
    );
    expect(violation).toBeUndefined();
  });
});
