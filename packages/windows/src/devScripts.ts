import { host, log } from "./host";

/**
 * Development (a bundle Metro serves, `index.js`): a script left at `%TEMP%\jaira-windows-run.js` is run
 * in the window, and what it leaves on `globalThis.__jairaBench` is written beside it
 * (`jaira-windows-run.out`). How the window is measured with its debugger off
 * (`scripts/bench/window.mjs --native-file`), so the debugger's own cost is out of the measure.
 *
 * The script's first line is `// <when it was written, ms>`: one written before this window started, or
 * already run, is left alone. Never in a bundle loaded from a file (a release).
 */
export function watchDevScripts(): void {
  const dir = host.env("TEMP");
  const started = Date.now();
  let ran = "";
  const globals = globalThis as { __jairaBench?: unknown; __jairaHost?: unknown };
  // What a script reaches the native module by: its profiler (`jsProfile`), its files.
  globals.__jairaHost = host;
  setInterval(() => {
    void host.readTextFile(`${dir}\\jaira-windows-run.js`).then((text) => {
      if (text === null || text === "") return;
      const id = text.slice(0, Math.max(0, text.indexOf("\n"))).trim();
      const written = Number(/^\/\/ (\d+)$/.exec(id)?.[1]);
      if (id === ran || !(written >= started)) return;
      ran = id;
      log(`running ${dir}\\jaira-windows-run.js (${id})`);
      globals.__jairaBench = "running";
      try {
        // Indirect: in the global scope, as a debugger's evaluation is.
        (0, eval)(text);
      } catch (e) {
        globals.__jairaBench = JSON.stringify({ error: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e) });
      }
      const wait = setInterval(() => {
        if (globals.__jairaBench === "running") return;
        clearInterval(wait);
        void host.writeTextFile(`${dir}\\jaira-windows-run.out`, `${id}\n${String(globals.__jairaBench)}`);
      }, 250);
    });
  }, 1000);
}
