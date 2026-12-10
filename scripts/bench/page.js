/**
 * The benchmark's half that runs IN the window (`window.mjs` evaluates it over a debugger): the same
 * script in the desktop's page (Chromium, the DOM) and in JaiRA for Windows (Hermes, a native tree).
 * It opens conversations by pressing their rows in the Chat list, and reads the timing marks the app
 * leaves (`@mist-weaver-framework/ui`, `src/marks.ts`).
 *
 * Its answer is left on `globalThis.__jairaBench` ("running" until then), which the runner asks for:
 * Hermes's debugger does not wait for a promise.
 *
 * `ARGS` is replaced by the runner: `{ titles: [a, b], rounds }` — the two conversations to go back and
 * forth between, by the start of their titles as the Chat list shows them.
 *
 * The rows are found in React's tree, not on the screen: a text of that title, and the nearest thing
 * around it that is pressed (`onPress`). So nothing depends on a component's name (minified in a
 * production build) or on the DOM.
 */
globalThis.__jairaBench = "running";
(async () => {
  const ARGS = __ARGS__;
  const now = () => performance.now();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(now())));

  /** The current root fibers: from React's devtools hook where there is one, else from the DOM. */
  function roots() {
    const out = [];
    const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (hook && hook.renderers && hook.getFiberRoots) for (const [id] of hook.renderers) for (const root of hook.getFiberRoots(id)) out.push(root.current);
    if (out.length === 0 && typeof document !== "undefined") {
      // No hook (a production page): up from any element React drew to its root.
      for (const el of document.querySelectorAll("body *")) {
        const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
        if (key === undefined) continue;
        let top = el[key];
        while (top.return) top = top.return;
        out.push(top.stateNode.current);
        break;
      }
    }
    return out;
  }

  /** The `onPress` of what is drawn around a text starting with `title`: the innermost one. */
  function pressOf(title) {
    for (const root of roots()) {
      const stack = [root];
      while (stack.length) {
        const top = stack.pop();
        for (let f = top; f; f = f.sibling) {
          const p = f.memoizedProps;
          const text = f.tag === 6 ? p : p && typeof p === "object" && typeof p.children === "string" ? p.children : null;
          if (typeof text === "string" && text.startsWith(title)) {
            for (let up = f.return; up; up = up.return) {
              const q = up.memoizedProps;
              if (q && typeof q.onPress === "function" && q.disabled !== true) return q.onPress;
            }
          }
          if (f.child) stack.push(f.child);
        }
      }
    }
    return null;
  }

  function size() {
    let fibers = 0;
    let hosts = 0;
    for (const root of roots()) {
      const stack = [root];
      while (stack.length) {
        const top = stack.pop();
        for (let f = top; f; f = f.sibling) {
          fibers++;
          if (typeof f.type === "string") hosts++;
          if (f.child) stack.push(f.child);
        }
      }
    }
    return { fibers, hosts };
  }

  /** Open the conversation titled `title`, and time its thread's drawing from the press. */
  async function open(title) {
    const press = pressOf(title);
    if (press === null) return { title, error: "no row with that title" };
    const marks = (globalThis.__jairaMarks = []);
    const before = marks.length;
    await frame();
    // How long the window's JavaScript was busy: every stretch of more than 20 ms in which a 4 ms timer
    // could not run, with when it ended.
    const stalls = [];
    let ticked = now();
    const ticker = setInterval(() => {
      const at = now();
      if (at - ticked > 20) stalls.push([at, at - ticked]);
      ticked = at;
    }, 4);
    const t0 = now();
    press({ nativeEvent: {}, preventDefault() {}, stopPropagation() {} });
    const pressed = now() - t0;
    // Its first blocks, then the drawing climbing to where it opens (`at` down to `from`), then whatever
    // the "Load earlier" mark in view has it draw above: done when the drawing got where it was going and
    // nothing more was marked for a moment. Nothing at all drawn: it was the conversation already open.
    const drawnOf = () => marks.filter((m) => m[0] === "thread:drawn");
    let last = before;
    let quietSince = now();
    let shown = t0;
    const deadline = t0 + 60000;
    while (now() < deadline) {
      await sleep(16);
      if (marks.length !== last) {
        last = marks.length;
        quietSince = now();
        // The frame after a draw: when it was put on the screen, near enough.
        void frame().then((at) => (shown = at));
        continue;
      }
      const drawn = drawnOf();
      const end = drawn[drawn.length - 1];
      if (end === undefined ? now() - t0 > 20000 : end[2].at <= end[2].from && now() - quietSince > 400) break;
    }
    const painted = shown - t0;
    clearInterval(ticker);
    const drawn = drawnOf();
    if (drawn.length === 0) return { title, error: "nothing drawn (already open?)" };
    const end = drawn[drawn.length - 1];
    const opened = drawn.find((m) => m[2].at <= m[2].from);
    return {
      title,
      // The press's own synchronous work; the first blocks drawn; the opening's blocks all drawn; the
      // last thing drawn (pages the mark in view asked for above); the frame after that.
      pressed: Math.round(pressed),
      first: Math.round(drawn[0][1] - t0),
      opened: opened === undefined ? null : Math.round(opened[1] - t0),
      settled: Math.round(end[1] - t0),
      painted: Math.round(painted),
      steps: drawn.length,
      // Of the time to `opened` and to `settled`, how much the JavaScript thread was busy.
      busyOpening: Math.round(stalls.filter((s) => opened !== undefined && s[0] <= opened[1] + 20).reduce((sum, s) => sum + s[1], 0)),
      busy: Math.round(stalls.filter((s) => s[0] <= end[1] + 20).reduce((sum, s) => sum + s[1], 0)),
      longest: Math.round(Math.max(0, ...stalls.map((s) => s[1]))),
      blocks: end[2].blocks - end[2].at,
      of: end[2].blocks,
      marks: ARGS.marks ? marks.map((m) => [m[0], Math.round(m[1] - t0), m[2]]) : undefined,
    };
  }

  const out = { engine: typeof HermesInternal !== "undefined" ? "hermes" : "v8", dev: typeof __DEV__ !== "undefined" ? __DEV__ : null, runs: [] };
  // From the second conversation, so the first opening measured is a real one.
  await open(ARGS.titles[1]);
  await sleep(600);
  for (let round = 0; round < ARGS.rounds; round++) {
    for (const title of ARGS.titles) {
      out.runs.push(await open(title));
      await sleep(600);
    }
  }
  out.size = size();
  delete globalThis.__jairaMarks;
  return JSON.stringify(out);
})().then(
  (answer) => (globalThis.__jairaBench = answer),
  (e) => (globalThis.__jairaBench = JSON.stringify({ error: String((e && e.stack) || e) })),
);
"started";
