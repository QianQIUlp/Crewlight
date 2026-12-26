import {
  createAgentActivity,
  formatPromptPreviewTaskTitle,
  type AgentActivity,
  type AgentEventInput,
  type AgentStatus,
} from "@crewlight/core";

import {
  claudeHookInputSchema,
  type ClaudeHookInput,
} from "./claude-hook-input.js";

export type ClaudeAdapterResult =
  | { kind: "event"; event: AgentEventInput }
  | { kind: "ignored"; reason: string }
  | { kind: "invalid"; reason: string };

export interface ClaudeAdapterOptions {
  promptPreview?: boolean;
}

const SIMPLE_STATUS = new Map<string, AgentStatus>([
  ["SessionStart", "running"],
  ["UserPromptSubmit", "running"],
  ["PreToolUse", "using_tool"],
  ["PostToolUse", "running"],
  ["PostToolUseFailure", "running"],
  ["PostToolBatch", "running"],
  ["PermissionRequest", "waiting_permission"],
  ["SubagentStop", "running"],
  ["Stop", "completed"],
  ["Interrupt", "idle"],
  // The session store keeps a completed or failed turn over a later idle.
  ["SessionEnd", "idle"],
]);

const ACTIVITY = new Map<string, AgentActivity["kind"]>([
  ["UserPromptSubmit", "turn_started"],
  ["PreToolUse", "tool_started"],
  ["PostToolUse", "tool_finished"],
  ["PostToolUseFailure", "tool_finished"],
  // The only event that follows a tool call the user denied.
  ["PostToolBatch", "batch_settled"],
  ["PermissionRequest", "permission_requested"],
  ["SubagentStop", "turn_settled"],
  ["Stop", "turn_settled"],
  ["StopFailure", "turn_settled"],
  ["Interrupt", "turn_settled"],
  ["SessionEnd", "all_settled"],
]);

function eventActivity(input: ClaudeHookInput): AgentActivity | undefined {
  const kind = activityKind(input);
  return kind
    ? createAgentActivity(kind, {
        scopeId: input.agent_id,
        callId: input.tool_use_id,
        toolName: input.tool_name,
      })
    : undefined;
}

function activityKind(
  input: ClaudeHookInput,
): AgentActivity["kind"] | undefined {
  switch (input.hook_event_name) {
    case "Notification":
      // Claude Code sends idle_prompt only once background agents finished.
      return input.notification_type === "permission_prompt"
        ? "permission_observed"
        : "all_settled";
    case "SessionStart":
      // Compaction restarts the main conversation while subagents continue.
      return input.source === "startup" || input.source === "resume"
        ? "all_settled"
        : "turn_started";
    default:
      return ACTIVITY.get(input.hook_event_name);
  }
}

function optionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function eventMessage(
  input: ClaudeHookInput,
  status: AgentStatus,
): string | undefined {
  if (status === "using_tool" && input.tool_name) {
    return `Using tool: ${input.tool_name}`;
  }

  return undefined;
}

function toEvent(
  input: ClaudeHookInput,
  status: AgentStatus,
  options: ClaudeAdapterOptions,
): AgentEventInput {
  const title = optionalText(input.hook_event_name);
  const message = eventMessage(input, status);
  const activity = eventActivity(input);
  const taskTitle =
    options.promptPreview && input.hook_event_name === "UserPromptSubmit"
      ? formatPromptPreviewTaskTitle(input.prompt)
      : undefined;

  return {
    source: "claude-code",
    surface: "cli",
    status,
    ...(input.session_id ? { sessionId: input.session_id } : {}),
    ...(input.cwd ? { projectPath: input.cwd } : {}),
    ...(taskTitle ? { taskTitle } : {}),
    ...(title ? { title } : {}),
    ...(message ? { message } : {}),
    ...(activity ? { activity } : {}),
  };
}

export function mapClaudeEvent(
  input: unknown,
  options: ClaudeAdapterOptions = {},
): ClaudeAdapterResult {
  const parsed = claudeHookInputSchema.safeParse(input);
  if (!parsed.success) {
    return { kind: "invalid", reason: "Invalid Claude Code hook payload" };
  }

  const payload = parsed.data;

  if (payload.hook_event_name === "Notification") {
    if (payload.notification_type === "permission_prompt") {
      return {
        kind: "event",
        event: toEvent(payload, "waiting_permission", options),
      };
    }

    if (payload.notification_type === "idle_prompt") {
      return {
        kind: "event",
        event: toEvent(payload, "waiting_input", options),
      };
    }

    return {
      kind: "ignored",
      reason: "Unsupported Claude Code notification type",
    };
  }

  if (payload.hook_event_name === "StopFailure") {
    const errorType = payload.error ?? payload.error_type;
    const status: AgentStatus =
      errorType === "rate_limit" ? "rate_limited" : "failed";
    return { kind: "event", event: toEvent(payload, status, options) };
  }

  const status = SIMPLE_STATUS.get(payload.hook_event_name);
  // Without a usable agent ID it would look like the end of the main turn.
  const unidentified =
    payload.hook_event_name === "SubagentStop" &&
    eventActivity(payload)?.scopeId === undefined;
  if (!status || unidentified) {
    return {
      kind: "ignored",
      reason: "Unsupported Claude Code hook event",
    };
  }

  return { kind: "event", event: toEvent(payload, status, options) };
}
