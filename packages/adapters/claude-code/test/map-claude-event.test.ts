import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { normalizeAgentEvent, SessionStore } from "@crewlight/core";
import { describe, expect, it } from "vitest";

import { ingestClaudeHookJson, mapClaudeEvent } from "../src/index.js";

function eventFor(payload: Record<string, unknown>) {
  const result = mapClaudeEvent({
    session_id: "claude-session",
    cwd: "/tmp/claude-project",
    ...payload,
  });

  expect(result.kind).toBe("event");
  if (result.kind !== "event") {
    throw new Error("Expected mapped Claude event");
  }

  return result.event;
}

describe("Claude Code adapter", () => {
  it("normalizes a sanitized fixture without retaining private payload fields", () => {
    const fixture = readFileSync(
      new URL("./fixtures/stop.sanitized.json", import.meta.url),
      "utf8",
    );
    const result = ingestClaudeHookJson(fixture);

    expect(result.kind).toBe("event");
    if (result.kind !== "event") {
      throw new Error("Expected fixture to map");
    }

    const event = normalizeAgentEvent(result.event);
    expect(event).toMatchObject({
      source: "claude-code",
      surface: "cli",
      status: "completed",
      sessionId: "fixture-claude-session",
      projectPath: resolve("/workspace/sanitized-project"),
      title: "Stop",
    });
    expect(event).not.toHaveProperty("message");
    expect(JSON.stringify(event)).not.toContain("Sanitized completion");
    expect(JSON.stringify(event)).not.toContain("private-command-placeholder");
    expect(JSON.stringify(event)).not.toContain("private-secret-placeholder");
    expect(JSON.stringify(event)).not.toContain("transcript");
  });

  it.each([
    ["SessionStart", "running"],
    ["UserPromptSubmit", "running"],
    ["PreToolUse", "using_tool"],
    ["PostToolUse", "running"],
    ["PostToolUseFailure", "running"],
    ["PostToolBatch", "running"],
    ["PermissionRequest", "waiting_permission"],
    ["Stop", "completed"],
    ["Interrupt", "idle"],
    ["SessionEnd", "idle"],
  ] as const)("maps %s to %s", (hookEventName, status) => {
    expect(eventFor({ hook_event_name: hookEventName }).status).toBe(status);
  });

  it.each([
    ["permission_prompt", "waiting_permission"],
    ["idle_prompt", "waiting_input"],
  ] as const)("refines Notification(%s) to %s", (notificationType, status) => {
    expect(
      eventFor({
        hook_event_name: "Notification",
        notification_type: notificationType,
      }).status,
    ).toBe(status);
  });

  it("maps the official and compatibility StopFailure error fields", () => {
    expect(
      eventFor({
        hook_event_name: "StopFailure",
        error: "rate_limit",
        error_type: "server_error",
      }).status,
    ).toBe("rate_limited");
    expect(
      eventFor({
        hook_event_name: "StopFailure",
        error_type: "rate_limit",
      }).status,
    ).toBe("rate_limited");
    expect(
      eventFor({
        hook_event_name: "StopFailure",
        error: "server_error",
      }).status,
    ).toBe("failed");
  });

  it("maps session identity, project path, and safe descriptive fields", () => {
    const event = eventFor({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
    });

    expect(event).toMatchObject({
      source: "claude-code",
      surface: "cli",
      sessionId: "claude-session",
      projectPath: "/tmp/claude-project",
      title: "PreToolUse",
      message: "Using tool: Bash",
    });
  });

  it("derives a task title from UserPromptSubmit only when opted in", () => {
    const payload = {
      hook_event_name: "UserPromptSubmit",
      message: "private prompt",
      prompt: "  查看\nAGENTS.md  ",
      session_id: "prompt-session",
    };

    expect(mapClaudeEvent(payload)).toEqual({
      kind: "event",
      event: {
        source: "claude-code",
        surface: "cli",
        status: "running",
        title: "UserPromptSubmit",
        sessionId: "prompt-session",
        activity: { kind: "turn_started" },
      },
    });
    expect(mapClaudeEvent(payload, { promptPreview: true })).toEqual({
      kind: "event",
      event: {
        source: "claude-code",
        surface: "cli",
        status: "running",
        taskTitle: "查看 AGENTS.md",
        title: "UserPromptSubmit",
        sessionId: "prompt-session",
        activity: { kind: "turn_started" },
      },
    });
    expect(
      JSON.stringify(mapClaudeEvent(payload, { promptPreview: true })),
    ).not.toContain("private prompt");
  });

  it("does not use prompts for non-user-request events", () => {
    const result = mapClaudeEvent(
      {
        hook_event_name: "Stop",
        prompt: "private prompt",
      },
      { promptPreview: true },
    );

    expect(result.kind).toBe("event");
    expect(JSON.stringify(result)).not.toContain("private prompt");
    if (result.kind === "event") {
      expect(result.event).not.toHaveProperty("taskTitle");
      expect(result.event).not.toHaveProperty("prompt");
    }
  });

  it.each([
    [{ hook_event_name: "SessionStart", source: "startup" }, "all_settled"],
    [{ hook_event_name: "SessionStart", source: "resume" }, "all_settled"],
    // Background subagents survive compaction of the main conversation.
    [{ hook_event_name: "SessionStart", source: "compact" }, "turn_started"],
    [{ hook_event_name: "UserPromptSubmit" }, "turn_started"],
    [{ hook_event_name: "PreToolUse" }, "tool_started"],
    [{ hook_event_name: "PostToolUse" }, "tool_finished"],
    [{ hook_event_name: "PostToolUseFailure" }, "tool_finished"],
    [{ hook_event_name: "PostToolBatch" }, "batch_settled"],
    [{ hook_event_name: "PermissionRequest" }, "permission_requested"],
    [
      {
        hook_event_name: "Notification",
        notification_type: "permission_prompt",
      },
      "permission_observed",
    ],
    [
      { hook_event_name: "Notification", notification_type: "idle_prompt" },
      "all_settled",
    ],
    [{ hook_event_name: "Stop" }, "turn_settled"],
    [{ hook_event_name: "StopFailure" }, "turn_settled"],
    [{ hook_event_name: "Interrupt" }, "turn_settled"],
    [{ hook_event_name: "SessionEnd" }, "all_settled"],
  ] as const)("describes the activity of %j as %s", (payload, kind) => {
    expect(eventFor(payload).activity).toEqual({ kind });
  });

  it("closes only the subagent that stopped", () => {
    expect(
      eventFor({ hook_event_name: "SubagentStop", agent_id: "agent-7" }),
    ).toMatchObject({
      status: "running",
      activity: { kind: "turn_settled", scopeId: "agent-7" },
    });
  });

  it.each([undefined, "", 7, "a\nb", "x".repeat(5_000)])(
    "ignores the end of a subagent it cannot identify (%j)",
    (agentId) => {
      // Read as the main agent's, it would end the turn and hide its prompts.
      expect(
        mapClaudeEvent({ hook_event_name: "SubagentStop", agent_id: agentId }),
      ).toMatchObject({ kind: "ignored" });
    },
  );

  it("identifies the call and subagent without exposing tool content", () => {
    const event = eventFor({
      hook_event_name: "PreToolUse",
      agent_id: "agent-7",
      agent_type: "private-agent-type",
      tool_name: "Bash",
      tool_use_id: "toolu_01",
      tool_input: { command: "private-command" },
    });
    expect(event.activity).toEqual({
      kind: "tool_started",
      scopeId: "agent-7",
      callId: "toolu_01",
      toolName: "Bash",
    });
    expect(JSON.stringify(event)).not.toContain("private");
  });

  it("does not forward the calls listed by PostToolBatch", () => {
    const event = eventFor({
      hook_event_name: "PostToolBatch",
      tool_calls: [
        {
          tool_name: "Read",
          tool_use_id: "toolu_01",
          tool_input: { file_path: "/private/input" },
          tool_response: "private output",
        },
      ],
    });
    expect(event.activity).toEqual({ kind: "batch_settled" });
    expect(JSON.stringify(event)).not.toMatch(/private|toolu_01/u);
  });

  it("keeps the event when an identifier is malformed", () => {
    const event = eventFor({
      hook_event_name: "PreToolUse",
      agent_id: 7,
      tool_name: `mcp__${"x".repeat(200)}`,
      tool_use_id: "bad\nid",
    });
    expect(event.activity).toEqual({ kind: "tool_started" });
    expect(() => normalizeAgentEvent(event)).not.toThrow();
  });

  it("keeps a parallel permission prompt visible end to end", () => {
    const store = new SessionStore();
    const status = (payload: Record<string, unknown>) =>
      store.apply(normalizeAgentEvent(eventFor(payload))).status;

    status({
      hook_event_name: "PreToolUse",
      tool_name: "Read",
      tool_use_id: "toolu_read",
    });
    status({
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_use_id: "toolu_bash",
    });
    status({ hook_event_name: "PermissionRequest", tool_name: "Bash" });
    expect(
      status({
        hook_event_name: "PostToolUse",
        tool_name: "Read",
        tool_use_id: "toolu_read",
      }),
    ).toBe("waiting_permission");
    // Denying the call produces no event of its own, only the batch end.
    expect(status({ hook_event_name: "PostToolBatch" })).toBe("running");
  });

  it("does not include passthrough fields or raw payloads", () => {
    const result = mapClaudeEvent({
      hook_event_name: "Stop",
      rawEvent: { secret: "raw-secret" },
      transcript_path: "/private/transcript.jsonl",
      tool_input: { command: "private-command" },
      prompt: "private-prompt",
    });

    expect(result.kind).toBe("event");
    expect(JSON.stringify(result)).not.toContain("raw-secret");
    expect(JSON.stringify(result)).not.toContain("private-command");
    expect(JSON.stringify(result)).not.toContain("private-prompt");
    expect(JSON.stringify(result)).not.toContain("transcript");
  });

  it("does not forward assistant messages or error details", () => {
    const result = mapClaudeEvent({
      hook_event_name: "StopFailure",
      error: "server_error",
      last_assistant_message: "private assistant transcript",
      error_details: "private provider details",
      title: "private platform title",
    });

    expect(result.kind).toBe("event");
    expect(JSON.stringify(result)).not.toContain(
      "private assistant transcript",
    );
    expect(JSON.stringify(result)).not.toContain("private provider details");
    expect(JSON.stringify(result)).not.toContain("private platform title");
    if (result.kind === "event") {
      expect(result.event).not.toHaveProperty("message");
    }
  });

  it("ends abandoned work on SessionEnd but keeps a finished turn", () => {
    const store = new SessionStore();
    const status = (hookEventName: string, sessionId: string) =>
      store.apply(
        normalizeAgentEvent(
          eventFor({ hook_event_name: hookEventName, session_id: sessionId }),
        ),
      ).status;

    status("PermissionRequest", "closed-at-prompt");
    expect(status("SessionEnd", "closed-at-prompt")).toBe("idle");
    status("Stop", "finished");
    expect(status("SessionEnd", "finished")).toBe("completed");
    status("StopFailure", "failed");
    expect(status("SessionEnd", "failed")).toBe("failed");
  });

  it("ignores unsupported events", () => {
    expect(mapClaudeEvent({ hook_event_name: "PreCompact" }).kind).toBe(
      "ignored",
    );
    expect(
      mapClaudeEvent({
        hook_event_name: "Notification",
        notification_type: "auth_success",
      }).kind,
    ).toBe("ignored");
  });

  it("safely rejects malformed JSON and invalid payloads", () => {
    expect(ingestClaudeHookJson("{").kind).toBe("invalid");
    expect(ingestClaudeHookJson('{"cwd":"/tmp"}').kind).toBe("invalid");
  });
});
