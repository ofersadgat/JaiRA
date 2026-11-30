/**
 * The Licenses page's manifest for JaiRA for Windows (`licenses:read`, `desktopBridge.ts`): what this
 * build ships, which is not Electron's — React Native for Windows and its natives in place of Electron
 * and react-native-web. The same generator as the desktop's (`packages/app/licenses/thirdPartyLicenses.ts`)
 * and the same corrections (`licenses/config.json`), over:
 *
 *  - every source Metro put in the release bundle (`window`), read from its source map;
 *  - the packages compiled into the executable (`native`: React Native for Windows, react-native-svg).
 *
 * Every entry must be one a closed product may ship (`commercialUse.ts`), as the desktop's build asks.
 * Written to `packages/windows/dist/third-party-licenses.json`, which the package carries
 * (`JaiRA.vcxproj`, InjectLicenses). Run: `npm run licenses` in packages/windows (after `npm run bundle`
 * has written `dist/index.windows.bundle.map`).
 */
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { generateThirdPartyLicenseManifest, serializeManifest } from "../../app/licenses/thirdPartyLicenses";
import { commercialUseProblem } from "../../app/licenses/commercialUse";
import { THIRD_PARTY_LICENSES_FILE_NAME } from "../../shared/src/thirdPartyLicenses";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const root = NodePath.resolve(here, "..");
const map = NodePath.join(root, "dist", "index.windows.bundle.map");

const sources = (JSON.parse(await NodeFS.readFile(map, "utf8")) as { sources?: string[] }).sources ?? [];
// Metro writes each source as a path on disk; the generator finds a module's package from its path.
const moduleIds = sources.filter((source) => NodePath.isAbsolute(source) && source.includes("node_modules"));

// What is compiled into the executable, each as itself: not walked through its dependencies, since
// React Native for Windows lists its command line (the CLI, Metro's bundler) among them, and none of
// that ships. Named by a file of each, which the generator reads as that one package.
const natives = ["react-native-windows", "react-native-svg"].map((name) => NodePath.join(root, "node_modules", name, "package.json"));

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
if (problems.length > 0) throw new Error(`JaiRA for Windows would ship ${problems.length} package(s) under a license that does not allow it:\n${problems.join("\n")}`);

const out = NodePath.join(root, "dist", THIRD_PARTY_LICENSES_FILE_NAME);
await NodeFS.writeFile(out, serializeManifest(manifest));
console.log(`${manifest.entries.length} notices from ${moduleIds.length} bundled sources: ${out}`);
