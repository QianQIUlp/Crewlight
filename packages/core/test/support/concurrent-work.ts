import type { AgentActivity, AgentStatus } from "../../src/index.js";

/** What a real session is doing, including facts no hook ever reports. */
export interface GroundTruth {
  /** Prompts on screen right now, waiting for the user. */
  unanswered: number;
  /** Prompts whose own call has not been reported closed yet. */
  unresolved: number;
  /** Prompts that some same-tool call of their batch could still explain. */
  explainable: number;
  finished: boolean;
}

export interface SimulatedStep {
  activity?: AgentActivity;
  status?: AgentStatus;
  truth: GroundTruth;
}

export interface SimulationOptions {
  distinctTools: boolean;
  seed: number;
  subagents: number;
}

type CallState = "queued" | "open" | "asking" | "running" | "denied" | "closed";

interface Call {
  id: string;
  needsPermission: boolean;
  prompted: boolean;
  state: CallState;
  tool: string;
}

interface Agent {
  batch: Call[];
  batchesLeft: number;
  done: boolean;
  scopeId?: string;
  started: boolean;
}

const TOOLS = ["Bash", "Read", "Edit", "WebFetch"];

export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Interleaves one main agent with background subagents that may outlive its
 * turn. Every agent runs batches of parallel tool calls; a call may prompt, be
 * approved or denied, then succeed or fail. Approval, denial and the end of a
 * denied call produce steps without an event, exactly as the platform does.
 */
export function* simulateSession(
  options: SimulationOptions,
): Generator<SimulatedStep> {
  const random = createRandom(options.seed);
  const chance = (probability: number) => random() < probability;
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(random() * items.length)]!;
  let nextCall = 0;

  const createBatch = (): Call[] =>
    Array.from({ length: 1 + Math.floor(random() * 3) }, (_, index) => ({
      id: `call-${++nextCall}`,
      needsPermission: chance(0.4),
      prompted: false,
      state: "queued" as const,
      tool: options.distinctTools ? TOOLS[index]! : pick(TOOLS.slice(0, 2)),
    }));
  const createAgent = (scopeId?: string): Agent => ({
    batch: [],
    batchesLeft: 1 + Math.floor(random() * 3),
    done: false,
    started: scopeId !== undefined,
    ...(scopeId ? { scopeId } : {}),
  });

  const main = createAgent();
  const agents = [
    main,
    ...Array.from({ length: options.subagents }, (_, index) =>
      createAgent(`agent-${index + 1}`),
    ),
  ];

  const truth = (): GroundTruth => {
    const calls = agents.flatMap((agent) => agent.batch);
    const prompts = agents.flatMap((agent) =>
      agent.batch
        .filter((call) => call.prompted)
        .map((call) => ({ call, batch: agent.batch })),
    );
    return {
      unanswered: calls.filter((call) => call.state === "asking").length,
      unresolved: prompts.filter(({ call }) => call.state !== "closed").length,
      explainable: prompts.filter(({ call, batch }) =>
        batch.some(
          (other) => other.tool === call.tool && other.state !== "closed",
        ),
      ).length,
      finished: agents.every((agent) => agent.done),
    };
  };

  const step = (agent: Agent): Omit<SimulatedStep, "truth"> => {
    const scope = agent.scopeId ? { scopeId: agent.scopeId } : {};
    if (!agent.started) {
      agent.started = true;
      return { status: "running", activity: { kind: "turn_started" } };
    }

    const pending = agent.batch.filter(
      (call) => call.state !== "closed" && call.state !== "denied",
    );
    if (pending.length > 0) {
      const call = pick(pending);
      const details = { ...scope, callId: call.id, toolName: call.tool };
      switch (call.state) {
        case "queued":
          call.state = "open";
          return {
            status: "using_tool",
            activity: { kind: "tool_started", ...details },
          };
        case "open":
          if (call.needsPermission && !call.prompted) {
            call.prompted = true;
            call.state = "asking";
            return {
              status: "waiting_permission",
              activity: {
                kind: "permission_requested",
                ...scope,
                toolName: call.tool,
              },
            };
          }
          call.state = "running";
          return {};
        case "asking":
          call.state = chance(0.7) ? "running" : "denied";
          return {};
        default:
          call.state = "closed";
          return {
            status: "running",
            activity: { kind: "tool_finished", ...details },
          };
      }
    }

    if (agent.batch.length > 0) {
      agent.batch = [];
      return {
        status: "running",
        activity: { kind: "batch_settled", ...scope },
      };
    }
    if (agent.batchesLeft > 0) {
      agent.batchesLeft -= 1;
      agent.batch = createBatch();
      return {};
    }
    agent.done = true;
    return {
      status: agent === main ? "completed" : "running",
      activity: { kind: "turn_settled", ...scope },
    };
  };

  while (agents.some((agent) => !agent.done)) {
    // Subagents only exist once the main turn has begun.
    const runnable = main.started
      ? agents.filter((agent) => !agent.done)
      : [main];
    const result = step(pick(runnable));
    yield { ...result, truth: truth() };
  }
}
