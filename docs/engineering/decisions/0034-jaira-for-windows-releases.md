---
id: engineering/decisions/0034-jaira-for-windows-releases
type: decision
status: accepted
updated: 2026-11-30
decides_for: [engineering/decisions/0011-releases-updates-plugins, engineering/units/app-shell, engineering/units/cli]
---

# 0034. JaiRA for Windows is released, installed and updated on its own line

## The person's words

- "lets work on packaging. this should have its own build/update process/pipeline separate from the
  electron line. a user should be able to choose either electron, native, or have both installed and they
  should update independently." (2026-11-30)
- The installer: "both own installer and msix self signed".
- The engine: each install carries its own.
- Versions: the same numbers as Electron, released on their own.

## Context

JaiRA for Windows (`packages/windows`, react-native-windows 0.85) runs the universal tree in a native
window. It is a client of this machine's engine, as Electron's window is. As of this decision it is built
only in development:

- It is an MSIX (`JaiRA.Package`, a `.wapproj`) signed with a development certificate, deployed by
  `react-native run-windows`.
- **It has no engine of its own.** It finds an engine hosted on this machine or runs `jaira serve
  --detach` through the `jaira` command, which only Electron's installer puts on the PATH
  (`%LOCALAPPDATA%\Microsoft\WindowsApps\jaira.cmd`, decision 0011 §7). Without Electron installed it
  cannot start.
- **Its fonts depend on the MSIX.** RNW draws text only from DirectWrite's system collection, so the 96
  cut faces are declared `uap4:SharedFonts` in the package manifest.
- It cannot update itself (`update:state` answers `disabled`).

Electron's line (decision 0011) publishes to `ofersadgat/releases`:

- a `vX.Y.Z` tag is stable, marked latest;
- a `vX.Y.Z-nightly.YYYYMMDD.N` tag is a nightly prerelease;
- electron-updater finds them through the repository.

**What constrains a second line in the same repository** was read in electron-updater's
`GitHubProvider.getLatestVersion`:

- On stable, electron-updater follows `/releases/latest`. So a native release must never be marked latest.
- On nightly, it walks the repository's Atom feed and skips any tag that is not valid semver. So a tag such
  as `windows-v0.4.0` is never taken for Electron's.
- The Atom feed lists only the newest ten releases. So the native updater cannot find its stable by
  scanning it: ten nightlies published after it would hide it.

An MSIX installs only with a signature the machine trusts, and Windows builds are unsigned (0011). A
self-signed MSIX needs its certificate trusted once, by an administrator. An unpackaged app needs no
signature; SmartScreen warns, as it does for Electron's installer.

## Decision

### 1. Three installs, any combination

| Install | What it is | Updated by |
|---|---|---|
| JaiRA (Electron) | 0011's NSIS installer | electron-updater, as now |
| JaiRA for Windows | the native app **unpackaged**, with its own NSIS installer | its own updater (§5) |
| JaiRA for Windows (MSIX) | the same app as a **self-signed MSIX** | Windows' App Installer, through an `.appinstaller` feed (§5) |

Each installs to its own folder under its own name and id, so any of them can be installed, updated and
removed without touching the others. The two native flavours are the same build, packaged twice.

### 2. Each install carries its own engine

The native app ships, beside itself:

- a pinned official Node runtime (`node.exe`, checked against Node's `SHASUMS256.txt`);
- the CLI bundle and its runtime modules, as Electron's installer stages them (`stageCli`,
  `RUNTIME_MODULES`, `builtin/`, `plugins.json`);
- `engine\jaira.cmd`, which runs that CLI on that Node.

When no engine is hosted, the app starts **its own** engine by that absolute path, never through the PATH.
When one is hosted, by Electron or the other native install, it connects to it, as today.

- **Shared:** the base root (`~/.jaira`), the plugin store and the engine itself, as two Electron windows
  share them now. better-sqlite3 is a Node-API addon, so one file serves Node and Electron.
- **Version skew is accepted.** With two installs at different versions, the engine is whichever app
  started it. That is already true of Electron and a `jaira serve` of another version, and the engine's
  protocol number (`ENGINE_PROTOCOL`) already handles it: a client speaking another protocol is connected
  `limited` and told which install's command to use.
- **The engine on Node has everything Electron's windowless main gives it** (`serve.ts`): the machine's
  shared secret store (`sharedSecretStore`, whose key Windows' DPAPI keeps, so plain Node opens it too),
  the forges' command lines and SSH, and its log lines recorded. Before this, `jaira serve` on Node passed
  no keychain and said "no keychain on plain Node".

**The `jaira` command** (`WindowsApps\jaira.cmd`) points at one install:

- the unpackaged installer writes it when there is none, or when it points at an install that no longer
  exists;
- About's Command line row writes it to point at this install;
- an uninstall removes it only when it points at the install being removed.

The MSIX writes nothing at install time (MSIX has no install scripts); About's row does it.

### 3. The build

`npm run windows:dist` in `packages/windows` builds for the machine's architecture (x64 or arm64):

1. The release JS bundle (`npm run bundle`) and the licences.
2. The app, `JaiRA.vcxproj`, Release.
3. **Unpackaged:** the stage gets the exe, the Windows App SDK self-contained
   (`WindowsAppSDKSelfContained`, so nothing is installed beside it), the bundle and the engine (§2). NSIS
   makes `JaiRA for Windows Setup X.Y.Z-<arch>.exe`, a per-user install that:
   - installs the fonts per user (`%LOCALAPPDATA%\Microsoft\Windows\Fonts` and `HKCU`), which DirectWrite's
     system collection includes;
   - adds a Start menu entry and the uninstaller;
   - runs silently with `/S`, which the updater uses.
4. **MSIX:** the same stage under `JaiRA.Package`, the fonts declared as now, signed with the JaiRA for
   Windows certificate. It makes `JaiRA for Windows X.Y.Z-<arch>.msix`.
5. **The smoke test:** the packaged engine opens a database (as 0011's `packageProbe`), and the unpackaged
   app launches against a scratch `JAIRA_HOME`, starts its engine and captures a screenshot.

**The certificate:** one self-signed code-signing certificate, made once. Its private key is the
`WINDOWS_MSIX_PFX` secret (base64, with `WINDOWS_MSIX_PASSWORD`). Its public half is published as
`JaiRA-for-Windows.cer`. Trusting it is one administrator command, written beside the download:
`Import-Certificate -FilePath JaiRA-for-Windows.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople`.
Without the secret, the MSIX is left out of the build with a warning, as 0011 does for mac signing.

### 4. Releases

The same version numbers as Electron, released on their own:

- Stable is tagged `windows-vX.Y.Z`. Nightly is tagged `windows-vX.Y.Z-nightly.YYYYMMDD.N`, numbered by
  the same rules as Electron's (`scripts/release/versions.mjs`), counting only `windows-` tags.
- Both publish to `ofersadgat/releases` and are **never latest** (`make_latest: false`), so electron-updater's
  stable feed (`/releases/latest`) never sees them; a nightly is a prerelease, whose tag electron-updater's
  nightly scan skips as no version (Context). A stable one is not a prerelease, so this line's own plan finds
  it as stable.
- **The feed** is one more release, tag `windows-feed`, whose assets are replaced on every publish:
  - `windows-stable.json` and `windows-nightly.json`: the version, the tag, and each installer's file,
    size and `sha512`, by architecture;
  - `JaiRA-for-Windows-stable.appinstaller` and `…-nightly.appinstaller`, per architecture;
  - `JaiRA-for-Windows.cer`.

  Its download URLs never change, so nothing reads the GitHub API.
- **Triggers**, a workflow of their own (`.github/workflows/release-windows.yml`, and the same in
  `.gitlab-ci.yml`):
  - a pushed `windows-v*` tag;
  - the same nightly schedule as Electron, skipped when nothing under `packages/` changed since the last
    native nightly;
  - a manual run of either channel. A manual stable promotes the latest native nightly's commit.
- `npm run release-windows-<major|minor|patch|nightly>-version` tags and pushes, as 0011's scripts do. A
  stable native release at the version Electron already has changes no file; a new version bumps the
  workspace as Electron's does.
- Builds: `windows-latest` (x64) and `windows-11-arm` (arm64) on GitHub. **GitLab builds none yet**: its
  release pipeline is generated per runner (`scripts/ci/runners.mjs`), and whether its Windows runners have
  Visual Studio's C++ and UWP workloads is not known. The scripts take `RELEASE_LINE=windows` on any system.

### 5. Updates

The native app speaks the same `update:*` channels as Electron's main (`update:state`, `check`,
`download`, `install`, `dismiss`, and the `update:changed` push). So the sidebar notice and About work
unchanged, with the same rules: check 15 s after start, then hourly; download and restart are the
person's clicks; restart drains work as a quit does; `updates.channel` picks stable or nightly.

- **Unpackaged:** the updater reads `windows-<channel>.json`. It downloads the installer for this
  architecture, checks its `sha512`, and on restart runs it with `/S /relaunch` after the window has
  closed. Disabled in a development build and with `JAIRA_DISABLE_AUTO_UPDATE`, as Electron's is.
- **MSIX:** the app reads the same `windows-<channel>.json`. Downloading has Windows stage the package
  (`PackageManager.AddPackageByUriAsync`, registration deferred while the app runs); restarting stops the
  engine, registers the app for restart (`RegisterApplicationRestart`) and adds the package again with the
  app's shutdown forced, so Windows ends it, registers the update and starts it again. A channel switch may go
  back a version (`ForceUpdateFromAnyVersion`). Installed from an `.appinstaller`, Windows also checks that
  file itself, daily at launch.
- **The two native flavours never update each other**, and neither touches Electron.

## Build order

1. Unpackaged: the app runs from a folder with no package identity, with the Windows App SDK
   self-contained and the fonts installed per user.
2. The engine in the stage: Node, the CLI bundle, `engine\jaira.cmd`; the app starts it by path.
3. `windows:dist`: the stage, the NSIS installer, the smoke test, run locally.
4. The MSIX from the same stage, self-signed, and the `.appinstaller` files.
5. The release workflow, the version scripts, publishing and the feed.
6. The updater, both flavours, behind the existing screens.
7. The `jaira` command's rules (§2) in both installers and About.

## Built

**Step 1, 2026-11-30: the app runs unpackaged.**

- `JaiRA.sln /t:JaiRA` with `WindowsPackageType=None` and `WindowsAppSDKSelfContained=true` (Release,
  x64) builds a folder that runs with no package identity. RNW's `Microsoft.ReactNative.dll` loads by
  C++/WinRT's fall-back to the DLL named for the namespace, and the bundle is read from `<exe>\Bundle`.
  It found and started an engine, and drew.
- **Fonts:** with no package the text fell back to Segoe UI. Registering the 96 faces per user,
  **in place** (`HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts`, `JaiRA <face> (TrueType)` =
  the file's full path in the install's `Fonts\`) with `AddFontResource` and `WM_FONTCHANGE`, they drew at
  the next launch with no sign-out. So the installer registers them where they are installed, copies
  nothing, and its uninstaller removes the values.
- The test was only valid once the development MSIX was removed: while installed, its shared fonts are
  visible to every process.
- **Size:** 522 MB, 721 files. The Windows App SDK 1.8 metapackage brings its AI and machine-learning
  parts (`onnxruntime.dll`, `DirectML.dll`, `Microsoft.Windows.AI.*`), which the app does not use. Trimming
  them (referencing only the SDK's Foundation, WinUI and InteractiveExperiences packages) is part of step 3.
- The build needs the solution: RNSVG's project refuses to build without `SolutionPath`.

**For step 2, 2026-11-30:** `jaira serve` on Node now hosts with the shared secret store, `forgeCli`,
`forgeSsh` and the app log (`viaEngine.ts` `serveCommand`), as `serve.ts` does.

**Steps 2–7, 2026-11-30 (the person: "do it all yourself, generate the cert add the variables to
.env.local the publisher name is Mist and then build the full thing").**

- **The certificate:** self-signed, `CN=Mist`, RSA 3072, code signing, valid ten years. Its key went to
  `.env.local` as `WINDOWS_MSIX_PFX` / `WINDOWS_MSIX_PASSWORD` and was removed from the certificate store;
  the public half is `packages/windows/msix/JaiRA-for-Windows.cer`. The same two names are the CI secrets.
- **The build:** `npm run windows:dist` (`packages/windows/scripts/dist.mjs`): the app's main build, the
  island pages, the release bundle and licences, then:
  - the app unpackaged (`/p:WindowsPackageType=None`, `WindowsAppSDKSelfContained`), staged without its
    symbols, source maps, `.winmd` files and the Windows App SDK's AI parts: 461 MB staged, 214 MB of it the
    engine;
  - the engine: Node 26.13.1 (Node's own zip, checked against `SHASUMS256.txt`, cached), the CLI bundle
    (`stageCli`), the runtime modules (`packages/app/runtimeModules.mjs`, now shared with `package.mjs`),
    `builtin/`, Tailscale (`tailnet\jaira-tailnet.node`, loaded into the engine's process since
    2026-12-03, decision 0022), `jaira.cmd`;
  - **two smoke tests:** the engine's own command lists the plugins, serves on a scratch root and stops;
    then the staged app, on a scratch root, starts **its own** engine (checked by the engine process's
    path) and stops it when closed;
  - `JaiRA-for-Windows-Setup-<version>-<arch>.exe`: NSIS 3.12 (electron-builder's download) over
    `installer/installer.nsi`, its work in `installer/tools.ps1` (stop this install's engine and app,
    fonts per user, the `jaira` command's rules). 77 MB.
  - `JaiRA-for-Windows-<version>-<arch>.msix`: the packaging project with the release identity written into
    the manifest for the build only (`Mist.JaiRAforWindows`, `CN=Mist`), unpacked, the engine and
    `build.json` added, packed again and signed. 156 MB.
  - `windows-build-<arch>.json`: each file's name, size and SHA-512 for the feed.
- **The MSIX's numbers:** a stable `X.Y.Z` is `X.Y.Z.65535`; a nightly is `X.Y.Z.<days since 2026-01-01 ×
  16 + N>` (mist-weaver-framework `packages/windows/src/msixVersion.mjs`), so Windows orders nightlies by day and a stable after them.
- **Found on the way:**
  - With the Windows App SDK self-contained, the packaging project lays the app out at the package's root,
    not under `JaiRA\`, so the release manifest names the faces `Fonts\…`.
  - The fonts, island pages and licences were added to the build by targets, which the packaging project's
    own payload query never ran: the MSIX lacked them. They are static items now (`JaiRA.vcxproj`).
  - **Inside the MSIX a shell cannot run the package's own script:** the `cmd.exe` the app started to run
    `engine\jaira.cmd` ended at once. The app starts the package's `node.exe` directly instead
    (`localEngine.ts` `jairaCommand`, with `--home`). For the same reason a terminal cannot run the MSIX's
    engine, so the MSIX offers no `jaira` command (About says why).
  - `jaira server stop` on an engine hosted on Node failed with "the engine went away": the Node server ends
    before its answer is written. Its going is now the answer (`viaEngine.ts`).
  - `buildTailnet` trusted a Go toolchain in the temporary folder that Windows had half pruned (`go.exe`
    there, `src\unsafe` empty). It now trusts one only with the marker written after a whole unpack.
  - The smoke test refuses to run while a development switch (`%TEMP%\jaira-windows-home.txt`) would send
    the app elsewhere.
- **The updater** (`src/updates.ts`, `src/updateVersions.ts`) and the native host's `downloadFile`
  (WinINet, SHA-512 by BCrypt), `stagePackage`, `packageFamily` and `writeTextFile` (`JairaHost.h`).
- **Releases:** `RELEASE_LINE=windows` in `scripts/release/versions.mjs` (tag prefix, name), used by
  `plan.mjs`, `github.mjs`, `publish.mjs` (never latest) and `bump.mjs` (`--windows`, and `stable` for the
  version the files already say); `scripts/release/windowsFeed.mjs`; `.github/workflows/release-windows.yml`;
  `npm run release-windows-<stable|major|minor|patch|nightly>-version`.
- **Electron's installer** follows the `jaira` command's rules too (`packageCli.mjs`, `jaira-shim.ps1`): it
  keeps a command that points at another install that is still there, and its uninstaller removes the
  command only while it points at itself (before, it deleted it whatever it pointed at).
- Tests: `packages/app/test/windowsRelease.test.ts` (the two lines' tags, the MSIX's numbers, the updater's
  order). `packages/windows/tsconfig.json` type-checks the app's own script.

**Not yet seen:** a release run on GitHub (it needs the two MSIX secrets added there), an update from one
published version to the next in either flavour, and an arm64 build.

## Consequences

- Native-only machines work, with no Electron install.
- A machine with both installed runs one engine, of whichever version started it.
- The releases repository gets more releases, so its Atom feed turns over faster. Electron's nightly
  updater reads only its newest ten entries, which nightly cadence keeps well within.
- Installing the MSIX needs the certificate trusted once, by an administrator.

## Revisit when

- A signing account exists: sign both native installers, and the MSIX needs no certificate step.
- Two installs a protocol apart are common: the app that finds an engine it can only use `limited`
  could offer to restart it as its own when no work is running.

## A build from this checkout runs the engine an install runs (2026-12-03)

`npm run app:native` and `npm run dev:native` had made the engine this checkout's by starting the
checkout's Electron as a windowless main (`electron packages/app --serve`), which no JaiRA for Windows
install has. The person: "it should be as close to possible as how the real build works".

- `packages/windows/scripts/engine.mjs` is the one staging of the engine, for the release (`dist.mjs`)
  and for `dev.mjs`: the pinned Node, the CLI bundle, the runtime modules installed by npm, `builtin\`,
  Tailscale and `jaira.cmd`.
- `dev.mjs` builds the engine's parts (`build:main`) and stages them beside the window it runs, in
  `windows\<platform>\<Release|Dev|Debug>\engine\`, where an installed window has its own. The runtime
  modules are installed again only when their versions change; a file a running engine holds
  (`node.exe`, the Tailscale addon) is left when it is the same, and moved aside when it is not.
- `scripts/ensureEngine.ts --engine <dir>` then starts that engine as a window would
  (`<dir>\node.exe <dir>\cli\jaira.mjs serve --detach`), unless the one running is it, staged the same
  (`<dir>\started.json`).
- The window gets no `JAIRA_ENGINE_COMMAND` or `JAIRA_COMMAND`: it finds its own `engine\jaira.cmd`, as an
  installed one does. `dist.mjs` leaves a staged `engine\` out of the app it copies.

**Verified.** On a scratch home: staged (6 s, then 0.4 s with the modules kept), started on the staged
Node (`engine.json`'s `exe` is it), kept when nothing changed, replaced when the CLI bundle changed, and
stopped by its own `jaira server stop`. Not run here: a whole `npm run app:native`, which replaces the
engine the person's window uses.
