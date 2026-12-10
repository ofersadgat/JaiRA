/**
 * Time a window of JaiRA opening conversations, from outside it — the same measure for the desktop's
 * window (Electron) and JaiRA for Windows (react-native-windows), so the two can be compared:
 *
 *   node scripts/bench/window.mjs --electron 9333 "Title A" "Title B"     # an Electron started with --remote-debugging-port=9333
 *   node scripts/bench/window.mjs --native "Title A" "Title B"            # JaiRA for Windows served by Metro (8081), over its debugger
 *   node scripts/bench/window.mjs --native-file "Title A" "Title B"       # the same with its debugger off: through a file it watches (`packages/windows/src/devScripts.ts`)
 *   … --rounds 5                                                          # back and forth this many times (default 4)
 *
 * The window must be on the Chat room with both conversations in its list. For each opening it prints,
 * in milliseconds from the press: `first` (the thread's first blocks drawn), `opened` (the blocks a
 * conversation opens on all drawn), `settled` (the last thing drawn, with the pages its "Load earlier"
 * mark in view asked for), `painted` (the frame after that), and the process's memory and CPU
 * over the run. `page.js` is the half that runs in the window; the marks it reads are the app's own
 * (`@mist-weaver-framework/ui`, `src/marks.ts`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const WebSocket = createRequire(join(here, "..", "..", "packages", "windows", "package.json"))("ws");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const value = argv[i + 1];
  argv.splice(i, 2);
  return value;
};
const electron = flag("--electron");
const rounds = Number(flag("--rounds") ?? 4);
const byFile = argv.includes("--native-file");
if (byFile) argv.splice(argv.indexOf("--native-file"), 1);
const native = byFile || argv.includes("--native");
if (argv.includes("--native")) argv.splice(argv.indexOf("--native"), 1);
const json = argv.includes("--json");
if (json) argv.splice(argv.indexOf("--json"), 1);
const titles = argv;
if ((electron === undefined) === !native || titles.length !== 2) {
  console.error('usage: window.mjs (--electron <port> | --native | --native-file) [--rounds n] [--json] "Title A" "Title B"');
  process.exit(2);
}

/** Evaluate in the window: over its debugger, or `undefined` where there is none to ask (`--native-file`). */
let call;
if (!byFile) {
  const list = await (await fetch(native ? "http://localhost:8081/json/list" : `http://127.0.0.1:${electron}/json/list`)).json();
  const target = native ? list.find((t) => /index.windows|JaiRA/.test(`${t.title} ${t.description}`)) : list.find((t) => t.type === "page" && !t.url.startsWith("devtools://"));
  if (target === undefined) throw new Error("no window to measure answers the debugger");
  const ws = new WebSocket(target.webSocketDebuggerUrl, native ? { headers: { Origin: "http://localhost:8081" } } : {});
  let next = 0;
  const pending = new Map();
  call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++next;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.on("message", (data) => {
    const message = JSON.parse(String(data));
    const waiting = pending.get(message.id);
    if (waiting !== undefined) {
      pending.delete(message.id);
      waiting(message);
    }
  });
  await new Promise((resolve) => ws.on("open", resolve));
}

/** The window's processes: private memory (MB) and CPU seconds so far. */
function processes() {
  const filter = native
    ? "Get-Process JaiRA -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*packages?windows?windows*Dev?JaiRA.exe' }"
    : `$ids = (Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -match 'remote-debugging-port=${electron}' -or (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.ParentProcessId)").CommandLine -match 'remote-debugging-port=${electron}' }).ProcessId; Get-Process -Id $ids`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", `${filter} | ForEach-Object { "$($_.PrivateMemorySize64) $($_.CPU)" }`], { encoding: "utf8" });
  let memory = 0;
  let cpu = 0;
  for (const line of out.trim().split(/\r?\n/)) {
    const [bytes, seconds] = line.trim().split(" ").map(Number);
    if (Number.isFinite(bytes)) memory += bytes;
    if (Number.isFinite(seconds)) cpu += seconds;
  }
  return { memory: Math.round(memory / 1048576), cpu };
}

const before = processes();
const started = Date.now();
const expression = readFileSync(join(here, "page.js"), "utf8").replace("__ARGS__", JSON.stringify({ titles, rounds, marks: json }));
let value = "running";
if (byFile) {
  // Left where the window looks for scripts, under a line saying when; its answer comes back beside it.
  const id = `// ${Date.now()}`;
  const out = join(tmpdir(), "jaira-windows-run.out");
  writeFileSync(join(tmpdir(), "jaira-windows-run.js"), `${id}
${expression}`);
  const deadline = Date.now() + 15 * 60_000;
  while (value === "running" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (!existsSync(out)) continue;
    const text = readFileSync(out, "utf8");
    if (text.startsWith(`${id}
`)) value = text.slice(id.length + 1);
  }
  if (value === "running") {
    console.error("the window never answered: is it served by Metro, and newer than the script watcher?");
    process.exit(1);
  }
} else {
  const begun = await call("Runtime.evaluate", { expression, returnByValue: true });
  if (begun.result?.result?.value !== "started") {
    console.error(JSON.stringify(begun).slice(0, 2000));
    process.exit(1);
  }
  while (value === "running") {
    await new Promise((resolve) => setTimeout(resolve, 500));
    value = (await call("Runtime.evaluate", { expression: "globalThis.__jairaBench", returnByValue: true })).result?.result?.value;
  }
  if (typeof value !== "string") {
    console.error("the window lost the benchmark (reloaded?)");
    process.exit(1);
  }
}
const result = JSON.parse(value);
const after = processes();
result.memory = after.memory;
result.cpu = Math.round((after.cpu - before.cpu) * 10) / 10;
result.seconds = Math.round((Date.now() - started) / 100) / 10;

const median = (numbers) => {
  const sorted = numbers.filter((n) => typeof n === "number").sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
};
result.summary = titles.map((title) => {
  // The first opening reads the conversation from the engine; the rest have it in hand.
  const runs = result.runs.filter((run) => run.title === title);
  const warm = runs.slice(1);
  return { title, cold: runs[0], first: median(warm.map((r) => r.first)), opened: median(warm.map((r) => r.opened)), settled: median(warm.map((r) => r.settled)), painted: median(warm.map((r) => r.painted)), busyOpening: median(warm.map((r) => r.busyOpening)), busy: median(warm.map((r) => r.busy)), longest: median(warm.map((r) => r.longest)), blocks: median(warm.map((r) => r.blocks)), of: runs[0]?.of };
});
if (json) console.log(JSON.stringify(result));
else {
  console.log(`${native ? "JaiRA for Windows" : "Electron"} (${result.engine}${result.dev === null ? "" : result.dev ? ", development JS" : ", production JS"}): ${result.size.fibers} components, ${result.size.hosts} views; ${result.memory} MB; ${result.cpu} s of CPU in ${result.seconds} s`);
  for (const s of result.summary) {
    const cold = s.cold ?? {};
    console.log(`  ${s.title.slice(0, 40).padEnd(40)} ${String(s.blocks)}/${String(s.of)} blocks  first ${s.first} ms  opened ${s.opened} ms  settled ${s.settled} ms  painted ${s.painted} ms  JS busy ${s.busyOpening}/${s.busy} ms, longest ${s.longest}   (first time: first ${cold.first}, opened ${cold.opened}, settled ${cold.settled}${cold.error ? `, ${cold.error}` : ""})`);
  }
}
process.exit(0);
