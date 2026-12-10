/**
 * JaiRA for Windows' update feed (decision 0034 §4–§5), brought up to the release just published:
 *
 *   RELEASE_LINE=windows node scripts/release/windowsFeed.mjs      in JaiRA's checkout (CI: the staged copy)
 *
 * The feed is one release of its own, tagged `windows-feed`, whose files are replaced each time and
 * whose download addresses never change, so the app reads it with no API and no rate limit:
 *
 * - `windows-<channel>.json`: the version, its tag, notes and date, and each architecture's installer
 *   and MSIX (name, address, size, SHA-512) — what `packages/windows/src/updates.ts` reads;
 * - `JaiRA-for-Windows-<channel>-<arch>.appinstaller`: Windows' own feed for the MSIX, which App
 *   Installer installs from and checks again at launch;
 * - `JaiRA-for-Windows.cer`: the certificate the MSIX is signed with, to be trusted once.
 *
 * What the release holds of each architecture comes from its `windows-build-<arch>.json` files
 * (`packages/windows/scripts/dist.mjs`), so architectures built by different runs are all named. The feed
 * moves only forward: a release older than the channel's feed (one being filled in later) leaves it.
 *
 * Environment: RELEASES_REPO, GH_TOKEN, PLAN_TAG, PLAN_VERSION, PLAN_PRERELEASE. Node 22; the framework's
 * release package.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configure, releasesRepo } from "@mist-weaver-framework/release/config";
import config from "./release.config.mjs";
import { api, download, findRelease, reread, replace } from "@mist-weaver-framework/release/github";
import { NIGHTLY, STABLE } from "@mist-weaver-framework/release/versions";

configure(config);
const RELEASES_REPO = releasesRepo();

const env = process.env;
for (const name of ["GH_TOKEN", "PLAN_TAG", "PLAN_VERSION", "PLAN_PRERELEASE"]) {
  if (!env[name]) throw new Error(`${name} is not set`);
}
if (env.RELEASE_LINE !== "windows") throw new Error("windowsFeed.mjs is for RELEASE_LINE=windows");

const FEED_TAG = "windows-feed";
const channel = NIGHTLY.test(env.PLAN_VERSION) ? "nightly" : "stable";
const downloadUrl = (tag, name) => `https://github.com/${RELEASES_REPO}/releases/download/${tag}/${encodeURIComponent(name)}`;

/** Order two release versions: a stable `X.Y.Z` after its nightlies. */
function compare(a, b) {
  const parts = (v) => {
    const n = NIGHTLY.exec(v);
    if (n !== null) return [...n[1].split(".").map(Number), 0, Number(n[2]), Number(n[3])];
    const s = STABLE.exec(v);
    return s !== null ? [Number(s[1]), Number(s[2]), Number(s[3]), 1, 0, 0] : [0, 0, 0, 0, 0, 0];
  };
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** Windows' own feed for one channel and architecture's MSIX. */
function appInstaller({ arch, msixVersion, msixUrl }) {
  const self = downloadUrl(FEED_TAG, `JaiRA-for-Windows-${channel}-${arch}.appinstaller`);
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<AppInstaller xmlns="http://schemas.microsoft.com/appx/appinstaller/2021" Version="${msixVersion}" Uri="${self}">`,
    `  <MainPackage Name="Mist.JaiRAforWindows" Publisher="CN=Mist" Version="${msixVersion}" ProcessorArchitecture="${arch}" Uri="${msixUrl}" />`,
    "  <UpdateSettings>",
    '    <OnLaunch HoursBetweenUpdateChecks="24" ShowPrompt="false" UpdateBlocksActivation="false" />',
    "    <AutomaticBackgroundTask />",
    // A channel switch installs from the other channel's file, which may be a lower version.
    "    <ForceUpdateFromAnyVersion>true</ForceUpdateFromAnyVersion>",
    "  </UpdateSettings>",
    "</AppInstaller>",
    "",
  ].join("\r\n");
}

/** The feed release, made the first time: never latest, and a prerelease no electron-updater reads as a version. */
async function feedRelease() {
  const found = await findRelease(FEED_TAG);
  if (found !== undefined) return found;
  const made = await api(
    "POST",
    `/repos/${RELEASES_REPO}/releases`,
    JSON.stringify({
      tag_name: FEED_TAG,
      name: "JaiRA for Windows: update feed",
      body: "Where JaiRA for Windows looks for its updates (decision 0034). Its files are replaced at every JaiRA for Windows release; install from the release each one names.",
      prerelease: true,
      make_latest: "false",
    }),
  );
  console.log(`made the ${FEED_TAG} release`);
  return made;
}

const release = await findRelease(env.PLAN_TAG);
if (release === undefined) throw new Error(`${env.PLAN_TAG} is not in ${RELEASES_REPO}`);
const builds = [];
for (const asset of release.assets.filter((a) => /^windows-build-(x64|arm64)\.json$/.test(a.name))) builds.push(JSON.parse(await download(asset)));
if (builds.length === 0) {
  console.log(`${env.PLAN_TAG} has no windows-build-<arch>.json: nothing for the feed`);
  process.exit(0);
}

let feed = await feedRelease();
const current = feed.assets.find((a) => a.name === `windows-${channel}.json`);
if (current !== undefined) {
  const was = JSON.parse(await download(current));
  if (compare(env.PLAN_VERSION, was.version) < 0) {
    console.log(`the ${channel} feed already names ${was.version}, newer than ${env.PLAN_VERSION}: left as it is`);
    process.exit(0);
  }
}

const files = {};
for (const build of builds) {
  const entry = {};
  for (const kind of ["installer", "msix"]) {
    const file = build.files[kind];
    if (file === undefined) continue;
    if (!release.assets.some((a) => a.name === file.name)) throw new Error(`${env.PLAN_TAG} has no ${file.name}`);
    entry[kind] = { ...file, url: downloadUrl(env.PLAN_TAG, file.name) };
  }
  files[build.arch] = entry;
}
const notes = (release.body ?? "").split("\n").filter((line) => !/^(jaira-commit|declarative-ai-commit):/.test(line)).join("\n").trim();
const document = { version: env.PLAN_VERSION, tag: env.PLAN_TAG, date: release.published_at ?? new Date().toISOString(), notes, files };
await replace(feed, `windows-${channel}.json`, Buffer.from(`${JSON.stringify(document, null, 2)}\n`));
console.log(`windows-${channel}.json: ${env.PLAN_VERSION} (${Object.keys(files).join(", ")})`);

for (const build of builds) {
  const msix = files[build.arch].msix;
  if (msix === undefined) continue;
  feed = await reread(feed);
  const name = `JaiRA-for-Windows-${channel}-${build.arch}.appinstaller`;
  await replace(feed, name, Buffer.from(appInstaller({ arch: build.arch, msixVersion: build.msixVersion, msixUrl: msix.url })));
  console.log(`${name}: ${msix.name}`);
}

feed = await reread(feed);
await replace(feed, "JaiRA-for-Windows.cer", readFileSync(resolve("packages/windows/msix/JaiRA-for-Windows.cer")));
console.log(`the ${FEED_TAG} release is current: https://github.com/${RELEASES_REPO}/releases/tag/${FEED_TAG}`);
