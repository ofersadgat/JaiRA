/**
 * JaiRA for Windows' release line beside Electron's (decision 0034 §4–§5), and JaiRA for Mac's beside
 * both: the tags each line sees, the MSIX's numbers, and the order the app's updater puts versions in.
 */
import { configure, line } from "@mist-weaver-framework/release/config";
import { nextNightly, releasedVersions, versionOf } from "@mist-weaver-framework/release/versions";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM module with no declarations
import config from "../../../scripts/release/release.config.mjs";
import { msixVersion } from "@mist-weaver-framework/windows/msix-version";
import { channelOf, compareVersions } from "../../windows/src/updateVersions";

const releases = ["v0.1.2", "v0.1.3-nightly.20261129.1", "windows-v0.1.2", "windows-v0.1.3-nightly.20261130.1", "windows-feed", "macos-v0.1.1", "macos-v0.1.2-nightly.20261219.1", "macos-feed"].map((tag_name) => ({
  tag_name,
}));

configure(config);
const tagPrefix = () => line().tagPrefix;
const productName = () => line().appName;

afterEach(() => {
  delete process.env.RELEASE_LINE;
});

describe("the release lines", () => {
  it("Electron's line sees only its own tags", () => {
    expect(tagPrefix()).toBe("v");
    expect(releases.map(versionOf).filter(Boolean)).toEqual(["0.1.2", "0.1.3-nightly.20261129.1"]);
    expect(productName()).toBe("JaiRA");
  });

  it("JaiRA for Windows' line sees only its own, and never the feed", () => {
    process.env.RELEASE_LINE = "windows";
    expect(tagPrefix()).toBe("windows-v");
    expect(releases.map(versionOf).filter(Boolean)).toEqual(["0.1.2", "0.1.3-nightly.20261130.1"]);
    expect(productName()).toBe("JaiRA for Windows");
  });

  it("JaiRA for Mac's line (the native app) sees only its own, and never the feed", () => {
    process.env.RELEASE_LINE = "macos";
    expect(tagPrefix()).toBe("macos-v");
    expect(releases.map(versionOf).filter(Boolean)).toEqual(["0.1.1", "0.1.2-nightly.20261219.1"]);
    expect(productName()).toBe("JaiRA for Mac");
  });

  it("numbers a Windows nightly by its own line's nightlies of the day", () => {
    process.env.RELEASE_LINE = "windows";
    const versions = releases.map(versionOf).filter(Boolean);
    expect(nextNightly("0.1.2", versions, new Date("2026-11-30T12:00:00Z"))).toBe("0.1.3-nightly.20261130.2");
    expect(typeof releasedVersions).toBe("function");
  });
});

describe("the MSIX's version", () => {
  it("puts a stable release after every nightly of it, and nightlies in order", () => {
    expect(msixVersion("0.1.3")).toBe("0.1.3.65535");
    expect(msixVersion("0.1.3-nightly.20260101.1")).toBe("0.1.3.1");
    const a = msixVersion("0.1.3-nightly.20261130.1").split(".").map(Number)[3]!;
    const b = msixVersion("0.1.3-nightly.20261130.2").split(".").map(Number)[3]!;
    const c = msixVersion("0.1.3-nightly.20261201.1").split(".").map(Number)[3]!;
    expect(a < b && b < c && c < 65535).toBe(true);
  });

  it("refuses what is not a release version", () => {
    expect(() => msixVersion("dev")).toThrow();
  });
});

describe("the updater's order", () => {
  it("orders nightlies by day and number, and a stable after its nightlies", () => {
    expect(compareVersions("0.1.3-nightly.20261130.2", "0.1.3-nightly.20261130.1")).toBeGreaterThan(0);
    expect(compareVersions("0.1.3-nightly.20261201.1", "0.1.3-nightly.20261130.9")).toBeGreaterThan(0);
    expect(compareVersions("0.1.3", "0.1.3-nightly.20261201.1")).toBeGreaterThan(0);
    expect(compareVersions("0.1.4-nightly.20261202.1", "0.1.3")).toBeGreaterThan(0);
    expect(compareVersions("0.1.3", "0.1.3")).toBe(0);
  });

  it("says a version's channel", () => {
    expect(channelOf("0.1.3")).toBe("stable");
    expect(channelOf("0.1.3-nightly.20261130.1")).toBe("nightly");
  });
});
