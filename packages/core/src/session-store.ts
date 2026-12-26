import type {
  AgentActivity,
  AgentEvent,
  AgentSession,
  AgentSource,
  AgentStatus,
} from "./types.js";
import {
  unfinishedSessionSchema,
  type UnfinishedSession,
} from "./unfinished-session.js";
import { WorkLedger } from "./work-ledger.js";

const ACTIVE_STATUSES = new Set<AgentStatus>([
  "running",
  "using_tool",
  "waiting_input",
  "waiting_permission",
]);

const TERMINAL_LIKE_STATUSES = new Set<AgentStatus>([
  "completed",
  "failed",
  "rate_limited",
]);
const TERMINAL_HIDING_STATUSES = new Set<AgentStatus>(["idle", "unknown"]);
const RECENT_EVENT_ID_LIMIT = 32;
const DEFAULT_SESSION_LIMIT = 1_000;
const DEFAULT_STABLE_EVENT_ID_LIMIT = 100_000;
const STABLE_EVENT_ID_PREFIX = "stable:";

export interface SessionApplyResult {
  applied: boolean;
  /** The event raised a permission prompt that was not already open. */
  promptRaised?: true;
  session: AgentSession;
  /** The event ended the main turn, even if other work hides that status. */
  turnEnded?: true;
}

export interface SessionStoreOptions {
  sessionLimit?: number;
  stableEventIdLimit?: number;
}

type DescriptiveField =
  | "sessionId"
  | "projectPath"
  | "workspaceName"
  | "taskTitle"
  | "remoteAlias";

/** The main agent's own turn, independent of unfinished work beside it. */
interface TurnState {
  completedAt?: number;
  error?: string;
  startedAt?: number;
  status: AgentStatus;
  /** Newest event about the main turn. An older one must not move it back. */
  updatedAt: number;
}

interface SessionWork {
  ledger: WorkLedger;
  turn: TurnState;
}

export class SessionStore {
  readonly #recentEventIds = new Map<string, string[]>();
  readonly #sessions = new Map<string, AgentSession>();
  readonly #sessionLimit: number;
  readonly #stableEventIdLimit: number;
  readonly #stableEventIds = new Map<string, Set<string>>();
  readonly #work = new Map<string, SessionWork>();
  /** Sources whose installed hooks were last seen not to report batches. */
  readonly #coarseSources = new Set<AgentSource>();
  #stableEventIdCount = 0;

  constructor(options: SessionStoreOptions = {}) {
    this.#sessionLimit = positiveIntegerOption(
      options.sessionLimit,
      DEFAULT_SESSION_LIMIT,
      "sessionLimit",
    );
    this.#stableEventIdLimit = positiveIntegerOption(
      options.stableEventIdLimit,
      DEFAULT_STABLE_EVENT_ID_LIMIT,
      "stableEventIdLimit",
    );
  }

  apply(event: AgentEvent): AgentSession {
    return this.applyWithResult(event).session;
  }

  applyWithResult(event: AgentEvent): SessionApplyResult {
    const current = this.#sessions.get(event.sessionKey);
    const recentEventIds = this.#recentEventIds.get(event.sessionKey);
    const stableEventIds = this.#stableEventIds.get(event.sessionKey);
    const stableEventId = isStableEventId(event.id);

    const previousWork = this.#work.get(event.sessionKey);
    const duplicate = stableEventId
      ? stableEventIds?.has(event.id) === true
      : recentEventIds?.includes(event.id) === true;
    const previousTurn = previousWork?.turn;
    const aboutTurn =
      concernsTurn(event) && event.timestamp >= (previousTurn?.updatedAt ?? 0);

    if (
      current &&
      (duplicate ||
        (event.activity === undefined &&
          (!aboutTurn ||
            hidesTerminalTurn(previousTurn?.status, event.status))))
    ) {
      return { applied: false, session: current };
    }

    const ledger =
      previousWork?.ledger ??
      new WorkLedger({ coarseSignals: this.#coarseSources.has(event.source) });
    const activity = event.activity ?? impliedActivity(event.status);
    const promptRaised =
      activity !== undefined &&
      ledger.apply(activity, event.timestamp, {
        turnCompleted: event.status === "completed",
      });
    this.#learnSignals(event.source, ledger);
    // Any other event may still open or close work beside the turn.
    const turn = aboutTurn
      ? advanceTurn(previousTurn, event)
      : (previousTurn ?? { status: "unknown", updatedAt: 0 });
    const turnEnded =
      TERMINAL_LIKE_STATUSES.has(turn.status) &&
      turn.status !== previousTurn?.status;
    const status = visibleStatus(turn, ledger);
    const active = ACTIVE_STATUSES.has(status);
    const newest = event.timestamp >= (current?.lastEventAt ?? 0);
    // Under concurrency an event may not be what the session status is about.
    const describesStatus =
      event.status === status && (status === turn.status ? aboutTurn : newest);
    const title = describesStatus
      ? event.title
      : current?.status === status
        ? current.title
        : undefined;
    const lastMessage =
      (describesStatus ? event.message : undefined) ?? current?.lastMessage;

    // Late and subagent events may fill gaps but not relabel the session: a
    // subagent can work in a different directory.
    const describe = (key: DescriptiveField): Partial<AgentSession> => {
      const value = aboutTurn
        ? (event[key] ?? current?.[key])
        : (current?.[key] ?? event[key]);
      return value ? { [key]: value } : {};
    };

    const session: AgentSession = {
      sessionKey: event.sessionKey,
      source: event.source,
      surface: event.surface,
      status,
      lastEventAt: Math.max(event.timestamp, current?.lastEventAt ?? 0),
      ...describe("sessionId"),
      ...describe("projectPath"),
      ...describe("workspaceName"),
      ...describe("taskTitle"),
      ...(title ? { title } : {}),
      ...(lastMessage ? { lastMessage } : {}),
      ...describe("remoteAlias"),
      ...(turn.startedAt !== undefined ? { startedAt: turn.startedAt } : {}),
      ...(!active && turn.completedAt !== undefined
        ? { completedAt: turn.completedAt }
        : {}),
      ...(!active && turn.error !== undefined ? { error: turn.error } : {}),
    };

    this.#work.set(event.sessionKey, { ledger, turn });
    this.#sessions.set(event.sessionKey, session);
    if (stableEventId) {
      const nextStableEventIds = stableEventIds ?? new Set<string>();
      if (!nextStableEventIds.has(event.id)) {
        nextStableEventIds.add(event.id);
        this.#stableEventIdCount += 1;
      }
      this.#stableEventIds.set(event.sessionKey, nextStableEventIds);
    } else {
      const nextEventIds = [...(recentEventIds ?? []), event.id];
      if (nextEventIds.length > RECENT_EVENT_ID_LIMIT) {
        nextEventIds.splice(0, nextEventIds.length - RECENT_EVENT_ID_LIMIT);
      }
      this.#recentEventIds.set(event.sessionKey, nextEventIds);
    }
    this.#evictToLimits(event.sessionKey);
    return {
      applied: true,
      session,
      ...(promptRaised ? { promptRaised } : {}),
      ...(turnEnded ? { turnEnded } : {}),
    };
  }

  /** One hook setup usually serves every session of a source. */
  #learnSignals(source: AgentSource, ledger: WorkLedger): void {
    if (ledger.signals === "coarse") {
      this.#coarseSources.add(source);
    } else if (ledger.signals === "batched") {
      this.#coarseSources.delete(source);
    }
  }

  #evictToLimits(justWrittenSessionKey: string): void {
    while (this.#sessions.size > this.#sessionLimit) {
      const oldestSessionKey = this.#oldestSessionKey(justWrittenSessionKey);
      if (oldestSessionKey === undefined) {
        break;
      }
      this.#deleteSession(oldestSessionKey);
    }

    while (this.#stableEventIdCount > this.#stableEventIdLimit) {
      const oldestSessionKey = this.#oldestSessionKey(
        justWrittenSessionKey,
        (sessionKey) => (this.#stableEventIds.get(sessionKey)?.size ?? 0) > 0,
      );
      if (oldestSessionKey === undefined) {
        break;
      }
      this.#deleteSession(oldestSessionKey);
    }
  }

  #oldestSessionKey(
    justWrittenSessionKey: string,
    include: (sessionKey: string) => boolean = () => true,
  ): string | undefined {
    let oldestEntry: [string, AgentSession] | undefined;
    for (const entry of this.#sessions.entries()) {
      if (!include(entry[0])) {
        continue;
      }
      if (
        oldestEntry === undefined ||
        isOlderForEviction(entry, oldestEntry, justWrittenSessionKey)
      ) {
        oldestEntry = entry;
      }
    }

    return oldestEntry?.[0];
  }

  #deleteSession(sessionKey: string): void {
    this.#sessions.delete(sessionKey);
    this.#recentEventIds.delete(sessionKey);
    this.#work.delete(sessionKey);
    const stableEventIds = this.#stableEventIds.get(sessionKey);
    if (stableEventIds !== undefined) {
      this.#stableEventIdCount -= stableEventIds.size;
      this.#stableEventIds.delete(sessionKey);
    }
  }

  /** Whether losing this session now would lose work still in progress. */
  isUnfinished(sessionKey: string): boolean {
    const session = this.#sessions.get(sessionKey);
    return (
      session !== undefined &&
      (ACTIVE_STATUSES.has(session.status) ||
        this.#work.get(sessionKey)?.ledger.busy === true)
    );
  }

  exportUnfinished(): UnfinishedSession[] {
    return this.list()
      .filter(({ sessionKey }) => this.isUnfinished(sessionKey))
      .map((session) => {
        const { ledger, turn } = this.#work.get(session.sessionKey)!;
        const { error: _error, ...safeTurn } = turn;
        return {
          session: {
            sessionKey: session.sessionKey,
            source: session.source,
            surface: session.surface,
            lastEventAt: session.lastEventAt,
            ...(session.sessionId ? { sessionId: session.sessionId } : {}),
            ...(session.projectPath
              ? { projectPath: session.projectPath }
              : {}),
            ...(session.workspaceName
              ? { workspaceName: session.workspaceName }
              : {}),
            ...(session.remoteAlias
              ? { remoteAlias: session.remoteAlias }
              : {}),
          },
          turn: safeTurn,
          work: ledger.snapshot(),
        };
      });
  }

  /**
   * Adds sessions exported by an earlier process. Entries come from disk, so
   * anything invalid, outdated or already known is skipped.
   */
  restoreUnfinished(
    entries: readonly unknown[],
    options: { maxAgeMs: number; now: number },
  ): void {
    const { maxAgeMs, now } = options;
    for (const entry of entries) {
      const parsed = unfinishedSessionSchema.safeParse(entry);
      if (
        !parsed.success ||
        now - parsed.data.session.lastEventAt > maxAgeMs ||
        this.#sessions.has(parsed.data.session.sessionKey)
      ) {
        continue;
      }
      const { session, turn, work } = parsed.data;
      const ledger = WorkLedger.restore(work, now, {
        coarseSignals: this.#coarseSources.has(session.source),
      });
      this.#learnSignals(session.source, ledger);
      const status = visibleStatus(turn, ledger);
      this.#work.set(session.sessionKey, {
        ledger,
        turn: { ...turn, updatedAt: Math.min(turn.updatedAt, now) },
      });
      this.#sessions.set(session.sessionKey, {
        ...session,
        status,
        lastEventAt: Math.min(session.lastEventAt, now),
        ...(turn.startedAt !== undefined ? { startedAt: turn.startedAt } : {}),
        ...(!ACTIVE_STATUSES.has(status) && turn.completedAt !== undefined
          ? { completedAt: turn.completedAt }
          : {}),
        recovered: true,
      });
      this.#evictToLimits(session.sessionKey);
    }
  }

  get(sessionKey: string): AgentSession | undefined {
    return this.#sessions.get(sessionKey);
  }

  list(): AgentSession[] {
    return [...this.#sessions.values()].sort((left, right) => {
      if (left.lastEventAt !== right.lastEventAt) {
        return right.lastEventAt - left.lastEventAt;
      }
      return compareSessionKeys(left.sessionKey, right.sessionKey);
    });
  }
}

function hidesTerminalTurn(
  current: AgentStatus | undefined,
  next: AgentStatus,
): boolean {
  return (
    current !== undefined &&
    TERMINAL_LIKE_STATUSES.has(current) &&
    TERMINAL_HIDING_STATUSES.has(next)
  );
}

function impliedActivity(status: AgentStatus): AgentActivity | undefined {
  return TERMINAL_LIKE_STATUSES.has(status)
    ? { kind: "turn_settled" }
    : undefined;
}

/** Work beside the main agent says nothing about the main agent's turn. */
function concernsTurn({ activity }: AgentEvent): boolean {
  return (
    activity?.scopeId === undefined && activity?.kind !== "permission_observed"
  );
}

function nextTurnStatus(
  current: AgentStatus | undefined,
  event: AgentEvent,
): AgentStatus {
  const { activity } = event;

  if (hidesTerminalTurn(current, event.status)) {
    return current!;
  }
  if (
    activity?.kind === "permission_requested" ||
    (activity?.kind === "tool_started" && activity.callId !== undefined)
  ) {
    // The ledger supplies the more specific status while the work is open.
    return "running";
  }
  return event.status;
}

function advanceTurn(
  current: TurnState | undefined,
  event: AgentEvent,
): TurnState {
  const { timestamp } = event;
  const status = nextTurnStatus(current?.status, event);
  if (current && status === current.status) {
    // Repeated terminal reports keep the first timestamp and newest detail.
    const error =
      event.status === status ? turnError(status, event) : undefined;
    return { ...current, updatedAt: timestamp, ...(error ? { error } : {}) };
  }

  const active = ACTIVE_STATUSES.has(status);
  const terminal = TERMINAL_LIKE_STATUSES.has(status);
  const reopening =
    current !== undefined && TERMINAL_LIKE_STATUSES.has(current.status);
  const startedAt = active
    ? reopening
      ? timestamp
      : (current?.startedAt ?? timestamp)
    : current?.startedAt;
  const completedAt = terminal
    ? timestamp
    : active
      ? undefined
      : current?.completedAt;
  const error =
    turnError(status, event) ??
    (active || status === "completed" ? undefined : current?.error);
  return {
    status,
    updatedAt: timestamp,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(error ? { error } : {}),
  };
}

function turnError(status: AgentStatus, event: AgentEvent): string | undefined {
  if (status === "failed") {
    return event.message ?? event.title ?? "Agent failed";
  }
  if (status === "rate_limited") {
    return event.message ?? event.title ?? "Agent rate limited";
  }
  return undefined;
}

function visibleStatus(turn: TurnState, ledger: WorkLedger): AgentStatus {
  if (ledger.waiting) {
    return "waiting_permission";
  }
  const mayBeRunning = turn.status === "running" || turn.status === "unknown";
  return mayBeRunning && ledger.busy ? "using_tool" : turn.status;
}

function positiveIntegerOption(
  value: number | undefined,
  defaultValue: number,
  name: string,
): number {
  const resolved = value ?? defaultValue;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return resolved;
}

function isStableEventId(eventId: string): boolean {
  return eventId.startsWith(STABLE_EVENT_ID_PREFIX);
}

function isOlderForEviction(
  candidate: [string, AgentSession],
  currentOldest: [string, AgentSession],
  justWrittenSessionKey: string,
): boolean {
  const [candidateKey, candidateSession] = candidate;
  const [currentKey, currentSession] = currentOldest;

  if (candidateSession.lastEventAt !== currentSession.lastEventAt) {
    return candidateSession.lastEventAt < currentSession.lastEventAt;
  }

  const candidateWasJustWritten = candidateKey === justWrittenSessionKey;
  const currentWasJustWritten = currentKey === justWrittenSessionKey;
  if (candidateWasJustWritten !== currentWasJustWritten) {
    return !candidateWasJustWritten;
  }

  return compareSessionKeys(candidateKey, currentKey) < 0;
}

function compareSessionKeys(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}
