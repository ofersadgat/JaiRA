/**
 * Webhooks (decision 0038): `POST /hook/<workspace>/<name>/<token>` on the engine's own listener
 * (`engineNet.ts`), told to the project as a `webhook.received` event.
 *
 * The address is the credential, as a published artifact's is: each webhook has a token of its own, and
 * an address that is wrong in any part is answered as one that never was. Nothing listens beyond this
 * machine — whoever wants a public service to reach a webhook publishes the `/hook` path themselves.
 *
 * A request is answered once it is kept (`EventQueueStore`), so a sender told 202 has nothing to repeat;
 * with no rule waiting for it the answer is 503, which tells the sender so.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Project } from "@jaira/persistence";
import { isHookName, type JairaEvent, type WebhookPayload } from "@jaira/shared";

/** The largest body taken. */
export const WEBHOOK_BODY_LIMIT = 1024 * 1024;
/** The most requests one webhook takes in a minute. */
export const WEBHOOKS_A_MINUTE = 60;

const PATH = /^\/hook\/([A-Za-z0-9-]{1,64})\/([^/?#]{1,64})\/([A-Za-z0-9_-]{1,128})$/;

export interface WebhookRequest {
  workspace: string;
  hook: string;
  token: string;
  method: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: Buffer;
}

export interface WebhookAnswer {
  status: number;
  said: Record<string, string | number | boolean>;
}

/** The path a webhook answers at. */
export const webhookPath = (workspace: string, hook: string, token: string): string => `/hook/${workspace}/${hook}/${token}`;

/** Headers that carry a sender's credentials: not the workflow's business, and not for a journal to keep. */
const CREDENTIAL = /^(authorization|proxy-authorization|cookie|(.*-)?(token|api-key|secret))$/;

/** Where senders put their own id for a delivery. */
const DELIVERY_IDS = ["x-github-delivery", "x-gitlab-event-uuid", "x-gitea-delivery", "linear-delivery", "webhook-id", "idempotency-key"];

/** What was sent, as a workflow reads it. */
export function webhookPayload(request: Pick<WebhookRequest, "hook" | "method" | "query" | "headers" | "body">): WebhookPayload {
  const text = request.body.toString("utf8");
  const type = (request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  let body: WebhookPayload["body"] = text;
  if (type === "application/x-www-form-urlencoded") body = Object.fromEntries(new URLSearchParams(text));
  else {
    try {
      // Read as JSON whatever it is called: senders that post JSON as text/plain are common.
      if (text.length > 0) body = JSON.parse(text) as WebhookPayload["body"];
    } catch {
      // Its text, then.
    }
  }
  const id = DELIVERY_IDS.map((name) => request.headers[name]).find((value) => value !== undefined && value.length > 0);
  return {
    hook: request.hook,
    method: request.method,
    query: request.query,
    headers: Object.fromEntries(Object.entries(request.headers).filter(([name]) => !CREDENTIAL.test(name))),
    body,
    ...(id !== undefined ? { delivery_id: id.slice(0, 200) } : {}),
  };
}

export class Webhooks {
  /** When each webhook was called in the last minute. */
  private readonly calls = new Map<string, number[]>();

  constructor(
    private readonly deps: {
      /** The open project a workspace is, or none. */
      projectOf(workspace: string): Project | undefined;
      /** Tell the project; how many tasks it reached. */
      deliver(project: Project, event: JairaEvent): number;
      now?(): number;
    },
  ) {}

  receive(request: WebhookRequest): WebhookAnswer {
    const now = this.deps.now?.() ?? Date.now();
    const project = isHookName(request.hook) ? this.deps.projectOf(request.workspace) : undefined;
    if (project === undefined || !project.webhooks.admits(request.hook, request.token)) return { status: 404, said: { error: "not here" } };
    const key = `${request.workspace}/${request.hook}`;
    const recent = (this.calls.get(key) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= WEBHOOKS_A_MINUTE) return { status: 429, said: { error: `at most ${WEBHOOKS_A_MINUTE} requests a minute` } };
    this.calls.set(key, [...recent, now]);
    const payload = webhookPayload(request);
    if (payload.delivery_id !== undefined && project.webhooks.seen(request.hook, payload.delivery_id, now)) return { status: 200, said: { ok: true, duplicate: true } };
    if (this.deps.deliver(project, { name: "webhook.received", payload }) === 0) return { status: 503, said: { error: `nothing is waiting for ${request.hook}` } };
    if (payload.delivery_id !== undefined) project.webhooks.took(request.hook, payload.delivery_id, now);
    return { status: 202, said: { ok: true } };
  }
}

/** Answer one HTTP request when it is for a webhook; whether it was. */
export function serveWebhook(request: IncomingMessage, response: ServerResponse, receive: (request: WebhookRequest) => WebhookAnswer): boolean {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/hook/")) return false;
  const answer = ({ status, said }: WebhookAnswer): void => {
    if (response.headersSent) return;
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...(status >= 400 ? { connection: "close" } : {}) });
    response.end(JSON.stringify(said));
  };
  const at = PATH.exec(url.pathname);
  if (at === null) return answer({ status: 404, said: { error: "not here" } }), true;
  if (request.method !== "POST" && request.method !== "PUT") return answer({ status: 405, said: { error: "send it as POST" } }), true;
  const chunks: Buffer[] = [];
  let size = 0;
  request.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > WEBHOOK_BODY_LIMIT) {
      chunks.length = 0;
      answer({ status: 413, said: { error: "at most 1 MiB" } });
    } else chunks.push(chunk);
  });
  request.on("error", () => undefined);
  request.on("end", () => {
    if (size > WEBHOOK_BODY_LIMIT) return;
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : (value ?? "")]));
    try {
      answer(receive({ workspace: at[1]!, hook: at[2]!, token: at[3]!, method: request.method!, query: Object.fromEntries(url.searchParams), headers, body: Buffer.concat(chunks) }));
    } catch {
      answer({ status: 500, said: { error: "it could not be taken" } });
    }
  });
  return true;
}
