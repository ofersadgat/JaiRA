/**
 * The encrypted secret store every JaiRA process on a machine shares: the app, `jaira serve`, the `jaira`
 * command line, and a build run from source (decision 0012 §6, amended 2026-11-20, the person: "it
 * sounds like the different builds are storing their secrets in different places. they shouldnt").
 *
 * It was Electron's `safeStorage` over `userData/secrets.json`, and both halves of that belong to one
 * BUILD, not to the person: the ciphertext sat in the app's own folder (`Application Support/JaiRA`
 * for the installed app, `Application Support/@jaira/app` for one run from source), and the key that
 * opens it is the app's — a Keychain entry named after the app on a Mac, a key in that folder's `Local
 * State` on Windows. So a Mac that paired with another machine while running from source kept the
 * token for it where the installed app could not read it, and the installed app knew the machine and
 * could not reach it. A plain Node process (`jaira serve` from npm, the command line) had none at all.
 *
 * Here both halves are the person's (the store is the framework's, `@mist-weaver-framework/connections`):
 *
 * - **The ciphertext** is `<base>/system/secrets.json`, beside the rest of what every build shares:
 *   `{ "v": 1, "entries": { "<name>": "<base64 iv · tag · ciphertext>" } }`, AES-256-GCM, written whole
 *   through a temporary file and a rename, so a crash mid-write leaves the last good file.
 * - **The key** is 32 random bytes kept by the operating system under one fixed name, made the first
 *   time it is needed: the login Keychain's generic password `JaiRA Secrets` (through `security`, so
 *   every build reaches it without a prompt — as any program the person runs can, which is the same
 *   reach their shell's own credentials have); Windows' DPAPI for the current user, the protected key
 *   in `<base>/system/secrets.key`; the Secret Service on Linux (`secret-tool`), where there is one.
 *   A copied `secrets.json` is not a copied credential: the key does not travel with it.
 *
 * With no key to be had — a Linux session with no keyring, a locked Keychain over ssh — the store is
 * unavailable and says why, and the secret chain starts at `.env.local`, as it always has there.
 */
import { join } from "node:path";
import { osSecretKey as osKeyKeeper, sharedSecretStore as storeOver, type SecretKeySource, type SharedSecretStore } from "@mist-weaver-framework/connections/secret-store";

export type { SecretKeySource, SharedSecretStore };

export interface SharedSecretStoreOptions {
  /** The shared root (`~/.jaira`): the ciphertext is in its `system` folder. */
  baseDir: string;
  /** The key's keeper. Absent: the operating system's (`osSecretKey`). A test passes its own. */
  keySource?: SecretKeySource;
}

/** The store itself is the framework's (`@mist-weaver-framework/connections`); the names and places are JaiRA's. */
export function sharedSecretStore(options: SharedSecretStoreOptions): SharedSecretStore {
  return storeOver({ file: join(options.baseDir, "system", "secrets.json"), keySource: options.keySource ?? osSecretKey(options.baseDir) });
}

/** The operating system's keeper of the store's key: one name for every build, `JaiRA Secrets`. */
export function osSecretKey(baseDir: string, platform: NodeJS.Platform = process.platform): SecretKeySource {
  return osKeyKeeper({ name: "JaiRA Secrets", account: "jaira", keyFile: join(baseDir, "system", "secrets.key"), fallback: "secrets must go in a .env.local file", platform });
}
