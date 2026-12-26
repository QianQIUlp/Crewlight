import {
  evaluateAttention,
  normalizeAgentEvent,
  SessionStore,
  type AgentEvent,
  type AgentEventInput,
  type AgentSession,
  type NotificationKind,
} from "@crewlight/core";
import { ConsoleNotifier, type Notifier } from "@crewlight/notifier";

import {
  RECOVERY_MAX_AGE_MS,
  type SessionRecovery,
} from "./session-recovery.js";
import type { ListeningAddress } from "./state-dir.js";

/** A client that timed out saves its event while this daemon is running. */
const SPOOL_CHECK_INTERVAL_MS = 5_000;

/** The daemon is stopping, so an event could no longer be saved. */
export class ServiceClosedError extends Error {}

export interface IngestResult {
  applied: boolean;
  event: AgentEvent;
  session: AgentSession;
}

interface SessionChange extends IngestResult {
  previousSession: AgentSession | undefined;
  promptRaised: boolean;
  turnEnded: boolean;
}

/** A change that would have notified live. */
interface Notice {
  change: SessionChange;
  kind: NotificationKind;
}

export class CrewlightService {
  readonly #notifier: Notifier;
  readonly #recovery: SessionRecovery | undefined;
  readonly #sessions: SessionStore;
  #closed = false;
  #replaying: Promise<void> = Promise.resolve();
  #spoolTimer: NodeJS.Timeout | undefined;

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
   * Restores what the previous daemon on this address saved, then catches up
   * with the events it missed. Before this process listens there, that daemon
   * can still change them.
   */
  async restore(listening: ListeningAddress): Promise<void> {
    const recovery = this.#recovery;
    if (!recovery) {
      return;
    }
    this.#sessions.restoreUnfinished(await recovery.open(listening), {
      maxAgeMs: RECOVERY_MAX_AGE_MS,
      now: Date.now(),
    });
    await recovery.acceptSpooledEvents();
    await this.#replay(recovery);
    this.#spoolTimer = setInterval(() => {
      this.#replaying = this.#replay(recovery);
    }, SPOOL_CHECK_INTERVAL_MS);
    this.#spoolTimer.unref();
  }

  /** Refuses further events and waits until the accepted ones are saved. */
  async close(): Promise<void> {
    this.#closed = true;
    clearInterval(this.#spoolTimer);
    await this.#replaying;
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
    const { change, mustSave } = this.#apply(input);
    const kind = notificationKind(change);
    if (kind) {
      this.#notify(kind, change.event, change.session);
    }
    if (mustSave) {
      await this.#save();
    }
    const { applied, event, session } = change;
    return { applied, event, session };
  }

  #apply(input: AgentEventInput): { change: SessionChange; mustSave: boolean } {
    const event = normalizeAgentEvent(input);
    const { sessionKey } = event;
    const previousSession = this.#sessions.get(sessionKey);
    const wasUnfinished = this.#sessions.isUnfinished(sessionKey);
    const { applied, promptRaised, session, turnEnded } =
      this.#sessions.applyWithResult(event);
    const noted =
      applied && this.#recovery?.noteApplied(event, Date.now()) === true;

    return {
      change: {
        applied,
        event,
        previousSession,
        promptRaised: promptRaised === true,
        session,
        turnEnded: turnEnded === true,
      },
      mustSave:
        noted ||
        (applied && (wasUnfinished || this.#sessions.isUnfinished(sessionKey))),
    };
  }

  async #save(): Promise<void> {
    await this.#recovery?.save(() => this.#sessions.exportUnfinished());
  }

  /** Applies saved events silently, then reports only where they led. */
  async #replay(recovery: SessionRecovery): Promise<void> {
    await recovery.replaySpooledEvents(async (events) => {
      // Synchronous up to the save, so no live event falls in between.
      const notices = new Map<string, Notice[]>();
      for (const input of events) {
        const { change } = this.#apply(input);
        const kind = notificationKind(change);
        if (kind) {
          const { sessionKey } = change.session;
          const earlier = notices.get(sessionKey) ?? [];
          notices.set(sessionKey, [...earlier, { change, kind }]);
        }
      }
      for (const [sessionKey, candidates] of notices) {
        this.#notifyLatest(this.#sessions.get(sessionKey), candidates);
      }
      await this.#save();
    });
  }

  /** Of all that happened during an outage, only what still holds is news. */
  #notifyLatest(session: AgentSession | undefined, notices: Notice[]): void {
    if (
      !session ||
      evaluateAttention({ currentSession: session, now: Date.now() })
        .priority === "hidden"
    ) {
      return;
    }
    const latest =
      notices.findLast(
        ({ change }) => change.event.status === session.status,
      ) ??
      // An older subagent prompt hides that the turn ended.
      (session.status === "waiting_permission"
        ? notices.findLast(({ change }) => change.turnEnded)
        : undefined);
    if (latest) {
      this.#notify(latest.kind, latest.change.event, session);
    }
  }

  #notify(
    kind: NotificationKind,
    event: AgentEvent,
    session: AgentSession,
  ): void {
    try {
      const delivery = this.#notifier.notify({ event, kind, session });
      if (delivery) {
        void delivery.catch(() => undefined);
      }
    } catch {
      // Notification failures must not change an already-applied ingest.
    }
  }

  listSessions(): AgentSession[] {
    return this.#sessions.list();
  }
}

function notificationKind(change: SessionChange): NotificationKind | undefined {
  const { applied, session, ...details } = change;
  const attention = evaluateAttention({
    ...details,
    currentSession: session,
    now: Date.now(),
  });
  return applied && attention.shouldNotify
    ? attention.notificationKind
    : undefined;
}
