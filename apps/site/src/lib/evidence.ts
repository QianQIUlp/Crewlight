import { SessionStore } from "@core/session-store";
import type { AgentActivity, AgentStatus } from "@core/types";

import { FILE_PATH, HOOK_FIELDS, keep, SAMPLE_CONTENT } from "./payload";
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

export interface PayloadLine {
  name: string;
  value: string;
  kept: boolean;
}

/** Marks the fields whose value still exists in the event Crewlight creates. */
export function payloadLines(): PayloadLine[] {
  const output = keep(SAMPLE_CONTENT);
  return Object.entries({
    ...HOOK_FIELDS,
    "tool_input.file_path": FILE_PATH,
  }).map(([name, value]) => ({
    name,
    value,
    kept: output.includes(JSON.stringify(value)),
  }));
}
