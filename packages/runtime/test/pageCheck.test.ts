/**
 * The page check (decision 0019 §Posted input, the page check), against a browser stood in for by what it
 * answers over DevTools: which tab a posted step reaches, what makes a step uncheckable before anything is
 * posted, what the page saw after, and the pipe the input script asks it over.
 */
import { randomUUID } from "node:crypto";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { judge, PageCheck, pipePath, RECORDER, serveChecks, type CheckStep, type DevtoolsSend, type SeenEvent } from "../src/system/pageCheck";

interface Tab {
  visible: boolean;
  width: number;
  height: number;
  tag: string | null;
  /** The window on the screen, in points (macOS). */
  frame?: { sx: number; sy: number; ow: number; oh: number };
  /** What the page sees once the step is posted, after `delayPolls` asks. */
  seen?: SeenEvent[];
  delayPolls?: number;
  /** The world goes away once (the page moved on). */
  navigates?: boolean;
}

function browser(tabs: Record<string, Tab>) {
  const calls: string[] = [];
  const worlds = new Map<string, number>();
  let nextWorld = 1;
  const answer = async (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> => {
    calls.push(method);
    const id = sessionId?.slice(2);
    switch (method) {
      case "Target.getTargets":
        return { targetInfos: [...Object.keys(tabs).map((targetId) => ({ targetId, type: "page" })), { targetId: "sw", type: "service_worker" }] };
      case "Target.attachToTarget":
        return { sessionId: `s-${params["targetId"] as string}` };
      case "Target.detachFromTarget":
        return {};
      case "Page.getFrameTree":
        return { frameTree: { frame: { id: `f-${id}` } } };
      case "Page.createIsolatedWorld": {
        const world = nextWorld++;
        worlds.set(id!, world);
        return { executionContextId: world };
      }
      case "Runtime.evaluate": {
        const tab = tabs[id!]!;
        if (params["contextId"] !== worlds.get(id!)) throw new Error("Cannot find context with specified id");
        if (tab.navigates === true) {
          tab.navigates = false;
          worlds.delete(id!);
          throw new Error("Cannot find context with specified id");
        }
        const expression = params["expression"] as string;
        if (expression.includes("__jairaSeen.length = 0")) return { result: { value: { visible: tab.visible, width: tab.width, height: tab.height, tag: tab.tag, ...(tab.frame ?? { sx: 0, sy: 0, ow: 0, oh: 0 }) } } };
        if ((tab.delayPolls ?? 0) > 0) {
          tab.delayPolls!--;
          return { result: { value: [] } };
        }
        const seen = tab.seen ?? [];
        tab.seen = [];
        return { result: { value: seen } };
      }
    }
    throw new Error(`no ${method}`);
  };
  const send = answer as DevtoolsSend;
  return { send, calls };
}

const click: CheckStep = { action: "left_click", point: { x: 100, y: 80 }, size: { width: 1200, height: 800 } };
const noSleep = { sleep: async () => undefined, waitMs: 200, pollMs: 50 };

describe("what a page saw, judged against the step", () => {
  const down = (b = 0, held: Partial<SeenEvent> = {}): SeenEvent => ({ t: "mousedown", b, ...held });
  it("a click is its presses, with what was held", () => {
    expect(judge(click, [down(), { t: "mouseup", b: 0 }])).toEqual({ status: "seen" });
    expect(judge(click, [])).toEqual({ status: "unseen" });
    expect(judge({ ...click, action: "right_click" }, [down(0)])).toEqual({ status: "unseen" });
    expect(judge({ ...click, action: "right_click" }, [down(2)])).toEqual({ status: "seen" });
    expect(judge({ ...click, action: "double_click", times: 2 }, [down()])).toEqual({ status: "wrong", why: "the page took 1 of 2 presses" });
    expect(judge({ ...click, mods: { ctrl: true, shift: false, alt: false } }, [down(0, { c: false })])).toEqual({ status: "wrong", why: "the page took it without ctrl held" });
    expect(judge({ ...click, mods: { ctrl: true, shift: false, alt: false } }, [down(0, { c: true })])).toEqual({ status: "seen" });
  });
  it("a key is its key going down, with what was held; typing any key or character", () => {
    const key: CheckStep = { action: "key", size: click.size, mods: { ctrl: true, shift: false, alt: false } };
    expect(judge(key, [{ t: "keydown", k: "Control", c: true }, { t: "keydown", k: "a", c: true }])).toEqual({ status: "seen" });
    expect(judge(key, [{ t: "keydown", k: "a", c: false }])).toEqual({ status: "wrong", why: "the page took it without ctrl held" });
    expect(judge({ action: "key", frame: { x: 0, y: 0, width: 1, height: 1 }, mods: { ctrl: false, shift: false, alt: false, meta: true } }, [{ t: "keydown", k: "a", m: false }])).toEqual({ status: "wrong", why: "the page took it without cmd held" });
    expect(judge({ action: "type", size: click.size }, [{ t: "keypress", k: "h" }])).toEqual({ status: "seen" });
    expect(judge({ action: "type", size: click.size }, [{ t: "mousemove" }])).toEqual({ status: "unseen" });
  });
  it("a drag is its press and its release", () => {
    const drag: CheckStep = { action: "left_click_drag", point: { x: 1, y: 1 }, size: click.size };
    expect(judge(drag, [down(), { t: "mousemove" }, { t: "mouseup", b: 0 }])).toEqual({ status: "seen" });
    expect(judge(drag, [down()])).toEqual({ status: "wrong", why: "the page took the drag's press but not its release" });
  });
});

describe("the page check", () => {
  it("arms the tab showing in a window part of that size, and says the page took the step once it shows", async () => {
    const b = browser({
      shown: { visible: true, width: 1200, height: 800, tag: "BUTTON", seen: [{ t: "mousedown", b: 0 }, { t: "mouseup", b: 0 }], delayPolls: 1 },
      behind: { visible: false, width: 1200, height: 800, tag: "DIV" },
      other: { visible: true, width: 640, height: 480, tag: "DIV" },
    });
    const check = new PageCheck(b.send, noSleep);
    expect(await check.arm(click)).toBe(true);
    expect(await check.check()).toEqual({ status: "seen" });
    await check.close();
    expect(b.calls.filter((c) => c === "Target.detachFromTarget")).toHaveLength(3);
  });

  it("cannot check a step on a frame of another document, or one no tab is showing — and arms nothing then", async () => {
    expect(await new PageCheck(browser({ t: { visible: true, width: 1200, height: 800, tag: "IFRAME" } }).send, noSleep).arm(click)).toBe(false);
    expect(await new PageCheck(browser({ t: { visible: true, width: 1201, height: 799, tag: "DIV" } }).send, noSleep).arm(click)).toBe(true);
    expect(await new PageCheck(browser({ t: { visible: true, width: 900, height: 800, tag: "DIV" } }).send, noSleep).arm(click)).toBe(false);
    expect(await new PageCheck(browser({ t: { visible: false, width: 1200, height: 800, tag: "DIV" } }).send, noSleep).arm(click)).toBe(false);
    expect(await new PageCheck(browser({ t: { visible: true, width: 1200, height: 800, tag: null } }).send, noSleep).arm(click)).toBe(false);
    // Keys: a focus in a frame cannot be watched; none at all is the page's body.
    const key: CheckStep = { action: "key", size: click.size };
    expect(await new PageCheck(browser({ t: { visible: true, width: 1200, height: 800, tag: "IFRAME" } }).send, noSleep).arm(key)).toBe(false);
    expect(await new PageCheck(browser({ t: { visible: true, width: 1200, height: 800, tag: null } }).send, noSleep).arm(key)).toBe(true);
  });

  it("says the page did not take a step it never saw, at the end of the wait", async () => {
    const check = new PageCheck(browser({ t: { visible: true, width: 1200, height: 800, tag: "DIV" } }).send, noSleep);
    await check.arm(click);
    expect(await check.check()).toEqual({ status: "unseen" });
  });

  it("makes its world again when the page moved on", async () => {
    const b = browser({ t: { visible: true, width: 1200, height: 800, tag: "DIV", navigates: true } });
    expect(await new PageCheck(b.send, noSleep).arm(click)).toBe(true);
    expect(b.calls.filter((c) => c === "Page.createIsolatedWorld")).toHaveLength(2);
  });

  it("records in a world of its own, only trusted events", () => {
    expect(RECORDER).toContain("e.isTrusted");
    expect(() => new Function(`return ${RECORDER.replace("__POINT__", "null").replace("__ON_SCREEN__", "false")}`)).not.toThrow();
  });

  it("on macOS finds the tab by its window's frame on the screen, and the point under the browser's own controls", async () => {
    const step: CheckStep = { action: "left_click", point: { x: 700, y: 130 }, frame: { x: 600, y: 0, width: 400, height: 300 } };
    const b = browser({
      here: { visible: true, width: 800, height: 440, tag: "DIV", frame: { sx: 600, sy: 0, ow: 400, oh: 300 }, seen: [{ t: "mousedown", b: 0 }] },
      elsewhere: { visible: true, width: 800, height: 440, tag: "IFRAME", frame: { sx: 0, sy: 0, ow: 400, oh: 300 } },
    });
    const check = new PageCheck(b.send, noSleep);
    expect(await check.arm(step)).toBe(true);
    expect(await check.check()).toEqual({ status: "seen" });
    expect(await new PageCheck(browser({ t: { visible: true, width: 1, height: 1, tag: "DIV", frame: { sx: 610, sy: 0, ow: 400, oh: 300 } } }).send, noSleep).arm(step)).toBe(false);
    // The recorder, in a page of its own: a toolbar of 80 points above the page.
    const at: Array<[number, number]> = [];
    const page = (point: { x: number; y: number }) =>
      new Function("window", "document", "innerWidth", "innerHeight", "outerWidth", "outerHeight", "screenX", "screenY", `return ${RECORDER.replace("__POINT__", JSON.stringify(point)).replace("__ON_SCREEN__", "true")}`)(
        { devicePixelRatio: 2, addEventListener: () => undefined },
        { visibilityState: "visible", activeElement: null, elementFromPoint: (x: number, y: number) => (at.push([x, y]), { tagName: "BUTTON" }) },
        400, 220, 400, 300, 600, 0,
      ) as { tag: string | null; sx: number; ow: number };
    expect(page({ x: 700, y: 130 })).toMatchObject({ tag: "BUTTON", sx: 600, ow: 400 });
    expect(at).toEqual([[100, 50]]);
    expect(page({ x: 700, y: 50 }).tag).toBeNull();
  });
});

describe("the page check's pipe", () => {
  it("answers the input script a line for a line, per browser pid", async () => {
    const b = browser({ t: { visible: true, width: 1200, height: 800, tag: "DIV", seen: [{ t: "mousedown", b: 0 }] } });
    const check = new PageCheck(b.send, noSleep);
    const path = pipePath(`jaira-check-test-${randomUUID()}`, tmpdir());
    const served = await serveChecks(path, (pid) => (pid === 7 ? check : undefined));
    const socket = connect(path);
    const lines: string[] = [];
    let buffer = "";
    socket.setEncoding("utf8");
    const next = (): Promise<unknown> =>
      new Promise((resolve) => {
        const take = (): void => {
          const at = buffer.indexOf("\n");
          if (at >= 0) {
            const line = buffer.slice(0, at);
            buffer = buffer.slice(at + 1);
            lines.push(line);
            resolve(JSON.parse(line));
          } else socket.once("data", (text: string) => ((buffer += text), take()));
        };
        take();
      });
    socket.write(`${JSON.stringify({ op: "arm", pid: 7, step: click })}\n${JSON.stringify({ op: "check", pid: 7 })}\n${JSON.stringify({ op: "arm", pid: 8, step: click })}\nnot json\n`);
    expect(await next()).toEqual({ status: "armed" });
    expect(await next()).toEqual({ status: "seen" });
    expect(await next()).toEqual({ status: "uncheckable" });
    expect(await next()).toEqual({ status: "uncheckable" });
    await served.close();
    expect(b.calls).toContain("Target.detachFromTarget");
  });
});
