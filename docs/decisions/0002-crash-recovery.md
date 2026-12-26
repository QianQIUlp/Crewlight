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
- `crewlight daemon --recovery off` disables it and deletes the saved file.

## Alternatives

- **Append-only log.** Cheaper per event, but it is a history by construction,
  which Crewlight promises not to keep, and it needs compaction and replay.
- **A lock file.** It must be released by a killed process, which needs a guess
  about stale owners. The bound address is released by the operating system.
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
- An agent that ends while the daemon is down stays listed until its next event,
  or until a restart at least 24 hours later.
- A lock by address only works within one network stack. Daemons in different
  containers must not share a state directory.
- Agents on a remote host may outlive a local power loss; their last state can
  then be missing.
