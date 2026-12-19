/**
 * Signing in to a forge through the browser, as JaiRA does it. The flow itself - codes, polling,
 * refresh, every way it ends - is `@declarative-ai/connectors/git`' and tested there; what is JaiRA's is
 * where a refusal points (its settings path), its `User-Agent`, and what it says when a self-hosted
 * forge has no app of JaiRA's.
 */
import { describe, expect, it } from "vitest";
import { deviceFlowEndpoints, oauthAppNeeded, pollDeviceToken, refreshDeviceToken, requestDeviceCode, type ForgeHttp, type ForgeRequest, type ForgeResponse } from "../src/forge";

const GITHUB = deviceFlowEndpoints("github", { provider: "github", host: "github.com" });
const GITLAB = deviceFlowEndpoints("gitlab", { provider: "gitlab", host: "gitlab.com" });

function scripted(answers: ForgeResponse[]): { http: ForgeHttp; seen: ForgeRequest[] } {
  const seen: ForgeRequest[] = [];
  return {
    seen,
    http: async (request) => {
      seen.push(request);
      const next = answers.shift();
      if (next === undefined) throw new Error(`nothing scripted for ${request.url}`);
      return next;
    },
  };
}

const ok = (body: unknown, status = 200): ForgeResponse => ({ status, headers: {}, body });

describe("JaiRA's device flow", () => {
  it("says what to set, and where, when a self-hosted instance has no OAuth app", () => {
    const { reason, fix } = oauthAppNeeded("work", "github", "ghe.example.org");
    expect(reason).toMatch(/ghe\.example\.org .*needs an OAuth app registered there — JaiRA's own GitHub app is registered on github\.com only/);
    expect(fix).toContain("integrations.forges.work.oauthClientId");
    expect(fix).toMatch(/paste a token instead/);
  });

  it("names the settings path a refusal points at", async () => {
    expect(GITLAB.clientIdSetting).toBe("integrations.forges.gitlab.oauthClientId");
    const forge = scripted([ok({ error: "invalid_client", error_description: "Client authentication failed" }, 401)]);
    const refused = await requestDeviceCode(GITLAB, "nope", { http: forge.http }).catch((e: unknown) => e);
    expect((refused as Error).message).toMatch(/does not accept the client ID nope for this sign-in — check integrations\.forges\.gitlab\.oauthClientId/);
  });

  it("asks, polls and refreshes as jaira", async () => {
    const forge = scripted([
      ok({ device_code: "dev-123", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 }),
      ok({ access_token: "gho_token", token_type: "bearer" }),
      ok({ access_token: "new", token_type: "Bearer", refresh_token: "refresh-2", expires_in: 7200 }),
    ]);
    let now = 0;
    const code = await requestDeviceCode(GITHUB, "Iv1.abc", { http: forge.http, now: () => now });
    await pollDeviceToken(GITHUB, "Iv1.abc", code, { http: forge.http, now: () => now, sleep: async (ms) => void (now += ms) });
    await refreshDeviceToken(GITLAB, "app", "refresh-1", { http: forge.http, now: () => now });
    expect(forge.seen.map((request) => request.headers["User-Agent"])).toEqual(["jaira", "jaira", "jaira"]);
  });
});