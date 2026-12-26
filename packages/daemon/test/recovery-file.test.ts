import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  RECOVERY_FILE_WARNINGS,
  RecoveryFile,
  type RecoveryFileOptions,
  type RecoveryFileRuntime,
} from "../src/recovery-file.js";

const isWindows = process.platform === "win32";

let directory: string;
let path: string;
let warnings: string[];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crewlight-recovery-"));
  path = join(directory, "sessions-4317.json");
  warnings = [];
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

function recoveryFile(
  options: Partial<RecoveryFileOptions> = {},
  runtime: RecoveryFileRuntime = {},
): RecoveryFile {
  return new RecoveryFile(
    { path, warn: (message) => warnings.push(message), ...options },
    { renameRetryDelaysMs: [1, 1, 1], ...runtime },
  );
}

async function stored(): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

function fileError(code: string): Error {
  return Object.assign(new Error(`${code}: ${path}`), { code });
}

/** Holds every write just before its rename until the test lets it through. */
function gatedRename() {
  const waiting: (() => void)[] = [];
  let arrived = () => {};
  let writes = 0;
  return {
    writes: () => writes,
    async rename(from: string, to: string): Promise<void> {
      writes += 1;
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
        arrived();
      });
      await rename(from, to);
    },
    async reached(): Promise<void> {
      if (waiting.length === 0) {
        await new Promise<void>((resolve) => (arrived = resolve));
      }
    },
    release(): void {
      waiting.shift()?.();
    },
  };
}

describe("RecoveryFile load", () => {
  it("is silent when nothing was saved yet", async () => {
    expect(await recoveryFile().load()).toBeUndefined();
    expect(
      await recoveryFile({ path: join(directory, "none", "x.json") }).load(),
    ).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("returns what an earlier process saved", async () => {
    await recoveryFile().save(() => ({ sessions: ["waiting"] }));

    expect(await recoveryFile().load()).toEqual({ sessions: ["waiting"] });
    expect(warnings).toEqual([]);
  });

  it.each([
    ["empty", ""],
    ["truncated", '{"sessions":[{"title":"private title"'],
    ["zero-filled", "\0".repeat(64)],
    ["garbage", "private title"],
  ])(
    "ignores a file that is %s, warns once and keeps it",
    async (_, content) => {
      await writeFile(path, content);
      const file = recoveryFile();

      expect(await file.load()).toBeUndefined();
      expect(await file.load()).toBeUndefined();

      expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.load]);
      expect(await readFile(path, "utf8")).toBe(content);

      await file.save(() => ({ sessions: [] }));
      expect(await file.load()).toEqual({ sessions: [] });
    },
  );

  it("ignores an oversized file", async () => {
    await writeFile(path, JSON.stringify("x".repeat(100)));

    expect(await recoveryFile({ maxBytes: 101 }).load()).toBeUndefined();
    expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.load]);
    expect(await recoveryFile({ maxBytes: 102 }).load()).toBe("x".repeat(100));
  });

  it("ignores a directory at the path", async () => {
    await mkdir(path);

    expect(await recoveryFile().load()).toBeUndefined();
    expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.load]);
  });

  it.skipIf(isWindows || process.getuid?.() === 0)(
    "ignores an unreadable file",
    async () => {
      await writeFile(path, "{}");
      await chmod(path, 0o000);

      expect(await recoveryFile().load()).toBeUndefined();
      expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.load]);
    },
  );
});

describe("RecoveryFile save", () => {
  it("shares one follow-up write that stores the latest state", async () => {
    const gate = gatedRename();
    const file = recoveryFile({}, gate);
    let state = 0;
    let snapshots = 0;
    const save = () =>
      file.save(() => {
        snapshots += 1;
        return state;
      });

    const saves = [save()];
    await gate.reached();
    for (state = 1; state < 50; state += 1) {
      saves.push(save());
    }
    expect(snapshots).toBe(1);

    gate.release();
    await saves[0];
    expect(await stored()).toBe(0);

    await gate.reached();
    gate.release();
    await Promise.all(saves);
    expect(await stored()).toBe(50);
    expect(snapshots).toBe(2);
    expect(gate.writes()).toBe(2);
  });

  it("does not resolve a save on a write that started before it", async () => {
    const gate = gatedRename();
    const file = recoveryFile({}, gate);
    const settled: string[] = [];

    const first = file.save(() => "old").then(() => settled.push("first"));
    await gate.reached();
    const second = file.save(() => "new").then(() => settled.push("second"));

    gate.release();
    await first;
    await gate.reached();
    expect(settled).toEqual(["first"]);
    expect(await stored()).toBe("old");

    gate.release();
    await second;
    expect(settled).toEqual(["first", "second"]);
    expect(await stored()).toBe("new");
  });

  it("degrades to one warning per failure streak and recovers by itself", async () => {
    const parent = join(directory, "state");
    const file = recoveryFile({ path: join(parent, "sessions.json") });

    await writeFile(parent, "a file where the directory belongs");
    await file.save(() => 1);
    await file.save(() => 2);
    expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.save]);

    await rm(parent);
    await file.save(() => 3);
    expect(await file.load()).toBe(3);
    expect(warnings).toHaveLength(1);

    await rm(parent, { recursive: true });
    await writeFile(parent, "again");
    await file.save(() => 4);
    expect(warnings).toEqual([
      RECOVERY_FILE_WARNINGS.save,
      RECOVERY_FILE_WARNINGS.save,
    ]);
  });

  it("does not let a failed write affect the save queued behind it", async () => {
    let attempts = 0;
    const file = recoveryFile(
      {},
      {
        rename: (from, to) =>
          ++attempts === 1
            ? Promise.reject(fileError("EIO"))
            : rename(from, to),
      },
    );

    const first = file.save(() => "lost");
    await Promise.resolve();
    await Promise.all([first, file.save(() => "kept")]);

    expect(attempts).toBe(2);
    expect(await stored()).toBe("kept");
    expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.save]);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("private title");
      },
    ],
    ["has no JSON form", () => undefined],
    ["is too large to load again", () => "x".repeat(200)],
  ])(
    "keeps the previous file when the snapshot %s",
    async (_, badSnapshot: () => unknown) => {
      const file = recoveryFile({ maxBytes: 100 });
      await file.save(() => "good");

      await file.save(badSnapshot);

      expect(await stored()).toBe("good");
      expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.save]);
      expect(await readdir(directory)).toEqual(["sessions-4317.json"]);
    },
  );

  it("does not reject when the warning writer throws", async () => {
    await mkdir(path);
    const file = recoveryFile({
      warn: () => {
        throw new Error("closed stream");
      },
    });

    expect(await file.load()).toBeUndefined();
    await expect(file.save(() => 1)).resolves.toBeUndefined();
  });

  it.each(["EPERM", "EACCES", "EBUSY"])(
    "retries a rename that fails briefly with %s",
    async (code) => {
      let attempts = 0;
      const file = recoveryFile(
        {},
        {
          rename: (from, to) =>
            ++attempts < 4 ? Promise.reject(fileError(code)) : rename(from, to),
        },
      );

      await file.save(() => "saved");

      expect(attempts).toBe(4);
      expect(await stored()).toBe("saved");
      expect(warnings).toEqual([]);
    },
  );

  it.each([
    ["stops retrying a rename that stays blocked", "EPERM", 4],
    ["does not retry a permanent rename failure", "ENOSPC", 1],
  ])("%s", async (_, code, expectedAttempts) => {
    await writeFile(path, '"previous"');
    let attempts = 0;
    const file = recoveryFile(
      {},
      {
        rename: () => {
          attempts += 1;
          return Promise.reject(fileError(code));
        },
      },
    );

    await file.save(() => "blocked");

    expect(attempts).toBe(expectedAttempts);
    expect(warnings).toEqual([RECOVERY_FILE_WARNINGS.save]);
    expect(await stored()).toBe("previous");
    expect(await readdir(directory)).toEqual(["sessions-4317.json"]);
  });

  it.skipIf(isWindows)("keeps the state private to the user", async () => {
    const parent = join(directory, "a", "b");
    const target = join(parent, "sessions.json");
    await recoveryFile({ path: target }).save(() => 1);

    expect((await stat(parent)).mode & 0o777).toBe(0o700);
    expect((await stat(target)).mode & 0o777).toBe(0o600);

    await chmod(target, 0o644);
    await recoveryFile({ path: target }).save(() => 2);
    expect((await stat(target)).mode & 0o777).toBe(0o600);
  });

  it("removes only its own leftovers, and not before a save succeeds", async () => {
    const id = "0b9a4f6e-3c1d-4e2f-8a7b-5c6d7e8f9a0b";
    const leftover = `sessions-4317.json.${id}.tmp`;
    const unrelated = [
      `sessions-43170.json.${id}.tmp`,
      `sessions-4317.json.${id}.tmp.bak`,
      `x-sessions-4317.json.${id}.tmp`,
      "sessions-4317.json.backup.tmp",
      "sessions-4317.json.tmp",
    ];
    for (const name of [leftover, ...unrelated]) {
      await writeFile(join(directory, name), "partial");
    }
    const file = recoveryFile();

    await file.load();
    expect(await readdir(directory)).toContain(leftover);

    await file.save(() => 1);
    expect((await readdir(directory)).sort()).toEqual(
      ["sessions-4317.json", ...unrelated].sort(),
    );
  });
});

describe("RecoveryFile close", () => {
  it("waits for the running and the queued write, then ignores saves", async () => {
    const gate = gatedRename();
    const file = recoveryFile({}, gate);
    let closed = false;

    void file.save(() => "first");
    await gate.reached();
    void file.save(() => "last");
    const closing = file.close().then(() => (closed = true));
    await file.save(() => "too late");

    gate.release();
    await gate.reached();
    expect(closed).toBe(false);

    gate.release();
    await closing;
    expect(await stored()).toBe("last");
    expect(gate.writes()).toBe(2);
    await file.close();
  });
});

describe("RecoveryFile after SIGKILL", () => {
  // Every segment names the snapshot it belongs to, so a document that mixes
  // two writes is as detectable as one that is cut short. The busy event loop
  // stretches each write, so that kills often land in the middle of one.
  const child = `
    const [moduleUrl, path, start] = process.argv.slice(1);
    const { RecoveryFile } = await import(moduleUrl);
    let failed = false;
    const file = new RecoveryFile({ path, warn: () => { failed = true; } });
    (function busy() {
      for (const end = performance.now() + 1; performance.now() < end; );
      setImmediate(busy);
    })();
    for (let n = Number(start); ; n += 1) {
      const segments = 10_000 * (1 + (n % 20));
      const body = String(n).padStart(8, "0").repeat(segments);
      await file.save(() => ({ n, segments, body }));
      process.stdout.write((failed ? 0 : n) + "\\n");
    }
  `;
  const moduleUrl = new URL("../dist/recovery-file.js", import.meta.url).href;

  it("always leaves a complete snapshot, no older than the last resolved save", async () => {
    let interruptedWrites = 0;
    let latest = 0;

    // Only a kill during a write proves anything, so keep going until there
    // were enough of them. Each one leaves its temp file behind.
    for (let round = 0; interruptedWrites < 8 && round < 60; round += 1) {
      const writer = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          child,
          moduleUrl,
          path,
          String(latest + 1),
        ],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      let output = "";
      writer.stdout.setEncoding("utf8").on("data", (chunk) => {
        output += chunk;
      });
      const exited = once(writer, "close");
      try {
        await Promise.race([once(writer.stdout, "data"), exited]);
        await sleep((7 * round) % 50);
      } finally {
        writer.kill("SIGKILL");
        await exited;
      }
      // The last line may be cut short. A save that failed reports 0.
      const lastResolved = Math.max(
        ...output.split("\n").slice(0, -1).map(Number),
      );

      const loaded = (await recoveryFile().load()) as {
        n: number;
        segments: number;
        body: string;
      };
      expect(warnings).toEqual([]);
      expect(loaded.segments).toBe(10_000 * (1 + (loaded.n % 20)));
      expect(
        loaded.body ===
          String(loaded.n).padStart(8, "0").repeat(loaded.segments),
      ).toBe(true);
      expect(loaded.n).toBeGreaterThanOrEqual(lastResolved);

      latest = loaded.n;
      if ((await readdir(directory)).length > 1) {
        interruptedWrites += 1;
      }
    }

    expect(interruptedWrites).toBe(8);
    await recoveryFile().save(() => "after");
    expect(await readdir(directory)).toEqual(["sessions-4317.json"]);
  }, 30_000);
});
