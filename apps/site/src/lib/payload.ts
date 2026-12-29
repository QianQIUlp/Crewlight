import { mapClaudeEvent } from "@crewlight/adapter-claude-code";

export const SAMPLE_CONTENT =
  "export const PARTNER_RATE = 0.62; // not announced";

/** The rest of the hook call, in the order Claude Code sends it. */
export const HOOK_FIELDS = {
  session_id: "7c1e0f52",
  transcript_path: "~/.claude/projects/checkout-api/7c1e0f52.jsonl",
  cwd: "/work/checkout-api",
  permission_mode: "default",
  hook_event_name: "PreToolUse",
  tool_name: "Write",
  tool_use_id: "toolu_01Hq",
} as const;
export const FILE_PATH = "src/pricing/discounts.ts";

/** What is left of a hook call after Crewlight's adapter has read it. */
export function keep(content: string): string {
  const result = mapClaudeEvent({
    ...HOOK_FIELDS,
    tool_input: { file_path: FILE_PATH, content },
  });
  if (result.kind !== "event") {
    throw new Error("Crewlight did not accept the sample hook call.");
  }
  return JSON.stringify(result.event, null, 2);
}
