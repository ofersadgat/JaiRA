/**
 * JaiRA for Mac's update feed (decision 0034 §4–§5, as JaiRA for Windows': windowsFeed.mjs), brought up
 * to the release just published:
 *
 *   RELEASE_LINE=macos node scripts/release/macosFeed.mjs      in JaiRA's checkout (CI: the staged copy)
 *
 * The feed is one release of its own, tagged `macos-feed`, whose files are replaced each time and whose
 * download addresses never change, so the app reads it with no API and no rate limit:
 *
 * - `macos-<channel>.json`: the version, its tag, notes and date, and each architecture's archive and
 *   disk image (name, address, size, SHA-512) — what `packages/macos/src/updates.ts` reads
 *   (`macosFeedDocument.mjs`).
 *
 * What the release holds of each architecture comes from its `macos-build-<arch>.json` files
 * (`packages/macos/scripts/dist.mjs`), so architectures built by different runs are all named. The feed
 * moves only forward: a release older than the channel's feed (one being filled in later) leaves it.
 *
 * Environment: RELEASES_REPO, GH_TOKEN, PLAN_TAG, PLAN_VERSION, PLAN_PRERELEASE. Node 22; the framework's
 * release package.
 */
import { configure, releasesRepo } from "@mist-weaver-framework/release/config";
import config from "./release.config.mjs";
import { api, download, findRelease, replace } from "@mist-weaver-framework/release/github";
import { NIGHTLY, STABLE } from "@mist-weaver-framework/release/versions";
import { feedDocument, feedNotes } from "./macosFeedDocument.mjs";

configure(config);
const RELEASES_REPO = releasesRepo();

const env = process.env;
for (const name of ["GH_TOKEN", "PLAN_TAG", "PLAN_VERSION", "PLAN_PRERELEASE"]) {
  if (!env[name]) throw new Error(`${name} is not set`);
}
if (env.RELEASE_LINE !== "macos") throw new Error("macosFeed.mjs is for RELEASE_LINE=macos");

const FEED_TAG = "macos-feed";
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

/** The feed release, made the first time: never latest, and a prerelease no electron-updater reads as a version. */
async function feedRelease() {
  const found = await findRelease(FEED_TAG);
  if (found !== undefined) return found;
  const made = await api(
    "POST",
    `/repos/${RELEASES_REPO}/releases`,
    JSON.stringify({
      tag_name: FEED_TAG,
      name: "JaiRA for Mac: update feed",
      body: "Where JaiRA for Mac looks for its updates (decision 0034). Its files are replaced at every JaiRA for Mac release; install from the release each one names.",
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
for (const asset of release.assets.filter((a) => /^macos-build-(x64|arm64)\.json$/.test(a.name))) builds.push(JSON.parse(await download(asset)));
if (builds.length === 0) {
  console.log(`${env.PLAN_TAG} has no macos-build-<arch>.json: nothing for the feed`);
  process.exit(0);
}

const feed = await feedRelease();
const current = feed.assets.find((a) => a.name === `macos-${channel}.json`);
if (current !== undefined) {
  const was = JSON.parse(await download(current));
  if (compare(env.PLAN_VERSION, was.version) < 0) {
    console.log(`the ${channel} feed already names ${was.version}, newer than ${env.PLAN_VERSION}: left as it is`);
    process.exit(0);
  }
}

const document = feedDocument({
  version: env.PLAN_VERSION,
  tag: env.PLAN_TAG,
  date: release.published_at ?? new Date().toISOString(),
  notes: feedNotes(release.body),
  builds,
  has: (name) => release.assets.some((a) => a.name === name),
  urlOf: (name) => downloadUrl(env.PLAN_TAG, name),
});
await replace(feed, `macos-${channel}.json`, Buffer.from(`${JSON.stringify(document, null, 2)}\n`));
console.log(`macos-${channel}.json: ${env.PLAN_VERSION} (${Object.keys(document.files).join(", ")})`);
