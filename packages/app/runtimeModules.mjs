/**
 * What an installer ships beside the bundles it loads modules by name from: Electron's (`package.mjs`)
 * and JaiRA for Windows' engine (`packages/windows/scripts/dist.mjs`, decision 0034 §2) alike.
 */
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appRequire, installedVersion as frameworkInstalledVersion } from "@mist-weaver-framework/desktop/package";

const here = dirname(fileURLToPath(import.meta.url));
const require = appRequire(here);
/**
 * What the bundle loads BY NAME at run time, and so must be installed beside it. Anything bundled is
 * not here. Found by reading the bundles for `require("…")`, `import(<constant>)` and
 * `createRequire(…)("…")` (2026-09-26); a new one shows up as the smoke test failing, or worse, as a
 * feature failing only in the packaged app, so keep this list next to the reason for each entry.
 */
export const RUNTIME_MODULES = {
  // Native, Node-API: one binary per platform in its own `prebuilds/` (better-sqlite3 13).
  "better-sqlite3": "external in build.mjs",
  // Reads its own `lib.*.d.ts` from disk, so it cannot be bundled (see build.mjs).
  typescript: "external in build.mjs",
  // declarative-ai imports it by a constant specifier: the MCP bridge every CLI agent's approvals go
  // through, host tools served to an in-process agent, and connecting to MCP servers.
  "@modelcontextprotocol/sdk": "import(SDK_SERVER) and friends in agents-cli / agents-api / mcp",
  // `@ai-sdk/provider-utils` requires it through `createRequire` for its guarded fetch.
  undici: "createRequire(…)(\"undici\") in @ai-sdk/provider-utils",
};

/**
 * The version the workspace resolved, so the stage installs exactly what the tests ran against (the
 * framework's `installedVersion`, which reads past a package whose `exports` hide its package.json).
 */
export const installedVersion = (name) => frameworkInstalledVersion(require, name, RUNTIME_MODULES[name]);

/** Remove what is safe to remove from the stage, leaving the rest of the tree alone. */
export function prune(stage, platform = process.platform, arch = process.arch) {
  const sqlite = join(stage, "node_modules", "better-sqlite3");
  // Only this platform's prebuilt binary; the package ships all eight. Linux keeps both libc flavours.
  const keep = new Set([`${platform}-${arch}.node`, `linuxmusl-${arch}.node`]);
  for (const file of readdirSync(join(sqlite, "prebuilds"))) {
    if (!keep.has(file)) rmSync(join(sqlite, "prebuilds", file));
  }
  // Its C sources and build file: nothing is compiled here, and a stray `binding.gyp` invites a rebuild.
  for (const part of ["src", "deps", "binding.gyp"]) rmSync(join(sqlite, part), { recursive: true, force: true });
}

