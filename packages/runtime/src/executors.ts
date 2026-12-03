/**
 * The executor inventory and its health check (DESIGN §8.1, §8.2).
 *
 * "Executor" is the user-facing word for what the registry calls a delegated agent runtime: the
 * things a state reaches with `operation.function: "claude-cli"`. There are three built in and any
 * number configured, and until now the only way to find out whether one actually worked on this
 * machine was to start a task and watch it fail.
 *
 * This module answers two questions the app needs and the CLI benefits from:
 *
 *  - **Which executors exist, and is each one turned on?** `enabled: false` removes a runtime from
 *    the registry rather than registering a stub that refuses when called, so a workflow that
 *    cannot run here fails at start with "unregistered function" instead of halfway through.
 *  - **Would this one work if a state named it?** {@link probeExecutor} runs the check without
 *    running the agent: the binary resolves and answers, it is signed in (claude, codex), and the
 *    credential the config names is findable. It never starts a session and never spends money.
 *
 * A probe reports what it OBSERVED, and says so when it could not observe anything. "Not checked"
 * is a distinct outcome from "working", because reporting an unverifiable executor as healthy is
 * the failure this whole surface exists to prevent.
 */
import { createRequire } from "node:module";
import { join, posix, win32 } from "node:path";
import {
  BUILTIN_EXECUTORS,
  CLAUDE_TOKEN_LABEL,
  CLAUDE_TOKEN_METHOD,
  EXECUTOR_KINDS,
  type AgentAccount,
  type AgentInstall,
  type SignInOutcome,
  type CredentialUse,
  type ExecutorInfo,
  type ExecutorKind,
  type JairaAgentConfig,
  type JairaConfig,
  type JairaExecutorConfig,
  type JairaGenericCliAgent,
  type ProbeResult,
  type ProbeStatus,
  type SecretOrigin,
} from "@jaira/shared";
import { AGENT_CLI, AGENT_CODEX, AGENT_SDK, CLAUDE_TOKEN_VARIABLE } from "./agents";
import { agentInstallOf, agentPackageOf, agentTitleOf, installChoicesFor } from "./agentInstall";
import { gatherInstallFacts, inGuest, installOriginOf, type AgentPackage, type InstallDeps, type InstallFacts, type InstallLookup } from "./install";
import { SIGN_IN_COMMANDS, signInCommand } from "./agentOutcome";
import { AGENT_GENERIC_CLI, bridgesOnly } from "./genericAgent";
import type { Exec } from "./exec";
import { onMachine, type ExecEnv } from "./paths";
import { SecretResolver } from "./secrets";
import { SDK_KEY_NAMES } from "./sdkCredential";
import { resolvePluginRoot } from "./plugins";

// The wire shapes live in `shared` so the renderer can name them; the behaviour lives here.
export type { ExecutorInfo, ExecutorKind, ProbeResult, ProbeStatus } from "@jaira/shared";

/** The default binary for each CLI-backed built-in. */
const DEFAULT_COMMANDS: Record<string, string> = {
  [AGENT_CLI]: "claude",
  [AGENT_CODEX]: "codex",
};

/** Enabled unless config says otherwise — a project that configures nothing gets everything. */
function isEnabled(spec: JairaExecutorConfig | undefined): boolean {
  return spec?.enabled !== false;
}

/**
 * Attach only the optional fields that have a value.
 *
 * `exactOptionalPropertyTypes` is on, so `{ command: undefined }` is not the same as an absent
 * `command` — and an IPC payload with explicit `undefined`s survives structured cloning as null.
 */
function withOptional<T extends object>(base: T, extra: Record<string, string | undefined>): T {
  const out: Record<string, unknown> = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(extra)) if (value !== undefined) out[key] = value;
  return out as T;
}

/**
 * Every executor this project could use, built-ins first and configured CLIs after.
 *
 * Built-ins are always LISTED, even when disabled — the list is what the settings UI renders, and
 * an executor you turned off has to stay visible or there is no way to turn it back on.
 */
export function listExecutors(agents: JairaAgentConfig = {}): ExecutorInfo[] {
  const out: ExecutorInfo[] = [
      withOptional<ExecutorInfo>(
        {
          name: AGENT_SDK,
          kind: "sdk",
          enabled: isEnabled(agents.claudeCode),
          credentialUse: credentialUseOf("sdk"),
          policyEnforcement: "callback",
        },
        { credential: agents.claudeCode?.credential },
      ),
      withOptional<ExecutorInfo>(
        {
          name: AGENT_CLI,
          kind: "cli",
          enabled: isEnabled(agents.claudeCli),
          credentialUse: credentialUseOf("cli"),
          policyEnforcement: "callback",
        },
        // No credential: `claude` signs itself in, and the parser refuses one under `claudeCli`.
        { command: agents.claudeCli?.command ?? DEFAULT_COMMANDS[AGENT_CLI] },
      ),
      withOptional<ExecutorInfo>(
        {
          name: AGENT_CODEX,
          kind: "codex",
          enabled: isEnabled(agents.codex),
          credentialUse: credentialUseOf("codex"),
          policyEnforcement: "config",
        },
        {
          command: agents.codex?.command ?? DEFAULT_COMMANDS[AGENT_CODEX],
          credential: agents.codex?.credential,
          sandbox: agents.codex?.sandbox,
        },
      ),
  ];
  for (const spec of agents.genericCli ?? []) {
    out.push(
      (
        withOptional<ExecutorInfo>(
          {
            name: spec.name ?? AGENT_GENERIC_CLI,
            kind: "generic",
            enabled: isEnabled(spec),
            credentialUse: credentialUseOf("generic"),
            // A generic binary has no permission callback, which is the whole of §8.2's objection —
            // unless its registration turns its own tools off and serves it ours over the bridge.
            policyEnforcement: bridgesOnly(spec) ? "config" : "none",
          },
          { command: spec.command, credential: spec.credential },
        )
      ),
    );
  }
  return out;
}

/** What a credential means for this kind — the one table, read rather than re-decided. */
function credentialUseOf(kind: ExecutorKind): CredentialUse {
  return EXECUTOR_KINDS[kind].credential;
}

/** Which built-in adapters `registerAgentRuntimes` should install for this config. */
export function enabledAdapters(agents: JairaAgentConfig = {}): Array<"sdk" | "cli" | "codex"> {
  const out: Array<"sdk" | "cli" | "codex"> = [];
  if (isEnabled(agents.claudeCode)) out.push("sdk");
  if (isEnabled(agents.claudeCli)) out.push("cli");
  if (isEnabled(agents.codex)) out.push("codex");
  return out;
}

/** The generic CLIs that are turned on — what `registerGenericAgents` should receive. */
export function enabledGenericAgents(agents: JairaAgentConfig = {}): JairaGenericCliAgent[] {
  return (agents.genericCli ?? []).filter((spec) => isEnabled(spec));
}

export interface ProbeOptions {
  exec: Exec;
  execEnv?: ExecEnv;
  secrets?: SecretResolver;
  /** How long the version check may take. A missing binary should fail fast, not hang the UI. */
  timeoutMs?: number;
  /** Resolve a module id — injected so a test can check the SDK branch without installing it. */
  resolve?: (id: string) => string;
  /**
   * Also report how the agents JaiRA can install (claude, codex, gemini, agy, muse, opencode) got here and
   * what installs or updates them (`agentInstall.ts`). Absent, nothing is looked up: the lookup is file checks on this machine (one
   * `sh` inside WSL), and only a caller that will offer the install asks for it.
   */
  install?: InstallDeps;
  /**
   * Make a folder reachable by the bare command from here on — for an agent npm installed beside its
   * own Node.js (under fnm or nvm) in a folder this app's PATH does not reach: it is run by that node,
   * which only the folder's being on the PATH finds. Not inside WSL or a container.
   */
  reach?: (dir: string) => void;
}

/**
 * An agent npm installed beside its own Node.js — in a version manager's Node folder, which this app's
 * PATH does not reach — made reachable: it is a script that folder's `node` runs, which a saved path
 * alone would not find. The folder added, when one was.
 */
function reachBesideNode(pkg: AgentPackage, facts: InstallFacts, lookup: InstallLookup, reach: ((dir: string) => void) | undefined): string | undefined {
  const found = facts.found;
  if (reach === undefined || found === undefined || found.broken || found.onPath || inGuest(lookup) || pkg.npm === undefined) return undefined;
  if (installOriginOf(found.real, pkg)?.method !== "npm") return undefined;
  const path = facts.platform === "win32" ? win32 : posix;
  const dir = path.dirname(found.path);
  if (!lookup.deps.isFile(path.join(dir, facts.platform === "win32" ? "node.exe" : "node"))) return undefined;
  reach(dir);
  return dir;
}

/** The package the `claude-code` runtime drives in process. */
const AGENT_SDK_MODULE = "@anthropic-ai/claude-agent-sdk";

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Resolve a module id from this package's own position, under either module system.
 *
 * `createRequire(import.meta.url)` is the obvious spelling and it is wrong here: the Electron main
 * process is bundled to CJS, where esbuild empties `import.meta` — `createRequire(undefined)` then
 * throws a TypeError, so probing an `sdk` executor in the real app failed with a crash instead of an
 * answer. `__filename` exists in exactly the case `import.meta` does not, so branching on it keeps
 * one expression correct in both and keeps `import.meta` out of a CJS bundle entirely.
 *
 * Built lazily rather than at module load: this is only needed by the `sdk` branch, and a resolver
 * that throws while being constructed would take the whole inventory down with it.
 */
export function defaultResolve(id: string): string {
  const base = typeof __filename === "string" ? __filename : join(process.cwd(), "noop.js");
  return createRequire(base).resolve(id);
}

/**
 * Check one executor without running it.
 *
 * The version flag is the check because it is the one invocation every one of these binaries
 * supports, exits from immediately, and cannot be talked into doing work. Anything richer would
 * mean starting a session — which costs money and is exactly what a user pressing "Test" does not
 * expect to happen. A runtime that signs itself in is then asked its sign-in status, which is as
 * free: installed and signed out is `failed`, because no session it starts can make a call.
 */
export async function probeExecutor(info: ExecutorInfo, given: ProbeOptions): Promise<ProbeResult> {
  // An agent is the machine's: a workspace's container (decision 0027) is not where it is looked for.
  const options = onMachine(given);
  if (!info.enabled) {
    return { name: info.name, status: "disabled", detail: "turned off in this project's configuration" };
  }

  // Checked for every kind that USES one. `claude-cli` does not: it carries the subscription its user
  // signed into, so reporting it unhealthy for a missing API key would be reporting a fault that does
  // not exist — and offering to fix it would be offering to store a secret nothing reads.
  const credential = probeCredential(info, options.secrets);

  if (info.kind === "sdk") {
    const resolve = options.resolve ?? defaultResolve;
    try {
      resolvePluginRoot(AGENT_SDK_MODULE, resolve);
    } catch {
      return {
        name: info.name,
        status: "failed",
        detail: `'${AGENT_SDK_MODULE}' is not installed, so the in-process adapter cannot run`,
        fix: "download the Claude Agent SDK plugin on the About page (`jaira plugin install claude-agent-sdk`), or use claude-cli instead — it needs neither the package nor a key",
        ...credential,
      };
    }
    if (credential.credentialMissing !== undefined) {
      return {
        name: info.name,
        status: "failed",
        detail: `the SDK is installed, but no value was found for '${credential.credentialMissing}'`,
        fix: `store a value for '${credential.credentialMissing}', or use claude-cli — it runs on its own subscription`,
        ...credential,
        keyNeeded: credential.credentialMissing,
      };
    }
    // A REQUIRED key that config never names is just as fatal as one that will not resolve, and used
    // to pass silently: with no `credential` field there was nothing to look up, so the probe reported
    // an SDK adapter that cannot make a single call as healthy.
    if (info.credential === undefined && !hasAnyKey(options.secrets, SDK_KEY_NAMES)) {
      return {
        name: info.name,
        status: "failed",
        detail: `the SDK is installed, but no API key is configured — ${SDK_KEY_NAMES[0]} is not set`,
        fix: `store a key under ${SDK_KEY_NAMES[0]}, or use claude-cli — it runs on its own subscription`,
        keyNeeded: SDK_KEY_NAMES[0],
      };
    }
    return {
      name: info.name,
      status: "ok",
      detail: `'${AGENT_SDK_MODULE}' is installed`,
      ...credential,
    };
  }

  if (info.command === undefined) {
    return { name: info.name, status: "not-checked", detail: "no command is configured to check", ...credential };
  }

  // Where the binary is and how it got there, for an agent JaiRA can install — asked beside the
  // version, since a missing binary's row offers the install and a present one's the update.
  const pkg = options.install !== undefined ? agentPackageOf(info) : undefined;
  let lookup = { exec: options.exec, deps: options.install!, ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}), ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}) };
  let facts = pkg !== undefined ? await gatherInstallFacts(info.command, pkg, lookup) : undefined;
  const reached = pkg !== undefined && facts !== undefined ? reachBesideNode(pkg, facts, lookup, options.reach) : undefined;
  // Looked at again with the folder on the PATH: `deps` was read before `reach` changed this process's.
  if (pkg !== undefined && reached !== undefined) {
    lookup = { ...lookup, deps: { ...lookup.deps, pathDirs: [...lookup.deps.pathDirs, reached] } };
    facts = (await gatherInstallFacts(info.command, pkg, lookup)) ?? facts;
  }
  const listed = pkg !== undefined && facts !== undefined ? agentInstallOf(pkg, facts) : undefined;
  const choices = pkg !== undefined && facts !== undefined ? await installChoicesFor(pkg, agentTitleOf(info), info.command, facts, lookup) : undefined;
  const install = listed !== undefined ? { ...listed, ...(choices !== undefined ? { choices } : {}) } : undefined;
  const withInstall = install !== undefined ? { install } : {};

  const missing =
    install?.install !== undefined
      ? `install it from Settings → Connections → Agents, or point this executor at its full path`
      : `'${info.command}' was not found — install it, or point this executor at its full path`;
  // What the binary's absence MEANS, when the lookup found more than the run did: installed where this
  // app's PATH does not reach, or a link left behind by an install half-removed.
  const notRunnable = notRunnableOf(info.command, install);
  let result;
  try {
    result = await options.exec.run(info.command, ["--version"], {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
  } catch (e) {
    return {
      name: info.name,
      status: "failed",
      detail: notRunnable?.detail ?? `'${info.command}' could not be started: ${(e as Error).message}`,
      fix: notRunnable?.fix ?? missing,
      ...credential,
      ...withInstall,
    };
  }

  if (result.timedOut) {
    return {
      name: info.name,
      status: "failed",
      detail: `'${info.command} --version' did not answer in time`,
      fix: missing,
      ...credential,
      ...withInstall,
    };
  }
  if (result.code !== 0) {
    // A non-zero exit is reported with the binary's OWN words: "not recognized" and "permission
    // denied" are different problems, and paraphrasing them loses the difference.
    const said = (result.stderr || result.stdout).trim().split(/\r?\n/)[0] ?? "";
    return {
      name: info.name,
      status: "failed",
      detail: notRunnable?.detail ?? `'${info.command} --version' exited ${result.code}${said ? `: ${said}` : ""}`,
      fix: notRunnable?.fix ?? missing,
      ...credential,
      ...withInstall,
    };
  }

  const version = (result.stdout || result.stderr).trim().split(/\r?\n/)[0]?.trim();

  // A binary that answers `--version` is installed, not usable: signed out, every session it starts
  // fails at its first call. A configured key is how codex runs instead of its sign-in, so its sign-in
  // is only asked about when no key is named.
  const signIn = SIGN_IN[info.kind];
  let accounts: AgentAccount[] | undefined;
  if (signIn !== undefined && info.credential === undefined) {
    // A long-lived sign-in JaiRA keeps for claude is what its runs are handed, so it is what is asked
    // about: claude reads it before its own file, and names it as a sign-in of its own.
    const token = info.kind === "cli" ? options.secrets?.lookup(CLAUDE_TOKEN_VARIABLE)?.value : undefined;
    const held = token !== undefined && token.length > 0 ? token : undefined;
    const read = await checkSignIn(info.command, signIn, options, held !== undefined ? { [CLAUDE_TOKEN_VARIABLE]: held } : undefined);
    accounts = read?.accounts.map((account) => (held !== undefined && account.method === "oauth_token" ? { ...account, label: CLAUDE_TOKEN_LABEL, method: CLAUDE_TOKEN_METHOD } : account));
    // A warning, not a failure: the binary runs, and the logins under it say who is missing. The detail
    // says what was asked and what it answered — "'claude' responded" beside "not signed in" read as a
    // contradiction. Whether the sign-in on file stopped working (`lapsed`) the engine lays over this,
    // since it is the one that reads where each agent keeps it.
    if (read?.signedIn === false) {
      return { name: info.name, status: "needs-sign-in", detail: `'${[info.command, ...signIn.status].join(" ")}' says it is not signed in`, ...(version ? { version } : {}), accounts: [], ...withInstall };
    }
  }

  if (credential.credentialMissing !== undefined) {
    return {
      name: info.name,
      status: "failed",
      detail: `'${info.command}' runs, but no value was found for '${credential.credentialMissing}'`,
      fix: `store a value for '${credential.credentialMissing}', or clear the field to let the binary sign itself in`,
      ...(version ? { version } : {}),
      ...credential,
      ...withInstall,
    };
  }
  return {
    name: info.name,
    status: "ok",
    // Who it signs in as is the logins list's to say; the sentence says so only when there is no list.
    detail:
      info.credentialUse === "none" && accounts === undefined
        ? `'${info.command}' responded — it signs itself in, so no key is needed`
        : `'${info.command}' responded`,
    ...(version ? { version } : {}),
    ...credential,
    ...(accounts !== undefined ? { accounts } : {}),
    ...withInstall,
  };
}

/**
 * Why a binary that would not run is not runnable, when the install lookup knows better than the
 * spawn's ENOENT: it is installed where this app's PATH does not reach (a Mac app started from the
 * Finder reaches none of `~/.local/bin`, Homebrew's or nvm's), or it is a link whose target is gone.
 */
function notRunnableOf(command: string, install: AgentInstall | undefined): { detail: string; fix: string } | undefined {
  if (install?.path === undefined) return undefined;
  if (install.broken === true) {
    return {
      detail: `'${install.path}' is a link to a file that is gone — what is left of an install`,
      fix: install.update !== undefined ? `reinstall it (${install.update.display}) from Settings → Connections → Agents` : `install it again, or point this executor at its full path`,
    };
  }
  if (install.onPath === false) {
    return {
      detail: `'${command}' is installed at ${install.path}, which this app's PATH does not reach`,
      fix: `point this executor at ${install.path} — Settings → Connections → Agents offers it`,
    };
  }
  return undefined;
}

/** What a sign-in status said: whether it is signed in, and as whom. */
interface SignInRead {
  signedIn: boolean;
  /** Every sign-in the binary holds, the one it uses marked `active`. Empty when signed out. */
  accounts: AgentAccount[];
}

/** How a runtime that signs itself in reports whether it is. */
interface SignInCheck {
  status: string[];
  /** A clear answer, or undefined when the output says neither. */
  read: (result: { code: number | null; stdout: string; stderr: string }) => SignInRead | undefined;
}

const SIGN_IN: Partial<Record<ExecutorKind, SignInCheck>> = {
  // ✅ OBSERVED (claude 2.1.142) — signed in, exit 0: `{ "loggedIn": true, "authMethod": "claude.ai",
  // "apiProvider": "firstParty", "email": "…", "orgId": "…", "orgName": "…", "subscriptionType": "max" }`;
  // signed out, exit 1: `{ "loggedIn": false, "authMethod": "none", "apiProvider": "firstParty" }`.
  cli: {
    status: ["auth", "status", "--json"],
    read: ({ stdout }) => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(stdout) as Record<string, unknown>;
      } catch {
        return undefined;
      }
      if (parsed === null || typeof parsed !== "object" || typeof parsed["loggedIn"] !== "boolean") return undefined;
      if (!parsed["loggedIn"]) return { signedIn: false, accounts: [] };
      const text = (key: string): string | undefined => (typeof parsed[key] === "string" && parsed[key] !== "" ? (parsed[key] as string) : undefined);
      // A cloud provider (bedrock, vertex) signs in through that provider, which is the method worth naming.
      const provider = text("apiProvider");
      const method = provider !== undefined && provider !== "firstParty" ? provider : text("authMethod");
      const account: AgentAccount = { label: text("email") ?? method ?? "signed in", active: true };
      if (method !== undefined) account.method = method;
      if (text("subscriptionType") !== undefined) account.plan = text("subscriptionType")!;
      if (text("orgName") !== undefined) account.organization = text("orgName")!;
      return { signedIn: true, accounts: [account] };
    },
  },
  // ✅ OBSERVED (codex-cli 0.147.0): "Logged in using ChatGPT", or "Not logged in" with exit 1. An API
  // key sign-in follows its method with " - " and a masked key; only the method is kept.
  codex: {
    status: ["login", "status"],
    read: ({ stdout, stderr }) => {
      const said = `${stdout}\n${stderr}`;
      if (/\bnot logged in\b/i.test(said)) return { signedIn: false, accounts: [] };
      const using = /\blogged in using (.+?)(?:\s+-\s+.*)?$/im.exec(said)?.[1]?.trim();
      if (using !== undefined) return { signedIn: true, accounts: [{ label: using, method: using, active: true }] };
      if (/\blogged in\b/i.test(said)) return { signedIn: true, accounts: [] };
      return undefined;
    },
  },
};

/**
 * Ask the binary whether it is signed in. Anything short of a clear answer — a version too old to
 * have the subcommand, a hang, output in a shape not recognized — is `undefined`, never a verdict:
 * failing a working executor on an unreadable answer is as wrong as passing a signed-out one.
 */
async function checkSignIn(command: string, check: SignInCheck, options: ProbeOptions, env?: Record<string, string>): Promise<SignInRead | undefined> {
  try {
    const result = await options.exec.run(command, check.status, {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      ...(env !== undefined ? { env } : {}),
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    return result.timedOut ? undefined : check.read(result);
  } catch {
    return undefined;
  }
}

/**
 * Is ANY of these set, anywhere in the chain? The un-named fallback the SDK itself would find.
 *
 * The resolver, when there is one, is the ONLY source consulted — it already ends in the process
 * environment, and reading `process.env` beside it would bypass the injected environment a test
 * resolver exists to provide.
 */
function hasAnyKey(secrets: SecretResolver | undefined, names: readonly string[]): boolean {
  return secrets !== undefined
    ? names.some((name) => secrets.describe(name) !== undefined)
    : names.some((name) => process.env[name] !== undefined);
}

/**
 * Resolve the named credential, reporting only its ORIGIN — the value must not leave this process.
 *
 * A `none` executor is skipped entirely rather than merely reported as having no credential: the
 * parser refuses the field there, so config cannot name one, and looking anyway would only invite the
 * "found it in the environment" answer for a key the runtime will never read.
 */
function probeCredential(
  info: ExecutorInfo,
  secrets: SecretResolver | undefined,
): { credential?: SecretOrigin; credentialMissing?: string } {
  if (info.credentialUse === "none" || info.credential === undefined) return {};
  const origin = secrets?.describe(info.credential);
  if (origin === undefined) return { credentialMissing: info.credential };
  return { credential: origin };
}

/**
 * A probe with a run's refused sign-in laid over it.
 *
 * The probe can only read the stored sign-in; `refusal` is the reason a real call through this agent
 * was refused, which outranks it. It belongs to the LOGIN, so it lands on the one in use and the
 * connector reads `needs-sign-in` — a warning: nothing is broken, the login wants renewing. An agent
 * that signs itself in but whose login the check could not name (its status timed out, or read in a
 * shape not recognized) is the same thing — a sign-in to do again (`lapsed`), so the composer and the
 * row offer Sign in again rather than only Check again (2026-12-03, the person: "the composer shows the
 * error, but it doesnt give you a way to sign in from the composer"). Only an agent running on a key
 * fails with the reason, since a refused key is broken. A probe that already concluded otherwise, or no
 * refusal, is left as it is.
 */
export function withSignInRefusal(info: Pick<ExecutorInfo, "name" | "command">, probe: ProbeResult, refusal: string | undefined): ProbeResult {
  if (refusal === undefined || probe.status !== "ok") return probe;
  // The agent's own sentence, without the layers that wrapped it (`claude-cli: AgentError: claude-cli
  // agent error: …`); a reason in another shape is shown whole.
  const words = refusal.split("agent error: ").pop()!.trim();
  if (probe.accounts?.some((account) => account.active) === true) {
    return { ...probe, status: "needs-sign-in", accounts: probe.accounts.map((account) => (account.active ? { ...account, refused: words } : account)) };
  }
  const login = signInCommand(info.name, info.command);
  if (login !== undefined && probe.credential === undefined) {
    return {
      ...probe,
      status: "needs-sign-in",
      lapsed: true,
      accounts: probe.accounts ?? [],
      detail: `its sign-in was refused when a run last used it: ${words}`,
      fix: `sign in again — Sign in again here, or '${login}' in a terminal`,
    };
  }
  return {
    ...probe,
    status: "failed",
    detail: `its sign-in was refused when a run last used it: ${words}`,
    fix: login !== undefined ? `run '${login}' in a terminal, then Re-check` : "check the key it signs in with, then Re-check",
  };
}

export interface SignInOptions {
  exec: Exec;
  execEnv?: ExecEnv;
  /** Cancel a sign-in someone gave up on — the process is killed. */
  abortSignal?: AbortSignal;
}

/**
 * Sign an agent in: run its login command and wait for it to exit.
 *
 * The command opens the browser itself and returns once the person finishes there, so this can take
 * minutes — no timeout, only the abort. Nothing is typed into it: both CLIs finish through the
 * browser, and one that stops to ask on the terminal fails here with what it asked.
 */
export async function signInAgent(info: ExecutorInfo, options: SignInOptions): Promise<SignInOutcome> {
  return runSignInCommand(info, SIGN_IN_COMMANDS[info.name]?.login, "sign in", options);
}

/** Sign an agent out: its logout command. Machine-wide — the CLI's terminal sessions are signed out too. */
export async function signOutAgent(info: ExecutorInfo, options: SignInOptions): Promise<SignInOutcome> {
  return runSignInCommand(info, SIGN_IN_COMMANDS[info.name]?.logout, "sign out", options);
}

/** How long `claude setup-token` is left running once its token has been seen: the rest of a wrapped line. */
const TOKEN_SEEN_GRACE_MS = 1_500;

/** What `claude setup-token` came to: the token it printed, or why there is none. */
export type ClaudeTokenOutcome = { ok: true; token: string } | { ok: false; reason: string };

/**
 * Make a long-lived sign-in for claude with its own `claude setup-token`: Anthropic's flow, in the
 * browser, for the person's own subscription — the token it prints at the end is the outcome. JaiRA
 * keeps it; nothing here stores it.
 *
 * The command shows its token on a screen it may hold open for a key, so it is stopped once the token
 * has been seen (and a moment more, for a line still being written). No timeout, only the abort: the
 * browser can take minutes.
 */
export async function setUpClaudeToken(info: ExecutorInfo, given: SignInOptions): Promise<ClaudeTokenOutcome> {
  if (info.kind !== "cli") return { ok: false, reason: `${info.name} has no long-lived token of its own` };
  const options = onMachine(given);
  const command = info.command ?? SIGN_IN_COMMANDS[AGENT_CLI]!.command;
  const stop = new AbortController();
  const cancelled = (): void => stop.abort();
  given.abortSignal?.addEventListener("abort", cancelled);
  if (given.abortSignal?.aborted === true) stop.abort();
  let seen = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await options.exec.run(command, ["setup-token"], {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      abortSignal: stop.signal,
      onOutput: (_stream, chunk) => {
        seen += chunk;
        if (timer === undefined && claudeTokenIn(seen) !== undefined) timer = setTimeout(() => stop.abort(), TOKEN_SEEN_GRACE_MS);
      },
    });
    const token = claudeTokenIn(`${seen}\n${result.stdout}\n${result.stderr}`);
    if (token !== undefined) return { ok: true, token };
    if (given.abortSignal?.aborted === true) return { ok: false, reason: "the sign-in was cancelled" };
    const said = (result.stderr || result.stdout).replace(ANSI, "").trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
    return { ok: false, reason: `'${command} setup-token' ${result.code !== null ? `exited ${result.code}` : "stopped"} without a token${said ? `: ${said}` : ""}` };
  } catch (e) {
    return { ok: false, reason: `'${command}' could not be started: ${(e as Error).message}` };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    given.abortSignal?.removeEventListener("abort", cancelled);
  }
}

/** A terminal's escapes — colour, cursor moves, a title — which a screen's output is full of. */
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
/** What a token is made of, and what a screen draws around a line: spaces and box edges. */
const TOKEN_RUN = /^[A-Za-z0-9_-]+/;
const DECORATION = /^[\s─-╿]*$/;

/**
 * The long-lived token in what `claude setup-token` printed, or undefined. A screen narrower than the
 * token wraps it, so a line whose token runs to its edge is continued by the next line when that line
 * is nothing but token — "Store this token securely" is not, and ends it.
 */
export function claudeTokenIn(output: string): string | undefined {
  const lines = output.replace(ANSI, "").replace(/\r(?!\n)/g, "\n").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const at = line.search(/sk-ant-oat\d+-/);
    if (at < 0) continue;
    let token = TOKEN_RUN.exec(line.slice(at))![0];
    let rest = line.slice(at + token.length);
    for (let next = i + 1; next < lines.length && DECORATION.test(rest); next++) {
      const more = lines[next]!.replace(/^[\s─-╿]+/, "");
      const run = TOKEN_RUN.exec(more)?.[0];
      if (run === undefined || !DECORATION.test(more.slice(run.length))) break;
      token += run;
      rest = more.slice(run.length);
    }
    if (token.length >= 40) return token;
  }
  return undefined;
}

async function runSignInCommand(info: ExecutorInfo, args: readonly string[] | undefined, verb: string, given: SignInOptions): Promise<SignInOutcome> {
  const options = onMachine(given);
  const known = SIGN_IN_COMMANDS[info.name];
  if (known === undefined || args === undefined) return { ok: false, reason: `${info.name} has no ${verb} of its own` };
  const command = info.command ?? known.command;
  try {
    const result = await options.exec.run(command, args, {
      ...(options.execEnv !== undefined ? { execEnv: options.execEnv } : {}),
      ...(options.abortSignal !== undefined ? { abortSignal: options.abortSignal } : {}),
    });
    if (result.aborted) return { ok: false, reason: `the ${verb} was cancelled` };
    if (result.code === 0) return { ok: true };
    const said = (result.stderr || result.stdout).trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
    return { ok: false, reason: `'${[command, ...args].join(" ")}' exited ${result.code}${said ? `: ${said}` : ""}` };
  } catch (e) {
    return { ok: false, reason: `'${command}' could not be started: ${(e as Error).message}` };
  }
}

/** Probe every executor a project has. Concurrent: each is an independent short-lived process. */
export async function probeExecutors(config: JairaConfig, options: ProbeOptions): Promise<ProbeResult[]> {
  return Promise.all(listExecutors(config.agents).map((info) => probeExecutor(info, options)));
}

/** The built-in names, re-exported so a caller need not know which module defines each adapter. */
export { BUILTIN_EXECUTORS };
