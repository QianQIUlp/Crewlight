import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export interface StateDirectoryRuntime {
  env?: NodeJS.ProcessEnv;
  homeDirectory?: string;
  platform?: NodeJS.Platform;
}

/**
 * Per-user directory for Crewlight-owned runtime state. It never points into a
 * platform's own configuration directory.
 */
export function resolveStateDirectory(
  runtime: StateDirectoryRuntime = {},
): string {
  const env = runtime.env ?? process.env;
  const platform = runtime.platform ?? process.platform;
  const path = platform === "win32" ? win32 : posix;
  const override = env.CREWLIGHT_STATE_DIR;
  if (override) {
    if (!path.isAbsolute(override)) {
      throw new Error("CREWLIGHT_STATE_DIR must be an absolute path");
    }
    return path.normalize(override);
  }

  const home = runtime.homeDirectory ?? homedir();
  if (platform === "win32") {
    const base = env.LOCALAPPDATA;
    return base && path.isAbsolute(base)
      ? path.join(base, "Crewlight", "state")
      : path.join(home, "AppData", "Local", "Crewlight", "state");
  }
  if (platform === "darwin") {
    return path.join(
      home,
      "Library",
      "Application Support",
      "Crewlight",
      "state",
    );
  }
  const base = env.XDG_STATE_HOME;
  return base && path.isAbsolute(base)
    ? path.join(base, "crewlight")
    : path.join(home, ".local", "state", "crewlight");
}

/** Where a daemon listens, as reported by the bound socket. */
export interface ListeningAddress {
  address: string;
  port: number;
}

/** Addresses that a client using 127.0.0.1 reaches. */
const DEFAULT_ADDRESSES = new Set(["127.0.0.1", "0.0.0.0", "::"]);

/**
 * A listening address belongs to one process at a time, which makes it the lock
 * for the state named after it. A port alone does not: 127.0.0.1 and ::1 can
 * serve the same one.
 */
function stateName({ address, port }: ListeningAddress): string {
  return DEFAULT_ADDRESSES.has(address)
    ? String(port)
    : `${port}-${address.replace(/[^\w.]/gu, "_")}`;
}

export function recoveryFileName(listening: ListeningAddress): string {
  return `sessions-${stateName(listening)}.json`;
}

export function spoolDirectoryName(listening: ListeningAddress): string {
  return `spool-${stateName(listening)}`;
}
