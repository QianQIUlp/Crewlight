import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentEventInput, AgentSession } from "@crewlight/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const children = new Set<ChildProcess>();
let directory: string;
let port: number;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crewlight-crash-"));
  stateDirectory = directory;
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  ({ port } = server.address() as { port: number });
  server.close();
  await once(server, "close");
});

afterEach(async () => {
  await Promise.all([...children].map(kill));
  await rm(directory, { recursive: true, force: true });
});

let stateDirectory: string;

async function startDaemon(...args: string[]): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    [CLI, "daemon", "--notifier", "none", "--port", String(port), ...args],
    {
      env: { ...process.env, CREWLIGHT_STATE_DIR: stateDirectory },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  children.add(child);
  let output = "";
  child.stderr!.on("data", (chunk) => (output += String(chunk)));
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on("data", (chunk) => {
      output += String(chunk);
      if (output.includes("listening at")) {
        resolve();
      }
    });
    child.once("exit", () => reject(new Error(`daemon exited: ${output}`)));
  });
  return child;
}

async function kill(child: ChildProcess): Promise<void> {
  children.delete(child);
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
}

async function emit(event: Partial<AgentEventInput>): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "claude-code", surface: "cli", ...event }),
    });
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}

/** The daemon answers after 250 ms even if a slow disk has not saved yet. */
async function emitAndTime(event: Partial<AgentEventInput>) {
  const startedAt = performance.now();
  const answered = await emit(event);
  return { answered, saved: answered && performance.now() - startedAt < 200 };
}

async function sessions(): Promise<AgentSession[]> {
  const response = await fetch(`http://127.0.0.1:${port}/sessions`);
  return ((await response.json()) as { sessions: AgentSession[] }).sessions;
}

describe("a daemon killed without warning", () => {
  it("loses no event it acknowledged", async () => {
    for (let round = 0; round < 4; round += 1) {
      const daemon = await startDaemon();
      const waiting = new Set<string>();
      const finished = new Set<string>();
      const agents = Array.from({ length: 12 }, async (_, agent) => {
        for (let turn = 0; ; turn += 1) {
          const sessionId = `${round}-${agent}-${turn}`;
          const asked = await emitAndTime({
            sessionId,
            status: "waiting_permission",
            activity: { kind: "permission_requested", toolName: "Bash" },
          });
          if (!asked.answered) {
            return;
          }
          if (asked.saved) {
            waiting.add(sessionId);
          }
          if (turn % 2 === 0) {
            const completed = await emitAndTime({
              sessionId,
              status: "completed",
              activity: { kind: "turn_settled" },
            });
            waiting.delete(sessionId);
            if (!completed.answered) {
              // Unacknowledged: either outcome is allowed.
              return;
            }
            if (completed.saved) {
              finished.add(sessionId);
            }
          }
        }
      });
      // Progress, not time: a loaded machine may acknowledge nothing for long.
      while (waiting.size < 10 + round * 15) {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      await kill(daemon);
      await Promise.all(agents);

      const restarted = await startDaemon();
      const restored = new Map(
        (await sessions()).map((session) => [session.sessionId, session]),
      );
      for (const sessionId of waiting) {
        expect(restored.get(sessionId)?.status, sessionId).toBe(
          "waiting_permission",
        );
      }
      for (const sessionId of finished) {
        expect(restored.has(sessionId), sessionId).toBe(false);
      }
      await kill(restarted);
      await rm(directory, { recursive: true, force: true });
    }
  }, 60_000);

  it("catches up with hooks that ran while it was down", async () => {
    const hook = async (payload: Record<string, unknown>) => {
      const child = spawn(process.execPath, [CLI, "ingest", "claude-code"], {
        env: {
          ...process.env,
          CREWLIGHT_PORT: String(port),
          CREWLIGHT_STATE_DIR: directory,
        },
        stdio: ["pipe", "ignore", "ignore"],
      });
      children.add(child);
      child.stdin!.end(
        JSON.stringify({ cwd: "/workspace/project", ...payload }),
      );
      const [code] = (await once(child, "exit")) as [number | null];
      children.delete(child);
      expect(code).toBe(0);
    };
    const call = (session_id: string, tool_name: string, id: string) => ({
      session_id,
      tool_name,
      tool_use_id: id,
    });

    const daemon = await startDaemon();
    const answered = call("answered", "Bash", "toolu_1");
    await hook({ hook_event_name: "PreToolUse", ...answered });
    await hook({ hook_event_name: "PermissionRequest", ...answered });
    await kill(daemon);

    await hook({ hook_event_name: "PostToolUse", ...answered });
    const read = call("blocked", "Read", "toolu_2");
    const bash = call("blocked", "Bash", "toolu_3");
    await hook({ hook_event_name: "PreToolUse", ...read });
    await hook({ hook_event_name: "PreToolUse", ...bash });
    await hook({ hook_event_name: "PermissionRequest", ...bash });
    await hook({ hook_event_name: "PostToolUse", ...read });

    const restarted = await startDaemon();
    const status = new Map(
      (await sessions()).map((session) => [session.sessionId, session.status]),
    );
    expect(status).toEqual(
      new Map([
        ["answered", "running"],
        ["blocked", "waiting_permission"],
      ]),
    );
    await kill(restarted);
  }, 30_000);

  it("neither saves nor keeps state with recovery off", async () => {
    const event = {
      sessionId: "blocked",
      status: "waiting_permission",
    } as const;
    const recording = await startDaemon();
    expect(await emit(event)).toBe(true);
    await vi.waitFor(() => access(join(directory, `sessions-${port}.json`)));
    await kill(recording);

    const daemon = await startDaemon("--recovery", "off");
    expect(await sessions()).toEqual([]);
    expect(await emit(event)).toBe(true);
    expect(await readdir(directory)).toEqual([]);
    await kill(daemon);
  }, 30_000);

  it("still starts when no state directory can be used", async () => {
    // Rejected like a home directory that cannot be determined.
    stateDirectory = "relative";
    for (const recovery of ["on", "off"]) {
      const daemon = await startDaemon("--recovery", recovery);
      expect(await emit({ sessionId: "s", status: "running" })).toBe(true);
      await kill(daemon);
    }
  }, 30_000);
});
