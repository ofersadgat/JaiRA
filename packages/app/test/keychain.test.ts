/**
 * A build's own `safeStorage` secrets, moved into the shared store (`src/main/keychain.ts`): read with
 * Electron's asynchronous calls, since the synchronous ones are deprecated from Electron 45 — and what
 * an older build sealed with `encryptString` opens with `decryptStringAsync` all the same.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let userData = "";
/** A stand-in for the OS's protection: what the old synchronous `encryptString` wrote, `decryptStringAsync` reads. */
const seal = (plain: string): string => Buffer.from(`sealed:${plain}`).toString("base64");
const deprecated = (): never => {
  throw new Error("a deprecated synchronous safeStorage call was made");
};
const safeStorage = {
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  decryptStringAsync: vi.fn(async (sealed: Buffer) => {
    const text = sealed.toString();
    if (!text.startsWith("sealed:")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
    return { result: text.slice("sealed:".length), shouldReEncrypt: false };
  }),
  isEncryptionAvailable: vi.fn(deprecated),
  decryptString: vi.fn(deprecated),
  encryptString: vi.fn(deprecated),
};
vi.mock("electron", () => ({ app: { getPath: () => userData, whenReady: () => Promise.resolve() }, safeStorage }));

const { moveSafeStorage } = await import("../src/main/keychain");

/** The shared store, in memory. */
function memoryStore(have: Record<string, string> = {}) {
  const values = new Map(Object.entries(have));
  return { values, available: () => true, names: () => [...values.keys()], set: (name: string, value: string) => void values.set(name, value) };
}

describe("moving a build's safeStorage secrets into the shared store", () => {
  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), "jaira-keychain-"));
    vi.clearAllMocks();
  });
  afterEach(() => rmSync(userData, { recursive: true, force: true }));

  it("opens what the old synchronous calls sealed, keeps a name the shared store already has, and renames the file once", async () => {
    writeFileSync(join(userData, "secrets.json"), JSON.stringify({ "github-token": seal("ghp_old"), anthropic: seal("sk-old"), kept: seal("stale") }));
    const store = memoryStore({ kept: "current" });
    await moveSafeStorage(store);
    expect(Object.fromEntries(store.values)).toEqual({ kept: "current", "github-token": "ghp_old", anthropic: "sk-old" });
    expect(existsSync(join(userData, "secrets.json"))).toBe(false);
    expect(existsSync(join(userData, "secrets.moved.json"))).toBe(true);
    expect(safeStorage.decryptStringAsync).toHaveBeenCalledTimes(2);
    expect(safeStorage.isEncryptionAvailable).not.toHaveBeenCalled();
    expect(safeStorage.decryptString).not.toHaveBeenCalled();
  });

  it("skips a secret it cannot open and still moves the rest", async () => {
    writeFileSync(join(userData, "secrets.json"), JSON.stringify({ other: Buffer.from("another user's").toString("base64"), mine: seal("v") }));
    const store = memoryStore();
    await moveSafeStorage(store);
    expect(Object.fromEntries(store.values)).toEqual({ mine: "v" });
    expect(existsSync(join(userData, "secrets.moved.json"))).toBe(true);
  });

  it("leaves the file as it is when the system's encryption is not available", async () => {
    writeFileSync(join(userData, "secrets.json"), JSON.stringify({ mine: seal("v") }));
    safeStorage.isAsyncEncryptionAvailable.mockResolvedValueOnce(false);
    const store = memoryStore();
    await moveSafeStorage(store);
    expect(store.values.size).toBe(0);
    expect(existsSync(join(userData, "secrets.json"))).toBe(true);
  });
});
