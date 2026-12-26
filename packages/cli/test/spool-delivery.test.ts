import { createServer, type RequestListener, type Server } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentEventInput } from "@crewlight/core";
import {
  CrewlightService,
  EventSpool,
  spoolDirectoryName,
  type SpooledEvent,
} from "@crewlight/daemon";
import { NoopNotifier } from "@crewlight/notifier";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { main } from "../src/app.js";
import { executeIngestCommand } from "../src/commands/ingest.js";
import type { CommandIo } from "../src/commands/types.js";
import { DaemonClient } from "../src/daemon-client.js";
import { resolveHookSpool } from "../src/spool-delivery.js";

const PERMISSION_REQUEST = JSON.stringify({
  session_id: "claude-session",
  cwd: "/work/demo",
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  prompt: "PRIVATE prompt",
  tool_input: { command: "PRIVATE command" },
});

let stateDirectory: string;
let server: Server | undefined;

beforeEach(async () => {
  stateDirectory = await mkdtemp(join(tmpdir(), "crewlight-delivery-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => {
    if (server) {
      server.close(() => resolve());
    } else {
      resolve();
    }
  });
  server = undefined;
  await rm(stateDirectory, { recursive: true, force: true });
});

async function listen(handler: RequestListener): Promise<number> {
  server = createServer(handler);
  await new Promise<void>((resolve) => {
    server!.listen(0, "127.0.0.1", resolve);
  });
  return (server.address() as { port: number }).port;
}

async function closedPort(): Promise<number> {
  const port = await listen(() => undefined);
  await new Promise((resolve) => server!.close(resolve));
  server = undefined;
  return port;
}

function environment(port: number): NodeJS.ProcessEnv {
  return {
    CREWLIGHT_PORT: String(port),
    CREWLIGHT_STATE_DIR: stateDirectory,
  };
}

function spoolPath(port: number, address = "127.0.0.1"): string {
  return join(stateDirectory, spoolDirectoryName({ address, port }));
}

function captureIo() {
  const output: string[] = [];
  const warnings: string[] = [];
  const io: CommandIo = {
    write: (message) => output.push(message),
    warn: (message) => warnings.push(message),
  };
  return { io, output, warnings };
}

async function ingest(port: number, args: string[], stdin: string) {
  const capture = captureIo();
  const env = environment(port);
  const code = await executeIngestCommand(
    args,
    new DaemonClient({ env }),
    capture.io,
    async () => stdin,
    { spool: resolveHookSpool(env) },
  );
  return { code, output: capture.output, warnings: capture.warnings };
}

async function openSpool(port: number): Promise<EventSpool> {
  const spool = new EventSpool({ directory: spoolPath(port) });
  await spool.open();
  return spool;
}

async function drained(spool: EventSpool): Promise<SpooledEvent[]> {
  const events: SpooledEvent[] = [];
  await spool.drain(async (saved) => {
    events.push(...saved);
  });
  return events;
}

describe("offline hook delivery", () => {
  it("saves an event for replay when the daemon is down", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);
    const startedAt = Date.now();

    const result = await ingest(port, ["claude-code"], PERMISSION_REQUEST);

    expect(result).toEqual({
      code: 0,
      output: [],
      warnings: [
        "Crewlight ingest warning: the daemon did not respond, so the event was saved locally and will be replayed when the daemon runs.",
      ],
    });
    const [name] = await readdir(spoolPath(port));
    const contents = await readFile(join(spoolPath(port), name!), "utf8");
    expect(contents).not.toContain("PRIVATE");

    const service = new CrewlightService({ notifier: new NoopNotifier() });
    const [saved] = await drained(spool);
    expect(saved!.timestamp).toBeGreaterThanOrEqual(startedAt);
    expect(saved!.timestamp).toBeLessThanOrEqual(Date.now());
    await service.ingest(saved!);
    expect(service.listSessions()).toMatchObject([
      { sessionId: "claude-session", status: "waiting_permission" },
    ]);
  });

  it("creates nothing and reports the loss when no daemon opted in", async () => {
    const port = await closedPort();

    const { code, warnings } = await ingest(
      port,
      ["claude-code"],
      PERMISSION_REQUEST,
    );

    expect(code).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("so it was not recorded");
    expect(await readdir(stateDirectory)).toEqual([]);
  });

  it.each([
    [["codex-hook"], { hook_event_name: "PermissionRequest", session_id: "s" }],
    [
      ["opencode-plugin"],
      { event: { type: "permission.asked" }, directory: "/work/demo" },
    ],
    [["antigravity-probe"], { event: { type: "probe" }, sessionId: "s" }],
  ])("saves silently for %s", async (args, payload) => {
    const port = await closedPort();
    const spool = await openSpool(port);

    await expect(ingest(port, args, JSON.stringify(payload))).resolves.toEqual({
      code: 0,
      output: [],
      warnings: [],
    });
    expect(await drained(spool)).toHaveLength(1);
  });

  it("does not save an event that no session could be matched to", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);
    const { warnings } = await ingest(
      port,
      ["claude-code"],
      JSON.stringify({ hook_event_name: "PermissionRequest" }),
    );
    expect(warnings[0]).toContain("so it was not recorded");
    expect(await drained(spool)).toEqual([]);
  });

  it.each([
    ["400", 400, JSON.stringify({ error: "Invalid event" })],
    ["500", 500, JSON.stringify({ error: "Internal server error" })],
    ["invalid", 200, "not-json"],
  ])(
    "does not save an event after a %s response",
    async (_name, status, body) => {
      const port = await listen((request, response) => {
        request.resume();
        response.writeHead(status, { "content-type": "application/json" });
        response.end(body);
      });
      await openSpool(port);

      const { code, warnings } = await ingest(
        port,
        ["claude-code"],
        PERMISSION_REQUEST,
      );

      expect(code).toBe(0);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("so it was not recorded");
      expect(await readdir(spoolPath(port))).toEqual([]);
    },
  );

  it("lets the daemon recognise a timed-out event it had already applied", async () => {
    const service = new CrewlightService({ notifier: new NoopNotifier() });
    const live: AgentEventInput[] = [];
    // Applies the event but never answers.
    const port = await listen(async (request) => {
      let body = "";
      for await (const chunk of request) {
        body += String(chunk);
      }
      live.push(JSON.parse(body) as AgentEventInput);
      await service.ingest(live[0]!);
    });
    const spool = await openSpool(port);

    await ingest(port, ["claude-code"], PERMISSION_REQUEST);

    expect(live).toEqual([
      {
        id: expect.any(String),
        timestamp: expect.any(Number),
        source: "claude-code",
        surface: "cli",
        status: "waiting_permission",
        title: "PermissionRequest",
        sessionId: "claude-session",
        projectPath: "/work/demo",
        activity: expect.objectContaining({ kind: "permission_requested" }),
      },
    ]);
    const [saved] = await drained(spool);
    expect(saved).toMatchObject({
      id: live[0]!.id,
      timestamp: live[0]!.timestamp,
    });
    expect(service.listSessions()).toHaveLength(1);
    await expect(service.ingest(saved!)).resolves.toMatchObject({
      applied: false,
    });
  });

  it("gives each event its own id", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);
    await ingest(port, ["claude-code"], PERMISSION_REQUEST);
    await ingest(port, ["claude-code"], PERMISSION_REQUEST);

    const ids = (await drained(spool)).map(({ id }) => id);
    expect(new Set(ids).size).toBe(2);
  });

  it("keeps a platform id and timestamp but not display text", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);
    const timestamp = Date.now() - 60_000;

    await ingest(
      port,
      [
        ...["cursor", "--event", "permission"],
        ...["--timestamp", String(timestamp)],
        ...["--session", "cursor-session"],
        ...["--title", "PRIVATE title"],
        ...["--message", "PRIVATE message"],
      ],
      "",
    );
    await ingest(
      port,
      ["codex"],
      JSON.stringify({
        type: "agent-turn-complete",
        "thread-id": "thread",
        "turn-id": "turn",
      }),
    );

    const saved = await drained(spool);
    expect(JSON.stringify(saved)).not.toContain("PRIVATE");
    expect(saved).toMatchObject([
      { source: "cursor", timestamp },
      { source: "codex", id: expect.stringMatching(/^stable:codex-turn:/u) },
    ]);
  });
});

describe("hook spool location", () => {
  const event: SpooledEvent = {
    id: "a",
    timestamp: Date.now(),
    source: "custom",
    surface: "manual",
    status: "running",
  };

  it("uses the state directory and port of the client's environment", async () => {
    await mkdir(spoolPath(4_100));
    await mkdir(spoolPath(4_100, "::1"));
    await mkdir(spoolPath(3_768));

    await resolveHookSpool(environment(4_100))?.enqueue(event);
    expect(await readdir(spoolPath(4_100))).toHaveLength(1);
    expect(await readdir(spoolPath(3_768))).toEqual([]);

    await resolveHookSpool({ CREWLIGHT_STATE_DIR: stateDirectory })?.enqueue(
      event,
    );
    expect(await readdir(spoolPath(3_768))).toHaveLength(1);

    for (const [host, address] of [
      ["localhost", "127.0.0.1"],
      ["::1", "::1"],
    ] as const) {
      const before = (await readdir(spoolPath(4_100, address))).length;
      await resolveHookSpool({
        ...environment(4_100),
        CREWLIGHT_HOST: host,
      })?.enqueue(event);
      expect(await readdir(spoolPath(4_100, address))).toHaveLength(before + 1);
    }
  });

  it.each([
    ["an invalid port", { CREWLIGHT_PORT: "none" }],
    ["an empty port", { CREWLIGHT_PORT: "" }],
    ["a relative state directory", { CREWLIGHT_STATE_DIR: "state" }],
    ["a daemon on another machine", { CREWLIGHT_HOST: "192.0.2.1" }],
  ])("does not spool with %s", (_name, override) => {
    expect(
      resolveHookSpool({ ...environment(4_100), ...override }),
    ).toBeUndefined();
  });
});

describe("crewlight commands and the spool", () => {
  async function runMain(port: number, args: string[]) {
    for (const [name, value] of Object.entries(environment(port))) {
      vi.stubEnv(name, value);
    }
    vi.stubEnv("CREWLIGHT_HOST", undefined);
    const capture = captureIo();
    const code = await main(args, capture.io);
    return { code, warnings: capture.warnings };
  }

  it("saves hook events through the real entry point", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);

    const { code, warnings } = await runMain(port, [
      "ingest",
      "codex",
      JSON.stringify({ type: "agent-turn-complete", "thread-id": "thread" }),
    ]);

    expect(code).toBe(0);
    expect(warnings.join("\n")).toContain("saved locally");
    expect(await drained(spool)).toHaveLength(1);
  });

  it.each([
    ["emit", "--source", "custom", "--surface", "manual", "--status", "idle"],
    ["demo", "multi-agent"],
  ])("does not save events from %s", async (...args) => {
    const port = await closedPort();
    await openSpool(port);

    await runMain(port, args);

    expect(await readdir(spoolPath(port))).toEqual([]);
  });

  it("saves how a wrapped command ended, with the time of each event", async () => {
    const port = await closedPort();
    const spool = await openSpool(port);

    const { code } = await runMain(port, [
      ...["run", "--", process.execPath, "-e", "setTimeout(() => {}, 50)"],
    ]);

    expect(code).toBe(0);
    const [started, ended] = await drained(spool);
    expect([started!.status, ended!.status]).toEqual(["running", "completed"]);
    expect(ended!.sessionId).toBe(started!.sessionId);
    expect(ended!.timestamp - started!.timestamp).toBeGreaterThanOrEqual(50);
  });
});
