/**
 * JaiRA's forges, as bound to `@declarative-ai/connectors/git` (decision 0004). The providers, the
 * transport and the check are the package's and are tested there, against the same fixtures; what is
 * tested here is what JaiRA hands it: its secret chain, its comment marker, its `User-Agent`, its
 * GitHub App, and where its refusals point.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseIntegrations, signComment, type RemoteHandle } from "@jaira/shared";
import { checkForges, forgeForHost, forgeProvider, NoForgeConnection, type ForgeHttp } from "../src/forge";
import { SecretResolver } from "../src/secrets";
import { replayForge, type Replay } from "./forgeReplay";

let replay: Replay;
let dir: string;
beforeEach(() => {
  replay = replayForge();
  dir = mkdtempSync(join(tmpdir(), "jaira-forge-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const secrets = (env: Record<string, string>) => new SecretResolver({ baseDir: dir, env });

const mr: RemoteHandle = {
  id: "gitlab.com/gitlab-org/gitlab-runner!7429",
  provider: "gitlab",
  host: "gitlab.com",
  project: "gitlab-org/gitlab-runner",
  branch: "renovate/gitlab.com-gitlab-org-fleeting-fleeting-artifact-digest",
  target: "main",
  number: 7429,
  url: "https://gitlab.com/gitlab-org/gitlab-runner/-/merge_requests/7429",
  head: "8eee49006c0d827d27228bac5ec8078d86e3354e",
};

describe("a provider, as JaiRA builds one", () => {
  it("calls a comment JaiRA signed its own, whoever's account posted it, and says it is jaira", async () => {
    const { threads } = await forgeProvider({ provider: "gitlab", host: "gitlab.com" }, "good", { http: replay.http }).read(mr);
    const [theirs, ours] = threads[0]!.comments;
    expect(theirs).toMatchObject({ who: "mara", own: false });
    expect(ours).toMatchObject({ who: "jaira-bot", body: signComment("Fixed in the next push.", { model: "claude-opus-5-5", taskId: "t-review" }), own: true });
    expect(replay.seen.every((request) => request.headers["User-Agent"] === "jaira")).toBe(true);
  });
});

describe("connections, as JaiRA checks them", () => {
  it("reads the token through JaiRA's secret chain, and says where it came from", async () => {
    const [gitlab] = await checkForges(parseIntegrations({ forges: { github: { enabled: false } } }), { http: replay.http, secrets: secrets({ GITLAB_TOKEN: "good" }) });
    expect(gitlab).toMatchObject({ status: "ok", detail: "signed in as @jaira-bot", credential: { source: "environment" }, via: "token" });
  });

  it("points a refusal at JaiRA's Settings and its secret chain", () => {
    const integrations = parseIntegrations(undefined);
    const options = { http: replay.http, secrets: secrets({ GITLAB_TOKEN: "good" }) };
    expect(() => forgeForHost(integrations, "git.example.org", options)).toThrow(NoForgeConnection);
    expect(() => forgeForHost(integrations, "git.example.org", options)).toThrow("no connection is set up for git.example.org — add one under Settings → Connections → Forges");
    expect(() => forgeForHost(integrations, "github.com", options)).toThrow("the github connection's token GITHUB_TOKEN is not stored anywhere JaiRA looks");
  });

  it("looks for JaiRA's GitHub App on a github.com sign-in", async () => {
    const http: ForgeHttp = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/user") return { status: 200, headers: {}, body: { login: "samstudio" } };
      if (path === "/user/installations") return { status: 200, headers: {}, body: { total_count: 0, installations: [] } };
      throw new Error(`no stub for ${request.url}`);
    };
    const [, github] = await checkForges(parseIntegrations({ forges: { gitlab: { enabled: false } } }), {
      http,
      secrets: secrets({ GITHUB_TOKEN: "ghu_app" }),
      signedIn: (name) => (name === "GITHUB_TOKEN" ? "environment" : undefined),
    });
    expect(github).toMatchObject({ status: "ok", via: "oauth", githubApp: { app: "jairaapp", install: "missing", url: "https://github.com/apps/jairaapp/installations/new" } });
  });
});