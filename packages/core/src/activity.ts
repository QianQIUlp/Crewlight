import { agentActivitySchema } from "./schemas.js";
import type { AgentActivity } from "./types.js";

const CALL_KINDS = new Set<AgentActivity["kind"]>([
  "tool_started",
  "tool_finished",
  "permission_requested",
]);

/**
 * Builds activity from untrusted platform fields. A malformed detail is left
 * out instead of making the whole event invalid.
 */
export function createAgentActivity(
  kind: AgentActivity["kind"],
  details: Omit<AgentActivity, "kind"> = {},
): AgentActivity {
  const { shape } = agentActivitySchema;
  const describesCall = CALL_KINDS.has(kind);
  const scopeId = shape.scopeId.safeParse(details.scopeId).data;
  const callId = shape.callId.safeParse(details.callId).data;
  const toolName = shape.toolName.safeParse(details.toolName).data;
  return {
    kind,
    ...(scopeId ? { scopeId } : {}),
    ...(describesCall && callId ? { callId } : {}),
    ...(describesCall && toolName ? { toolName } : {}),
    ...(describesCall && details.clearedByNextTool
      ? { clearedByNextTool: true }
      : {}),
  };
}
