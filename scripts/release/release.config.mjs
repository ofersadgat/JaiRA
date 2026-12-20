/**
 * JaiRA's releases, for the framework's `release` command (`@mist-weaver-framework/release`, decisions
 * 0011, 0017 and 0034): what is JaiRA's own, while versions, the plan, records and publishing are shared
 * with topodiff and tagandrestart. It imports only Node and that package: CI stages it with the command
 * (`release stage`), with this folder's own scripts (`ios.mjs`, `windowsFeed.mjs`), before checking out an
 * older commit to build.
 *
 * - Three lines, the same numbers released on their own: JaiRA (Electron), tagged `vX.Y.Z`; JaiRA for
 *   Windows, tagged `windows-vX.Y.Z` (`RELEASE_LINE=windows`, or `--windows` on `release bump`, where it
 *   may also release `stable`: the version as it is); and JaiRA for Mac, the native app
 *   (packages/macos), tagged `macos-vX.Y.Z` (`RELEASE_LINE=macos`, `--macos`) the same way. Only JaiRA's
 *   stable release is the releases repository's "latest": its desktop app's updater reads it.
 * - A release's notes record its commit as `jaira-commit: <sha>`, which every JaiRA release is read back by.
 * - A stable release by hand promotes the newest nightly's commit (`INPUT_VERSION`, else the nightly's
 *   X.Y.Z), so what ships as stable is what ran as nightly.
 * - The declarative-ai commit, for a commit from before siblings.json and with no UPSTREAM_COMMIT, is
 *   declarative-ai's main.
 * - The plan answers the App Store's numbers too (`ios_version`, `ios_build`).
 * - A release is pushed to `origin` (GitHub), or with `--gitlab` to GitLab; every workspace's version moves
 *   together, and a workspace pinned exactly to another (`jaira` on `@jaira/cli`) moves with it.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { appleVersionOf, github } from "@mist-weaver-framework/release/versions";

export default {
  appName: "JaiRA",
  versionFile: "packages/app/package.json",
  tagPrefix: "v",
  latest: true,
  commitLine: "jaira-commit",
  lines: {
    windows: { appName: "JaiRA for Windows", tagPrefix: "windows-v", localTagPrefix: "windows-v", latest: false },
    macos: { appName: "JaiRA for Mac", tagPrefix: "macos-v", localTagPrefix: "macos-v", latest: false },
  },
  plan: {
    stableByHand: "promote-nightly",
    notes: ({ channel, version, line }) =>
      channel === "stable" ? `${line.appName} ${version}.` : `${line.appName} nightly ${version}. Nightly builds are what the next stable release is promoted from.`,
    upstream: async () => (await github("/repos/ofersadgat/declarative-ai/commits/main")).sha,
    outputs: (version) => {
      const apple = appleVersionOf(version);
      return { ios_version: apple.version, ios_build: apple.build };
    },
  },
  bump: {
    remotes: { default: ["origin"], "--gitlab": ["gitlab"] },
    manifests: () => readdirSync("packages").map((p) => join("packages", p, "package.json")).filter((f) => existsSync(f)),
    repin: "@jaira/",
    stableLines: ["windows", "macos"],
    lineFlags: { "--windows": "windows", "--macos": "macos" },
    where: (remotes) => (remotes[0] === "gitlab" ? "GitLab (gitlab.com/mistlabs/jaira → Build → Pipelines)" : "GitHub (github.com/ofersadgat/JaiRA/actions)"),
  },
};
