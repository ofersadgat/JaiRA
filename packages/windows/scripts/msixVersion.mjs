/** What JaiRA for Windows' MSIX is numbered, from its release version (decision 0034 §3). */
const NIGHTLY = /^(\d+)\.(\d+)\.(\d+)-nightly\.(\d{4})(\d{2})(\d{2})\.(\d+)$/;
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * The MSIX's four numbers, which Windows orders: a stable `X.Y.Z` is `X.Y.Z.65535`, after every nightly
 * of it; a nightly `X.Y.Z-nightly.YYYYMMDD.N` is `X.Y.Z.<days since 2026-01-01 × 16 + N>`, so later
 * nightlies order after earlier ones (until 2037, when this has to change).
 */
export function msixVersion(v) {
  const stable = STABLE.exec(v);
  if (stable !== null) return `${stable[1]}.${stable[2]}.${stable[3]}.65535`;
  const nightly = NIGHTLY.exec(v);
  if (nightly === null) throw new Error(`not a release version: ${v}`);
  const days = Math.round((Date.UTC(Number(nightly[4]), Number(nightly[5]) - 1, Number(nightly[6])) - Date.UTC(2026, 0, 1)) / 86_400_000);
  const revision = days * 16 + Math.min(Number(nightly[7]), 15);
  if (days < 0 || revision > 65534) throw new Error(`no MSIX revision for ${v}`);
  return `${nightly[1]}.${nightly[2]}.${nightly[3]}.${revision}`;
}
