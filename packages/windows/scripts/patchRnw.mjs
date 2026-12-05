/**
 * Applies this package's patches to react-native-windows (`patches/react-native-windows+<version>.patch`),
 * which the app is built from rather than taken as its prebuilt NuGet packages
 * (`windows/ExperimentalFeatures.props`, `UseExperimentalNuget` false), so that what it lacks can be
 * added where it belongs: its scroll view's `maintainVisibleContentPosition`, as iOS and Android keep it
 * (2026-12-01). And to the react-native whose C++ (ReactCommon: Fabric, Yoga) react-native-windows
 * compiles in (`patches/react-native+<version>.patch`): the one nearest above react-native-windows, its
 * `ReactNativeDir`. Each is applied once — one that applies backwards is already in — and a patch for
 * another version than the one installed stops the build, rather than building without it.
 *
 * Run after install (`postinstall`) and before each build (`dev.mjs`, `dist.mjs`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const patches = join(pkg, "patches");

export function patchRnw() {
  if (!existsSync(patches)) return;
  const rnw = dirname(createRequire(join(pkg, "package.json")).resolve("react-native-windows/package.json"));
  // The react-native react-native-windows builds against: resolved from where it stands.
  const rn = dirname(createRequire(join(rnw, "package.json")).resolve("react-native/package.json"));
  const dirs = { "react-native-windows": rnw, "react-native": rn };
  for (const file of readdirSync(patches).filter((name) => name.endsWith(".patch")).sort()) {
    const at = file.lastIndexOf("+");
    const name = file.slice(0, at);
    const dir = dirs[name];
    if (dir === undefined) continue;
    const version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
    const wanted = file.slice(at + 1, -".patch".length);
    if (wanted !== version) throw new Error(`patches/${file} is for ${name} ${wanted}, and ${version} is installed (${dir}): bring the patch to ${version}`);
    const patch = join(patches, file);
    // Not as part of the checkout the package is installed in (2026-12-04): inside a repository, git reads a
    // `diff --git` patch's paths from the repository's top, skips every one ("Skipped patch") and says it
    // succeeded — both ways, so the patch passed as "already in" and was never applied.
    const env = { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) };
    // react-native-windows' sources come CRLF in its npm package and the patch is stored LF, as the
    // repository stores everything (2026-12-04): git matches the two only with `core.autocrlf` on, which
    // Git for Windows sets and Linux and macOS do not, so every install there failed on the patch (CI, the
    // Linux, macOS and iOS release builds). With it the patched files stay CRLF throughout.
    const git = (args) => execFileSync("git", ["-c", "core.autocrlf=true", "apply", "--whitespace=nowarn", ...args, patch], { cwd: dir, stdio: "pipe", env });
    try {
      git(["--reverse", "--check"]);
      continue; // already in
    } catch {
      // not yet
    }
    git([]);
    console.log(`patchRnw: applied ${file}`);
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) patchRnw();
