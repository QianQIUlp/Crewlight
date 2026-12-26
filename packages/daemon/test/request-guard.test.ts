import { once } from "node:events";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import { createConnection, type AddressInfo } from "node:net";

import type { NotificationRequest, Notifier } from "@crewlight/notifier";
import { afterEach, describe, expect, it } from "vitest";

import {
  createDaemonServer,
  CrewlightService,
  startDaemon,
  type DaemonInstance,
  type DaemonServerOptions,
  type DashboardOptions,
} from "../src/index.js";

class SilentNotifier implements Notifier {
  notify(_request: NotificationRequest): void {}
}

const FORBIDDEN_BODY = '{"error":"Forbidden"}';
const SECRET_PATH = "/workspace/secret-project";

const DASHBOARD: DashboardOptions = {
  notifier: "none",
  taskTitleMode: "off",
  setup: {
    claudeCode: "claude",
    codex: "codex",
    codexHooks: "codex-hooks",
    openCode: "opencode",
    antigravityProbe: "antigravity-probe",
  },
  doctor: async () => ({ ok: true, checks: [] }),
};

let instance: DaemonInstance | undefined;
let server: Server | undefined;

afterEach(async () => {
  await instance?.close();
  instance = undefined;
  if (server) {
    server.close();
    await once(server, "close");
    server = undefined;
  }
});

async function seededService(): Promise<CrewlightService> {
  const service = new CrewlightService({ notifier: new SilentNotifier() });
  await service.ingest({
    source: "custom",
    surface: "manual",
    sessionId: "seeded-session",
    projectPath: SECRET_PATH,
    status: "running",
  });
  return service;
}

async function startSeededDaemon(
  host = "127.0.0.1",
  options: DaemonServerOptions = { dashboard: DASHBOARD },
): Promise<DaemonInstance> {
  instance = await startDaemon(
    { host, port: 0 },
    await seededService(),
    options,
  );
  return instance;
}

interface TestResponse {
  status: number | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

async function send(
  port: number,
  headers: Record<string, string>,
  options: {
    body?: string;
    connectHost?: string;
    method?: string;
    path?: string;
  } = {},
): Promise<TestResponse> {
  return await new Promise<TestResponse>((resolve, reject) => {
    const outgoing = request(
      {
        host: options.connectHost ?? "127.0.0.1",
        port,
        agent: false,
        setHost: false,
        method: options.method ?? "GET",
        path: options.path ?? "/sessions",
        headers,
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body,
          }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end(options.body);
  });
}

async function sendRaw(port: number, payload: string): Promise<string> {
  const socket = createConnection({ host: "127.0.0.1", port });
  let response = "";
  socket.setEncoding("utf8");
  socket.setTimeout(1_000, () =>
    socket.destroy(new Error("Timed out waiting for HTTP response")),
  );
  socket.on("data", (chunk: string) => (response += chunk));
  socket.write(payload);
  await once(socket, "end");
  socket.destroy();
  return response;
}

function expectForbidden(response: TestResponse): void {
  // The exact body also proves that neither the supplied header nor any
  // session field is echoed.
  expect(response).toMatchObject({ status: 403, body: FORBIDDEN_BODY });
  expect(response.headers.connection).toBe("close");
  expect(JSON.stringify(response.headers)).not.toContain("evil");
}

describe("loopback request guard", () => {
  it.each([
    ["GET", "/sessions"],
    ["GET", "/dashboard"],
    ["GET", "/dashboard/app.js"],
    ["GET", "/dashboard/styles.css"],
    ["GET", "/dashboard/capabilities"],
    ["GET", "/dashboard/api"],
    ["GET", "/events"],
    ["GET", "/unknown"],
    ["OPTIONS", "/events"],
  ])("rejects a rebound hostname on %s %s", async (method, path) => {
    const daemon = await startSeededDaemon();
    const authority = `evil.example:${daemon.port}`;

    expectForbidden(
      await send(
        daemon.port,
        { Host: authority, Origin: `http://${authority}` },
        { method, path },
      ),
    );
    expectForbidden(
      await send(daemon.port, { Host: authority }, { method, path }),
    );
  });

  it("rejects a rebound event before it can create a session", async () => {
    const daemon = await startSeededDaemon();
    const response = await send(
      daemon.port,
      {
        Host: `evil.example:${daemon.port}`,
        "Content-Type": "application/json",
      },
      {
        method: "POST",
        path: "/events",
        body: JSON.stringify({
          source: "custom",
          surface: "manual",
          sessionId: "injected-session",
          status: "running",
        }),
      },
    );

    expectForbidden(response);
    const sessions = await fetch(`${daemon.url}/sessions`);
    const body = await sessions.text();
    expect(body).toContain("seeded-session");
    expect(body).not.toContain("injected-session");
  });

  it("rejects a rebound event without waiting for its body", async () => {
    const daemon = await startSeededDaemon();
    const response = await sendRaw(
      daemon.port,
      "POST /events HTTP/1.1\r\nHost: evil.example\r\nContent-Type: application/json\r\nContent-Length: 10\r\n\r\n",
    );

    expect(response).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/u);
    expect(response).toContain(FORBIDDEN_BODY);
  });

  it.each([
    "127.0.0.1.evil.example",
    "localhost.evil.example",
    "evil.example#127.0.0.1",
    "evil.example/127.0.0.1",
    "evil.example?localhost",
    "127.0.0.1@evil.example",
    "evil.example@127.0.0.1",
    "user:password@localhost",
    "evil.example, localhost",
    "localhost, evil.example",
    "localhost evil.example",
    "localhost.",
    "localhost:",
    "localhost:port",
    "localhost:3768:3768",
    "http://localhost",
    "127.0.0.2",
    "0.0.0.0",
    "2130706433",
    "::1",
    "[::1",
    "[::1].evil.example",
    "[::]",
    "",
  ])("rejects the Host value %j", async (host) => {
    const daemon = await startSeededDaemon();
    expectForbidden(await send(daemon.port, { Host: host }));
  });

  it("rejects a missing Host", async () => {
    const daemon = await startSeededDaemon();
    const response = await sendRaw(
      daemon.port,
      "GET /sessions HTTP/1.0\r\n\r\n",
    );
    expect(response).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/u);
    expect(response).toContain(FORBIDDEN_BODY);
    expect(response).not.toContain(SECRET_PATH);

    // Node rejects this one itself, before the request handler runs.
    const http11 = await sendRaw(daemon.port, "GET /sessions HTTP/1.1\r\n\r\n");
    expect(http11).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/u);
    expect(http11).not.toContain(SECRET_PATH);
  });

  it.each([
    "Host: localhost\r\nHost: evil.example",
    "Host: evil.example\r\nHost: localhost",
    "Host: localhost\r\nHost: localhost",
    "Host: localhost\r\nOrigin: http://localhost\r\nOrigin: http://evil.example",
  ])("rejects duplicate headers %j", async (headers) => {
    const daemon = await startSeededDaemon();
    const response = await sendRaw(
      daemon.port,
      `GET /sessions HTTP/1.1\r\n${headers}\r\nConnection: close\r\n\r\n`,
    );
    expect(response).toMatch(/^HTTP\/1\.1 403 Forbidden\r\n/u);
    expect(response).toContain(FORBIDDEN_BODY);
    expect(response).not.toContain("evil");
  });

  it.each([
    "127.0.0.1",
    "localhost",
    "LOCALHOST",
    "[::1]",
    // `ssh -L 9000:127.0.0.1:3768` makes the browser send the forwarded port.
    "127.0.0.1:9000",
    "LocalHost:9000",
    "[::1]:9000",
  ])("accepts the loopback Host %s", async (host) => {
    const daemon = await startSeededDaemon();
    const response = await send(daemon.port, { Host: host });
    expect(response.status).toBe(200);
    expect(response.body).toContain("seeded-session");
  });

  it("guards an IPv6 loopback bind", async () => {
    const daemon = await startSeededDaemon("::1");
    const connectHost = "::1";

    expectForbidden(
      await send(
        daemon.port,
        { Host: `evil.example:${daemon.port}` },
        { connectHost },
      ),
    );
    const accepted = await send(
      daemon.port,
      { Host: `[::1]:${daemon.port}` },
      { connectHost },
    );
    expect(accepted.status).toBe(200);
  });

  it.each([
    "http://evil.example",
    "http://evil.example:9000",
    "http://localhost.evil.example:9000",
    "null",
    "",
    "https://localhost:9000",
    "http://localhost",
    "http://localhost:9001",
    "http://127.0.0.1:9000",
    "http://localhost:9000/",
    "http://user@localhost:9000",
  ])("rejects the Origin %j for Host localhost:9000", async (origin) => {
    const daemon = await startSeededDaemon();
    expectForbidden(
      await send(daemon.port, { Host: "localhost:9000", Origin: origin }),
    );
  });

  it.each(["127.0.0.1:3768", "localhost:9000", "[::1]:3768", "localhost"])(
    "accepts the Origin that matches Host %s",
    async (host) => {
      const daemon = await startSeededDaemon();
      const response = await send(daemon.port, {
        Host: host,
        Origin: `http://${host}`,
      });
      expect(response.status).toBe(200);
    },
  );

  it("guards a bind to a name that resolves to loopback", async () => {
    const daemon = await startSeededDaemon("localhost", {});
    const address = daemon.server.address() as AddressInfo;
    expectForbidden(
      await send(
        daemon.port,
        { Host: "evil.example" },
        { connectHost: address.address },
      ),
    );
  });

  it("guards a server created directly without extra options", async () => {
    server = createDaemonServer(await seededService());
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    expectForbidden(await send(port, { Host: "evil.example" }));
    expect((await send(port, { Host: "localhost" })).status).toBe(200);
  });

  it("leaves an explicit non-loopback bind reachable by any name", async () => {
    const daemon = await startSeededDaemon("0.0.0.0", {});
    const response = await send(daemon.port, {
      Host: "devbox.internal:3768",
      Origin: "http://other.internal",
    });
    expect(response.status).toBe(200);
    expect(response.body).toContain("seeded-session");
  });
});
