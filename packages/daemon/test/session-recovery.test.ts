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
    expect(await readdir(directory)).toEqual([]);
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
