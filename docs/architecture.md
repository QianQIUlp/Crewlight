# Crewlight Architecture

Crewlight is a local Agent Attention Inbox: it normalizes safe event fields and
aggregates concurrent sessions without controlling agents.
Platform integrations observe documented or explicitly bounded activity,
translate it to `AgentEventInput`, and submit it to the daemon.

## Data flow

```text
Claude hook / Codex notify / Cursor bridge / wrapper / manual emit
                               |
                               v
                      platform adapter
                               |
                               v
                       AgentEventInput
                               |
                               v
                     normalizeAgentEvent
                               |
                               v
                         AgentEvent
                               |
                    +----------+----------+
                    |                     |
                    v                     v
              SessionStore        Attention Engine
                    |              |       |          |
                    v              v       v          v
              dashboard       Companion  console      OS/none
              GET /sessions
              GET /dashboard      (only with --dashboard)
              GET /dashboard/api  (only with --dashboard)
```

Adapters translate source payloads only. They do not own session state,
notification policy, UI, or platform permission decisions.

## Package responsibilities

- `@crewlight/core`: schemas, normalized types, session key derivation, and
  in-memory session aggregation.
- `@crewlight/daemon`: local HTTP receiver, session state and its recovery, optional
  browser dashboard, and daemon configuration.
- `@crewlight/notifier`: safe console, OS, and no-op outputs. Attention policy
  lives only in `@crewlight/core`.
- `@crewlight/adapter-claude-code`: documented Claude Code hook translation.
- `@crewlight/adapter-codex`: documented Codex external notify translation.
- `@crewlight/adapter-cursor`: manual, experimental Cursor bridge
  translation.
- `@crewlight/adapter-generic-cli`: best-effort command lifecycle observation.
- `@crewlight/cli`: daemon/dashboard startup, diagnostics, emit, ingest, setup,
  status, and run commands.
- `@crewlight/shared`: runtime configuration defaults.

Dependencies flow toward `core`; adapters never depend on notifier outputs.

## Event boundary

`AgentEventInput` is the untrusted daemon ingestion shape. Normalization
validates it, supplies defaults, derives `sessionKey`, and produces a safe
`AgentEvent`.

Platform adapters use passthrough input schemas because upstream platforms may
add fields. Their outputs are explicit allowlists containing only normalized
identity, status, explicit task title, event title, and message fields. They do
not attach complete payloads as `rawEvent`.

`AgentEvent` and `AgentSession` never contain `rawEvent`. No platform prompt,
transcript, tool input/output, or complete Codex `input-messages` collection is
stored or printed.

## Session identity and lifecycle

`sessionId` is supplied by a platform; `sessionKey` is Crewlight-owned and
namespaced by source and surface. Without a session ID, normalized project path
is used as a stable fallback.

A session can hold several pieces of unfinished work at once: parallel tool
calls, and subagents that outlive the main turn. Adapters that can identify them
attach an optional `activity` with opaque call and subagent IDs, and the store
derives the visible status from a per-agent ledger:

1. any unanswered permission prompt, from any agent: `waiting_permission`;
2. otherwise the main agent's turn, shown as `using_tool` while a call is open.

Subagent work never completes, reopens, or relabels the main turn. Adapters
without `activity` keep the single-status behavior. The reasoning and its limits
are recorded in
[decision 0001](decisions/0001-concurrent-session-state.md).

Active states are `running`, `using_tool`, `waiting_input`, and
`waiting_permission`. Terminal-like states are `completed`, `failed`, and
`rate_limited`. A terminal-like session cannot be hidden by `idle` or
`unknown`; active activity can reopen it. Repeated terminal events do not
refresh its ready window.

Claude Code `SessionEnd` maps to `idle` and closes all remaining work, so a
terminal closed at a prompt does not wait forever. The store, which knows the
current state, keeps a `completed`, `failed`, or `rate_limited` turn.

The daemon retains at most 1,000 sessions and 100,000 stable event IDs in
memory. Unfinished sessions are also saved to
`<state directory>/sessions-<port>.json` before their event is acknowledged (a
daemon that does not serve `127.0.0.1` adds its address to the name), and
restored at startup with `recovered: true` until an event confirms them. Hooks
and `crewlight run` save events that get no answer in `spool-<port>` beside it,
and the daemon replays them. There is no persisted history. See
[decision 0002](decisions/0002-crash-recovery.md).

The state directory is `$XDG_STATE_HOME/crewlight` or `~/.local/state/crewlight`
on Linux, `~/Library/Application Support/Crewlight/state` on macOS, and
`%LOCALAPPDATA%\Crewlight\state` on Windows. `CREWLIGHT_STATE_DIR` overrides it.

## Attention contract

`evaluateAttention` is the single policy used by service, dashboard, Desktop,
Companion, and local/remote sessions. It maps waiting states to
`needs_action`, failures and rate limits to `error`, five-minute-silent active
states to `stale`, recent completed turns to `ready`, and expired/idle/unknown
states to `hidden`. Notifications occur only when entering a notification
state, or when a distinct permission prompt joins one already open; duplicate
IDs, duplicate terminal events, and time-only stale/hidden changes do not notify.

## Runtime interfaces

The daemon listens on `127.0.0.1:3768` by default:

- `POST /events` accepts `AgentEventInput` and returns `{ event, session }`.
- `GET /sessions` returns sessions ordered by most recent event.
- `GET /dashboard` and its static assets provide the optional local browser
  page.
- `GET /dashboard/api` returns health, notifier mode, whitelisted sessions,
  setup snippets, and basic doctor output with `Cache-Control: no-store`.

On a loopback bind, every route requires a `Host` of `127.0.0.1`, `localhost`,
or `[::1]` with any port, and any `Origin` must be `http://` plus that same
authority. Other requests receive `403 {"error":"Forbidden"}` before routing or
body reading. This stops a web page from reading session state through DNS
rebinding; it is not authentication, and it does not apply to a deliberate
non-loopback bind.

`CREWLIGHT_HOST` and `CREWLIGHT_PORT` configure both daemon and clients.
`CREWLIGHT_NOTIFIER` selects `console`, `os`, or `none`; the daemon
`--notifier` flag takes precedence.

Dashboard routes are registered only for `crewlight daemon --dashboard`.
Dashboard startup defaults to `127.0.0.1` and rejects every non-loopback host
before opening a listener, including unsafe values inherited from
`CREWLIGHT_HOST`.
Dashboard mode requires `127.0.0.1` or `::1` even if a trusted developer would
otherwise choose a broader daemon bind address.

OS notification runtime code is loaded lazily only when an actionable event
needs notification. Import failures, unsupported module shapes, runtime
exceptions, callback errors, and timeouts are contained inside `OsNotifier`.
They produce safe warnings and cannot fail daemon startup or event ingestion.

## Deferred architecture

Session history, SSE/WebSocket broadcasting, session cleanup, IDE extensions,
automatic Cursor lifecycle observation, and broader Codex lifecycle
observation remain deferred.
