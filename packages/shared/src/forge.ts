/**
 * A forge, as JaiRA sees one (decision 0004 §1): the wire shapes of the integration layer.
 *
 * Here rather than in `@jaira/runtime` for the reason `executors.ts` is: the renderer has to name
 * these — a gate draws a {@link RemoteHandle}, Settings draws a connection's check — and `runtime` is
 * Node-only. The behaviour (HTTP, the providers, the poller) lives there; this file is types, the
 * `integrations` block of `settings.json`, and the two pure functions both sides need.
 *
 * The word is **merge request** throughout. On GitHub it is a pull request; that difference is the
 * provider's business and nothing above the provider says it.
 */
import type { SecretOrigin } from "./executors";
import { FORGE_PROVIDERS, normalizeHost, remoteHandleId, type ForgeProviderKind, type RemoteHandle, type ForgeIdentity, type ProbeCursor } from "@mist-weaver-framework/git/model";

// The forge vocabulary (providers, requests, pipelines) is the framework's, shared with topodiff.
export * from "@mist-weaver-framework/git/model";

// --- configuration ------------------------------------------------------------------------------

/**
 * One connection: `{ provider, host, token }`, one per host.
 *
 * `credential` NAMES the token and never holds it — `settings.json` is committed source, and the
 * value is looked up through the secret chain at the moment it is needed (`runtime/secrets.ts`).
 * Nothing here is an identity: commits are authored by `git config`, and the request and every
 * comment belong to whoever owns the token.
 */
export interface JairaForgeConnection {
  provider: ForgeProviderKind;
  /** The host as a git remote spells it — `gitlab.com`, `git.example.org`. Lower-cased, no scheme. */
  host: string;
  /** The secret's NAME. Absent ⇒ the connection cannot call the API (GitLab can still push-to-open). */
  credential?: string;
  /** `false` turns the connection off without deleting it. Absent means on. */
  enabled?: boolean;
  /**
   * Where the API is, when it is not where the provider's convention puts it.
   *
   * Absent is right for gitlab.com, github.com, a self-hosted GitLab (`https://<host>/api/v4`) and a
   * GitHub Enterprise Server (`https://<host>/api/v3`). It exists for a host behind a path prefix or
   * a different port, which the git remote's host alone cannot say.
   */
  apiUrl?: string;
  /**
   * The client ID of the OAuth app a sign-in through the browser goes through (RFC 8628's device
   * flow) — an app registered on THIS host, which is why it is the connection's and not the
   * provider's: an app on a self-hosted GitLab means nothing to gitlab.com.
   *
   * Only the ID: a device flow is a PUBLIC client — one that cannot keep a secret, which a desktop
   * app is — so there is no secret to name. On GitHub the app has "Enable Device Flow" ticked; on
   * GitLab it is not confidential and allows `api`. Absent, gitlab.com and github.com use JaiRA's own
   * apps ({@link BUILTIN_OAUTH_APPS}) and any other host cannot sign in through the browser —
   * {@link oauthClientIdFor} says which is used.
   */
  oauthClientId?: string;
  /**
   * `false`: JaiRA never makes an ssh key on this machine and adds it to the account this connection
   * signs in as. Absent means it may: when no key here lets the machine in to the host over ssh, the
   * check makes `~/.ssh/jaira_<host>_ed25519` and adds it (decision 0027 §1, amended 2026-11-20).
   */
  makeSshKey?: boolean;
}

export interface JairaIntegrationsConfig {
  /** Connections by NAME — a name and not the host, because a host has dots and a config path splits on them. */
  forges: Record<string, JairaForgeConnection>;
}


/**
 * JaiRA's own OAuth apps, one per public forge, used for the device flow when no layer names another
 * (registered 2026-09-23). Only the client IDs: a device flow is a public client, and a secret
 * shipped inside a desktop app is not a secret — neither forge asks for one on this flow.
 *
 * GitHub's is a GitHub App (id 5053987), so its token acts only in repositories the app is INSTALLED
 * on, and carries its permissions rather than scopes. GitLab's allows `api`, which is what JaiRA asks.
 * Each is registered on its public host and means nothing to a self-hosted instance.
 */
export const BUILTIN_OAUTH_APPS: Record<ForgeProviderKind, { host: string; clientId: string; githubApp?: string }> = {
  github: { host: "github.com", clientId: "Iv23liJYmSQiRIpe6dPS", githubApp: "jairaapp" },
  gitlab: { host: "gitlab.com", clientId: "3324ddfef98706458b7a650cc4c26e8f406c9c486bc46679fc06c24c6a26c963" },
};

/**
 * The client ID a sign-in to this connection goes through: the one the connection names, else
 * JaiRA's own when the connection is the public host that app is registered on. Absent ⇒ none, and a
 * sign-in says what to set.
 */
export function oauthClientIdFor(connection: Pick<JairaForgeConnection, "provider" | "host" | "oauthClientId">): string | undefined {
  if (connection.oauthClientId !== undefined) return connection.oauthClientId;
  const builtIn = BUILTIN_OAUTH_APPS[connection.provider];
  return connection.host === builtIn.host ? builtIn.clientId : undefined;
}

/**
 * The GitHub App a connection signs in through, by the name in its URL (`github.com/apps/<name>`):
 * JaiRA's own, for the built-in github.com connection with no client ID of its own. A sign-in through
 * it sees only the repositories the app is INSTALLED on, so this is what the install step points at
 * (`ForgeCheck.githubApp`). Undefined for any other connection: a client ID named by hand may be an
 * OAuth app, and its app's name is not known.
 */
export function githubAppOf(connection: Pick<JairaForgeConnection, "provider" | "host" | "oauthClientId">): string | undefined {
  const builtIn = BUILTIN_OAUTH_APPS.github;
  if (connection.provider !== "github" || connection.oauthClientId !== undefined || connection.host !== builtIn.host) return undefined;
  return builtIn.githubApp;
}

/** The page where a GitHub App is installed on an account, and an install's repositories are chosen. */
export function githubAppInstallUrl(app: string, host = "github.com"): string {
  return `https://${host}/apps/${app}/installations/new`;
}

/** The window the decision names; what `functions.review_artifacts.settleAfter` is when nobody set it. */
export const DEFAULT_SETTLE_AFTER = "10m";

/**
 * The two connections every install has, named for their provider.
 *
 * Built in rather than added by hand for the reason the built-in executors are: almost every project
 * is on one of these two hosts, and a screen that opens empty asks the person to know a host, a kind
 * and a conventional variable name before it can tell them anything. A layer overrides a field of
 * one, or turns it off; "another host" adds a third under a name of its own.
 */
export const BUILTIN_FORGES: Record<string, JairaForgeConnection> = {
  gitlab: { provider: "gitlab", host: "gitlab.com", credential: "GITLAB_TOKEN" },
  github: { provider: "github", host: "github.com", credential: "GITHUB_TOKEN" },
};

export function defaultIntegrations(): JairaIntegrationsConfig {
  return { forges: structuredClone(BUILTIN_FORGES) };
}

/** What `functions.review_artifacts.publish` may be set to — see {@link PUBLISH_MODE_LABELS}. */
export const PUBLISH_MODES = ["ask", "allow", "deny"] as const;
export type PublishMode = (typeof PUBLISH_MODES)[number];

/** A push and a merge request leave the machine, so the default is to ask — once per task. */
export const DEFAULT_PUBLISH_MODE: PublishMode = "ask";

export const PUBLISH_MODE_LABELS: Record<PublishMode, string> = {
  ask: "Ask once per task",
  allow: "Allow",
  deny: "Never",
};

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const CONNECTION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$/;

/**
 * Parse the `integrations` block.
 *
 * Strict about what is PRESENT, like every block in `parseConfig`: a mis-spelled `credental` is a
 * connection that silently has no token, and the symptom — "cannot watch" — points nowhere near the
 * typo. The built-ins are laid under what was written, so a layer states only what it changes.
 */
export function parseIntegrations(raw: unknown): JairaIntegrationsConfig {
  const out = defaultIntegrations();
  if (raw === undefined) return out;
  const block = objectAt(raw, "config.integrations");
  onlyFields(block, ["forges"], "config.integrations");

  if (block["forges"] !== undefined) {
    for (const [name, entry] of Object.entries(objectAt(block["forges"], "config.integrations.forges"))) {
      const where = `config.integrations.forges.${name}`;
      if (!CONNECTION_NAME.test(name)) {
        throw new Error(`${where}: a connection's name is letters, digits, '-' and '_' — the host goes in its 'host' field`);
      }
      const spec = objectAt(entry, where);
      onlyFields(spec, ["provider", "host", "credential", "enabled", "apiUrl", "oauthClientId", "makeSshKey"], where);
      const merged = { ...(out.forges[name] ?? {}), ...spec } as Record<string, unknown>;

      const provider = merged["provider"];
      if (typeof provider !== "string" || !(FORGE_PROVIDERS as readonly string[]).includes(provider)) {
        throw new Error(`${where}.provider must be one of ${FORGE_PROVIDERS.join(", ")}`);
      }
      const host = typeof merged["host"] === "string" ? normalizeHost(merged["host"]) : "";
      if (!HOST.test(host)) {
        throw new Error(`${where}.host must be a host name as a git remote spells it — 'gitlab.com', not a URL`);
      }
      const credential = merged["credential"];
      if (credential !== undefined && (typeof credential !== "string" || !SECRET_NAME.test(credential))) {
        throw new Error(`${where}.credential NAMES the token (like GITLAB_TOKEN) — it never holds it`);
      }
      if (merged["enabled"] !== undefined && typeof merged["enabled"] !== "boolean") {
        throw new Error(`${where}.enabled must be true or false`);
      }
      const apiUrl = merged["apiUrl"];
      if (apiUrl !== undefined && (typeof apiUrl !== "string" || !/^https?:\/\/\S+$/.test(apiUrl))) {
        throw new Error(`${where}.apiUrl must be an http(s) URL`);
      }
      const clientId = merged["oauthClientId"];
      if (clientId !== undefined && (typeof clientId !== "string" || !/^\S+$/.test(clientId))) {
        throw new Error(`${where}.oauthClientId must be the OAuth app's client ID — one word, no spaces`);
      }
      if (merged["makeSshKey"] !== undefined && typeof merged["makeSshKey"] !== "boolean") {
        throw new Error(`${where}.makeSshKey must be true or false`);
      }
      out.forges[name] = {
        provider: provider as ForgeProviderKind,
        host,
        ...(credential !== undefined ? { credential: credential as string } : {}),
        ...(merged["enabled"] === false ? { enabled: false } : {}),
        ...(apiUrl !== undefined ? { apiUrl: (apiUrl as string).replace(/\/+$/, "") } : {}),
        ...(clientId !== undefined ? { oauthClientId: clientId as string } : {}),
        ...(merged["makeSshKey"] === false ? { makeSshKey: false } : {}),
      };
    }
  }

  // One connection per host: the git remote's host is what PICKS the connection, so two claiming one
  // host would be a choice nothing states. Turned-off ones are counted too — off is not absent.
  const byHost = new Map<string, string>();
  for (const [name, connection] of Object.entries(out.forges)) {
    const other = byHost.get(connection.host);
    if (other !== undefined) {
      throw new Error(
        `config.integrations.forges: '${other}' and '${name}' both name the host ${connection.host} — a git remote's host picks the connection, so a host has one`,
      );
    }
    byHost.set(connection.host, name);
  }

  return out;
}

/**
 * `publish` out of an unparsed `functions.review_artifacts` block — for a reader holding a layer's raw
 * document rather than the parsed configuration. `ask` when absent or unreadable.
 */
export function publishModeOf(reviewArtifacts: unknown): PublishMode {
  const mode = reviewArtifacts !== null && typeof reviewArtifacts === "object" ? (reviewArtifacts as Record<string, unknown>)["publish"] : undefined;
  return (PUBLISH_MODES as readonly unknown[]).includes(mode) ? (mode as PublishMode) : DEFAULT_PUBLISH_MODE;
}

function objectAt(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${where} must be an object`);
  return value as Record<string, unknown>;
}

function onlyFields(spec: Record<string, unknown>, allowed: string[], where: string): void {
  for (const field of Object.keys(spec)) {
    if (!allowed.includes(field)) throw new Error(`${where}.${field} is not a setting — it takes ${allowed.join(", ")}`);
  }
}

// --- two pure functions both sides need ------------------------------------------------------------

/**
 * A duration as the settings and a state's `remote` write one: `"10m"`, `"90s"`, `"2h"`, `"7d"`,
 * `"0"`. Milliseconds, or `undefined` for anything else.
 *
 * One unit per value, deliberately. `"1h30m"` is a second grammar to get wrong, and `"90m"` says it.
 */
export function parseDuration(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/.exec(text.trim());
  if (match === null) return undefined;
  const amount = Number(match[1]);
  const unit = match[2];
  // A bare number is only ever zero: `"10"` does not say ten of what.
  if (unit === undefined) return amount === 0 ? 0 : undefined;
  const scale = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit as "ms" | "s" | "m" | "h" | "d"];
  return Math.round(amount * scale);
}

/** The connection a host picks — the enabled one naming it, else none. */
export function connectionForHost(
  integrations: JairaIntegrationsConfig,
  host: string,
): { name: string; connection: JairaForgeConnection } | undefined {
  const wanted = normalizeHost(host);
  for (const [name, connection] of Object.entries(integrations.forges)) {
    if (connection.host === wanted && connection.enabled !== false) return { name, connection };
  }
  return undefined;
}

/** The key of a request the workflow did not name — one per task. */
export const DEFAULT_REMOTE_KEY = "review";

/**
 * The branch JaiRA pushes for a request: `jaira/<task>/<key>`, the key made safe for a ref.
 *
 * It carries the task's id so two tasks never push to one branch, and the key so two `each` elements
 * of one task do not either. A scoped name's key is `name#address`; what a ref cannot hold becomes `-`.
 */
export function remoteBranchName(taskId: string, key: string): string {
  const slug = key
    .replace(/[^A-Za-z0-9._/-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/\/{2,}/g, "/")
    .replace(/^[-./]+|[-./]+$/g, "");
  return `jaira/${taskId}/${slug.length > 0 ? slug : DEFAULT_REMOTE_KEY}`;
}

/** What a connection's check found — a {@link ProbeResult}'s sibling, with who the token is. */
export interface ForgeCheck {
  /** The connection's name in `integrations.forges`. */
  name: string;
  provider: ForgeProviderKind;
  host: string;
  status: "ok" | "failed" | "unconfigured" | "disabled";
  /** One line, addressed to the user: what was found, or why it could not be. */
  detail: string;
  /** What would fix a `failed` or `unconfigured` connection, in one imperative line. */
  fix?: string;
  identity?: ForgeIdentity;
  /** Where the named token resolved from — never the value. */
  credential?: SecretOrigin;
  /** Set when the connection names a token and nothing in the chain supplies it. */
  credentialMissing?: string;
  /**
   * How the token in use got there: `oauth` when a sign-in through the browser stored it — and it is
   * still the one the chain finds — `token` for one pasted, or put in a file by hand. Absent while no
   * token resolves — except `cli`: no token is stored, and the forge's own command line (`gh`, `glab`)
   * is signed in, so the connection goes through it (decision 0004, amended 2026-11-20).
   */
  via?: "oauth" | "token" | "cli";
  /** Which of this machine's ssh keys let it in to the host — checked once the connection is `ok`. */
  ssh?: ForgeSshKeys;
  /**
   * A sign-in through JaiRA's GitHub App ({@link githubAppOf}): the app, and whether its install on the
   * signed-in account covers every repository. The token sees only what the app is installed on, so a
   * repository the install leaves out answers 404 though the sign-in works. An install on ALL
   * repositories covers each one created later too (the person, 2026-12-04: "I want this app to be able
   * to access the users repos without having to do anything special whenever they add a new repo").
   */
  githubApp?: ForgeGithubApp;
  /**
   * Repositories this connection was REFUSED at though it signs in fine: a project's remote whose look
   * the forge answered 401, 403 or 404 (the repository watcher), or a push it would not take
   * (`git_push`). Signing in only asks who the token is, which a token scoped to other repositories
   * answers — so this is the one place a connection that works can say where it does not (the person,
   * 2026-11-25: "if github is broken why doesnt the connections page show it as broken?"). Cleared when
   * a look or a push there succeeds.
   */
  unreachable?: ForgeRepoProblem[];
  /**
   * The connection goes through the forge's command line (`gh`, `glab`), which is installed and no
   * longer signed in to the host — what it said. The check is `unconfigured` (there is no way in), and
   * one that worked before is a sign-in LOST: Settings says to sign in again (the person, 2026-11-25:
   * "whenever any git command fails using the oauth or the command line tool, we should check the tool
   * and properly show the user that they need to login in again").
   */
  signedOut?: string;
}

/** A GitHub App sign-in's install on the signed-in account — see {@link ForgeCheck.githubApp}. */
export interface ForgeGithubApp {
  /** The app, by the name in its URL. */
  app: string;
  /**
   * `all`: installed on the account for every repository, new ones included. `selected`: installed on
   * the repositories picked, so one created later is not seen until it is picked too. `missing`: not
   * installed on the account, so none of its repositories is seen. `unknown`: the installs could not be
   * read, so nothing is said about them.
   */
  install: "all" | "selected" | "missing" | "unknown";
  /** Where the install is made, or its repositories chosen: the install's own settings when there is one. */
  url: string;
}

/** Whether a GitHub App install leaves repositories out that the person would expect it to see. */
export function githubAppNeedsInstall(app: ForgeGithubApp | undefined): boolean {
  return app?.install === "selected" || app?.install === "missing";
}

/** A repository a forge connection was refused at — see {@link ForgeCheck.unreachable}. */
export interface ForgeRepoProblem {
  /** `owner/repo`, on the connection's host. */
  repository: string;
  /** What the forge or git said, one line. */
  detail: string;
  /** The projects whose remote points there, by directory — what the warning names. */
  projects: string[];
  /** When it was last refused, epoch ms. */
  at: number;
}

/**
 * Whether what a git, `gh` or `glab` command printed says it could not sign in, or was refused — a
 * reason to check the forge connections again (`AppService.forgeFailed`). Read off output as it
 * arrives, so a refusal inside a longer line (`git push …; git status`) is heard though the line exits 0.
 */
export function mentionsForgeRefusal(text: string): boolean {
  return (
    isAccessRefusal({ message: text }) ||
    /authentication failed|could not read username|invalid username or password|bad credentials|permission denied \(publickey\)|token (?:has )?expired|(?:gh|glab) auth login|not logged in|http 401|401 unauthorized/i.test(text)
  );
}

/**
 * Whether a failure is the forge REFUSING this connection at a repository — no access, or no such
 * repository as far as the token can see — rather than the network or the forge being down. Read off
 * an API answer's status (`status`), else what git printed: GitHub's "Write access to repository not
 * granted" and "Permission to … denied", "Repository not found", an https 401/403/404.
 */
export function isAccessRefusal(error: { message?: string; status?: number } | undefined): boolean {
  if (error === undefined) return false;
  if (error.status === 401 || error.status === 403 || error.status === 404) return true;
  const text = error.message ?? "";
  return /write access to repository not granted|permission to \S+ denied|repository not found|could not read from remote repository|the requested url returned error: 40[134]|answered 40[134]\b/i.test(text);
}

/** One of this machine's ssh keys, and whether it lets the machine in to a forge's host. */
export interface ForgeSshKey {
  /** Where it is: `~/.ssh/id_ed25519`, or `ssh-agent` for a key the agent holds with no file here. */
  path: string;
  /** `SHA256:…`, as `ssh-keygen -l` prints it. */
  fingerprint: string;
  /** The comment the key carries, when it carries one. */
  comment?: string;
  /**
   * `yes`: on the signed-in account, or ssh signed in with it. `no`: not on the account, or ssh refused
   * it. `unknown`: neither could be asked (a key that needs its passphrase, a host this machine does not
   * trust yet).
   */
  valid: "yes" | "no" | "unknown";
  /** Why, in a few words: `on @octo's account`, `ssh signs in as @octo`, `needs its passphrase`. */
  detail: string;
  /** JaiRA made it (`jaira_<host>_ed25519`). */
  jaira?: boolean;
}

/** What a forge connection's ssh check found on this machine. */
export interface ForgeSshKeys {
  keys: ForgeSshKey[];
  /** How validity was found out: the account's own list of keys, or an ssh sign-in with each. */
  by?: "account" | "ssh";
  /** Why some or all of it could not be found out. */
  note?: string;
  /** What this check did about having no key that works: made and added one, or why it could not. */
  made?: { ok: boolean; detail: string };
}

// --- signing in to a forge through the browser (RFC 8628) -------------------------------------------

/**
 * A forge sign-in waiting on the person: the code they type, and the page they type it on.
 *
 * The device authorization grant, because it is the one OAuth flow a desktop app completes without a
 * redirect it would have to listen for: the forge shows a page, the person types the code there, and
 * main polls until the forge says yes, no, or too late.
 */
export interface ForgeSignInPending {
  /** The connection's name in `integrations.forges`. */
  connection: string;
  provider: ForgeProviderKind;
  host: string;
  /** What the person types on the page — `WDJB-MJHT`. Shown as the forge sent it. */
  userCode: string;
  /**
   * The page to type it on. Opened in the browser when the sign-in starts — the plain page, never
   * RFC 8628's `verification_uri_complete` with the code already in it: approving through that link
   * on gitlab.com says "Device successfully authorized" and then refuses the token (`invalid_grant`),
   * while the same code typed on the plain page signs in (measured 2026-09-25, JaiRA's app and glab's).
   */
  verificationUri: string;
  /** Epoch ms after which the code is dead, and the sign-in ends as `expired`. */
  expiresAt: number;
  /** Epoch ms the sign-in started. */
  startedAt: number;
}

/**
 * What starting a forge sign-in came to. A refusal is an ANSWER, not a rejection — no OAuth app is
 * configured, the forge refused the client id — said as one sentence, with what would fix it.
 */
export type ForgeSignInStart = { ok: true; pending: ForgeSignInPending } | { ok: false; reason: string; fix?: string };

/**
 * How a forge sign-in ended — the payload of the `forge:signInFinished` push.
 *
 * `code` says which way it failed: `denied` (the person refused on the forge's page), `expired`
 * (nobody typed the code in time), `canceled` (Cancel in JaiRA, or the app closing), and `failed` for
 * everything else, with the forge's own words in `reason`. `login` is who the stored token belongs
 * to, when the check that follows a success could say.
 */
export type ForgeSignInOutcome =
  | { ok: true; connection: string; login?: string }
  | { ok: false; connection: string; code: "denied" | "expired" | "canceled" | "failed"; reason: string };

/** What signing out of a forge came to: the token removed, or why it could not be. */
export type ForgeSignOutOutcome = { ok: true } | { ok: false; reason: string };

// --- the row a task keeps per request ---------------------------------------------------------------

/**
 * One merge request as a TASK remembers it — the `remote_handles` row (decision 0004).
 *
 * Here rather than in `@jaira/persistence` because `@jaira/runtime` reads and writes it through
 * {@link RemoteHandlePort} and cannot import the package that stores it.
 */
export interface RemoteHandleRow {
  taskId: string;
  key: string;
  provider: ForgeProviderKind;
  host: string;
  project: string;
  /** The git remote pushed to — `origin`. */
  remote: string;
  branch: string;
  target: string;
  /** Absent until the request is opened: a pushed branch is a row before it is a request. */
  number?: number;
  url?: string;
  /** The commit last pushed to `branch`. */
  pushedHead?: string;
  cursor: ProbeCursor;
  /** Ids of comments, threads' comments and reviews already folded into a settlement or shown. */
  seen: string[];
  /** Epoch ms at which a quiet window runs out. Absent ⇒ no window is running. */
  settleAt?: number;
  /** The window's length for this request, when a state's `remote` overrode the default. */
  settleAfterMs?: number;
  /** True while something is parked on this request — the ONLY rows the poller looks at. */
  awaiting: boolean;
  /** The parked gate's request id, when a gate (rather than `on_remote_event`) is what waits. */
  requestId?: string;
  /** When the forge was last read for this request, and what failed if that read failed. */
  checkedAt?: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

/** What a caller may change about a row after it exists. `null` clears a nullable column. */
export interface RemoteHandlePatch {
  number?: number;
  url?: string;
  pushedHead?: string;
  target?: string;
  cursor?: ProbeCursor;
  seen?: string[];
  settleAt?: number | null;
  settleAfterMs?: number | null;
  awaiting?: boolean;
  requestId?: string | null;
  checkedAt?: number;
  lastError?: string | null;
}

/**
 * One of a task's merge requests, as the gate's remote strip draws it: where it lives, whether the
 * forge can be reached, who has spoken there, and — only while one is running — when the quiet
 * window closes.
 */
export interface RemoteStatusView {
  key: string;
  provider: ForgeProviderKind;
  host: string;
  project: string;
  branch: string;
  target: string;
  number?: number;
  url?: string;
  awaiting: boolean;
  /** Epoch ms. Present only while a window is running. */
  settleAt?: number;
  checkedAt?: number;
  /** Why the last read failed. The gate is still answerable here; the forge just cannot be heard. */
  error?: string;
  /** Who has commented there, other than the token's own account — in order of first appearance. */
  commenters: string[];
  /** What the forge has said so far, as the notes a settlement would carry: by change id. */
  notes?: Record<string, unknown[]>;
}

/** What the primitives and the poller need of the store. `@jaira/persistence` implements it. */
export interface RemoteHandlePort {
  get(taskId: string, key: string): RemoteHandleRow | undefined;
  forTask(taskId: string): RemoteHandleRow[];
  /** The rows something is parked on — "nothing parked, nothing polled" is this list being empty. */
  awaiting(): RemoteHandleRow[];
  /** Make the row for a request, or return the one already there — never a second. */
  ensure(identity: Pick<RemoteHandleRow, "taskId" | "key" | "provider" | "host" | "project" | "remote" | "branch" | "target">): RemoteHandleRow;
  update(taskId: string, key: string, patch: RemoteHandlePatch): RemoteHandleRow | undefined;
  byRequest(requestId: string): RemoteHandleRow | undefined;
  stopAwaiting(taskId: string): void;
}

/** A row as the data a function returns. `undefined` until the request has been opened. */
export function handleOfRow(row: RemoteHandleRow): RemoteHandle | undefined {
  if (row.number === undefined || row.url === undefined) return undefined;
  return {
    id: remoteHandleId(row.provider, row.host, row.project, row.number),
    provider: row.provider,
    host: row.host,
    project: row.project,
    branch: row.branch,
    target: row.target,
    number: row.number,
    url: row.url,
    head: row.pushedHead ?? "",
  };
}

// --- JaiRA's signature on what it posts ---------------------------------------------------------

/**
 * Every comment and reply JaiRA posts to a forge is SIGNED (the person's ruling, 2026-09-25): a
 * visible first line saying who wrote it — `🤖 claude-opus-5-5 · via JaiRA`, the model of the agent or
 * turn that asked for it, or `🤖 JaiRA` where no model asked (a person's words JaiRA carried, the
 * review's own closing line) — and a hidden marker at the end, `<!-- jaira:comment model=… task=… -->`,
 * which is how JaiRA knows its own words when it reads the request back.
 *
 * The marker, not the account, is what "JaiRA's own" means. The connection's token belongs to the
 * person, so the account is theirs too: a comment they write on the forge themselves is theirs, fires
 * `merge_request.commented`, and counts on a review gate; one JaiRA posted with the same token is
 * never an event and never settles anything, because it carries the marker.
 */
export interface CommentSignature {
  /** The model that asked for it, when one did. */
  model?: string;
  /** The task it was posted for. */
  taskId?: string;
}

/**
 * The marker, where {@link signComment} puts it: the END of the body. A comment that only quotes one
 * part-way through is somebody's, answering JaiRA — not JaiRA's.
 */
const MARKER = /<!--\s*jaira:comment\b([^>]*)-->\s*$/;

/** A marker attribute's value: no spaces, and nothing that would end the HTML comment. */
const attr = (value: string): string => value.trim().replace(/\s+/g, "_").replace(/-->|[<>"]/g, "");

/** The comment's first line: who wrote it. */
export function signatureLine(signature: CommentSignature): string {
  const model = signature.model !== undefined && signature.model.trim().length > 0 ? signature.model.trim() : undefined;
  return model !== undefined ? `🤖 ${model} · via JaiRA` : "🤖 JaiRA";
}

/** The hidden marker that ends a signed comment. */
export function commentMarker(signature: CommentSignature): string {
  const model = signature.model !== undefined && signature.model.trim().length > 0 ? attr(signature.model) : "JaiRA";
  const task = signature.taskId !== undefined && signature.taskId.length > 0 ? ` task=${attr(signature.taskId)}` : "";
  return `<!-- jaira:comment model=${model}${task} -->`;
}

/** `body`, signed: the visible line first, the marker last. A body already signed is returned as it is. */
export function signComment(body: string, signature: CommentSignature): string {
  if (isJairaComment(body)) return body;
  return `${signatureLine(signature)}\n\n${body}\n\n${commentMarker(signature)}`;
}

/** Whether JaiRA wrote this — it ends with the marker. */
export function isJairaComment(body: string | undefined): boolean {
  return body !== undefined && MARKER.test(body);
}

/** What a signed comment's marker says, or `undefined` for a comment JaiRA did not write. */
export function commentSignatureOf(body: string | undefined): CommentSignature | undefined {
  const found = body !== undefined ? MARKER.exec(body) : null;
  if (found === null) return undefined;
  const out: CommentSignature = {};
  for (const [, key, value] of (found[1] ?? "").matchAll(/(\w+)=(\S+)/g)) {
    if (key === "model" && value !== "JaiRA") out.model = value;
    if (key === "task") out.taskId = value;
  }
  return out;
}
