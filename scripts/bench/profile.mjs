/**
 * Read a profile Hermes's sampling profiler wrote (JaiRA for Windows: `JairaHost.jsProfile`, with
 * `JAIRA_JS_PROFILE` set when the window started): where its JavaScript's time went.
 *
 *   node scripts/bench/profile.mjs <profile.json> [how many lines] [only under a function of this name]
 *
 * Self time is a function's own; inclusive is with everything it called. A sample at the root alone is
 * the thread idle, and is left out.
 */
import { readFileSync } from "node:fs";

const profile = JSON.parse(readFileSync(process.argv[2], "utf8"));
const top = Number(process.argv[3] ?? 40);
const under = process.argv[4];
const frames = profile.stackFrames;
const label = (frame) => {
  const m = /^(.*)\((?:https?:\/\/[^)]*?|[^)]*?):(\d+):\d+\)$/.exec(frame.name);
  return m ? `${m[1] || "(anonymous)"}:${frame.funcLine ?? m[2]}` : frame.name;
};
const stackOf = (id) => {
  const out = [];
  for (let at = id; at !== undefined; at = frames[at].parent) out.push(label(frames[at]));
  return out;
};
const self = new Map();
const inclusive = new Map();
let busy = 0;
let idle = 0;
const samples = profile.samples;
// Each sample stands for the time to the next one.
const step = samples.length > 1 ? (Number(samples[samples.length - 1].ts) - Number(samples[0].ts)) / (samples.length - 1) / 1000 : 0;
for (const sample of samples) {
  const stack = stackOf(sample.sf);
  if (stack.length <= 1) {
    idle++;
    continue;
  }
  if (under !== undefined && !stack.some((name) => name.startsWith(under))) continue;
  busy++;
  self.set(stack[0], (self.get(stack[0]) ?? 0) + 1);
  for (const name of new Set(stack)) inclusive.set(name, (inclusive.get(name) ?? 0) + 1);
}
const ms = (n) => `${Math.round(n * step)} ms`.padStart(9);
const pct = (n) => `${((100 * n) / busy).toFixed(1)}%`.padStart(6);
console.log(`${samples.length} samples, one every ${step.toFixed(1)} ms: busy ${Math.round(busy * step)} ms${under ? ` under ${under}` : ""}, idle ${Math.round(idle * step)} ms`);
console.log("--- self");
for (const [name, n] of [...self].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${pct(n)} ${ms(n)}  ${name}`);
console.log("--- inclusive");
for (const [name, n] of [...inclusive].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${pct(n)} ${ms(n)}  ${name}`);
