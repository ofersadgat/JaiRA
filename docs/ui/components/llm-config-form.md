---
id: ui/components/llm-config-form
type: ui-component
status: shipped
updated: 2026-12-31
realizes: [ux/patterns/inherited-unless-set-here, ux/patterns/refuse-with-the-reason-and-the-fix]
serves: [product/bring-your-own-models-and-agents, product/share-processes-across-projects]
surfaces: [ui/surfaces/settings-models]
reuses: [ui/components/settings-field]
implemented_by: [packages/universal/src/components/form/CallSettings.tsx, packages/app/src/renderer/llmConfigModel.ts, packages/app/src/renderer/modelParameters.ts]
verified_by: [packages/app/test/llmConfigForm.test.ts, packages/app/test/stepCall.test.ts, packages/app/shots/call-form.mts, packages/app/shots/parityWorld.mts#settings-models]
mockups: [ui/assets/llm-config-form/empty.html, ui/assets/llm-config-form/set.html, ui/assets/llm-config-form/reasoning-on.html, ui/assets/llm-config-form/conflict.html, ui/assets/llm-config-form/error.html, ui/assets/llm-config-form/disabled.html]
siblings: [ui/components/schema-form, ui/components/executor-tree, ui/components/settings-field]
---

# LLM config form

The one form for a text model's call (decision 0041), the framework's `CallForm` (`@mist-weaver-framework/settings-ui/call`): a bordered two-pane box, a grey rail at the left listing `Prompts` and `Tools` where the place has them, then `Sampling`, `Reasoning`, `Output limits` and `Advanced`, each with a one-line summary such as `provider defaults` or `4000 tokens · 1 stop`, and at the right the chosen section's title, hint and rows. The mockups below predate it: they show the same sections with the older boxes.

## The form edits the settings a model call is made with, one category at a time

**Use when.** A place stores what a text model is asked with. It is drawn under the default model, under one route's calls, in each alias (with a `Model` section first), and in a workflow's step and environment ([operation-fields-editor](operation-fields-editor.md)), which have its Prompts and Tools too. A schema that declares a value of this kind draws the same form.

**Do not use when.** The value is the model id itself: that is a separate field above the form. The settings are an executor's retry, memoize, rate-limit or deadline layers: those are [schema-form](schema-form.md) cards in [executor-tree](executor-tree.md). A single setting stands alone: use [settings-field](settings-field.md).

## The rail summarises every category and the detail pane edits the chosen one

- **Box.** 1px `--line` border, 8px corners, `--panel` ground; a 160px rail beside the detail pane. Narrower than 520px the rail stands above the pane, its items side by side and wrapping, each at least 104px.
- **Rail.** A list of tabs beside the one panel they choose. `--panel-2` ground with a `--line` rule on its right, 6px padding, items 2px apart. Each item is the category's name at 550 in `--dim` over its summary at a small size in `--dim`, ellipsised. The chosen item takes a `--panel` ground and a `--line` outline, and its name turns `--text`.
- **Detail.** 13px by 15px padding and 12px gaps: the section's title at 600, its hint in `--dim`, then a row per setting with a `--line` between: its name at 600, where its value comes from, the key it writes, its hint under them, and its box at the right.
- **Where a value comes from.** `SET HERE` in a `--tint-accent` chip, or `from {name}` in `--dim` when a name under this place sets it; the box then shows that value as its placeholder.
- **Unset.** An empty box means the setting is not stated and the provider's own default applies; number boxes show `—` and are 112px wide.
- **A section with a problem.** In a step the linter checks, the setting's name and its section's name in the rail take `--bad` or `--warn`.
- **Read, not edited.** Only the sections and settings that say something are drawn; with none, nothing is.
- **Host's parts.** A host may draw the rail and the detail pane without the box, inside a box of its own that holds something else first; may put its own notes and actions at the foot of the detail pane; may keep the chosen category itself; and may switch the `SET HERE` tags off for a value that belongs to another layer. The aliases on [Settings models](../surfaces/settings-models.md) do all four.
- **Notice.** A `--tint-warn` block with `--warn` text, 7px by 9px, where a category cannot be used or holds keys it must not.

## Every state keeps the rail and changes the summaries and the detail pane

| State | Rendered as | Mockup |
| --- | --- | --- |
| empty | Nothing is stated: summaries `provider defaults`, `off`, `no limits` and `none`, and every box shows `—`. Drawn on Configuration with the default model field above it and the summary line below. | [empty.html](../assets/llm-config-form/empty.html) |
| loading | Cannot occur: the form draws from a value its host already holds. | |
| partial | Cannot occur as its own look: a value with some categories stated is the set state. | |
| set | Stated values carry `SET HERE` and the rail summaries name them, such as `temperature`, `4000 tokens · 1 stop` and `1 extra`. | [set.html](../assets/llm-config-form/set.html) |
| reasoning on | An effort or a budget is stated: the Sampling summary reads `not applicable — reasoning is on` and its pane holds the notice in place of the six boxes. | [reasoning-on.html](../assets/llm-config-form/reasoning-on.html) |
| conflict | Reasoning is on and sampling keys are also stated: under the reasoning fields a notice names the keys, with a ghost `Clear them`. | [conflict.html](../assets/llm-config-form/conflict.html) |
| error | Advanced text that is not a JSON object: `Not saved: {reason}` in `--warn` under the box, and the value keeps what it had. | [error.html](../assets/llm-config-form/error.html) |
| disabled | The host is locked: every box and select at 55% strength. The rail still switches categories. | [disabled.html](../assets/llm-config-form/disabled.html) |

## Each change writes into the value at once, and the host decides when it is saved

| On | Does | Feedback |
| --- | --- | --- |
| Pointer over a rail item | Nothing | A `--line` outline |
| Click a rail item | Shows that category | The item takes the chosen ground and the detail pane swaps |
| `↑` `↓` `Home` `End` on a rail item | Chooses the previous, next, first or last category, wrapping, and moves the focus with it | As a click. Where the rail is a row, `←` and `→` do this instead |
| `→` `←` on a rail item | Moves the focus to the chosen item of the rail beside this one in the same box, when a host has put one there | Nothing, with no other rail. Where the rails are rows, `↓` and `↑` do this instead |
| Type in a number box | Writes the number into the value; an emptied box removes the key | `SET HERE` appears or goes and the rail summary follows. `0.` stays while typing; text that is not a number writes nothing and the box empties when it loses focus |
| Press a level | States it; `—` removes it. A level the model does not take is struck through and still pressed when it is set | The Sampling summary turns to `not applicable — reasoning is on` |
| Type stop sequences | Splits the text on commas into the list; empty removes it | The limits summary counts them |
| Click `Clear them` | Removes every sampling key set here | The notice goes |
| Type in `Other settings` | A JSON object replaces every key the form has no control for; empty removes them all. A key with a control of its own is refused | A problem shows `Not saved: {reason}` under the box |
| Click `{{text}} what you typed` under a user prompt | Puts that at the prompt's end | The prompt gains it |

Configuration and the executor tree write each change to the layer as it is made. The presets hold the change as a draft, one per preset, until `Save`. The chosen category is not kept: the form opens on `Sampling` each time it is drawn, unless its host keeps the category, as the presets do across the presets they show.

## The copy says what each knob does and why a category is closed

| Where | String |
| --- | --- |
| Sections and hints | `Prompts` · `What the model is told first, and how your words are put to it.` · `Tools` · `What it may use, and what asks you first.` · `Sampling` · `How it picks each next word.` · `Reasoning` · `How hard to think before answering.` · `Output limits` · `How long an answer may run, and what ends it.` · `Advanced` · `Anything without a control of its own, as JSON.` |
| Summaries | Sampling `provider defaults`, `{keys joined by " · "}` or `not applicable — reasoning is on` · Reasoning `off`, `{effort}` or `{n} tokens` · Output limits `no limits` or `{n} tokens · {k} stop` · Advanced `none` or `{n} extra` |
| Sampling fields | `Temperature` · `Top-p` · `Top-k` · `Presence penalty` · `Frequency penalty` · `Seed` |
| Reasoning fields | `Effort`, a row of levels: `—`, then the model's own, or `none` to `ultra` when nothing says · `Thinking budget`, gone where the model takes none |
| Output limit fields | `Max output tokens` · `Max tool steps` · `Stop sequences` |
| Advanced field | `Other settings`, with the example `{ "providerOptions": { } }` |
| Field hints, examples | `Higher is more varied, lower more repeatable.` · `Empty means the model's own most.` · `How many times it may go to a tool and back.` |
| Reasoning-on notice | `Reasoning is on. A model samples or reasons, never both, so these are not offered. Set Reasoning to — to use them.` |
| Conflict notice | `Also set: {keys}. A reasoning model refuses these.` and `Clear them` |
| Advanced problem | `Not saved: {reason}`, such as `it must be a JSON object` or `{key} has a control of its own` |
| Empty box | `—` |

## The rail folds above the detail in a narrow window and the rows stack in a narrow box

- Resize: the box takes its host's width, and the rail goes above the pane when the box itself is under 520px. A setting's box goes under its words where both do not fit. Summaries ellipsise.
- Theme: grounds, outlines and the notice are tokens in both themes.
- Focus: the rail is one stop, on the chosen item; its items are tabs announcing which is selected, and the detail pane is their panel. Then the chosen category's controls in order. A focused item is ringed in `--accent` inside its edge, because the box clips what is drawn outside it.
- Long or missing content: a long summary ellipsises in the rail; a stated key the form has no control for is never dropped and is counted under `Advanced`.

## The rail departs from the type registers

- Rail names at weight 550, and every size in the box is a ratio of its own rather than a register.
