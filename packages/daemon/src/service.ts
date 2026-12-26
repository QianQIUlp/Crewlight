import {
  evaluateAttention,
  normalizeAgentEvent,
  SessionStore,
  type AgentEvent,
  type AgentEventInput,
  type AgentSession,
} from "@crewlight/core";
import { ConsoleNotifier, type Notifier } from "@crewlight/notifier";

import {
  RECOVERY_MAX_AGE_MS,
  type SessionRecovery,
} from "./session-recovery.js";
import type { ListeningAddress } from "./state-dir.js";

/** The daemon is stopping, so an event could no longer be saved. */
export class ServiceClosedError extends Error {}

export interface IngestResult {
  applied: boolean;
  event: AgentEvent;
  session: AgentSession;
}

export class CrewlightService {
  readonly #notifier: Notifier;
  readonly #recovery: SessionRecovery | undefined;
  readonly #sessions: SessionStore;
  #closed = false;

  constructor(
    options: {
      notifier?: Notifier;
      recovery?: SessionRecovery;
      sessions?: SessionStore;
    } = {},
  ) {
    this.#notifier = options.notifier ?? new ConsoleNotifier();
    this.#recovery = options.recovery;
    this.#sessions = options.sessions ?? new SessionStore();
  }

  /**
   * Reads the sessions saved by the previous daemon on this address, silently.
   * Before this process listens there, that daemon can still change them.
   */
  async restore(listening: ListeningAddress): Promise<void> {
    if (this.#recovery) {
      this.#sessions.restoreUnfinished(await this.#recovery.open(listening), {
        maxAgeMs: RECOVERY_MAX_AGE_MS,
        now: Date.now(),
      });
    }
  }

  /** Refuses further events and waits until the accepted ones are saved. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#recovery?.close();
  }

  /**
   * Resolves once the resulting state is saved: a blocked or finished agent may
   * send nothing further, so an acknowledged event must survive a crash.
   */
  async ingest(input: AgentEventInput): Promise<IngestResult> {
    if (this.#closed) {
      throw new ServiceClosedError("The Crewlight daemon is stopping");
    }
    const event = normalizeAgentEvent(input);
    const previousSession = this.#sessions.get(event.sessionKey);
    const wasUnfinished = this.#sessions.isUnfinished(event.sessionKey);
    const { applied, promptRaised, session, turnEnded } =
      this.#sessions.applyWithResult(event);

    if (applied) {
      const attention = evaluateAttention({
        currentSession: session,
        previousSession,
        event,
        now: Date.now(),
        ...(promptRaised ? { promptRaised } : {}),
        ...(turnEnded ? { turnEnded } : {}),
      });
      try {
        if (attention.shouldNotify && attention.notificationKind) {
          const delivery = this.#notifier.notify({
            event,
            kind: attention.notificationKind,
            session,
          });
          if (delivery) {
            void delivery.catch(() => undefined);
          }
        }
      } catch {
        // Notification failures must not change an already-applied ingest.
      }
    }

    if (
      applied &&
      (wasUnfinished || this.#sessions.isUnfinished(event.sessionKey))
    ) {
      await this.#recovery?.save(() => this.#sessions.exportUnfinished());
    }

    return { applied, event, session };
  }

  listSessions(): AgentSession[] {
    return this.#sessions.list();
  }
}
