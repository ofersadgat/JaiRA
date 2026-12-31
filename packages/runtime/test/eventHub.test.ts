/**
 * `on_event` and the event hub (decision 0010 §3).
 *
 * Through the REAL engine where the claim is about a guard — it parks, an event from outside the run
 * answers it, the rule reads what it resolved to — and against the hub itself for the queue: per
 * task, from the first wait, oldest match first, never answered for being unattended, and kept across
 * a restart for a task that resumes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { eventually } from "@jaira/testing";
import { loadBundle } from "@declarative-ai/hw";
import type { EventDelivery, EventName, EventQueuePort, EventWaitPort, JairaEvent, SchedulePort } from "@jaira/shared";
import { buildPromptExecutor, executeWorkflow, newRegistry, statusOfResult } from "../src/wiring";
import { hostCalleeSignatures } from "../src/userEvents";
import { checkEventWait, EVENT_CAPABILITIES, EventHub, ON_EVENT, RECENT_MS, registerUnservedEvents } from "../src/eventHub";

const HOST_FUNCTIONS = hostCalleeSignatures();

/**
 * A moment to look for what must NOT have happened — a rule that did not fire. An absence has no
 * condition to wait for, so this is a fixed number of turns; waits for something that WILL happen use
 * `eventually`, since a fixed wait for those is a guess a loaded machine loses.
 */
const settled = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

const base = { remote: "origin", connection: "github", host: "github.com", repository: "acme/app" };
const push = (branch: string, after = "b"): JairaEvent => ({ name: "git.pushed", payload: { ...base, branch, before: "a", after, commits: [] } });
const finished = (taskId: string): JairaEvent => ({ name: "task.finished", payload: { task_id: taskId, title: "t", workflow: "w", status: "completed" } });

class MemoryWaits implements EventWaitPort {
  readonly rows = new Map<string, number>();
  since(taskId: string, name: EventName): number | undefined {
    return this.rows.get(`${taskId} ${name}`);
  }
  open(taskId: string, name: EventName, since: number): void {
    if (!this.rows.has(`${taskId} ${name}`)) this.rows.set(`${taskId} ${name}`, since);
  }
  closeTask(taskId: string): void {
    for (const key of [...this.rows.keys()]) if (key.startsWith(`${taskId} `)) this.rows.delete(key);
  }
}

function harness(guard: string, hub = new EventHub()) {
  const files = {
    "watch.json": {
      operation: { kind: "function", function: "start" },
      children: { deploy: { state: "deploy" } },
      transitions: [
        { to: "deploy", when: `.run.cursor !== 'deploy' && .operation.outcome === 'success' && ${guard}` },
        { to: "terminate.success", when: ".run.cursor === 'deploy'" },
      ],
    },
    "deploy.json": { operation: { kind: "function", function: "deploy" } },
  };
  const registry = newRegistry();
  const entered: string[] = [];
  const host = (name: string) => ({ kind: "host", impl: async () => (entered.push(name), { value: {} as never }), capabilities: { interactive: false, readOnly: true, memoizable: false } }) as never;
  registry.functions.set("start", host("watch"));
  registry.functions.set("deploy", host("deploy"));
  hub.register(registry, "task-7");
  const abort = new AbortController();
  const run = executeWorkflow({
    bundle: loadBundle(files as never, "watch", { functions: HOST_FUNCTIONS }),
    inputs: {},
    registry,
    prompt: buildPromptExecutor({ fakeRules: [] }),
    abortSignal: abort.signal,
  } as never);
  return { hub, run, entered, abort };
}

describe("on_event", () => {
  it("resolves by name from a guard, as a listening wait", () => {
    expect(HOST_FUNCTIONS.has(ON_EVENT)).toBe(true);
    expect(EVENT_CAPABILITIES).toMatchObject({ deferred: true, listens: true, memoizable: false });
  });

  it("parks the rule until a matching event arrives, and the rule reads what it resolved to", async () => {
    const { hub, run, entered } = harness("on_event('git.pushed', { branch: 'main' }).payload.after === 'abc'");
    await eventually(() => hub.list().length > 0, "the rule to park on git.pushed");
    expect(hub.list()).toMatchObject([{ taskId: "task-7", waiter: "guard", name: "git.pushed", filter: { branch: "main" } }]);
    // Another branch: not this rule's. It waits on.
    hub.deliver(push("release/2.0", "abc"));
    await settled();
    expect(entered).toEqual(["watch"]);
    hub.deliver(push("main", "abc"));
    expect(statusOfResult(await run)).toBe("completed");
    expect(entered).toEqual(["watch", "deploy"]);
    expect(hub.list()).toEqual([]);
  });

  it("is NOT answered for being unattended — a hub with nobody listening parks all the same, and closing it answers nothing", async () => {
    const { hub, run, entered, abort } = harness("on_event('task.finished')");
    await eventually(() => hub.list().length > 0, "the rule to park on task.finished");
    expect(hub.list()).toHaveLength(1);
    hub.close();
    await settled();
    expect(entered).toEqual(["watch"]);
    expect(hub.list()).toHaveLength(1);
    // Only stopping the run withdraws it.
    abort.abort();
    expect(statusOfResult(await run)).toBe("canceled");
    expect(hub.list()).toEqual([]);
  });

  it("refuses an event that is not one, and a filter key the event does not take — the run fails saying so", async () => {
    const unknown = harness("on_event('git.pull')");
    const result = await unknown.run;
    expect(statusOfResult(result)).toBe("failed");
    expect(JSON.stringify(result)).toContain(`on_event: \\"git.pull\\" is not an event`);
    const key = harness("on_event('task.failed', { branch: 'main' })");
    const keyed = await key.run;
    expect(statusOfResult(keyed)).toBe("failed");
    expect(JSON.stringify(keyed)).toContain("task.failed takes no filter, and was given 'branch'");
  });
});

describe("where nothing watches", () => {
  it("on_event resolves, and a run that reaches it fails saying why — never answered false", async () => {
    const registry = newRegistry();
    registry.functions.set("start", { kind: "host", impl: async () => ({ value: {} }), capabilities: { interactive: false, readOnly: true, memoizable: false } } as never);
    registry.functions.set("deploy", { kind: "host", impl: async () => ({ value: {} }), capabilities: { interactive: false, readOnly: true, memoizable: false } } as never);
    registerUnservedEvents(registry, "by the CLI");
    const files = {
      "watch.json": {
        operation: { kind: "function", function: "start" },
        children: { deploy: { state: "deploy" } },
        transitions: [{ to: "deploy", when: ".run.cursor !== 'deploy' && on_event('git.pushed')" }, { to: "terminate.success", when: ".run.cursor === 'deploy'" }],
      },
      "deploy.json": { operation: { kind: "function", function: "deploy" } },
    };
    const result = await executeWorkflow({ bundle: loadBundle(files as never, "watch", { functions: HOST_FUNCTIONS }), inputs: {}, registry, prompt: buildPromptExecutor({ fakeRules: [] }) });
    expect(statusOfResult(result)).toBe("failed");
    expect(JSON.stringify(result)).toContain("on_event('git.pushed') is not served by the CLI");
  });
});

describe("checkEventWait", () => {
  it("takes a name and the filter keys that event takes, each a glob or a list", () => {
    expect(checkEventWait("git.pushed", { branch: ["main", "release/*"], author: "mara" })).toEqual({ name: "git.pushed", filter: { branch: ["main", "release/*"], author: "mara" } });
    expect(checkEventWait("merge_request.opened", undefined)).toEqual({ name: "merge_request.opened" });
    expect(checkEventWait("pipeline.failed", { author: "x" })).toEqual({ error: "on_event('pipeline.failed'): 'author' is not a filter pipeline.failed takes — it takes branch, remote" });
    expect(checkEventWait("git.pushed", { branch: 3 })).toEqual({ error: "on_event('git.pushed'): the filter's 'branch' is a glob or a list of globs" });
    expect(checkEventWait("git.pushed", "main")).toEqual({ error: "on_event('git.pushed'): the filter is an object — { branch: 'main' }" });
  });
});

describe("the queue", () => {
  it("keeps, per task, what arrived since its first wait on that name — and takes the oldest match", async () => {
    let now = 1_000;
    const hub = new EventHub({ now: () => now });
    hub.deliver(push("main", "before-any-wait"));
    const first = hub.wait("t1", "git.pushed", undefined, { waiter: "guard" });
    now += 10;
    hub.deliver(push("main", "one"));
    expect((await first)?.payload).toMatchObject({ after: "one" });
    // Between waits: queued, not lost.
    hub.deliver(push("dev", "two"));
    hub.deliver(push("main", "three"));
    hub.deliver(push("main", "four"));
    expect(hub.queued("t1", "git.pushed").map((e) => (e.payload as { after: string }).after)).toEqual(["two", "three", "four"]);
    expect((await hub.wait("t1", "git.pushed", { branch: "main" }, { waiter: "guard" }))?.payload).toMatchObject({ after: "three" });
    expect((await hub.wait("t1", "git.pushed", undefined, { waiter: "guard" }))?.payload).toMatchObject({ after: "two" });
    // Another task that never waited has nothing queued; the one that did never saw "before-any-wait".
    expect(hub.queued("t2", "git.pushed")).toEqual([]);
    expect(hub.queued("t1", "git.pushed").map((e) => (e.payload as { after: string }).after)).toEqual(["four"]);
  });

  it("gives one event to ONE wait: the oldest armed wait its filter matches", async () => {
    const hub = new EventHub();
    const release = hub.wait("t1", "git.pushed", { branch: "release/*" }, { waiter: "guard" });
    const any = hub.wait("t1", "git.pushed", undefined, { waiter: "guard" });
    hub.deliver(push("release/1", "r"));
    expect((await release)?.payload).toMatchObject({ after: "r" });
    expect(hub.list()).toHaveLength(1);
    hub.deliver(push("main", "m"));
    expect((await any)?.payload).toMatchObject({ after: "m" });
  });

  it("keeps a task's guards and its agent apart", async () => {
    const hub = new EventHub();
    const tool = hub.wait("t1", "git.pushed", undefined, { waiter: "tool" });
    const guard = hub.wait("t1", "git.pushed", undefined, { waiter: "guard" });
    hub.deliver(push("main"));
    expect(await tool).toBeDefined();
    expect(await guard).toBeDefined();
  });

  it("delivers a task event to every other task listening, never to the one it is about", async () => {
    const hub = new EventHub();
    const self = hub.wait("t1", "task.finished", undefined, { waiter: "guard", timeoutMs: 50 });
    const other = hub.wait("t2", "task.finished", undefined, { waiter: "guard" });
    expect(hub.deliver(finished("t1"), { from: "t1" })).toBe(1);
    expect((await other)?.payload).toMatchObject({ task_id: "t1" });
    expect(await self).toBeUndefined();
  });

  it("reaches only its own project — one hub per project", async () => {
    const mine = new EventHub();
    const theirs = new EventHub();
    const waiting = theirs.wait("t1", "git.pushed", undefined, { waiter: "guard", timeoutMs: 50 });
    mine.deliver(push("main"));
    expect(await waiting).toBeUndefined();
  });

  it("times out to undefined, and a withdrawn wait leaves nothing behind", async () => {
    const hub = new EventHub();
    expect(await hub.wait("t1", "git.pushed", undefined, { timeoutMs: 10 })).toBeUndefined();
    const abort = new AbortController();
    const waiting = hub.wait("t1", "git.pushed", undefined, { signal: abort.signal });
    abort.abort();
    expect(await waiting).toBeUndefined();
    expect(hub.list()).toEqual([]);
  });
});

describe("across a restart", () => {
  it("a resumed task's queue starts where the suspended one's did — what the watcher caught up on before it re-armed is kept for it", async () => {
    const waits = new MemoryWaits();
    let now = 1_000;
    const before = new EventHub({ waits, now: () => now });
    void before.wait("t1", "git.pushed", undefined, { waiter: "guard", timeoutMs: 5 });
    before.close();
    expect(waits.since("t1", "git.pushed")).toBe(1_000);

    // The next start: the watcher's first look lands before the resumed run has re-armed its guard.
    now = 90_000_000;
    const after = new EventHub({ waits, now: () => now });
    after.deliver(push("main", "caught-up"));
    now += 1_000;
    expect((await after.wait("t1", "git.pushed", undefined, { waiter: "guard" }))?.payload).toMatchObject({ after: "caught-up" });
    // A task that was not waiting before the close starts from its own first wait.
    expect(await after.wait("t2", "git.pushed", undefined, { waiter: "guard", timeoutMs: 5 })).toBeUndefined();
    // And only for so long.
    now += RECENT_MS + 1;
    after.deliver(push("main", "fresh"));
    expect(after.queued("t1", "git.pushed").map((e) => (e.payload as { after: string }).after)).toEqual(["fresh"]);
  });

  it("forgets a task whose run ended for good — its queue and its durable start", () => {
    const waits = new MemoryWaits();
    const hub = new EventHub({ waits });
    void hub.wait("t1", "git.pushed", undefined, { waiter: "guard" });
    hub.forgetTask("t1");
    expect(waits.since("t1", "git.pushed")).toBeUndefined();
    expect(hub.list()).toEqual([]);
    hub.deliver(push("main"));
    expect(hub.queued("t1", "git.pushed")).toEqual([]);
  });
});

describe("schedule.due", () => {
  const MINUTE = 60_000;
  /** Schedules' last moments, as the store keeps them. */
  class MemorySchedules implements SchedulePort {
    readonly rows = new Map<string, number>();
    last(taskId: string, schedule: string): number | undefined {
      return this.rows.get(`${taskId} ${schedule}`);
    }
    set(taskId: string, schedule: string, at: number): void {
      this.rows.set(`${taskId} ${schedule}`, at);
    }
    closeTask(taskId: string): void {
      for (const key of [...this.rows.keys()]) if (key.startsWith(`${taskId} `)) this.rows.delete(key);
    }
  }
  const start = new Date(2026, 11, 28, 8, 0).getTime();
  afterEach(() => void vi.useRealTimers());

  it("comes due by the clock, again and again, each counted from the last and not from when it was looked for", async () => {
    vi.useFakeTimers({ now: start });
    const hub = new EventHub({ schedules: new MemorySchedules() });
    const got: EventDelivery[] = [];
    const wait = (): Promise<unknown> => hub.wait("t1", "schedule.due", { every: "10m" }, { waiter: "guard" }).then((d) => got.push(d!));
    let waiting = wait();
    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect(got).toEqual([]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    await waiting;
    expect(got[0]).toMatchObject({ name: "schedule.due", payload: { schedule: "every 10m", due_at: new Date(start + 10 * MINUTE).toISOString(), date: "2026-12-28", missed: 0 } });
    // What it started took three minutes: the next is still on the ten.
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    waiting = wait();
    await vi.advanceTimersByTimeAsync(7 * MINUTE);
    await waiting;
    expect((got[1]!.payload as { due_at: string }).due_at).toBe(new Date(start + 20 * MINUTE).toISOString());
    expect(hub.list()).toEqual([]);
  });

  it("is due at once, and once, for what passed while nothing was armed", async () => {
    vi.useFakeTimers({ now: start });
    const schedules = new MemorySchedules();
    const abort = new AbortController();
    void new EventHub({ schedules }).wait("t1", "schedule.due", { every: "1h" }, { waiter: "guard", signal: abort.signal });
    abort.abort();
    // JaiRA was closed for most of the day.
    vi.setSystemTime(start + 5.5 * 60 * MINUTE);
    const hub = new EventHub({ schedules });
    expect((await hub.wait("t1", "schedule.due", { every: "1h" }, { waiter: "guard" }))?.payload).toMatchObject({ missed: 4, due_at: new Date(start + 5 * 60 * MINUTE).toISOString() });
    const next = hub.wait("t1", "schedule.due", { every: "1h" }, { waiter: "guard" });
    expect(hub.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect((await next)?.payload).toMatchObject({ missed: 0 });
  });

  it("gives one moment to one of two rules on the same schedule, and forgets a task that ended", async () => {
    vi.useFakeTimers({ now: start });
    const schedules = new MemorySchedules();
    const hub = new EventHub({ schedules });
    let fired = 0;
    for (let i = 0; i < 2; i++) void hub.wait("t1", "schedule.due", { at: "09:00" }, { waiter: "guard" }).then((d) => d !== undefined && (fired += 1));
    await vi.advanceTimersByTimeAsync(61 * MINUTE);
    expect(fired).toBe(1);
    expect(hub.list()).toHaveLength(1);
    hub.forgetTask("t1");
    expect(schedules.rows.size).toBe(0);
    expect(hub.list()).toEqual([]);
    await vi.advanceTimersByTimeAsync(48 * 60 * MINUTE);
    expect(schedules.rows.size).toBe(0);
  });

  it("is refused when it does not say when", () => {
    expect(checkEventWait("schedule.due", undefined)).toMatchObject({ error: expect.stringContaining("say when") });
    expect(checkEventWait("schedule.due", { every: "5s" })).toMatchObject({ error: expect.stringContaining("a minute or longer") });
    expect(checkEventWait("schedule.due", { at: ["9:00"], days: "mon-fri" })).toEqual({ name: "schedule.due", filter: { at: ["9:00"], days: "mon-fri" } });
  });
});

describe("webhook.received", () => {
  const sent = (hook: string, n: number): JairaEvent => ({ name: "webhook.received", payload: { hook, method: "POST", query: {}, headers: {}, body: { n } } });
  const nOf = (d: EventDelivery | undefined): unknown => (d?.payload as { body?: { n?: number } } | undefined)?.body?.n;
  class MemoryQueue implements EventQueuePort {
    rows: Array<{ id: number; taskId: string; topic: string; delivery: EventDelivery }> = [];
    private next = 1;
    constructor(private readonly waits: MemoryWaits) {}
    tasks(topic: string): string[] {
      return [...this.waits.rows.keys()].filter((key) => key.endsWith(` ${topic}`)).map((key) => key.split(" ")[0]!);
    }
    add(taskId: string, topic: string, delivery: EventDelivery): number {
      this.rows.push({ id: this.next, taskId, topic, delivery: JSON.parse(JSON.stringify(delivery)) as EventDelivery });
      return this.next++;
    }
    list(taskId: string, topic: string): Array<{ id: number; delivery: EventDelivery }> {
      return this.rows.filter((row) => row.taskId === taskId && row.topic === topic);
    }
    remove(id: number): void {
      this.rows = this.rows.filter((row) => row.id !== id);
    }
  }

  it("is kept until its rule takes it, over a restart, once", async () => {
    const waits = new MemoryWaits();
    const queue = new MemoryQueue(waits);
    const before = new EventHub({ waits, queue });
    const first = before.wait("t1", "webhook.received", { hook: "deploys" }, { waiter: "guard" });
    expect(before.deliver(sent("deploys", 1))).toBe(1);
    expect(nOf(await first)).toBe(1);
    // Taken as it came: nothing to keep.
    expect(queue.rows).toEqual([]);
    // The rule is busy, then JaiRA closes with one kept.
    expect(before.deliver(sent("deploys", 2))).toBe(1);
    before.close();

    const after = new EventHub({ waits, queue });
    // One more before the resumed task has armed again: it is still waited for.
    expect(after.deliver(sent("deploys", 3))).toBe(1);
    expect(after.deliver(sent("other", 9))).toBe(0);
    expect(nOf(await after.wait("t1", "webhook.received", { hook: "deploys" }, { waiter: "guard" }))).toBe(2);
    expect(nOf(await after.wait("t1", "webhook.received", { hook: "deploys" }, { waiter: "guard" }))).toBe(3);
    expect(queue.rows).toEqual([]);
    expect(await after.wait("t1", "webhook.received", { hook: "deploys" }, { waiter: "guard", timeoutMs: 5 })).toBeUndefined();
  });

  it("says it reached nobody when nothing waits for that webhook", () => {
    const hub = new EventHub();
    void hub.wait("t1", "webhook.received", { hook: "alerts" }, { waiter: "guard" });
    expect(hub.deliver(sent("deploys", 1))).toBe(0);
    expect(hub.deliver(sent("alerts", 1))).toBe(1);
  });
});
