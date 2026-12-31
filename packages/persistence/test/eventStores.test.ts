/** What schedules and webhooks keep between runs (decision 0038). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EventDelivery } from "@jaira/shared";
import { openDb, type JairaDb } from "../src/db";
import { EventQueueStore, ScheduleStore, WebhookStore } from "../src/eventStores";
import { EventWaitStore } from "../src/repoWatch";

let db: JairaDb;
beforeEach(() => void (db = openDb(":memory:")));
afterEach(() => void db.close());

const sent = (n: number): EventDelivery => ({ name: "webhook.received", at: "2026-12-30T07:00:00.000Z", payload: { hook: "d", method: "POST", query: {}, headers: {}, body: n } });

describe("kept requests", () => {
  it("are listed oldest first for the task waiting, and go when taken or when its run ends", () => {
    const waits = new EventWaitStore(db);
    const queue = new EventQueueStore(db);
    waits.open("t-1", "webhook.received/d", 100);
    expect(queue.tasks("webhook.received/d")).toEqual(["t-1"]);
    expect(queue.tasks("webhook.received/e")).toEqual([]);
    const first = queue.add("t-1", "webhook.received/d", sent(1));
    queue.add("t-1", "webhook.received/d", sent(2));
    queue.add("t-2", "webhook.received/d", sent(3));
    expect(queue.list("t-1", "webhook.received/d").map((row) => row.delivery)).toEqual([sent(1), sent(2)]);
    queue.remove(first);
    expect(queue.list("t-1", "webhook.received/d").map((row) => row.delivery)).toEqual([sent(2)]);
    waits.closeTask("t-1");
    expect(queue.list("t-1", "webhook.received/d")).toEqual([]);
    expect(queue.list("t-2", "webhook.received/d")).toHaveLength(1);
  });

  it("past a hundred, lose the oldest of that task's and no other's", () => {
    const queue = new EventQueueStore(db);
    queue.add("t-2", "webhook.received/d", sent(0));
    for (let n = 1; n <= 103; n++) queue.add("t-1", "webhook.received/d", sent(n));
    const kept = queue.list("t-1", "webhook.received/d");
    expect(kept).toHaveLength(100);
    expect((kept[0]!.delivery.payload as { body: number }).body).toBe(4);
    expect(queue.list("t-2", "webhook.received/d")).toHaveLength(1);
  });
});

describe("schedules' last moments", () => {
  it("are the project's for the events task, whichever task that is, and a task's own otherwise", () => {
    const store = new ScheduleStore(db, "w", (taskId) => (taskId.startsWith("events-") ? "events" : taskId));
    store.set("events-1", "09:00", 100);
    store.set("t-1", "09:00", 200);
    store.closeTask("events-1");
    store.closeTask("t-1");
    expect(store.last("events-2", "09:00")).toBe(100);
    expect(store.last("t-1", "09:00")).toBeUndefined();
    store.set("events-2", "09:00", 300);
    store.set("events-2", "every 1h", 300);
    expect(new ScheduleStore(db, "other", () => "events").last("x", "09:00")).toBeUndefined();
    // A rule taken out, and put back later, begins anew.
    store.keep("events", ["every 1h"]);
    expect(store.last("events-2", "09:00")).toBeUndefined();
    expect(store.last("events-2", "every 1h")).toBe(300);
    store.keep("events", []);
    expect(store.last("events-2", "every 1h")).toBeUndefined();
  });
});

describe("webhooks", () => {
  it("have one token each, admit that token alone, and a new one ends the old", () => {
    const hooks = new WebhookStore(db, "w");
    const token = hooks.token("d");
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hooks.token("d")).toBe(token);
    expect(hooks.token("e")).not.toBe(token);
    expect(hooks.admits("d", token)).toBe(true);
    expect(hooks.admits("e", token)).toBe(false);
    expect(hooks.admits("nobody-made", "")).toBe(false);
    expect(new WebhookStore(db, "other").admits("d", token)).toBe(false);
    const renewed = hooks.token("d", true);
    expect(hooks.admits("d", token)).toBe(false);
    expect(hooks.admits("d", renewed)).toBe(true);
  });

  it("remember a delivery for a day, by webhook", () => {
    const hooks = new WebhookStore(db, "w");
    hooks.took("d", "one", 1_000);
    expect(hooks.seen("d", "one", 2_000)).toBe(true);
    expect(hooks.seen("e", "one", 2_000)).toBe(false);
    expect(hooks.seen("d", "one", 1_001 + 24 * 3_600_000)).toBe(false);
  });
});
