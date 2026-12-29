# 0001: Track concurrent work instead of one session status

Status: accepted

## Problem

Crewlight exists to answer "does an agent need me?". Each session held one
status, overwritten by every event. Coding agents run tool calls in parallel and
start background subagents, so events from unrelated work share a session:

```text
PreToolUse(Read) → PreToolUse(Bash) → PermissionRequest(Bash) → PostToolUse(Read)
                                       waiting_permission        running  ← wrong
```

The Bash prompt is still on screen, but the inbox says nothing needs attention.
An agent blocked on a prompt sends no further event, so nothing corrects this.

## What platforms report

Read from the Claude Code and Codex hook references in December 2026, not
measured on live sessions:

- `PreToolUse` and `PostToolUse` carry a call ID. `PermissionRequest` does not.
- Approval is never reported. The next event is the end of the call.
- A denied Claude Code call gets no `PostToolUse` or `PostToolUseFailure`. Only
  `PostToolBatch`, sent once all parallel calls have resolved, covers it. Codex
  has no equivalent.
- `PostToolUse` hooks for parallel calls run concurrently.
- Claude Code background subagents prompt in the main session, also after the
  main turn's `Stop`. Their events share its session ID and add `agent_id`.
- A `permission_prompt` notification names neither the tool nor the agent.

A prompt therefore cannot always be matched to one call. The choice is which way
to be wrong.

## Decision

Keep a ledger per session with a scope for the main agent and one per subagent.
Each scope holds open calls and unanswered prompts.

- A prompt records the open calls that could own it: same agent, same tool name.
  It is cleared once **all** of them have closed. If two Bash calls are open, the
  first result proves nothing and the prompt stays.
- The end of a batch, a turn, or a subagent closes everything in that scope.
- Any unanswered prompt makes the session `waiting_permission`. Otherwise the
  main agent's turn decides, and subagent work cannot complete or reopen it.
- `SessionEnd`, ignored until now, closes everything: a terminal closed at a
  prompt must not wait forever. It was ignored because its `idle` could replace
  `completed` or `failed`; the store already prevents that.
- The end of the main turn is announced when it happens, even while a subagent
  prompt keeps the session waiting. Approval is not reported, so waiting for the
  prompt to clear could delay "ready" by the length of an approved command.
- Hooks are separate processes and `PermissionRequest` runs beside the dialog, so
  events can arrive out of order. The CLI stamps each with its own start time.
  Closed call IDs, a settle time per scope, and an update time for the main turn
  then make late events harmless. Lateness is judged per agent: a `Stop` older
  than a subagent's latest event still ends the turn.

A prompt may be shown too long, never too short, with the exceptions listed
under Consequences. The excess is bounded: it ends with the last same-tool call
of that batch, or with the batch.

## Alternatives

- **Rank statuses so waiting wins.** Without identities nothing can say when
  waiting ends, so it is either cleared by the wrong call or never.
- **Match prompts by a hash of the tool input.** Exact, but it derives data from
  tool input, which Crewlight promises not to read, and short commands can be
  recovered from their hash by guessing.
- **Expire prompts after a timeout.** Hides the prompt from a user who was away,
  which is the case the product is for.
- **One session per subagent.** Splits one terminal into several inbox entries,
  and the user can only answer in that terminal.

## Consequences

- After approval, the prompt stays visible until the call ends, because approval
  is not reported. This was already so.
- With an older hook snippet, failed calls and batch ends are missing. A
  completed turn that used tools without a batch end reveals this, for that
  session and new ones of the same platform. Prompts then clear at the next tool
  or the end of the turn. Until the first such turn completes, a prompt can stay
  visible after its call failed, was denied, or followed a failed one.
- Codex prompts are always cleared by the next tool start, so a parallel start
  there can still hide a prompt. The same holds for an older Claude Code snippet.
- Claude Code reports a sandboxed command's network prompt only through a
  `permission_prompt` notification, which every other prompt also triggers after
  about six seconds. While another prompt is open the two cannot be told apart,
  so the network prompt is missed once that other prompt is answered.
- Hooks that reach a daemon on another host are ordered by arrival, because the
  clocks may differ.
- A daemon started before an upgrade rejects events with fields it does not know.
  It must be restarted.
- Codex tool hooks do not document a subagent ID. Such work counts as the main
  agent's.
- Memory is bounded per session: 256 open calls, 64 scopes, 64 prompts each, and
  IDs of at most 256 characters. The main agent, agents that wait, and calls that
  may own an open prompt are kept over others.

## Evidence

`packages/core/test/concurrent-sessions.test.ts` interleaves a main agent and up
to three background subagents at random and checks every step against the
simulated truth. The website runs the same generator over 2,000 sessions with
zero to three subagents (`apps/site/src/lib/simulation.ts`): the previous logic
hides an open prompt in 59.7% of the steps where one is open, this one in none.
The workload is synthetic: it compares the two models and does not estimate how
often users were affected.
