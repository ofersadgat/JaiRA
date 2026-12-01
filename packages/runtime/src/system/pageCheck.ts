/**
 * The page check (decision 0019 §Posted input, the page check): whether a browser JaiRA's harness
 * started took a posted step, asked of the page itself over the DevTools pipe only the harness holds.
 * `control_input` with `emulated: "guarantee"` posts a step to such a browser's page and asks; a step the
 * page did not take, or took in part, stops the call there, saying so. It is not sent again as the real
 * mouse and keyboard: what the page did not see, the browser's own controls may have taken (a bubble drawn
 * over the page, the address bar holding the focus), and sending it again could act twice.
 *
 * Before the step, every tab of the browser that is showing (`visibilityState`) and is in the step's
 * window is armed — on Windows, whose viewport is the size of the window's page part; on macOS, whose
 * window frame is the window's (`screenX`, `outerWidth`… in points, as CoreGraphics gives the window): a recorder in a world of JaiRA's own (the page's
 * scripts cannot see it) notes each trusted mouse, wheel and key event that reaches the page's window.
 * What the recorder cannot see makes the step uncheckable before anything is posted: the point is on a
 * frame of another document (an iframe, an embed), the focus is in one, or no tab matches. After the
 * step, the tabs are asked what they saw until the step shows or the wait runs out.
 */
import { createServer, type Server, type Socket } from "node:net";
import type { JsonValue } from "@declarative-ai/exec";

/** One DevTools command to the browser; `sessionId` for a tab attached to. */
export type DevtoolsSend = (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<JsonValue>;

/**
 * What the input script tells of a step it is about to post, and where it goes — one of two ways:
 * Windows names the window's page part (`size`, and `point` in it, physical pixels); macOS names the
 * window (`frame`, and `point` on the screen, both in points).
 */
export interface CheckStep {
  action: string;
  /** A pointer step: the point in the page part's client area (`size`), or on the screen (`frame`). */
  point?: { x: number; y: number };
  /** Windows: the page part's client size, in physical pixels — the viewport of the tab it shows. */
  size?: { width: number; height: number };
  /** macOS: the window's frame on the screen, in points. */
  frame?: { x: number; y: number; width: number; height: number };
  /** `key`, a click with keys held: which of ctrl, shift, alt (and cmd, `meta`) are held. */
  mods?: { ctrl: boolean; shift: boolean; alt: boolean; meta?: boolean };
  /** double and triple clicks: presses. */
  times?: number;
}

/** What a page's recorder noted: a trusted event. */
export interface SeenEvent {
  t: string;
  b?: number;
  k?: string;
  c?: boolean;
  s?: boolean;
  a?: boolean;
  m?: boolean;
}

export type CheckStatus = { status: "seen" } | { status: "unseen" } | { status: "wrong"; why: string };

/** Each tab's state when armed, and what it says of the step's target. */
interface Armed {
  visible: boolean;
  width: number;
  height: number;
  /** The window's frame on the screen, in points (`screenX`, `screenY`, `outerWidth`, `outerHeight`). */
  sx: number;
  sy: number;
  ow: number;
  oh: number;
  /** The tag at the step's point, or of the focus: a frame of another document cannot be watched. */
  tag: string | null;
}

/** Installed once a world, cleared on each arm. Answers the tab's {@link Armed} state. */
export const RECORDER = `(() => {
  const w = window;
  if (!w.__jairaSeen) {
    w.__jairaSeen = [];
    for (const t of ["mousedown", "mouseup", "mousemove", "wheel", "keydown", "keypress", "keyup", "beforeinput"]) {
      w.addEventListener(t, (e) => {
        if (!e.isTrusted || w.__jairaSeen.length > 500) return;
        w.__jairaSeen.push({ t: e.type, b: e.button, k: e.key, c: e.ctrlKey, s: e.shiftKey, a: e.altKey, m: e.metaKey });
      }, { capture: true, passive: true });
    }
  }
  w.__jairaSeen.length = 0;
  const point = __POINT__;
  const onScreen = __ON_SCREEN__;
  const r = window.devicePixelRatio || 1;
  let at = document.activeElement;
  if (point && !onScreen) at = document.elementFromPoint(point.x / r, point.y / r);
  else if (point) {
    // A point on the screen: the page sits at the bottom of its window, the browser's own controls above it.
    const zoom = outerWidth / innerWidth || 1;
    const x = (point.x - screenX) / zoom;
    const y = (point.y - screenY - (outerHeight - innerHeight * zoom)) / zoom;
    at = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
  }
  return { visible: document.visibilityState === "visible", width: Math.round(innerWidth * r), height: Math.round(innerHeight * r), sx: screenX, sy: screenY, ow: outerWidth, oh: outerHeight, tag: at ? at.tagName : null };
})()`;

const TAKE = "(() => { const s = window.__jairaSeen || []; return s.splice(0, s.length); })()";

/** A frame of another document: what happens in it is not seen by the page's window. */
const FRAMES = new Set(["IFRAME", "FRAME", "EMBED", "OBJECT", "PORTAL", "FENCEDFRAME"]);
const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph"]);

/** Whether what a page saw is the step: all of it, part of it (`wrong`), or none (`unseen`). */
export function judge(step: CheckStep, seen: readonly SeenEvent[]): CheckStatus {
  const button = { left_click: 0, double_click: 0, triple_click: 0, left_mouse_down: 0, left_mouse_up: 0, left_click_drag: 0, right_click: 2, middle_click: 1 }[step.action];
  const held = (e: SeenEvent): string | undefined => {
    if (step.mods === undefined) return undefined;
    const had = { ctrl: e.c, shift: e.s, alt: e.a, meta: e.m };
    const missing = (["ctrl", "shift", "alt", "meta"] as const).filter((m) => step.mods![m] === true && had[m] !== true);
    return missing.length > 0 ? `the page took it without ${missing.map((m) => (m === "meta" ? "cmd" : m)).join(" and ")} held` : undefined;
  };
  switch (step.action) {
    case "mouse_move":
      return seen.some((e) => e.t === "mousemove") ? { status: "seen" } : { status: "unseen" };
    case "scroll":
      return seen.some((e) => e.t === "wheel") ? { status: "seen" } : { status: "unseen" };
    case "left_mouse_up":
      return seen.some((e) => e.t === "mouseup" && e.b === 0) ? { status: "seen" } : { status: "unseen" };
    case "left_mouse_down":
      return seen.some((e) => e.t === "mousedown" && e.b === 0) ? { status: "seen" } : { status: "unseen" };
    case "left_click_drag": {
      const down = seen.some((e) => e.t === "mousedown" && e.b === 0);
      const up = seen.some((e) => e.t === "mouseup" && e.b === 0);
      if (down && up) return { status: "seen" };
      return down || up ? { status: "wrong", why: `the page took the drag's ${down ? "press but not its release" : "release but not its press"}` } : { status: "unseen" };
    }
    case "left_click":
    case "right_click":
    case "middle_click":
    case "double_click":
    case "triple_click": {
      const presses = seen.filter((e) => e.t === "mousedown" && e.b === button);
      const times = step.times ?? 1;
      if (presses.length === 0) return { status: "unseen" };
      const wrongHeld = held(presses[0]!);
      if (wrongHeld !== undefined) return { status: "wrong", why: wrongHeld };
      return presses.length >= times ? { status: "seen" } : { status: "wrong", why: `the page took ${presses.length} of ${times} presses` };
    }
    case "key": {
      const downs = seen.filter((e) => e.t === "keydown");
      if (downs.length === 0) return { status: "unseen" };
      const main = downs.find((e) => !MODIFIER_KEYS.has(e.k ?? "")) ?? downs[0]!;
      const wrongHeld = held(main);
      return wrongHeld !== undefined ? { status: "wrong", why: wrongHeld } : { status: "seen" };
    }
    case "type":
      return seen.some((e) => e.t === "keypress" || e.t === "keydown" || e.t === "beforeinput") ? { status: "seen" } : { status: "unseen" };
    default:
      return { status: "unseen" };
  }
}

/** The page check for one browser, for one `control_input` call: tabs attached to on first use, let go at `close`. */
export class PageCheck {
  private readonly sessions = new Map<string, string>();
  private readonly worlds = new Map<string, number>();
  private armed: string[] = [];
  private step: CheckStep | undefined;

  constructor(
    private readonly send: DevtoolsSend,
    private readonly options: { waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ) {}

  /** Arm the tabs the step can reach: true when it can be checked, false when it cannot (nothing is armed then). */
  async arm(step: CheckStep): Promise<boolean> {
    this.armed = [];
    this.step = undefined;
    const { targetInfos } = (await this.send("Target.getTargets")) as unknown as { targetInfos: { targetId: string; type: string }[] };
    const pages = targetInfos.filter((t) => t.type === "page");
    const expression = RECORDER.replace("__POINT__", step.point !== undefined ? JSON.stringify(step.point) : "null").replace("__ON_SCREEN__", step.frame !== undefined ? "true" : "false");
    const states = await Promise.all(
      pages.map(async (page) => {
        try {
          return { id: page.targetId, state: (await this.evaluate(page.targetId, expression)) as unknown as Armed };
        } catch {
          return { id: page.targetId, state: undefined };
        }
      }),
    );
    // The tab the window shows: showing, and its viewport that page part's size (a pixel off for rounding),
    // or its window frame that window's (a few points off, for a frame drawn a little inside).
    const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;
    const inWindow = (a: Armed): boolean =>
      step.frame !== undefined
        ? near(a.sx, step.frame.x, 4) && near(a.sy, step.frame.y, 4) && near(a.ow, step.frame.width, 4) && near(a.oh, step.frame.height, 4)
        : step.size !== undefined && near(a.width, step.size.width, 2) && near(a.height, step.size.height, 2);
    const matching = states.filter((s) => s.state !== undefined && s.state.visible && inWindow(s.state));
    if (matching.length === 0) return false;
    if (matching.some((s) => s.state!.tag === null ? step.point !== undefined : FRAMES.has(s.state!.tag.toUpperCase()))) return false;
    this.armed = matching.map((s) => s.id);
    this.step = step;
    return true;
  }

  /** After the step: what the armed tabs saw, waited for until it shows or the wait runs out. */
  async check(): Promise<CheckStatus> {
    const step = this.step;
    if (step === undefined) return { status: "unseen" };
    const waitMs = this.options.waitMs ?? 800;
    const pollMs = this.options.pollMs ?? 50;
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const seen = new Map<string, SeenEvent[]>(this.armed.map((id) => [id, []]));
    let verdict: CheckStatus = { status: "unseen" };
    for (let waited = 0; ; waited += pollMs) {
      for (const id of this.armed) {
        try {
          seen.get(id)!.push(...((await this.evaluate(id, TAKE)) as unknown as SeenEvent[]));
        } catch {
          // A tab that went away saw nothing more.
        }
      }
      // The step went to one of the armed tabs: what that one saw is the verdict, the most of it wins.
      const verdicts = [...seen.values()].map((events) => judge(step, events));
      verdict = verdicts.find((v) => v.status === "seen") ?? verdicts.find((v) => v.status === "wrong") ?? { status: "unseen" };
      if (verdict.status === "seen" || waited >= waitMs) break;
      await sleep(pollMs);
    }
    this.step = undefined;
    return verdict;
  }

  /** Let go of the tabs attached to. */
  async close(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((sessionId) => this.send("Target.detachFromTarget", { sessionId }).catch(() => undefined)));
    this.sessions.clear();
    this.worlds.clear();
  }

  /** An expression in the tab's world of JaiRA's own, made on first use and again after the page has moved on. */
  private async evaluate(targetId: string, expression: string): Promise<JsonValue> {
    for (let attempt = 0; ; attempt++) {
      const sessionId = await this.session(targetId);
      let contextId = this.worlds.get(targetId);
      if (contextId === undefined) {
        const tree = (await this.send("Page.getFrameTree", {}, sessionId)) as unknown as { frameTree: { frame: { id: string } } };
        const world = (await this.send("Page.createIsolatedWorld", { frameId: tree.frameTree.frame.id, worldName: "jaira-check" }, sessionId)) as unknown as { executionContextId: number };
        contextId = world.executionContextId;
        this.worlds.set(targetId, contextId);
      }
      try {
        const answer = (await this.send("Runtime.evaluate", { expression, contextId, returnByValue: true }, sessionId)) as unknown as {
          result?: { value?: JsonValue };
          exceptionDetails?: { text?: string };
        };
        if (answer.exceptionDetails !== undefined) throw new Error(answer.exceptionDetails.text ?? "the page check's script failed");
        return answer.result?.value ?? null;
      } catch (e) {
        // The page moved on and its world with it: once more in a new one.
        this.worlds.delete(targetId);
        if (attempt >= 1) throw e;
      }
    }
  }

  private async session(targetId: string): Promise<string> {
    const known = this.sessions.get(targetId);
    if (known !== undefined) return known;
    const { sessionId } = (await this.send("Target.attachToTarget", { targetId, flatten: true })) as unknown as { sessionId: string };
    this.sessions.set(targetId, sessionId);
    return sessionId;
  }
}

/** The pipe's path for a name: a Windows named pipe, or a socket file elsewhere. */
export function pipePath(name: string, tmp: string): string {
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `${tmp}/${name}.sock`;
}

/**
 * The page check, served to one input script for one call: a line of JSON a request — `{op: "arm", pid,
 * step}` answers `{status: "armed" | "uncheckable"}`, `{op: "check", pid}` a {@link CheckStatus} — over
 * a pipe only that call knows the name of. `checkFor` gives the check for a browser's pid, or none.
 */
export async function serveChecks(path: string, checkFor: (pid: number) => PageCheck | undefined): Promise<{ close: () => Promise<void> }> {
  const used = new Set<PageCheck>();
  const sockets = new Set<Socket>();
  const answer = async (request: { op?: string; pid?: number; step?: CheckStep }): Promise<unknown> => {
    const check = typeof request.pid === "number" ? checkFor(request.pid) : undefined;
    if (check === undefined) return { status: "uncheckable" };
    used.add(check);
    if (request.op === "arm" && request.step !== undefined) return { status: (await check.arm(request.step)) ? "armed" : "uncheckable" };
    if (request.op === "check") return check.check();
    return { status: "uncheckable" };
  };
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let buffer = "";
    let queue = Promise.resolve();
    socket.setEncoding("utf8");
    socket.on("error", () => undefined);
    socket.on("data", (text: string) => {
      buffer += text;
      let at: number;
      while ((at = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line.length === 0) continue;
        queue = queue.then(async () => {
          let reply: unknown;
          try {
            reply = await answer(JSON.parse(line) as Parameters<typeof answer>[0]);
          } catch {
            // A check that fails cannot say the page took the step: what a script that asked does then is its own rule.
            reply = { status: "uncheckable" };
          }
          if (!socket.destroyed) socket.write(`${JSON.stringify(reply)}\n`);
        });
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => resolve());
  });
  server.unref();
  return {
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all([...used].map((check) => check.close()));
    },
  };
}
