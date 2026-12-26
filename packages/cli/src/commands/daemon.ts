import { parseArgs } from "node:util";

import {
  clearSessionRecovery,
  CrewlightService,
  formatDaemonUrl,
  isLoopbackHost,
  resolveDaemonConfig,
  resolveStateDirectory,
  SessionRecovery,
  startDaemon,
  type DaemonConfig,
  type DashboardTaskTitleMode,
} from "@crewlight/daemon";
import { createNotifier } from "@crewlight/notifier";
import { DAEMON_READY_OUTPUT_PREFIX } from "@crewlight/shared";

import { createDoctorRuntime, runDoctor } from "./doctor.js";
import {
  createAntigravityProbeCommand,
  createSetupSnippets,
  formatCodexHooksSetup,
} from "./setup.js";
import type { CommandIo } from "./types.js";

export interface DaemonCommandOptions {
  config: DaemonConfig;
  dashboard: boolean;
  dashboardTaskTitleMode: DashboardTaskTitleMode;
  managedStdio: boolean;
  recovery: boolean;
}

export function resolveDaemonCommandOptions(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): DaemonCommandOptions {
  const { values } = parseArgs({
    args: [...args],
    options: {
      dashboard: { type: "boolean", default: false },
      "managed-stdio": { type: "boolean", default: false },
      "dashboard-task-titles": { type: "string" },
      host: { type: "string" },
      notifier: { type: "string" },
      port: { type: "string" },
      recovery: { type: "string", default: "on" },
    },
    strict: true,
  });
  const config = resolveDaemonConfig(
    {
      ...(values.host !== undefined ? { host: values.host } : {}),
      ...(values.notifier !== undefined ? { notifier: values.notifier } : {}),
      ...(values.port !== undefined ? { port: Number(values.port) } : {}),
    },
    env,
  );
  const requestedTaskTitleMode = values["dashboard-task-titles"];
  if (
    requestedTaskTitleMode !== undefined &&
    requestedTaskTitleMode !== "prompt-preview"
  ) {
    throw new Error(
      "Unsupported --dashboard-task-titles value. Use `prompt-preview`.",
    );
  }
  const dashboardTaskTitleMode: DashboardTaskTitleMode =
    requestedTaskTitleMode ?? "off";

  if (dashboardTaskTitleMode !== "off" && !values.dashboard) {
    throw new Error(
      "`--dashboard-task-titles prompt-preview` requires `--dashboard`.",
    );
  }

  if (values.recovery !== "on" && values.recovery !== "off") {
    throw new Error("Unsupported --recovery value. Use `on` or `off`.");
  }

  if (values.dashboard && !isLoopbackHost(config.host)) {
    throw new Error(
      "The Crewlight dashboard requires --host 127.0.0.1 or --host ::1.",
    );
  }

  return {
    config,
    dashboard: values.dashboard,
    dashboardTaskTitleMode,
    managedStdio: values["managed-stdio"],
    recovery: values.recovery === "on",
  };
}

function stateDirectory(): string | undefined {
  try {
    return resolveStateDirectory();
  } catch {
    return undefined;
  }
}

export async function executeDaemonCommand(
  args: readonly string[],
  io: CommandIo,
): Promise<number> {
  const options = resolveDaemonCommandOptions(args);
  const { config } = options;
  const directory = stateDirectory();
  const recoveryOptions = directory && { directory, warn: io.warn };
  if (options.recovery && !recoveryOptions) {
    io.warn(
      "Crewlight warning: sessions will not survive a restart, because no state directory was found. Set CREWLIGHT_STATE_DIR to an absolute path.",
    );
  }
  const service = new CrewlightService({
    ...(options.recovery && recoveryOptions
      ? { recovery: new SessionRecovery(recoveryOptions) }
      : {}),
    notifier: createNotifier(config.notifier, {
      warning: io.warn,
    }),
  });
  let doctorReport: ReturnType<typeof runDoctor> | undefined;
  const setup = createSetupSnippets();
  const dashboard = options.dashboard
    ? {
        notifier: config.notifier,
        taskTitleMode: options.dashboardTaskTitleMode,
        setup: {
          claudeCode: setup.claudeCode,
          codex: setup.codex,
          codexHooks: formatCodexHooksSetup(setup.codexHooks),
          cursor: setup.cursor,
          openCode: setup.openCode,
          antigravityProbe: createAntigravityProbeCommand(),
          verification: {
            claudeCode: setup.verification.claudeCode,
            codex: setup.verification.codex,
            cursor: setup.verification.cursor,
            antigravityProbe: createAntigravityProbeCommand(),
          },
        },
        doctor: () => {
          doctorReport ??= runDoctor(
            config.notifier,
            undefined,
            createDoctorRuntime({
              baseUrl: formatDaemonUrl(config.host, config.port),
            }),
          );
          return doctorReport;
        },
      }
    : undefined;
  let daemon;
  try {
    daemon = await startDaemon(config, service, dashboard ? { dashboard } : {});
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "EADDRINUSE"
    ) {
      throw new Error(
        `Cannot start Crewlight: ${config.host}:${config.port} is already in use. Stop the process using that port, or choose another port with \`crewlight daemon --port <port>\` and set CREWLIGHT_PORT to the same value for clients.`,
      );
    }
    throw error;
  }

  // Only now does this process own the address, and with it the saved state.
  if (!options.recovery && recoveryOptions) {
    await clearSessionRecovery(recoveryOptions, daemon.listening).catch(() =>
      io.warn(
        "Crewlight warning: saved session state could not be deleted completely, so hooks may still save events. Check the Crewlight state directory.",
      ),
    );
  }

  io.write(
    `${DAEMON_READY_OUTPUT_PREFIX}${daemon.url} (notifier: ${config.notifier})`,
  );
  if (dashboard) {
    io.write(`Crewlight dashboard: ${daemon.url}/dashboard`);
  }
  if (config.notifier === "os") {
    io.write(
      "OS notification failures will not stop ingestion. Fallback: restart with `crewlight daemon --notifier console`.",
    );
  }

  return new Promise<number>((resolve, reject) => {
    let closing = false;

    const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
    if (process.platform === "win32") {
      signals.push("SIGBREAK");
    }

    let stdinBuffer = "";
    const onStdinData = (chunk: string): void => {
      stdinBuffer += chunk;
      const lines = stdinBuffer.split(/\r?\n/u);
      stdinBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "shutdown") {
          shutdown();
          return;
        }
      }
    };
    const onStdinError = (): void => {
      // A managed daemon must remain alive when its parent closes or errors
      // its stdin. Shutdown is explicit and only accepts a complete line.
    };
    const removeSignalHandlers = (): void => {
      for (const signal of signals) {
        process.off(signal, shutdown);
      }
      if (options.managedStdio) {
        process.stdin.off("data", onStdinData);
        process.stdin.off("error", onStdinError);
      }
    };

    const shutdown = () => {
      if (closing) {
        return;
      }
      closing = true;
      void daemon.close().then(
        () => {
          removeSignalHandlers();
          io.write("Crewlight daemon stopped");
          resolve(0);
        },
        (error) => {
          removeSignalHandlers();
          reject(error);
        },
      );
    };

    for (const signal of signals) {
      process.on(signal, shutdown);
    }
    if (options.managedStdio) {
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", onStdinData);
      process.stdin.on("error", onStdinError);
    }
  });
}
