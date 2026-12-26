import { request } from "node:http";

import { CrewlightService, startDaemon } from "@crewlight/daemon";
import { describe, expect, it } from "vitest";

import {
  createLocalHttpProxy,
  forwardedRequestHeaders,
  forwardedResponseHeaders,
  isAllowedRemoteProxyRequest,
} from "../src/ssh-proxy.js";

describe("SSH local ingest proxy policy", () => {
  it("allows only JSON POST requests to the exact events route", () => {
    expect(
      isAllowedRemoteProxyRequest("POST", "/events", "application/json"),
    ).toBe(true);
    expect(
      isAllowedRemoteProxyRequest("GET", "/sessions", "application/json"),
    ).toBe(false);
    expect(
      isAllowedRemoteProxyRequest("POST", "/dashboard/api", "application/json"),
    ).toBe(false);
    expect(isAllowedRemoteProxyRequest("POST", "/events", "text/plain")).toBe(
      false,
    );
  });

  it("drops remote-controlled forwarding headers", () => {
    expect(
      forwardedRequestHeaders(
        {
          authorization: "Bearer secret",
          cookie: "private=value",
          "content-length": "99",
          "content-type": "application/json; charset=utf-8",
          host: "attacker.invalid",
          "x-crewlight-remote-alias": "spoofed",
        },
        "trusted-alias",
      ),
    ).toEqual({
      "content-type": "application/json; charset=utf-8",
      "x-crewlight-remote-alias": "trusted-alias",
    });
  });

  it("returns only safe response metadata", () => {
    expect(
      forwardedResponseHeaders({
        "content-type": "application/json; charset=utf-8",
        "set-cookie": "secret=value",
        server: "private-runtime",
      }),
    ).toEqual({ "content-type": "application/json; charset=utf-8" });
  });

  it.each(["127.0.0.1", "::1"] as const)(
    "forwards events that a real daemon on %s accepts",
    async (targetHost) => {
      const service = new CrewlightService({ notifier: { notify() {} } });
      const daemon = await startDaemon({ host: targetHost, port: 0 }, service);
      const proxy = await createLocalHttpProxy({
        alias: "devserver",
        targetHost,
        targetPort: daemon.port,
      });

      try {
        const status = await new Promise<number | undefined>(
          (resolve, reject) => {
            const outgoing = request(
              {
                host: "127.0.0.1",
                port: proxy.port,
                agent: false,
                method: "POST",
                path: "/events",
                headers: {
                  host: "devserver.invalid:3768",
                  origin: "http://devserver.invalid:3768",
                  "content-type": "application/json",
                },
              },
              (response) => {
                response.resume();
                response.on("end", () => resolve(response.statusCode));
              },
            );
            outgoing.on("error", reject);
            outgoing.end(
              JSON.stringify({
                source: "custom",
                surface: "cli",
                sessionId: "remote-session",
                status: "running",
              }),
            );
          },
        );

        expect(status).toBe(202);
        expect(service.listSessions()).toMatchObject([
          { sessionId: "remote-session", remoteAlias: "devserver" },
        ]);
      } finally {
        proxy.close();
        await daemon.close();
      }
    },
  );
});
