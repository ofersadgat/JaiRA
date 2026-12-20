/**
 * Where an installed JaiRA for Mac stands and what it puts outside itself, as text a shell runs
 * (`/bin/sh -c`, `JairaHost.mm`): the `jaira` command's link on the PATH, and the script that puts a
 * downloaded version in this one's place. Nothing here reaches the window's module, so a test runs the
 * same lines (`packages/app/test/macosInstalled.test.ts`).
 */

/** A word of a command line, quoted for the shell. */
export const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

const dirname = (path: string): string => path.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

/** The app itself (`…/JaiRA for Mac.app`), from its resources (`JairaHost.appDir`: `…/Contents/Resources`). */
export const bundleOf = (appDir: string): string => dirname(dirname(appDir));

/**
 * Why the app cannot be pointed at where it stands, when it cannot: macOS runs an app opened straight
 * from a download from a copy under a path of its own that lasts no longer than the run (App
 * Translocation), and the disk image is gone once it is ejected.
 */
export function passingPlace(bundle: string): string | undefined {
  if (bundle.includes("/AppTranslocation/")) return "JaiRA for Mac is running from where it was downloaded: move it to Applications and open it from there";
  if (bundle.startsWith("/Volumes/JaiRA for Mac/")) return "JaiRA for Mac is running from its disk image: drag it to Applications and open it from there";
  return undefined;
}

// ---- The `jaira` command on the PATH (decision 0034 §2) ----

/** Where Electron's JaiRA links its own, and VS Code its `code`: on every shell's PATH. */
export const COMMAND_LINK = "/usr/local/bin/jaira";

/** The command an install carries: a script that runs the CLI on the install's own Node (`scripts/engine.mjs`). */
export const commandOf = (engine: string): string => `${engine.replace(/\/+$/, "")}/jaira`;

/** Prints what the link points at; fails where there is no link. */
export const readLinkLine = (link: string): string => `/usr/bin/readlink ${quote(link)}`;

/** Points the link at the command, as the person: enough where they may write its folder. */
export const linkLine = (command: string, link: string): string => `/bin/mkdir -p ${quote(dirname(link))} && /bin/ln -sfn ${quote(command)} ${quote(link)}`;

/** The same with macOS's own administrator prompt, for a folder that is root's (`/usr/local/bin` on most Macs). */
export function linkAsAdministratorLine(command: string, link: string): string {
  const script = `do shell script "${linkLine(command, link).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" with administrator privileges`;
  return `/usr/bin/osascript -e ${quote(script)}`;
}

/** Whether the administrator prompt was turned down (osascript's "User canceled.", −128), which is no failure to report. */
export const promptDeclined = (stderr: string): boolean => /-128|User cancel/i.test(stderr);

export interface CommandStatus {
  state: "installed" | "missing" | "development" | "unavailable";
  path?: string;
  reason?: string;
  canInstall: boolean;
}

/**
 * Where the `jaira` command stands for this install: `engine` is the engine it carries (`null`: none, a
 * build run from a checkout), `linked` what the link points at now (`null`: nothing, or no link).
 * Installed when the link points at this install's own command; About's action points it here.
 */
export function commandStatus(at: { engine: string | null; bundle: string; linked: string | null; link?: string }): CommandStatus {
  if (at.engine === null) return { state: "development", reason: "a development build: the jaira on the PATH is used", canInstall: false };
  const passing = passingPlace(at.bundle);
  if (passing !== undefined) return { state: "unavailable", reason: passing, canInstall: false };
  const link = at.link ?? COMMAND_LINK;
  return at.linked === commandOf(at.engine) ? { state: "installed", path: link, canInstall: true } : { state: "missing", canInstall: true };
}

// ---- A downloaded version, put in this one's place ----

export interface UpdateInstall {
  /** The version being installed, for the log. Like every word here it reaches the script quoted: the feed's words are not the script's. */
  version: string;
  /** The downloaded archive (`ditto -c -k --keepParent` of the app: `scripts/dist.mjs`). */
  zip: string;
  /** The app to replace (`bundleOf`). */
  bundle: string;
  /** A folder of this update's own, emptied and removed. */
  stage: string;
  /** Where the script says what it did. */
  log: string;
  /** The app's bundle identifier: the archive must hold the same app. */
  identifier: string;
  /** Stops the engine (`jaira server stop`, on this window's base root), run while one of this install's is still up. */
  stopEngine: string;
}

/**
 * The script that installs a downloaded version (`sh <script> <the app's pid> <1 to open it again>`),
 * run once the window has closed (`setUpdateExit`):
 *
 * - waits for the app to end, and stops an engine still running from this install (its Node and its
 *   modules are about to be replaced);
 * - unpacks the archive and checks what it holds: this app (its bundle identifier), with a signature
 *   that verifies, by the team that signed this one (an ad hoc build, a development's, names no team
 *   and takes any);
 * - moves this version aside, the new one into its place, and the old one away — or back, when the new
 *   one could not be moved in;
 * - opens the app again when asked to: the new version, or this one still, where the update failed.
 */
export function updateScript(install: UpdateInstall): string {
  const node = `${install.bundle}/Contents/Resources/engine/node`;
  return [
    "#!/bin/sh",
    "# A downloaded JaiRA for Mac, put in this version's place (packages/macos/src/installed.ts).",
    'pid="$1"',
    'reopen="$2"',
    `version=${quote(install.version)}`,
    `zip=${quote(install.zip)}`,
    `app=${quote(install.bundle)}`,
    `stage=${quote(install.stage)}`,
    `exec >>${quote(install.log)} 2>&1`,
    `echo "$(date '+%Y-%m-%d %H:%M:%S') installing $version over $app"`,
    'again() { if [ "$reopen" = 1 ]; then /usr/bin/open "$app"; fi; }',
    'fail() { echo "not installed: $1"; rm -rf "$stage"; again; exit 1; }',
    'team() { /usr/bin/codesign -dv "$1" 2>&1 | sed -n "s/^TeamIdentifier=//p"; }',
    "n=0",
    'while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 300 ]; do sleep 0.2; n=$((n + 1)); done',
    `if /usr/bin/pgrep -f ${quote(node)} >/dev/null 2>&1; then`,
    '  echo "stopping the engine this version runs"',
    `  ${install.stopEngine}`,
    "  n=0",
    `  while /usr/bin/pgrep -f ${quote(node)} >/dev/null 2>&1 && [ "$n" -lt 150 ]; do sleep 0.2; n=$((n + 1)); done`,
    "fi",
    'rm -rf "$stage"',
    'mkdir -p "$stage" || fail "could not make $stage"',
    '/usr/bin/ditto -x -k "$zip" "$stage" || fail "the archive did not unpack"',
    'new="$stage/$(basename "$app")"',
    '[ -d "$new" ] || new="$(/usr/bin/find "$stage" -maxdepth 1 -name "*.app" | head -n 1)"',
    '[ -d "$new" ] || fail "the archive holds no app"',
    `[ "$(/usr/bin/defaults read "$new/Contents/Info" CFBundleIdentifier 2>/dev/null)" = ${quote(install.identifier)} ] || fail "the archive holds another app"`,
    '/usr/bin/codesign --verify --deep --strict "$new" || fail "its signature does not verify"',
    'was="$(team "$app")"',
    'now="$(team "$new")"',
    'if [ -n "$was" ] && [ "$was" != "not set" ] && [ "$was" != "$now" ]; then fail "it is signed by $now, and this version by $was"; fi',
    'old="$app.previous"',
    'rm -rf "$old"',
    'mv "$app" "$old" || fail "could not move this version aside"',
    'if mv "$new" "$app"; then',
    '  rm -rf "$old"',
    "else",
    '  mv "$old" "$app"',
    '  fail "could not move the new version into place"',
    "fi",
    'rm -rf "$stage" "$zip"',
    'echo "installed $version"',
    "again",
    "",
  ].join("\n");
}

/**
 * The line that starts that script and lets go of it (the app is ending, and the script outlives it).
 * `$PPID` is the app: the shell that runs this line is the app's own child (`JairaHost.runExitCommand`).
 */
export const updateExitLine = (script: string, reopen: boolean): string => `/usr/bin/nohup /bin/sh ${quote(script)} "$PPID" ${reopen ? "1" : "0"} >/dev/null 2>&1 &`;

/** Whether the app can be replaced where it stands: exit 0 when the app and the folder it is in are the person's to write. */
export const replaceableLine = (bundle: string): string => `/bin/test -w ${quote(bundle)} && /bin/test -w ${quote(dirname(bundle))}`;
