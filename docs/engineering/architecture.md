---
id: engineering/architecture
type: standing
status: shipped
updated: 2026-10-01
---

# Architecture

The layer map every engineering unit places itself in. Phase 4 of
[WORKFLOW.md](../../WORKFLOW.md) reads this before designing anything, and amends
it — with a decision record — when a feature changes the shape.

> **Seeded from [README.md](../../README.md) and [DESIGN.md](../../DESIGN.md).**
> What is here is verified against those; what is missing is the reasoning behind
> the boundaries, which should be written down as it comes up.

## The shape

JaiRA is an interactive agent-orchestration app over
[declarative-ai](https://github.com/ofersadgat/declarative-ai): hierarchical
workflows — state machines over agents, LLM calls, and human interaction — with
durable tasks and humans in the loop.

Engine semantics are **not ours**. They live in the sibling repo and are consumed
over cross-repo `file:` links, as is the framework shared with topodiff and Inklings,
[mist-weaver-framework](https://gitlab.com/mistlabs/mist-weaver-framework). The
repositories sit side by side under these names:

```text
<parent>/
  declarative-ai/          @declarative-ai/hw, exec, promptop, llm, validate
  mist-weaver-framework/   @mist-weaver-framework/repo-tools, …
  JaiRA/                   this repo
```

`siblings.json` pins the commit of each that JaiRA was last tested with; CI fetches
those (`siblings clone`). On a person's machine the siblings are whatever is checked
out: `siblings ensure` (run by the app's build) builds one whose HEAD moved and says
when one is off its pin, and `npm run siblings:pin` records the checkouts' commits
for a commit of JaiRA that needs them. `test/boundaries.test.ts` holds the line:
no import of another app, and none reaching into a sibling's sources by path.

## Layers

Ordered by dependency. A unit names its layer in its doc, and may only depend
downward.

| Layer | Package | Owns |
| --- | --- | --- |
| `shared` | `@jaira/shared` | Task model, project config, `.jaira/` path layout, JSON helpers, view models, the typed IPC contract |
| `data` | `@jaira/persistence` | Task JSON files, the better-sqlite3 DB (lifecycle, runs, the `EngineEvent` journal), content-addressed workflow snapshots, crash recovery, the board/detail projection |
| `core` | `@jaira/runtime` | The engine harness: capability registry, prompt executor, scripted doubles, the interaction hub |
| `cli` | `@jaira/cli` | Headless `jaira`: init, ad-hoc runs, task lifecycle, board |
| `ui` | `@jaira/app`, `@jaira/universal`, `@jaira/client` | Electron main and preload; the window's store and pure logic (`packages/app/src/renderer`, imported as `@jaira/ui`); the universal components that draw every surface for the desktop, a browser and a phone; the One app that hosts them |

## Boundaries that are load-bearing

These are not conventions. Crossing one is a design change, not a refactor.

| Boundary | Rule | Why |
| --- | --- | --- |
| Renderer ↔ main | The human-gate dialog is the **only** path by which a human answer enters a run; the interaction hub is reachable from the IPC layer alone, and answers are re-validated in the main process | A renderer bug must not be able to corrupt a run (SPEC §11.4) |
| Workflow ↔ run | `task start` snapshots the workflow content-addressed and pins the hash; the run executes against the pin | A run is reproducible and survives edits to the workflow underneath it |
| Windows ↔ WSL | Every child process goes through one mapper; Windows git is never run against `\\wsl$` | Path translation in one place; the alternative is slow and permission-fragile |
| Project ↔ worktree | A bound task gets a git worktree **outside** the project, at `<project-parent>/.jaira-worktrees/<projectName>/<taskId>/` | The workspace can't be confused with the project, and removal can't take the project with it |
| Derived ↔ committed | `.jaira/workflows/` is meant to be committed; `jaira.db*` and `snapshots/` are derived and gitignored | The authored half travels with the branch; the derived half does not |

## Data and its source of truth

| Data | Lives in | Source of truth |
| --- | --- | --- |
| Task definition | `.jaira/tasks/*.json` | The file |
| Task lifecycle, runs, events | `.jaira/jaira.db` | The DB; the journal is append-only |
| Workflow states | `.jaira/workflows/**` (project) over `~/.jaira/workflows/**` (shared base) | First match wins, `PATH`-style |
| A run's workflow | `.jaira/snapshots/<hash>/` | The pinned snapshot, never the live files |
| Secrets | The environment | Never the repo |

## Traps

- **Native modules must stay Node-API.** `better-sqlite3` 13 is a Node-API addon,
  so the one binary its package ships per platform serves Node (the tests, the CLI)
  and Electron (the app) alike. A V8-ABI addon would bring back a build per runtime,
  which is what `better-sqlite3` 12 needed.
- **A model id may name its route, and need not.** `anthropic/claude-sonnet-5`
  pins the route and is refused where that route has no credential; bare
  `claude-sonnet-5` is placed by its FAMILY — JaiRA finds a route that serves
  Anthropic's models, preferring an agent, because an agent runs on a
  subscription and needs no key. Routing is still explicit below JaiRA:
  declarative-ai's router only ever sees a prefixed id, because the prefix
  JaiRA chose is written into the call. A bare id nothing can place is refused
  when the run starts, by name.
- **Interaction responses key on function name, not state id.** A UI state is an
  ordinary `FunctionOp`, so `--interactions` is keyed by the registered function.

## Amendments

| Date | What changed | What forced it |
| --- | --- | --- |
| 2026-08-04 | Seeded from README.md and DESIGN.md | The docs tree was created |
| 2026-10-01 | The `ui` layer names the universal tree and the One client | The DOM renderer was deleted (decision 0015): one tree draws the UI on every platform |
