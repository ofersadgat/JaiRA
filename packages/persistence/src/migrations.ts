/**
 * Schema changes after the baseline.
 *
 * `db.ts` creates a new database whole, from one `SCHEMA` constant, and stamps it
 * {@link SCHEMA_BASELINE}. Everything before that was a history of 24 steps; every database there was
 * had been brought to 24, and the steps were deleted with the readers of the older shapes they carried
 * (no-back-compat rule, 2026-09-27). A database older than the baseline is refused, not converted.
 *
 * A later change is a step here, because `CREATE TABLE IF NOT EXISTS` handles a new TABLE and no column
 * at all: an added column would reach a fresh database and silently skip every existing one. So:
 * `PRAGMA user_version` as the marker, an ordered list starting at `SCHEMA_BASELINE + 1`, each step
 * applied once, in a transaction — and folded into `SCHEMA` (with the baseline raised) once every
 * database has taken it.
 *
 * Rules for adding one:
 *
 *  - **Append, never edit.** A shipped migration has already run somewhere; changing it changes only
 *    what a fresh database gets, and the two then disagree forever.
 *  - **Make it idempotent where SQLite lets you** (`IF NOT EXISTS`), so a half-applied step is
 *    recoverable by re-running rather than by hand.
 *  - **`ALTER TABLE ADD COLUMN` may only add a VIRTUAL generated column**, never a `STORED` one —
 *    SQLite rejects the latter outright, because it would have to rewrite every existing row.
 *  - **Change `SCHEMA` too**, so a fresh database is born in the shape the step leaves an old one in.
 */
import type { JairaDb } from "./db";
import { allowShownFiles, SYNC_SQL, SYNC_TRIGGERS_AGAIN_SQL } from "./sync";
import { DEVICE_LAYOUTS_SQL, WINDOW_STATES_SQL } from "./windowStates";
import { moveRecordedPermissionSets } from "./permissionSetsMove";

/** The version `SCHEMA` creates a database at. */
export const SCHEMA_BASELINE = 24;

export interface Migration {
  /** The `user_version` this step brings the database TO. Sequential from `SCHEMA_BASELINE + 1`. */
  version: number;
  /** What it is for, in the past tense — read by whoever is wondering why their schema moved. */
  note: string;
  sql?: string;
  /** A step SQL cannot express (a data migration over stored JSON), run after `sql` in the same transaction. */
  run?: (db: JairaDb) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 25,
    note: "decision 0016: the watcher's checks became pipelines, and the remote events were renamed (git.push → git.pushed, git.merge_request.* → merge_request.*, git.merge_request.comments → merge_request.commented, git.checks.failed → pipeline.failed)",
    // A CHECK constraint cannot be altered, so the table is rebuilt; a head's `checks` row keeps its
    // shape ({ sha, done, since }) under its new kind.
    sql: `
CREATE TABLE repo_watch_seen_next (
  workspace  TEXT NOT NULL DEFAULT '',
  remote     TEXT NOT NULL,
  repository TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('merge_request', 'branch', 'pipelines')),
  key        TEXT NOT NULL,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace, remote, repository, kind, key)
);
INSERT INTO repo_watch_seen_next (workspace, remote, repository, kind, key, state_json, updated_at)
  SELECT workspace, remote, repository, CASE kind WHEN 'checks' THEN 'pipelines' ELSE kind END, key, state_json, updated_at FROM repo_watch_seen;
DROP TABLE repo_watch_seen;
ALTER TABLE repo_watch_seen_next RENAME TO repo_watch_seen;
UPDATE repo_watch_cursors
  SET cursor_json = json_remove(json_set(cursor_json, '$.pipelines', json('true')), '$.checks')
  WHERE json_extract(cursor_json, '$.checks') IS NOT NULL;
UPDATE event_waits SET name = CASE name
  WHEN 'git.push' THEN 'git.pushed'
  WHEN 'git.merge_request.opened' THEN 'merge_request.opened'
  WHEN 'git.merge_request.updated' THEN 'merge_request.updated'
  WHEN 'git.merge_request.comments' THEN 'merge_request.commented'
  WHEN 'git.merge_request.merged' THEN 'merge_request.merged'
  WHEN 'git.merge_request.closed' THEN 'merge_request.closed'
  WHEN 'git.checks.failed' THEN 'pipeline.failed'
  ELSE name END;
`,
  },
  {
    version: 26,
    note: "decision 0018: the change log readers sync from (sync_changes, written by triggers on every table a reader reads), and the horizon below which its tombstones were dropped (sync_meta)",
    sql: SYNC_SQL,
  },
  {
    version: 27,
    note: "decision 0018 §9: a composer's unsent words kept by the engine that owns its conversation (drafts), in the change log so they reach the person's other devices",
    sql: SYNC_SQL,
  },
  {
    version: 28,
    note: "decision 0018 §9: where each of a device's windows stood (window_states), so a window opening with nothing of its own stands where the device's most recently used one did",
    sql: WINDOW_STATES_SQL,
  },
  {
    version: 29,
    note: "decision 0018 §9: each device's layout (device_layouts) — panes, folds and read marks are the device's, not the machine's",
    sql: DEVICE_LAYOUTS_SQL,
  },
  {
    version: 30,
    note: "a claim says which process and host made it (jobs.process_token, jobs.host_key), so a process that crashed is known dead at the next open instead of 30 s later",
    // Numbered 26 on a line of history that met the one above only at its merge, by which time that
    // line's 26–28 had already been taken by the one database every checkout on a machine opens — so
    // this step's columns may be there before it runs (2026-10-21: added by hand to the person's own).
    // Idempotent by hand for that, and because SQLite has no ADD COLUMN IF NOT EXISTS: a new database
    // is born with the columns (`SCHEMA`) at the baseline and then runs every step.
    run: (db) => {
      const columns = new Set((db.prepare(`SELECT name FROM pragma_table_info('jobs')`).all() as Array<{ name: string }>).map((c) => c.name));
      if (!columns.has("process_token")) db.exec(`ALTER TABLE jobs ADD COLUMN process_token TEXT`);
      if (!columns.has("host_key")) db.exec(`ALTER TABLE jobs ADD COLUMN host_key TEXT`);
    },
  },
  {
    version: 31,
    note: "decision 0020: every publish of an artifact is a version (artifact_versions), and a canvas is one artifact of many files",
    sql: SYNC_SQL,
  },
  {
    version: 32,
    note: "the permission sets left chat/ (2026-11-05): a turn's filed composer settings name $/permission-sets/read-only, not $/permission-sets/chat/read-only, and control/ for chat_control/ (permissionSetsMove.ts)",
    run: moveRecordedPermissionSets,
  },
  {
    version: 33,
    note: "the change log's clock is always past its newest stamp (max(now, newest + 1)), so no two changes share one and a reader knows the rows its inclusive read brings again (2026-11-06)",
    sql: SYNC_TRIGGERS_AGAIN_SQL,
  },
  {
    version: 34,
    note: "comments on a published artifact (artifact_comments): a pin on a canvas's artboard, sent to Claude or kept for people, in the change log (2026-11-07)",
    sql: SYNC_SQL,
  },
  {
    version: 35,
    note: "show_artifact shows any file (2026-11-13): artifact_versions.kind may be 'file', a picture, a log or a diff shown as itself; the table is made again under the widened CHECK (allowShownFiles)",
    run: allowShownFiles,
  },
  {
    version: 36,
    note: "decision 0038: schedules and webhooks — when each schedule last came due, a project's webhooks and what they were sent lately, and the requests kept until their task takes them",
    sql: `
      CREATE TABLE IF NOT EXISTS schedule_runs (
        workspace TEXT NOT NULL,
        owner     TEXT NOT NULL,                 -- the waiting task, or 'events' for the project's events task, whichever task that is now
        schedule  TEXT NOT NULL,
        last      INTEGER NOT NULL,
        PRIMARY KEY (workspace, owner, schedule)
      );
      CREATE TABLE IF NOT EXISTS webhooks (
        workspace  TEXT NOT NULL,
        name       TEXT NOT NULL,
        token      TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (workspace, name)
      );
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        workspace TEXT NOT NULL,
        hook      TEXT NOT NULL,
        id        TEXT NOT NULL,                 -- the sender's own id for it
        at        INTEGER NOT NULL,
        PRIMARY KEY (workspace, hook, id)
      );
      CREATE TABLE IF NOT EXISTS event_queue (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id       TEXT NOT NULL,
        topic         TEXT NOT NULL,
        delivery_json TEXT NOT NULL,
        at            INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS event_queue_task ON event_queue(task_id, topic, id);
    `,
  },
];

/**
 * Bring one database up to date. Called on every open, and a no-op once it is.
 *
 * Each step runs in its own transaction with the version bump inside it, so an interrupted upgrade
 * leaves the database at the last version that fully applied rather than part-way through one.
 */
export function migrate(db: JairaDb, migrations: readonly Migration[] = MIGRATIONS): number {
  let at = read(db);
  for (const migration of migrations) {
    if (migration.version <= at) continue;
    // IMMEDIATE, and the version is re-read INSIDE: several processes open one database by design, and
    // a deferred transaction takes its write lock only at the first statement — two would both read the
    // old version and the loser would apply an already-applied step.
    db.transaction(() => {
      if (read(db) >= migration.version) return; // the other process got here first
      if (migration.sql !== undefined) db.exec(migration.sql);
      migration.run?.(db);
      // Interpolated because SQLite does not accept a parameter in a PRAGMA. Safe by construction:
      // the value is a number from this file, never from input.
      db.pragma(`user_version = ${migration.version}`);
    }).immediate();
    at = Math.max(at, migration.version);
  }
  return read(db);
}

export const read = (db: JairaDb): number => Number((db.pragma("user_version", { simple: true }) as number | bigint) ?? 0);
