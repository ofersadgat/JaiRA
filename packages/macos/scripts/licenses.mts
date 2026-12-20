/**
 * The Licenses page's manifest for JaiRA for Mac (`licenses:read`, `desktopBridge.ts`): what this build
 * ships, which is not Electron's — React Native for macOS and its natives in place of Electron and
 * react-native-web. The same generator as the desktop's (`packages/app/licenses/thirdPartyLicenses.ts`)
 * and the same corrections (`licenses/config.json`), as JaiRA for Windows' (`packages/windows/scripts/licenses.mts`), over:
 *
 *  - every source Metro put in the release bundle (`window`), read from its source map;
 *  - the packages compiled into the executable (`native`: React Native for macOS, React Native,
 *    react-native-svg, react-native-webview).
 *
 * Every entry must be one a closed product may ship (`commercialUse.ts`), as the desktop's build asks.
 * Written to `packages/macos/dist/third-party-licenses.json`, which `scripts/dist.mjs` puts in the app
 * (`Contents/Resources/licenses/`). Run: `npm run licenses` in packages/macos, after a Release build
 * with `SOURCEMAP_FILE=dist/main.jsbundle.map` (dist.mjs) or `npm run bundle` has written that map.
 */
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { generateThirdPartyLicenseManifest, serializeManifest } from "../../app/licenses/thirdPartyLicenses";
import { commercialUseProblem } from "../../app/licenses/commercialUse";
import { THIRD_PARTY_LICENSES_FILE_NAME } from "../../shared/src/thirdPartyLicenses";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "..");
const map = NodePath.join(root, "dist", "main.jsbundle.map");

const sources = (JSON.parse(await NodeFS.readFile(map, "utf8")) as { sources?: string[] }).sources ?? [];
// Metro writes each source as a path on disk; the generator finds a module's package from its path.
const moduleIds = sources.filter((source) => NodePath.isAbsolute(source) && source.includes("node_modules"));

// What is compiled into the executable, each as itself: not walked through its dependencies, since
// React Native lists its command line (the CLI, Metro's bundler) among them, and none of that ships.
// Named by a file of each, which the generator reads as that one package. React Native itself is one:
// on a Mac its script is react-native-macos' (Metro reads `react-native` as that), so the bundle names
// none of it, but the Hermes the app links is its pod, and its LICENSE is the one its repository's
// packages that ship without their own stand under (@react-native/js-polyfills, assets-registry).
const natives = ["react-native-macos", "react-native", "react-native-svg", "react-native-webview"].map((name) => NodeURL.fileURLToPath(import.meta.resolve(`${name}/package.json`)));

const manifest = await generateThirdPartyLicenseManifest({
  configFile: new URL("../../app/licenses/config.json", import.meta.url),
  packageManifests: [],
  bundledModules: [
    { bundle: "window", moduleIds },
    { bundle: "native", moduleIds: natives },
  ],
});

const problems = manifest.entries.flatMap((entry) => {
  const problem = commercialUseProblem(entry.license, entry.name);
  return problem === null ? [] : [`- ${entry.name}${entry.version !== null ? `@${entry.version}` : ""}: ${problem}`];
});
if (problems.length > 0) throw new Error(`JaiRA for Mac would ship ${problems.length} package(s) under a license that does not allow it:\n${problems.join("\n")}`);

const out = NodePath.join(root, "dist", THIRD_PARTY_LICENSES_FILE_NAME);
await NodeFS.writeFile(out, serializeManifest(manifest));
console.log(`${manifest.entries.length} notices from ${moduleIds.length} bundled sources: ${out}`);
