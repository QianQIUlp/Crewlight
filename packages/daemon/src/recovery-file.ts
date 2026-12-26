import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const RENAME_RETRY_DELAYS_MS = [10, 40, 160];
const TRANSIENT_RENAME_ERRORS = new Set(["EACCES", "EBUSY", "EPERM"]);
const TEMP_SUFFIX =
  /^\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

export const RECOVERY_FILE_WARNINGS = {
  load: "Crewlight warning: the saved session state could not be read, so sessions that were unfinished before the restart are not restored. The daemon is still running.",
  save: "Crewlight warning: unfinished session state could not be saved, so a restart may lose it. The daemon is still running and will try again on the next change.",
} as const;

export interface RecoveryFileOptions {
  /** Absolute path of the snapshot. */
  path: string;
  /** Receives fixed, content-free messages, at most one per failure streak. */
  warn?(message: string): void;
  maxBytes?: number;
}

export interface RecoveryFileRuntime {
  rename?(from: string, to: string): Promise<void>;
  renameRetryDelaysMs?: readonly number[];
}

/**
 * One JSON document that survives a killed process: readers see either the
 * previous or the next complete snapshot, never a mix.
 */
export class RecoveryFile {
  readonly #path: string;
  readonly #tempPath: string;
  readonly #maxBytes: number;
  readonly #warn: (message: string) => void;
  readonly #rename: (from: string, to: string) => Promise<void>;
  readonly #renameRetryDelaysMs: readonly number[];
  readonly #failing = new Set<keyof typeof RECOVERY_FILE_WARNINGS>();

  #snapshot: () => unknown = () => undefined;
  #tail: Promise<void> = Promise.resolve();
  #queued = false;
  #closed = false;
  #sweptLeftovers = false;

  constructor(options: RecoveryFileOptions, runtime: RecoveryFileRuntime = {}) {
    this.#path = options.path;
    // A pid is not unique across containers that share a home directory.
    this.#tempPath = `${options.path}.${randomUUID()}.tmp`;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#warn = options.warn ?? console.warn;
    this.#rename = runtime.rename ?? fs.rename;
    this.#renameRetryDelaysMs =
      runtime.renameRetryDelaysMs ?? RENAME_RETRY_DELAYS_MS;
  }

  /** Returns `undefined` when there is nothing usable. Never modifies disk. */
  async load(): Promise<unknown | undefined> {
    try {
      // Checked before opening, because opening a FIFO would block.
      const stats = await fs.stat(this.#path);
      if (!stats.isFile() || stats.size > this.#maxBytes) {
        throw new Error("not a usable recovery file");
      }
      const value: unknown = JSON.parse(await fs.readFile(this.#path, "utf8"));
      this.#failing.delete("load");
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.#fail("load");
      }
      return undefined;
    }
  }

  /**
   * Resolves once a snapshot taken at or after this call is in place, or could
   * not be written. Never rejects. The snapshot is serialized synchronously, so
   * it may return live objects.
   */
  save(snapshot: () => unknown): Promise<void> {
    if (this.#closed) {
      return Promise.resolve();
    }
    this.#snapshot = snapshot;
    if (!this.#queued) {
      this.#queued = true;
      this.#tail = this.#tail.then(() => {
        // From here on the snapshot is fixed: later calls need another write.
        this.#queued = false;
        return this.#write();
      });
    }
    return this.#tail;
  }

  /** Deletes the snapshot and everything a killed process left of it. */
  async remove(): Promise<void> {
    await fs.rm(this.#path, { force: true });
    await this.#sweepLeftovers();
  }

  /** Waits for accepted saves; later ones do nothing. */
  close(): Promise<void> {
    this.#closed = true;
    return this.#tail;
  }

  // No fsync: this protects against a crashed daemon, whose completed writes
  // the kernel still holds. A power loss also kills the agents the snapshot
  // describes, so load() only has to tolerate the damaged file it may leave.
  async #write(): Promise<void> {
    try {
      const data = Buffer.from(JSON.stringify(this.#snapshot()));
      if (data.byteLength > this.#maxBytes) {
        throw new Error("load() would reject this snapshot");
      }
      await fs.mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
      await fs.writeFile(this.#tempPath, data, { mode: 0o600 });
      await this.#replaceTarget();
      this.#failing.delete("save");
    } catch {
      await fs.rm(this.#tempPath, { force: true }).catch(() => undefined);
      this.#fail("save");
      return;
    }
    await this.#sweepLeftovers();
  }

  // On Windows an antivirus or indexer can briefly hold either file open.
  async #replaceTarget(): Promise<void> {
    for (const delayMs of this.#renameRetryDelaysMs) {
      try {
        return await this.#rename(this.#tempPath, this.#path);
      } catch (error) {
        const { code = "" } = error as NodeJS.ErrnoException;
        if (!TRANSIENT_RENAME_ERRORS.has(code)) {
          throw error;
        }
        await sleep(delayMs);
      }
    }
    await this.#rename(this.#tempPath, this.#path);
  }

  // Not done in load(), which stays read-only.
  async #sweepLeftovers(): Promise<void> {
    if (this.#sweptLeftovers) {
      return;
    }
    this.#sweptLeftovers = true;
    const directory = dirname(this.#path);
    const target = basename(this.#path);
    const names = await fs.readdir(directory).catch(() => []);
    for (const name of names) {
      if (
        name.startsWith(target) &&
        TEMP_SUFFIX.test(name.slice(target.length))
      ) {
        await fs.unlink(join(directory, name)).catch(() => undefined);
      }
    }
  }

  #fail(operation: keyof typeof RECOVERY_FILE_WARNINGS): void {
    if (this.#failing.has(operation)) {
      return;
    }
    this.#failing.add(operation);
    try {
      this.#warn(RECOVERY_FILE_WARNINGS[operation]);
    } catch {
      // Warning output must never turn a persistence failure into ingest failure.
    }
  }
}
