/**
 * What JaiRA for Mac's update feed says of one release (`macos-<channel>.json`, which
 * `packages/macos/src/updates.ts` reads): the version, its tag, notes and date, and each architecture's
 * archive and disk image (name, address, size, SHA-512) as that architecture's build wrote them
 * (`macos-build-<arch>.json`, `packages/macos/scripts/dist.mjs`). The archive is what the app installs
 * from; the disk image is named for a person.
 *
 * A file a build names and the release does not hold is a release half published: said, not left out.
 */
export function feedDocument({ version, tag, date, notes, builds, has, urlOf }) {
  const files = {};
  for (const build of builds) {
    const entry = {};
    for (const kind of ["zip", "dmg"]) {
      const file = build.files?.[kind];
      if (file === undefined) continue;
      if (!has(file.name)) throw new Error(`${tag} has no ${file.name}`);
      entry[kind] = { name: file.name, size: file.size, sha512: file.sha512, url: urlOf(file.name) };
    }
    files[build.arch] = entry;
  }
  return { version, tag, date, notes, files };
}

/** A release's notes as the feed carries them: without the lines that name commits for the release scripts. */
export const feedNotes = (body) =>
  (body ?? "")
    .split("\n")
    .filter((line) => !/^(jaira-commit|declarative-ai-commit):/.test(line))
    .join("\n")
    .trim();
