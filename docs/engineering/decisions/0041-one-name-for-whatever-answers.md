---
id: engineering/decisions/0041-one-name-for-whatever-answers
type: decision
status: accepted
updated: 2027-01-01
decides_for: [ui/surfaces/settings-models, ui/surfaces/settings-connections, ui/components/composer, engineering/contracts/settings-json, engineering/units/model-routing]
---

# 0041. One name for whatever answers: aliases, families, and `@a/b`

Mockups: the canvas [JaiRA local settings by capability](https://claude.ai/artifact/2UhgCVQji583mgvUukGEzR),
pages **Version 1, finished** (round 8) and **Alias editor, one form** (round 9). Where the two draw the
alias editor differently, round 9 is right. Steps 1 to 11 are built, and topodiff is on the same names (2027-01-01).

## The person's words

2026-12-31, over nine rounds of mockups:

> connections will be just for installing agents + engines + mcp servers + git + forges.

> every string can be used: a permission set name, a family name, an agent, an alias, and a route …
> a later permission should override an earlier one.

> first, it should have you choose the model (or alias or you can choose a model type …). Then, you should
> know what the rest of the parameters can be. … we should have one ui component for configuring an llm call

> if you're in a session and trigger a workflow via @some/image/workflow we already have a UI pattern for
> triggering a workflow which should be used.

> A family can be any combination of models/aliases/routes/families/etc as long as they have the same input
> and output signature.

## Decision

1. **An alias is a start and what is set over it.** It starts from a name (a model, alias, family, route, or
   several as `a/b`), from any model of a type, or from a workflow. It may set only part of a call.
2. **A family is a type and a list of lines**, "when x, then y", the last one "otherwise". `y` is anything
   whose signature is the family's: a name, `a/b`, or a list of its own.
3. **A signature is what goes in and what comes out.** `text` is a conversation in, text out; `image` is text
   in, an image out. A workflow joins one when its inputs are bound and one output, or an expression over its
   outputs, is the answer. That mapping is kept on the alias.
4. **`@a/b` lays b over a**, field by field. A later prompt or permission set replaces an earlier one. Every
   kind of name can be a piece, so names are unique across kinds.
5. **An @ counts at the start of a message**, unless the setting says anywhere. It moves the conversation and changes only what it names.
   Several ask several ([0040](0040-one-message-asked-of-several-models.md)).
6. **Lines are read before each message**, and the choice holds until that message is answered.
7. **A model field takes the same string.** `model: "opus_deep/checker"` in a step, a script, `smart`, or
   `ChatSettings.model` means what the @ means. What the call itself states is laid over it.
8. **Defaults are families**: `text`, `image`, `transcribe`, `speak` and the rest. A call that names no model
   asks its type's.
9. **A workflow named in a chat is a child run** on the same task ([0005](0005-connect.md)), drawn as one
   always is. The chat keeps its own model.
10. **Installing is Connections; models are Models**: Families, Aliases, Sources, Folders, Library, Advanced.

### How it is kept

```json
"models": {
  "aliases": {
    "opus_deep":  { "from": "claude-opus-5-6", "set": { "reasoning": { "effort": "high" } } },
    "checker":    { "from": { "type": "text" },
                    "set": { "system": "You check claims…", "prompt": "Check this: {{text}}", "permissions": "read-only" } },
    "illustrate": { "from": { "workflow": "docs/illustrate" }, "type": "image",
                    "inputs": { "subject": { "from": "text" }, "style": { "value": "flat, two colours" } },
                    "output": ".outputs.pictures[0]" }
  },
  "families": {
    "text":  { "type": "text",  "lines": [ { "when": { "left": "claude", "under": 10 }, "then": "local_coder" }, { "then": "everyday" } ] },
    "image": { "type": "image", "lines": [ { "when": { "gpu": "busy" }, "then": "illustrate" }, { "then": "image_final" } ] }
  }
}
```

- `when` is data, not an expression, so the page can draw it and say why a line did or did not match.
- A layer that states an alias's `from` replaces the alias below it whole: settings for one start may mean
  nothing for another. Otherwise layers merge by key as now. A family's `lines` replace.
- `models.presets` goes. See step 3.

## What the code does today, and what follows

- **Presets are expanded too far in.** `buildPromptExecutor` (`runtime/src/wiring.ts`) puts `withPresetModels`
  inside the repair loop, so a repair turn would read a family's lines again and could go to another model. It
  is also inside that function's answer memo (`options.memo`, which no app passes today): there an answer would
  be kept under a preset's name, and stay when the preset changes. Names have to be resolved **outermost**.
- **A model field naming a preset takes its model only**, and drops its settings. Decision 7 changes that, so
  a step that says `model: "coder"` starts getting `coder`'s high reasoning.
- **A preset's candidates share one configuration**, and are chosen once per session. Both end here.
- **`@` means three things**: files in JaiRA's composer (`composerCards.ts`), agents and models in Inklings and
  topodiff (the framework's `threads/src/mentions.ts`, which reduces an alias to a model id), and nothing in
  settings.
- **Ids with slashes already exist**: workflows (`docs/illustrate`), permission sets (`base/deny-all`), routed
  models (`claude-cli/opus`). So a stack is split by the longest name that exists, never at every slash.
- **Frozen workflows say `configRef`.** Snapshots cannot be rewritten, so it stays readable, as a name under
  the call's own `model`. Nothing new writes it.
- **Nothing made a picture** before step 12. No call in declarative-ai returned an image, and the framework's
  `image-models` selects, mattes, fills and reads depth.
- **Most of the rest exists**: `isSubschema` (declarative-ai `validate`) for signatures, each account's
  allowance (the service's limits board), free graphics memory (`hardware.ts`, NVIDIA only), `ChildRunLine` and
  `WaitPills`, the copies of 0040, and the framework's engine, hub and speech code.

## What must not go wrong

- **Permissions only move when the person moves them.** An @ that changes them shows in the Permissions chip
  before Send. In a workflow step, an alias's permission set may narrow what the step allows, never widen it.
  An @ in a comment someone else wrote never changes permissions.
- **A project's settings can redefine your alias.** A chip whose permissions come from the project's layer, and
  are more open than the chat's, says so.
- **Nothing falls through silently.** A line whose `then` cannot answer here is an error of that message, drawn
  as any failed turn is, naming the line and the reason. Going on to another is a condition someone wrote ("…can't answer here").
- **No circles.** A family or alias that reaches itself is refused when settings are read.

## Build order

Each step lands by itself and leaves every app working. A sibling's change lands and is pushed first, then
`siblings.json` is moved in the app that uses it. Work in worktrees cut from `origin/main`: the main checkouts
of JaiRA and mist-weaver-framework hold someone's unfinished work, and JaiRA's touches `Composer.tsx` and
`ChatThread.tsx`, which step 6 also changes. That work should land before step 6 starts.

| # | Step | Where | Needs | What you can see after it |
| --- | --- | --- | --- | --- |
| 1 | Names, stacks and signatures | declarative-ai | – | nothing |
| 2 | The layer that applies them | declarative-ai | 1 | nothing |
| 3 | The engines take it; presets move | JaiRA, Inklings, topodiff | 2 | a run says which name and line chose its model |
| 4 | One form for a call | framework, JaiRA, Inklings | – | the same form in every place |
| 5 | Families and Aliases | framework, JaiRA, Inklings | 3, 4 | Settings → Models as drawn |
| 6 | `@` in a chat | declarative-ai, JaiRA | 3 | `@opus_deep/checker …` works |
| 7 | A workflow by name | JaiRA, framework | 5, 6 | `@docs/illustrate …`, and the fitting editor |
| 8 | A family that picks a workflow, anywhere | declarative-ai, JaiRA | 7 | a step or script can ask `image` and get a workflow |
| 9 | Comments | framework, Inklings | 3 | the same names in Inklings |
| 10 | Engines, sources, folders, library | declarative-ai, framework, JaiRA, Inklings | – | Connections and Models in their final places |
| 11 | Speech by name | declarative-ai, JaiRA, Inklings | 5, 10 | `transcribe` and `speak` as families |
| 12 | Pictures | declarative-ai, framework, JaiRA | 5 | image families that answer |
| 13 | Pictures made on this machine | declarative-ai, framework, JaiRA | 12 | `image` with nothing sent out |

Steps 1, 4 and 10 depend on nothing and can go at the same time.

### 1. Names, stacks and signatures (declarative-ai)

- New, pure, browser-safe `packages/llm/src/names.ts`, replacing `presets.ts`:
  - parse `aliases` and `families`, strictly, naming the field at fault; refuse circles and mixed signatures;
  - one check for a new name against every kind (replaces `presetNameRefusal`, and the framework's `nameClash`
    in step 9), including a name that would change what an existing `a/b` means;
  - split `a/b/c` by the longest name that exists; an unknown piece comes back with the nearest match;
  - lay pieces over each other; drop a piece once later ones set everything it sets, so a conversation moved
    twenty times does not carry twenty names;
  - read a family's lines against a set of facts, returning the line that won and why each one before it did not;
  - read the stacks at the start of a message, separated by spaces or commas.
- The signature of each type as input and output schemas; a fit check over `isSubschema`, which must also
  explain a misfit in words.
- Route and model are separate fields, so `@openrouter` after `@opus` changes only the route.
- **Done when** every example in rounds 8 and 9 is a test, misspellings and refusals included.

### 2. The layer that applies them (declarative-ai)

- `withNames` in `packages/promptop`, replacing `withPresetModels`: outermost, so the memo's key and every repair
  turn see one resolved call.
- It fills the model, settings, system prompt and message template. The call's own fields win. A call can say
  its message is already wrapped, which the chat needs: a template wraps only the message that named it,
  while the instructions stay.
- Facts are a port the host fills: tokens going in, what comes with it, allowance left, graphics card, online, who
  asks, what just failed, what can answer here. One that is unknown never matches, and is reported as unknown.
- The result carries its trace: each field, and the name that set it.
- A name that comes to a workflow is refused here, by a clear message, where the host gives no way to run one (step 8).
- **Done when** a changed alias misses the memo, and a repair turn keeps its model while a fact changes.

### 3. The engines take it; presets move (JaiRA, Inklings, topodiff)

- JaiRA: `wiring.ts`, `service.promptWiring` and `service.modelParameters` use `withNames`. Inklings: `models.ts`.
  topodiff follows after step 11 (below). All three move to one declarative-ai commit.
- **Moved to step 5, found while building (2026-12-31):** the move of the files and of what ships. The Models
  pages of JaiRA and Inklings read and write `models.presets`, so moving the files here would leave both pages
  broken until step 5. Until then a preset is read as names each time (`presetsAsNames`), and nothing on disk
  changes.
- **The move, once, per settings layer**, reading the layers under it. This follows JaiRA's rule that nothing
  goes on reading an old form (as `permissionSetsMove.ts` did):
  - one model → an alias of that name;
  - candidates → an alias per candidate and a family that keeps the preset's name, so `configRef: "coder"` in
    frozen runs still works. `first-available` becomes "when … can't answer here"; `most-left` becomes "when …
    has more left than …";
  - `executors.default.prompt.defaults` → the alias `everyday` and the family `text`.
  The old block is kept in a file beside the settings file.
- What ships (`builtin/settings.json`, Inklings' `settings.ts`) is rewritten by hand, with its models brought up
  to date.
- The trace is kept in the call's record and drawn in the run's details.
- Docs: `settings-json.md`, `model-routing.md`, `WORKFLOWS.md`.
- **Done when** the models chosen before and after are the same for the same readings. With step 5: a copy of a
  real settings folder moves, and every task in it opens.
- **Left for later steps:** an alias that sets `permissions` or `tools` is refused in a workflow's step (step 6
  gives it the handler). Lines about the message's size, attachments, whether the graphics card is busy, being
  online, or an earlier failure ask about something JaiRA does not yet say, so they do not hold (step 5).

### 4. One form for a call (framework, then JaiRA and Inklings)

- `packages/settings-ui/src/call/`: one `CallForm` with the sections Prompts, Tools, Sampling, Reasoning, Output
  limits, Advanced. Switches turn Prompts and Tools on or off. What a model takes, and the tools and
  permission sets there are, come in as ports.
- It replaces `LlmConfigForm.tsx` (used by `ModelsPage`, `ExecutorTree`, `SchemaForm`), the call settings in
  `ModelAliases.tsx`, and the prompt, tools and model knobs in `OperationFields.tsx`. The old ones are deleted.
  Permission sets borrow `RailDetail` from the old file, so the rail moves too.
- The step editor keeps what the form has no word for: links, `$expr`, inputs, outputs, session.
- Beside it, three small forms: an image call, speech to text, text to speech. The two for speech are built; the one
  for a picture comes with pictures, at the end.
- **Done when** all of it is drawn in Electron and in JaiRA for Windows, side by side, and every step in the shipped
  workflows opens and saves without a change to its file.
- **Found while building (2026-12-31):** on Windows a text box reports its own unchanged words as it appears, so
  opening a step marked it changed, and would have asked where the copy of a built-in one goes. An edit that
  changes nothing in the document is now no edit (`editedText`, `stateForm.ts`).

### 5. Families and Aliases (framework, then JaiRA and Inklings)

- The framework's Models pane: Families (lines, nested lists, Try it) and Aliases (what it starts from, then
  the form that start allows). `aliasModel.ts` is replaced.
- The move step 3 describes, in the same change; then `@declarative-ai/llm/presets` and `withPresetModels` are
  deleted.
- "Try it" and "Right now … answers" ask the engine, so they run the code a real call runs: a channel
  `names:resolve` in JaiRA, a route in Inklings.
- JaiRA's Defaults section goes: defaults are the families named by type.
- Types nothing here can answer are listed with the reason and the way to fix it.
- **Done when** rounds 8 and 9's settings screens are matched in both windows, in light and dark.
- **As built.** The move is made where settings are first read (`modelNamesMove.ts`), a file at a time over what
  the layers below it say; the old blocks are kept in `settings.before-names.json`. A preset called what a route
  is (`local`) becomes `local_model`: `local/qwen` would ask it. A move that would not load is not made.
  The default executor's own call settings become the alias `everyday`, which the file's `text` asks, so they now
  apply only to a call that names nothing. The framework's old pane went when
  topodiff's page moved; `@declarative-ai/llm/presets` keeps what reads an old block. The tools section of an alias waits for step 6, and pictures' and speech's own for 12
  and 11. Of a line's conditions, JaiRA knows who asks, what can answer and what is left; message size,
  attachments, the graphics card, being online and an earlier failure are not told to it yet, and a line that
  asks about one does not hold, saying so in Try it.

### 6. `@` in a chat (declarative-ai, JaiRA)

- The composer's menu lists names first, then files; after a slash, what can go over it. Names win over files. A
  name nothing has stops Send, with "Use checker" and "Send it as plain words".
- On send the service, not the window, reads the stacks: it has the readings. The first moves
  `ChatSettings.model`; the rest fill `also`, which already takes any model string. A permission piece replaces
  the stack's bottom layer. The box's own earlier choices give way only for the fields named.
- `session.ts` passes `model` and `reasoning` on, so it needs only the "already wrapped" mark. The message keeps
  what was typed; the wrapped text shows under "as sent".
- The chips show where the chat is going before Send, and "From here: opus_deep with checker" marks the move.
- A conversation's first message starts a task (`startTask`), and every later one goes through `chat:send`.
  Both read the stacks, so an @ typed on the phone works before its menu is drawn.
- **Done when** round 8's five chat screens are driven by script in both windows, with a model switch in the
  middle of a conversation between two providers.
- **As built.** The window asks `chat:names` for what the menu lists and `chat:asked` for where a draft goes; the
  same function (`askedByNames`) reads the message when it is sent. `withNames` takes the @s off and wraps the
  message as the call is made, so `session.ts` is as it was and the record keeps what was typed.
- A name that is a whole start (an alias with its own model, a family, an agent) takes the place of the start
  before it; what was laid over that one stays. So `@other_coder` after `@opus_deep/checker` asks
  `checker/other_coder`.
- A chip changed while an @ is typed has the last word on its own field: the @s leave the box, and what else they
  brought is kept. A chip about something they do not say is changed under them, and they stay.
- One of several models named alone goes on, and the others stop (`chat:send` answers `goesOn`).
- A chat runs under the permission set its chip shows: a name's set is taken when the name is said, not read again
  from a family's line later. Under a set that asks nobody, the line and the chip say so before Send.
- The @ is tinted in the sent message, not while it is typed: the box is one plain text in both windows.

### 7. A workflow by name (JaiRA, framework)

- A workflow's id, or an alias that starts from one, goes to `connectTask` for this conversation: what
  `start_task` does, asked by the person. It is recorded as such, so `ChildRunLine`, the nest and the pills need
  no change beyond a line with no model call above it.
- Its answer is kept as the answer to that message, so the next reply knows of it.
- Inputs it still needs are asked in the box before Send: a choice as buttons, the rest by "All its inputs…".
- The fitting editor: Acts as, Its inputs, Its answer. It is the alias's own page, and opens from a family's
  line; there it saves an alias.
- A family chosen in a chat may now come to a workflow.
- **Done when** round 9's screens 5 and 9 to 12 work, and a stopped, failed and resumed child each read correctly.
- **As built.** `session.ts` starts it with `start_task` in place of asking a model, so the line, the nest and the
  pills are the ones a started task already has, and a task remembers the message that named it (`TaskMeta.named`).
  Somebody's own `session.ts` in a layer above, which does not read `settings.run`, would send the message to a
  model instead.
- The answer is told to the next reply, not drawn as one: `withNamedRuns` puts what each has come to before the
  next message, once for each time its standing changes, and the message says "Sent with what release/notes came
  to" under it. One that waits for a person shows its waiting line and pill, as any started task does.
- It is asked alone: another @ beside it is refused, and so is a permission set laid over it. What `set` the alias
  has is what the workflow's steps use, field by field, where neither they nor the names they ask say (`unsaid` of
  `withNames`).
- The menu leaves out `session`, `system/*`, `improve/*` and what is turned off.
- `chat:names` gives the signatures where it is asked for them, and the page works out the fit with the library's
  own `workflowFit`. A family's line takes a workflow that fits as it is by its id; one that does not is fitted
  under the lines and kept as an alias, in one write with the line.
- Scripts: `run-names.mts` (the chat) and `model-names.mts` (the page), in both windows.

### 8. A family that picks a workflow, anywhere (declarative-ai, JaiRA)

- The risky one: a prompt call inside a run that becomes a child workflow. Start with a trial of one step asking
  `image`, with a run that is stopped and resumed halfway, and settle how it is journaled before building more.
- `withNames` gets a port that runs a workflow; the host supplies it. Its answer passes through the alias's
  `output` and is checked against the type.
- A workflow that reaches a family that reaches it again is refused by depth.
- **Done when** the same family gives the same answer from a chat, a step and a script.
- **As built.** The trial asks a text family, since pictures come last; what answers a picture differs only in its type.
- **How it is journaled.** The workflow is a task of its own, filed under the step that asked and working in that
  step's folder. The task is the record of the call: `TaskMeta.named.call` keeps which call of which instance it
  answers. A run stopped and taken up again makes the call once more, finds that task, and goes on with it, or reads
  its answer if it ended meanwhile. Nothing of it is in the run's own journal but the mirrored entry and end that any
  started task has.
- Stopping the run stops what answers it. Closing the app stops neither: both go on when it opens.
- `withNames` takes `workflows` (`WorkflowPort`: a signature, a run, and how `output` is worked out). The answer is
  checked against the type asked: text must be text; for a shape, the value, the workflow's only output, or the
  value as the shape's only property. Such a call is never answered from the memo.
- Five deep is the most: past it the call fails naming each workflow on the way.
- A failure of the workflow is the step's failure, with its reason. One stopped by hand fails the step.
- The command line's `jaira run` starts no workflow for a step: the call fails saying that the app does.
- A scripted run (`fake`) follows a name that comes to a workflow, and no name that comes to a model.
- In the window the call is a row with the task's own line under it (`InstanceNode.made.call`), so its question is
  answered there, and Outputs → Who answered says "the workflow release/cover".
- Script: `step-names.mts`, in both windows. Tests: `stepByWorkflow.test.ts`, and `askByNameReal.test.ts` against a
  real server.

### 9. Comments (framework, Inklings)

- `mentions.ts` resolves through `names.ts`. An agent file becomes a piece: its instructions, permissions, what
  it sees, and its usual model underneath. The dispatcher stays for a mention that names no agent.
- A session keeps its whole stack, not only a model. Comments already answered stay as they are.
- Settings → Comments gains "Where an @ counts": at the start, or anywhere. At the start, a comment with one
  further in says that no one was asked.
- Claude's "latest" versions come from the library's catalog, not the table written in `mentions.ts`.
- **Done when** round 8's Inklings screen works, and a comment by someone else cannot change permissions.
- **As built.** The framework's `threads/stacks.ts` reads an @ with the library's own resolver over the
  app's `Names`. The older `@who/with` reading went when topodiff moved.
- An agent with no name over it asks its usual model. One agent answers: a later one takes an earlier one's place.
- A tab keeps `stack`. A reply with no @ reads it again, so a family's lines count each time. A tab from before
  this keeps its model and its agent's own permissions.
- The set a comment's names come to is the set the answer's turn is held to. Inklings refuses a name that says
  `permissions` in any call that is not an answer in a thread.
- **Somebody else's comment.** Going on in a thread it began, the agent's own permissions hold whatever its names
  say. An @ of the writer's own there starts from the agent alone.
- An @ that is nearly a name (`@editor/opsu`) is a failed answer beside the comment, with what was meant.
- **Where an @ counts** is part of the library's `Names` (`counts`), so the box, the engine and the call agree.
  Inklings keeps it in `mentions.counts` (Settings → Comments), JaiRA in `conversations.mentions` (Settings → Runs
  → Conversations); both start at the start. Anywhere, one that is a person's, a file's or in code stays words, and
  nothing is read in the files that go with a message.
- A bare Claude name (`opus`) means the catalog's newest, on the route `@claude` asks.

### 10. Engines, sources, folders, library

- Connections: an engine is a tile with Install and ▾ for a particular build, as an agent is. Speech engines are
  tiles too. Downloading a model leaves this page.
- Models: **Sources** is today's Catalog with each source's key; **Folders** is where models are loaded from and
  installed to; **Library** is everything here, with filters that also show what a source could add, and installs
  it.
- New in `llm/src/engines`: folders besides Hugging Face's cache, and models other apps already have (Unsloth
  Studio, ComfyUI's `extra_model_paths.yaml`), read and never written.
- **Done when** every job in today's `Engines`, `Hub`, `EngineOptions` and `Speech` has a place, checked one by one.
- **As built.** The framework holds what both apps draw: `settings-ui/library` (Sources, Folders, Library),
  `enginesModel.ts` (an engine's row or tile) and, for an app in the panels' look, `EngineRows.tsx` and
  `ConnectionSources.tsx`. JaiRA draws its own `EngineRows` and `SourceRows` from the same models.
- Where each job went:

  | Was | Is |
  | --- | --- |
  | Install llama.cpp, whisper.cpp or audio.cpp; a particular build; use, remove | Connections → Engines: the tile's Install and ▾, the row's builds |
  | Use a program somewhere else | Connections → Engines → Another engine: its whole path, started once to see that it answers |
  | Serve and stop a model; its launch options | Models → Library: the model's row, "How it starts…" |
  | Dictate or read aloud with a model, its voice, "Try it" | Models → Library: the model's row |
  | Search Hugging Face, a repo's files, its gate, its page; download, resume, cancel | Models → Library → Can be installed here |
  | Delete a model | Models → Library: the model's row, for one in a folder the app may write |
  | Keys, a local server, the weights | Models → Sources |
- `models.folders` keeps the folders: `load` is added up over the layers, `install` is the nearest one's. Another
  app's folder and a folder of a person's own are read and never written, so what is in them gets no Delete.
- Hugging Face takes a token the app keeps (`HF_TOKEN`), else the machine's own.
- One local model is served at a time, as before. An alias of one that is not being served says so.
- A route that fails its check is reported on Models, where its key is. Routes are under Advanced.
- Script: `engines-library.mts`, in both windows. Inklings was pressed through in a browser.

### 11. Speech by name (declarative-ai, JaiRA, Inklings)

- `models.speech` holds one server per task. It becomes named routes, so two voices can be two aliases, and is
  moved like presets were. Dictation asks `transcribe`; reading aloud asks `speak`.
- **Done when** both still work in both windows after the move, and a family switches between two voices.
- **As built.** `models.speech.<name>` is one speech model and how it is served, asked for as `speech/<name>`
  (`speech/kokoro-82m`). A voice, a speed and a language are an alias's (`narrator`, `dictation`); the families
  `transcribe` and `speak` say who does each. `llm/src/names/speech.ts` holds what every app needs of it.
- Each speech model served has a server of its own, so two can run at once, and another voice restarts nothing.
- Use for dictation, or for reading aloud, writes the model, an alias of it, and the family's last line. Stop takes
  the family out of the layer being edited and leaves the model and its aliases.
- A line for reading aloud may go by how much there is to read: `tokens` is taken as a quarter of its characters.
- A name that answers in sound is left out of the @ menu of a chat and of a comment.
- Speech models, the aliases that start from one and the two families stay on this machine when settings sync.
- The move: `models.speech.transcribe` and `.speak` become the above, over the same servers and ports; what they said
  is kept in `settings.before-names.json`, beside the presets where a file had both.
- topodiff took the new shape with its names, below.
- Script: `speech-names.mts`, in both windows, over a stand-in for audio.cpp. No real model was heard. Inklings was
  pressed through in a browser the same way.

### topodiff, before step 12

- Asked for on 2027-01-01: "before step 12, we should make sure that topodiff uses this same system as well".
- **As built.** `host/src/names.ts` holds its names. It ships two families: `review`, which groups a change, names
  threads and answers in them, and `text`, which is `review`. A review keeps the name it was started with, and
  each call reads it again.
- Its comments are read as Inklings' are, with one agent, `claude`, that has no tools. `permissions` and `tools` in
  a name are refused in words. When `review` groups, a name's instructions are not used: that step has its own.
- Its settings have the same Models and Connections pages. The one thing of its own is what a new review starts with.
- `defaultModel`, `models.presets` and the two speech servers are said as names once, when the settings are read; what
  they said is kept in `settings.before-names.json`.
- An agent whose tools can't be turned off (Codex, Antigravity, Muse) is sent nothing, as before, and says so when named.
- **What went with it.** The framework's preset pane, its Local engines, Hugging Face and Speech cards, and the
  `@who/with` reading; `MentionContext.names` is now required. The @ menu also finds a model by its short name
  (`@gpt`) where only its whole id says which it is. Inklings' Agents page refuses every taken name before the save does.
- **Found on the way.** JaiRA's tests could start the Agent SDK's Claude on the person's own sign-in, and one run
  signed it out. `test/setup.ts` now gives every test a Claude folder of its own.

### 12. Pictures (declarative-ai, framework, JaiRA)

Walked through with the person on 2027-01-01, then asked for: "Do step 12, then stop".

- **Where it can be asked.** `@image a red fox` in a chat is answered by a picture in the conversation, and the
  next message goes back to the chat's own model. A step or a script whose output is declared a picture (a blob whose
  `contentMediaType` is `image/*`) asks `image`; one that is also given a picture asks `image_edit`.
- **Who makes it.** OpenRouter and OpenAI: "lets start with existing providers". A model whose catalog row says it
  gives pictures answers `image`; one that also writes is `text` where text is asked for.
- **The call** has a prompt, the pictures it starts from, and the settings its model takes: shape or size,
  resolution, quality, background, format, seed. A setting a model does not take is refused before anything is sent.
  Nothing is tried a second time by itself once a provider may have charged for it. It can take minutes and be stopped.
- **Its cost** is what the provider says it charged, else what the catalog's prices come to, else "unknown": never 0.
- **Its place.** A picture is kept as a file, and the record holds its path, type and hash, never its bytes. A run
  that was stopped picks up with the picture it has, without paying for it again.
- **One or many is the signature's.** `image` is one picture. `image[]` is a signature of its own, for an alias or a
  workflow that gives a list; where one is wanted, its output is written `…[0]`.
- **An input's default may be an expression**: `"picture": { "default": { "$expr": ".session.images[-1]" } }`. It works on
  any alias. What is sent with the message wins over it; the composer shows what it picked, and it can be taken
  off; with nothing found the message fails and says what is missing. A step has no chat, so there it finds nothing.
- **A picture and a text model.** One attached to this message is sent. One already in the chat, made or attached, is
  sent only when it is named with an @; otherwise the model is told that it is there. A model that can't see pictures
  fails the message and says so.
- **An agent asks for one with `start_task`**, under that tool's own permission: JaiRA ships a one-step workflow
  that asks `image`. There is no new tool.
- Inklings and topodiff say, as they do now, that they can't answer with a picture.
- **Done when** the same `image` family gives a picture from a chat, a step and a script, with its cost.
- **As built.** The call is declarative-ai's `llm/pictures.ts`, and which models answer it, with which settings and at
  what price, is its catalog's. JaiRA ships two families, `image` and `image_edit`, which ask OpenRouter where its key
  is there, else OpenAI, and one workflow, `picture`.
- A message says its pictures in words (`pictureLine`), so a model, the record and a copy all read the same, and the
  conversation draws them. What made one and its cost come from the record beside it (`ChatThreadView.made`).
- A picture is kept among its task's artifacts, under `pictures/`; one a person attaches, in `attached/` beside the
  tasks. The engine reads and sends only what is kept in one of the two.
- A prompt whose only output is a picture asks for one without saying so again in its operation.
- **A call cut off in flight is asked again** when its run is picked up, and may be paid for twice: a provider has no
  name for a picture it was making. One that came back is not.
- **Found on the way.** The thread showed a message without the @name it was sent with. OpenAI had no row in Sources,
  and so nowhere for its key.
- Script: `pictures.mts`, in both windows and at a phone's width, over a stand-in for the provider. One real picture was
  asked of each on 2027-01-01, in a chat in Electron: OpenRouter's (`gemini-nano-banana-3`) said it charged $0.040, and
  OpenAI's (`gpt-image-2.6-sunburst`, at low quality) came to $0.025 by the price list. Each was then given
  its own picture to change, once: $0.041 and $0.033. In JaiRA for Windows only the stand-in was asked.

### 13. Pictures made on this machine

Not built, and step 12 must not stand in its way.

- What is missing: an image engine among the builds, models made of several files, sharing the graphics card with a
  text model, and the settings such a model has (steps, guidance, LoRAs).
- What step 12 leaves ready: a source of pictures may take minutes, say how far it is and be stopped, and each model
  says which settings it takes. The `local` route can already ask any server that speaks OpenAI's image format.
- A ComfyUI graph is a workflow with inputs and outputs, not a model. Upscaling, video, music and 3D wait for it.

## What the person decided about it

2026-12-31, "do everything in order":

1. **Pictures are left for the end.** Steps 1 to 11 are built in order; step 12 waits for the person's word.
2. **The mapping is kept on an alias.** "on an alias is fine."
3. **A chosen model that can't answer is an error.** "it should error. i think we already have ui for what happens
   when a message/turn errors": that UI is used, and nothing new is drawn. "…can't answer here" stays a condition
   someone may write.
4. **A model field brings the alias's settings**, "correctly applying overrides to the alias settings": what the
   call states is laid over what the alias states, field by field.
5. **Where an @ counts is a setting**: "I think there should be an option to set the behavior". At the start of a
   message only, or anywhere in it. It is one of the framework's comment settings, so every app has it. It starts
   as "start" in JaiRA and Inklings and as "anywhere" in topodiff, which is what each was going to do.

2027-01-01, about pictures:

6. **Providers first, local later.** "lets start with existing providers"; "i want local pictures and we should make
   sure the design supports them".
7. **One or many is not a rule of its own**: "an alias has a signature as does a workflow, so the signature can be one
   image or many. If you're asking specifically about the image alias, one makes sense."
8. **A default may be an expression**, "something like `session.images[-1]`".
9. **A picture reaches a text model when it is asked for**: "Perhaps the user should have to send it to the text model
   via an @ reference?"
10. **No new tool for agents**: "there is already a start_task/start_workflow tool which should be able to be used".
