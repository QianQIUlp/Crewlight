import { z } from "zod";

export const AGENT_IDENTITY_MAX_LENGTH = 2_048;
export const AGENT_PATH_MAX_LENGTH = 4_096;
export const AGENT_DISPLAY_MAX_LENGTH = 4_096;
export const AGENT_TOOL_NAME_MAX_LENGTH = 120;
/** Real ones are about 30 characters. A session may hold hundreds. */
export const AGENT_WORK_ID_MAX_LENGTH = 256;

const UNSAFE_SINGLE_LINE_CHARACTERS =
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

function containsUnsafeSingleLineCharacter(value: string): boolean {
  return UNSAFE_SINGLE_LINE_CHARACTERS.test(value);
}

// Identity and path values participate in hashing or deduplication. Reject
// unsafe characters instead of deleting them and aliasing distinct inputs.
export const identityStringSchema = z
  .string()
  .min(1)
  .max(AGENT_IDENTITY_MAX_LENGTH)
  .refine((value) => !containsUnsafeSingleLineCharacter(value), {
    message: "Identity strings must not contain control characters",
  });
const workIdSchema = identityStringSchema.refine(
  (value) => value.length <= AGENT_WORK_ID_MAX_LENGTH,
  { message: "Work identifiers are too long" },
);
const projectPathSchema = z
  .string()
  .min(1)
  .max(AGENT_PATH_MAX_LENGTH)
  .refine((value) => !containsUnsafeSingleLineCharacter(value), {
    message: "Project paths must not contain control characters",
  });
const displayStringSchema = z.string().min(1).max(AGENT_DISPLAY_MAX_LENGTH);
export const toolNameSchema = z
  .string()
  .min(1)
  .max(AGENT_TOOL_NAME_MAX_LENGTH)
  .refine((value) => !containsUnsafeSingleLineCharacter(value), {
    message: "Tool names must not contain control characters",
  });

export const agentStatusSchema = z.enum([
  "idle",
  "running",
  "using_tool",
  "waiting_input",
  "waiting_permission",
  "completed",
  "failed",
  "rate_limited",
  "unknown",
]);

export const agentSourceSchema = z.enum([
  "claude-code",
  "codex",
  "opencode",
  "cursor",
  "vscode-agent",
  "gemini-cli",
  "aider",
  "antigravity",
  "generic-cli",
  "copilot-cli",
  "codebuddy",
  "kiro-cli",
  "kimi-cli",
  "qwen-code",
  "codewhale",
  "mimo-code",
  "pi-agent",
  "openclaw",
  "hermes-agent",
  "qoder",
  "qoderwork",
  "reasonix-cli",
  "opencode-compat",
  "custom",
]);

export const agentSurfaceSchema = z.enum([
  "unknown",
  "cli",
  "ide-extension",
  "desktop",
  "cloud",
  "manual",
]);

export const urgencySchema = z.enum(["low", "normal", "high"]);

export const timestampSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);

export const agentActivityKindSchema = z.enum([
  "tool_started",
  "tool_finished",
  // A prompt whose agent, and usually tool, are known.
  "permission_requested",
  // A prompt is on screen somewhere in the session, origin unknown.
  "permission_observed",
  // Every parallel tool call of one agent's batch has been resolved.
  "batch_settled",
  "turn_started",
  "turn_settled",
  // No agent in the session has unfinished work.
  "all_settled",
]);

/**
 * Optional lifecycle detail that lets a session track concurrent work instead
 * of one overwritten status. It carries opaque platform identifiers and a tool
 * name only, never tool input or output.
 */
export const agentActivitySchema = z
  .object({
    kind: agentActivityKindSchema,
    /** Subagent identifier; absent for the session's main agent. */
    scopeId: workIdSchema.optional(),
    callId: workIdSchema.optional(),
    toolName: toolNameSchema.optional(),
    /** The platform never reports a denied call; its next tool implies it. */
    clearedByNextTool: z.boolean().optional(),
  })
  .strict();

export const agentEventInputSchema = z
  .object({
    id: identityStringSchema.optional(),
    source: agentSourceSchema,
    surface: agentSurfaceSchema,
    sessionId: identityStringSchema.optional(),
    projectPath: projectPathSchema.optional(),
    workspaceName: displayStringSchema.optional(),
    status: agentStatusSchema,
    taskTitle: displayStringSchema.optional(),
    title: displayStringSchema.optional(),
    message: displayStringSchema.optional(),
    rawEvent: z.unknown().optional(),
    urgency: urgencySchema.optional(),
    timestamp: timestampSchema.optional(),
    remoteAlias: identityStringSchema.optional(),
    activity: agentActivitySchema.optional(),
  })
  .strict();

export const agentEventSchema = z
  .object({
    id: identityStringSchema,
    source: agentSourceSchema,
    surface: agentSurfaceSchema,
    sessionId: identityStringSchema.optional(),
    sessionKey: identityStringSchema,
    projectPath: projectPathSchema.optional(),
    workspaceName: displayStringSchema.optional(),
    status: agentStatusSchema,
    taskTitle: displayStringSchema.optional(),
    title: displayStringSchema.optional(),
    message: displayStringSchema.optional(),
    urgency: urgencySchema,
    timestamp: timestampSchema,
    remoteAlias: identityStringSchema.optional(),
    activity: agentActivitySchema.optional(),
  })
  .strict();

export const agentSessionSchema = z
  .object({
    sessionKey: identityStringSchema,
    sessionId: identityStringSchema.optional(),
    source: agentSourceSchema,
    surface: agentSurfaceSchema,
    projectPath: projectPathSchema.optional(),
    workspaceName: displayStringSchema.optional(),
    status: agentStatusSchema,
    taskTitle: displayStringSchema.optional(),
    title: displayStringSchema.optional(),
    lastEventAt: timestampSchema,
    startedAt: timestampSchema.optional(),
    completedAt: timestampSchema.optional(),
    lastMessage: displayStringSchema.optional(),
    error: displayStringSchema.optional(),
    remoteAlias: identityStringSchema.optional(),
    /** Restored after a daemon restart; no event has confirmed it since. */
    recovered: z.literal(true).optional(),
  })
  .strict();
