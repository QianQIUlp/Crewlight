# 0002: Recover unfinished sessions after a daemon restart

Status: accepted

## Problem

Sessions lived only in memory. Most status is repaired by the agent's next
event, but two states have no next event:

- an agent waiting for permission is blocked, so it sends nothing;
- an agent that finished has nothing left to send.

If the daemon restarts at the first, the inbox is empty while an agent waits. If
a saved state misses the second, a finished agent looks busy. The states that
matter most are the ones that cannot repair themselves.

## Decision

Save a snapshot of **unfinished** sessions, and acknowledge an event only once
the state it produced is saved.

- One JSON document per listening address, replaced atomically: write a
  temporary file, then rename it.
- Only one process can listen on an address, so listening is the lock. A daemon
  reads the file after it has bound the address, holds requests until then, and
  finishes writing before it frees the address. A port number alone is no lock:
  `127.0.0.1` and `::1` can serve the same one.
- It holds identity, project path, workspace and host names, turn status,
  timestamps, open call IDs with tool names, and which permission requests are
  open. It never holds prompt text, task titles, messages, errors, or tool input
  or output.
- A session leaves the file with the event that finishes it. There is no history.
- Concurrent events share writes: at most one runs and one waits.
- Restored sessions are marked `recovered` until an event confirms them and do
  not notify again. A session without an event for 24 hours is not restored.
- Failures never block an agent. A save is awaited for at most 250 ms, and a
  failed one warns once and is retried with the next event.
- `crewlight daemon --recovery off` disables it and deletes the saved state.

The snapshot alone goes stale while the daemon is down: a prompt answered in
that time would come back as open, and a new one would be missed. So hooks that
get no answer from the daemon save their event, and the daemon replays it.

- One file per event, written then renamed, so concurrent hook processes need no
  lock. At most 512 events. Entries older than 24 hours are not replayed.
- `crewlight run` saves events too. Its last one is the only report that the
  command has ended.
- Only the daemon creates the spool directory. Without it clients save nothing,
  so machines that never ran the daemon collect no files.
- The daemon replays before it answers its first request, all events in one
  synchronous step, and deletes them after saving the result. A crash in between
  replays them again.
- An event that timed out may have been applied all the same, and its session may
  have finished since. The live and the saved copy share an ID. The daemon keeps
  the IDs of events that took so long, also across a restart, and skips the
  copies. It checks for them every five seconds.
- Replay is silent. Afterwards each session notifies at most once, for what still
  holds: an open prompt, or a turn that ended recently.

## Alternatives

- **Append-only log.** Cheaper per event, but it is a history by construction,
  which Crewlight promises not to keep, and it needs compaction and replay.
- **A lock file.** It must be released by a killed process, which needs a guess
  about stale owners. The bound address is released by the operating system.
- **Retry inside the hook.** The agent waits for its hook, so every outage would
  slow it down.
- **A shared spool file.** Appending from many processes needs locking that
  behaves the same on Windows, and consuming it needs truncation.
- **SQLite.** Durable and queryable. `node:sqlite` is still marked experimental
  on the supported Node 22 line, a native package complicates the single-file
  executable, and nothing needs queries over at most 1,000 small records.
- **Save on a timer.** Fewer writes, but it loses exactly the last event before
  a crash, which is the one that will not be repeated.
- **Save on shutdown only.** Does not cover a crash.
- **`fsync` each save.** Protects against power loss, which also ends the local
  agents the file describes. A damaged file is ignored at startup.

## Consequences

- An acknowledged event survives `kill -9`, unless its save took longer than the
  250 ms that an agent waits for it. Tests kill a real daemon under concurrent
  load and compare the restarted one with every event acknowledged within that
  time. Acknowledging before saving makes that test fail.
- Measured on one Linux machine with the state directory on ext4, saving adds
  about 0.3 ms to the median request with a few open sessions, and about 3 ms
  with 1,000.
- An agent killed without a last hook while the daemon is down stays listed until
  its next event, or until a restart at least 24 hours later.
- Hooks and daemon must agree on the state directory. With different
  `XDG_STATE_HOME` or `CREWLIGHT_STATE_DIR` values, saved events are not found.
- A hook waits for its write. If the state directory hangs, as a network mount
  can, the hook hangs too, until the platform's own hook timeout.
- Hooks saved in the same millisecond are ordered by a system-wide clock that
  Node does not guarantee to be comparable between processes.
- A lock by address only works within one network stack. Daemons in different
  containers must not share a state directory.
- Agents on a remote host may outlive a local power loss; their last state can
  then be missing.
