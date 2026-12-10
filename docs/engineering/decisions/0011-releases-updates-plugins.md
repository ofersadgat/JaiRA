---
id: engineering/decisions/0011-releases-updates-plugins
type: decision
status: accepted
updated: 2026-11-18
decides_for: [engineering/units/app-shell, engineering/units/agent-executors, engineering/units/model-routing, engineering/units/cli]
---

# 0011. Release builds, updates, channels, and downloadable plugins

The person's words are quoted where they settle something. Signing is deliberately left for later
("worry about paid accounts later"), and declarative-ai stays unpinned ("leave declarative ai unpinned
for now").

## Context

JaiRA builds and tests, and that is all. There is no installer, no signing, no release workflow, no
auto-update and no version beyond `0.1.0` in every package. `.github/workflows/ci.yml` and
`.gitlab-ci.yml` typecheck, test and run `app:build`, which is the esbuild bundle only.
`packages/app/build.mjs` already inlines declarative-ai and the workspace packages. It leaves three
modules external: `electron`, `better-sqlite3` and `typescript`. `paths.ts` already looks for
`<process.resourcesPath>/builtin`.

pingdotgg/t3code (MIT, © 2026 T3 Tools Inc.) was read on 2026-09-26 at `c9a0e8a1` as the reference:

- electron-builder runs in a staged directory and never publishes.
- The workflow uploads to GitHub Releases.
- The desktop updates through stock `electron-updater` from GitHub.
- There are two channels, `latest` and `nightly`. A nightly is a GitHub prerelease with its own
  `nightly*.yml` feed files, and its version says so: `X.Y.Z-nightly.YYYYMMDD.N`.
- A Settings option, "Update track", picks the channel.
- Stable promotes the latest nightly's commit.
- Signing happens only when every signing secret is present.

Any file copied from t3code keeps its MIT notice.

What would make an installer big, measured in `node_modules` on win32-x64 on 2026-09-26:

| Package | On disk |
|---|---|
| `@anthropic-ai/claude-agent-sdk` (JS) | 5 MB |
| `@anthropic-ai/claude-agent-sdk-win32-x64` (the `claude` binary) | 231 MB |
| `node-llama-cpp` (34 MB of it is llama.cpp source) | 40 MB |
| `@node-llama-cpp/win-x64` (CPU) | 47 MB |
| `@node-llama-cpp/win-x64-vulkan` | 99 MB |
| `@node-llama-cpp/win-x64-cuda` | 168 MB |
| `@node-llama-cpp/win-x64-cuda-ext` | 351 MB |

Both packages are already optional:

- The SDK is resolved by name in `runtime/executors.ts` (`AGENT_SDK_MODULE`) and `runtime/limitsRefresh.ts`
  (`sdkClaudeBinary`), and upstream in `agents-api/sdkQuery.ts` (`SDK_SPECIFIER`).
- node-llama-cpp is resolved by name in `runtime/modelRoutes.ts` (`EMBEDDED_MODULE`), and upstream in
  `llm/embedded.ts` (`loadLlamaModule`).

A machine without one of them already gets "not installed" on the Connections page.

The releases repo exists: `git@github.com:ofersadgat/releases.git`, readable anonymously, which
`electron-updater`'s GitHub provider needs. JaiRA itself is proprietary.

## Options

**Where plugins download from:**

| Option | For | Against |
|---|---|---|
| A. Zips built by CI, attached to each release in `ofersadgat/releases` | One file per plugin. Exactly what CI tested. | Redistributes Anthropic's binary. A package two plugins share is stored twice, and every app release re-uploads hundreds of MB. |
| B. CI writes a manifest of exact package tarballs with their integrity hashes; the app downloads each one from `registry.npmjs.org` over HTTPS | No npm needed on the machine. We never redistribute. A shared package is downloaded once. The manifest ships inside the app, so nothing extra is hosted. | Depends on the npm registry being up. The app assembles a `node_modules` tree itself. |
| C. Bundle everything | Nothing to download | An installer over 1 GB on Windows |

**The SQLite binary:** not a blocker, per the person ("we just need to be careful about it"). The
Electron upgrade then removed it outright (§1).

## Decision

**B for plugins.** The person: "the plugins are so big that we want to be careful with duplication…
the different variants should be separate plugins so that the client only downloads what it needs."
They also noted "the problem with npm is that the user might not have it installed". Downloading
tarballs from the registry needs no npm, which answers that. The person then chose the manifest.

### 1. Electron first

Electron 33 is out of support and must be upgraded before updates ship: "we can upgrade electron". t3code
is on 44. The upgrade lands on its own, before any packaging, so what it breaks is not mixed up with
what packaging breaks.

**Done 2026-09-26: Electron 44.4.5.**

- better-sqlite3 12 publishes no prebuild for Electron 44 (ABI 149), so it moved to **13.0.3**.
- 13 is a Node-API addon, and its npm package ships one prebuilt binary per platform under
  `prebuilds/`. Node and Electron load the same file.
- The per-ABI cache was deleted: `scripts/nativeAbi.mjs`, `persistence/src/nativeBinding.ts`, the
  `postinstall` hook and the `abi*` scripts. **The SQLite binary problem is gone**, not merely
  handled.
- Since Electron 42, the `electron` package no longer downloads its binary on install. It downloads
  the first time the `electron` command runs or `require("electron")` is asked for its path. The
  screenshot driver now asks that, instead of hard-coding `dist/electron.exe`.
- `console-message` moved to the event-object form, where `level` is a string (deprecated in 35).
- Nothing else in 34–44's breaking changes touches JaiRA:
  - The clipboard was removed from the renderer in 44, but the renderer already uses
    `navigator.clipboard`.
  - Dialogs default to Downloads since 43.
  - macOS 12, Windows ia32 and Linux armv7l are dropped.

### 2. Packaging

electron-builder runs over a **staged directory**. The stage holds the bundle and a generated
`package.json` whose dependencies are only the runtime externals: `better-sqlite3` and `typescript`.
electron-builder runs with `--publish never`.

- **Stage contents:**
  - `builtin/` ships as an `extraResources` entry, which `paths.ts` already expects.
  - `typescript` is unpacked from the asar, because it reads its own `lib.*.d.ts` from disk, worker
    threads included.
  - `**/*.node` is unpacked.
- **better-sqlite3:**
  - The stage keeps only this platform's file from the package's `prebuilds/` (§1). The package
    ships all eight.
  - CI still launches the packaged app headless and opens a database, so a missing binary fails the
    build instead of the person's first launch.
- **Targets, each architecture built on its own runner:**
  - Windows: `nsis` for x64 and arm64, with `differentialPackage: true`.
  - macOS: `dmg` + `zip` for arm64 and x64. The zip is what Squirrel.Mac updates from.
  - Linux: `AppImage` + `deb`. The deb gets electron-updater's `package-type` marker.
- **Unsigned for now.**
  - The workflow is written with t3code's "sign only when every secret is present" steps, so adding the
    accounts later changes no structure.
  - Windows and Linux update fine unsigned; Windows shows a SmartScreen warning.
  - **macOS cannot auto-update an unsigned app.** Squirrel.Mac requires a signature, so mac updates
    wait for signing. Until then a mac build is a manual download.

### 3. Releases

- **Publishing:**
  - A release publishes to `ofersadgat/releases` with `softprops/action-gh-release`, using its
    `repository:` input.
  - The token is a fine-grained `RELEASES_TOKEN` secret in JaiRA's GitHub repo, with `contents: write`
    on that one repo.
  - GitLab CI keeps only its checks.
- **Triggers:**
  - **A `vX.Y.Z` tag on JaiRA** releases stable. Stable builds the commit of the latest published
    nightly, as t3code does, so what ships as stable is what ran as nightly.
  - **A schedule** checks whether a nightly is due. One is due once a day, at 2am Pacific, when there are
    new commits (the person, 2026-09-27: "once a day at 2am").
  - **A manual run** can release any channel.
- **Versions:**
  - Stable is `X.Y.Z`.
  - Nightly is `X.Y.Z-nightly.YYYYMMDD.N`, where `X.Y.Z` is the next patch.
  - The version is stamped into every workspace `package.json` during the build and never committed
    for a nightly.
- **declarative-ai stays unpinned:** CI builds against its `main`. Each release's notes **record** the
  declarative-ai commit it was built from, which costs nothing and pins nothing.
- **Nightlies** are GitHub prereleases, and only stable is marked latest.

### 4. Updates

- **Library:** stock `electron-updater`, with provider `{github, owner: "ofersadgat", repo: "releases"}`
  written into `app-update.yml` at build time.
- **Disabled** in an unpackaged build and when `JAIRA_DISABLE_AUTO_UPDATE` is set.
- **Checking:** once after start, then hourly. This is not t3code's four minutes: the person has asked
  before for care with polling.
- **Download and install are the person's clicks**, never automatic.
- **Installing is a quit**, so it takes the app's existing quit path. Runs pause and chat turns are
  waited for, exactly as they are on a quit.
- **An update never leaves a route that worked broken** (§6). This was first written as "the plugins
  it needs are downloaded before it installs". That cannot be done: the new build's plugin manifest is
  inside the installer, which the running build cannot read. As built (2026-09-26), the new build brings
  each installed plugin up to its version in the background at start, and the older version keeps
  loading until then.
- **Differential download** is turned off when an x64 mac build runs on Apple Silicon, so the next
  download is the arm64 build (t3code's rule).
- **Screens:**
  - an update control in the sidebar;
  - the version and **Update track** under Settings;
  - release notes for a nightly.
  - These are drawn as mockups before they are built.

### 5. Channels

- **Two channels:** `stable` (electron-updater's `latest`) and `nightly`.
- **One install:** there is one app id, so switching channel replaces the installed app.
- **The setting:** `updates.channel` in the personal ("Just you") layer, because a channel belongs to
  the machine, not to a project. Its default is the channel of the installed build.
- **Switching:** a switch allows one downgrade on the next check, so nightly can go back to stable.
- **Filtering:** an `update-available` whose version belongs to the other channel is ignored.

### 6. Plugins

**A plugin is what the person installs. A package is what is stored.** A plugin names a set of exact
packages. Each package is stored once and shared by every plugin and plugin version that names it.

**The plugins:**

| Plugin | Packages | Offered when |
|---|---|---|
| `claude-agent-sdk` | the SDK and this platform's `claude-agent-sdk-<platform>-<arch>` | always |
| `llama` | `node-llama-cpp` and its 28 dependencies | always |
| `llama-cpu` | `@node-llama-cpp/<platform>-<arch>` | always |
| `llama-vulkan` | `…-vulkan` | a Vulkan loader is present (`vulkan-1.dll`, `libvulkan.so.1`) |
| `llama-cuda`, `llama-cuda-ext` | `…-cuda`, `…-cuda-ext` | an NVIDIA driver is present (`nvcuda.dll`, `libcuda.so.1`) and new enough |
| `llama-metal` | `@node-llama-cpp/mac-arm64-metal` | macOS on arm64 |

The person picks one `llama-*` variant, and the Connections page offers the best one it detects. The
list is built from the lockfile's `os` and `cpu` fields, so a platform with no package gets no row.

**Versions:**

- A plugin's version is its library's version: `claude-agent-sdk@0.3.282`, `llama@3.21.1`.
- A suffix `+rN` is added only when the manifest changes for the same library version. The person:
  "tied to the package library version with perhaps a library suffix if the abi changes".
- Such changes should be rare:
  - The Claude plugin is a standalone executable with no Node ABI.
  - node-llama-cpp's binaries use Node-API, which stays compatible across Electron versions.
- So upgrading Electron does not force a download.

**The manifest:**

- CI derives it from `package-lock.json`. The lock already holds each package's `resolved` URL,
  `integrity`, `os`, `cpu` and dependencies.
- It ships inside the app as `resources/plugins.json`, and the npm CLI carries it in its `dist`.
- Each build names the plugin versions it wants.
- Nothing is hosted beyond the registry itself.

**Download and storage:**

- Each tarball is fetched from its `resolved` URL and checked against `integrity` (sha512) before it is
  unpacked.
- Packages are unpacked into `~/.jaira/plugins/store/<name>@<version>/`.
- A plugin version gets `~/.jaira/plugins/<plugin>@<version>/node_modules`, a pnpm-style tree of links
  into the store. On Windows these are directory junctions, which need no admin rights.
- **Removing is never a recursive delete through a link.** Once, MSYS `rm -rf` followed a junction and
  wiped a sibling repo. Links are unlinked, and store entries no plugin version names are deleted.
- The store is shared by stable, nightly and the npm CLI.

**Loading:** JaiRA resolves the entry point inside the plugin's tree and loads it with
`import(pathToFileURL(entry))`. `require` is not an option, because node-llama-cpp is ESM-only with
top-level `await`.

**declarative-ai learns nothing about plugins.** The person: "declarative ai shouldnt know anything about
application concerns; its a library. perhaps it should be passed the root reference?"

- Each of its three runtime imports takes an injected loader, `load?: () => Promise<Module>`, defaulting
  to today's import by name:
  - the SDK, `sdkQuery.ts:531`;
  - the MCP SDK, `sdkQuery.ts:402-403`;
  - node-llama-cpp, `embedded.ts:130`.
- JaiRA passes loaders that read from its plugin store.
- A folder path is deliberately not passed, because a path would still teach the library where things
  live.

**The SDK's peer dependencies:** `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk` and `zod`. `sdk.mjs`
imports none of them at run time, so they appear to be for types only. The first build verifies this;
any that is needed joins the plugin.

**The Connections page:**

- A route that needs a plugin shows it and its size, with a **Download** button, progress, the
  installed version and **Remove**. It is drawn as a mockup first.
- The `claude-agent-sdk` plugin also improves the **claude-cli** route's usage readings.
  `sdkClaudeBinary` prefers the SDK's newer `claude`, because an older installed `claude` refuses
  `get_usage`. The page says so.

**Updating plugins:**

- An app update that names a newer plugin version downloads it before installing (§4).
- The old version stays until nothing names it.
- The CLI gets `jaira plugin list|install|remove`.

**Licences:**

- Plugin packages leave the installer's notices.
- Settings → Licenses lists the notices of the installed plugins, read from their unpacked packages.
- Before the `claude-agent-sdk` download, the page links Anthropic's terms, because the person downloads
  it from npm under those terms and we do not redistribute it.

### 7. The `jaira` command from the installer

The person chose the installer: "4 installer", and "keep it as the cli should also be capable of
starting the server", which keeps the npm package too.

- **How it runs:** the installer ships a `jaira` wrapper in `resources/bin` that runs the CLI bundle on
  the app's own Electron with `ELECTRON_RUN_AS_NODE=1`. The command and the app then share one
  better-sqlite3 build and one plugin store, and no Node install is needed.
- **Putting it on PATH:**
  - Windows: NSIS adds it.
  - Linux `.deb`: a link in `/usr/bin`.
  - macOS and AppImage: a one-time **Install the jaira command** action, like VS Code's `code`. On macOS
    it asks for admin rights.
- **The npm package `@jaira/cli`** is still published. It runs on Node, with Node's better-sqlite3 build.

## Build order

1. The Electron upgrade.
2. Packaging, run as unsigned local builds on all three platforms, including the headless open-a-database
   smoke test.
3. The release workflow to `ofersadgat/releases`, nightly and stable.
4. The updater and channels in main, then the screens after their mockups.
5. The loader injection in declarative-ai.
6. The plugin manifest generator, the store and the loader, followed by the CLI's `plugin` command.
7. The Connections page's plugin rows, after their mockups. Then remove both packages from the app's
   dependencies.
8. The installer's `jaira` command.

## Built

**Step 1, 2026-09-26:** Electron 44.4.5 (see §1).

**Step 2 on Windows, 2026-09-26:** `npm run app:dist` runs `packages/app/package.mjs`, which builds for
the machine it runs on.

- **The stage** is a temporary directory holding:
  - `entry.cjs` and `dist/`, without `builtin/`, the snapshot output or `main-modules.json`;
  - a generated `package.json` whose dependencies are `RUNTIME_MODULES`, at the versions the workspace
    resolved.
- **`RUNTIME_MODULES`** is what the bundles load by name at run time, found by reading them:
  - `better-sqlite3` and `typescript`, the two externals in build.mjs;
  - `@modelcontextprotocol/sdk`, which declarative-ai imports by a constant specifier in the MCP bridge
    worker, for host tools and for MCP clients;
  - `undici`, which `@ai-sdk/provider-utils` loads through `createRequire`.
- **Neither plugin is staged.** A route that needs one reports it as not installed.
- **Pruning:** better-sqlite3 keeps only this platform's prebuild. Its C sources and `binding.gyp` are
  removed.
- **electron-builder:**
  - `appId: com.mistlabs.jaira`;
  - `builtin/` as an `extraResources` entry;
  - asar, unpacking `**/*.node` and `typescript/**`;
  - no rebuild;
  - `publish: null` until the updater step.
- **Two traps found:**
  - `require("<pkg>/package.json")` answers with the wrong file for a package whose `exports` hides it.
    The MCP SDK then came back without a version and was **silently left out** of the stage. Versions
    are now read by walking the resolution paths, and the stage is checked for every runtime module.
  - electron-builder drops every `*.d.ts` in `node_modules`, **all of TypeScript's `lib.*.d.ts`**
    included. A `files` pattern does not bring them back, because the copier excludes first. The
    `onNodeModuleFile` hook does.
- **The smoke test** runs after every build:
  - `packageProbe.cjs` runs under the packaged executable in Node mode. It checks that each runtime
    module resolves from the asar, that SQLite opens, that the compiler's lib file exists, and that both
    workers start.
  - Then the app itself launches against a scratch `JAIRA_HOME` and must render and capture a
    screenshot.
- **The result:** `JaiRA Setup 0.1.0.exe`, 129 MB, unsigned, with a blockmap. The unpacked app is
  467 MB, of which `app.asar` is 76 MB and the unpacked addon and compiler 24 MB. The rest is Electron.
- **Still to do for step 2:** macOS and Linux run in CI in step 3. There is no icon, by the person's
  choice ("no icon"), so electron-builder uses Electron's default.

**Step 3, written 2026-09-26, not yet run:** `.github/workflows/release.yml` plus
`.github/scripts/release-plan.mjs`.

- **`plan` job:** decides the channel, version, JaiRA commit and declarative-ai commit, or that there is
  nothing to build.
  - A `vX.Y.Z` tag releases that commit as stable.
  - A manual stable run promotes the latest nightly's commit, with the nightly's `X.Y.Z` unless a
    version is given.
  - A nightly builds `main`. The schedule fires at 09:07 and 10:07 UTC, and the plan builds only on the
    run where it is 2am in America/Los_Angeles (`NIGHTLY_ZONE`, `NIGHTLY_HOUR`). It skips a run with no
    new commit since the last nightly, or within 20 hours of it.
  - The nightly version is the next patch after both the app's `package.json` and the newest stable
    release, so nothing is committed back.
  - The notes record `jaira-commit:` and `declarative-ai-commit:` (read back to promote a nightly),
    plus the commits since the previous release in the same channel.
  - declarative-ai `main` is resolved once, so all six machines build the same commit. It is not
    pinned.
- **`build` job:** runs on six GitHub-hosted runners: `windows-latest`, `windows-11-arm`,
  `macos-latest`, `macos-15-intel`, `ubuntu-latest` and `ubuntu-24.04-arm`.
  - Each checks both repositories out side by side, as `ci.yml` does.
  - It runs `npm run app:dist`, under `xvfb-run` on Linux, where the smoke launches with
    `--no-sandbox`.
  - Artifact names carry the architecture.
  - macOS builds are signed ad hoc (`identity: "-"`), because Apple Silicon will not run an unsigned
    arm64 binary.
  - Each smoke screenshot is uploaded as its own artifact.
- **`publish` job:** gives the releases repository its first commit when it has none (a README through
  the contents API). It then publishes with `softprops/action-gh-release` to `ofersadgat/releases`:
  nightly as a prerelease, stable as latest.
- **Needs:**
  - the `RELEASES_TOKEN` secret;
  - declarative-ai pushed to GitHub, since its `main` there is what gets built.

**GitLab releases too (the person, 2026-09-26: "gitlab should also be able to trigger the release
process", choosing that GitLab builds and publishes itself).**

- **Shared scripts.** The plan and publish steps are scripts both systems run, `scripts/release/plan.mjs`
  and `scripts/release/publish.mjs`, so the two agree on versions and on what is already released.
  (2026-12-09: these scripts, with `builds`, `bump`, `github`, `manifests` and `versions`, are now the
  `release` command of `@mist-weaver-framework/release`, shared with topodiff and tagandrestart. JaiRA's
  own names are in `scripts/release/release.config.mjs`, and CI stages the command at the framework
  commit siblings.json pins, by `scripts/ci/stage-release.sh`. The rules below are unchanged:
  mist-weaver-framework R2.)
  - A nightly's last number counts that day's nightlies in the releases repository, not either
    system's run counter, so their builds order correctly.
  - Publishing creates a draft, uploads every file, then publishes, so a half-finished run never shows
    an updater a release without its installers.
  - GitHub's publish job uses the same script.
- **`.gitlab-ci.yml` starts a release pipeline** for:
  - a pushed `vX.Y.Z` tag;
  - **Run pipeline** with `RELEASE_CHANNEL` set to `nightly` or `stable`, plus `RELEASE_VERSION`;
  - a pipeline schedule whose `RELEASE_CHANNEL` is `nightly`.
  
  Ordinary pipelines keep running the checks, as before.
- **What each part uses:**
  - The plan resolves declarative-ai `main` from GitLab.
  - The builds run on GitLab.com's hosted runners: `saas-linux-small-amd64`, `saas-linux-small-arm64`
    and `saas-windows-medium-amd64`.
  - Publishing uses the `RELEASES_TOKEN` CI variable.
- **Platforms missing from GitLab's releases:** macOS, which needs a Premium plan, and Windows arm64,
  which has no hosted runner.
- **A protected `RELEASES_TOKEN`** reaches tag pipelines only when `v*` tags are protected.

**Releasing from a checkout (the person, 2026-09-26: "`npm run release-major-version`, …
`release-nightly-version` which each bump the version of the app, commit, tag, and start a release.
these should default to releases on github").**

- **The scripts:** `npm run release-major-version`, `release-minor-version`, `release-patch-version` and
  `release-nightly-version` all run `scripts/release/bump.mjs`.
- **A stable release:**
  - sets the new version in every workspace `package.json` and the lockfile (they move together);
  - moves a sibling pinned to the old version with it (`jaira` pins `@jaira/cli`);
  - commits `release: X.Y.Z` and tags `vX.Y.Z`;
  - pushes `main` and the tag in one atomic push.
- **A nightly** changes no file. It tags the commit with the version CI would give it and pushes the
  tag.
- **The pushed tag is what starts the release.** Both pipelines now also accept a
  `vX.Y.Z-nightly.YYYYMMDD.N` tag, so the scripts need no token.
- **Options:** `-- --gitlab` pushes to the `gitlab` remote instead of GitHub, and `-- --dry-run`
  changes nothing.
- **Refusals:** anything but `main`, uncommitted changes to tracked files, being behind the remote, or a
  version already released.
- **Why not `npm version`:** it is npm's own convention, but in a workspace it bumps only the root
  package, while the app's version is `packages/app`'s.
- **The version rules are shared:** they live in `scripts/release/versions.mjs`, used by `plan.mjs` and
  `bump.mjs`. The released versions are read with `git ls-remote --tags` on the releases repository, not
  the API, whose anonymous limit is 60 requests an hour.

**Step 4, the main-process half, 2026-09-26.** The screens wait for their mockups.

- **Shared types:** `@jaira/shared` `updates.ts` holds `UpdateChannel`, `UpdateState`,
  `channelOfVersion`, `UPDATE_FEED_REPOSITORY` and `releasePageOf`.
- **The setting:** `updates.channel` is a config block (`JairaUpdatesConfig`, `parseUpdates`, and an
  `updates` section in `CONFIG_SECTIONS` for SchemaForm).
  - `AppService.updateSettings()` reads it from the built-in, base and personal layers only, the way
    `windowAppearance()` reads the look.
- **`packages/app/src/main/updates.ts` `UpdateManager`** drives electron-updater through a small port, so
  its rules are tested without it (`updates.test.ts`, 12 tests):
  - Download and install happen only when asked.
  - It checks 15 s after start, then hourly. A check already running is shared, and there are no
    checks once an update is downloaded.
  - The channel is the setting, else the build's own. Nightly reads the `nightly` feed with
    prereleases allowed; stable reads `latest`.
  - After a switch, one check may go back a version.
  - A version from the other channel is ignored.
  - `manual` offers the release page instead of a download.
- **`index.ts`:**
  - The updater is disabled, with a reason:
    - in a development build;
    - with `JAIRA_DISABLE_AUTO_UPDATE`;
    - with no `app-update.yml`;
    - on Linux, for anything but the AppImage or the `.deb`.
  - A mac build is `manual` unless its packaged `package.json` says `jairaBuild.macSigned`.
  - The IPC channels are `update:state`, `update:check`, `update:download` and `update:install`, and the
    push is `update:changed`.
  - A `config:write` re-applies the setting.
  - **An install is the ordinary quit:** runs drain and the databases close, and only then
    `quitAndInstall` runs. `app.quit()` follows it in case the installer could not start.
- **Packaging:** `package.mjs` publishes to the GitHub feed with channel `nightly` or `latest` by version.
  electron-builder writes `resources/app-update.yml` and the channel's manifest beside the installers.
- **Manifests across architectures:**
  - Two build machines write the same manifest name: Windows x64 and arm64, and the two macs.
  - Both pipelines collect each copy as `<name>@<build>`.
  - `scripts/release/manifests.mjs`, adapted from t3code's `update-manifest.ts` with its MIT notice,
    merges them into one manifest per name.
  - electron-updater picks the file whose name carries the machine's architecture.
- **A licence override for `lazy-val`** (from electron-updater): it declares MIT and ships no licence
  file, which the Licenses build refuses.
- **Not yet shown to the person:** checked by tests and a packaged nightly that wrote its feed. An
  end-to-end update needs two published releases built with this code.

**Step 5, 2026-09-26 (declarative-ai 94536c1):** the library takes loaders and learns nothing of plugins.

- `setLlamaModuleLoader(load)` in `llm/embedded.ts` is process-wide, like the loaded module. A new loader
  forgets the module already loaded.
- `createSdkAgentQuery({ loadSdk })` in `agents-api/sdkQuery.ts` sets the loader for that query.
- A host loader's error passes through as it is. API.md.
- The MCP SDK is still imported by name: it ships in the installer (`RUNTIME_MODULES`).

**Step 6, 2026-09-26:** the store, the loaders and `jaira plugin`.

- **The manifest:** `scripts/plugins/manifest.mjs` builds it from `package-lock.json`.
  - It covers the two roots (`@anthropic-ai/claude-agent-sdk`, `node-llama-cpp`), each with its closure,
    plus the root's own `optionalDependencies` as per-platform packages with their own closures.
  - Every package is keyed `name@version` with `resolved`, `integrity`, `os`/`cpu`/`libc`, and each
    dependency pinned to the key the lock resolved.
  - The lock holds every platform's package, so one manifest serves every build.
  - It has 140 packages and is 65 KB. The SDK is one package plus a binary per platform, and
    node-llama-cpp is 117 packages plus 14 variants.
  - Both builds write it as `dist/plugins.json`, which is inside the asar in a packaged app.
- **`@jaira/shared` `plugins.ts`:** `PLUGINS`, `PluginId` and `PluginStatus`, for the screens.
- **`@jaira/runtime` `plugins.ts` `PluginStore`,** under `<base root>/plugins`:
  - **Storing:** each download is checked against the lock's hash before anything is written. A package
    is unpacked (with `tar`, BlueOak-1.0.0, allowed) into a staging directory and renamed into
    `store/<name>@<version>/node_modules/<name>`.
  - **Linking:** each dependency is linked beside the package it belongs to (pnpm's arrangement, junctions
    on Windows).
  - **Variants:** a platform or GPU package is linked into its root's directory, where the root looks for
    it. Installing a variant installs its base first. `installed.json` records the plugins.
  - **Removing:** removing a base removes its variants, and every stored package that no installed
    plugin lists is deleted. `removeTree` never follows a link.
  - **Suggesting a variant:** `detectGpu` looks for `nvcuda.dll`/`libcuda.so.1` and
    `vulkan-1.dll`/`libvulkan.so.1`, and `recommendedLlamaVariant` orders Metal, CUDA, Vulkan, CPU.
  - **Loading:** `importPluginRoot` loads from the store, else by name (a development checkout or an npm
    install), else says how to get the plugin.
- **Where it is wired:**
  - `startPlugins(baseDir, bundleDir)` opens the store and sets the llama loader. `index.ts` calls it
    before the service, whose probes ask, and `runCli` calls it after `--home`.
  - `sdkQueryOnKey` defaults to an SDK query that loads through it.
  - The executor probe (`resolvePluginRoot`), the embedded loader check, and `sdkClaudeBinary` (the store's
    `claude` first) all look in the store.
  - The startup log line lists the installed plugins.
- **`jaira plugin list | install <plugin> | remove <plugin>`:** JSON on stdout, progress on stderr.
- **Out of the installer:** both packages are now `devDependencies` of `@jaira/app`. Development still
  has them, and the Licenses page no longer lists them; 234 notices remain.
- **Verified for real, 2026-09-26:** `jaira plugin install claude-agent-sdk` into a scratch home fetched
  and checked 236 MB in 3 s. The SDK loaded from the store and resolved its own `claude.exe` through the
  link, which ran (`2.1.282`). `remove` left an empty store. Tests: `runtime/test/plugins.test.ts`, 11
  tests against a registry of real tarballs.
**The screens' rulings (2026-09-26, mockups https://claude.ai/artifact/Eme8jcwTYz5HH8FbR7eWxX v1):**

- **The notice** is a row above Settings. A nightly reads just "nightly", with the full version on hover.
  Hovering shows an × at the right end that dismisses the notice for that version.
- **Settings → About** replaces Licenses. It holds Updates, then separate plugin rows (version, a check,
  an update/download button, and extra plugins to download), then the notices. There is no layer switch.
- **Release notes** are shown as published.
- **A build that cannot update itself** still shows About, with the reason as the Status error.
- **Restart to update while runs or chat turns are going** offers three buttons: **Not now**,
  **Pause + update** and **Wait + update**. After Not now, or once an update is downloaded, any quit
  installs it, and it is there at the next start.
- **Plugins follow the app:** the build's version, a check against it, and Update to it. Extra plugins
  means the other variants. No other versions are offered.
- Round 2 of the mockups (v2) draws all of this. Its open questions go to the person.

**Built behind the screens (2026-09-26):**

- **`UpdateManager.restart(now | later | pause | wait | cancel)`:**
  - `now` with work going answers `busy` and quits nothing.
  - `pause` suspends every run and restarts. `ProjectSession.updatingAtClose` stamps each unwound run
    `SUSPENDED_UPDATE`, which `resumeSuspended` resumes at the next open, like `SUSPENDED_WAITING`.
  - `wait` polls `AppService.activeWork()` (runs in flight plus chat turns) and restarts at zero.
    `cancel` stops that.
  - `installOnQuit()` runs at the end of every quit, relaunching only after a restart that was asked for.
  - `dismiss(version)` is remembered in `<base>/system/updates.json`.
- **IPC:** `update:install { when }` answers `UpdateRestartAnswer`, and `update:dismiss` is new.
  `UpdateState` gains `dismissed`, `pending` and `busy`.
- **Plugins:**
  - `plugin:list | install | remove` and the `plugin:changed` push, with each plugin's `progress` and
    last `error` held in main.
  - `PluginStatus.downloadBytes` comes from the manifest's `size`. The registry answers HEAD without a
    length, so the build asks each tarball for one byte and reads `content-range`.
  - Measured downloads on win-x64: SDK 106 MB, Local models 37 MB, CPU 9 MB, Vulkan 25 MB, CUDA 132 MB,
    CUDA (extended) 167 MB.
  - `PluginStore.outdated()` lists installed plugins that are not at this build's version, and main
    brings them up to date at start.
  - `rootKey` loads the older installed version until then.
  - A plugin install collects what it replaced, as far as it can: a native file the app has loaded
    cannot be deleted on Windows, so it waits for the next collection.
  - The embedded probe reports Local models with no build installed.
- **The screens were built after round 3** (ed721cb6), with the bug round's fixes after them (226315a8,
  f08f10ed).

**Step 8 and the last two plugin details, 2026-09-27.**

- **The installer's `jaira` command** (`packages/app/packageCli.mjs`):
  - `stageCli` bundles the CLI into `app.asar/cli/` with the app's externals (`RUNTIME_MODULES`; the npm
    CLI leaves its dependencies to npm). An ESM banner defines `require` for the inlined CommonJS
    packages. The plugin manifest and a launcher `jaira.mjs` go beside it.
  - `commandFiles` writes `<resources>/bin/jaira.cmd` / `jaira`, which run the CLI on the app's own
    Electron with `ELECTRON_RUN_AS_NODE=1`.
  - **Windows:** an NSIS include (`customInstall` / `customUnInstall`) writes and removes
    `%LOCALAPPDATA%\Microsoft\WindowsApps\jaira.cmd`. That directory is on every user's PATH, so the
    PATH is never edited; NSIS's string limit is how installers truncate it.
  - **Linux:** the app's executable is now `jaira-app`, and the `.deb`'s install scripts are
    electron-builder's own with a `/usr/bin/jaira` link added.
  - **macOS:** About's Command line row runs "Install the jaira command", which links
    `/usr/local/bin/jaira` behind macOS's administrator prompt. On Windows the same action writes the
    forwarding script again.
  - **The AppImage** has no fixed place to run a command from, so the row says so.
  - Status and install are in `main/cliCommand.ts`, over `cli:status` / `cli:install`.
  - **Verified 2026-09-27:** the smoke test runs `jaira plugin list` through the wrapper. A silent
    per-user install of the built NSIS installer wrote the forwarding script; `jaira plugin list` ran
    from the PATH, from the installed app; the silent uninstall removed the app and the script.
    Tests: `cliCommand.test.ts`.
- **Installed plugins' notices:** `PluginStore.notices()` reads each stored package's licence and its
  LICENSE / LICENCE / NOTICE / COPYING files, tagged "<plugin> plugin" (a shared package lists every
  plugin that holds it). Main adds them to the build's notice list on `licenses:read`, so About's
  Third-party notices include them.
- **Anthropic's terms:** until the Claude Agent SDK is installed, its About row says it is downloaded
  from npm under Anthropic's legal agreements, linked to the page the SDK's own `LICENSE.md` names.

## Consequences

**Easier:**

- A base installer without either plugin, and a download of only the variant a machine can use.
- A package downloaded once however many plugins name it.
- Updates that never break a working route.

**Harder:**

- JaiRA now assembles a `node_modules` tree itself and must get junction removal right.
- The registry must be up for a first download.

**Foreclosed for now:** macOS auto-update, until the app is signed.

## Revisit when

- The registry is unreachable often enough to matter. Mirror the manifest's tarballs to the releases
  repo; the manifest shape already allows a second URL.
- A plugin needs a native module built against Electron's ABI. Then `+rN` versions per Electron ABI
  become routine, not rare.
- Signing accounts exist. Enable the signing steps and macOS updates.

## Amended 2026-11-18: About is about the machine Settings' path names

About has no layer of its own, but it is a machine's page: the build running, its update track and how its
engine is hosted are kept in that machine's `machine-settings.json` (decision 0026, amended 2026-11-17).
With a paired machine in Settings' path (`Settings › build-01`, or `Settings › atlas › build-01`), About is
about that machine (`aboutMachineOf`, `AboutPage.tsx`); with none, or this machine, it is about this one.
A project or Just you in the path changes nothing here.

- **What it shows of another machine.** Its version as it last said (`PeerView.version`, `not known yet`
  before it has), with that build's own track; its update track and the engine's two switches, read from
  its own settings (`config:read` with `machine`, for no project — `useMachineConfig`) and written to its
  machine layer (`saveMachineConfig(writes, machine)`: `config:write` with `machine`, taken out of its
  stronger layers and out of Just you there, as here). Read again after a write and when settings change.
- **What it does not offer.** Checking for an update, downloading it, restarting into it, a plugin's
  download, update or removal, and installing the `jaira` command are done by the machine itself: the
  Updates section's Status row says `Checking for an update, downloading it and restarting into it happen
  on build-01 itself, in JaiRA there: this window sets only its track.`, and the Plugins and Command line
  sections each hold one row of their own: `Plugins are downloaded on build-01 itself, by JaiRA there: take
  build-01 out of Settings' path to see this machine's.` and `The jaira command is installed on build-01
  itself, …`. The Engine section's `Runs in` row says what hosts that machine's engine, as it said when
  this machine last connected to it (the host kind in its welcome, kept beside its version: `PeerView.host`):
  `jaira serve` — a server of its own, with no JaiRA window running it, so the switches are for when a
  window starts there —, `The app`, or `A jaira command`; no row until it has said. Its switches say what a
  window starting on that machine does: `When JaiRA's window starts on build-01, it starts jaira serve and
  connects to it.`
- **Offline.** The Updates section's lead says the machine is offline and that what it last said is shown;
  the track and the switches are inert until it is back.
- The third-party notices are this build's, whatever the path.

Verified: `app/test/updateScreens.test.ts` (which machine About is about; another machine's version and
track, never this updater's; what it says in place of the local actions, and offline). Not seen in the
app: About on a real paired machine.

## Amended 2026-11-20: mac builds are signed with a Developer ID and notarized

A downloaded mac build was signed ad hoc (§2), so macOS refused to open it: `Apple could not verify
"JaiRA" is free of malware…`, with Privacy & Security's `Open Anyway` the only way past, for every new
version. The Developer ID now exists, and the release workflow's mac builds, nightly and stable alike, are
signed with it and notarized by Apple.

- **Secrets.** `CSC_LINK`, the Developer ID Application certificate with its private key as a base64
  `.p12` (`CSC_KEY_PASSWORD`, its password, only if it has one), and the App Store Connect key the iOS job
  already has (decision 0017: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`), which notarizes too.
  As §2 planned, a mac build is signed only when every one is present; one missing is a warning on the
  run and the ad hoc build, as before.
- **The workflow.** `Prepare macOS signing` writes the certificate and the key into the job's temporary
  folder and gives the later steps electron-builder's own variables for them (`CSC_LINK`,
  `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). `CSC_IDENTITY_AUTO_DISCOVERY` stays off for
  every other build and is on for a mac build being signed, because electron-builder finds the identity in
  the keychain it makes for `CSC_LINK` only by looking.
- **`package.mjs`.** `macSigned` is a mac build given `CSC_LINK`: it drops `identity: "-"` and says
  `jairaBuild.macSigned` in the packaged `package.json`. The hardened runtime and the entitlements are
  electron-builder's defaults, as the ad hoc builds already had (JIT, unsigned executable memory, no
  library validation), so the app runs as it did. electron-builder signs every binary in the bundle (the
  helpers, `jaira-tailnet`, better-sqlite3's addon) with a timestamp, notarizes, and staples the ticket.
- **electron-builder 26.18.** Before it, electron-builder gave `security set-key-partition-list` the
  `.p12`'s password where the password of the keychain it had just made belongs, and on macOS 26 that
  fails for any `.p12` password, empty or not (`SecKeychainUnlock: The user name or passphrase you entered
  is not correct`, 2026-11-20). 26.18 passes the keychain's own password.
- **Checked before it is published.** `macGatekeeper` runs after the build: `codesign --verify --deep
  --strict`, `stapler validate`, and `spctl --assess`, which must accept it as a notarized Developer ID.
  A failure fails the build, so no build marked signed is published that Gatekeeper refuses. A local build
  given the certificate but no notary key has its signature checked only.
- **Updates.** A signed build is not `manual` (§4): Squirrel.Mac installs its updates. A build installed
  before this one is still manual, so a person moves to a signed build by hand once, and updates install
  from then on. "Foreclosed for now: macOS auto-update" is lifted for signed builds.
- **Not changed.** Windows is still unsigned and still shows SmartScreen's warning. The DMG itself is not
  signed: the app inside it is notarized and stapled, and that is what Gatekeeper checks when it opens.
  GitLab builds no mac installer, so its pipeline has nothing to sign.

Verified on an Intel Mac (macOS 26), 2026-11-20: `package.mjs` given the Developer ID's `.p12` (no
password) and no notary key signed the app, its helpers, `jaira-tailnet` and better-sqlite3's addon with
the Developer ID, timestamped, under the hardened runtime, with no `get-task-allow`; `codesign --verify
--deep --strict` passed, the packaged `package.json` says `macSigned`, and the probe, the `jaira` command
and the smoke launch passed. `spctl` refused it only as `Unnotarized Developer ID`. The prepare step was run
with stand-in values: every secret, no password, and one missing. Not yet seen: notarization, which needs
the App Store Connect key only GitHub has, and a release run.

## Amended 2026-11-20: a signed mac build installs its update only once Squirrel has it

The first signed nightly (`0.1.1-nightly.20261120.6`, which Gatekeeper accepts as a notarized Developer
ID, so notarization has now been seen) found `.7`, downloaded it, and quit to install it, twice. Each time
it came back as `.6`, or not at all. The zip was in electron-updater's cache, but
`~/Library/Caches/com.mistlabs.jaira.ShipIt` was empty, with no ShipIt log: Squirrel.Mac had never
started its installer.

- **Why.** On macOS electron-updater only downloads. It then hands the zip to Squirrel.Mac (Electron's
  own `autoUpdater`) through a server inside the app's process. Squirrel copies it, unpacks it, checks
  that it is signed as the running app is, and starts ShipIt, which installs it once the app has ended.
  electron-updater hands it over at once only with `autoInstallOnAppQuit` on, which §4's "never
  automatic" had turned off on every platform. With it off, `quitAndInstall` only starts that handover
  and returns, and the `app.quit()` after it (as built in §4) ended the process, its server and Squirrel
  mid-copy.
- **The download includes the handover.** On a signed mac build (`SquirrelPort`, `updates.ts`),
  `autoInstallOnAppQuit` is on, and an update is `downloaded` only once Squirrel says
  `update-downloaded`. Squirrel's `error` fails the download, and so does no word from it in five
  minutes. Nothing more happens without the person: the handover is a local copy of what their click
  downloaded.
- **A quit is ShipIt's.** Once Squirrel has the update, ShipIt installs it as the app ends, so a plain
  quit just ends. A restart calls `quitAndInstall`, which tells ShipIt to start the app again, and
  Squirrel ends the app itself. `installOnQuit()` now returns a promise that `desktop.ts` waits on before
  its own `app.quit()`. On a mac restart it settles only if Squirrel fails, or has not ended the app in 15
  seconds, and then ShipIt still installs without restarting. Windows and Linux are unchanged.
- **One consequence.** Once a mac update is downloaded, ShipIt installs it at the next quit even if the
  track is switched in between. Nothing in Electron can withdraw it.
- **Moving past it.** The fix is in the build being updated, so every signed mac build before the first
  one carrying it cannot install an update. They are moved past by hand once, as unsigned builds were.

Verified: `app/test/updates.test.ts`, "updates on macOS", against a stand-in for Squirrel. Six of its
eight cases fail on the manager as it was. Not yet seen: a real signed install through Squirrel and
ShipIt. A local test app was built to show it, but signing it needs the Developer ID's key in the login
keychain, and macOS asks the person each time.
