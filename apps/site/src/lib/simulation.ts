import { SessionStore } from "@core/session-store";
import type { AgentStatus } from "@core/types";

import { simulateSession } from "../../../../packages/core/test/support/concurrent-work";

export const SESSION_COUNT = 2_000;

export interface SessionOutcome {
  /** Moments at which a prompt was on screen, waiting for the user. */
  moments: number;
  /** How many of those moments each model showed as something else. */
  missedByLastEvent: number;
  missedByCrewlight: number;
}

/** One step of a session: is a prompt open, and who shows it? */
export interface SessionMoment {
  waiting: boolean;
  lastEvent: boolean;
  crewlight: boolean;
}

/**
 * Plays one random session through both models: a main agent with up to three
 * background subagents. The generator is the one Crewlight's test suite uses.
 */
export function* replaySession(seed: number): Generator<SessionMoment> {
  const store = new SessionStore();
  let clock = 0;
  let lastEvent: AgentStatus | undefined;
  let crewlight: AgentStatus | undefined;

  for (const { activity, status, truth } of simulateSession({
    distinctTools: false,
    seed,
    subagents: seed % 4,
  })) {
    if (activity && status) {
      clock += 1;
      lastEvent = status;
      crewlight = store.apply({
        id: `event-${clock}`,
        sessionKey: "session:simulated",
        source: "claude-code",
        surface: "cli",
        status,
        urgency: "low",
        timestamp: clock,
        activity,
      }).status;
    }
    yield {
      waiting: truth.unanswered > 0,
      lastEvent: lastEvent === "waiting_permission",
      crewlight: crewlight === "waiting_permission",
    };
  }
}

export function playSession(seed: number): SessionOutcome {
  const outcome = { moments: 0, missedByLastEvent: 0, missedByCrewlight: 0 };
  for (const { waiting, lastEvent, crewlight } of replaySession(seed)) {
    if (waiting) {
      outcome.moments += 1;
      outcome.missedByLastEvent += Number(!lastEvent);
      outcome.missedByCrewlight += Number(!crewlight);
    }
  }
  return outcome;
}

export interface SimulationSummary {
  sessionsMissedByLastEvent: number;
  sessionsMissedByCrewlight: number;
  /** Share of waiting moments the last-event model hid, in percent. */
  momentsMissedByLastEvent: number;
}

export function summarize(
  outcomes: readonly SessionOutcome[],
): SimulationSummary {
  const total = (key: keyof SessionOutcome) =>
    outcomes.reduce((sum, outcome) => sum + outcome[key], 0);
  return {
    sessionsMissedByLastEvent: outcomes.filter(
      ({ missedByLastEvent }) => missedByLastEvent > 0,
    ).length,
    sessionsMissedByCrewlight: outcomes.filter(
      ({ missedByCrewlight }) => missedByCrewlight > 0,
    ).length,
    momentsMissedByLastEvent:
      (100 * total("missedByLastEvent")) / Math.max(1, total("moments")),
  };
}
