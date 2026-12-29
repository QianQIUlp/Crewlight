import { SessionStore } from "@core/session-store";
import type { AgentActivity, AgentStatus } from "@core/types";

import { mapClaudeEvent } from "../../../../packages/adapters/claude-code/src/map-claude-event";
import {
  playSession,
  SESSION_COUNT,
  summarize,
  type SimulationSummary,
} from "./simulation";

/** Everything here is computed by Crewlight's own code when the site is built. */

interface TraceStep {
  activity: AgentActivity;
  status: AgentStatus;
}

const TRACE: readonly TraceStep[] = [
  {
    activity: { kind: "tool_started", callId: "read", toolName: "Read" },
    status: "using_tool",
  },
  {
    activity: { kind: "tool_started", callId: "bash", toolName: "Bash" },
    status: "using_tool",
  },
  {
    activity: { kind: "permission_requested", toolName: "Bash" },
    status: "waiting_permission",
  },
  {
    activity: { kind: "tool_finished", callId: "read", toolName: "Read" },
    status: "running",
  },
  {
    activity: { kind: "tool_finished", callId: "bash", toolName: "Bash" },
    status: "running",
  },
];

/** What each model shows after every event of the parallel-tools example. */
export function traceStatuses(): {
  lastEvent: AgentStatus[];
  crewlight: AgentStatus[];
} {
  const store = new SessionStore();
  return {
    lastEvent: TRACE.map(({ status }) => status),
    crewlight: TRACE.map(
      ({ activity, status }, index) =>
        store.apply({
          id: `event-${index}`,
          sessionKey: "session:trace",
          source: "claude-code",
          surface: "cli",
          status,
          urgency: "low",
          timestamp: index + 1,
          activity,
        }).status,
    ),
  };
}

export function simulationSummary(): SimulationSummary {
  const outcomes = Array.from({ length: SESSION_COUNT }, (_, index) =>
    playSession(index + 1),
  );
  const summary = summarize(outcomes);
  if (summary.sessionsMissedByCrewlight > 0) {
    throw new Error(
      "The site says Crewlight never hides a waiting prompt, but it just did.",
    );
  }
  return summary;
}

/** A Claude Code hook call with work in it that Crewlight has no use for. */
const HOOK_PAYLOAD = {
  hook_event_name: "PreToolUse",
  session_id: "7c1e0f52",
  cwd: "/work/checkout-api",
  tool_name: "Write",
  tool_use_id: "toolu_01Hq",
  transcript_path: "~/.claude/projects/checkout-api/7c1e0f52.jsonl",
  permission_mode: "default",
  "tool_input.file_path": "src/pricing/discounts.ts",
  "tool_input.content": "export const PARTNER_RATE = 0.62; // not announced",
} as const;

export interface PayloadLine {
  name: string;
  value: string;
  kept: boolean;
}

/** Marks the fields whose value still exists in the event Crewlight creates. */
export function payloadLines(): { input: PayloadLine[]; output: string } {
  const nested = Object.entries(HOOK_PAYLOAD).filter(([name]) =>
    name.startsWith("tool_input."),
  );
  const result = mapClaudeEvent({
    ...Object.fromEntries(
      Object.entries(HOOK_PAYLOAD).filter(([name]) => !name.includes(".")),
    ),
    tool_input: Object.fromEntries(
      nested.map(([name, value]) => [name.slice("tool_input.".length), value]),
    ),
  });
  if (result.kind !== "event") {
    throw new Error("The sample hook payload was not accepted.");
  }
  const output = JSON.stringify(result.event, null, 2);
  return {
    input: Object.entries(HOOK_PAYLOAD).map(([name, value]) => ({
      name,
      value,
      kept: output.includes(JSON.stringify(value)),
    })),
    output,
  };
}
