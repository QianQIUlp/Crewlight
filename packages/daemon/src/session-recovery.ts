import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { UnfinishedSession } from "@crewlight/core";

import { RecoveryFile } from "./recovery-file.js";
import { recoveryFileName, type ListeningAddress } from "./state-dir.js";

const FORMAT_VERSION = 1;
/** A hook waits for its event to be saved, but not for a stuck disk. */
const DEFAULT_SAVE_WAIT_MS = 250;

/** At startup, a session without an event for a day is assumed to be gone. */
export const RECOVERY_MAX_AGE_MS = 24 * 60 * 60 * 1_000;

export interface SessionRecoveryOptions {
  /** Absolute state directory, shared by daemons on different addresses. */
  directory: string;
  /** How long an event may wait to be saved. Default: 250 ms. */
  saveWaitMs?: number;
  warn?(message: string): void;
}

type SnapshotFile = Pick<RecoveryFile, "close" | "load" | "save">;

/** Keeps the unfinished sessions of one daemon across its restarts. */
export class SessionRecovery {
  readonly #createFile: (listening: ListeningAddress) => SnapshotFile;
  readonly #saveWaitMs: number;
  #file: SnapshotFile | undefined;

  constructor(
    options: SessionRecoveryOptions,
    createFile: (listening: ListeningAddress) => SnapshotFile = (listening) =>
      recoveryFile(options, listening),
  ) {
    this.#createFile = createFile;
    this.#saveWaitMs = options.saveWaitMs ?? DEFAULT_SAVE_WAIT_MS;
  }

  /**
   * Returns what the previous daemon on this address saved, and saves there
   * from now on. Only for the process that listens on it.
   */
  async open(listening: ListeningAddress): Promise<readonly unknown[]> {
    this.#file = this.#createFile(listening);
    const document = await this.#file.load();
    if (
      typeof document === "object" &&
      document !== null &&
      "version" in document &&
      document.version === FORMAT_VERSION &&
      "sessions" in document &&
      Array.isArray(document.sessions)
    ) {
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
      })),
      sleep(this.#saveWaitMs, undefined, { signal: giveUp.signal }).catch(
        () => undefined,
      ),
    ]);
    giveUp.abort();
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

/** Deletes what an earlier daemon on this address saved. */
export async function clearSessionRecovery(
  options: SessionRecoveryOptions,
  listening: ListeningAddress,
): Promise<void> {
  await recoveryFile(options, listening).remove();
}
