import type { AgentActivity } from "./types.js";
import type { WorkSnapshot } from "./unfinished-session.js";

const MAIN_SCOPE = "";
const OPEN_CALL_LIMIT = 256;
const PERMISSION_WAIT_LIMIT = 64;
const SCOPE_LIMIT = 64;
const CLOSED_CALL_LIMIT = 256;

interface OpenCall {
  openedAt: number;
  toolName?: string;
}

interface PermissionWait {
  /** Open calls that may own the prompt. It is answered once all have closed. */
  candidates: Set<string>;
  clearedByNextTool: boolean;
  /** A candidate has closed, so an equal request is a new prompt. */
  narrowed: boolean;
  requestedAt: number;
  toolName?: string;
}

interface Scope {
  calls: Map<string, OpenCall>;
  settledAt: number;
  waits: PermissionWait[];
}

export interface LedgerApplyOptions {
  /** The main turn ended normally, so every batch signal it owed has arrived. */
  turnCompleted?: boolean;
}

/**
 * Tracks the unfinished work of one session: open tool calls and unanswered
 * permission prompts, separately for the main agent and each subagent.
 *
 * Platforms do not say which call a prompt belongs to, nor when it is answered.
 * A prompt is therefore kept until every call that could own it has closed: it
 * may be shown slightly too long, but it is never dropped because an unrelated
 * call finished first.
 */
export class WorkLedger {
  readonly #scopes = new Map<string, Scope>();
  /** Closed calls, so a start delivered after its own finish is not reopened. */
  readonly #closed = new Set<string>();
  /** A prompt seen without knowing which agent raised it. */
  #observed: Set<string> | undefined;
  #allSettledAt = 0;
  #mainToolUsed = false;
  #signals: "batched" | "coarse" | undefined;
  readonly #presumedCoarse: boolean;

  constructor(options: { coarseSignals?: boolean } = {}) {
    this.#presumedCoarse = options.coarseSignals === true;
  }

  /**
   * What this session's hooks proved to report: "batched" once a finished batch
   * was seen, "coarse" once a completed turn had none although it ran a tool.
   */
  get signals(): "batched" | "coarse" | undefined {
    return this.#signals;
  }

  static restore(
    snapshot: WorkSnapshot,
    now: number,
    options: { coarseSignals?: boolean } = {},
  ): WorkLedger {
    const ledger = new WorkLedger(options);
    // A clock that was set back must not make new events look late.
    const past = (timestamp: number) => Math.min(timestamp, now);
    for (const {
      id = MAIN_SCOPE,
      settledAt,
      calls,
      waits,
    } of snapshot.scopes) {
      ledger.#scopes.set(id, {
        settledAt: past(settledAt),
        calls: new Map(
          calls.map(({ id: callId, openedAt, toolName }) => [
            callId,
            { openedAt: past(openedAt), ...(toolName ? { toolName } : {}) },
          ]),
        ),
        waits: waits.map(({ candidates, requestedAt, toolName, ...wait }) => ({
          ...wait,
          candidates: new Set(candidates),
          requestedAt: past(requestedAt),
          ...(toolName ? { toolName } : {}),
        })),
      });
    }
    if (snapshot.observed) {
      ledger.#observed = new Set(
        snapshot.observed.map(({ scopeId, callId }) =>
          callKey(scopeId ?? MAIN_SCOPE, callId),
        ),
      );
    }
    ledger.#signals = snapshot.signals;
    return ledger;
  }

  snapshot(): WorkSnapshot {
    return {
      scopes: [...this.#scopes].map(([key, scope]) => ({
        ...(key === MAIN_SCOPE ? {} : { id: key }),
        settledAt: Math.max(scope.settledAt, this.#allSettledAt),
        calls: [...scope.calls].map(([id, call]) => ({ id, ...call })),
        waits: scope.waits.map((wait) => ({
          ...wait,
          candidates: [...wait.candidates],
        })),
      })),
      ...(this.#observed
        ? {
            observed: [...this.#observed].map((key) => {
              const [scopeId, callId] = JSON.parse(key) as [string, string];
              return { ...(scopeId === MAIN_SCOPE ? {} : { scopeId }), callId };
            }),
          }
        : {}),
      ...(this.#signals ? { signals: this.#signals } : {}),
    };
  }

  get waiting(): boolean {
    return (
      this.#observed !== undefined ||
      [...this.#scopes.values()].some((scope) => scope.waits.length > 0)
    );
  }

  get busy(): boolean {
    return [...this.#scopes.values()].some((scope) => scope.calls.size > 0);
  }

  /** Returns whether the activity raised a permission prompt not seen before. */
  apply(
    activity: AgentActivity,
    at: number,
    options: LedgerApplyOptions = {},
  ): boolean {
    const key = activity.scopeId ?? MAIN_SCOPE;

    if (activity.kind === "permission_observed") {
      return this.#observePermission();
    }
    if (activity.kind === "permission_requested") {
      return this.#requestPermission(key, activity, at);
    }
    // With nothing left to attribute it to, any progress answers the prompt.
    if (this.#observed?.size === 0) {
      this.#observed = undefined;
    }

    switch (activity.kind) {
      case "tool_started":
        this.#startTool(key, activity, at);
        break;
      case "tool_finished":
        this.#finishTool(key, activity);
        break;
      case "batch_settled":
        this.#signals = "batched";
        this.#settle(key, at);
        break;
      case "turn_started":
      case "turn_settled":
        this.#settleTurn(key, at, options.turnCompleted === true);
        break;
      case "all_settled":
        this.#settleAll(at);
        break;
    }
    return false;
  }

  #observePermission(): boolean {
    if (this.waiting) {
      return false;
    }
    this.#observed = new Set(
      [...this.#scopes].flatMap(([key, scope]) =>
        [...scope.calls.keys()].map((callId) => callKey(key, callId)),
      ),
    );
    return true;
  }

  #requestPermission(
    key: string,
    activity: AgentActivity,
    at: number,
  ): boolean {
    const scope = this.#scope(key);
    if (at < Math.max(scope.settledAt, this.#allSettledAt)) {
      return false;
    }

    const candidates = new Set(
      [...scope.calls]
        .filter(
          ([, call]) =>
            activity.toolName === undefined ||
            call.toolName === undefined ||
            call.toolName === activity.toolName,
        )
        .map(([callId]) => callId),
    );
    // Hooks registered twice report one prompt twice.
    const known = scope.waits.some(
      (wait) =>
        !wait.narrowed &&
        wait.toolName === activity.toolName &&
        wait.candidates.size === candidates.size &&
        [...candidates].every((callId) => wait.candidates.has(callId)),
    );
    if (known || scope.waits.length >= PERMISSION_WAIT_LIMIT) {
      return false;
    }

    scope.waits.push({
      candidates,
      clearedByNextTool: activity.clearedByNextTool === true,
      narrowed: false,
      requestedAt: at,
      ...(activity.toolName ? { toolName: activity.toolName } : {}),
    });
    return true;
  }

  #startTool(key: string, activity: AgentActivity, at: number): void {
    const { callId, toolName } = activity;
    const scope = this.#scope(key);
    if (
      at < Math.max(scope.settledAt, this.#allSettledAt) ||
      (callId !== undefined && this.#closed.has(callKey(key, callId)))
    ) {
      return;
    }

    this.#mainToolUsed ||= key === MAIN_SCOPE;
    if (callId === undefined || !scope.calls.has(callId)) {
      this.#answerByNextTool(key, scope);
    }
    if (callId !== undefined && !scope.calls.has(callId)) {
      scope.calls.set(callId, {
        openedAt: at,
        ...(toolName ? { toolName } : {}),
      });
      this.#evictOpenCall();
    }
  }

  /** Without a report of denied calls, moving on is the only answer. */
  #answerByNextTool(key: string, scope: Scope): void {
    const answered = scope.waits.filter(
      (wait) => wait.clearedByNextTool || this.#coarse,
    );
    scope.waits = scope.waits.filter((wait) => !answered.includes(wait));
    for (const { candidates } of answered) {
      // The only call it can have been is over too. Left open, it would hold
      // the next prompt for the same tool.
      if (candidates.size === 1) {
        this.#closeCall(key, scope, [...candidates][0]!);
      }
    }
  }

  /** Bounds calls whose end was never reported, sparing any open prompt. */
  #evictOpenCall(): void {
    let count = 0;
    let oldest: { callId: string; openedAt: number; scope: Scope } | undefined;
    for (const [key, scope] of this.#scopes) {
      count += scope.calls.size;
      for (const [callId, { openedAt }] of scope.calls) {
        if (
          (oldest === undefined || openedAt < oldest.openedAt) &&
          !scope.waits.some((wait) => wait.candidates.has(callId)) &&
          !this.#observed?.has(callKey(key, callId))
        ) {
          oldest = { callId, openedAt, scope };
        }
      }
    }
    if (count > OPEN_CALL_LIMIT) {
      oldest?.scope.calls.delete(oldest.callId);
    }
  }

  #finishTool(key: string, activity: AgentActivity): void {
    const { callId, toolName } = activity;
    this.#mainToolUsed ||= key === MAIN_SCOPE;
    const scope = this.#scope(key);
    if (callId !== undefined) {
      this.#closeCall(key, scope, callId);
    }

    // A prompt without a known call can only be matched by its tool name.
    scope.waits = scope.waits.filter(
      (wait) =>
        (callId !== undefined && wait.candidates.size > 0) ||
        !(
          toolName === undefined ||
          wait.toolName === undefined ||
          wait.toolName === toolName
        ),
    );
  }

  #closeCall(key: string, scope: Scope, callId: string): void {
    const closed = callKey(key, callId);
    scope.calls.delete(callId);
    scope.waits = scope.waits.filter((wait) => {
      if (wait.candidates.delete(callId)) {
        wait.narrowed = true;
        return wait.candidates.size > 0;
      }
      return true;
    });
    if (this.#observed?.delete(closed) && this.#observed.size === 0) {
      this.#observed = undefined;
    }

    this.#closed.add(closed);
    if (this.#closed.size > CLOSED_CALL_LIMIT) {
      const [oldest] = this.#closed;
      this.#closed.delete(oldest!);
    }
  }

  #settleTurn(key: string, at: number, completed: boolean): void {
    if (key !== MAIN_SCOPE) {
      this.#settle(key, at);
      return;
    }

    // Every completed turn that ran a tool also reports a settled batch. If it
    // never did, an older hook setup is installed: subagent endings are missing
    // too, so the end of the turn is the last reliable cleanup point.
    if (completed && this.#mainToolUsed && this.#signals === undefined) {
      this.#signals = "coarse";
    }
    this.#mainToolUsed = false;

    if (this.#coarse) {
      this.#settleAll(at);
    } else {
      this.#settle(key, at);
    }
  }

  get #coarse(): boolean {
    return this.#signals ? this.#signals === "coarse" : this.#presumedCoarse;
  }

  #settle(key: string, at: number): void {
    const scope = this.#scope(key);
    scope.settledAt = Math.max(scope.settledAt, at);
    for (const [callId, call] of [...scope.calls]) {
      if (call.openedAt <= at) {
        this.#closeCall(key, scope, callId);
      }
    }
    scope.waits = scope.waits.filter((wait) => wait.requestedAt > at);
  }

  #settleAll(at: number): void {
    this.#allSettledAt = Math.max(this.#allSettledAt, at);
    for (const key of [...this.#scopes.keys()]) {
      this.#settle(key, at);
    }
    this.#observed = undefined;
  }

  #scope(key: string): Scope {
    const existing = this.#scopes.get(key);
    if (existing) {
      return existing;
    }

    if (this.#scopes.size >= SCOPE_LIMIT) {
      const others = [...this.#scopes].filter(
        ([other]) => other !== MAIN_SCOPE,
      );
      const [evicted] =
        others.find(
          ([, scope]) => scope.calls.size === 0 && scope.waits.length === 0,
        ) ??
        others.find(([, scope]) => scope.waits.length === 0) ??
        others[0]!;
      this.#scopes.delete(evicted);
    }
    const scope: Scope = { calls: new Map(), settledAt: 0, waits: [] };
    this.#scopes.set(key, scope);
    return scope;
  }
}

function callKey(scope: string, callId: string): string {
  return JSON.stringify([scope, callId]);
}
