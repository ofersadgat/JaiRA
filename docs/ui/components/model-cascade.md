---
id: ui/components/model-cascade
type: ui-component
status: shipped
updated: 2026-12-30
realizes: [ux/patterns/pick-from-what-exists, ux/patterns/inherited-unless-set-here]
serves: [product/chat-with-agents, product/bring-your-own-models-and-agents]
surfaces: [ui/surfaces/chat-view, ui/surfaces/run-conversation, ui/surfaces/task-context]
reuses: [ui/components/icon]
implemented_by: [packages/universal/src/components/chat/ModelPicker.tsx, packages/universal/src/components/chat/ComposerCards.tsx, packages/app/src/renderer/modelPicker.ts, packages/app/src/renderer/composerCards.ts, packages/app/src/renderer/brands.ts]
verified_by: [packages/app/test/modelPicker.test.ts, packages/app/test/composer.test.ts, packages/app/shots/model-picker.mts, packages/app/shots/parityWorld.mts#composer-model, packages/client/src/specimens/modelPickerSpecimens.tsx#model-picker, packages/client/src/specimens/modelPickerSpecimens.tsx#model-picker-side, packages/client/src/specimens/modelPickerSpecimens.tsx#model-picker-phone, packages/app/shots/ask-several.mts, packages/app/shots/ask-several-native.mts]
mockups: [ui/assets/model-cascade/in-force.html, ui/assets/model-cascade/grouped.html, ui/assets/model-cascade/filtered.html, ui/assets/model-cascade/empty.html]
siblings: [ui/components/composer-setting-chip, ui/components/context-menu, ui/components/llm-config-form]
---

# Model picker

What the composer's Model chip opens: the models the person pinned in a row, then three columns, a route, its families, and a family's versions with their dates and prices. Where there is no room for three columns there is one, with a path over it that goes forward and back. (Until 2026-12-30 this was the model cascade, a route's whole list in one column; the page keeps its id. The mockups are frozen pictures of that one.)

## A model picker picks the model and the route that answers for one message

**Use when.** A person chooses which model a message runs on, and through which route: a provider, an agent that runs a vendor's models on a subscription, or a relay of many vendors. It is the card of the Model [composer-setting-chip](composer-setting-chip.md).

**Do not use when.** The model is set for a process, a state or an executor: the settings forms take it. The choice is flat and short: a [context-menu](context-menu.md) or the option rows of another chip's card. Model call settings such as sampling belong to [llm-config-form](llm-config-form.md).

## The route reads first, and a family stands between it and its models

The exact measures are the header of `ModelPicker.tsx`.

- **Routes.** Grouped by how they are paid for: `Your plans`, `Your keys`, `Relay`, `On this machine`, `Other`. A row is the brand mark, the route's name, and what is left of its allowance where that is known.
- **Families.** `Opus`, `Sonnet`, `Astra`, `Gemini`: the mark of who makes it, its name, and how many versions it has. An agent's route starts with `Default`. After it, the family whose newest model is newest comes first.
- **Names.** A model's name, its family and its version are the library's (`ModelInfo.naming`, on each row the engine hands over as `naming`), so a model it learns of is named with nothing written here. The words are the maker's own: `Haiku`, `Flash`, `Codex` and `Mini` are families. A model it has no name for is called by its id.
- **Versions.** The newest first, each with the month it came out under it, what it costs at the end (`your plan` on an agent's route, `$4 / $20` a million tokens in and out on a key's, or its own allowance when it has one), and a pin. `latest` leads, over what it runs now. OpenRouter's `:batch` and `:tee` copies are folded under the model they copy, and found by name.
- **Pins.** A model, its route and the thinking level it was pinned with, as one button. They are the engine's settings (`modelPins`), so a phone and the desktop have the same ones.
- **Find.** A box at the end of the pins. What it finds is each model once, with its routes as the buttons that pick it. It is another way in, not the first one.
- **Filters.** `IN` and `OUT` at the card's top right: every list holds only models that take and give all that is chosen. In one column they stand beside Find, whose row stays up while one is on.
- **Which model, of several.** Opened from the composer's `+` it is headed `Add a model`, and from a model's pill `Change {name}`. With several asked, a row at its foot sets that model's thinking: `Thinking for {name}`.
- **Where the message is.** The route, family and version in force sit on a 13% `--accent` wash, and the version has a `✓` in `--ok`. What the pointer is on is a 7% `--text` wash, so both stay visible while it wanders.

## Three columns where there is room, and one with a path where there is not

| Where | Form |
| --- | --- |
| A composer 480 wide or more, in a window 780 or more | Three columns, 720 wide, 352 tall |
| A side panel, a narrow split, a small window | One column, 400 wide, 548 tall at most |
| A phone | One column, its rows 44 tall or more, Find's text at 16 |

Which one is settled as the card opens. Neither changes height as it is moved through.

## Every state keeps the lists where they are

| State | Rendered as |
| --- | --- |
| in force | It opens on the route and family in force, scrolled to the version, ticked. |
| no pins | Three columns: `Pin a model below and it stays here, one press away.` One column: nothing. |
| empty | A route that lists no models and borrows none: `this route picks its own model`. |
| filtered to nothing | `nothing on this route takes and gives all of that` |
| found nothing | `No model matches “{words}”.` |
| a route that is down | Why, and what fixes it, over the lists. |
| loading | Cannot occur as its own look: the card opens with the routes already known. |

## In three columns a pointer looks and a press chooses

| On | Does |
| --- | --- |
| Pointer over, or focus on, a route or a family | Shows what is in it |
| Press a route | The same model on that route, when it has it; otherwise only shows the route |
| Press a family | Its newest version; one already in force keeps its version |
| Press a version | That version |
| Press a pin's button | Its model, route and thinking level, and the columns move to it |
| Press the pin on a version | Pins it with the thinking level set now, or unpins it |
| Enter in Find | The first model found, by the route shown when that has it |

The card stays open after a choice, so a model and its route can be tried in turn. With no pointer to look with, the first press on another route or family shows it and the next one chooses.

In one column a press on a route or a family goes into it, the path goes back to any step, and choosing a version, a pin or something found closes the card, which covers the message it is for.

## The box never changes height, so the pointer never loses its row

- Each list scrolls inside itself, and off the web in a `ScrollView`: a box that only clips lost a route's models past the fifth on Windows (2026-12-19).
- Names end in an ellipsis within their column.
- Theme: washes and the tick are tokens. Brand marks keep their brand colour in both themes.
- Focus: rows are native buttons in Tab order, and focus on a route or a family shows it as the pointer does. Escape closes the card.
