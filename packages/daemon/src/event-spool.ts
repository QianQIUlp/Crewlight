import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import {
  agentEventInputSchema,
  normalizeAgentEvent,
  type AgentEventInput,
} from "@crewlight/core";

const DEFAULT_MAX_ENTRIES = 512;
const DEFAULT_MAX_ENTRY_BYTES = 64 * 1_024;
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const STALE_TEMPORARY_AGE_MS = 60 * 1_000;

const ENTRY_NAME =
  /^\d{16}-\d{20}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/u;
const TEMPORARY_SUFFIX = ".tmp";

export interface EventSpoolOptions {
  directory: string;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxAgeMs?: number;
  now?(): number;
  /** Receives fixed messages only, never event data or file names. */
  warn?(message: string): void;
}

export type SpooledEvent = AgentEventInput & { id: string; timestamp: number };

export interface SpoolDrainResult {
  replayed: number;
  discarded: number;
}

/**
 * Holds events that hook processes could not deliver, one file per event, so
 * that concurrent hooks need no lock. The directory doubles as the opt-in
 * marker: only a daemon that will drain it creates it, and hooks never do.
 *
 * Files are not fsynced. They survive a killed hook or daemon, but not
 * necessarily a power loss, which also ends the agents they describe.
 */
export class EventSpool {
  readonly #directory: string;
  readonly #maxEntries: number;
  readonly #maxEntryBytes: number;
  readonly #maxAgeMs: number;
  readonly #now: () => number;
  readonly #warn: (message: string) => void;
  #draining: Promise<SpoolDrainResult> | undefined;

  constructor(options: EventSpoolOptions) {
    this.#directory = options.directory;
    this.#maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.#maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ENTRY_BYTES;
    this.#maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    this.#now = options.now ?? Date.now;
    this.#warn = options.warn ?? (() => undefined);
  }

  /** Daemon only: creates the directory, which lets hooks start spooling. */
  async open(): Promise<void> {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    // mkdir leaves the mode of an existing directory alone.
    await chmod(this.#directory, 0o700);
  }

  /**
   * Daemon only: deletes Crewlight's own files, then the empty directory, so
   * that hooks stop spooling. Rejects if the directory cannot go.
   */
  async remove(): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const files = await this.#ownFiles();
        await Promise.all(files.map((name) => this.#delete(name)));
        await rmdir(this.#directory);
        return;
      } catch (error) {
        if (hasCode(error, "ENOENT")) {
          return;
        }
        // A hook may have added a file in between.
        if (attempt === 3 || !hasCode(error, "ENOTEMPTY", "EEXIST")) {
          throw error;
        }
      }
    }
  }

  /**
   * Hook side: resolves to whether the event is on disk. Never throws and never
   * creates the directory.
   */
  async enqueue(event: SpooledEvent): Promise<boolean> {
    // Taken before the first await so that calls keep their order.
    const sequence = nextSequence();
    try {
      const entry = parseEvent(withoutPrivateFields(event));
      if (!entry || this.#isTooOld(entry)) {
        return false;
      }
      const contents = JSON.stringify(entry);
      if (Buffer.byteLength(contents) > this.#maxEntryBytes) {
        return false;
      }

      const name = entryName(entry.timestamp, sequence);
      const path = join(this.#directory, name);
      const temporaryPath = `${path}${TEMPORARY_SUFFIX}`;
      try {
        await writeFile(temporaryPath, contents, { flag: "wx", mode: 0o600 });
        await rename(temporaryPath, path);
      } catch {
        await rm(temporaryPath, { force: true });
        return false;
      }

      const dropped = await this.#dropOldest().catch((): string[] => []);
      return !dropped.includes(name);
    } catch {
      return false;
    }
  }

  /**
   * Daemon only: hands over all entries at once, oldest first, and deletes them
   * after the handler resolves. A crash in between replays the same event ids.
   *
   * One call covers the entries present when it starts. A call made while
   * another is running joins it, and its own handler is not used.
   */
  drain(
    handler: (events: SpooledEvent[]) => Promise<void>,
  ): Promise<SpoolDrainResult> {
    this.#draining ??= this.#replay(handler).finally(() => {
      this.#draining = undefined;
    });
    return this.#draining;
  }

  async #replay(
    handler: (events: SpooledEvent[]) => Promise<void>,
  ): Promise<SpoolDrainResult> {
    const result: SpoolDrainResult = { replayed: 0, discarded: 0 };
    let files: string[];
    try {
      files = await this.#ownFiles();
    } catch (error) {
      if (!hasCode(error, "ENOENT")) {
        this.#warn("Crewlight could not read the saved events directory.");
      }
      return result;
    }

    await this.#deleteStaleTemporaries(files);

    const events = new Map<string, SpooledEvent>();
    for (const name of files.filter(isEntryName)) {
      let event: SpooledEvent | undefined;
      try {
        event = await this.#read(name);
      } catch (error) {
        // A hook may have just dropped this entry to stay within the limit.
        if (!hasCode(error, "ENOENT")) {
          this.#warn("Crewlight could not read a saved event; skipping it.");
        }
        continue;
      }

      if (!event || this.#isTooOld(event)) {
        await this.#deleteDrained(name);
        result.discarded += 1;
        continue;
      }
      events.set(name, event);
    }
    if (events.size === 0) {
      return result;
    }

    try {
      await handler([...events.values()]);
    } catch {
      this.#warn(
        "Crewlight could not replay the saved events; it will retry later.",
      );
      return result;
    }
    for (const name of events.keys()) {
      await this.#deleteDrained(name);
    }
    result.replayed = events.size;
    return result;
  }

  async #read(name: string): Promise<SpooledEvent | undefined> {
    const path = join(this.#directory, name);
    const { size } = await stat(path);
    if (size > this.#maxEntryBytes) {
      return undefined;
    }
    const contents = await readFile(path, "utf8");
    try {
      return parseEvent(JSON.parse(contents));
    } catch {
      return undefined;
    }
  }

  #isTooOld(event: SpooledEvent): boolean {
    return this.#now() - event.timestamp > this.#maxAgeMs;
  }

  /**
   * Runs after the new entry is in place: the last of several concurrent hooks
   * then sees every entry, so the spool ends within its limit, and an entry is
   * only dropped when maxEntries newer ones exist.
   */
  async #dropOldest(): Promise<string[]> {
    const entries = (await this.#ownFiles()).filter(isEntryName);
    const dropped = entries.slice(
      0,
      Math.max(0, entries.length - this.#maxEntries),
    );
    await Promise.all(dropped.map((name) => this.#delete(name)));
    return dropped;
  }

  /** Temporary files belong to a running hook unless they are old. */
  async #deleteStaleTemporaries(files: string[]): Promise<void> {
    for (const name of files.filter(isTemporaryName)) {
      try {
        const { mtimeMs } = await stat(join(this.#directory, name));
        if (this.#now() - mtimeMs > STALE_TEMPORARY_AGE_MS) {
          await this.#delete(name);
        }
      } catch {
        // The hook finished with it, or the next drain tries again.
      }
    }
  }

  async #deleteDrained(name: string): Promise<void> {
    try {
      await this.#delete(name);
    } catch {
      this.#warn("Crewlight could not delete a saved event.");
    }
  }

  async #delete(name: string): Promise<void> {
    await rm(join(this.#directory, name), { force: true });
  }

  /** Regular files that Crewlight itself named, oldest event first. */
  async #ownFiles(): Promise<string[]> {
    const entries = await readdir(this.#directory, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          entry.isFile() &&
          (isEntryName(entry.name) || isTemporaryName(entry.name)),
      )
      .map((entry) => entry.name)
      .sort();
  }
}

let lastSequence = 0n;

/**
 * Orders events that share a millisecond. Within one process the order of
 * enqueue calls is guaranteed. Across processes it is best effort: hrtime reads
 * a system-wide monotonic clock on Linux, macOS and Windows, so a hook that ran
 * after another one sorts after it, but Node does not promise this and the
 * clock restarts at boot.
 */
function nextSequence(): bigint {
  const now = process.hrtime.bigint();
  lastSequence = now > lastSequence ? now : lastSequence + 1n;
  return lastSequence;
}

function entryName(timestamp: number, sequence: bigint): string {
  const time = String(timestamp).padStart(16, "0");
  return `${time}-${String(sequence).padStart(20, "0")}-${randomUUID()}.json`;
}

function isEntryName(name: string): boolean {
  return ENTRY_NAME.test(name);
}

function isTemporaryName(name: string): boolean {
  return (
    name.endsWith(TEMPORARY_SUFFIX) &&
    isEntryName(name.slice(0, -TEMPORARY_SUFFIX.length))
  );
}

/**
 * An allowlist, so that a field added to the event schema later stays off disk
 * until someone decides otherwise. taskTitle and message can carry prompt text,
 * and rawEvent the whole payload.
 */
function withoutPrivateFields(event: SpooledEvent): SpooledEvent {
  return {
    id: event.id,
    source: event.source,
    surface: event.surface,
    sessionId: event.sessionId,
    projectPath: event.projectPath,
    workspaceName: event.workspaceName,
    status: event.status,
    title: event.title,
    urgency: event.urgency,
    timestamp: event.timestamp,
    remoteAlias: event.remoteAlias,
    // Opaque identifiers and a tool name; concurrent work depends on them.
    activity: event.activity,
  };
}

/**
 * Accepts exactly what the daemon would. Normalization can reject an event the
 * schema allows, such as a title made only of control characters; replaying one
 * would fail every time and hold back all entries behind it.
 */
function parseEvent(value: unknown): SpooledEvent | undefined {
  const parsed = agentEventInputSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const { id, timestamp } = parsed.data;
  if (id === undefined || timestamp === undefined) {
    return undefined;
  }
  try {
    normalizeAgentEvent(parsed.data);
  } catch {
    return undefined;
  }
  return { ...parsed.data, id, timestamp };
}

function hasCode(error: unknown, ...codes: string[]): boolean {
  return codes.includes(String((error as NodeJS.ErrnoException)?.code));
}
