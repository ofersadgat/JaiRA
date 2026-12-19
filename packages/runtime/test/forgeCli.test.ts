/**
 * A forge reached through its command line (decision 0004, amended 2026-11-20), as JaiRA runs it: through\n * its `Exec` seam. The transport itself is `@declarative-ai/connectors/git`' and tested there. The same provider, its
 * requests sent by `gh api` / `glab api`. The command lines here are stand-ins that print what the real
 * ones print (measured 2026-11-20, gh 2.104 and glab 1.126): `--include` gives the status line, the
 * headers, a blank line and the body, a 4xx and a 304 included, and both exit 1 on those.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseIntegrations } from "@jaira/shared";
import type { Exec, ExecOptions, ExecResult } from "../src/exec";
import { ForgeCliUnavailable, checkForges, cliForgeHttp, forgeAccess, forgeProvider } from "../src/forge";
import { cliGitCredentials, pushCredentials } from "../src/gitTools";
import { SecretResolver } from "../src/secrets";

interface Ran {
  command: string;
  args: readonly string[];
  options: ExecOptions;
}

/** What one endpoint answers: a status, headers and a body, as `--include` prints them. */
type Answer = { status: number; headers?: Record<string, string>; body?: string | Uint8Array };

/** A command line signed in, answering by endpoint; or signed out (`out`), or not installed (`missing`). */
function fakeCli(answers: Record<string, Record<string, Answer>>, state: Partial<Record<"gh" | "glab", "out" | "missing">> = {}): Exec & { ran: Ran[] } {
  const ran: Ran[] = [];
  return {
    ran,
    async run(command: string, args: readonly string[], options: ExecOptions = {}): Promise<ExecResult> {
      ran.push({ command, args, options });
      const done = (code: number, stdout: Uint8Array, stderr: string): ExecResult => ({
        code,
        signal: null,
        stdout: new TextDecoder().decode(stdout),
        ...(options.stdoutBytes === true ? { stdoutBytes: stdout } : {}),
        stderr,
        command: [command, ...args].join(" "),
        timedOut: false,
        aborted: false,
      });
      if (state[command as "gh" | "glab"] === "missing") throw new Error(`failed to run '${command}': spawn ${command} ENOENT`);
      if (state[command as "gh" | "glab"] === "out") {
        return command === "gh"
          ? done(4, new Uint8Array(), "To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n")
          : done(1, new Uint8Array(), "glab: no token found for gitlab.com. Run `glab auth login` to authenticate.\n");
      }
      const endpoint = args[args.length - 1]!;
      const answer = answers[command]?.[endpoint] ?? { status: 404, body: '{"message":"Not Found"}' };
      const head = `HTTP/2.0 ${answer.status} X\n${Object.entries(answer.headers ?? {})
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join("")}\r\n`;
      const body = typeof answer.body === "string" ? new TextEncoder().encode(answer.body) : (answer.body ?? new Uint8Array());
      const out = new Uint8Array([...new TextEncoder().encode(head), ...body]);
      return done(answer.status >= 200 && answer.status < 300 ? 0 : 1, out, answer.status >= 300 ? `${command}: HTTP ${answer.status}\n` : "");
    },
  };
}

const GH_USER = { status: 200, headers: { "X-Oauth-Scopes": "gist, read:org, repo, workflow", Etag: 'W/"abc"' }, body: '{"login":"octo","name":"Octo Cat"}' };
const GLAB_USER = { status: 200, body: '{"id":1,"username":"lab-person","name":"Lab Person"}' };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jaira-forge-cli-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const secrets = (env: Record<string, string>) => new SecretResolver({ baseDir: dir, env });

describe("a provider through the command line", () => {
  it("is the same provider: gh sends its request, signed with gh's own sign-in, never the provider's header", async () => {
    const exec = fakeCli({ gh: { user: GH_USER } });
    const provider = forgeProvider({ provider: "github", host: "github.com" } as never, { cli: { exec } });
    expect(await provider.whoami()).toMatchObject({ login: "octo", scopes: ["gist", "read:org", "repo", "workflow"] });
    const [call] = exec.ran;
    expect(call!.command).toBe("gh");
    expect(call!.args.slice(0, 6)).toEqual(["api", "--hostname", "github.com", "--include", "--method", "GET"]);
    expect(call!.args.join(" ")).not.toMatch(/authorization/i);
    expect(call!.args.at(-1)).toBe("user");
  });

  it("sends a body on stdin, not on the command line", async () => {
    const exec = fakeCli({ gh: { graphql: { status: 200, body: '{"data":{"viewer":{"login":"octo"}}}' } } });
    const http = cliForgeHttp("github", "github.com", { exec });
    const answer = await http({ method: "POST", url: "https://api.github.com/graphql", headers: { Authorization: "Bearer secret" }, body: { query: "query{viewer{login}}" } });
    expect(answer.body).toEqual({ data: { viewer: { login: "octo" } } });
    const [call] = exec.ran;
    expect(call!.args).toContain("--input");
    expect(call!.options.stdin).toBe('{"query":"query{viewer{login}}"}');
    expect(call!.args.join(" ")).not.toContain("secret");
  });

  it("says a signed-out or missing command line is no way in, with the command that signs it in", async () => {
    const out = cliForgeHttp("github", "github.com", { exec: fakeCli({}, { gh: "out" }) });
    await expect(out({ method: "GET", url: "https://api.github.com/user", headers: {} })).rejects.toThrow(ForgeCliUnavailable);
    await expect(out({ method: "GET", url: "https://api.github.com/user", headers: {} })).rejects.toThrow(/gh auth login --hostname github.com/);
    const missing = cliForgeHttp("gitlab", "gitlab.com", { exec: fakeCli({}, { glab: "missing" }) });
    await expect(missing({ method: "GET", url: "https://gitlab.com/api/v4/user", headers: {} })).rejects.toMatchObject({ reason: "missing" });
  });
});

describe("a connection with no token", () => {
  it("is reached through the command line, and git pushes with what it already signs in with", () => {
    const access = forgeAccess(parseIntegrations(undefined), "github.com", { secrets: secrets({}), cli: { exec: fakeCli({}) } });
    expect(access.via).toBe("cli");
    expect(access.token).toBeUndefined();
    expect(pushCredentials(access, "https://github.com/o/r.git")).toEqual({});
    const stored = forgeAccess(parseIntegrations(undefined), "github.com", { secrets: secrets({ GITHUB_TOKEN: "t" }), cli: { exec: fakeCli({}) } });
    expect(stored).toMatchObject({ via: "token", token: "t" });
  });

  it("is checked through JaiRA's Exec: signed in there is signed in, and says through which", async () => {
    const exec = fakeCli({ gh: { user: GH_USER }, glab: { user: GLAB_USER } });
    const [gitlab, github] = await checkForges(parseIntegrations(undefined), { secrets: secrets({}), cli: { exec } });
    expect(gitlab).toMatchObject({ status: "ok", detail: "signed in as @lab-person through glab", via: "cli" });
    expect(github).toMatchObject({ status: "ok", detail: "signed in as @octo through gh", via: "cli" });
    expect(exec.ran.map((run) => run.command)).toEqual(["glab", "gh"]);
  });

  // A copy opened on Windows from a Mac's checkout had glab signed in and no token: its https clone
  // must sign in as glab is signed in, not through a credential manager that opens a window.
  it.skipIf(process.platform === "win32")("hands git the command line as the host's only credential helper", () => {
    const bin = mkdtempSync(join(tmpdir(), "jaira-glab-"));
    try {
      writeFileSync(join(bin, "glab"), '#!/bin/sh\n[ "$1 $2 $3" = "auth git-credential get" ] && cat >/dev/null && printf "username=oauth2\\npassword=from-glab\\n"\n');
      chmodSync(join(bin, "glab"), 0o755);
      const env = cliGitCredentials("gitlab", "https://gitlab.com/org/repo.git");
      const filled = execFileSync("git", ["credential", "fill"], {
        input: "protocol=https\nhost=gitlab.com\npath=org/repo.git\n\n",
        encoding: "utf8",
        env: { ...process.env, ...env, PATH: `${bin}:${process.env["PATH"] ?? ""}`, GIT_TERMINAL_PROMPT: "0" },
      });
      expect(filled).toContain("password=from-glab");
      expect(env["GIT_CONFIG_VALUE_1"]).toBe("!glab auth git-credential");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});