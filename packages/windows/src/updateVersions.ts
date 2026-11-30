import type { UpdateChannel } from "@jaira/shared/browser";

/** The release versions JaiRA for Windows' updater compares (`updates.ts`), as the release scripts name them. */
const NIGHTLY = /^(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})\.(\d+)$/;
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

export function channelOf(version: string): UpdateChannel {
  return NIGHTLY.test(version) ? "nightly" : "stable";
}

/** Orders two versions as the release scripts do: a stable `X.Y.Z` after every `X.Y.Z-nightly.…`. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => {
    const n = NIGHTLY.exec(v);
    if (n !== null) return [Number(n[1]), Number(n[2]), Number(n[3]), 0, Number(n[4]), Number(n[5])];
    const s = STABLE.exec(v);
    if (s !== null) return [Number(s[1]), Number(s[2]), Number(s[3]), 1, 0, 0];
    return [0, 0, 0, 0, 0, 0];
  };
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}
