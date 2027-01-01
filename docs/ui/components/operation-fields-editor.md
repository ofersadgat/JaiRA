---
id: ui/components/operation-fields-editor
type: ui-component
status: shipped
updated: 2026-12-31
realizes: [ux/patterns/pick-from-what-exists, ux/patterns/one-document-several-readings, ux/patterns/fold-to-a-summary-expand-in-place, ux/patterns/problems-marked-where-they-are]
serves: [product/author-processes-without-memorising-the-format, product/bring-your-own-models-and-agents, product/agents-act-only-where-allowed, product/repeatable-agent-processes]
surfaces: [ui/surfaces/files-view, ui/surfaces/context-panel]
reuses: [ui/components/llm-config-form, ui/components/slot-table, ui/components/file-link-field, ui/components/issue-mark, ui/components/run-value-field, ui/components/value-view]
implemented_by: [packages/universal/src/components/workflow/OperationFields.tsx, packages/app/src/renderer/operationFieldsModel.ts, packages/app/src/renderer/operationForm.ts]
verified_by: [packages/app/test/operationForm.test.ts, packages/app/test/stepCall.test.ts, packages/app/test/configPanel.test.ts, packages/app/shots/call-form.mts, packages/app/shots/parityWorld.mts#files-state-operation, packages/app/shots/parityWorld.mts#files-state]
mockups: [ui/assets/operation-fields-editor/prompt.html, ui/assets/operation-fields-editor/function.html, ui/assets/operation-fields-editor/partial.html, ui/assets/operation-fields-editor/model-settings.html, ui/assets/operation-fields-editor/error.html, ui/assets/operation-fields-editor/reading.html]
siblings: [ui/components/state-form, ui/components/slot-table, ui/components/llm-config-form]
---

# Operation fields editor

One operation or environment block: Model, then the [one form for a call](llm-config-form.md) with its prompts, tools and settings, then Function and Arguments, two slot tables, Session and Conversation selects, and Search path. The mockups below predate the form: they show the prompts and the tuning as separate fields.

## The operation fields editor spells out what one call is and how it runs

**Use when.** A state's Operation block is a prompt, a function or inherited, or a state declares Environment defaults for itself and every state below it. Both blocks are the same fields; the block above the editor says which one it is.

**Do not use when.** The operation is held whole in another file: the [state-form](state-form.md) shows a reference box in its place. The call settings belong to a provider or executor in Settings: use [llm-config-form](llm-config-form.md).

## Which model and what it is asked come first, how the call is wired second

Fields stack 8px apart. Each label is uppercase at ×0.88 of the app size with .04em tracking in `--dim`, 4px above its box.

1. **Model.** A one-line box, for a prompt or inherited block.
2. **The form for a call.** Opens on **Prompts** (a prompt or inherited block): System prompt and User prompt, each with `🔗 Link` beside its label, and under the user prompt the state's inputs, each a press that puts `{{.inputs.x}}` in. Then **Tools**, the permission set the step starts from and the lines over it, then Sampling, Reasoning, Output limits and Advanced. Advanced holds every key with no control here: tool choice, provider options, output modalities, and any the app has never heard of. A key another control edits is refused there.
3. **Function** and **Arguments.** A one-line box offering the built-in gates and every executor as the person types, and a JSON box. They lead the block when it is a function, and follow the form when the kind is inherited.
4. **Operation inputs** and **Operation output.** Two [slot-table](slot-table.md) blocks; the output table says an empty binding means `the call returns this name`.
5. **Session.** A select, with a name box beside it when the session is named, then `fork the session rather than appending` as a checkbox on its own line.
6. **Conversation.** A select, with an artifacts box beside it for `selected_artifacts`.
7. **Search path.** A one-line box taking comma-separated names.

A linked field swaps its box for a mono reference box, adds `spliced in where it is referenced — a copy, not a live link` under it in the uppercase label style, and opens a `▾ what {reference} says` preview of the file under it, drawn by [value-view](value-view.md) and capped at 320px.

## Every state keeps the same order of fields and changes which appear and whether they take typing

| State | Rendered as | Mockup |
| --- | --- | --- |
| empty | Cannot occur as a look of its own: an unset field is an empty box with its placeholder, as most fields in the function mockup are. | |
| loading | Cannot occur: the fields draw from the document in hand. A linked field's preview reads `Reading…` while its file is read. | |
| success | A prompt block: the prompt and tools filled, the output table declared. | [prompt.html](../assets/operation-fields-editor/prompt.html) |
| function | A function block: Function and Arguments in place of Prompt and Model, the rest as a prompt block has them. | [function.html](../assets/operation-fields-editor/function.html) |
| partial | A value the fields cannot edit stays as written. A linked prompt shows its reference, the note and the preview. A field holding a richer reference is a dimmed box with `a referenced value — edit it on the JSON tab` under it, uppercase like the labels. A computed session reads `a computed position` in a dimmed select beside a dimmed box of its JSON. | [partial.html](../assets/operation-fields-editor/partial.html) |
| model-settings | The form's own sections, with the tuned settings filled and named in the rail. | [model-settings.html](../assets/operation-fields-editor/model-settings.html) |
| error | On the Operation block only, a problem marks its box with a 2px `--bad` or `--warn` border and puts its message on the field's tooltip; inside the form for a call it colours the setting's name and its section's. The Environment block is never marked. | [error.html](../assets/operation-fields-editor/error.html) |
| reading | The configuration a run resolved against: every empty field, an undeclared Session or Conversation and every section of the form that says nothing are left out, `fork` shows only when set, `Link` and `+ Tool` and `✕` are gone, boxes lose their borders, and the call's whole result sits under the output table. | [reading.html](../assets/operation-fields-editor/reading.html) |

## Each control writes one key of the block, and a blank control removes it

| On | Does | Feedback |
| --- | --- | --- |
| Type in a text field | Writes the value; Tools, Search path, Stop sequences and Output modalities split on commas; a number field writes only a finished number; a blank field removes the key | The editor's `unsaved changes` |
| Type in a JSON box | Writes the parsed JSON, or the text itself when it does not parse; blank removes it | The editor's `unsaved changes` |
| `🔗 Link` | Starts an empty reference and keeps the inline text aside | A reference box in place of the text box, and `🔗 Linked` in `--accent` |
| `🔗 Linked` | Removes the reference and gives back the inline text | The text box returns |
| Choose a Session | `not declared` removes it; `named` writes the name typed beside it; `fresh` starts a new conversation over the inherited one | The name box appears for `named` |
| Tick `fork the session rather than appending` | Always branches the conversation | The tick |
| Choose a Conversation | Sets the transcript preamble; `selected_artifacts` reads the artifact names typed beside it | The artifacts box appears |
| `+ Tool` | Adds a tool row set to `ask`; a row with no tool name is not written | A new row |
| `✕` on a tool row | Removes it | The row goes |
| A section of the form | Opens it | The pane swaps |

## The copy says what each field decides in the author's terms

| Where | String |
| --- | --- |
| Labels | `User prompt` · `System prompt` · `Function` · `Tools` · `Search path` · `Model` · `Arguments` · `Session` · `Conversation`, drawn uppercase |
| Placeholders | Function `claude-code, codex-cli, choose_option, …` · Tools `read_file, run_command` · Search path `./ops, $INHERITED` · Model `claude-sonnet-5, or claude-cli/sonnet to pin the route` · Arguments `{ "options": ["approve", "block"] }` · Tool choice `"auto"` · Provider options `{ "anthropic": { "cacheControl": true } }` |
| Tooltips | Prompt `{{.inputs.x}} interpolates; Link holds it in a file instead` · System `the system prompt for this call` · Tools `logical names resolved through the tool registry — an empty list drops the inherited ones` · Model `a bare id routes to whatever serves that family here — prefix it to insist on one route` · Search path `where a bare reference is looked up; entries may not themselves be bare` · Max steps `how many tool-use rounds one call may take` · Arguments ``bound as the function's `config` input; a reference here must be written {"$ref": …}`` · Tool choice and Provider options `passed through to the provider` |
| Link | `🔗 Link` · `🔗 Linked` · tooltips `hold this value in a file and reference it (WORKFLOWS.md §2.2)` and `hold this value inline instead of in a file — what you had before linking comes back` |
| Linked note | `spliced in where it is referenced — a copy, not a live link` |
| Preview | `what {reference} says` · `Reading…` · `Nothing readable at {path}.` |
| Reference held read-only | `a referenced value — edit it on the JSON tab` |
| Session | `not declared — its own stream` · `named — shared by every state using the name` · `fresh — override the chain and start new` · `a computed position` · name placeholder `review` · tooltips `which conversation stream this call joins` and `also the resource-bundle key — workspace and permissions` |
| Fork | `fork the session rather than appending` · tooltip `always branch, rather than appending when the position is still the head` |
| Conversation | `not declared` · `full_history` · `summary` · `fresh` · `selected_artifacts` · artifacts placeholder `plan_doc, critique` · tooltip `the transcript preamble injected into THIS call (SPEC §4.7)` |
| Function notes | `built-in human gate` · `{executor kind}` · `{executor kind} — turned off, so it is not registered` |
| Permissions | `+ Tool` · profile placeholder `profile — which effects are in scope`, offering `read-only` · `plan` · `full` · `default mode…` · modes `allow` · `deny` · `ask` · tool placeholder `tool name` · tooltip `remove` |

## The fields take the column's width, and long values scroll inside their boxes

- **Resize.** Every box fills the column. Paired controls, such as Session and its name or a profile and its mode, share one line; a tool row keeps its mode select at 92px.
- **Theme.** Borders, the fold's rule, the link toggle's accent and the issue colours are tokens.
- **Focus.** Tab follows the order above. Each `🔗 Link` comes right after its label, before its box.
- **Long or missing content.** Prompt, System and the JSON boxes resize vertically; in a reading they grow to their text. A one-line box scrolls its text. A missing value shows the placeholder while editing and nothing in a reading.

## The editor departs from the visual direction in three places

- Function names, tool names, model ids, profiles and modes are data typed or chosen in the app face.
- Field labels are an uppercase style of their own rather than `.app-label`, and the notes under a linked or referenced field take the same uppercase.
- `🔗 Link` is quieted with opacity and is an emoji glyph rather than a line icon.
