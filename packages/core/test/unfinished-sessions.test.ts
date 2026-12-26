import { describe, expect, it } from "vitest";

import {
  normalizeAgentEvent,
  SessionStore,
  type AgentEventInput,
} from "../src/index.js";
import { simulateSession } from "./support/concurrent-work.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

function apply(store: SessionStore, input: Partial<AgentEventInput>) {
  return store.apply(
    normalizeAgentEvent({
      source: "claude-code",
      surface: "cli",
      sessionId: "session",
      status: "running",
      ...input,
    }),
  );
}

/** Restarts the store the way the daemon does, through serialized JSON. */
function restart(store: SessionStore, now: number): SessionStore {
  const restarted = new SessionStore();
  restarted.restoreUnfinished(
    JSON.parse(JSON.stringify(store.exportUnfinished())) as unknown[],
    { maxAgeMs: DAY_MS, now },
  );
  return restarted;
}

function askForPermission(store: SessionStore, timestamp: number) {
  apply(store, {
    status: "using_tool",
    timestamp,
    activity: { kind: "tool_started", callId: "bash", toolName: "Bash" },
  });
  return apply(store, {
    status: "waiting_permission",
    timestamp: timestamp + 1,
    activity: { kind: "permission_requested", toolName: "Bash" },
  });
}

describe("unfinished session recovery", () => {
  it("keeps an open prompt and still knows which call answers it", () => {
    const store = new SessionStore();
    const { sessionKey } = askForPermission(store, 100);
    const restarted = restart(store, 200);

    expect(restarted.get(sessionKey)).toMatchObject({
      status: "waiting_permission",
      lastEventAt: 101,
      recovered: true,
    });

    const unrelated = apply(restarted, {
      timestamp: 201,
      activity: { kind: "tool_finished", callId: "read", toolName: "Read" },
    });
    expect(unrelated.status).toBe("waiting_permission");
    expect(unrelated).not.toHaveProperty("recovered");
    expect(
      apply(restarted, {
        timestamp: 202,
        activity: { kind: "tool_finished", callId: "bash", toolName: "Bash" },
      }).status,
    ).toBe("running");
  });

  it("exports only unfinished sessions", () => {
    const store = new SessionStore();
    for (const status of [
      "running",
      "using_tool",
      "waiting_input",
      "waiting_permission",
      "completed",
      "failed",
      "rate_limited",
      "idle",
      "unknown",
    ] as const) {
      apply(store, { sessionId: status, status, timestamp: 100 });
    }
    expect(
      store
        .exportUnfinished()
        .map(({ session }) => session.sessionId)
        .sort(),
    ).toEqual(["running", "using_tool", "waiting_input", "waiting_permission"]);
  });

  it("keeps a completed turn completed while its subagent still works", () => {
    const store = new SessionStore();
    apply(store, {
      status: "using_tool",
      timestamp: 100,
      activity: { kind: "tool_started", callId: "bg", scopeId: "agent-1" },
    });
    const { sessionKey } = apply(store, {
      status: "completed",
      timestamp: 101,
      activity: { kind: "turn_settled" },
    });
    expect(restart(store, 200).get(sessionKey)).toMatchObject({
      status: "completed",
      completedAt: 101,
    });
  });

  it("does not export titles, messages or errors", () => {
    const store = new SessionStore();
    apply(store, {
      status: "failed",
      message: "private-error",
      activity: { kind: "turn_settled" },
    });
    apply(store, {
      status: "using_tool",
      taskTitle: "private-prompt",
      title: "private-title",
      message: "private-message",
      activity: { kind: "tool_started", callId: "bash", toolName: "Bash" },
    });
    expect(store.exportUnfinished()).toHaveLength(1);
    expect(JSON.stringify(store.exportUnfinished())).not.toContain("private");
  });

  it("keeps what the platform's hooks were seen to report", () => {
    const store = new SessionStore();
    // A completed turn without a finished batch: an older hook setup.
    askForPermission(store, 100);
    apply(store, {
      status: "completed",
      timestamp: 102,
      activity: { kind: "turn_settled" },
    });
    askForPermission(store, 103);
    const restarted = restart(store, 200);
    for (const sessionId of ["session", "new"]) {
      if (sessionId === "new") {
        apply(restarted, {
          sessionId,
          status: "waiting_permission",
          timestamp: 201,
          activity: { kind: "permission_requested", toolName: "Bash" },
        });
      }
      expect(
        apply(restarted, {
          sessionId,
          status: "using_tool",
          timestamp: 202,
          activity: { kind: "tool_started", callId: "next", toolName: "Read" },
        }).status,
      ).toBe("using_tool");
    }
  });

  it("does not take a prompt after a finished call for a repeated one", () => {
    const store = new SessionStore();
    for (const [index, callId] of ["one", "two"].entries()) {
      apply(store, {
        status: "using_tool",
        timestamp: 100 + index,
        activity: { kind: "tool_started", callId, toolName: "Bash" },
      });
    }
    const ask = {
      sessionId: "session",
      source: "claude-code",
      surface: "cli",
      status: "waiting_permission",
      activity: { kind: "permission_requested", toolName: "Bash" },
    } as const;
    apply(store, { ...ask, timestamp: 102 });
    apply(store, {
      timestamp: 103,
      activity: { kind: "tool_finished", callId: "one", toolName: "Bash" },
    });
    expect(
      restart(store, 200).applyWithResult(
        normalizeAgentEvent({ ...ask, timestamp: 201 }),
      ).promptRaised,
    ).toBe(true);
  });

  it("does not let an event from before the restart move the turn", () => {
    const store = new SessionStore();
    apply(store, { timestamp: 100 });
    apply(store, {
      status: "waiting_input",
      timestamp: 110,
      activity: { kind: "all_settled" },
    });
    expect(
      apply(restart(store, 200), {
        timestamp: 105,
        activity: { kind: "tool_finished", callId: "one", toolName: "Bash" },
      }).status,
    ).toBe("waiting_input");
  });

  it("skips invalid, outdated and already known entries", () => {
    const store = new SessionStore();
    const { sessionKey } = askForPermission(store, 100);
    const [valid] = store.exportUnfinished();
    const current = new SessionStore();
    current.restoreUnfinished(
      [
        null,
        "text",
        {},
        { ...valid, extra: true },
        { ...valid, turn: { status: "invented" } },
        valid,
        { ...valid, turn: { status: "failed" }, work: undefined },
      ],
      { maxAgeMs: DAY_MS, now: 200 },
    );
    expect(current.list()).toHaveLength(1);
    expect(current.get(sessionKey)?.status).toBe("waiting_permission");

    const outdated = new SessionStore();
    outdated.restoreUnfinished([valid], {
      maxAgeMs: DAY_MS,
      now: 102 + DAY_MS,
    });
    expect(outdated.list()).toEqual([]);
  });

  it("does not treat new events as late after the clock was set back", () => {
    const store = new SessionStore();
    askForPermission(store, 9_000);
    const restarted = restart(store, 500);
    expect(
      apply(restarted, {
        status: "completed",
        timestamp: 501,
        activity: { kind: "turn_settled" },
      }).status,
    ).toBe("completed");
  });

  it("stays correct when restarted at any point of interleaved work", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      let store = new SessionStore();
      let clock = 1_000;
      let status: string | undefined;
      let index = 0;
      for (const step of simulateSession({
        distinctTools: false,
        seed,
        subagents: seed % 4,
      })) {
        index += 1;
        if (step.activity) {
          clock += 1;
          status = apply(store, {
            status: step.status!,
            timestamp: clock,
            activity: step.activity,
          }).status;
        }
        if ((index + seed) % 5 === 0) {
          store = restart(store, clock);
        }
        const valid =
          status === "waiting_permission"
            ? step.truth.explainable > 0
            : step.truth.unanswered === 0;
        if (!valid) {
          expect.fail(`seed ${seed}, step ${index}: ${status}`);
        }
      }
      // A finished turn is not saved, so a later subagent event cannot know it.
      expect(["completed", "unknown"], `seed ${seed}`).toContain(status);
      expect(store.exportUnfinished(), `seed ${seed}`).toEqual([]);
    }
  }, 30_000);
});
