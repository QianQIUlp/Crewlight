import { describe, expect, it } from "vitest";

import {
  CODEX_HOOK_TOOL_NAME_LIMIT,
  ingestCodexHookJson,
  mapCodexHook,
  stableCodexTurnEventId,
} from "../src/index.js";

describe("Codex hook adapter", () => {
  it.each([
    ["SessionStart", "running", undefined],
    ["UserPromptSubmit", "running", { kind: "turn_started" }],
    [
      "PreToolUse",
      "using_tool",
      { kind: "tool_started", callId: "call-1", toolName: "Bash" },
    ],
    [
      "PermissionRequest",
      "waiting_permission",
      {
        kind: "permission_requested",
        toolName: "Bash",
        clearedByNextTool: true,
      },
    ],
    [
      "PostToolUse",
      "running",
      { kind: "tool_finished", callId: "call-1", toolName: "Bash" },
    ],
    ["Stop", "completed", { kind: "turn_settled" }],
    ["Interrupt", "idle", { kind: "turn_settled" }],
    ["SessionEnd", "idle", { kind: "all_settled" }],
  ] as const)("maps %s to %s", (hookEventName, status, activity) => {
    expect(
      mapCodexHook({
        session_id: "codex-session",
        cwd: "/workspace/demo",
        hook_event_name: hookEventName,
        tool_name: "Bash",
        // Codex documents no call identifier on PermissionRequest.
        ...(hookEventName === "PermissionRequest"
          ? {}
          : { tool_use_id: "call-1" }),
      }),
    ).toEqual({
      kind: "event",
      event: {
        source: "codex",
        surface: "unknown",
        status,
        title: hookEventName,
        sessionId: "codex-session",
        projectPath: "/workspace/demo",
        ...(hookEventName === "PreToolUse"
          ? { message: "Using tool: Bash" }
          : {}),
        ...(activity ? { activity } : {}),
      },
    });
  });

  it("ignores unsupported events", () => {
    expect(mapCodexHook({ hook_event_name: "PreCompact" })).toEqual({
      kind: "ignored",
      reason: "Unsupported Codex hook event",
    });
    expect(mapCodexHook({ session_id: "missing-event" })).toEqual({
      kind: "ignored",
      reason: "Unsupported Codex hook event",
    });
  });

  it("rejects malformed JSON and payloads", () => {
    expect(ingestCodexHookJson("{")).toEqual({
      kind: "invalid",
      reason: "Invalid Codex hook JSON",
    });
    expect(mapCodexHook("not-an-object")).toEqual({
      kind: "invalid",
      reason: "Invalid Codex hook payload",
    });
  });

  it("uses an explicit hook event over the stdin payload event", () => {
    expect(
      ingestCodexHookJson(
        JSON.stringify({
          session_id: "override-session",
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
        }),
        "Stop",
      ),
    ).toEqual({
      kind: "event",
      event: {
        source: "codex",
        surface: "unknown",
        status: "completed",
        title: "Stop",
        sessionId: "override-session",
        activity: { kind: "turn_settled" },
      },
    });
  });

  it("shares a stable turn id with notify for Codex Stop", () => {
    const result = mapCodexHook({
      hook_event_name: "Stop",
      session_id: "thread-1",
      turn_id: "turn-7",
    });
    expect(result).toEqual({
      kind: "event",
      event: {
        id: stableCodexTurnEventId("thread-1", "turn-7"),
        source: "codex",
        surface: "unknown",
        status: "completed",
        title: "Stop",
        sessionId: "thread-1",
        activity: { kind: "turn_settled" },
      },
    });
  });

  it("derives a task title from UserPromptSubmit only when opted in", () => {
    const payload = {
      hook_event_name: "UserPromptSubmit",
      prompt: "  创建\n temp 文件  ",
      session_id: "prompt-session",
    };

    expect(mapCodexHook(payload)).toEqual({
      kind: "event",
      event: {
        source: "codex",
        surface: "unknown",
        status: "running",
        title: "UserPromptSubmit",
        sessionId: "prompt-session",
        activity: { kind: "turn_started" },
      },
    });
    expect(
      mapCodexHook(payload, undefined, "unknown", { promptPreview: true }),
    ).toEqual({
      kind: "event",
      event: {
        source: "codex",
        surface: "unknown",
        status: "running",
        taskTitle: "创建 temp 文件",
        title: "UserPromptSubmit",
        sessionId: "prompt-session",
        activity: { kind: "turn_started" },
      },
    });
  });

  it("bounds opted-in prompt titles by Unicode code points", () => {
    const result = mapCodexHook(
      {
        hook_event_name: "UserPromptSubmit",
        prompt: "😀".repeat(70),
      },
      undefined,
      "unknown",
      { promptPreview: true },
    );

    expect(result).toMatchObject({
      kind: "event",
      event: {
        taskTitle: `${"😀".repeat(59)}…`,
      },
    });
  });

  it("does not use prompts for non-user-request events", () => {
    const result = mapCodexHook(
      {
        hook_event_name: "Stop",
        prompt: "private prompt",
      },
      undefined,
      "unknown",
      { promptPreview: true },
    );

    expect(result.kind).toBe("event");
    expect(JSON.stringify(result)).not.toContain("private prompt");
    if (result.kind === "event") {
      expect(result.event).not.toHaveProperty("taskTitle");
      expect(result.event).not.toHaveProperty("prompt");
    }
  });

  it.each(["", "{", JSON.stringify({ session_id: 42 })])(
    "creates a best-effort event from an explicit hook when stdin is unusable",
    (json) => {
      expect(ingestCodexHookJson(json, "Stop")).toEqual({
        kind: "event",
        event: {
          source: "codex",
          surface: "unknown",
          status: "completed",
          title: "Stop",
          activity: { kind: "turn_settled" },
        },
      });
    },
  );

  it("strips sensitive and unknown fields from normalized events", () => {
    const result = mapCodexHook({
      session_id: "safe-session",
      cwd: "/safe/path",
      hook_event_name: "Stop",
      prompt: "secret-prompt",
      transcript_path: "/secret/transcript",
      tool_input: { command: "secret-command" },
      tool_response: "secret-response",
      last_assistant_message: "secret-message",
      rawEvent: { secret: true },
    });

    expect(result.kind).toBe("event");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(JSON.stringify(result)).not.toContain("rawEvent");
  });

  it("accepts an explicit desktop surface without changing event mapping", () => {
    expect(
      mapCodexHook({ hook_event_name: "Stop" }, undefined, "desktop"),
    ).toEqual({
      kind: "event",
      event: {
        source: "codex",
        surface: "desktop",
        status: "completed",
        title: "Stop",
        activity: { kind: "turn_settled" },
      },
    });
  });

  it("bounds the only tool detail that can become a message", () => {
    const result = mapCodexHook({
      hook_event_name: "PreToolUse",
      tool_name: "x".repeat(CODEX_HOOK_TOOL_NAME_LIMIT + 20),
    });

    expect(result).toMatchObject({
      kind: "event",
      event: { status: "using_tool" },
    });
    if (result.kind === "event") {
      expect(result.event.message).toHaveLength(
        "Using tool: ".length + CODEX_HOOK_TOOL_NAME_LIMIT,
      );
      expect(result.event.message).toMatch(/…$/u);
    }
  });
});
