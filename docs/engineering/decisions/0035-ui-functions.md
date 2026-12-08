---
id: engineering/decisions/0035-ui-functions
type: decision
status: accepted
updated: 2026-12-07
decides_for: [engineering/units/interaction-hub, engineering/units/module-approvals, engineering/contracts/gate-components, engineering/units/workflow-snapshots]
---

# 0035. UI functions: a workflow's own React components, drawn in the run, and `get_ui_submit_value` to ask one for an answer

## The person's words

The person, 2026-12-07, after asking how Bento (github.com/lhz56/bento) turns a question into a visual
lesson, and whether that could be done with a JaiRA workflow whose rendering layer is a UI function:

> show_artifact is simply a function that renders various artifact types on screen, but the system was
> meant to allow adding other UI functions that render their own things. this is why there are the
> question functions. that said, there should be nothing stopping a workflow from creating a
> "show_counter" function which renders a simple counter with react and then calling that from the
> workflow (or any other ui rendering function).

On where it runs and how it holds state: "mounted into the app renderer", and "show_counter should be a
react function component. it should be able to hold state using standard react functions."

On asking for a value:

> I think that the contract for a ui function is if the function is a react component, it just renders.
> that being said, we can have a helper function `get_ui_submit_value` which passes an onSubmit parameter
> to the ui function (potentially alongside other values to pass the function) and returns the value
> that the ui function called onSubmit with.

On what happens after an answer: "once onSubmit is called, the function should be rerendered with an
additional parameter 'submitted' which allows the ui to render the value which was previously submitted
(e.g. choose_option can show which option was chosen)". "Not yet submitted" and "submitted nothing" are
told apart by `'submitted' in props`; "for destructing submitted, that depends on the ui use case, if
undefined isnt a valid result, then destructuring is fine. for undefined return value, we can write it as
null." The rest of the proposal below was agreed as put to the person.

## Context

- **UI states were always meant to be functions** (SPEC §8, revised): a state whose operation names a
  component renders it, and the component's answer is the state's output. CHANGESETS.md §8.1 specified
  the host contract — `mount(node, { config, inputs, services, onSubmit })` — and said the contract was
  "shaped to allow" third-party components, but shipped "built-ins only for now": letting workflow
  content run code in the renderer needed a trust model first. SPEC §14.2 lists "arbitrary custom UI
  components" as deferred.
- **The list is closed.** `COMPONENT_NAMES` (`packages/shared/src/components.ts`) names the seven gates;
  `gateBodyOf` (`universal/src/components/floats/GateBodies.tsx`) draws them and anything else as raw JSON.
- **The hub already parks any name.** `startRun` (`service.ts`) registers every function a bundle names
  that nothing else registered with `InteractionHub.register`, so an unknown function already parks as a
  gate — it just has nothing to draw it. `InteractionHub.ask` parks any component name on behalf of a
  host function.
- **A trust model now exists.** A workflow's `.ts` functions run only once a person approved the file's
  exact bytes (WORKFLOWS.md §9.1, [module-approvals](../units/module-approvals.md)), are shown in full in
  the approval dialog, and are frozen into the task's snapshot. `.tsx` is excluded from that index
  (`MODULE_EXTENSIONS` in hw), and everything it approves runs in the ENGINE.
- **The renderer is React Native everywhere.** `@jaira/universal` draws the run view; the desktop
  window runs it through react-native-web (served from `app://jaira/` under `script-src 'self'`, no
  `eval`), JaiRA for Windows through react-native-windows on Hermes. A DOM `mount(node)` has no node on
  Windows.

## Options

| Option | For | Against |
| --- | --- | --- |
| A. A UI function is a sandboxed page (an artifact frame) | No new trust boundary; works today for JS | Not "mounted into the app renderer"; no React state shared with the app; WebAssembly, workers and network are blocked in the frame; a separate drawing on each platform |
| B. A UI function is a React component the app mounts, approved like a `.ts` function, written against React Native's primitives | The person's model; one component draws on the web window and on Windows; the existing approval, freeze and gate hub carry it | Approved code runs with the app's privileges, which is more than an engine function gets; loading code differs per platform |
| C. Extend the built-in list per feature | No user code in the renderer | Every new picture is an app release; not what the person asked for |

## Decision

**B.** The deciding reason is the person's: a UI function is a React component mounted in the app, and
whether it answers is a separate, explicit step, `get_ui_submit_value`.

## Rulings

### 1. A UI function is a React function component, and calling it renders it

- A state whose operation names one, `{ "kind": "function", "function": "show_counter", "args": { … } }`,
  draws the component with its arguments as props, in the run, where the call happened. The state
  finishes at once, its output `null`. The component lives on in the view with its own state (`useState`
  and the rest work as anywhere in React).
- The call's record keeps the props, so the component is drawn again when the run is reopened, rewound
  or looked at from another device.

### 2. `get_ui_submit_value` asks a UI function for one answer

```jsonc
"operation": { "kind": "function", "function": "get_ui_submit_value(show_counter, { start: 3 })" },
"outputs": { "count": { "schema": { "type": "number" }, "binding": ".operation.output" } }
```

- Its type is `get_ui_submit_value<T, R>(component: (T & { onSubmit: (value: R) => void; submitted?: R }) => …, props: T): R`:
  it returns what the component's `onSubmit` takes, whatever that is, and its props are checked against
  the component's when the workflow is validated. `show_counter` is passed as a value, not called.

- The component is drawn with `props` plus `onSubmit`, and the state waits for the person, as a gate
  does (`waiting_for_user`, durable across a restart, answered from the inbox). It returns the value the
  component passed to `onSubmit`.
- **The first answer counts.** Later `onSubmit` calls do nothing.
- **`undefined` is written as `null`.** Answers travel as JSON, which has no `undefined`.
- **The answer is checked in the main process** against the type of `onSubmit`'s parameter before the
  engine sees it, as a built-in gate's answer is (the renderer is the untrusted half).
- **Unattended runs** answer it from scripted answers keyed by the COMPONENT's name
  (`--interactions '{"show_counter":[5]}'`), and a seeded answer after a restart is keyed the same way.

### 3. After an answer, the component is drawn with `submitted`

- Every later drawing — after a restart, on reopen, on another device, and for a scripted answer — gets
  a `submitted` prop holding the answer, and `onSubmit` does nothing. `choose_option` lights the option
  chosen this way.
- **`'submitted' in props`** tells "answered" from "not yet". A component whose answer can never be
  empty may destructure `({ submitted })`; one that can be `null` should test the key.
- Rewinding the run to before the call removes the answer, and the component is live again.

### 4. The types come from the component

- The component's first parameter is its props. Its type, minus `onSubmit` and `submitted`, is the call's
  input schema; the type of `onSubmit`'s parameter is the schema of the value `get_ui_submit_value`
  returns.
- A component with no `onSubmit` prop cannot be asked: `get_ui_submit_value` refuses it.

### 5. Approved like a function, and told that it runs in the app

- A UI function's file is approved by the person exactly as a `.ts` function is — full source shown,
  approval of those bytes at that path, asked again after an edit — and frozen into the task's snapshot
  at start, so a run draws the code that was approved when it began.
- The approval says what is different: the code runs inside JaiRA's window, with the app's privileges,
  not in the engine.

### 6. The built-in gates become UI functions used through the helper

`choose_option` and the rest keep their names as shorthand for asking a built-in component through
`get_ui_submit_value`. (Not built in this step — see the build order.)

## Chosen, not ruled

- **Where they live.** A `.tsx` file in a `functions` or `workflows` folder of any layer (the project's
  `.jaira`, `~/.jaira`, the built-in layer) — the search path a `.ts` function is found on. A named export
  is a UI function under its name; a default export under the file's name. The nearest layer wins.
- **What one may import:** `react`, `react/jsx-runtime` and `react-native`, nothing else for now. A
  component draws with React Native's primitives (`View`, `Text`, `Pressable`, `TextInput`, …), which is
  what lets the one file draw in the desktop window (react-native-web) and in JaiRA for Windows
  (react-native-windows). Relative imports come later.
- **`get_ui_submit_value` is a registered function with a GENERIC signature** (hw SPEC §7.5.8), not a
  higher-order built-in: its `component` slot is a callable whose `onSubmit` parameter is the type
  variable `R`, its other parameters `T`, and `props` is `T`. hw binds the variables per call from the
  component passed, so nothing in hw knows about UI functions — the lists of higher-order names stay
  as they are. Each UI function is registered with a signature too: one slot per prop, plus optional
  `onSubmit` (its parameter always named `value`, because callables match by name) and `submitted`.
  A workflow passes the component itself: a name written as a string is refused at validation, since
  nothing could be read off it. The registered function still accepts a name at run time.
- **How the code reaches the window.** The engine transpiles the frozen source (TypeScript's
  `transpileModule`, `jsx: react-jsx`, CommonJS) and serves it by task and name on the channel
  `ui:module`. The desktop window imports it from `app://jaira/ui-module/<task>/<name>.js` (its own
  origin, so `script-src 'self'` admits it with no `eval`); a native client evaluates the same text.
- **What a component is handed:** its props, `onSubmit` when it is asked, and `submitted` once answered.
  No helper type for it: a UI function may import nothing but the three modules above, so it spells its
  own props type, and that type is where the schemas are read from.
- **The signatures are known before the run.** The loader resolves names against JaiRA's callees with
  the UI functions on the search path added (read only when a name nothing else answers is asked for),
  and `pinWorkflow` validates against the run's registry with the same signatures added — so the
  answer's type, and props that do not fit, are settled at validation. Any answer binds:
  `.operation.output` is the value itself, and an object answer's fields still read as outputs.

## Consequences

- A workflow can draw anything React Native can, and ask for any typed value, without an app release.
  Bento's lesson page is one such component.
- Approved code runs with the app's privileges. The approval is the whole boundary, which is why it says
  so; a component that misbehaves can do what the window can.
- A UI function cannot be used by a run nobody watches unless its answer is scripted.
- `.tsx` joins the approval store and the snapshot beside `.ts`, through JaiRA's own index rather than
  hw's, because nothing in it ever runs in the engine.

## Build order

1. **Discovery, types and freeze** (`persistence/src/uiFunctions.ts`): the `.tsx` index on the search
   path, props and answer schemas read with the TypeScript checker, the import allowance, the
   transpile; asked about and frozen at task start beside the `.ts` modules.
2. **The engine** (`service.ts`): a plain render registered per UI function the bundle names;
   `get_ui_submit_value` registered for every interactive run, parking through the hub under the
   component's name; the answer checked against its schema, `undefined` as `null`; `ui:functions` and
   `ui:module`.
3. **The window**: `UiFunctionView` loads and mounts a component; a parked `get_ui_submit_value` draws
   it with `onSubmit`, a settled one with `submitted`; a plain render draws in the run where it happened.
4. **JaiRA for Windows**: the same view, loading the text through the engine channel.
5. **The built-in gates** as components behind the helper (§6).
6. **hw**: generic signatures, so the helper is typed per call; UI functions in workflow scripts.

## Built (2026-12-07)

Steps 1–3 of the build order, the approval's wording, and the typing half of step 6.

- **Discovery, types, freeze** — `persistence/src/uiFunctions.ts`: one TypeScript program over the
  `.tsx` files on the search path; props and answer schemas from the checker (`onSubmit`'s parameter is
  the answer; one that may be `undefined` also accepts `null`); the three imports enforced; transpiled
  to CommonJS. `lifecycle.ts`'s `snapshotWithModules` asks about pending files beside the `.ts` ones (one
  question, `runsIn: "window"` on each UI file) and freezes the code into `_ui/` of the snapshot, its
  digest folded into the snapshot hash. Tests: `persistence/test/uiFunctions.test.ts`.
- **The engine** — `service.ts`'s `registerUiFunctions`: a plain function per frozen component (props
  checked, `null` returned), and `get_ui_submit_value` for every run that asks anybody, parking on the
  hub under the component's name, answered by a script by that name (`ScriptedFunctions.take`). The
  parked request carries `ui: true`, live or stored; `submitInteraction` checks the answer against the
  answer schema, `undefined` as `null`. Channels `ui:functions` and `ui:module`, read from the task's
  snapshot. Tests: `app/test/uiFunctions.test.ts` (approval, ask and validation, a scripted answer, props
  refused).
- **The window** — `universal/src/components/ui/`: `UiFunctionView` loads a component once per task and
  name, mounts it inside an error boundary, takes the first `onSubmit` only, and redraws with
  `submitted`. On the desktop the code is imported from `app://jaira/ui-module/<task>/<name>.js`, which
  main serves as an ES module around the frozen code (`clientProtocol.ts`); elsewhere it is read over
  `ui:module` and evaluated. It is drawn: as the open question (`GateSurface`, and under the asking
  call's row); under a call row once settled, or for a plain render (`WorkRows`' `useUiFunctionCall`,
  kept out of a summary's fold); and in a state's panel (`RunTranscript`). The approval dialog says
  "Draw this workflow's components?" and that the file runs in the window with the app's privileges.
- **Typed calls** (build order 6, first half) — hw SPEC §7.5.8, generic signatures: `$param` holes in a
  registered signature, bound per call from the argument types, the output instantiated and each data
  argument checked as instantiated (`hw/src/generic.ts`, threaded through `inferExpr.ts` and
  `validate.ts`). Two hw gaps it needed closed: an operation passed into a `function`-kind parameter of
  a call was run first (`parametersFor` now keeps the slot's kind, `embeddedOpsOf` skips it), and an
  array literal in an expression typed its items as unknown. In JaiRA, `uiFunctionSignature` and
  `GET_UI_SUBMIT_VALUE_SIGNATURE` (`persistence/src/uiFunctions.ts`), added to the loader's callees
  (`workflowRefs.ts`) and to validation (`lifecycle.ts`), and registered with the run's functions.
  Tests: `hw/test/genericSignature.test.ts`; `app/test/uiFunctions.test.ts` now answers a bare number,
  bound straight to an output, and refuses a mistyped binding and mistyped props before the run.
- **Checked in the app** (a dev window on a scratch home, over CDP): the dialog, the live question, an
  answer of 7 finishing the task, both components redrawn once settled, and a question left open across
  a hard restart redrawn, answered and finished. Then the typed form: `get_ui_submit_value(show_counter,
  {start: 5, label: 'Pears'})` bound to a `number` output, validated, drawn live under its row ("Ask
  show_counter": a function passed as an argument reads as its name, `programCalls.ts`), answered 7, and
  redrawn as "Pears chosen: 7".

Not built:

- **JaiRA for Windows** (step 4): the native loader exists (`uiModules.native.ts`, `new Function` over the
  `ui:module` text) and type-checks, but has not been run on Hermes.
- **The built-in gates as components** (step 5).
- A UI function called from a **workflow script** (`$rt.call`): its plain render is registered by name
  and should work, but nothing tests it.
