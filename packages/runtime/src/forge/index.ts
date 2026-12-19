/**
 * Integrations: a connection becomes a provider, and a connection is CHECKED (decision 0004 §1).
 *
 * The providers, the transport and the check are `@declarative-ai/connectors/git`'. What is JaiRA's is
 * bound here, once, so every caller gets it without saying so: its secret chain ({@link SecretResolver})
 * and `gh`/`glab` through its {@link Exec} seam, its comment marker (`isJairaComment`), its `User-Agent`,
 * its GitHub App (`githubAppOf`), and where its Settings put a connection and look for a token.
 */
import {
  checkForge as connectorCheckForge,
  forgeAccess as connectorForgeAccess,
  forgeProvider as connectorForgeProvider,
  type ForgeAccess as ConnectorForgeAccess,
  type ForgeProvider,
  type ForgeProviderSettings,
  type ForgeWay as ConnectorForgeWay,
} from "@declarative-ai/connectors/git";
import { githubAppOf, isJairaComment, type ForgeCheck, type JairaForgeConnection, type JairaIntegrationsConfig, type SecretSource } from "@jaira/shared";
import type { SecretResolver } from "../secrets";
import { connectorCli, type ForgeCliOptions } from "./cli";
import type { ForgeHttp } from "./http";

export * from "./http";
export * from "./deviceFlow";
export * from "./cli";
export { GitHubProvider, GitLabProvider, GITHUB_READ_QUERY, GITHUB_REPLY_MUTATION, GITHUB_RESOLVE_MUTATION } from "@declarative-ai/connectors/git";

export interface ForgeOptions {
  secrets: SecretResolver;
  /** The transport. Injected by every test; the platform `fetch` otherwise. */
  http?: ForgeHttp;
  now?: () => number;
  /**
   * Where a sign-in through the browser WROTE the token under a secret name, if one did — what makes
   * a check say `via: "oauth"`. Only while the chain still finds that name there: a token found
   * anywhere else is some other token, and is `token`.
   */
  signedIn?: (credential: string) => SecretSource | undefined;
  /**
   * The forge's own command line (`gh`, `glab`), for a connection no token is stored for: the same
   * provider, its requests sent through the command line as whoever it is signed in as (decision 0004,
   * amended 2026-11-20). Absent: a connection with no token has no way in, as before.
   */
  cli?: ForgeCliOptions;
}

/** How a provider reaches its forge: with a token over the API, or through the forge's command line. */
export type ForgeWay = { token: string } | { cli: ForgeCliOptions };

/** What JaiRA says of itself to every forge, and which comments are its own. */
const JAIRA: Required<Pick<ForgeProviderSettings, "isOwn" | "userAgent">> = {
  // JaiRA's own words are the ones carrying its marker — not the token's account, which is the person's.
  isOwn: isJairaComment,
  userAgent: "jaira",
};

/** JaiRA's options as the connectors take them. */
function connectorOptions(options: ForgeOptions) {
  return {
    ...JAIRA,
    secrets: options.secrets,
    ...(options.http !== undefined ? { http: options.http } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.signedIn !== undefined ? { signedIn: options.signedIn } : {}),
    ...(options.cli !== undefined ? { cli: connectorCli(options.cli) } : {}),
    githubApp: githubAppOf,
    places: { connections: "Settings → Connections → Forges", secrets: "anywhere JaiRA looks" },
  };
}

/**
 * The provider for a connection, given the token's value or the command line to go through. The only
 * place a provider is constructed: the same class either way, only its transport differs.
 */
export function forgeProvider(connection: JairaForgeConnection, way: string | ForgeWay, options: Pick<ForgeOptions, "http" | "now"> = {}): ForgeProvider {
  const chosen: string | ConnectorForgeWay = typeof way === "string" || "token" in way ? way : { cli: connectorCli(way.cli) };
  return connectorForgeProvider(connection, chosen, { ...JAIRA, ...(options.http !== undefined ? { http: options.http } : {}), ...(options.now !== undefined ? { now: options.now } : {}) });
}

/**
 * The provider a git remote's HOST picks, with its token resolved.
 *
 * Refuses rather than returning something half-working. GitLab with no token can still push and open
 * (push options need only git credentials) but cannot WATCH, and a request nobody hears is worse than
 * no request — so a caller that needs a provider gets one that can do everything, or a reason.
 */
export function forgeForHost(integrations: JairaIntegrationsConfig, host: string, options: ForgeOptions): ForgeProvider {
  return forgeAccess(integrations, host, options).provider;
}

/**
 * What {@link forgeForHost} finds, with the token's VALUE beside the provider — for the one caller
 * that hands the token to something other than the provider: `git_push`, which gives it to git
 * (decision 0010 §1). Held in memory for the call and never written anywhere.
 */
export type ForgeAccess = ConnectorForgeAccess<JairaForgeConnection>;

export function forgeAccess(integrations: JairaIntegrationsConfig, host: string, options: ForgeOptions): ForgeAccess {
  return connectorForgeAccess(integrations, host, connectorOptions(options));
}

/** Check one connection by asking its host who the token is. Never throws: a failure IS the result. */
export function checkForge(name: string, connection: JairaForgeConnection, options: ForgeOptions): Promise<ForgeCheck> {
  return connectorCheckForge(name, connection, connectorOptions(options));
}

/** Every connection, checked side by side — one slow host does not hold the others' answers back. */
export function checkForges(integrations: JairaIntegrationsConfig, options: ForgeOptions): Promise<ForgeCheck[]> {
  return Promise.all(Object.entries(integrations.forges).map(([name, connection]) => checkForge(name, connection, options)));
}