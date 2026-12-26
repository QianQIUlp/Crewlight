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

// The port is the daemon's single-instance lock, so it also names its state.
export function recoveryFileName(port: number): string {
  return `sessions-${port}.json`;
}

export function spoolDirectoryName(port: number): string {
  return `spool-${port}`;
}
