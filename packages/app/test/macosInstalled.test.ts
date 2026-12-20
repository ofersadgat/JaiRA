import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  COMMAND_LINK,
  bundleOf,
  commandOf,
  commandStatus,
  linkAsAdministratorLine,
  linkLine,
  passingPlace,
  promptDeclined,
  quote,
  readLinkLine,
  replaceableLine,
  updateExitLine,
  updateScript,
} from "../../macos/src/installed";
// @ts-expect-error a release script, plain JavaScript
import { feedDocument, feedNotes } from "../../../scripts/release/macosFeedDocument.mjs";

/**
 * What an installed JaiRA for Mac puts outside itself (`packages/macos/src/installed.ts`): the `jaira`
 * command's link, and the script that puts a downloaded version in this one's place. The lines are run
 * as the app runs them (`/bin/sh -c`), on folders of the test's own.
 */
const posix = process.platform !== "win32";
const mac = process.platform === "darwin";
const sh = (line: string): { status: number | null; stdout: string; stderr: string } => {
  const ran = spawnSync("/bin/sh", ["-c", line], { encoding: "utf8" });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
};

const made: string[] = [];
const scratch = (): string => {
  // The real path: macOS's own temporary folder is reached through a link.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "jaira-macos-installed-")));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("where JaiRA for Mac stands", () => {
  it("is the app its resources are in", () => {
    expect(bundleOf("/Applications/JaiRA for Mac.app/Contents/Resources")).toBe("/Applications/JaiRA for Mac.app");
  });

  it("is no place to point at while it runs from a download or its disk image", () => {
    expect(passingPlace("/Applications/JaiRA for Mac.app")).toBeUndefined();
    expect(passingPlace("/Volumes/Work/Applications/JaiRA for Mac.app")).toBeUndefined();
    expect(passingPlace("/private/var/folders/ab/T/AppTranslocation/1234/d/JaiRA for Mac.app")).toMatch(/move it to Applications/);
    expect(passingPlace("/Volumes/JaiRA for Mac/JaiRA for Mac.app")).toMatch(/disk image/);
  });
});

describe("the jaira command's link", () => {
  const engine = "/Applications/JaiRA for Mac.app/Contents/Resources/engine";

  it("is installed when it points at this install's own command", () => {
    const bundle = "/Applications/JaiRA for Mac.app";
    expect(commandStatus({ engine, bundle, linked: commandOf(engine) })).toEqual({ state: "installed", path: COMMAND_LINK, canInstall: true });
    expect(commandStatus({ engine, bundle, linked: null })).toEqual({ state: "missing", canInstall: true });
    // Another install's (Electron's JaiRA links the same place): About's action points it here.
    expect(commandStatus({ engine, bundle, linked: "/Applications/JaiRA.app/Contents/Resources/bin/jaira" })).toEqual({ state: "missing", canInstall: true });
  });

  it("is not offered by a build with no engine of its own, nor from a place that does not last", () => {
    expect(commandStatus({ engine: null, bundle: "/x/JaiRA.app", linked: null })).toMatchObject({ state: "development", canInstall: false });
    expect(commandStatus({ engine, bundle: "/private/var/folders/ab/T/AppTranslocation/1/d/JaiRA for Mac.app", linked: null })).toMatchObject({ state: "unavailable", canInstall: false });
  });

  it("asks the administrator with the same line, quoted for AppleScript and then for the shell", () => {
    const line = linkAsAdministratorLine(`/A "b"/it's/jaira`, "/usr/local/bin/jaira");
    expect(line.startsWith("/usr/bin/osascript -e '")).toBe(true);
    expect(line).toContain("with administrator privileges");
    // The shell hands osascript one word: the script, whose string holds the plain line with its quotes escaped.
    if (posix) expect(sh(`printf %s ${line.slice("/usr/bin/osascript -e ".length)}`).stdout).toBe(`do shell script "${linkLine(`/A "b"/it's/jaira`, "/usr/local/bin/jaira").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" with administrator privileges`);
    expect(promptDeclined("execution error: User canceled. (-128)")).toBe(true);
    expect(promptDeclined("ln: /usr/local/bin/jaira: Permission denied")).toBe(false);
  });

  it.runIf(posix)("is made, read and pointed again by the lines the app runs", () => {
    const dir = scratch();
    const first = join(dir, "one's app", "engine");
    const second = join(dir, "two", "engine");
    for (const each of [first, second]) {
      mkdirSync(each, { recursive: true });
      writeFileSync(commandOf(each), "#!/bin/sh\n");
    }
    const link = join(dir, "bin dir", "jaira");
    expect(sh(readLinkLine(link)).status).not.toBe(0);
    expect(sh(linkLine(commandOf(first), link)).status).toBe(0);
    expect(readlinkSync(link)).toBe(commandOf(first));
    expect(sh(readLinkLine(link)).stdout.trim()).toBe(commandOf(first));
    expect(commandStatus({ engine: first, bundle: dir, linked: sh(readLinkLine(link)).stdout.trim(), link })).toEqual({ state: "installed", path: link, canInstall: true });
    // Pointed again, at another install: the link is replaced, not followed into.
    expect(sh(linkLine(commandOf(second), link)).status).toBe(0);
    expect(readlinkSync(link)).toBe(commandOf(second));
  });
});

describe("the script that installs a downloaded version", () => {
  const install = { version: "0.2.0", zip: "/tmp/u/JaiRA.zip", bundle: "/Applications/JaiRA for Mac.app", stage: "/tmp/u/stage", log: "/tmp/u.log", identifier: "com.mistlabs.jaira.mac", stopEngine: "'/e/node' '/e/cli/jaira.mjs' server stop" };

  it("takes the feed's words as words, never as script", () => {
    const text = updateScript({ ...install, version: `0.2.0"; touch /tmp/owned; "` });
    expect(text).toContain(`version='0.2.0"; touch /tmp/owned; "'`);
    expect(text.split("\n").filter((l) => l.includes("touch /tmp/owned")).length).toBe(1);
  });

  it("is started let go of, with the app's own pid", () => {
    expect(updateExitLine("/tmp/u/install.sh", true)).toBe(`/usr/bin/nohup /bin/sh '/tmp/u/install.sh' "$PPID" 1 >/dev/null 2>&1 &`);
    expect(updateExitLine("/tmp/it's/install.sh", false)).toContain(`'/tmp/it'\\''s/install.sh' "$PPID" 0`);
  });

  it.runIf(posix)("says whether the app can be replaced where it stands", () => {
    const dir = scratch();
    const app = join(dir, "JaiRA for Mac.app");
    mkdirSync(app);
    expect(sh(replaceableLine(app)).status).toBe(0);
    chmodSync(dir, 0o555);
    try {
      // (Root may write anywhere: a container's test runs as root.)
      if (process.getuid?.() !== 0) expect(sh(replaceableLine(app)).status).not.toBe(0);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  /** A small app, signed ad hoc as an unsigned release is (`scripts/dist.mjs`), saying its version in a file. */
  const appAt = (path: string, version: string, identifier = "com.mistlabs.jaira.mac"): void => {
    mkdirSync(join(path, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(path, "Contents", "Resources"), { recursive: true });
    writeFileSync(
      join(path, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string><key>CFBundleExecutable</key><string>JaiRA</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
    );
    writeFileSync(join(path, "Contents", "MacOS", "JaiRA"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(path, "Contents", "MacOS", "JaiRA"), 0o755);
    writeFileSync(join(path, "Contents", "Resources", "build.json"), JSON.stringify({ version }));
    execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", path], { stdio: "pipe" });
  };
  const versionAt = (app: string): string => (JSON.parse(readFileSync(join(app, "Contents", "Resources", "build.json"), "utf8")) as { version: string }).version;

  const staged = (identifier?: string): { dir: string; app: string; script: string; log: string; zip: string } => {
    const dir = scratch();
    const app = join(dir, "Applications", "JaiRA for Mac.app");
    appAt(app, "0.1.0");
    const next = join(dir, "next", "JaiRA for Mac.app");
    appAt(next, "0.2.0", identifier);
    const zip = join(dir, "update", "JaiRA-for-Mac-0.2.0.zip");
    mkdirSync(join(dir, "update"));
    execFileSync("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", next, zip]);
    const log = join(dir, "update.log");
    const script = join(dir, "update", "install.sh");
    writeFileSync(script, updateScript({ version: "0.2.0", zip, bundle: app, stage: join(dir, "update", "stage"), log, identifier: "com.mistlabs.jaira.mac", stopEngine: "true" }));
    return { dir, app, script, log, zip };
  };

  it.runIf(mac)("puts the new version in this one's place, and leaves nothing of the update behind", () => {
    const at = staged();
    // No such process: the app has ended. Not opened again (0).
    const ran = spawnSync("/bin/sh", [at.script, "999999", "0"], { encoding: "utf8" });
    expect(readFileSync(at.log, "utf8")).toContain("installed 0.2.0");
    expect(ran.status).toBe(0);
    expect(versionAt(at.app)).toBe("0.2.0");
    expect(existsSync(`${at.app}.previous`)).toBe(false);
    expect(existsSync(at.zip)).toBe(false);
    expect(existsSync(join(at.dir, "update", "stage"))).toBe(false);
    expect(spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", at.app]).status).toBe(0);
  });

  it.runIf(mac)("leaves this version where the archive holds another app", () => {
    const at = staged("com.example.other");
    const ran = spawnSync("/bin/sh", [at.script, "999999", "0"], { encoding: "utf8" });
    expect(ran.status).toBe(1);
    expect(readFileSync(at.log, "utf8")).toContain("not installed: the archive holds another app");
    expect(versionAt(at.app)).toBe("0.1.0");
  });

  it.runIf(mac)("leaves this version where the new one's signature does not verify", () => {
    const at = staged();
    // The archive again, of an app changed after it was signed.
    const next = join(at.dir, "next", "JaiRA for Mac.app");
    writeFileSync(join(next, "Contents", "Resources", "build.json"), JSON.stringify({ version: "6.6.6" }));
    rmSync(at.zip);
    execFileSync("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", next, at.zip]);
    const ran = spawnSync("/bin/sh", [at.script, "999999", "0"], { encoding: "utf8" });
    expect(ran.status).toBe(1);
    expect(readFileSync(at.log, "utf8")).toContain("its signature does not verify");
    expect(versionAt(at.app)).toBe("0.1.0");
  });
});

describe("JaiRA for Mac's update feed", () => {
  const build = (arch: string) => ({
    version: "0.2.0",
    arch,
    files: { dmg: { name: `JaiRA-for-Mac-0.2.0-${arch}.dmg`, size: 2, sha512: "d" }, zip: { name: `JaiRA-for-Mac-0.2.0-${arch}.zip`, size: 1, sha512: "z" } },
  });

  it("names each architecture's archive and disk image where the release holds them", () => {
    const document = feedDocument({ version: "0.2.0", tag: "macos-v0.2.0", date: "2026-12-19T00:00:00Z", notes: "n", builds: [build("arm64"), build("x64")], has: () => true, urlOf: (name: string) => `https://example.test/${name}` });
    expect(document).toEqual({
      version: "0.2.0",
      tag: "macos-v0.2.0",
      date: "2026-12-19T00:00:00Z",
      notes: "n",
      files: {
        arm64: { zip: { name: "JaiRA-for-Mac-0.2.0-arm64.zip", size: 1, sha512: "z", url: "https://example.test/JaiRA-for-Mac-0.2.0-arm64.zip" }, dmg: { name: "JaiRA-for-Mac-0.2.0-arm64.dmg", size: 2, sha512: "d", url: "https://example.test/JaiRA-for-Mac-0.2.0-arm64.dmg" } },
        x64: { zip: { name: "JaiRA-for-Mac-0.2.0-x64.zip", size: 1, sha512: "z", url: "https://example.test/JaiRA-for-Mac-0.2.0-x64.zip" }, dmg: { name: "JaiRA-for-Mac-0.2.0-x64.dmg", size: 2, sha512: "d", url: "https://example.test/JaiRA-for-Mac-0.2.0-x64.dmg" } },
      },
    });
  });

  it("refuses a release that lacks a file its build names", () => {
    expect(() => feedDocument({ version: "0.2.0", tag: "macos-v0.2.0", date: "", notes: "", builds: [build("x64")], has: (name: string) => name.endsWith(".dmg"), urlOf: (name: string) => name })).toThrow("macos-v0.2.0 has no JaiRA-for-Mac-0.2.0-x64.zip");
  });

  it("carries the notes without the release scripts' own lines", () => {
    expect(feedNotes("Fixes.\njaira-commit: abc\ndeclarative-ai-commit: def\n")).toBe("Fixes.");
    expect(feedNotes(undefined)).toBe("");
  });
});

describe("quoting for the shell", () => {
  it.runIf(posix)("hands a word on whole", () => {
    const word = `it's "a" $HOME \`word\` \\ with spaces`;
    expect(sh(`printf %s ${quote(word)}`).stdout).toBe(word);
  });
});
