---
id: engineering/units/project-store
type: engineering-unit
status: shipped
updated: 2026-10-06
implements: [product/pick-up-where-it-left-off, product/share-processes-across-projects, product/run-history-travels-with-the-repository, ux/patterns/refuse-with-the-reason-and-the-fix]
layer: data
owns_contracts: [engineering/contracts/sqlite-schema]
requires: [engineering/units/storage-policy, engineering/units/event-journal, engineering/units/operation-record-store, engineering/units/task-lifecycle, engineering/units/process-claims, engineering/units/project-layout, engineering/units/project-config]
implemented_by: [packages/persistence/src/project.ts, packages/persistence/src/db.ts, packages/persistence/src/migrations.ts]
verified_by: [packages/persistence/test/lifecycle.test.ts, packages/persistence/test/systemProject.test.ts, packages/persistence/test/jobs.test.ts, packages/persistence/test/sessionStore.test.ts, packages/persistence/test/rowFile.test.ts]
siblings: [engineering/units/storage-policy, engineering/units/process-claims, engineering/units/project-layout, engineering/units/module-approvals]
---

# Project store

## The project store turns a directory into an open `Project`, and leaves what each store writes to the stores

`openProject(dir, {baseDir})` in `project.ts` refuses a directory with no `.jaira/`, creates the shared root's layout with `initBase`, loads the layered config with `loadLayeredConfig` — built in, the shared root, the project and the personal layer `<base>/personal-settings.json` — and hands both to `openAt`. `openSharedProject` opens the shared root itself as a `Project` of `kind: "shared"`, merging the built-in layer, its own `settings.json` once and the personal layer, with no project layer between. `openAt` then runs, in this order:

1. It creates `system/snapshots` and `system/tasks`, so a deleted or never-cloned `system/` is regenerated rather than refused.
2. It opens `system/jaira.db` with `openDb`.
3. It calls `applyStorage` before anything reads, so a file-backed concern's files are exported when it has none and imported into the database when they moved since JaiRA last had them; after this the database is the truth ([decision 0018](../decisions/0018-one-truth-per-side.md) §11). A replica gets none of this.
4. It builds every store on that one connection, handing the journal, task and artifact stores a file log only when their concern is file-backed.
5. It reads `jobs.orphans`, lets `runtime.recoverInterrupted` mark every `running` task with no live run claim `interrupted`, then calls `jobs.reapStale`.

`openDb` in `db.ts` opens the file with `better-sqlite3` (a Node-API addon, so one binary serves Node and Electron), sets `journal_mode = WAL` and `foreign_keys = ON`, creates a new database whole from one `SCHEMA` stamped `SCHEMA_BASELINE` (24), refuses one an older JaiRA made below the baseline ("move it aside to start a new one"), and runs `migrate`. `migrate` in `migrations.ts` applies the steps after the baseline, `MIGRATIONS`, in order, each step in its own IMMEDIATE transaction that re-reads `PRAGMA user_version` before acting. `initProject` creates the project layout, writes `settings.json` from `defaultConfig()` when it is absent, and writes the `.gitignore` template or appends the `system/machine.key` line to an existing ignore file that lacks it. `sessionStoreFor(project, scope)` is the only constructor that gives a session store its conversation file log.

It deliberately does not own:

- What each store writes: [event-journal](event-journal.md), [operation-record-store](operation-record-store.md), and [task-lifecycle](task-lifecycle.md) for the task row and `recoverInterrupted`.
- Run claims, orphans and reaping: [process-claims](process-claims.md).
- Exporting and importing a file-backed concern's files, their fingerprints and the file formats: [storage-policy](storage-policy.md).
- Paths and the ignore list's place in the layout: [project-layout](project-layout.md) and [jaira-layout](../contracts/jaira-layout.md). Parsing and merging `settings.json`: [project-config](project-config.md).
- The shared root's `module_approvals` rows, which `approvalsIn` in [module-approvals](module-approvals.md) reads through its own `openDb`.

## The store is the data layer's entry point, and every host opens a project through it

- Layer `data`, package `@jaira/persistence`. It calls `@jaira/shared` for paths, `parseConfig`, `mergeConfigDocuments` and `refusal`, then `applyStorage` with each concern's replay, fingerprint and export, every store constructor, and `keepFingerprints` at `close`.
- No upstream seam. The engine reaches the stores it builds, never the open.
- The app opens one `Project` per open directory through `openProject` and the shared root through `openSharedProject`. The CLI opens through `openWithRecoveryNote`, which prints `recovered N interrupted task(s)` and a `process left running by a previous session` warning per orphan.
- Boundary: derived and committed. The `.gitignore` it writes names the line: `system/jaira.db` with its `-wal` and `-shm` files, `system/logs/`, `system/machine.key` and `.env.local` stay out, and everything else under `system/` is meant to be committed.

## The database is the truth for the schema, and each open computes what it recovered

| Data | Read / written | Source of truth | Who else touches it |
| --- | --- | --- | --- |
| `.jaira/workflows/`, `skills/`, `system/snapshots/`, `system/tasks/` | created by `initProject`; the two `system/` directories re-created by every open | the filesystem | the app's project init |
| Shared root `workflows/`, `functions/`, `skills/`, `system/snapshots/`, `system/tasks/` | created by `initBase` on every open of any project | the filesystem | none |
| `.jaira/settings.json` initial document | written once by `initProject` as the whole of `defaultConfig()` | the file | Settings, hand edits |
| `<layer>/.gitignore` | written when absent; `system/machine.key` appended when the file names neither it nor `system/` | the file | the person |
| `system/jaira.db` schema and `PRAGMA user_version` | created from `SCHEMA` or brought forward by migrations on every open | the database, see [sqlite-schema](../contracts/sqlite-schema.md) | every store |
| `Project.recovered`, `Project.orphans`, `Project.storage` | computed per open | `task_runtime` and `jobs` rows; the `StorageReport`, `{ imported, exported, current }` | the CLI prints the first two; the app recovers native sessions for `recovered` |

## The invariants keep a project openable and its recovery honest

| # | Invariant | Asserted by |
| --- | --- | --- |
| 1 | A directory with no `.jaira/` is refused with a message naming `jaira init`, unless the open is `listed`: then it opens with nothing written into it, and its first task makes `.jaira/` with the `.gitignore` | `listedProject.test.ts` "opens without anything written into it, and its first task makes .jaira/ with its .gitignore", "is refused when not listed, and when it is not there at all" |
| 2 | Running `initProject` on an initialised project succeeds and leaves the layout whole | `lifecycle.test.ts` "initProject creates the .jaira layout with a default config, idempotently" |
| 3 | `initProject` never overwrites an existing `settings.json` | unasserted |
| 4 | A missing `system/` is regenerated on open rather than failing it | `lifecycle.test.ts` "regenerates a missing system/ on open" |
| 5 | A database below `SCHEMA_BASELINE` is refused rather than converted, naming the file | unasserted |
| 6 | Two processes migrating one database apply each step once | unasserted |
| 7 | A `running` task with a live run claim is never recovered, and one with a stale claim or no claim is marked `interrupted` | `jobs.test.ts` "does NOT interrupt a task another live process is driving", "interrupts a task whose owner stopped breathing", `"interrupts a task with no claim at all — the pre-jobs case still works"` |
| 8 | An orphaned child process is reported in `Project.orphans` before it is reaped | `jobs.test.ts` "surfaces a child abandoned by a dead owner as an orphan" |
| 9 | A store never reads a file-backed concern from `main`, because `applyStorage` runs before any store is built | `rowFile.test.ts` "survives the database being thrown away, the machine's outcome included" |
| 10 | The ignore template hides the database and logs and nothing else in `system/`, and the machine key is ignored however the root was created | `rowFile.test.ts` "ignores the database and the logs, and nothing else"; `systemProject.test.ts` "keeps the machine key out of every repository, however the root was created", "adds the key to an ignore file written before the key existed", "leaves an ignore file alone when the key is already covered" |
| 11 | The shared root searches only itself, parses its config without layering it over itself, and generates only under `system/` | `systemProject.test.ts` `"searches only itself — there is no layer behind the layer"`, "reads its own config without laying it over itself", "puts everything it generates under system/, and nothing else there" |

## Every open failure stops the project from opening, and every half-finished open is finished by the next one

| When | Behavior | Recovery | UX state |
| --- | --- | --- | --- |
| A settings layer is malformed, half-written or holds a refused field | `readJsonFile` or `parseConfig` throws out of the open | fix the named field and reopen | the project does not open; the error names `config.<field>` |
| Two processes open one database at once | each migration step takes the write lock, so the second waits and skips a step whose version it re-reads as applied; a lock held past `better-sqlite3`'s busy timeout throws `database is locked` | reopen | the second open fails only when the lock outlasts the timeout |
| The process is killed during a migration | the step's transaction never commits and the database stays at the last whole version | the next open re-runs the step | none |
| A migration step throws | the step rolls back and the error leaves `openDb` | fix the cause and reopen | the project does not open |
| The database was made by a JaiRA older than `SCHEMA_BASELINE` | `openDb` throws, naming the file and both versions: move it aside to start a new one | move the file aside and reopen | the project does not open |
| The process is killed between the recovery transaction and the task row line under `storage.tasks: file` | the change dies with the connection and the file still says `running` | the next open recovers the task again | the task reads `interrupted` after that open |
| The same project is opened again, by a second window or a retry | layout creation, `initBase`, migrations and recovery are idempotent; a task another process claimed within the stale window is left `running` | none needed | none |
| A setting in the shared root's `settings.json` that `defaultConfig()` also states, such as `storage.*`, `memo.enabled`, `artifacts.*` or `execEnvironment` | `initProject` wrote the default into the project file, and the project layer wins the merge | delete the key from the project's `settings.json` | the shared value silently never applies to a project created by `init` |

## Migrations only append, the older build cannot read a newer database, and nothing rolls back

- `MIGRATIONS` is empty. `SCHEMA` is the whole shape at `SCHEMA_BASELINE` (24); a later change is a step from 25 on AND a change to `SCHEMA`, folded into `SCHEMA` with the baseline raised once every database has taken it.
- A step is idempotent where SQLite allows it (`IF NOT EXISTS`), so a half-applied step is recovered by running it again.
- There are no down-migrations. An older build runs no step against a higher `user_version`.

## Budgets are the claim staleness window and nothing else

- A run claim whose heartbeat is older than 30 s is recovered at open: `DEFAULT_STALE_MS` in `jobs.ts`, overridable through the `staleMs` option of `openProject` and `openSharedProject`.

## The ignore template commits snapshots and artifacts, which architecture.md lists as derived

- Everything under `system/` except the database, logs, machine key and legacy approvals file is left committable, because once a concern's truth is a mergeable JSONL file nothing derived is left to hide.
