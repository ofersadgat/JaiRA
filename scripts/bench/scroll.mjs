/**
 * Scroll a JaiRA for Windows window with the wheel and say what its pixels did — the page jumping, stalling
 * or going backward as a conversation draws its earlier blocks (2026-12-02):
 *
 *   node scripts/bench/scroll.mjs <pid of JaiRA.exe> [notches] [ms between them] [--series]
 *
 * Nothing on the screen is touched: the wheel is posted to the window's own input window
 * (`InputSiteWindowClass`; posted mouse MOVES are not heard there, so hover cannot be driven this way), and
 * the pixels are the window's own (`PrintWindow`, `capture.ps1`), matched row by row between frames.
 * Scrolling up moves the content down: a step back up, or one far longer than its neighbours, is a jump.
 * Not the positions React Native reports (`measureInWindow`): those are wrong for a frame or two after
 * content is put in above, whatever the screen shows.
 *
 * A conversation of evenly spaced rows fools the matching: a frame can fit as well one row period away,
 * and is then reported as a step of about that period (seen: -594, -624, -629 px over rows 633 px apart,
 * while the scroll view's own events showed every load growing the offset and the content alike). Before
 * believing a jump there, read the scroll view's events, or use a conversation whose rows differ.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const [pid, notches = "60", gap = "30"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [hwnd, input] = execFileSync("powershell.exe", ["-NoProfile", "-File", join(here, "handles.ps1"), "-ProcId", pid], { encoding: "utf8" }).trim().split(" ");
const frames = Math.ceil((Number(notches) * Number(gap) + 3000) / 31);
const out = execFileSync("powershell.exe", ["-NoProfile", "-File", join(here, "capture.ps1"), "-Hwnd", hwnd, "-InputHwnd", input, "-Frames", String(frames), "-Notches", notches, "-GapMs", gap], { encoding: "utf8", maxBuffer: 1 << 26 });
const rows = out.trim().split(/\r?\n/).map((l) => l.trim().split(" ").map(Number)).filter((r) => r.length === 4);
// [ms, shift, cost at that shift, cost at no shift]: a frame "moved" when no-shift fits clearly worse.
const moved = rows.filter((r) => r[1] !== 0);
const total = rows.reduce((a, r) => a + r[1], 0);
const steps = moved.map((r) => Math.abs(r[1])).sort((a, b) => a - b);
const typical = steps.length ? steps[Math.floor(steps.length / 2)] : 0;
// Scrolling up moves the content down (positive). Back up, or far further than its neighbours, is a jump.
const jumps = rows.filter((r) => r[1] < -3 || Math.abs(r[1]) > Math.max(90, typical * 3.5));
// A frame that fits no shift well is one the content changed in, not moved.
const unmatched = rows.filter((r) => r[2] > 2500);
const gaps = []; for (let i = 1; i < rows.length; i++) if (rows[i][0] - rows[i - 1][0] > 60) gaps.push(`${rows[i][0]}:${rows[i][0] - rows[i - 1][0]}`);
console.log(`${rows.length} frames over ${rows[rows.length - 1][0]} ms (${Math.round(rows[rows.length - 1][0] / rows.length)} ms each); moved in ${moved.length}, ${total} px in all; typical step ${typical} px`);
console.log(`backward or oversized steps (${jumps.length}): ${jumps.map((r) => `${r[0]}ms ${r[1] > 0 ? "+" : ""}${r[1]}px`).join("  ")}`);
console.log(`frames matching no shift (${unmatched.length}): ${unmatched.slice(0, 30).map((r) => `${r[0]}ms(${r[1]},${r[2]})`).join(" ")}`);
console.log(`capture gaps over 60 ms: ${gaps.join(" ") || "none"}`);
if (process.argv.includes("--series")) console.log(rows.filter((r) => r[1] !== 0 || r[2] > 1500).map((r) => `${r[0]}:${r[1]}(${r[2]}/${r[3]})`).join(" "));
