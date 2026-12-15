/**
 * The encrypted secret store the desktop and the windowless server (`serve.ts`) hand the service: the
 * one every JaiRA process on this machine shares (`sharedSecretStore`, `<base>/system/secrets.json`,
 * its key kept by the operating system under one name — decision 0012 §6, amended 2026-11-20).
 *
 * Until then each build kept its own: Electron's `safeStorage` over `userData/secrets.json`, so the
 * installed app (`Application Support/JaiRA`) and a build run from source (`Application
 * Support/@jaira/app`) each had a store, and the key to it, that the other could not open. What a
 * build stored that way is moved across the first time it runs with this: only that build holds the
 * `safeStorage` key its file was written with, so each build moves its own. A name already in the
 * shared store is left as it is there; the old file is renamed `secrets.moved.json`, so it is moved once
 * and stays as it was if anything about the move needs looking at.
 *
 * The move reads the old file through `safeStorage`'s asynchronous calls: the synchronous ones are
 * deprecated since Electron 45, and what they sealed opens with `decryptStringAsync` as well. So it
 * runs once the app is ready, beside the store rather than in front of it: the store answers from the
 * start, and a name the move has not reached yet — only ever on the first run after a build that kept
 * its own file, for the few milliseconds the system takes to open it — reads as not stored.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { app, safeStorage } from "electron";
import { sharedSecretStore } from "@jaira/runtime";
import type { KeychainPort } from "@jaira/service";

export function appKeychain(baseDir: string): KeychainPort {
  const store = sharedSecretStore({ baseDir });
  // Once the app is ready, not at construction: `userData` and `safeStorage` are only settled then.
  // Moving is a convenience; a store that cannot be moved leaves its secrets to be entered again.
  void app.whenReady().then(() => moveSafeStorage(store)).catch(() => undefined);
  return {
    available: () => store.available(),
    get reason() {
      return store.reason;
    },
    get: (name) => store.get(name),
    set: (name, value) => store.set(name, value),
    remove: (name) => store.remove(name),
    names: () => store.names(),
  };
}

/** This build's own `safeStorage` secrets, into the shared store; the old file renamed once they are. */
export async function moveSafeStorage(store: Pick<ReturnType<typeof sharedSecretStore>, "available" | "names" | "set">): Promise<void> {
  const file = join(app.getPath("userData"), "secrets.json");
  if (!existsSync(file) || !store.available() || !(await safeStorage.isAsyncEncryptionAvailable())) return;
  const old = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  const have = new Set(store.names());
  for (const [name, blob] of Object.entries(old)) {
    if (have.has(name)) continue;
    try {
      // Sealed by the synchronous `encryptString` of an older build, which this opens too. Whether
      // `safeStorage` would seal it again differently (`shouldReEncrypt`) does not matter: the file
      // is not written again, and the shared store seals what it is given its own way.
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(blob, "base64"));
      store.set(name, result);
    } catch {
      // Written under another OS user or a reset keyring: it could not be read here either.
    }
  }
  renameSync(file, join(app.getPath("userData"), "secrets.moved.json"));
}
