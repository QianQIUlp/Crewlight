import type { Copy } from "../content";
import type { BoardRow } from "./scenario";

export interface StripView {
  id: string;
  agent: string;
  lamp: boolean;
  state: string;
  /** How long the question has been open. */
  wait: string;
}

/** The words for one session. The server and the browser both use this. */
export function describeRow(
  row: BoardRow,
  states: Copy["board"]["states"],
  now: number,
): StripView {
  const lamp = row.priority === "needs_action";
  return {
    id: row.id,
    agent: row.agent,
    lamp,
    state: lamp ? states.waiting : quietState(row, states),
    wait: lamp && row.waitingSince ? clock(now - row.waitingSince) : "",
  };
}

function quietState(row: BoardRow, states: Copy["board"]["states"]): string {
  switch (row.priority) {
    case "error":
      return states.failed;
    case "stale":
      return states.stale;
    case "ready":
    case "hidden":
      return states.ready;
    default:
      return row.tool
        ? states.using.replace("{tool}", row.tool)
        : states.working;
  }
}

function clock(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
