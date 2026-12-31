/**
 * The one way out for a script whose permission set allows some sites and not others (decision 0036):
 * an HTTP proxy on this machine that asks the set about each address. The sandbox lets the script reach
 * nothing else, so a program that ignores the proxy settings reaches nothing.
 *
 * An encrypted connection says its host and no path, so a line about part of a site (`github.com/mine/**`)
 * does not open the site to a script. A name that leads to this machine is refused unless the set allows
 * `localhost`, or the person this very address: any name can be made to.
 */
import { lookup } from "node:dns/promises";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type LookupFunction, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { isLoopback, type SandboxSites } from "./sandboxPolicy";

export interface SiteProxy {
  url: string;
  close(): void;
}

export interface SiteProxyOptions {
  sites: Pick<SandboxSites, "allows" | "asks">;
  /** Ask about a site the set leaves to be asked about; the script's connection waits for the answer. */
  ask?: (url: string) => Promise<boolean>;
  localhost: boolean;
  /** Told of each address refused, as the script asked for it. */
  onRefused?: (address: string) => void;
}

interface Way {
  host: string;
  autoSelectFamily: true;
  lookup: LookupFunction;
}

export async function startSiteProxy(options: SiteProxyOptions): Promise<SiteProxy> {
  const open = new Set<Socket | Duplex>();
  const track = <S extends Socket | Duplex>(socket: S): S => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    // A connection dropped halfway is the script's business, not the engine's.
    socket.on("error", () => socket.destroy());
    return socket;
  };

  /**
   * How `host` is connected to, or `undefined` when the script may not go there: to the addresses looked at
   * here and no others, since asking again could be answered differently.
   */
  const wayTo = async (url: string, host: string): Promise<Way | undefined> => {
    const allowed = options.sites.allows(url);
    const said = !allowed && options.ask !== undefined && options.sites.asks?.(url) === true && (await options.ask(url));
    if (allowed || said) {
      const addresses = await lookup(host, { all: true });
      if (options.localhost || (said && isLoopback(host)) || !addresses.some(({ address }) => isLoopback(address))) {
        return { host, autoSelectFamily: true, lookup: (_host, asked, answer) => (asked.all === true ? answer(null, addresses) : answer(null, addresses[0]!.address, addresses[0]!.family)) };
      }
    }
    options.onRefused?.(url);
    return undefined;
  };

  const forward = async (from: IncomingMessage, to: ServerResponse): Promise<void> => {
    const refuse = (status: number, said: string): void => {
      to.writeHead(status, { "content-type": "text/plain" }).end(said);
    };
    let url: URL;
    try {
      url = new URL(from.url ?? "");
    } catch {
      return refuse(400, "this is a proxy: ask it for a whole address\n");
    }
    if (url.protocol !== "http:") return refuse(400, "only http and https go through here\n");
    try {
      const way = await wayTo(url.href, bare(url.hostname));
      if (way === undefined) return refuse(403, refusalOf(url.host));
      const { "proxy-connection": _proxy, "proxy-authorization": _auth, ...headers } = from.headers;
      const out = request({ ...way, port: url.port === "" ? 80 : Number(url.port), method: from.method, path: `${url.pathname}${url.search}`, headers: { ...headers, host: url.host } }, (answer) => {
        to.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(to);
      });
      out.on("error", () => (to.headersSent ? to.destroy() : refuse(502, `could not reach ${url.host}\n`)));
      from.pipe(out);
    } catch {
      refuse(502, `could not reach ${url.host}\n`);
    }
  };

  const server = createServer((from, to) => void forward(from, to));
  server.on("connection", track);
  server.on("connect", (from: IncomingMessage, client: Duplex, head: Buffer) => {
    track(client);
    const at = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(from.url ?? "");
    const say = (status: string, body = ""): void => void client.end(`HTTP/1.1 ${status}\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    if (at === null) return say("400 Bad Request");
    const [, host, port] = at as unknown as [string, string, string];
    wayTo(`https://${host}${port === "443" ? "" : `:${port}`}/`, bare(host)).then(
      (way) => {
        if (way === undefined) return say("403 Forbidden", refusalOf(host));
        const site = track(connect({ ...way, port: Number(port) }));
        site.on("connect", () => {
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length > 0) site.write(head);
          site.pipe(client).pipe(site);
        });
        site.on("close", () => client.destroy());
        client.on("close", () => site.destroy());
      },
      () => say("502 Bad Gateway"),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.close();
      for (const socket of open) socket.destroy();
    },
  };
}

const bare = (host: string): string => host.replace(/^\[|\]$/g, "");
const refusalOf = (host: string): string => `JaiRA's sandbox: the permission set does not allow a script to reach ${host}\n`;
