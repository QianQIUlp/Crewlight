import { describe, expect, it } from "vitest";

import { resolveStateDirectory } from "../src/state-dir.js";

describe("resolveStateDirectory", () => {
  it("prefers an absolute override", () => {
    expect(
      resolveStateDirectory({
        env: { CREWLIGHT_STATE_DIR: "/srv/crewlight" },
        platform: "linux",
        homeDirectory: "/home/dev",
      }),
    ).toBe("/srv/crewlight");
  });

  it("rejects a relative override instead of writing into the working directory", () => {
    expect(() =>
      resolveStateDirectory({
        env: { CREWLIGHT_STATE_DIR: "state" },
        platform: "linux",
        homeDirectory: "/home/dev",
      }),
    ).toThrow("must be an absolute path");
  });

  it.each([
    ["linux", {}, "/home/dev", "/home/dev/.local/state/crewlight"],
    ["linux", { XDG_STATE_HOME: "/state" }, "/home/dev", "/state/crewlight"],
    [
      "linux",
      { XDG_STATE_HOME: "relative" },
      "/home/dev",
      "/home/dev/.local/state/crewlight",
    ],
    [
      "darwin",
      {},
      "/Users/dev",
      "/Users/dev/Library/Application Support/Crewlight/state",
    ],
    [
      "win32",
      { LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local" },
      "C:\\Users\\dev",
      "C:\\Users\\dev\\AppData\\Local\\Crewlight\\state",
    ],
    [
      "win32",
      {},
      "C:\\Users\\dev",
      "C:\\Users\\dev\\AppData\\Local\\Crewlight\\state",
    ],
  ] as const)("uses the %s per-user location", (platform, env, home, path) => {
    expect(resolveStateDirectory({ env, platform, homeDirectory: home })).toBe(
      path,
    );
  });
});
