/**
 * What a schedule and a webhook keep between runs (decision 0038), beside the repository watcher's own
 * memory (`repoWatch.ts`): when each schedule last came due, a project's webhooks — each a name and the
 * token its address carries — with the deliveries it took lately, and the requests that wait for a task.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { EventDelivery, EventQueuePort, SchedulePort } from "@jaira/shared";
import type { JairaDb } from "./db";

/** At most this many requests are kept per task and webhook; past it the oldest go. */
const KEPT_PER_TOPIC = 100;
/** How long a delivery's id is remembered: a sender that got no answer tries again within hours. */
const DELIVERY_MEMORY_MS = 24 * 3_600_000;

export class EventQueueStore implements EventQueuePort {
  constructor(private readonly db: JairaDb) {}

  tasks(topic: string): string[] {
    return (this.db.prepare(`SELECT task_id FROM event_waits WHERE name = ?`).all(topic) as Array<{ task_id: string }>).map((row) => row.task_id);
  }

  add(taskId: string, topic: string, delivery: EventDelivery): number {
    const id = Number(this.db.prepare(`INSERT INTO event_queue (task_id, topic, delivery_json, at) VALUES (?, ?, ?, ?)`).run(taskId, topic, JSON.stringify(delivery), Date.now()).lastInsertRowid);
    this.db
      .prepare(`DELETE FROM event_queue WHERE task_id = ? AND topic = ? AND id NOT IN (SELECT id FROM event_queue WHERE task_id = ? AND topic = ? ORDER BY id DESC LIMIT ?)`)
      .run(taskId, topic, taskId, topic, KEPT_PER_TOPIC);
    return id;
  }

  list(taskId: string, topic: string): Array<{ id: number; delivery: EventDelivery }> {
    const rows = this.db.prepare(`SELECT id, delivery_json FROM event_queue WHERE task_id = ? AND topic = ? ORDER BY id`).all(taskId, topic) as Array<{ id: number; delivery_json: string }>;
    return rows.map((row) => ({ id: row.id, delivery: JSON.parse(row.delivery_json) as EventDelivery }));
  }

  remove(id: number): void {
    this.db.prepare(`DELETE FROM event_queue WHERE id = ?`).run(id);
  }
}

export class ScheduleStore implements SchedulePort {
  constructor(
    private readonly db: JairaDb,
    private readonly workspace: string,
    /** Whose schedule a task's is. The events task is replaced whenever its workflow changes, so its schedules are the project's. */
    private readonly ownerOf: (taskId: string) => string,
  ) {}

  last(taskId: string, schedule: string): number | undefined {
    return (this.db.prepare(`SELECT last FROM schedule_runs WHERE workspace = ? AND owner = ? AND schedule = ?`).get(this.workspace, this.ownerOf(taskId), schedule) as { last: number } | undefined)?.last;
  }

  set(taskId: string, schedule: string, at: number): void {
    this.db
      .prepare(`INSERT INTO schedule_runs (workspace, owner, schedule, last) VALUES (?, ?, ?, ?) ON CONFLICT(workspace, owner, schedule) DO UPDATE SET last = excluded.last`)
      .run(this.workspace, this.ownerOf(taskId), schedule, at);
  }

  /** A task's run ended for good. The events task's stay: another takes its place. */
  closeTask(taskId: string): void {
    if (this.ownerOf(taskId) === taskId) this.db.prepare(`DELETE FROM schedule_runs WHERE workspace = ? AND owner = ?`).run(this.workspace, taskId);
  }

  /** Forget an owner's schedules other than these. */
  keep(owner: string, schedules: readonly string[]): void {
    this.db
      .prepare(`DELETE FROM schedule_runs WHERE workspace = ? AND owner = ? AND schedule NOT IN (SELECT value FROM json_each(?))`)
      .run(this.workspace, owner, JSON.stringify(schedules));
  }
}

const digest = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();

export class WebhookStore {
  constructor(
    private readonly db: JairaDb,
    private readonly workspace: string,
  ) {}

  /** A webhook's token — made the first time it is asked for, and made again when `renew` says so, which ends the old address. */
  token(name: string, renew = false): string {
    const row = this.db.prepare(`SELECT token FROM webhooks WHERE workspace = ? AND name = ?`).get(this.workspace, name) as { token: string } | undefined;
    if (row !== undefined && !renew) return row.token;
    const token = randomBytes(24).toString("base64url");
    this.db
      .prepare(`INSERT INTO webhooks (workspace, name, token, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace, name) DO UPDATE SET token = excluded.token, created_at = excluded.created_at`)
      .run(this.workspace, name, token, Date.now());
    return token;
  }

  /** Whether `token` is the webhook's own. A webhook nobody made is refused in the same time as a wrong token. */
  admits(name: string, token: string): boolean {
    const row = this.db.prepare(`SELECT token FROM webhooks WHERE workspace = ? AND name = ?`).get(this.workspace, name) as { token: string } | undefined;
    const same = timingSafeEqual(digest(row?.token ?? ""), digest(token));
    return row !== undefined && same;
  }

  /** Whether a delivery with this id was taken already. */
  seen(hook: string, id: string, now = Date.now()): boolean {
    this.db.prepare(`DELETE FROM webhook_deliveries WHERE workspace = ? AND at < ?`).run(this.workspace, now - DELIVERY_MEMORY_MS);
    return this.db.prepare(`SELECT 1 FROM webhook_deliveries WHERE workspace = ? AND hook = ? AND id = ?`).get(this.workspace, hook, id) !== undefined;
  }

  took(hook: string, id: string, now = Date.now()): void {
    this.db.prepare(`INSERT OR IGNORE INTO webhook_deliveries (workspace, hook, id, at) VALUES (?, ?, ?, ?)`).run(this.workspace, hook, id, now);
  }
}
