/**
 * The engine's network listener (decision 0013 §2): HTTP on loopback only, which Tailscale — the
 * installed app's `tailscale serve`, or the bundled helper — publishes to the person's tailnet as HTTPS.
 * Nothing here listens on another interface.
 *
 *  - `GET /.well-known/jaira` says which machine and which JaiRA this is. No token needed.
 *  - `/engine` upgrades to a WebSocket carrying the engine's frames, one per message. A client proves
 *    it is a paired machine — or a paired phone — with the token in its `hello` (`machineTokens.ts`),
 *    never in the URL.
 *
 *  - `GET /artifact/<token>/<path>` and `GET /_blob/<id>`: a published artifact granted to a phone
 *    (decision 0020 §4), the same grant the desktop window loads as `jaira-artifact://<token>/`. The
 *    token is the capability, as it is there. Every grant shares this one origin, so each response
 *    sandboxes its page into an opaque origin of its own (`artifactPolicy`'s `sandbox`).
 *
 *  - `POST /hook/<workspace>/<name>/<token>`: a project's webhook (decision 0038, `webhooks.ts`).
 *
 * It serves no web client: a browser is not a device until the website exists (decision 0022 §6).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { artifactPolicy } from "@jaira/shared";
import type { ServedBody } from "./designRuntime";
import type { Duplex } from "node:stream";
import { ENGINE_PROTOCOL } from "./enginePipe";
import { wsHostChannel } from "./engineChannel";
import type { EngineHost } from "./engineHost";
import type { MachineIdentity } from "./machine";
import { serveWebhook, type WebhookAnswer, type WebhookRequest } from "./webhooks";
import { acceptWebSocket } from "./wsServer";

/** Where the listener tries first: after the local fallback port (`ENGINE_PORT`, 47317). */
export const NETWORK_PORT = 47_318;

export interface NetworkListener {
  port: number;
  close(): Promise<void>;
}

export interface NetworkListenerOptions {
  host: EngineHost;
  identity: () => MachineIdentity;
  /** This machine allows auto pair (decision 0022, amended 2026-11-25): said at `/.well-known/jaira`. */
  autoPair?: () => boolean;
  version: string;
  /** Default {@link NETWORK_PORT}; taken, any free port is used and said. */
  port?: number;
  log?: (level: "info" | "warn", message: string) => void;
  /** Published artifacts' bytes, by grant (`AppService.servedArtifact`) and by blob id (`servedBlob`). */
  artifacts?: { served(token: string, path: string): ServedBody | undefined; blob(id: string): ServedBody | undefined };
  /** Shows a phone to whoever holds a grant for it (decision 0039); false for a grant there is not. */
  phones?: (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean;
  /** What answers a webhook's request. Absent: there are none here. */
  webhook?: (request: WebhookRequest) => WebhookAnswer;
}

/** A granted file, its page sandboxed into an opaque origin; fetched from one, so open to any origin. */
function sendServed(response: ServerResponse, served: ServedBody): void {
  response.writeHead(200, {
    "content-type": served.mediaType.startsWith("text/") || served.mediaType === "application/json" ? `${served.mediaType}; charset=utf-8` : served.mediaType,
    "content-security-policy": artifactPolicy(served.policy, { sandbox: true }),
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  });
  response.end(served.body);
}

function listenOn(server: Server, port: number): Promise<number | "taken"> {
  return new Promise((resolve, reject) => {
    const onError = (e: NodeJS.ErrnoException): void => {
      server.off("listening", onListening);
      if (e.code === "EADDRINUSE") resolve("taken");
      else reject(e);
    };
    const onListening = (): void => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

export async function listenNetwork(options: NetworkListenerOptions): Promise<NetworkListener> {
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/.well-known/jaira") {
      const identity = options.identity();
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ jaira: true, machineId: identity.id, label: identity.label, os: identity.os, version: options.version, protocol: ENGINE_PROTOCOL, ...(options.autoPair?.() === true ? { autoPair: true } : {}) }));
      return;
    }
    if (options.webhook !== undefined && serveWebhook(request, response, options.webhook)) return;
    const artifact = request.method === "GET" ? /^\/artifact\/([0-9a-f]{32})(\/[^?#]*)?/.exec(request.url ?? "") : null;
    const blob = request.method === "GET" ? /^\/_blob\/([0-9a-f]+)$/.exec(request.url ?? "") : null;
    const served = artifact !== null ? options.artifacts?.served(artifact[1]!, artifact[2] ?? "/") : blob !== null ? options.artifacts?.blob(blob[1]!) : undefined;
    if (served !== undefined) {
      sendServed(response, served);
      return;
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not here\n");
  });
  // Upgraded sockets are the server's no longer, but its `close` still waits for them: kept to end them.
  const upgraded = new Set<Duplex>();
  server.on("upgrade", (request, socket, head) => {
    upgraded.add(socket);
    socket.on("close", () => upgraded.delete(socket));
    if (options.phones?.(request, socket, head) === true) return;
    if (request.url !== "/engine") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    const connection = acceptWebSocket(request, socket, head);
    if (connection !== undefined) options.host.accept(wsHostChannel(connection));
  });
  const wanted = options.port ?? NETWORK_PORT;
  let port = await listenOn(server, wanted);
  if (port === "taken") {
    port = (await listenOn(server, 0)) as number;
    options.log?.("warn", `port ${wanted} is in use, so other machines reach this one through port ${port}`);
  }
  const bound = port;
  options.log?.("info", `the engine listens for other machines on 127.0.0.1:${bound}`);
  return {
    port: bound,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        for (const socket of upgraded) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
