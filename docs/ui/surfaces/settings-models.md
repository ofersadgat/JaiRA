---
id: ui/surfaces/settings-models
type: ui-surface
status: shipped
updated: 2026-12-31
kind: screen
realizes: [ux/patterns/inherited-unless-set-here, ux/patterns/checked-status-with-the-fix, ux/patterns/name-it-where-it-will-live, ux/patterns/fold-to-a-summary-expand-in-place, ux/patterns/absence-is-stated]
serves: [product/bring-your-own-models-and-agents, product/share-processes-across-projects]
components: [ui/components/llm-config-form, ui/components/executor-tree, ui/components/settings-header, ui/components/settings-field, ui/components/schema-form, ui/components/switch]
mockups: []
siblings: [ui/surfaces/settings-view, ui/surfaces/settings-connections, ui/surfaces/settings-tools]
---

# Settings models

The Models page of the [Settings view](settings-view.md): who answers by name, and how each is set up (decision [0041](../../engineering/decisions/0041-one-name-for-whatever-answers.md)). It sits between [Connections](settings-connections.md), which says what is reachable, and [Tools](settings-tools.md). Families and Aliases are the framework's panes (`@mist-weaver-framework/settings-ui/names`), which Inklings draws too.

## Families read first, then aliases, where models come from, and the tree folded last

- **Head.** `Models`, the lead `Who answers, how each model is set up, and which models there are.` followed by the layer sentence, and the [layer switch](../components/settings-header.md) at the head's top-right.
- **Families.** One card. `Defaults, one for each type`: the family named for each type of call, `text` first, then `Nothing set for` and a chip for each type with none. `Others`: the rest. A row is the type's icon, the name in the data face with where it comes from (`built in`, `inherited`, `changed here`), what goes in and comes out, how many rules, and what answers otherwise. A press opens it.
  - **Open.** Its lines, `when` … `then` …, the last `otherwise`: each part is a menu, a grip moves a line (dragged, or ↑ ↓), × removes it, `Add a rule` adds one. What `then` offers ends with `Workflows`, each `fits as it is` or `needs fitting: {what}`; one that needs it opens an accent-edged card under the lines, `Fit {workflow} to {type}`, with the two cards of a workflow's alias below, `Kept as the alias {name}` and `Use it`. Then `Right now {name} answers.`, asked of the engine, and `Try it…`: a message of one's own, which line answers and why each before it did not, and what would be sent with the name that set each part. Nothing is sent.
- **Aliases.** One card, grouped by what each starts from: another name, a model, any model of a type, a workflow. A row's right says what answers it here, or why nothing does in `--warn`. Open: `Starts from`, as four choices over a menu, then the [call-settings form](../components/llm-config-form.md).
  - **From a workflow.** In place of that form: `Acts as`, a type; `Its inputs`, a row for each with its kind in a chip, what it is for, and what it gets (`What you typed`, `What you attached`, `Always` and a value, `Nothing`), marked `set here` when it is always the same; `Its answer`, the output that is it or `Worked out` and an expression, and what is `Not used`; then `What its steps use when they don’t say…`, which opens the call-settings form. What does not fit is said under its own row in `--warn`, and the alias's row says the first of it.
- **A new one.** `Add a family` and `Add an alias`, in each section's heading, open an accent-edged card over the list: a name, what it starts from, `Add it`.
- **Sources.** One row per place models come from: each model API, each agent, the local server, the weights, the folders below, Hugging Face. A mark for how it stands and whose it is, its name, where its list comes from and when it was last read, how many models it has, and the one button that would make it work (`Add a key`, `Set it up`, `Choose one…`). Opened: its key or token, whether it is used, and its route's settings. `Refresh` in the heading reads them all.
- **Folders.** A row per folder models are loaded from: its name or path, how many are in it, the space left, `new models go here` on one. `Put new ones here`, `Remove`, and `Add a folder…` last. Another app's is read and never written.
- **Library.** Every model on this machine, and what a source could add. Chips for the type, then for what to show, then `Find a model`, which asks Hugging Face too from three letters on.
  - **One here**, opened: where it is, what runs it, whether it fits this machine, `Its aliases` with `Make an alias`; `Serve this one` and `How it starts…`, or for speech `Use for dictation` or `Use for reading aloud`, and while it is used `Stop`, its voice (the alias's) and a line to try; where a family's several lines come to it, that is said in place of `Stop`; `Delete…`, or why it can't be.
  - **One to install.** What it is good for, its size, `Install`; where it goes is chosen once over the list. A repo opens on its files. A download shows how far it is in its row.
- **Advanced.** Routes: one route card per route the router derived, as the [executor tree](../components/executor-tree.md) draws them. Then a closed disclosure, `How a call is dispatched` · `the executor tree, and the layers around each level`.

Sections stop at 740px.

## The page shows what answers here, what does not, and a name being edited, tried or added

| State | Surface shows |
| --- | --- |
| listing | Every name in effect, whichever layer states it, all shut. |
| nothing yet | Before the first check an alias's right is empty, and Routes and Advanced hold `Not resolved yet — the startup check has not finished.` |
| built in, inherited | The same row and editor. The first edit writes a copy into the layer being edited, and the row then says `changed here` with `Put back` at its foot. |
| can't answer | An alias's reason in `--warn`; a family's `Right now` line in `--bad`, naming each one tried. |
| wrong | A line that names something there is none of, or that comes back to itself: the reason under it in `--warn`. |
| trying | The trial's card under the lines, answered again as the message or the lines change. |
| fitting | The card under a family's lines; `Use it` is inactive until everything fits and the name is free. |
| adding | The new card, its `Add it` inactive until the name is free and what it starts from is chosen. |
| no family yet | A type's chip pressed says what would change that: pictures, and speech, which is set on a model in the Library. Once a model here does it, the chip adds the family. |
| no engine | A model in the Library says `needs llama.cpp` in `--warn`, and opened `not installed` with `Install it`, which goes to Connections. |
| not set up | A source with no key: a dim mark, `not set up: …` and its button. Only one that was set up and fails is in `--bad`. |
| error | `The configuration could not be read.` in `--dim` in place of the page's sections. |

| Where | String |
| --- | --- |
| Section heads | `Families` · `Aliases` · `Sources` · `Folders` · `Library` · `Advanced` |
| Families, behind `ⓘ` | `A family is asked by name, and its lines say who answers: when something is so, then this one; the last line answers otherwise. Its lines are read before each message. The family called text answers whenever nothing else is named.` |
| Aliases, behind `ⓘ` | `An alias is a name for where a call starts and what is set over it: a model with settings of its own, or settings to lay over whichever model is asked. Anything that takes a model takes a name; with two, as in coder/brief, the second is laid over the first.` |
| Trial | `Try it` · `nothing is sent` · `What would be sent, and which name sets it` · `as you typed it`; of a workflow, `@{name} runs {workflow}` · `inside the chat`, its inputs by name, `what you typed`, `when nobody says` |
| A name | `free: @{name}`, or why it can't be used |
| No routes | `Nothing can answer a prompt here yet — no provider key, no local server, and no agent that runs. Set an agent up under Connections, or a key under Sources, and a route appears.` |
| Advanced | `How a call is dispatched` · `· the executor tree, and the layers around each level` |

## Every change is written at once

- `Models` in the sidebar shows this page with what the last check resolved, running no check.
- An edit to a line, a setting or a start writes that one name into the layer being edited, each after the one before. Nothing is locked meanwhile, so a box keeps the cursor. A write the engine refuses puts back what was there and says why.
- Renaming a name changes every place this layer says it. One another layer also says can't be renamed here.
- Switching the layer redraws the page from that layer. There are no drafts to lose, but a new name not yet added is dropped.

## The page keeps its width

- **Resize.** Sections stop at 740px. A line's parts wrap beside its grip and ×.
- **Theme.** Everything is tokens in both themes.
- **Focus.** Nothing takes focus on entry. Tab follows reading order; an open name's lines and settings come before the next row.
