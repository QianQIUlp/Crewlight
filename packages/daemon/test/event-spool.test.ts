import { execFile } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { build } from "esbuild";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  EventSpool,
  type EventSpoolOptions,
  type SpooledEvent,
} from "../src/event-spool.js";

const NOW = 1_800_000_000_000;
const run = promisify(execFile);
const windows = process.platform === "win32";

let root: string;
let directory: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "crewlight-spool-"));
  directory = join(root, "state", "spool-3768");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function createSpool(options: Partial<EventSpoolOptions> = {}): EventSpool {
  return new EventSpool({ directory, now: () => NOW, ...options });
}

function event(
  id: string,
  timestamp = NOW,
  overrides: Partial<SpooledEvent> = {},
): SpooledEvent {
  return {
    id,
    timestamp,
    source: "claude-code",
    surface: "cli",
    status: "waiting_permission",
    sessionId: "session",
    ...overrides,
  };
}

async function drainIds(spool: EventSpool) {
  const ids: string[] = [];
  const result = await spool.drain(async (events) => {
    ids.push(...events.map(({ id }) => id));
  });
  return { ids, ...result };
}

async function onlyEntry(): Promise<string> {
  const names = await readdir(directory);
  expect(names).toHaveLength(1);
  return join(directory, names[0]!);
}

// Another name that Crewlight could have generated, but not this one.
function sibling(entry: string, index: number): string {
  const names = ["0", "1", "2"].map((digit) =>
    entry.replace(/[0-9a-f]\.json$/u, `${digit}.json`),
  );
  return names.filter((name) => name !== entry)[index]!;
}

describe("EventSpool directory", () => {
  it("never lets a hook create the directory", async () => {
    const spool = createSpool();

    await expect(spool.enqueue(event("a"))).resolves.toBe(false);
    await expect(drainIds(spool)).resolves.toEqual({
      ids: [],
      replayed: 0,
      discarded: 0,
    });
    await expect(spool.remove()).resolves.toBeUndefined();

    expect(await readdir(root)).toEqual([]);
  });

  it("does not throw when the directory path is a file", async () => {
    await mkdir(dirname(directory), { recursive: true });
    await writeFile(directory, "");

    await expect(createSpool().enqueue(event("a"))).resolves.toBe(false);
  });

  it.skipIf(windows)("keeps the directory and entries private", async () => {
    await mkdir(directory, { recursive: true });
    await chmod(directory, 0o755);
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(await onlyEntry())).mode & 0o777).toBe(0o600);
  });

  it("removes its own files and the directory, and can be reopened", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    await writeFile(`${await onlyEntry()}.tmp`, "{");

    await spool.remove();
    expect(await readdir(dirname(directory))).toEqual([]);

    await spool.open();
    await expect(spool.enqueue(event("b"))).resolves.toBe(true);
  });

  it("keeps the directory when it holds files Crewlight did not write", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    await writeFile(join(directory, "notes.json"), "{}");

    // Hooks would go on using it, so the caller must know.
    await expect(spool.remove()).rejects.toThrow();

    expect(await readdir(directory)).toEqual(["notes.json"]);
  });
});

describe("EventSpool enqueue", () => {
  it("writes only the fields needed for state", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue({
      ...event("a", NOW, {
        projectPath: "/work/demo",
        workspaceName: "demo",
        title: "PermissionRequest",
        urgency: "high",
        remoteAlias: "devbox",
        taskTitle: "PRIVATE prompt preview",
        message: "PRIVATE message",
        rawEvent: { prompt: "PRIVATE payload" },
      }),
      futureField: "PRIVATE future field",
    } as SpooledEvent);

    const contents = await readFile(await onlyEntry(), "utf8");
    expect(contents).not.toContain("PRIVATE");
    expect(JSON.parse(contents)).toEqual({
      id: "a",
      timestamp: NOW,
      source: "claude-code",
      surface: "cli",
      status: "waiting_permission",
      sessionId: "session",
      projectPath: "/work/demo",
      workspaceName: "demo",
      title: "PermissionRequest",
      urgency: "high",
      remoteAlias: "devbox",
    });
  });

  it.each([
    ["an unknown status", event("a", NOW, { status: "private" as never })],
    ["a missing id", event(undefined as never)],
    ["a missing timestamp", { ...event("a"), timestamp: undefined as never }],
    // The schema allows this title, but normalization strips it to nothing.
    ["a title the daemon would reject", event("a", NOW, { title: "\u0007" })],
    ["an entry that is already too old", event("a", NOW - 86_400_001)],
  ])("refuses %s and leaves no file", async (_name, input) => {
    const spool = createSpool();
    await spool.open();

    await expect(spool.enqueue(input)).resolves.toBe(false);
    expect(await readdir(directory)).toEqual([]);
  });

  it("refuses an oversized entry and leaves no file", async () => {
    const spool = createSpool({ maxEntryBytes: 200 });
    await spool.open();

    await expect(
      spool.enqueue(event("a", NOW, { projectPath: "/work/界".repeat(30) })),
    ).resolves.toBe(false);
    expect(await readdir(directory)).toEqual([]);
  });

  it("drops the oldest events, by event time, beyond maxEntries", async () => {
    const spool = createSpool({ maxEntries: 3 });
    await spool.open();
    for (const offset of [4, 1, 3, 2, 5]) {
      await expect(
        spool.enqueue(event(`t${offset}`, NOW + offset)),
      ).resolves.toBe(true);
    }

    // Older than everything kept, so it is itself the one to go.
    await expect(spool.enqueue(event("t0", NOW))).resolves.toBe(false);

    expect((await drainIds(spool)).ids).toEqual(["t3", "t4", "t5"]);
  });

  it("stays within maxEntries when hooks enqueue at the same time", async () => {
    const spool = createSpool({ maxEntries: 5 });
    await spool.open();
    await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        spool.enqueue(event(`t${index}`, NOW + index)),
      ),
    );

    expect((await drainIds(spool)).ids).toEqual([
      "t35",
      "t36",
      "t37",
      "t38",
      "t39",
    ]);
  });
});

describe("EventSpool drain", () => {
  it("replays by event time, then in enqueue order within a millisecond", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("late", NOW));
    const ties = Array.from({ length: 50 }, (_, index) => `tie-${index}`);
    await Promise.all(ties.map((id) => spool.enqueue(event(id, NOW - 1))));

    expect((await drainIds(spool)).ids).toEqual([...ties, "late"]);
  });

  it("orders timestamps with different digit counts", async () => {
    const spool = createSpool({ now: () => 10_000 });
    await spool.open();
    await spool.enqueue(event("second", 1_000));
    await spool.enqueue(event("first", 999));

    expect((await drainIds(spool)).ids).toEqual(["first", "second"]);
  });

  it("passes the stored event to the handler and deletes it afterwards", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    const seen: SpooledEvent[] = [];
    let filesDuringHandler: string[] = [];

    const result = await spool.drain(async (replayed) => {
      seen.push(...replayed);
      filesDuringHandler = await readdir(directory);
    });

    expect(result).toEqual({ replayed: 1, discarded: 0 });
    expect(seen).toEqual([event("a")]);
    expect(filesDuringHandler).toHaveLength(1);
    expect(await readdir(directory)).toEqual([]);
  });

  it("keeps every event when the handler rejects", async () => {
    const warnings: string[] = [];
    const spool = createSpool({ warn: (message) => warnings.push(message) });
    await spool.open();
    for (const [index, id] of ["a", "b", "c"].entries()) {
      await spool.enqueue(event(id, NOW + index));
    }

    const result = await spool.drain(() =>
      Promise.reject(new Error("PRIVATE handler detail")),
    );

    expect(result).toEqual({ replayed: 0, discarded: 0 });
    expect(warnings).toEqual([
      "Crewlight could not replay the saved events; it will retry later.",
    ]);
    expect((await drainIds(spool)).ids).toEqual(["a", "b", "c"]);
  });

  it("shares one run between concurrent drains", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    await spool.enqueue(event("b"));
    const ids: string[] = [];
    const handler = async (events: SpooledEvent[]) => {
      ids.push(...events.map(({ id }) => id));
    };

    const results = await Promise.all([
      spool.drain(handler),
      spool.drain(handler),
    ]);

    expect(ids).toEqual(["a", "b"]);
    expect(results).toEqual([
      { replayed: 2, discarded: 0 },
      { replayed: 2, discarded: 0 },
    ]);
    await spool.enqueue(event("c"));
    expect((await drainIds(spool)).ids).toEqual(["c"]);
  });

  it("deletes and counts invalid, oversized and expired entries", async () => {
    const spool = createSpool({ maxEntryBytes: 1_000 });
    await spool.open();
    const damage = async (contents: string) => {
      const before = new Set(await readdir(directory));
      await spool.enqueue(event("damaged", NOW - 10));
      const name = (await readdir(directory)).find((file) => !before.has(file));
      await writeFile(join(directory, name!), contents);
    };
    await damage("");
    await damage("{");
    await damage(JSON.stringify({ ...event("a"), id: undefined }));
    await damage(JSON.stringify({ ...event("a"), timestamp: undefined }));
    await damage(JSON.stringify({ ...event("a"), unexpected: true }));
    await damage(JSON.stringify({ ...event("a"), title: "\u0007" }));
    await damage(`${JSON.stringify(event("a"))}${" ".repeat(1_000)}`);
    await spool.enqueue(event("expired", NOW - 9));
    await spool.enqueue(event("valid", NOW));

    const later = createSpool({
      maxEntryBytes: 1_000,
      maxAgeMs: 1_000,
      now: () => NOW + 1_000,
    });
    await expect(drainIds(later)).resolves.toEqual({
      ids: ["valid"],
      replayed: 1,
      discarded: 8,
    });
    expect(await readdir(directory)).toEqual([]);
  });

  it("leaves foreign files, directories and symlinks alone", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    const entry = await onlyEntry();
    const outside = join(root, "outside.json");
    await writeFile(outside, JSON.stringify(event("outside")));

    const linked = sibling(entry, 0);
    const folder = sibling(entry, 1);
    // Windows allows symlinks only in developer mode or as administrator.
    const hasLink = await symlink(outside, linked).then(
      () => true,
      () => false,
    );
    expect(hasLink || windows).toBe(true);
    await mkdir(folder);
    await writeFile(join(directory, "notes.json"), "{}");
    await writeFile(`${entry}.bak`, "{}");
    const foreign = (await readdir(directory)).filter(
      (name) => join(directory, name) !== entry,
    );

    await expect(drainIds(spool)).resolves.toEqual({
      ids: ["a"],
      replayed: 1,
      discarded: 0,
    });
    expect(await readdir(directory)).toEqual(foreign);
    await expect(spool.remove()).rejects.toThrow();
    expect(await readdir(directory)).toEqual(foreign);
    if (hasLink) {
      expect((await lstat(linked)).isSymbolicLink()).toBe(true);
    }
    expect(await readFile(outside, "utf8")).toContain("outside");
  });

  it("deletes its own temporary files only once they are a minute old", async () => {
    const spool = createSpool();
    await spool.open();
    await spool.enqueue(event("a"));
    const entry = await onlyEntry();
    const fresh = `${entry}.tmp`;
    const stale = `${sibling(entry, 0)}.tmp`;
    const foreign = join(directory, "other.tmp");
    for (const path of [fresh, stale, foreign]) {
      await writeFile(path, "{");
    }
    await utimes(fresh, NOW / 1_000 - 59, NOW / 1_000 - 59);
    await utimes(stale, NOW / 1_000 - 61, NOW / 1_000 - 61);
    await utimes(foreign, NOW / 1_000 - 61, NOW / 1_000 - 61);

    expect((await drainIds(spool)).ids).toEqual(["a"]);

    const names = await readdir(directory);
    expect(names).toHaveLength(2);
    expect(names).toContain("other.tmp");
    expect(names.map((name) => join(directory, name))).toContain(fresh);
  });
});

describe("EventSpool across processes", () => {
  // Bundled from src, so that the children cannot run a stale dist build.
  async function runChild(source: string, ...args: string[]): Promise<string> {
    const module = join(root, "event-spool.mjs");
    await buildOnce(module);
    const { stdout } = await run(process.execPath, [
      "--input-type=module",
      "--eval",
      `import { EventSpool } from ${JSON.stringify(pathToFileURL(module).href)};
       const [directory, ...args] = process.argv.slice(1);
       const spool = new EventSpool({ directory });
       ${source}`,
      directory,
      ...args,
    ]);
    return stdout;
  }

  let bundled: Promise<unknown> | undefined;
  beforeEach(() => {
    bundled = undefined;
  });
  function buildOnce(outfile: string): Promise<unknown> {
    bundled ??= build({
      entryPoints: [
        fileURLToPath(new URL("../src/event-spool.ts", import.meta.url)),
      ],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile,
    });
    return bundled;
  }

  it("loses nothing when many hook processes enqueue at once", async () => {
    const spool = new EventSpool({ directory });
    await spool.open();
    const writers = Array.from({ length: 8 }, (_, index) => String(index));

    await Promise.all(
      writers.map((writer) =>
        runChild(
          // The worst case: every process reads the same time.
          `process.hrtime.bigint = () => 0n;
           await Promise.all(Array.from({ length: 10 }, (_, index) =>
             spool.enqueue({
               id: args[0] + "-" + index,
               timestamp: Number(args[1]),
               source: "codex", surface: "cli", status: "running",
             })));`,
          writer,
          String(Date.now()),
        ),
      ),
    );

    const { ids } = await drainIds(spool);
    expect(ids).toHaveLength(80);
    for (const writer of writers) {
      expect(ids.filter((id) => id.startsWith(`${writer}-`))).toEqual(
        Array.from({ length: 10 }, (_, index) => `${writer}-${index}`),
      );
    }
  }, 30_000);

  it("replays the same id after the daemon dies before deleting it", async () => {
    const spool = new EventSpool({ directory });
    await spool.open();
    const now = Date.now();
    await spool.enqueue(event("a", now));
    await spool.enqueue(event("b", now + 1));

    const stdout = await runChild(
      `await spool.drain(async (events) => {
         process.stdout.write(events.map(({ id }) => id).join(), () => process.exit(0));
         await new Promise(() => {});
       });`,
    );

    expect(stdout).toBe("a,b");
    expect((await drainIds(spool)).ids).toEqual(["a", "b"]);
  }, 30_000);
});
