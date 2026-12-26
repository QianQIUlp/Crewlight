import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentEventInput } from "@crewlight/core";
import type { NotificationRequest } from "@crewlight/notifier";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearSessionRecovery,
  CrewlightService,
  EventSpool,
  SessionRecovery,
  startDaemon,
  type ListeningAddress,
} from "../src/index.js";

const PORT = 3768;
const LISTENING = { address: "127.0.0.1", port: PORT };
let directory: string;
const warnings: string[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crewlight-recovery-"));
  warnings.length = 0;
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const file = () => join(directory, `sessions-${PORT}.json`);

function createService(notified: NotificationRequest[] = []) {
  return new CrewlightService({
    notifier: { notify: (request) => void notified.push(request) },
    recovery: new SessionRecovery({
      directory,
      // These tests read what was saved, also on a machine with a slow disk.
      saveWaitMs: 10_000,
      warn: (message) => warnings.push(message),
    }),
  });
}

/** A service after its daemon began to listen. */
async function startService(notified?: NotificationRequest[]) {
  const service = createService(notified);
  await service.restore(LISTENING);
  return service;
}

function permission(sessionId: string): AgentEventInput {
  return {
    source: "claude-code",
    surface: "cli",
    sessionId,
    projectPath: "/workspace/project",
    status: "waiting_permission",
    title: "PermissionRequest",
    activity: { kind: "permission_requested", toolName: "Bash" },
  };
}

describe("daemon session recovery", () => {
  it("has an event on disk once its ingest resolves", async () => {
    const first = await startService();
    await first.ingest(permission("blocked"));

    // No close(): the first daemon is gone without a shutdown.
    const notified: NotificationRequest[] = [];
    const second = await startService(notified);
    expect(second.listSessions()).toMatchObject([
      { sessionId: "blocked", status: "waiting_permission", recovered: true },
    ]);
    expect(notified).toEqual([]);
  });

  it("forgets a session as soon as it finishes", async () => {
    const first = await startService();
    await first.ingest(permission("done"));
    await first.ingest({
      ...permission("done"),
      status: "completed",
      activity: { kind: "turn_settled" },
    });

    const second = await startService();
    expect(second.listSessions()).toEqual([]);
    expect(await readFile(file(), "utf8")).not.toContain("workspace");
  });

  it("creates no file for sessions that are not unfinished", async () => {
    const service = await startService();
    await service.ingest({
      ...permission("idle"),
      status: "idle",
      activity: { kind: "all_settled" },
    });
    await service.ingest({
      source: "codex",
      surface: "cli",
      sessionId: "notify",
      status: "completed",
    });
    await service.close();
    expect(await readdir(directory)).toEqual([`spool-${PORT}`]);
  });

  it("forgets a session that has been silent for a day", async () => {
    const daysAgo = (days: number) => Date.now() - days * 86_400_000;
    const first = await startService();
    await first.ingest({ ...permission("old"), timestamp: daysAgo(1.01) });
    await first.ingest({ ...permission("recent"), timestamp: daysAgo(0.99) });
    expect((await startService()).listSessions()).toMatchObject([
      { sessionId: "recent" },
    ]);
  });

  it("keeps apart daemons that share a port on different addresses", async () => {
    const other = createService();
    await other.restore({ address: "::1", port: PORT });
    await other.ingest(permission("ipv6"));
    const service = await startService();
    expect(service.listSessions()).toEqual([]);
    await service.ingest(permission("ipv4"));

    await clearSessionRecovery({ directory }, LISTENING);
    const restarted = createService();
    await restarted.restore({ address: "::1", port: PORT });
    expect(restarted.listSessions()).toMatchObject([{ sessionId: "ipv6" }]);
  });

  it.each([
    "",
    "{",
    "[]",
    "null",
    JSON.stringify({ version: 2, sessions: [{}] }),
    JSON.stringify({ version: 1, sessions: "none" }),
    JSON.stringify({ version: 1, sessions: [{ session: {} }] }),
  ])("starts empty from an unusable document %j", async (contents) => {
    await writeFile(file(), contents);
    const service = await startService();
    expect(service.listSessions()).toEqual([]);
    await service.ingest(permission("next"));
    expect(service.listSessions()).toHaveLength(1);
  });

  it("does not hold an ingest for a disk that never answers", async () => {
    const service = new CrewlightService({
      notifier: { notify: () => undefined },
      recovery: new SessionRecovery({ directory }, () => ({
        load: () => Promise.resolve(undefined),
        save: () => new Promise(() => undefined),
        close: () => Promise.resolve(),
      })),
    });
    await service.restore(LISTENING);
    const result = await service.ingest(permission("stuck"));
    expect(result.applied).toBe(true);
  });

  it("answers the first request only after it restored the sessions", async () => {
    // Read only once it listens: until then its predecessor may still save.
    let finishLoading: (document: unknown) => void = () => undefined;
    let listeningOn: ListeningAddress | undefined;
    const saved = await startService();
    await saved.ingest(permission("blocked"));
    const document: unknown = JSON.parse(await readFile(file(), "utf8"));

    const starting = startDaemon(
      { host: "127.0.0.1", port: 0 },
      new CrewlightService({
        notifier: { notify: () => undefined },
        recovery: new SessionRecovery({ directory }, (listening) => {
          listeningOn = listening;
          return {
            load: () => new Promise((resolve) => (finishLoading = resolve)),
            save: () => Promise.resolve(),
            close: () => Promise.resolve(),
          };
        }),
      }),
      {
        dashboard: {
          notifier: "none",
          taskTitleMode: "off",
          setup: {} as never,
          doctor: () => Promise.resolve({ ok: true, checks: [] }),
        },
      },
    );
    await vi.waitFor(() => expect(listeningOn).toBeDefined());
    let answered = false;
    const request = fetch(
      `http://127.0.0.1:${listeningOn!.port}/dashboard/api`,
    ).then((response) => {
      answered = true;
      return response.json();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answered).toBe(false);

    finishLoading(document);
    const daemon = await starting;
    try {
      expect(await request).toMatchObject({
        sessions: [
          {
            priority: "needs_action",
            actionKind: "permission",
            activityLabel: "Restored after restart",
          },
        ],
      });
    } finally {
      await daemon.close();
    }
  });

  it("reads nothing for a daemon that cannot bind its port", async () => {
    const owner = await startDaemon(
      { host: "127.0.0.1", port: 0 },
      new CrewlightService({ notifier: { notify: () => undefined } }),
    );
    const createFile = vi.fn();
    await expect(
      startDaemon(
        { host: "127.0.0.1", port: owner.port },
        new CrewlightService({
          recovery: new SessionRecovery({ directory }, createFile),
        }),
      ),
    ).rejects.toThrow("EADDRINUSE");
    expect(createFile).not.toHaveBeenCalled();
    await owner.close();
  });

  it("is done with the saved state before it frees the port", async () => {
    const steps: string[] = [];
    let finishSaving: () => void = () => undefined;
    const daemon = await startDaemon(
      { host: "127.0.0.1", port: 0 },
      new CrewlightService({
        notifier: { notify: () => undefined },
        recovery: new SessionRecovery({ directory }, () => ({
          load: () => Promise.resolve(undefined),
          save: () => (steps.push("save"), Promise.resolve()),
          close: () => new Promise((resolve) => (finishSaving = resolve)),
        })),
      }),
    );
    daemon.server.once("close", () => steps.push("port freed"));
    const post = () =>
      fetch(`${daemon.url}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(permission("late")),
      });
    expect((await post()).status).toBe(202);

    const closing = daemon.close();
    // No answer, rather than one that claims the event was handled.
    await expect(post()).rejects.toThrow("fetch failed");
    steps.push("saved");
    finishSaving();
    await closing;
    expect(steps).toEqual(["save", "saved", "port freed"]);
  });

  it("stops although a client holds a connection open", async () => {
    const daemon = await startDaemon(
      { host: "127.0.0.1", port: 0 },
      createService(),
    );
    // Not the client's "connect", which can precede this: closing the listener
    // resets a connection it has not accepted, whatever the daemon does.
    const accepted = once(daemon.server, "connection");
    const silent = connect(daemon.port, "127.0.0.1");
    await accepted;
    const dropped = once(silent, "close");
    await daemon.close();
    await dropped;
  });

  it("deletes everything of its own address and nothing else", async () => {
    const service = await startService();
    await service.ingest(permission("blocked"));
    // Left by a daemon that was killed while it saved.
    await writeFile(`${file()}.${randomUUID()}.tmp`, "partial");
    await writeFile(join(directory, "sessions-4000.json"), "other");
    await clearSessionRecovery({ directory }, LISTENING);
    await clearSessionRecovery({ directory }, LISTENING);
    expect(await readdir(directory)).toEqual(["sessions-4000.json"]);
  });
});

describe("events saved while the daemon was away", () => {
  const spoolPath = () => join(directory, `spool-${PORT}`);
  let clock: number;
  let nextId: number;

  beforeEach(async () => {
    clock = Date.now() - 60_000;
    nextId = 0;
    await new EventSpool({ directory: spoolPath() }).open();
  });

  async function save(event: AgentEventInput): Promise<void> {
    clock += 1;
    nextId += 1;
    const saved = { id: `saved-${nextId}`, timestamp: clock, ...event };
    expect(
      await new EventSpool({ directory: spoolPath() }).enqueue(saved),
    ).toBe(true);
  }

  const tool = (
    kind: "tool_started" | "tool_finished",
    callId: string,
    toolName: string,
    scopeId?: string,
  ): AgentEventInput => ({
    ...permission("blocked"),
    status: kind === "tool_started" ? "using_tool" : "running",
    title: kind === "tool_started" ? "PreToolUse" : "PostToolUse",
    activity: { kind, callId, toolName, ...(scopeId ? { scopeId } : {}) },
  });
  const stop: AgentEventInput = {
    ...permission("blocked"),
    status: "completed",
    title: "Stop",
    activity: { kind: "turn_settled" },
  };
  const subagentPrompt: AgentEventInput = {
    ...permission("blocked"),
    activity: {
      kind: "permission_requested",
      toolName: "Bash",
      scopeId: "agent-1",
    },
  };

  async function replay() {
    const notified: NotificationRequest[] = [];
    const service = await startService(notified);
    await service.close();
    return {
      sessions: service.listSessions(),
      notified: notified.map(({ kind, event }) => [kind, event.title]),
    };
  }

  it("applies them and notifies once about where a session ended up", async () => {
    await save(tool("tool_started", "read", "Read"));
    await save(tool("tool_started", "bash", "Bash"));
    await save(permission("blocked"));
    await save(tool("tool_finished", "read", "Read"));

    const { notified, sessions } = await replay();
    expect(sessions).toMatchObject([
      { status: "waiting_permission", lastEventAt: clock },
    ]);
    expect(notified).toEqual([["permission", "PermissionRequest"]]);
    expect(await readdir(spoolPath())).toEqual([]);
  });

  it("clears a restored prompt that was answered meanwhile, silently", async () => {
    const before = await startService();
    await before.ingest(tool("tool_started", "bash", "Bash"));
    await before.ingest(permission("blocked"));
    clock = Date.now();
    await save(tool("tool_finished", "bash", "Bash"));

    const { notified, sessions } = await replay();
    expect(sessions).toMatchObject([{ status: "running" }]);
    expect(notified).toEqual([]);
  });

  it.each([
    [
      "a prompt answered before the turn ended",
      [permission("blocked"), tool("tool_finished", "b", "Bash"), stop],
      [["ready", "Stop"]],
    ],
    [
      "a turn that ended while a subagent still asks",
      [subagentPrompt, stop],
      [["permission", "PermissionRequest"]],
    ],
    [
      "a turn that ended before the subagent was answered",
      [
        tool("tool_started", "s", "Bash", "agent-1"),
        subagentPrompt,
        stop,
        tool("tool_finished", "s", "Bash", "agent-1"),
      ],
      [["ready", "Stop"]],
    ],
    [
      "a turn that ended and was followed by another",
      [stop, { ...stop, status: "running", title: "UserPromptSubmit" }],
      [],
    ],
  ] as [string, AgentEventInput[], string[][]][])(
    "summarises %s",
    async (_name, events, expected) => {
      for (const event of events) {
        await save(event);
      }
      expect((await replay()).notified).toEqual(expected);
    },
  );

  it("still announces a turn that ended under a prompt known before", async () => {
    const before = await startService();
    await before.ingest(tool("tool_started", "s", "Bash", "agent-1"));
    await before.ingest(subagentPrompt);
    clock = Date.now();
    await save(stop);
    await save(tool("tool_finished", "other", "Read", "agent-2"));

    const { notified, sessions } = await replay();
    expect(sessions).toMatchObject([{ status: "waiting_permission" }]);
    expect(notified).toEqual([["ready", "Stop"]]);
  });

  it("does not announce a turn that ended too long ago to be listed", async () => {
    clock = Date.now() - 60 * 60_000;
    await save(stop);
    expect((await replay()).notified).toEqual([]);
  });

  it("has replayed events on disk before it deletes them", async () => {
    await save(permission("blocked"));
    // No close(): the daemon that replayed the event is gone.
    await startService();
    expect((await startService()).listSessions()).toMatchObject([
      { status: "waiting_permission", recovered: true },
    ]);
  });

  it("ignores an event it had applied although the client gave up", async () => {
    // The client waits a second, so it saved this event as well.
    const timedOut = {
      ...permission("blocked"),
      id: "timed-out",
      timestamp: Date.now() - 1_000,
    };
    const first = await startService();
    await first.ingest(timedOut);
    await first.ingest(stop);
    await save(timedOut);

    // Neither the session nor its events are otherwise known after a restart.
    const { notified, sessions } = await replay();
    expect(sessions).toEqual([]);
    expect(notified).toEqual([]);
    expect(await readdir(spoolPath())).toEqual([]);
  });

  it("announces a finished turn once although its client gave up", async () => {
    const timedOut = {
      ...stop,
      id: "timed-out",
      timestamp: Date.now() - 1_000,
    };
    const notified: NotificationRequest[] = [];
    // The session is finished before and after, so only the event itself is
    // worth saving. No close(): the daemon that applied it is gone.
    await (await startService(notified)).ingest(timedOut);
    expect(notified).toHaveLength(1);
    await save(timedOut);

    expect((await replay()).notified).toEqual([]);
  });

  it("remembers a bounded number of such events, the newest ones", async () => {
    const service = await startService();
    const timestamp = Date.now() - 1_000;
    await Promise.all(
      Array.from({ length: 600 }, (_, index) =>
        service.ingest({ ...stop, id: `late-${index}`, timestamp }),
      ),
    );
    const { appliedIds } = JSON.parse(await readFile(file(), "utf8"));
    expect(appliedIds).toHaveLength(512);
    expect(appliedIds.at(-1)).toBe("late-599");
  });

  it("checks for events of clients that gave up while it runs", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const service = await startService();
      await save(permission("blocked"));
      expect(service.listSessions()).toEqual([]);
      vi.advanceTimersByTime(5_000);
      await vi.waitFor(() => expect(service.listSessions()).toHaveLength(1));

      await service.close();
      await save(permission("next"));
      vi.advanceTimersByTime(60_000);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await readdir(spoolPath())).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes them when recovery is turned off", async () => {
    await save(permission("blocked"));
    await clearSessionRecovery({ directory }, LISTENING);
    expect(await readdir(directory)).toEqual([]);
  });
});
