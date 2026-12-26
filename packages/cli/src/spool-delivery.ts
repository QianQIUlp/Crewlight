import { randomUUID } from "node:crypto";
import { join } from "node:path";

import {
  EventSpool,
  isLoopbackHost,
  resolveStateDirectory,
  spoolDirectoryName,
} from "@crewlight/daemon";
import { DEFAULT_DAEMON_HOST, DEFAULT_DAEMON_PORT } from "@crewlight/shared";

import {
  DaemonUnreachableError,
  type CrewlightClient,
} from "./daemon-client.js";

export type HookSpool = Pick<EventSpool, "enqueue">;

/** The daemon did not answer, but the event is on disk for its next check. */
export class EventSpooledError extends Error {
  constructor() {
    super(
      "the daemon did not respond, so the event was saved locally and will be replayed when the daemon runs.",
    );
  }
}

/**
 * Finds the spool of the daemon that DaemonClient would talk to. Returns
 * undefined, meaning no spooling, when the environment is unusable or names
 * another machine, whose events the local daemon must not replay.
 */
export function resolveHookSpool(
  env: NodeJS.ProcessEnv = process.env,
): HookSpool | undefined {
  const host = env.CREWLIGHT_HOST ?? DEFAULT_DAEMON_HOST;
  const port = Number(env.CREWLIGHT_PORT ?? DEFAULT_DAEMON_PORT);
  if (
    !(isLoopbackHost(host) || host === "localhost") ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    return undefined;
  }

  try {
    return new EventSpool({
      directory: join(
        resolveStateDirectory({ env }),
        spoolDirectoryName({
          address: host === "localhost" ? DEFAULT_DAEMON_HOST : host,
          port,
        }),
      ),
    });
  } catch {
    return undefined;
  }
}

/**
 * An event that gets no answer from the daemon is spooled, and emit then
 * rejects with EventSpooledError. An event the daemon rejected is not:
 * replaying it would only be rejected again.
 */
export function withEventSpool(
  client: CrewlightClient,
  spool: HookSpool,
): CrewlightClient {
  return {
    dashboardCapabilities: client.dashboardCapabilities?.bind(client),
    sessions: () => client.sessions(),
    emit: async (event) => {
      // A request that timed out may still have been applied. Sharing one id
      // lets the daemon recognise the replayed copy.
      const identified = {
        ...event,
        id: event.id ?? randomUUID(),
        timestamp: event.timestamp ?? Date.now(),
      };
      try {
        return await client.emit(identified);
      } catch (error) {
        if (
          error instanceof DaemonUnreachableError &&
          // Without either, a replay cannot be matched to its session.
          (event.sessionId !== undefined || event.projectPath !== undefined) &&
          (await spool.enqueue(identified))
        ) {
          throw new EventSpooledError();
        }
        throw error;
      }
    },
  };
}
