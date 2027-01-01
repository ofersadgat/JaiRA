/**
 * The sandbox by Microsoft's MXC (decision 0036): a command runs in a Windows process container that MXC's
 * launcher, `wxc-exec.exe`, sets up for it and takes down after it. The launcher is started in the
 * command's place, passes its input, output and exit code through, and ends with everything it started, so
 * the rest of JaiRA runs it as it runs any command.
 *
 * The launcher is found beside the built-in layer as JaiRA's Tailscale is (`tailnetHelper.ts`): shipped as
 * `resources/sandbox`, `engine\sandbox` or `dist/sandbox` (`packages/app/buildSandbox.mjs`), and in a
 * checkout in the package it is copied from.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultBuiltInDir, type SandboxProviderStatus } from "@jaira/shared";
import { SandboxRefusal, temporaryFolder, type SandboxPolicy } from "./sandboxPolicy";

export const MXC_LAUNCHER = "wxc-exec.exe";

/** The version of MXC's request format this writes. */
const FORMAT = "1.0.0";
/** Windows gives one variable 32,767 characters; a request longer than this goes in a file. */
const VARIABLE_LIMIT = 32_000;
/** What the launcher exits with when it could not start the command. */
const NOT_STARTED = 0xffffffff;

/** What a provider is handed: the command as it would have been started, and what it may touch. */
export interface SandboxCommand {
  argv: readonly string[];
  cwd: string;
  /** The whole environment it is to have. */
  env: Readonly<Record<string, string>>;
  policy: SandboxPolicy;
  /** Where its connections go, when only some sites are allowed. */
  proxy?: string;
  /** A folder no script can read, for what must be written down to start one. */
  privateDir: string;
}

/** The command as it is started instead. */
export interface SandboxedCommand {
  argv: string[];
  env: Record<string, string>;
  /** Why it never started, read off how it ended — or `undefined` when it ran. */
  failed(end: { exitCode: number | null; stderr: string }): string | undefined;
  /** The command has ended. */
  release(): void;
}

/** Something that can hold a command to a {@link SandboxPolicy}. */
export interface SandboxProvider {
  readonly id: SandboxProviderStatus["id"];
  status(): Promise<SandboxProviderStatus>;
  hold(command: SandboxCommand): SandboxedCommand;
}

/** Where the launcher is, or undefined when this build has none. */
export function mxcLauncher(env: NodeJS.ProcessEnv = process.env, arch: string = process.arch): string | undefined {
  const resources = (process as { resourcesPath?: unknown }).resourcesPath;
  const beside = dirname(defaultBuiltInDir());
  const candidates = [
    ...(env["JAIRA_MXC"] !== undefined && env["JAIRA_MXC"] !== "" ? [env["JAIRA_MXC"]] : []),
    ...(typeof resources === "string" && resources.length > 0 ? [join(resources, "sandbox", MXC_LAUNCHER)] : []),
    join(beside, "sandbox", MXC_LAUNCHER),
  ];
  // A checkout: the package as installed, from the built layer or from this file, whichever is inside it.
  const here = dirname(typeof __filename === "string" ? __filename : fileURLToPath(import.meta.url));
  for (const from of [beside, here]) for (let at = from; dirname(at) !== at; at = dirname(at)) candidates.push(join(at, "node_modules", "@microsoft", "mxc-sdk", "bin", arch, MXC_LAUNCHER));
  return candidates.find((file) => existsSync(file));
}

const NEEDS = "It needs Windows 11 with the updates of autumn 2026: build 26100.9278, 26200.9278 or 26300.9550, or later.";

/** What the launcher's `--probe` must say for every limit to hold. */
const REQUIRED = ["baseContainerApiPresent", "baseContainerSupportsDenyPaths", "baseContainerSupportsEnumeratePaths", "baseContainerSupportsIngressHostLoopbackAllow", "baseContainerSupportsIdentitylessLoopbackProxy"] as const;

/** What a probe's answer comes to. */
export function mxcStatusOf(probe: unknown): SandboxProviderStatus {
  const said = (probe as { probes?: Record<string, unknown> } | undefined)?.probes ?? {};
  const missing = REQUIRED.filter((each) => said[each] !== true);
  return missing.length === 0 ? { id: "mxc", available: true } : { id: "mxc", available: false, why: `This Windows cannot hold a command to every limit. ${NEEDS}` };
}

export class Mxc implements SandboxProvider {
  readonly id = "mxc";
  private known: Promise<SandboxProviderStatus> | undefined;

  constructor(private readonly launcher: () => string | undefined = mxcLauncher) {}

  /** Asked of Windows once: what it can do does not change while it runs. */
  status(): Promise<SandboxProviderStatus> {
    return (this.known ??= this.probe());
  }

  private async probe(): Promise<SandboxProviderStatus> {
    const no = (why: string): SandboxProviderStatus => ({ id: "mxc", available: false, why });
    if (process.platform !== "win32") return no("It is for Windows.");
    const launcher = this.launcher();
    if (launcher === undefined) return no("This build of JaiRA was made without it.");
    return new Promise((resolve) => {
      execFile(launcher, ["--probe"], { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
        try {
          resolve(mxcStatusOf(JSON.parse(stdout)));
        } catch {
          resolve(no(`It did not answer${error !== null ? ` (${error.message.split("\n")[0]})` : ""}.`));
        }
      });
    });
  }

  hold(command: SandboxCommand): SandboxedCommand {
    const launcher = this.launcher();
    if (launcher === undefined) throw new SandboxRefusal("this build of JaiRA was made without MXC");
    const text = Buffer.from(JSON.stringify(mxcRequestOf(command)), "utf8");
    const encoded = text.toString("base64");
    const failed = (end: { exitCode: number | null; stderr: string }): string | undefined => launchErrorOf(end);
    if (encoded.length <= VARIABLE_LIMIT) return { argv: [launcher, "--config-env"], env: { MXC_CONFIG_BASE64: encoded }, failed, release: () => undefined };
    // It holds the command's environment, so it goes where no script can read it, and leaves with the command.
    mkdirSync(command.privateDir, { recursive: true });
    const file = join(command.privateDir, `${randomBytes(8).toString("hex")}.json`);
    writeFileSync(file, text, { mode: 0o600 });
    return { argv: [launcher, "--config", file], env: {}, failed, release: () => rmSync(file, { force: true }) };
  }
}

/** The launcher's own error, when the command never started: it says it on stderr as one JSON object. */
function launchErrorOf(end: { exitCode: number | null; stderr: string }): string | undefined {
  if (end.exitCode === null || end.exitCode >>> 0 !== NOT_STARTED) return undefined;
  const line = end.stderr.split(/\r?\n/).find((each) => each.startsWith('{"error":'));
  if (line === undefined) return undefined;
  try {
    const { message, extended_error, code } = (JSON.parse(line) as { error: { message?: string; extended_error?: string; code?: string } }).error;
    return message ?? extended_error ?? code ?? "no reason given";
  } catch {
    return undefined;
  }
}

/** A command and its policy as MXC's request. */
export function mxcRequestOf({ argv, cwd, env, policy, proxy }: SandboxCommand): Record<string, unknown> {
  const windows = (paths: readonly string[]): string[] => paths.map((path) => path.replace(/\//g, "\\"));
  const sites = policy.sites;
  // With this machine closed, MXC sends everything through the proxy itself; with it open, the proxy is one
  // of the programs that can be reached, and the variables below lead to it.
  const closed = proxy !== undefined && !policy.localhost;
  const loopback = policy.localhost || proxy !== undefined ? "allow" : "deny";
  const clipboard = policy.clipboard.read ? (policy.clipboard.write ? "all" : "read") : policy.clipboard.write ? "write" : "none";
  return {
    version: FORMAT,
    containment: "processcontainer",
    process: { commandLine: argv.map(quoted).join(" "), cwd: windows([cwd])[0], env: environmentOf(env, policy, proxy), inheritDefaultEnv: true },
    filesystem: { readwritePaths: windows(policy.write), readonlyPaths: windows(policy.read), deniedPaths: windows(policy.blocked) },
    network: { egress: { default: sites.any ? "allow" : "deny" }, ingress: { default: loopback, hostLoopback: loopback } },
    ...(closed ? { runtimeConfig: { networkProxy: proxy } } : {}),
    // Not `disable`: a program that draws nothing still fails to start without the window system.
    ui: { disable: false, clipboard, injection: false },
    processContainer: {
      filesystem: { enumeratePaths: windows(policy.list) },
      // The container's own set of window objects has a clipboard of its own, whatever `clipboard` says.
      ...(clipboard !== "none" ? { ui: { isolation: "desktop" } } : {}),
    },
  };
}

/** The variables Windows gives a container values of its own for: folders it can write. */
const OF_THE_CONTAINER = new Set(["localappdata", "mxc_config_base64"]);

function environmentOf(env: Readonly<Record<string, string>>, policy: SandboxPolicy, proxy: string | undefined): string[] {
  // The person's temporary folder where a script may write it; the container's own where it may not.
  const temporary = policy.write.some((path) => `${temporaryFolder().toLowerCase()}/`.startsWith(`${path.toLowerCase()}/`));
  const own = (name: string): boolean => OF_THE_CONTAINER.has(name) || (!temporary && (name === "temp" || name === "tmp"));
  const kept = Object.entries(env).filter(([name]) => name !== "" && !name.startsWith("=") && !own(name.toLowerCase()));
  if (proxy === undefined) return kept.map(([name, value]) => `${name}=${value}`);
  // Node reads the proxy variables only when told to.
  const through = { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NODE_USE_ENV_PROXY: "1", NO_PROXY: policy.localhost ? "localhost,127.0.0.1,::1" : "" };
  return [...kept.filter(([name]) => !Object.hasOwn(through, name.toUpperCase()) && name.toUpperCase() !== "ALL_PROXY"), ...Object.entries(through)].map(([name, value]) => `${name}=${value}`);
}

/** One argument as a Windows command line writes it, read back by the program as it was given. */
export function quoted(argument: string): string {
  if (argument !== "" && !/[\s"]/.test(argument)) return argument;
  // Backslashes count only before a quote, where each is written twice.
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}
