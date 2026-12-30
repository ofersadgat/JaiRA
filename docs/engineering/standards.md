---
id: engineering/standards
type: standing
status: proposed
updated: 2026-12-30
---

# Code standards

The concrete rules a reviewer can cite by name. Phase 5 of
[WORKFLOW.md](../../WORKFLOW.md) reads this while writing the code; phase 8
checks the build against it. A rule discovered while writing code is the most
credible kind — amend this file when you find one.

Each rule should be citable ("this breaks *Errors name the fix*") and checkable
by someone who did not write the code. A rule that needs a paragraph of context
to apply is a [principle](principles.md), not a standard.

> **Mostly unwritten.** The rules below are the ones already enforced in
> practice, taken from [README.md](../../README.md) and the existing root docs.
> The rest of this file is section headings on purpose: filling them in with
> guesses would make the file worse than empty, because a reviewer would start
> citing rules nobody agreed to. Add each one the first time it matters.

## Configuration and inputs

- **Write model ids BARE unless the route is the point.** `claude-sonnet-5`,
  not `anthropic/claude-sonnet-5`. Which model a state wants is the author's
  decision; which transport serves it on this machine is the operator's, and a
  workflow that states both is unrunnable everywhere the second one is wrong.
  Prefix it only to insist — `claude-cli/sonnet` when the point is the CLI.
- **Secrets come from the environment.** Never a committed file, never a
  default.
- **Derived state is gitignored.** `jaira.db*` and `snapshots/` are derived;
  `.jaira/workflows/` is authored and committed.

## Errors

- **Errors name the fix.** A missing ABI build says which command builds it. A
  failed run prints operation-level `causes`, not only the parent's summary.
- (To write: error types vs. thrown strings; when a failure is logged versus
  surfaced; what a user-facing error may assume the reader knows.)

## Naming

_To write._ Package-level conventions, file naming, what a `*.test.ts` sits next
to, when a name is allowed to be long.

## Module structure and dependencies

- **Depend downward only**, along the layers in
  [architecture.md](architecture.md).
- (To write: barrel files, circular-import policy, what belongs in `@jaira/shared`
  versus a package's own types.)

## Tests

- Tests run under vitest: `npm test`, `npm run typecheck` beside it.
- Live-agent tests are opt-in behind an env flag
  (`JAIRA_LIVE_AGENT=1`) and never run in the default suite.
- (To write: where a test file lives relative to its subject; what may be faked;
  when an integration test is required rather than allowed.)

## UI

- **Both windows, always.** What the app draws works in Electron's window and in JaiRA for Windows
  (react-native-windows), and a change to it is finished when it was seen working in both: the same steps
  run in each, by `packages/app/shots/driver.mts` and `packages/app/shots/nativeDriver.mts`. One
  implementation, in `packages/universal`; no feature behind `isWeb`, which leaves JaiRA for Windows out
  (hover, tooltips, right-clicks and keys are `isDesktop`'s and its helpers'). A window that could not be
  run is named in the report as not checked. How:
  [building.md](../ui/building.md#in-jaira-for-windows).
- **Nothing floats in place.** A popover, submenu, dropdown, completion list,
  hover card or tooltip is drawn in a layer over the window: `MenuLayer`
  (`packages/universal/src/components/MenuLayer.tsx`: `<body>` on web, a
  `Modal` on a phone) with `Float` placing it against its anchor
  (`components/floats/Float.tsx`, by `floatPlace.ts`), outside-press and
  Escape handled by the layer. Inside an island it is `Popover`
  (`packages/app/src/renderer/popover.tsx`), which does the same. Never
  `position: absolute` plus a z-index inside the opener: every `overflow`
  around it clips it and every stacking context above it paints over it, and
  no z-index can fix either. A float's CSS rule says what it looks like and
  never where it is. A z-index in `styles.css` is 0–9 (layering inside one
  component) or a `--z-*` layer token. `packages/app/test/floatLayers.test.ts`
  enforces this for the stylesheet; the scenes that open a float
  (`composer-*`, `card-menu*`, `files-menu`, `gallery-approval-menu`,
  `health-card` in `packages/app/shots/parityWorld.mts`) show it whole in the
  running app.

## Logging and observability

_To write._ What is journalled versus logged, what a log line owes the operator
at 3am, what must never appear in output (keys, prompt bodies, user content).

## Comments and documentation in code

_To write._ When a comment is required, what a doc comment owes a caller, and
which of these facts belong in [the docs tree](../index.md) instead of beside
the code.

## Amendments

| Date | What changed | What forced it |
| --- | --- | --- |
| 2026-08-04 | Created with the rules already enforced; the rest left as headings | The docs tree was created |
| 2026-09-25 | *Nothing floats in place* (UI) | Popovers kept coming up covered or clipped — the latest was the Tools card's mode picker cut off by the category it opened in |
| 2026-10-01 | *Nothing floats in place* names the universal tree's layer and float, and the scenes that show one | The DOM renderer was deleted (decision 0015): `popover.tsx` serves the islands only, and `shots/floats.mts` went with the page it drove |
| 2026-12-30 | *Both windows, always* (UI) | The person: "the electron UI and the native UI should always be kept in sync". The model picker had passed every check in Electron, and in JaiRA for Windows pressing a family did nothing |
