/**
 * What a Needs-attention item's Sign in again signs in: an agent's own check signs in that agent; a
 * forge's — the connection lost, or a repository it cannot reach — signs in that connection, never an
 * agent of the same name (2026-12-03: "pressing 'sign in again' gives error \"unknown executor 'github'\"").
 */
import { describe, expect, it, vi } from "vitest";
import type { HealthItem } from "@jaira/shared";

vi.mock("../src/renderer/store", () => ({ invoke: vi.fn(() => Promise.resolve()), subscribe: vi.fn(() => () => undefined), syncCache: vi.fn() }));
vi.mock("../src/renderer/updatesStore", () => ({ checkForUpdate: vi.fn(), installPlugin: vi.fn() }));
vi.mock("../src/renderer/useView", () => ({ useView: vi.fn() }));

const { fixHealthItem } = await import("../src/renderer/settingsShell");

function fixers(viaOAuth: string[] = ["github"]) {
  return {
    forgeOAuth: { viaOAuth: new Set(viaOAuth), onSignIn: vi.fn(), onInstallApp: vi.fn() },
    signIn: vi.fn(),
    recheck: vi.fn(),
    setView: vi.fn(),
    setSection: vi.fn(),
  };
}

const item = (id: string, subject: string): HealthItem => ({ id, level: "error", page: "connections", title: subject, detail: "x", action: "sign-in", subject, since: 1 });

describe("a Needs-attention item's Sign in again", () => {
  it("signs in the agent its own check is about", () => {
    const f = fixers();
    fixHealthItem(item("executor:claude-cli", "claude-cli"), f);
    expect(f.signIn).toHaveBeenCalledWith("claude-cli");
    expect(f.forgeOAuth.onSignIn).not.toHaveBeenCalled();
    expect(f.setSection).toHaveBeenCalledWith("connections");
  });

  it("signs in the forge connection a lost connection is about", () => {
    const f = fixers();
    fixHealthItem(item("forge:github", "github"), f);
    expect(f.forgeOAuth.onSignIn).toHaveBeenCalledWith("github");
    expect(f.signIn).not.toHaveBeenCalled();
  });

  it("signs in the forge connection a repository it cannot reach is about — not an agent named after it", () => {
    const f = fixers();
    fixHealthItem(item("forge-repo:github:github.com/acme/app", "github"), f);
    expect(f.forgeOAuth.onSignIn).toHaveBeenCalledWith("github");
    expect(f.signIn).not.toHaveBeenCalled();
  });

  it("opens the page, signing nothing in, for a forge that is not signed in through the browser", () => {
    const f = fixers([]);
    fixHealthItem(item("forge-repo:gitlab:gitlab.com/acme/app", "gitlab"), f);
    expect(f.forgeOAuth.onSignIn).not.toHaveBeenCalled();
    expect(f.signIn).not.toHaveBeenCalled();
    expect(f.setView).toHaveBeenCalledWith("settings");
  });
});

describe("a Needs-attention item's Choose repositories", () => {
  it("opens the GitHub App's install page through the engine, for the connection and page the item names, signing nothing in", () => {
    const f = fixers();
    const url = "https://github.com/apps/jairaapp/installations/new";
    fixHealthItem({ ...item("forge-repo:github:github.com/acme/app", "github"), action: "install-app", url }, f);
    expect(f.forgeOAuth.onInstallApp).toHaveBeenCalledWith("github", url);
    expect(f.forgeOAuth.onSignIn).not.toHaveBeenCalled();
    expect(f.setSection).toHaveBeenCalledWith("connections");
  });
});
