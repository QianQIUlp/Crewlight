import { readFileSync } from "node:fs";

import {
  normalizeAgentEvent,
  SessionStore,
  type AgentEvent,
  type AgentEventInput,
  type AgentSession,
} from "@crewlight/core";
import type { DashboardTaskTitleMode, IngestResult } from "@crewlight/daemon";
import { describe, expect, it } from "vitest";

import type { CrewlightClient } from "../src/daemon-client.js";
import { executeIngestCommand } from "../src/commands/ingest.js";
import { DaemonRejectedError } from "../src/daemon-client.js";
import {
  createAntigravityProbeCommand,
  createSetupSnippets,
  executeSetupCommand,
  renderHookCommand,
  resolveCrewlightCommand,
  type SetupRuntime,
} from "../src/commands/setup.js";
import type { CommandIo } from "../src/commands/types.js";

function captureIo() {
  const output: string[] = [];
  const warnings: string[] = [];
  const io: CommandIo = {
    write: (message) => output.push(message),
    warn: (message) => warnings.push(message),
  };
  return { io, output, warnings };
}

function captureClient(taskTitleMode?: DashboardTaskTitleMode) {
  const capabilityRequests: string[] = [];
  const events: AgentEventInput[] = [];
  const client: CrewlightClient = {
    ...(taskTitleMode
      ? {
          dashboardCapabilities: async () => {
            capabilityRequests.push("dashboard");
            return { taskTitleMode };
          },
        }
      : {}),
    emit: async (event): Promise<IngestResult> => {
      events.push(event);
      return {
        event: event as AgentEvent,
        session: {} as AgentSession,
      };
    },
    sessions: async () => [],
  };
  return { capabilityRequests, client, events };
}

function setupRuntime(overrides: Partial<SetupRuntime> = {}): SetupRuntime {
  return {
    isSea: () => false,
    execPath: "/usr/local/bin/node",
    entryPath: "/workspace/Crewlight/packages/cli/dist/index.js",
    platform: "linux",
    ...overrides,
  };
}

function expectSilentCodexHook(capture: ReturnType<typeof captureIo>): void {
  expect(capture.output).toEqual([]);
  expect(capture.warnings).toEqual([]);
}

describe("platform ingest commands", () => {
  it("reads a Claude Code hook from stdin and sends it silently", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["claude-code"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "claude-cli",
          cwd: "/tmp/demo",
          hook_event_name: "Stop",
          last_assistant_message: "Done",
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      expect.objectContaining({
        source: "claude-code",
        status: "completed",
        sessionId: "claude-cli",
      }),
    ]);
    expect(capture.output).toEqual([]);
    expect(capture.warnings).toEqual([]);
  });

  it("reports when a hook ran, not when its event arrives", async () => {
    const target = captureClient();
    const hook = JSON.stringify({ session_id: "s", hook_event_name: "Stop" });
    const run = (args: string[], json: string) =>
      executeIngestCommand(
        args,
        target.client,
        captureIo().io,
        async () => json,
        { startedAt: 1_234 },
      );
    await run(["claude-code"], hook);
    await run(["codex-hook"], hook);
    // A time the platform supplies is better.
    await run(["cursor", "--event", "running", "--timestamp", "99"], "");
    expect(target.events.map((event) => event.timestamp)).toEqual([
      1_234, 1_234, 99,
    ]);
  });

  it("suggests a restart when the daemon rejects an event", async () => {
    const capture = captureIo();
    const { client } = captureClient();
    const code = await executeIngestCommand(
      ["claude-code"],
      {
        ...client,
        emit: () => Promise.reject(new DaemonRejectedError("Invalid event")),
      },
      capture.io,
      async () => JSON.stringify({ hook_event_name: "Stop" }),
    );
    expect(code).toBe(0);
    expect(capture.warnings).toEqual([
      expect.stringContaining("restart the daemon"),
    ]);
  });

  it("keeps Claude prompt titles disabled by default", async () => {
    const capture = captureIo();
    const target = captureClient("off");

    await executeIngestCommand(
      ["claude-code"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "claude-prompt-default",
          hook_event_name: "UserPromptSubmit",
          prompt: "private prompt",
        }),
    );

    expect(target.events).toEqual([
      {
        source: "claude-code",
        surface: "cli",
        status: "running",
        title: "UserPromptSubmit",
        sessionId: "claude-prompt-default",
        activity: { kind: "turn_started" },
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("private prompt");
    expect(target.capabilityRequests).toEqual(["dashboard"]);
  });

  it("derives and refreshes Claude prompt titles only when opted in", async () => {
    const capture = captureIo();
    const target = captureClient("prompt-preview");

    for (const [prompt, timestamp] of [
      ["  查看\nAGENTS.md  ", 100],
      ["创建 temp 文件", 200],
    ] as const) {
      await executeIngestCommand(
        ["claude-code"],
        target.client,
        capture.io,
        async () =>
          JSON.stringify({
            session_id: "claude-prompt-opt-in",
            hook_event_name: "UserPromptSubmit",
            prompt,
            timestamp,
          }),
      );
    }
    await executeIngestCommand(
      ["claude-code"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "claude-prompt-opt-in",
          hook_event_name: "Stop",
          prompt: "must not be used",
        }),
    );

    expect(target.events).toMatchObject([
      { taskTitle: "查看 AGENTS.md", title: "UserPromptSubmit" },
      { taskTitle: "创建 temp 文件", title: "UserPromptSubmit" },
      { title: "Stop" },
    ]);
    expect(target.events[2]).not.toHaveProperty("taskTitle");
    expect(target.capabilityRequests).toEqual(["dashboard", "dashboard"]);
    expect(JSON.stringify(target.events)).not.toContain("must not be used");

    const store = new SessionStore();
    for (const [index, event] of target.events.entries()) {
      store.apply(
        normalizeAgentEvent({
          ...event,
          timestamp: (index + 1) * 100,
        }),
      );
    }
    expect(store.list()[0]?.taskTitle).toBe("创建 temp 文件");
    expect(store.list()[0]?.status).toBe("completed");
  });

  it("accepts Codex JSON from argv", async () => {
    const capture = captureIo();
    const target = captureClient();

    await executeIngestCommand(
      [
        "codex",
        JSON.stringify({
          type: "agent-turn-complete",
          "thread-id": "codex-argv",
        }),
      ],
      target.client,
      capture.io,
      async () => {
        throw new Error("stdin should not be read");
      },
    );

    expect(target.events[0]).toMatchObject({
      source: "codex",
      status: "completed",
      sessionId: "codex-argv",
    });
    expect(capture.output).toEqual([]);
    expect(capture.warnings).toEqual([]);
  });

  it("falls back to stdin for Codex JSON", async () => {
    const capture = captureIo();
    const target = captureClient();

    await executeIngestCommand(["codex"], target.client, capture.io, async () =>
      JSON.stringify({
        type: "agent-turn-complete",
        "thread-id": "codex-stdin",
      }),
    );

    expect(target.events[0]?.sessionId).toBe("codex-stdin");
  });

  it("keeps Stop stdout and stderr empty without leaking sensitive fields", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "codex-Stop",
          cwd: "/tmp/demo",
          hook_event_name: "Stop",
          prompt: "secret prompt",
          tool_input: { command: "secret command" },
          tool_response: "secret response",
          transcript_path: "/tmp/secret-transcript",
          rawEvent: { secret: true },
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "codex",
        surface: "unknown",
        status: "completed",
        title: "Stop",
        sessionId: "codex-Stop",
        projectPath: "/tmp/demo",
        activity: { kind: "turn_settled" },
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expect(JSON.stringify(capture)).not.toContain("secret");
    expectSilentCodexHook(capture);
  });

  it("uses --hook before stdin hook_event_name", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook", "--hook", "Stop"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "codex-override",
          cwd: "/tmp/demo",
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          prompt: "secret prompt",
          tool_input: { command: "secret command" },
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "codex",
        surface: "unknown",
        status: "completed",
        title: "Stop",
        sessionId: "codex-override",
        projectPath: "/tmp/demo",
        activity: { kind: "turn_settled" },
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expectSilentCodexHook(capture);
  });

  it.each([
    ["empty stdin", async () => ""],
    ["invalid JSON", async () => "{"],
    [
      "missing hook_event_name",
      async () => JSON.stringify({ session_id: "payload-session" }),
    ],
    [
      "unreadable stdin",
      async () => {
        throw new Error("private stdin detail");
      },
    ],
  ] as const)(
    "uses a valid --hook with %s",
    async (_description, readHookStdin) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["codex-hook", "--hook", "Stop"],
        target.client,
        capture.io,
        readHookStdin,
      );

      expect(code).toBe(0);
      expect(target.events).toEqual([
        {
          source: "codex",
          surface: "unknown",
          status: "completed",
          title: "Stop",
          ...(_description === "missing hook_event_name"
            ? { sessionId: "payload-session" }
            : {}),
          activity: { kind: "turn_settled" },
        },
      ]);
      expect(JSON.stringify(capture)).not.toContain("private");
      expectSilentCodexHook(capture);
    },
  );

  it.each([
    ["mimo-code", "MiMo Code"],
    ["openclaw", "OpenClaw"],
    ["pi-agent", "Pi Agent"],
    ["reasonix-cli", "Reasonix CLI"],
  ] as const)(
    "disables %s setup until a dedicated bridge is verified",
    (platform, displayName) => {
      const capture = captureIo();

      expect(
        executeSetupCommand([platform, "--print"], capture.io, setupRuntime()),
      ).toBe(1);
      expect(capture.output).toEqual([]);
      expect(capture.warnings).toHaveLength(1);
      expect(capture.warnings[0]).toContain(
        `${displayName} setup is unavailable`,
      );
      expect(capture.warnings[0]).toContain(
        "no verified external command-hook contract",
      );
      expect(capture.warnings[0]).toContain(
        "ingest parser is retained only for bridge development",
      );
      expect(capture.warnings[0]).toContain(`dedicated ${displayName} bridge`);
      expect(capture.warnings[0]).not.toContain("Adapter smoke test");
      expect(capture.warnings[0]).not.toContain("crewlight-verify");
    },
  );

  it("derives Codex hook prompt titles only when opted in", async () => {
    const capture = captureIo();
    const target = captureClient("prompt-preview");

    await executeIngestCommand(
      ["codex-hook", "--hook", "UserPromptSubmit", "--surface", "cli"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "codex-prompt-opt-in",
          prompt: "  修复\n dashboard  ",
          tool_input: { command: "secret command" },
          transcript_path: "/private/transcript",
          rawEvent: { secret: true },
        }),
    );

    expect(target.events).toEqual([
      {
        source: "codex",
        surface: "cli",
        status: "running",
        taskTitle: "修复 dashboard",
        title: "UserPromptSubmit",
        sessionId: "codex-prompt-opt-in",
        activity: { kind: "turn_started" },
      },
    ]);
    expect(target.capabilityRequests).toEqual(["dashboard"]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expect(JSON.stringify(target.events)).not.toContain("transcript");
  });

  it.each([
    ["SessionStart", "running", undefined, undefined],
    ["UserPromptSubmit", "running", undefined, { kind: "turn_started" }],
    [
      "PreToolUse",
      "using_tool",
      "Using tool: Bash",
      { kind: "tool_started", toolName: "Bash" },
    ],
    [
      "PermissionRequest",
      "waiting_permission",
      undefined,
      {
        kind: "permission_requested",
        toolName: "Bash",
        clearedByNextTool: true,
      },
    ],
    [
      "PostToolUse",
      "running",
      undefined,
      { kind: "tool_finished", toolName: "Bash" },
    ],
  ] as const)(
    "keeps stdout empty for a successful %s hook",
    async (hookEventName, status, message, activity) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["codex-hook"],
        target.client,
        capture.io,
        async () =>
          JSON.stringify({
            session_id: `codex-${hookEventName}`,
            cwd: "/tmp/demo",
            hook_event_name: hookEventName,
            tool_name: "Bash",
            prompt: "secret prompt",
            tool_input: { command: "secret command" },
            tool_response: "secret response",
            transcript_path: "/tmp/secret-transcript",
            rawEvent: { secret: true },
          }),
      );

      expect(code).toBe(0);
      expect(target.events).toEqual([
        {
          source: "codex",
          surface: "unknown",
          status,
          title: hookEventName,
          sessionId: `codex-${hookEventName}`,
          projectPath: "/tmp/demo",
          ...(message ? { message } : {}),
          ...(activity ? { activity } : {}),
        },
      ]);
      expect(JSON.stringify(target.events)).not.toContain("secret");
      expect(JSON.stringify(capture)).not.toContain("secret");
      expectSilentCodexHook(capture);
    },
  );

  it("warns and returns zero for ignored or invalid input", async () => {
    const capture = captureIo();
    const target = captureClient();

    const ignoredCode = await executeIngestCommand(
      ["claude-code"],
      target.client,
      capture.io,
      async () => JSON.stringify({ hook_event_name: "PreCompact" }),
    );
    const invalidCode = await executeIngestCommand(
      ["codex", "{"],
      target.client,
      capture.io,
      async () => "",
    );

    expect(ignoredCode).toBe(0);
    expect(invalidCode).toBe(0);
    expect(target.events).toEqual([]);
    expect(capture.warnings).toHaveLength(2);
    expect(capture.warnings.join("\n")).not.toContain("{");
    expect(capture.warnings.join("\n")).toContain("No event was recorded");
    expect(capture.warnings.join("\n")).toContain(
      "host workflow will continue",
    );
  });

  it("does not block the platform when the daemon is unavailable", async () => {
    const capture = captureIo();
    const client: CrewlightClient = {
      emit: async () => {
        throw new Error("connection detail should not leak");
      },
      sessions: async () => [],
    };

    const code = await executeIngestCommand(
      [
        "codex",
        JSON.stringify({
          type: "agent-turn-complete",
          "thread-id": "codex-offline",
        }),
      ],
      client,
      capture.io,
      async () => "",
    );

    expect(code).toBe(0);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("so it was not recorded");
    expect(capture.warnings[0]).toContain(
      "crewlight daemon --notifier console",
    );
    expect(capture.warnings.join("\n")).not.toContain("connection detail");
  });

  it("does not block the platform when stdin cannot be read", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["claude-code"],
      target.client,
      capture.io,
      async () => {
        throw new Error("stdin detail should not leak");
      },
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain(
      "unable to read platform input, so no event was recorded",
    );
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(capture.warnings.join("\n")).not.toContain("stdin detail");
  });

  it("returns empty stdout and stderr for unsupported Codex hooks", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook"],
      target.client,
      capture.io,
      async () => JSON.stringify({ hook_event_name: "PreCompact" }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expectSilentCodexHook(capture);
  });

  it.each(["{", JSON.stringify({ session_id: "missing-event" })])(
    "returns empty stdout and exit zero for invalid Codex hook input",
    async (input) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["codex-hook"],
        target.client,
        capture.io,
        async () => input,
      );

      expect(code).toBe(0);
      expect(target.events).toEqual([]);
      expectSilentCodexHook(capture);
    },
  );

  it.each(["Stop", "PreToolUse"] as const)(
    "keeps %s stdout and stderr empty when the daemon is unavailable",
    async (hookEventName) => {
      const capture = captureIo();
      const client: CrewlightClient = {
        emit: async () => {
          throw new Error("private connection detail");
        },
        sessions: async () => [],
      };

      const code = await executeIngestCommand(
        ["codex-hook", "--hook", hookEventName],
        client,
        capture.io,
        async () =>
          JSON.stringify({
            session_id: "offline-hook",
            hook_event_name: hookEventName === "Stop" ? "PreToolUse" : "Stop",
            tool_name: "Bash",
            prompt: "private prompt",
            tool_input: { command: "private command" },
          }),
      );

      expect(code).toBe(0);
      expect(JSON.stringify(capture)).not.toContain("private");
      expectSilentCodexHook(capture);
    },
  );

  it("returns empty stdout without stderr when Codex hook stdin cannot be read", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook"],
      target.client,
      capture.io,
      async () => {
        throw new Error("private stdin detail");
      },
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expect(JSON.stringify(capture)).not.toContain("private");
    expectSilentCodexHook(capture);
  });

  it("returns empty stdout without stderr for unexpected Codex hook arguments", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook", "unexpected"],
      target.client,
      capture.io,
      async () => {
        throw new Error("stdin should not be read");
      },
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expectSilentCodexHook(capture);
  });

  it.each([
    ["--hook"],
    ["--hook", "PreCompact"],
    ["--hook", "Stop", "--hook", "PreToolUse"],
    ["--hook", "Stop", "extra"],
    ["unexpected"],
  ])(
    "silently ignores malformed or unsupported Codex hook arguments: %j",
    async (...platformArgs) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["codex-hook", ...platformArgs],
        target.client,
        capture.io,
        async () => {
          throw new Error("stdin must not be read");
        },
      );

      expect(code).toBe(0);
      expect(target.events).toEqual([]);
      expectSilentCodexHook(capture);
    },
  );

  it("accepts an explicit Codex Desktop surface", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["codex-hook", "--surface", "desktop", "--hook", "PermissionRequest"],
      target.client,
      capture.io,
      async () => JSON.stringify({ session_id: "desktop-session" }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "codex",
        surface: "desktop",
        status: "waiting_permission",
        title: "PermissionRequest",
        sessionId: "desktop-session",
        activity: { kind: "permission_requested", clearedByNextTool: true },
      },
    ]);
    expectSilentCodexHook(capture);
  });

  it.each([
    ["--surface", "cloud"],
    ["--surface", "desktop", "--surface", "cli"],
  ])(
    "silently ignores unsupported Codex surface arguments: %j",
    async (...args) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["codex-hook", ...args],
        target.client,
        capture.io,
        async () => {
          throw new Error("stdin must not be read");
        },
      );

      expect(code).toBe(0);
      expect(target.events).toEqual([]);
      expectSilentCodexHook(capture);
    },
  );

  it("accepts Cursor JSON from stdin and strips sensitive fields", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["cursor"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          event: "waiting-input",
          sessionId: "cursor-json",
          workspaceName: "Crewlight",
          projectPath: "/workspace/Crewlight",
          title: "Cursor needs review",
          message: "Manual bridge event",
          timestamp: 1_710_000_000_000,
          prompt: "secret prompt",
          transcript: "secret transcript",
          toolInput: { command: "secret command" },
          rawEvent: { secret: true },
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "cursor",
        surface: "ide-extension",
        status: "waiting_input",
        sessionId: "cursor-json",
        workspaceName: "Crewlight",
        projectPath: "/workspace/Crewlight",
        taskTitle: "Cursor needs review",
        message: "Manual bridge event",
        timestamp: 1_710_000_000_000,
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expect(capture.output).toEqual([]);
    expect(capture.warnings).toEqual([]);
  });

  it("keeps invalid Cursor JSON non-blocking", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["cursor"],
      target.client,
      capture.io,
      async () => "{",
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expect(capture.output).toEqual([]);
    expect(capture.warnings.join("\n")).toContain("Invalid Cursor bridge JSON");
    expect(capture.warnings.join("\n")).toContain("No event was recorded");
  });

  it("accepts Cursor flags without reading stdin", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      [
        "cursor",
        "--event",
        "completed",
        "--surface",
        "manual",
        "--session",
        "cursor-flags",
        "--workspace",
        "Crewlight",
        "--project",
        "/workspace/Crewlight",
        "--title",
        "Cursor work completed",
        "--message",
        "Manual completion",
        "--timestamp",
        "1710000000000",
      ],
      target.client,
      capture.io,
      async () => {
        throw new Error("stdin should not be read");
      },
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "cursor",
        surface: "manual",
        status: "completed",
        sessionId: "cursor-flags",
        workspaceName: "Crewlight",
        projectPath: "/workspace/Crewlight",
        taskTitle: "Cursor work completed",
        message: "Manual completion",
        timestamp: 1_710_000_000_000,
      },
    ]);
    expect(capture.warnings).toEqual([]);
  });

  it.each([
    ["missing event", ["cursor", "--surface", "desktop"]],
    ["invalid surface", ["cursor", "--event", "running", "--surface", "cli"]],
    [
      "invalid timestamp",
      ["cursor", "--event", "running", "--timestamp", "no"],
    ],
    ["unsupported event", ["cursor", "--event", "automatic"]],
    ["duplicate option", ["cursor", "--event", "running", "--event", "done"]],
  ])("keeps Cursor %s non-blocking", async (_description, args) => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      args,
      target.client,
      capture.io,
      async () => "{",
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expect(capture.output).toEqual([]);
    expect(capture.warnings.join("\n")).toContain("No event was recorded");
  });

  it("keeps Cursor daemon failures non-blocking and private", async () => {
    const capture = captureIo();
    const client: CrewlightClient = {
      emit: async () => {
        throw new Error("private connection detail");
      },
      sessions: async () => [],
    };

    const code = await executeIngestCommand(
      ["cursor", "--event", "running"],
      client,
      capture.io,
      async () => "",
    );

    expect(code).toBe(0);
    expect(capture.output).toEqual([]);
    expect(capture.warnings.join("\n")).toContain(
      "host workflow will continue",
    );
    expect(JSON.stringify(capture)).not.toContain("private");
  });

  it("maps an OpenCode plugin event and strips sensitive fields", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["opencode-plugin", "--event", "permission.asked"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          cwd: "/tmp/opencode",
          event: {
            type: "message.updated",
            properties: {
              sessionID: "opencode-session",
              prompt: "secret prompt",
              message: "secret message",
              args: { command: "secret command" },
              result: "secret result",
            },
          },
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "opencode",
        surface: "unknown",
        status: "waiting_permission",
        title: "permission.asked",
        message: "OpenCode permission requested",
        sessionId: "opencode-session",
        projectPath: "/tmp/opencode",
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expectSilentCodexHook(capture);
  });

  it.each([
    ["unknown event", JSON.stringify({ event: { type: "session.deleted" } })],
    ["invalid stdin", "{"],
    ["missing event", JSON.stringify({ cwd: "/tmp/demo" })],
  ])("silently ignores OpenCode %s", async (_description, input) => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["opencode-plugin"],
      target.client,
      capture.io,
      async () => input,
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([]);
    expectSilentCodexHook(capture);
  });

  it("keeps OpenCode daemon failures silent", async () => {
    const capture = captureIo();
    const client: CrewlightClient = {
      emit: async () => {
        throw new Error("private connection detail");
      },
      sessions: async () => [],
    };

    const code = await executeIngestCommand(
      ["opencode-plugin", "--event", "session.idle"],
      client,
      capture.io,
      async () => "",
    );

    expect(code).toBe(0);
    expect(JSON.stringify(capture)).not.toContain("private");
    expectSilentCodexHook(capture);
  });

  it("sends a sanitized Antigravity research probe", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["antigravity-probe", "--event", "SessionStart", "--surface", "desktop"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          session_id: "antigravity-session",
          cwd: "/tmp/antigravity",
          prompt: "secret prompt",
          transcript: "secret transcript",
          tool_input: { command: "secret command" },
          env: { TOKEN: "secret token" },
          rawEvent: { secret: true },
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "antigravity",
        surface: "desktop",
        status: "unknown",
        title: "SessionStart",
        message: "Antigravity probe event observed",
        sessionId: "antigravity-session",
        projectPath: "/tmp/antigravity",
      },
    ]);
  });

  it("sends a sanitized Gemini CLI hook event", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["gemini-cli"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          hook_event_name: "BeforeTool",
          session_id: "gemini-session",
          cwd: "/tmp/gemini",
          tool_name: "bash",
          prompt: "secret prompt",
          transcript: "secret transcript",
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "gemini-cli",
        surface: "cli",
        status: "using_tool",
        sessionId: "gemini-session",
        projectPath: "/tmp/gemini",
        title: "BeforeTool",
        message: "Using tool: bash",
      },
    ]);
  });

  it("sends a sanitized Copilot CLI hook event", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["copilot-cli"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "copilot-session",
          cwd: "/tmp/copilot",
          tool_name: "bash",
          prompt: "secret prompt",
          transcript: "secret transcript",
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "copilot-cli",
        surface: "cli",
        status: "using_tool",
        sessionId: "copilot-session",
        projectPath: "/tmp/copilot",
        title: "PreToolUse",
        message: "Using tool: bash",
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expectSilentCodexHook(capture);
  });

  it("sends a sanitized Antigravity hook event", async () => {
    const capture = captureIo();
    const target = captureClient();

    const code = await executeIngestCommand(
      ["antigravity"],
      target.client,
      capture.io,
      async () =>
        JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: "antigravity-session",
          cwd: "/tmp/antigravity",
          tool_name: "bash",
          prompt: "secret prompt",
          transcript: "secret transcript",
        }),
    );

    expect(code).toBe(0);
    expect(target.events).toEqual([
      {
        source: "antigravity",
        surface: "cli",
        status: "using_tool",
        sessionId: "antigravity-session",
        projectPath: "/tmp/antigravity",
        title: "PreToolUse",
        message: "Using tool: bash",
      },
    ]);
    expect(JSON.stringify(target.events)).not.toContain("secret");
    expectSilentCodexHook(capture);
  });

  it.each([
    ["missing stdin", ""],
    ["invalid stdin", "{"],
    ["valid stdin", JSON.stringify({ event: { type: "SessionStart" } })],
  ])(
    "keeps Antigravity %s silent and successful",
    async (_description, input) => {
      const capture = captureIo();
      const target = captureClient();

      const code = await executeIngestCommand(
        ["antigravity-probe"],
        target.client,
        capture.io,
        async () => input,
      );

      expect(code).toBe(0);
      expectSilentCodexHook(capture);
    },
  );

  it("keeps Antigravity daemon failures silent", async () => {
    const capture = captureIo();
    const client: CrewlightClient = {
      emit: async () => {
        throw new Error("private connection detail");
      },
      sessions: async () => [],
    };

    const code = await executeIngestCommand(
      ["antigravity-probe", "--event", "Stop"],
      client,
      capture.io,
      async () => "{",
    );

    expect(code).toBe(0);
    expect(JSON.stringify(capture)).not.toContain("private");
    expectSilentCodexHook(capture);
  });
});

describe("setup snippet commands", () => {
  it("prints the Claude Code snippet with the events that end concurrent work", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(
        ["claude-code", "--print"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.claudeCode]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("did not read or modify");
    expect(capture.warnings[0]).toContain("manually");
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(capture.warnings[0]).toContain("%USERPROFILE%");
    expect(snippets.claudeCode).toContain("UserPromptSubmit");
    expect(Object.keys(JSON.parse(snippets.claudeCode).hooks)).toEqual(
      expect.arrayContaining([
        "PostToolUseFailure",
        "PostToolBatch",
        "SubagentStop",
        "SessionEnd",
      ]),
    );
    expect(snippets.claudeCode).toContain(
      "/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest claude-code",
    );
  });

  it("prints the Gemini CLI snippet", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(
        ["gemini-cli", "--print"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.geminiCli]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("did not read or modify");
    expect(capture.warnings[0]).toContain("manually");
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(snippets.geminiCli).toContain("SessionStart");
    expect(snippets.geminiCli).toContain("SessionEnd");
    expect(snippets.geminiCli).toContain("BeforeAgent");
    expect(snippets.geminiCli).toContain("AfterAgent");
    expect(snippets.geminiCli).toContain("BeforeTool");
    expect(snippets.geminiCli).toContain("AfterTool");
    expect(snippets.geminiCli).toContain("Notification");
    expect(snippets.geminiCli).toContain("PreCompress");
    expect(snippets.geminiCli).toContain(
      "/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest gemini-cli",
    );
  });

  it("prints the Copilot CLI snippet", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(
        ["copilot-cli", "--print"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.copilotCli]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("did not read or modify");
    expect(capture.warnings[0]).toContain("manually");
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(snippets.copilotCli).toContain("SessionStart");
    expect(snippets.copilotCli).not.toContain("PreToolUse");
    expect(snippets.copilotCli).toContain("PostToolUse");
    expect(snippets.copilotCli).toContain("Stop");
    expect(snippets.copilotCli).toContain("ErrorOccurred");
    expect(snippets.copilotCli).not.toContain("StopFailure");
    expect(snippets.copilotCli).toContain("Notification");
    const copilotConfig = JSON.parse(snippets.copilotCli) as {
      hooks: Record<string, Array<Record<string, unknown>>>;
    };
    expect(copilotConfig.hooks.SessionStart?.[0]).toMatchObject({
      type: "command",
    });
    expect(copilotConfig.hooks.SessionStart?.[0]).not.toHaveProperty("hooks");
    expect(capture.warnings[0]).toContain(
      "PreToolUse is intentionally omitted",
    );
    expect(snippets.copilotCli).toContain(
      "/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest copilot-cli",
    );
  });

  it("prints the Antigravity snippet", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(
        ["antigravity", "--print"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.antigravity]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("did not read or modify");
    expect(capture.warnings[0]).toContain("manually");
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(snippets.antigravity).toContain("SessionStart");
    expect(snippets.antigravity).toContain("BeforeTool");
    expect(snippets.antigravity).toContain("PreToolUse");
    expect(snippets.antigravity).toContain("AfterTool");
    expect(snippets.antigravity).toContain("PostToolUse");
    expect(snippets.antigravity).toContain("Stop");
    expect(snippets.antigravity).toContain("StopFailure");
    expect(snippets.antigravity).toContain("SessionEnd");
    expect(snippets.antigravity).toContain(
      "/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest antigravity",
    );
  });

  it.each([
    ["codebuddy", "codebuddy", "SessionStart"],
    ["kiro-cli", "kiroCli", "agentSpawn"],
    ["kimi-cli", "kimiCli", "PreToolUse"],
    ["qwen-code", "qwenCode", "SessionStart"],
    ["codewhale", "codewhale", "message_submit"],
    ["hermes-agent", "hermesAgent", "on_session_start"],
    ["qoder", "qoder", "UserPromptSubmit"],
    ["qoderwork", "qoderwork", "SessionStart"],
  ] as const)(
    "prints the %s snippet and explicit adapter smoke test",
    (platform, prop, verifyEvent) => {
      const capture = captureIo();
      const snippets = createSetupSnippets(undefined, setupRuntime());

      expect(
        executeSetupCommand([platform, "--print"], capture.io, setupRuntime()),
      ).toBe(0);
      expect(capture.output).toEqual([snippets[prop]]);
      expect(capture.warnings).toHaveLength(1);
      expect(capture.warnings[0]).toContain("only printed");
      expect(capture.warnings[0]).toContain(
        `Adapter smoke test: ${snippets.verification[prop]}`,
      );
      expect(capture.warnings[0]).toContain(
        "does not verify that the platform loaded this hook",
      );
      expect(snippets[prop]).toContain(verifyEvent);
      expect(snippets[prop]).toContain(
        `/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest ${platform}`,
      );
    },
  );

  it("uses Kimi Code's TOML hook contract", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const capture = captureIo();

    expect(snippets.kimiCli).toContain("[[hooks]]");
    expect(snippets.kimiCli).toContain('event = "PreToolUse"');
    expect(snippets.kimiCli).toContain('event = "StopFailure"');
    expect(snippets.kimiCli).toContain('event = "Interrupt"');
    expect(snippets.kimiCli).not.toContain('"hooks":');
    expect(
      executeSetupCommand(["kimi-cli", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.warnings.join("\n")).toContain("~/.kimi-code/config.toml");
  });

  it("uses CodeWhale's TOML hook contract and event field", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(snippets.codewhale).toContain("[[hooks.hooks]]");
    expect(snippets.codewhale).toContain('event = "message_submit"');
    expect(snippets.codewhale).toContain('event = "turn_end"');
    expect(snippets.codewhale).toContain('event = "subagent_spawn"');
    expect(snippets.codewhale).toContain('event = "subagent_complete"');
    expect(snippets.codewhale).not.toContain('event = "session_start"');
    expect(snippets.codewhale).not.toContain('event = "tool_call_before"');
    expect(snippets.codewhale).not.toContain('event = "tool_call_after"');
    expect(snippets.codewhale).not.toContain('event = "on_error"');
    expect(snippets.codewhale).not.toContain('event = "session_end"');
    expect(snippets.codewhale).toContain("continue_on_error = true");
    expect(snippets.codewhale).not.toContain('"hooks":');
    expect(snippets.verification.codewhale).toContain(
      '"event":"message_submit"',
    );
  });

  it("uses Hermes Agent's YAML shell-hook contract and consent guidance", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const capture = captureIo();

    expect(snippets.hermesAgent).toMatch(/^hooks:\n/u);
    expect(snippets.hermesAgent).toContain("  pre_tool_call:");
    expect(snippets.hermesAgent).toContain("    - command:");
    expect(snippets.hermesAgent).not.toContain('"hooks":');
    expect(
      executeSetupCommand(
        ["hermes-agent", "--print"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.warnings.join("\n")).toContain("~/.hermes/config.yaml");
    expect(capture.warnings.join("\n")).toContain("consent");
  });

  it("uses documented CodeBuddy, Qoder, and QoderWork events", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const codebuddy = JSON.parse(snippets.codebuddy) as {
      hooks: Record<string, unknown>;
    };
    const qoder = JSON.parse(snippets.qoder) as {
      hooks: Record<string, unknown>;
    };
    const qoderwork = JSON.parse(snippets.qoderwork) as {
      hooks: Record<string, unknown>;
    };

    expect(codebuddy.hooks).toHaveProperty("PermissionRequest");
    expect(codebuddy.hooks).toHaveProperty("StopFailure");
    expect(codebuddy.hooks).not.toHaveProperty("PermissionNeeded");
    expect(codebuddy.hooks).not.toHaveProperty("TaskEnd");
    expect(qoder.hooks).toHaveProperty("PostToolUseFailure");
    expect(qoder.hooks).not.toHaveProperty("StopFailure");
    expect(qoderwork.hooks).toHaveProperty("PermissionRequest");
    expect(qoderwork.hooks).toHaveProperty("PostToolUseFailure");
    expect(qoderwork.hooks).not.toHaveProperty("StopFailure");
  });

  it("uses Kiro CLI's custom-agent hook contract", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const capture = captureIo();
    const config = JSON.parse(snippets.kiroCli) as {
      hooks: Record<string, Array<Record<string, unknown>>>;
    };

    expect(Object.keys(config.hooks)).toEqual([
      "agentSpawn",
      "userPromptSubmit",
      "preToolUse",
      "postToolUse",
      "stop",
    ]);
    expect(config.hooks.agentSpawn?.[0]).toHaveProperty("command");
    expect(config.hooks.agentSpawn?.[0]).not.toHaveProperty("hooks");
    expect(
      executeSetupCommand(["kiro-cli", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.warnings.join("\n")).toContain(".kiro/agents/");
  });

  it("uses Qwen Code's documented PascalCase hook events", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const capture = captureIo();
    const config = JSON.parse(snippets.qwenCode) as {
      hooks: Record<string, unknown>;
    };

    expect(Object.keys(config.hooks)).toEqual(
      expect.arrayContaining([
        "SessionStart",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
        "Stop",
        "StopFailure",
        "Notification",
      ]),
    );
    expect(config.hooks).not.toHaveProperty("start");
    expect(config.hooks).not.toHaveProperty("tool_use");
    expect(
      executeSetupCommand(["qwen-code", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.warnings.join("\n")).toContain(".qwen/settings.json");
  });

  it("prints the Codex notify snippet", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(["codex", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.codex]);
    expect(capture.warnings).toHaveLength(1);
    expect(capture.warnings[0]).toContain("did not read or modify");
    expect(capture.warnings[0]).toContain("do not overwrite");
    expect(capture.warnings[0]).toContain("project .codex/config.toml");
    expect(capture.warnings[0]).toContain("crewlight doctor");
    expect(snippets.verification.codex).toContain("agent-turn-complete");
    expect(snippets.verification.codex).toContain("thread-id");
  });

  it("prints practical manual Cursor bridge commands", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(["cursor", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.cursor]);
    expect(snippets.cursor).toContain("ingest cursor --event running");
    expect(snippets.cursor).toContain("ingest cursor --event needs-review");
    expect(snippets.cursor).toContain("ingest cursor --event completed");
    expect(snippets.cursor).toContain("ingest cursor --event failed");
    expect(snippets.cursor).toContain("--surface ide-extension");
    expect(snippets.cursor).toContain("--session cursor-crewlight");
    expect(snippets.verification.cursor).toContain(
      "--session crewlight-verify-cursor",
    );
    expect(capture.warnings.join("\n")).toContain("manual and experimental");
    expect(capture.warnings.join("\n")).toContain(
      "did not read or modify Cursor settings",
    );
    expect(capture.warnings.join("\n")).toContain("integrated terminal");
    expect(capture.warnings.join("\n")).toContain(
      "does not observe Cursor internals",
    );
    expect(capture.warnings.join("\n")).toContain("Adapter smoke test:");
    expect(capture.warnings.join("\n")).toContain(
      "does not verify that the platform loaded this hook",
    );
    expect(capture.warnings.join("\n")).toContain(
      "--session crewlight-verify-cursor",
    );
  });

  it("quotes Cursor setup commands for Windows paths", () => {
    const snippets = createSetupSnippets(
      undefined,
      setupRuntime({
        isSea: () => true,
        execPath: "C:\\Crewlight App\\crewlight.exe",
        entryPath: undefined,
        platform: "win32",
      }),
    );

    expect(snippets.cursor).toContain(
      '"C:\\Crewlight App\\crewlight.exe" "ingest" "cursor" "',
    );
    expect(snippets.cursor).toContain('"--title" "Cursor needs review"');
    expect(snippets.verification.cursor).toContain(
      '"--title" "Cursor verification"',
    );
  });

  it("uses process.execPath for SEA snippets", () => {
    const snippets = createSetupSnippets(
      undefined,
      setupRuntime({
        isSea: () => true,
        execPath: "/opt/Crewlight App/crewlight",
        entryPath: undefined,
      }),
    );

    expect(snippets.codex).toBe(
      'notify = ["/opt/Crewlight App/crewlight", "ingest", "codex"]',
    );
    expect(snippets.codexHooks.available).toBe(true);
    expect(
      snippets.codexHooks.available ? snippets.codexHooks.snippet : "",
    ).toContain("'/opt/Crewlight App/crewlight' ingest codex-hook");
  });

  it("uses exact crewlight only for explicit PATH mode", () => {
    const capture = captureIo();

    expect(
      executeSetupCommand(
        ["codex", "--print", "--binary", "crewlight"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output).toEqual([
      'notify = ["crewlight", "ingest", "codex"]',
    ]);
  });

  it("accepts an absolute binary override and rejects relative paths", () => {
    expect(resolveCrewlightCommand("/opt/crewlight", setupRuntime())).toEqual([
      "/opt/crewlight",
    ]);
    expect(() =>
      resolveCrewlightCommand("./crewlight", setupRuntime()),
    ).toThrow("absolute path");
  });

  it("renders a quoted Windows commandWindows", () => {
    const runtime = setupRuntime({
      execPath: "C:\\Tools\\nodejs\\node.exe",
      entryPath: "C:\\Crewlight\\packages\\cli\\dist\\index.js",
      platform: "win32",
    });
    const snippets = createSetupSnippets(undefined, runtime);
    expect(snippets.codexHooks.available).toBe(true);
    const parsed = JSON.parse(
      snippets.codexHooks.available ? snippets.codexHooks.snippet : "",
    ) as {
      hooks: {
        Stop: { hooks: { command: string; commandWindows?: string }[] }[];
      };
    };
    const handler = parsed.hooks.Stop[0]?.hooks[0];

    expect(handler?.command).toBe(
      '"C:\\Tools\\nodejs\\node.exe" "C:\\Crewlight\\packages\\cli\\dist\\index.js" "ingest" "codex-hook" "--hook" "Stop" "--surface" "cli"',
    );
    expect(handler?.commandWindows).toBe(
      '"C:\\Tools\\nodejs\\node.exe" "C:\\Crewlight\\packages\\cli\\dist\\index.js" "ingest" "codex-hook" "--hook" "Stop" "--surface" "cli"',
    );
    expect(snippets.codex).toContain('"C:\\\\Tools\\\\nodejs\\\\node.exe"');
  });

  it("renders a standalone quoted Windows commandWindows", () => {
    const snippets = createSetupSnippets(
      undefined,
      setupRuntime({
        isSea: () => true,
        execPath: "C:\\Users\\demo\\Tools\\Crewlight\\crewlight.exe",
        entryPath: undefined,
        platform: "win32",
      }),
    );
    expect(snippets.codexHooks.available).toBe(true);
    const parsed = JSON.parse(
      snippets.codexHooks.available ? snippets.codexHooks.snippet : "",
    ) as {
      hooks: {
        Stop: { hooks: { commandWindows?: string }[] }[];
      };
    };

    expect(parsed.hooks.Stop[0]?.hooks[0]?.commandWindows).toBe(
      '"C:\\Users\\demo\\Tools\\Crewlight\\crewlight.exe" "ingest" "codex-hook" "--hook" "Stop" "--surface" "cli"',
    );
  });

  it("generates a matching --hook command for every Codex event", () => {
    const snippets = createSetupSnippets(
      undefined,
      setupRuntime({
        isSea: () => true,
        execPath: "C:\\Users\\demo\\Tools\\Crewlight\\crewlight.exe",
        entryPath: undefined,
        platform: "win32",
      }),
    );
    expect(snippets.codexHooks.available).toBe(true);
    const parsed = JSON.parse(
      snippets.codexHooks.available ? snippets.codexHooks.snippet : "",
    ) as {
      hooks: Record<
        string,
        { hooks: { command: string; commandWindows?: string }[] }[]
      >;
    };

    for (const hookEventName of [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PermissionRequest",
      "PostToolUse",
      "Stop",
    ]) {
      const handler = parsed.hooks[hookEventName]?.[0]?.hooks[0];
      expect(handler?.command).toContain(`"--hook" "${hookEventName}"`);
      expect(handler?.commandWindows).toBe(
        `"C:\\Users\\demo\\Tools\\Crewlight\\crewlight.exe" "ingest" "codex-hook" "--hook" "${hookEventName}" "--surface" "cli"`,
      );
    }
  });

  it("generates matching POSIX --hook commands for every Codex event", () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    expect(snippets.codexHooks.available).toBe(true);
    const parsed = JSON.parse(
      snippets.codexHooks.available ? snippets.codexHooks.snippet : "",
    ) as {
      hooks: Record<string, { hooks: { command: string }[] }[]>;
    };

    for (const hookEventName of [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PermissionRequest",
      "PostToolUse",
      "Stop",
    ]) {
      expect(parsed.hooks[hookEventName]?.[0]?.hooks[0]?.command).toBe(
        `/usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest codex-hook --hook ${hookEventName} --surface cli`,
      );
    }
  });

  it("generates an explicit experimental Codex Desktop surface", () => {
    const capture = captureIo();

    expect(
      executeSetupCommand(
        ["codex-hooks", "--print", "--surface", "desktop"],
        capture.io,
        setupRuntime(),
      ),
    ).toBe(0);
    expect(capture.output[0]).toContain("--surface desktop");
    expect(capture.warnings.join("\n")).toContain(
      "only for an explicit local Codex Desktop verification",
    );
  });

  it("rejects setup surfaces outside Codex hooks", () => {
    expect(() =>
      executeSetupCommand(
        ["opencode", "--print", "--surface", "desktop"],
        captureIo().io,
        setupRuntime(),
      ),
    ).toThrow("Usage:");
    expect(() =>
      executeSetupCommand(
        ["codex-hooks", "--print", "--surface", "cloud"],
        captureIo().io,
        setupRuntime(),
      ),
    ).toThrow("Usage:");
  });

  it("prints a guarded argv-style OpenCode plugin", () => {
    const capture = captureIo();
    const snippets = createSetupSnippets(undefined, setupRuntime());

    expect(
      executeSetupCommand(["opencode", "--print"], capture.io, setupRuntime()),
    ).toBe(0);
    expect(capture.output).toEqual([snippets.openCode]);
    expect(snippets.openCode).toContain("globalThis.Bun");
    expect(snippets.openCode).toContain('typeof bun.spawn !== "function"');
    expect(snippets.openCode).toContain("bun.spawn(");
    expect(snippets.openCode).toContain('"opencode-plugin"');
    expect(snippets.openCode).toContain('"--event"');
    expect(snippets.openCode).toContain('stdout: "ignore"');
    expect(snippets.openCode).toContain('stderr: "ignore"');
    expect(snippets.openCode).toContain('typeof proc.unref === "function"');
    expect(snippets.openCode).toContain("catch {}");
    expect(snippets.openCode).not.toContain("prompt");
    expect(snippets.openCode).not.toContain("tool_input");
    expect(snippets.openCode).not.toContain("tool_output");
    expect(snippets.openCode).not.toContain("result:");
    expect(capture.warnings.join("\n")).toContain(
      ".opencode/plugins/crewlight.js",
    );
    expect(capture.warnings.join("\n")).toContain(
      "~/.config/opencode/plugins/crewlight.js",
    );
    expect(capture.warnings.join("\n")).toContain(
      "pending real local verification",
    );
  });

  it("renders a fixed minimal Antigravity dashboard probe", () => {
    expect(createAntigravityProbeCommand(undefined, setupRuntime())).toBe(
      "printf '%s\\n' '{}' | /usr/local/bin/node /workspace/Crewlight/packages/cli/dist/index.js ingest antigravity-probe --event manual.probe --surface desktop",
    );
    expect(
      createAntigravityProbeCommand(
        undefined,
        setupRuntime({
          isSea: () => true,
          execPath: "C:\\Crewlight App\\crewlight.exe",
          entryPath: undefined,
          platform: "win32",
        }),
      ),
    ).toBe(
      'echo {} | "C:\\Crewlight App\\crewlight.exe" "ingest" "antigravity-probe" "--event" "manual.probe" "--surface" "desktop"',
    );
  });

  it.each(["antigravity-probe"])(
    "keeps %s unavailable as a setup platform",
    (platform) => {
      expect(() =>
        executeSetupCommand(
          [platform, "--print"],
          captureIo().io,
          setupRuntime(),
        ),
      ).toThrow(`Unsupported setup platform: ${platform}`);
    },
  );

  it("runs the generated OpenCode plugin with sanitized argv-style input", async () => {
    const snippets = createSetupSnippets(undefined, setupRuntime());
    const calls: {
      argv: string[];
      options: { stdin: Blob; stdout: string; stderr: string };
      unrefCalled: boolean;
    }[] = [];
    const runtimeGlobal = globalThis as typeof globalThis & {
      Bun?: {
        spawn(
          argv: string[],
          options: { stdin: Blob; stdout: string; stderr: string },
        ): { unref(): void };
      };
    };
    const previousBun = runtimeGlobal.Bun;
    runtimeGlobal.Bun = {
      spawn: (argv, options) => {
        const call = { argv, options, unrefCalled: false };
        calls.push(call);
        return {
          unref: () => {
            call.unrefCalled = true;
          },
        };
      },
    };

    try {
      const encoded = Buffer.from(snippets.openCode).toString("base64");
      const pluginModule = (await import(
        `data:text/javascript;base64,${encoded}`
      )) as {
        CrewlightPlugin(input: { directory: string }): Promise<{
          event(input: { event: unknown }): Promise<void>;
          "tool.execute.before"(input: unknown): Promise<void>;
        }>;
      };
      const plugin = await pluginModule.CrewlightPlugin({
        directory: "/safe/project",
      });

      await plugin.event({
        event: {
          type: "session.status",
          properties: {
            sessionID: "safe-session",
            status: { type: "busy", message: "secret status message" },
            prompt: "secret prompt",
            args: { command: "secret command" },
            result: "secret result",
          },
        },
      });
      await plugin["tool.execute.before"]({
        sessionID: "safe-session",
        args: { command: "secret command" },
      });

      expect(calls).toHaveLength(2);
      expect(calls[0]?.argv).toEqual([
        "/usr/local/bin/node",
        "/workspace/Crewlight/packages/cli/dist/index.js",
        "ingest",
        "opencode-plugin",
        "--event",
        "session.status",
      ]);
      expect(calls[0]?.options).toMatchObject({
        stdout: "ignore",
        stderr: "ignore",
      });
      expect(calls.every((call) => call.unrefCalled)).toBe(true);
      const payload = await calls[0]?.options.stdin.text();
      expect(payload).toContain('"sessionID":"safe-session"');
      expect(payload).toContain('"type":"busy"');
      expect(payload).toContain('"cwd":"/safe/project"');
      expect(payload).not.toContain("secret");
    } finally {
      runtimeGlobal.Bun = previousBun;
    }
  });

  it.each(["%", "!", "&", "(", ")", "^", "<", ">"])(
    "marks Windows Codex hooks unavailable for path character %j",
    (character) => {
      const snippets = createSetupSnippets(
        undefined,
        setupRuntime({
          isSea: () => true,
          execPath: `C:\\Users\\demo\\Crew${character}light\\crewlight.exe`,
          entryPath: undefined,
          platform: "win32",
        }),
      );

      expect(snippets.codexHooks).toEqual({
        available: false,
        reason: expect.objectContaining({
          code: "windows-codex-hooks-unsafe-command",
          message: expect.stringContaining("cannot be represented safely"),
          action: expect.stringContaining("Copy the generated setup snippet"),
        }),
      });
      expect(snippets.codex).toContain('"ingest", "codex"');
    },
  );

  it("checks every Windows source-mode executable path token", () => {
    const snippets = createSetupSnippets(
      undefined,
      setupRuntime({
        execPath: "C:\\Tools\\nodejs\\node.exe",
        entryPath: "C:\\Crewlight%App\\packages\\cli\\dist\\index.js",
        platform: "win32",
      }),
    );

    expect(snippets.codexHooks).toEqual({
      available: false,
      reason: expect.objectContaining({
        code: "windows-codex-hooks-unsafe-command",
      }),
    });
  });

  it("fails closed when printing unavailable Windows Codex hooks", () => {
    const capture = captureIo();
    const runtime = setupRuntime({
      isSea: () => true,
      execPath: "C:\\Crewlight%App\\crewlight.exe",
      entryPath: undefined,
      platform: "win32",
    });

    expect(
      executeSetupCommand(["codex-hooks", "--print"], capture.io, runtime),
    ).toBe(1);
    expect(capture.output).toEqual([]);
    expect(capture.warnings.join("\n")).toContain("setup unavailable");
    expect(capture.warnings.join("\n")).toContain(
      "Copy the generated setup snippet",
    );
    expect(capture.warnings.join("\n")).not.toContain(
      "C:\\Crewlight App\\crewlight.exe",
    );

    const codexCapture = captureIo();
    expect(
      executeSetupCommand(["codex", "--print"], codexCapture.io, runtime),
    ).toBe(0);
    expect(codexCapture.output).toEqual([
      'notify = ["C:\\\\Crewlight%App\\\\crewlight.exe", "ingest", "codex"]',
    ]);

    const claudeCapture = captureIo();
    expect(
      executeSetupCommand(
        ["claude-code", "--print"],
        claudeCapture.io,
        runtime,
      ),
    ).toBe(0);
    const claudeSetup = JSON.parse(claudeCapture.output[0] ?? "{}") as {
      hooks?: {
        Stop?: { hooks?: { command?: string }[] }[];
      };
    };
    expect(claudeSetup.hooks?.Stop?.[0]?.hooks?.[0]?.command).toBe(
      '"C:\\Crewlight%App\\crewlight.exe" "ingest" "claude-code"',
    );
  });

  it("quotes POSIX shell tokens without depending on cwd", () => {
    expect(
      renderHookCommand(
        ["/opt/Crewlight App/crewlight", "ingest", "codex-hook"],
        "linux",
      ),
    ).toBe("'/opt/Crewlight App/crewlight' ingest codex-hook");
  });
});

describe("adapter documentation boundaries", () => {
  it("documents OpenCode placement without claiming verified support", () => {
    const content = readFileSync(
      new URL("../../../docs/opencode.md", import.meta.url),
      "utf8",
    );

    expect(content).toContain(".opencode/plugins/crewlight.js");
    expect(content).toContain("~/.config/opencode/plugins/crewlight.js");
    expect(content).toMatch(/pending real\s+local verification/u);
    expect(content).toContain("OpenCode Desktop");
    expect(content).toContain("`experimental`");
  });

  it("marks Codex Desktop experimental and Antigravity research-only", () => {
    const codexDesktop = readFileSync(
      new URL("../../../docs/codex-desktop.md", import.meta.url),
      "utf8",
    );
    const antigravity = readFileSync(
      new URL("../../../docs/antigravity.md", import.meta.url),
      "utf8",
    );

    expect(codexDesktop).toContain("`experimental`");
    expect(codexDesktop).toContain("--surface desktop");
    expect(antigravity).toContain("`research-only`");
    expect(antigravity).toMatch(/has not\s+verified/u);
    expect(antigravity).not.toContain("supported integration");
  });

  it("documents Cursor as a manual experimental bridge", () => {
    const cursor = readFileSync(
      new URL("../../../docs/cursor.md", import.meta.url),
      "utf8",
    );

    expect(cursor).toContain("crewlight setup cursor --print");
    expect(cursor).toContain("crewlight ingest cursor --event running");
    expect(cursor).toContain("browser dashboard");
    expect(cursor).toMatch(/Electron\s+companion/u);
    expect(cursor).toMatch(/manual,\s+experimental/u);
    expect(cursor).toContain("does not automatically inspect Cursor");
    expect(cursor).not.toContain("stable public lifecycle hook is available");
  });
});
