import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { UnfinishedSession } from "@crewlight/core";

import { EventSpool, type SpooledEvent } from "./event-spool.js";
import { RecoveryFile } from "./recovery-file.js";
import {
  recoveryFileName,
  spoolDirectoryName,
  type ListeningAddress,
} from "./state-dir.js";

const FORMAT_VERSION = 1;
/** A hook waits for its event to be saved, but not for a stuck disk. */
const DEFAULT_SAVE_WAIT_MS = 250;

/** At startup, a session without an event for a day is assumed to be gone. */
export const RECOVERY_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

/**
 * A client gives up after a second and then saves its event, which may have been
 * applied all the same. Half of that leaves room for the save.
 */
const POSSIBLY_SPOOLED_AFTER_MS = 500;
/** As many as the spool can hold. */
const APPLIED_ID_LIMIT = 512;

export interface SessionRecoveryOptions {
  /** Absolute state directory, shared by daemons on different addresses. */
  directory: string;
  /** How long an event may wait to be saved. Default: 250 ms. */
  saveWaitMs?: number;
  warn?(message: string): void;
}

type SnapshotFile = Pick<RecoveryFile, "close" | "load" | "save">;

/**
 * Keeps the unfinished sessions of one daemon across its restarts: a snapshot
 * of them, and the events that clients could not deliver in between.
 */
export class SessionRecovery {
  readonly #options: SessionRecoveryOptions;
  /** Events that may also be in the spool, or come back from it. */
  readonly #appliedIds = new Set<string>();
  #spool: EventSpool | undefined;
  readonly #createFile: (listening: ListeningAddress) => SnapshotFile;
  readonly #saveWaitMs: number;
  #file: SnapshotFile | undefined;

  constructor(
    options: SessionRecoveryOptions,
    createFile: (listening: ListeningAddress) => SnapshotFile = (listening) =>
      recoveryFile(options, listening),
  ) {
    this.#options = options;
    this.#createFile = createFile;
    this.#saveWaitMs = options.saveWaitMs ?? DEFAULT_SAVE_WAIT_MS;
  }

  /**
   * Returns what the previous daemon on this address saved, and saves there
   * from now on. Only for the process that listens on it.
   */
  async open(listening: ListeningAddress): Promise<readonly unknown[]> {
    this.#file = this.#createFile(listening);
    this.#spool = eventSpool(this.#options, listening);
    const document = await this.#file.load();
    if (
      typeof document === "object" &&
      document !== null &&
      "version" in document &&
      document.version === FORMAT_VERSION &&
      "sessions" in document &&
      Array.isArray(document.sessions)
    ) {
      if ("appliedIds" in document && Array.isArray(document.appliedIds)) {
        document.appliedIds.forEach((id) => this.#rememberApplied(id));
      }
      return document.sessions;
    }
    return [];
  }

  async save(sessions: () => UnfinishedSession[]): Promise<void> {
    const giveUp = new AbortController();
    await Promise.race([
      this.#file?.save(() => ({
        version: FORMAT_VERSION,
        sessions: sessions(),
        appliedIds: [...this.#appliedIds],
      })),
      sleep(this.#saveWaitMs, undefined, { signal: giveUp.signal }).catch(
        () => undefined,
      ),
    ]);
    giveUp.abort();
  }

  /**
   * Notes an applied event if its client may have given up by now. Returns
   * whether it did, because the next save must then include it.
   */
  noteApplied(event: { id: string; timestamp: number }, now: number): boolean {
    if (now - event.timestamp < POSSIBLY_SPOOLED_AFTER_MS) {
      return false;
    }
    this.#rememberApplied(event.id);
    return true;
  }

  #rememberApplied(id: unknown): void {
    if (typeof id !== "string") {
      return;
    }
    this.#appliedIds.delete(id);
    this.#appliedIds.add(id);
    if (this.#appliedIds.size > APPLIED_ID_LIMIT) {
      const [oldest] = this.#appliedIds;
      this.#appliedIds.delete(oldest!);
    }
  }

  /** Lets clients save events that they cannot deliver. */
  async acceptSpooledEvents(): Promise<void> {
    try {
      await this.#spool?.open();
    } catch {
      (this.#options.warn ?? console.warn)(
        "Crewlight warning: events sent while the daemon is stopped cannot be saved. The daemon is still running.",
      );
    }
  }

  /** The handler gets events that were not applied before, oldest first. */
  async replaySpooledEvents(
    handler: (events: SpooledEvent[]) => Promise<void>,
  ): Promise<void> {
    await this.#spool?.drain((events) =>
      handler(events.filter(({ id }) => !this.#appliedIds.has(id))),
    );
  }

  async close(): Promise<void> {
    await this.#file?.close();
  }
}

function recoveryFile(
  { directory, warn }: SessionRecoveryOptions,
  listening: ListeningAddress,
): RecoveryFile {
  return new RecoveryFile({
    path: join(directory, recoveryFileName(listening)),
    ...(warn ? { warn } : {}),
  });
}

function eventSpool(
  { directory, warn }: SessionRecoveryOptions,
  listening: ListeningAddress,
): EventSpool {
  return new EventSpool({
    directory: join(directory, spoolDirectoryName(listening)),
    maxAgeMs: RECOVERY_MAX_AGE_MS,
    warn: warn ?? console.warn,
  });
}

/** Deletes what earlier daemons and their clients saved for this address. */
export async function clearSessionRecovery(
  options: SessionRecoveryOptions,
  listening: ListeningAddress,
): Promise<void> {
  await recoveryFile(options, listening).remove();
  await eventSpool(options, listening).remove();
}
