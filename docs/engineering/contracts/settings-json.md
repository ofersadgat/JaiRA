---
id: engineering/contracts/settings-json
type: engineering-contract
status: shipped
updated: 2026-12-31
visibility: public
kind: format
owned_by: [engineering/units/project-config]
consumers: ["@jaira/persistence project.ts loadLayeredConfig, openSharedProject and initProject", "@jaira/app main service.ts files:hiddenReport and files:whyHidden, from each layer's files.hidden", "@jaira/runtime callNames.ts namesIn, and wiring.ts defaultExecutorTree's start-time check", "@jaira/app main index.ts, the window frame through AppService.windowAppearance", "@jaira/persistence workflowRefs.ts, workflows.ts and lifecycle.ts through workflows.path", "@jaira/app main service.ts config:read, config:write and every run it starts", "@jaira/runtime modelRoutes.ts, executors.ts, agents.ts and policy.ts", "@jaira/cli runs and task commands", "the renderer Settings panes, through config:read and config:write", "people editing settings.json by hand"]
since: 2026-07-17
siblings: [engineering/contracts/user-settings-json, engineering/contracts/secret-sources, engineering/contracts/jaira-layout, engineering/contracts/artifact-destination-template]
---

# settings.json

`settings.json` is the committed JSON document that says how a project's runs are routed, executed, stored and constrained, and how the app looks, shipped once in the built-in layer, written once in the shared root and optionally again in a project, each laid over the one below — and again, with the same schema, as one machine's own (`machine-settings.json`), a project's on one machine (`.jaira/settings.local.json`), the person's own `personal-settings.json` ("Just you") and the person's for one project, laid over all of them in that order.

## A caller reaches for settings.json when a choice should travel with the project, and never for a secret or a preference

**Use when.** Configuring model routes, aliases and families, the default executor tree, agent runtimes, the defaults of the functions JaiRA ships, artifact placement, storage modes, the exec environment, the workflow search path, the Files tree's hidden list, the MCP servers agents are handed, or how the app looks (`appearance`). Reading the configuration a run will use: parse the merged document with `parseConfig(mergeConfigLayers([builtIn, base, project, machine, projectMachine, you, projectYou]))`, or read `Project.config`.

**Do not use when.** Storing a credential value: name it in a `credential` field and store it through [secret-sources](secret-sources.md). Recording the window's own state — pane sizes, folds, read marks, the log policy, the open projects: [user-settings-json](user-settings-json.md). Deciding where the files live: [jaira-layout](jaira-layout.md). Saying what a command may run: that is a line under the `shell` tool of a permission set ([tool-policy](../units/tool-policy.md)).

## The shape is one object per layer, merged before it is parsed

### The seven layers merge key by key, weakest first, and only the merge is validated

Least to most specific, compared person first, then machine, then project (the person's design of Settings' path, 2026-11-17):

| Layer | File | Whose |
| --- | --- | --- |
| Built in (`system`) | `$SYSTEM/settings.json` | what JaiRA ships; read-only |
| Shared (`base`) | `<base>/settings.json` | every project on this machine reads it; kept in step with the machines it is paired with, but for what is the machine's own ([decision 0026](../decisions/0026-settings-follow-the-person.md)) |
| The project (`project`) | `<project>/.jaira/settings.json` | committed with the checkout |
| The machine (`machine`) | `<base>/machine-settings.json` | this machine alone; never synced, never in a checkout |
| The project on this machine (`projectMachine`) | `<project>/.jaira/settings.local.json` | this workspace — one folder on one machine; ignored by the `.gitignore` template, which `config:write` back-fills into an older `.gitignore` before the file is first written |
| Just you (`you`) | `<base>/personal-settings.json` | this person, on this machine and the machines it is paired with (decision 0026); never in a checkout |
| You in the project (`projectYou`) | `<base>/projects/<key>/personal-settings.json` | this person, for one project, on this machine and the machines it is paired with (decision 0026, amended 2026-11-18) — a clone with no remote keeps it on its machine; `<key>` is the project's repository identity with every character but `A–Z a–z 0–9 . _ -` made `_` (`github.com/me/atlas` → `github.com_me_atlas`), the same for every clone of it; a clone with no remote is keyed by its folder's name and a hash of its path (`projectSettingsKey`) |

A layer that follows the person brings its files with it: the permission sets, workflows and prompts in Shared's root, in `<base>/personal/` (Just you's) and in `<base>/projects/<key>/` (yours in the project) are kept in step with the paired machines file by file, as its settings are piece by piece. The machine's two layers keep theirs, `<base>/machine/` and `<project>/.jaira/local/` ([decision 0026](../decisions/0026-settings-follow-the-person.md), amended 2026-11-18; [jaira-layout](jaira-layout.md)).

The built-in layer is `$SYSTEM/settings.json`: `packages/shared/builtin/settings.json`, copied to `dist/builtin/` by both bundlers and found by `jairaBuiltInPaths().settingsFile` ([decision 0006](../decisions/0006-built-in-layer.md)). It is read-only: nothing writes it, no `ConfigLayer` names it, and editing a value it holds writes that value into the layer being edited. Any layer may be absent; with all absent the configuration is `defaultConfig()`. `loadLayeredConfig` merges them in the order above (`layerFilesOf`); the shared root opened as a project merges built in, its own file, the machine's and the personal one, with no project layer between (its paths name the base's own files for the project's two, each read once). `config:read` returns the built-in document as `ConfigView.system` and each layer's beside it (`base`, `project`, `machine`, `projectMachine`, `you`, `projectYou`, with their files), and `config:write` validates a layer merged with all the others — a layer under or over every project (Shared, the machine's, Just you) with each open project's own three laid in. The machine's own blocks (`execEnvironment`, `engine`, `updates`) are read from whichever layer states them; About writes the update track and the engine's hosting to the machine's layer and takes them out of Just you, where they were kept before it existed. The personal layer is a file of its own rather than a key of `user-settings.json` because that file has its own whole-file writer, and two writers of one file overwrite each other.

`config:read` and `config:write` take `project` — which project's three layers (`SHARED_SESSION`, `shared`: none) — and `machine`, another machine's id: the request is answered on that machine (`Federation.route`), so a paired machine's layers are read and written where they live. An engine that predates the machine's layers answers without `machineFile`, and Settings does not write those layers through it.

What ships in it:

```json
{
  "models": {
    "aliases": {
      "opus_deep": { "from": "claude-opus-5-6", "set": { "reasoning": { "effort": "high" } } },
      "sol_deep":  { "from": "gpt-6.2-sol", "set": { "reasoning": { "effort": "high" } } }
    },
    "families": {
      "text":   { "type": "text", "lines": [{ "when": { "canAnswer": "claude-cli/default" }, "then": "claude-cli/default" }, { "when": { "canAnswer": "agent" }, "then": "agent" }, { "then": "claude-sonnet-5-6" }] },
      "simple": { "type": "text", "lines": [{ "when": { "canAnswer": "claude-haiku-5-5" }, "then": "claude-haiku-5-5" }, { "then": "gpt-6-luna" }] },
      "coder":  { "type": "text", "lines": [{ "when": { "left": "sol_deep", "moreThan": "opus_deep" }, "then": "sol_deep" }, { "then": "opus_deep" }] }
    }
  },
  "functions": { "smart": { "model": "simple" } }
}
```

`planner` and `agent` ship too. No default model: what answers a call that names nothing is the family `text`, and `executors.default.prompt.defaults` is not written.

`mergeConfigLayers(docs)` folds `mergeConfigDocuments(under, over)` from the weakest layer up, an absent (`undefined` or `null`) layer counting as empty. Each step:

- A plain object in both layers merges key by key, recursively.
- An array, a scalar or `null` in the project replaces the base's value, except `files.hidden`.
- `files.hidden` in both layers CONCATENATES, the base's rules first. It is a list of rules applied in order, last match wins, so a layer's list is what it adds and a layer takes a rule back with `!pattern`.
- `agents.genericCli` merges by entry `name`, an absent name counting as `generic-cli`: a project entry with a base entry's name merges into it in the base's position, and a new name is appended.
- A layer that is not a plain object yields the other layer.

`inheritedDoc(view, layer)` is the merge of the layers weaker than `layer`; `statingLayer(view, path, below?)` is the strongest layer (below a given one) whose document states a dotted path, or `"built in"`; `inheritedValue` pairs the two, and is what a Settings row's "instead of … from …" line reads.

### The top-level keys are twenty blocks, and an unknown top-level key is ignored

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `models` | object | no | how each route prefix is reached, and the names a call may go by |
| `executors` | object of operation nodes | no | sparse overlays over derived executor trees; only `executors.default` is used |
| `artifacts` | object | no | where artifact bytes land and when a producer asks first |
| `storage` | object | no | whether each concern is also written to files beside the database |
| `memo` | object | no | `{enabled?: boolean}`, default `false`; parsed and read by nothing |
| `execEnvironment` | `"windows"`, `{wsl: non-empty string}`, or `{container: non-empty string, user?: non-empty string, from?: "devcontainer" \| "docker"}` | no, default `"windows"` | where commands, git and agents run. A container is a workspace's own ([0027](../decisions/0027-open-anywhere-and-project-setup.md)): its setup writes it into `.jaira/settings.local.json`, and only the commands JaiRA runs (`shell`, `run_command`, setup steps) go in through `docker exec` (as `user`), the workspace at the same path inside; git, the files and the agents stay on the machine. Mac and Linux. With `container` present, `wsl` beside it is ignored; other keys are ignored |
| `agents` | object | no | the agent runtimes this project registers |
| `workflows` | `{path?: string[]}` | no | the search path a bare workflow reference walks |
| `files` | `{hidden?: string[]}` | no | the Files tree's shared hidden globs |
| `integrations` | `{forges?: object, oauth?: object}` | no | connections to forges, one per host ([decision 0004](../decisions/0004-remote-review.md)), and the OAuth apps a forge sign-in uses, see below; left out of the file `initProject` writes, so the shared root's connections are not shadowed |
| `autopilot` | `{askBelow?: number}` | no, default `{askBelow: 0.2}` | how sure a fast-forward's controlling conversation must be before its answer stands in for the person's ([decision 0005](../decisions/0005-connect.md) §6); `0`–`1`, `1` never answers for you and `0` always. It is no workflow's threshold and names no workflow input. Left out of the file `initProject` writes, because it is a person's setting and belongs in the shared root |
| `limits` | `{retryOnReset?: boolean}` | no, default `{retryOnReset: true}` | whether "Try again at …" starts checked on a message or a run the provider refused because the account ran out ([usage-readings](usage-readings.md)); a message sent while the account is KNOWN to be spent always waits for the reset. Left out of the file `initProject` writes, for the reason `autopilot` is |
| `archive` | `{auto?: boolean, keepLatest?: number, failedAfterDays?: number, succeededAfterDays?: number}` | no, default `{auto: true, keepLatest: 5, failedAfterDays: 2, succeededAfterDays: 1}` | when finished tasks are archived by themselves ([decision 0014](../decisions/0014-archived-tasks.md)): per project, the latest `keepLatest` finished tasks stay on the board whatever their age; past those, one that did not succeed (failed or canceled) is archived `failedAfterDays` after it finished and one that succeeded `succeededAfterDays` after. Each number is 0 or more. Conversations and JaiRA's own tasks are never archived by this |
| `updates` | `{channel?: "stable" \| "nightly"}` | no, default `{}` | the release channel the app follows ([decision 0011](../decisions/0011-releases-updates-plugins.md) §5); absent, the running build's own channel. Switching installs the other channel's newest version at the next check, even when it is older — which is how nightly goes back to stable. Any other channel is refused |
| `engine` | `{separateServer?: boolean, keepServerRunning?: boolean}` | no, both off | where the desktop runs the engine ([decision 0012](../decisions/0012-local-server.md) §5): off, in the window's own process; `separateServer`, a separate `jaira serve` it connects to; `keepServerRunning`, that server outlives the desktop, and means nothing without `separateServer` |
| `functions` | object | no, every default | each shipped function's defaults, by the function's name; below. Left out of the file `initProject` writes, for the reason `autopilot` is |
| `mcp` | `{servers?: object}` | no, default `{servers: {}}` | the MCP servers every agent run is handed, by the name their tools are called under; below ([mcp-servers](../units/mcp-servers.md)) |
| `appearance` | object | no, every default | how the app looks — mode, palette, board options, typography, the conversation's layout, the editors and the renderer choices; below. Usually stated in the personal layer, and left out of the file `initProject` writes |
| `permissions` | `{layers?: {[bucket]: string[]}}` | no, default `{layers: {}}` | each bucket's STANDING layers ([decision 0023](../decisions/0023-overlays-and-scopes.md) §2.6 step 2, §7.3); below |
| `events` | object of `{enabled?: boolean, branches?: string[], remotes?: {[remote]: boolean}}`, by event name | no; the built-in layer states every event, on | which events start tasks ([decision 0010](../decisions/0010-git-tools-and-events.md)): an event a layer does not state is off, and a stated one with no `enabled` is off. A name that is not an event is refused, naming the events there are; `branches` (non-empty branch globs, absent for every branch) and `remotes` are allowed only on a `git.*` event |

### A route block's allowed fields follow from its key

`models` holds `routes`, `aliases`, `families`, `speech` and nothing else that is read; another key is ignored.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `models.aliases.<name>` | object | no | a name for where a call starts and what is set over it ([0041](../decisions/0041-one-name-for-whatever-answers.md)): `from` is a model id or another name (`"opus"`, `"coder/terse"`), `{type}` or `{workflow}`; a workflow's has `type` (what it acts as), `inputs` (each `{from: "text"}`, `{from: "files"}` or `{value}`) and `output` (`.outputs.notes`, or an expression); `set` is the call's settings, for a workflow what its steps use where they say nothing, each of them checked by declarative-ai's `parseAlias`. An alias whose `from` a stronger layer states is that layer's whole; otherwise the layers' `set` merge field by field |
| `models.families.<name>` | object | no | a name that chooses: `type`, and `lines`, read in order at each message: the first whose `when` holds gives its `then`, and the last has no `when`. A stronger layer's `lines` replace. The family called `text` answers a call that names nothing, where the default executor has no model |
| `models.routes.<key>` | object | no | one route; `<key>` is `anthropic`, `openrouter`, `local` or `embedded`, and a field not listed for that key is refused |
| `….enabled` | boolean | no, default on | `false` makes the route unusable without deleting it; all four keys |
| `….credential` | non-empty string with no whitespace | no | the secret NAME the key is resolved under; `anthropic`, `openrouter` and `local`. Absent on a remote route means the chain is asked for `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` |
| `local.baseURL` | non-empty string | no | the OpenAI-compatible base URL, version path included |
| `local.headers` | object of strings | no | extra request headers |
| `local.supportsStructuredOutputs` | boolean | no, default true | a ceiling on sending `json_schema` response formats |
| `local.serve` | object | no | how to start the server when nothing answers; absent means attach only |
| `local.serve.command` | non-empty string | yes | the server executable |
| `local.serve.args` | string array | no | its arguments |
| `local.serve.env` | object of strings | no | extra environment |
| `local.serve.readyUrl` | string | no | polled until it answers; defaults to `${baseURL}/models` |
| `local.serve.readyTimeoutMs` | number | no | how long to poll |
| `embedded.weights.<modelId>` | object | no | the weights loaded for a provider-native model id |
| `….modelPath` | non-empty string | yes | the GGUF path, or a split model's first part |
| `….contextSize`, `….sequences` | number | no | dropped silently when not a number |
| `….gpuLayers` | number, `"auto"` or `"max"` | no | carried through unchecked |
| `models.folders` | object | no | folders of models besides the ones JaiRA finds by itself (Hugging Face's cache, LM Studio's, Unsloth's, ComfyUI's, Stable Diffusion WebUI's): `load`, a list, each layer's added to the others'; `install`, the one new models are put in. Each a whole path, or `~/…`. This machine's own: never sent to another machine (`isMachinePiece`) |
| `models.speech.<name>` | object | no | a speech model served on this machine, asked for as `speech/<name>`, as Settings → Models → Library writes it (`speech:use`, the framework's `speechSettingsFor`); a field not listed is refused. Dictation asks the family `transcribe`, reading aloud `speak`. A file that says `speech.transcribe` or `speech.speak` is moved (`modelNamesMove.ts`). This machine's own: never sent to another machine (`isMachinePiece`) |
| `….kind` | `"whisper"` or `"audiocpp"` | yes | the engine that serves it; only `audiocpp` reads aloud |
| `….model`, `….baseURL` | non-empty string | yes | the model's path in Hugging Face's cache, and the loopback URL its server answers on |
| `….entry`, `….modelId`, `….voice` | non-empty string | no (`modelId` yes for `audiocpp`) | the catalog entry, the id audio.cpp serves it as, and the voice read in when neither the call nor an alias names one |
| `….serve` | object | yes | `command` (required), `args`, `path`, `cwd`, `env`, `config` (required for `audiocpp`, with `--config` in `args`), `readyTimeoutMs`, `idleStopMs` |

### An executor is a tree of nodes, strict about every field that is present

Resolving an overlay into a tree and what each level does belong to [executor-tree](../units/executor-tree.md). Every node below may also carry `steps` and `scopes`.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `executors.<name>` | operation node | no | `<name>` may not contain `/`, because it is a model prefix |
| operation `kind` | `"operation"` | no | any other value is refused |
| operation `description` | non-empty string | no | one line for the Settings screen |
| operation `function` | function node | no | the function half |
| operation `prompt` | prompt node | no | the prompt half; with no `kind` it is a router |
| function `kind` | `"function"` | no | |
| function `rules` | non-empty array of rules | no | ordered, last match wins: `everything` or `*`, `nothing`, `+name`, `-name`, and a bare name meaning `+name`; absent means everything |
| router `kind` | `"router"` | no at the top of `prompt` or `fallback`, where it is the default | |
| router `defaults` | object of JSON values | no | call settings applied before dispatch |
| router `routes.<prefix>` | prompt node | no | `<prefix>` may not contain `/`; a node here with no `kind` is a leaf whose prefix names it |
| router `fallback` | prompt node | no | where an id whose prefix names no route goes |
| provider `kind` | `"provider"` | yes for a stated provider | |
| provider `provider` | non-empty string | no | the route prefix |
| agent `kind` | `"agent"` | yes for a stated agent | |
| agent `agent` | non-empty string | no | the registry name |
| leaf `provider`, `agent` | non-empty string | no | either may name a leaf under `routes` |
| provider, agent or leaf `model` | non-empty string | no | the model as the route knows it; a value starting with the node's own name and `/` is refused |
| provider, agent or leaf `allow` | non-empty array of non-empty strings | no | patterns a requested model must match |
| provider, agent or leaf `defaults` | object of JSON values | no | call settings merged under a state's own |

### Steps and scopes are checked against fixed vocabularies

`steps` is an object whose keys are step names. An unknown step, an unknown field, a string that is empty and a number that is not finite are refused.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `steps.memoize` | `{namespace?: string, strictCacheWrites?: boolean}` | no | outermost; remember answers |
| `steps.retry` | `{transient?, baseBackoffMs?, maxBackoffMs?: number, validation?: {turns?: number, feedback?: boolean}}` | no | re-attempt retriable failures and schema repairs |
| `steps.rateLimit` | `{maxConcurrency?, initialConcurrency?, minConcurrency?, increaseEvery?, rpm?, inputTpm?, outputTpm?: number}` | no | admission and backoff |
| `steps.deadline` | `{maxDurationMs: number, safetyMarginMs?, floorMs?: number}` | no | innermost; `maxDurationMs` is required |
| `scopes` | array | no | where anything under the node may act; enforcement belongs to [tool-policy](../units/tool-policy.md) |
| `scopes[i].path` | non-empty glob | exactly one of `path` and `url` | a filesystem place |
| `scopes[i].url` | non-empty glob | exactly one of `path` and `url` | a network place |
| `scopes[i].tools` | object of `allow`, `deny` or `ask` by tool name (a function is a permission set's, never a place's) | one of `tools` and `default` | per-tool modes in that place |
| `scopes[i].default` | `allow`, `deny` or `ask` | one of `tools` and `default` | the mode for a tool with no entry |

### Artifacts, storage, workflows and files each have fixed fields and defaults

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `artifacts.destination` | non-empty string | no, default `"$DEFAULT"` | the template in [artifact-destination-template](artifact-destination-template.md), checked only when a run is wired |
| `artifacts.dir` | non-empty string | no, default `"artifacts"` | what `$ARTIFACT_DIR` expands to |
| `artifacts.inlineMaxBytes` | non-negative integer | no, default `65536` | content below this is kept inline as well as placed; not a size limit |
| `artifacts.askAboveBytes` | non-negative integer | no, default `4194304` | producing more than this asks a person; `0` never asks |
| `processes.stopIdleAfterMinutes` | non-negative integer | no, default `0` | stop a session's background process idle this many minutes: nothing in its tree listens on a port, it has used no CPU, and nothing runs in the task; `0` never ([decision 0032](../decisions/0032-background-commands.md), ruling 9) |
| `processes.backgroundLimit` | non-negative integer | no, default `0` | how many background processes a session may have running; past it `run_in_background` is refused and the running ones listed; `0` no limit |
| `sandbox.provider` | `"off"` or `"mxc"` | no, default `"off"` | what holds the commands JaiRA's own shell runs to their permission set while they run ([decision 0036](../decisions/0036-sandbox.md)); one that cannot be held is refused, never run without it |
| `sandbox.limits.reading`, `.writing`, `.sites`, `.localhost`, `.clipboard` | boolean | no, default `true` | `false` switches that one limit off. A name it does not know is refused |
| `project.icon` | non-empty string, or `false` | no | the picture that stands for the project wherever it is named: a file in it, as a path from its root (`.svg`, `.png`, `.webp`, `.jpg`, `.gif`, at most 256 KiB), or `false` for none, its two letters; absent, the engine looks in the places an icon conventionally lives (`.jaira`, the root, `assets`, `public`, `static`, `resources`, `icons`, `build`, `electron`, `src-tauri/icons`, `app`, `src/app`, `src/assets`, `docs`, `.github`, then the same under each of `packages/*` and `apps/*`) for a file named `icon`, `app-icon`, `logo`, `apple-touch-icon` or `favicon`; a named file that is missing or not a picture is no icon, not the one that would have been found |
| `storage.journal`, `storage.conversations`, `storage.tasks`, `storage.artifacts` | `"file"` or `"db"` | no, default `"db"` | `file` also writes that concern to files as each change is saved, and imports them at open when they moved; `db` keeps it in the database alone, which is the truth either way ([decision 0018](../decisions/0018-one-truth-per-side.md) §11). The retired `"both"` is read as `"file"`; the modes are [storage-policy](../units/storage-policy.md) |
| `storage.format` | `"claude"` or `"codex"` | no, default `"claude"` | the line shape a file-backed conversation is written in |
| `workflows.path` | non-empty array of non-empty strings | no | each entry starts with `$` or is absolute; absent means the layer roots' `workflows` and `functions` in order |
| `files.hidden` | array of non-empty strings | no | glob rules this layer ADDS, trimmed, order kept; the effective list is the built-in defaults, then each layer's in the order above, and the last rule to match a path decides; absent and `[]` both add nothing |

### What the Files tree hides by default, in the groups the Files tree section draws

`DEFAULT_HIDDEN_PATHS` in `@jaira/shared` `hiddenPaths.ts`, the flattening of `HIDDEN_PATH_GROUPS`. They come first in the effective list, before any layer's `files.hidden`. A pattern is a glob matched against the path relative to the tree's root, case-insensitively, and a folder that matches takes its contents with it.

| Group | Patterns |
| --- | --- |
| JaiRA's own files | `system`, `.jaira/system`, `settings.json`, `.jaira/settings.json`, `.jaira/settings.local.json`, `user-settings.json`, `sync.json`, `personal-settings.json`, `machine-settings.json` |
| Secrets | `**/.env`, `**/.env.*` |
| Version control | `.git` |
| Dependencies | `**/node_modules`, `**/vendor`, `**/__pycache__` |
| Build output | `**/dist`, `**/out`, `**/target`, `**/coverage` |

`**/build` was a default until 2026-09-23 and is not one now.

### The functions block holds each shipped function's defaults, strict about every field

`functions` is keyed by the name a workflow or a permission set calls the function by ([decision 0007](../decisions/0007-permissionSets.md), amended 2026-09-23). The parsed block always carries every default. An unknown function, an unknown field and a value of the wrong kind are refused, naming the field. Settings draws it through `CONFIG_SECTIONS` (`configSchema.ts`), one sub-form per function.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `functions.smart.model` | string | no | the model the shipped `smart` permission function judges a call with, written as a state's `model` is: a model id or a name (below). The built-in layer sets `"simple"`. Empty or absent is the default executor's |
| `functions.smart.prompt` | string | no | what the judge is told; empty or absent is `DEFAULT_SMART_PROMPT`. The call is appended as JSON |
| `functions.review_artifacts.publish` | `"ask"`, `"allow"` or `"deny"` | no, default `"ask"` | whether a workflow may push and open a merge request from here: once per task, without asking, or never |
| `functions.review_artifacts.settleAfter` | duration string (`"10m"`, `"90s"`, `"2h"`, `"0"`) | no, default `"10m"` | the quiet window after the last comment on the forge; a state's `remote.settle_after` overrides it |
| `functions.shell.builtins` | boolean | no, default `true` | `false` turns off the built-in destructive-git and `rm -r .git` refusals and the push, install, publish, network and credentials-path questions, which otherwise stand above every permission set |

**`models.presets` is not read.** A file that still holds it, or `executors.default.prompt.defaults`, is moved as its root opens (`modelNamesMove.ts`): a preset with one model becomes an alias; one with candidates a family of its name over an alias for each; the default settings an alias `everyday`, which the file's family `text` asks. A preset called what a route is (`local`) is moved as `local_model`. What the two blocks said is kept beside the file in `settings.before-names.json`. A file the move would leave unreadable is left as it is, with a warning in the log.

**A model field takes any name.** In `functions.smart.model`, `executors.default.prompt.defaults.model`, a state's own `model` and its `configRef`, a value is a model id, an alias, a family, or several joined by `/`, each laid over the one before (`"opus/terse"`). It brings the name's settings as well as its model, and what the call states itself is laid over them field by field. A name there is nothing by, or one whose model can't answer here, fails the call saying what was tried. One that comes to a workflow runs it as a task under the step, whose answer is the call's. A family's lines are read again at each message, so a conversation follows them.

A command rule has no place here. What a command may run is a line under the `shell` tool of a permission set (`"git push --force": "deny"`), and a line no permission set judges answers to the built-ins alone ([tool-policy](../units/tool-policy.md)).

### The permissions block holds each bucket's standing layers, strict about every field

`parsePermissions` in `config.ts`. `permissions.layers.<bucket>` is a list of permission set references, oldest first, laid over every set of that bucket wherever one is judged — a conversation's preset (whose bucket is its bottom layer's, or the top level (`""`, `permissions.layers[""]`) for a map that names none) and the set a state names (by that set's bucket) — and under whatever a state or a conversation lays on top of it ([decision 0023](../decisions/0023-overlays-and-scopes.md) §2.6: bottom, standing, the state's or conversation's own, runtime, tools). A state's are lowered into its set at every load and pinned with its snapshot; a conversation's are read at each turn. It layers like every object: a layer's list for a bucket replaces the list below for that bucket whole (so a project can take a standing layer away with `[]`), and leaves the other buckets standing. A field other than `layers`, a bucket that starts or ends with `/` or is all blanks (`""` itself is the top level), and a value that is not a list of non-empty strings are refused, naming the field. A reference that names no file is not refused here: it is reported where the stack is read — an error on the state, an issue on the conversation — and left out of the stack.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `permissions.layers.<bucket>` | `string[]` | no | references, oldest first: `["$/permission-sets/project/build-safe"]` |
| `permissions.protectedBranches` | `{defaultBranch?: boolean, forge?: boolean, also?: string[]}` | no | what `$UNPROTECTED` leaves out: the default branch and those GitLab or GitHub protects, both on unless `false`, and `also`, names and prefixes: `["develop", "release/**"]` |
| `permissions.commands.<command>` | `{first?, last?, words?, flags?}` | no | what a command does with its files, each `none`, `read`, `write`, `read-write` or `run`, and a flag also `switch`: `{"pandoc": {"words": "read", "flags": {"-o": "write"}}}`. It allows nothing |

### The integrations block names forges, never holds a token, and refuses what it does not know

`parseIntegrations` in `@jaira/shared` `forge.ts`. Every field present is checked, and an unknown one is refused by name. The built-in connections `gitlab` (`gitlab.com`, `GITLAB_TOKEN`) and `github` (`github.com`, `GITHUB_TOKEN`) are laid under what a layer writes, so a layer states only what it changes. What reads it is [forge-integrations](../units/forge-integrations.md).

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `integrations.forges.<name>` | object | no | one connection; `<name>` is letters, digits, `-` and `_`, because a host has dots |
| `….provider` | `"gitlab"` or `"github"` | yes, unless a built-in supplies it | which provider's code talks to it |
| `….host` | host as a git remote spells it | yes, unless a built-in supplies it | lower-cased, no scheme; two connections on one host are refused |
| `….credential` | secret name | no | the token's NAME in the secret chain; absent, the connection cannot call the API |
| `….enabled` | boolean | no, default on | `false` turns the connection off without deleting it |
| `….apiUrl` | http(s) URL | no | where the API is when the host's convention does not say; a forge sign-in's web root is this without `/api/v4` or `/api/v3` |
| `….oauthClientId` | one word, no whitespace | no | the client ID of the OAuth app a sign-in through the browser goes through (RFC 8628's device flow) — an app registered on THIS connection's host, so it is the connection's and not the provider's. Only the id: a device flow is a public client, so there is no secret to name. On GitHub the app has "Enable Device Flow" ticked; on GitLab it is not confidential and allows `api`. Absent, gitlab.com and github.com sign in through JaiRA's own apps (`BUILTIN_OAUTH_APPS`, `oauthClientIdFor` in `forge.ts`), and any other host answers `ok: false` saying to set this field; a pasted token still works everywhere |

### The mcp block names servers by the subject their tools are judged by, and never holds a secret

`parseMcp` in `@jaira/shared` `mcp.ts`. Strict: an unknown field, a server that is both a command and a URL (or neither), and a value of the wrong kind are refused naming the field. Merged by server name like every object, so a layer that says `{ "enabled": false }` of a shared server turns it off without restating it. What reads it is [mcp-servers](../units/mcp-servers.md).

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `mcp.servers.<name>` | object | no | one server. `<name>` is letters, digits, `-` and `_`, with no `__` and no `_` at either end, because its tools are called `mcp__<name>__<tool>`; `dai`, the bridge every agent run already has, is refused |
| `….command` | non-empty string | one of `command` and `url` | a server JaiRA starts, speaking MCP on stdio |
| `….args` | array of strings | no | its arguments, in order |
| `….env` | object of a string or `{credential}` | no | what it is started with; `{ "credential": "<name>" }` NAMES a secret, looked up when it starts through the chain a provider's `credential` is — a name with whitespace in it is refused |
| `….cwd` | non-empty string | no | where it runs; claude takes none, the tools probe and codex do |
| `….url` | http(s) URL | one of `command` and `url` | a server JaiRA calls: streamable HTTP, SSE for an older one |
| `….headers` | object of a string or `{credential}` | no, `url` only | sent with every request, a secret by name as in `env` |
| `….enabled` | boolean | no, default on | `false` hands the server to no agent and starts it for no probe |
| `….tools.<tool>` | `{as, args?}` | no | what one of its tools COUNTS AS ([0019](../decisions/0019-system-tools.md), ruling 5): `as` is a standard tool's name, or `screen` (`screenshot` when the call's `action` only looks, `control_input` otherwise); `args` maps each place the standard tool reads (`path`, `url`, `command`, `cwd`) to the tool's argument that holds it, one not named read from the argument of the same name. A call to it is judged by its own line (or its server's) and by what it counts as, the stricter kept; where a set holds JaiRA's own of that tool, it is withheld. Anything else in a mapping is refused |
### The appearance block is the look, strict about every field that is present

`parseAppearanceConfig` in `@jaira/shared` `appearanceConfig.ts`; the types and defaults are `settings.ts`'s (`Appearance`, `EditorLook`, `RendererChoice`). The parsed block always carries every default. An unknown key, a value of the wrong kind, a palette this release does not have, a size outside its control's range and an editor knob its surface cannot honour are refused, naming the field. The renderer paints the EFFECTIVE block of the address it stands on; the window frame and the OS window controls are painted from the shared root and the personal layer alone (`AppService.windowAppearance`), because a window holds several projects.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `appearance.mode` | `"light"`, `"dark"` or `"system"` | no, default `"light"` | `system` follows the operating system |
| `appearance.palette` | one of `PALETTES` | no, default `"ink"` | the window's palette |
| `appearance.laneColors`, `appearance.statusWash` | boolean or `null` | no, default `null` | a board option; `null` is the palette's own, and is how a layer takes a weaker layer's choice back |
| `appearance.buckets` | `"box"`, `"line"` or `null` | no, default `null` | columns as a box or a rule |
| `appearance.appFamily`, `appearance.dataFamily` | array of font names | no, default `[]` | families tried before the default stack; trimmed, and a name twice is refused |
| `appearance.sizeApp`, `sizeData`, `sizeEditor` | number within `SIZE_LIMITS` | no, defaults 12.5, 12 and 13 | each voice's base size in px |
| `appearance.advanced` | boolean | no, default `false` | the editors take `sizeEditor` rather than following the data font |
| `appearance.smoothing` | boolean | no, default `false` | grayscale antialiasing |
| `appearance.editorTheme` | non-empty string | no, default `"monokai-light"` | the editors' palette, or `"app"`; an id the renderer does not know draws the default |
| `appearance.conversation.sequentialBatches` | `"stacked"` or `"band"` | no, default `"stacked"` | how a batch whose elements ran in turn is laid out |
| `appearance.conversation.usageFigures` | `"off"`, `"number"`, `"ring"` or `"both"` | no, default `"number"` | how an account's usage is drawn after the model chip and on the Connections cards (usage-readings contract) |
| `appearance.conversation.workPhases` | boolean | no, default `true` | the work between two messages cut into phases where the agent stopped to think, each named Fixed (an action that failed went through when done again), Changed (a call the project's `read-only` does not let through), Checked (mostly actions that change nothing, done again) or Explored; off, one row of chips |
| `appearance.conversation.workRows` | `0`, `1`, `3` or `5` | no, default `3` | how many of the latest rows of the phase in progress stay rows while the agent works; the rest are counted in chips |
| `appearance.conversation.workThinking` | boolean | no, default `true` | a phase's first line of kept reasoning after its chips; off, neighbouring phases of one name merge |
| `appearance.conversation.workNotes` | `"show"`, `"hide-groups"`, `"hide-blocks"` or `"hide"` | no, default `"hide-groups"` | rate limits and system notes in the work summary: counted in chips; counted, but a phase of nothing else left out and a stretch of nothing else only its "Every step" line; the same, with such a stretch not drawn at all; or left out of the summary, with such a stretch not drawn. "Every step" lists them wherever it is drawn |
| `appearance.conversation.liveStatus` | `"pill"` or `"composer"` | no, default `"pill"` | where a conversation says what its agent is doing right now: a pill over the thread's end, first in the row the waits' pills stand in, or the composer's first line over what is typed |
| `appearance.editors.<kind>.<knob>` | boolean, a tab size in `TAB_SIZES`, or a line height within `LINE_HEIGHT` | no, the surface's default | `<kind>` is `code`, `markdown`, `json` or `diff`; only the knobs `EDITOR_KNOBS[kind]` lists |
| `appearance.renderers.<key>` | `{read?, write?, off?, theme?: {read?, write?}}` | no | `<key>` is `<mime>:<kind>` or `family:<family>:<kind>`; `read` and `write` a renderer id or `null`, `off` a list of ids. A line that says nothing is dropped |

### An agent block names a runtime and refuses the other runtime's fields

An unknown key inside `agents` is ignored. Inside each block below an unknown field is refused. `enabled: false` leaves the runtime out of the registry, so a state naming it fails as an unregistered function.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `agents.claudeCode.enabled` | boolean | no, default on | the in-process SDK runtime `claude-code` |
| `agents.claudeCode.credential` | secret name | no | the key it uses |
| `agents.claudeCode.command` | any | refused | it has no binary |
| `agents.claudeCli.enabled` | boolean | no, default on | the subprocess runtime `claude-cli` |
| `agents.claudeCli.command` | non-empty string | no, default `claude` | the binary |
| `agents.claudeCli.credential` | any | refused | the binary signs itself in |
| `agents.codex.enabled` | boolean | no, default on | the runtime `codex-cli` |
| `agents.codex.command` | non-empty string | no, default `codex` | the binary |
| `agents.codex.sandbox` | `"read-only"`, `"workspace-write"` or `"danger-full-access"` | no | the sandbox a state that names no permission mode gets |
| `agents.codex.credential` | secret name | no | the key it uses when named |
| `agents.genericCli[i].name` | non-empty string | no, default `generic-cli` | the registry name and model prefix |
| `agents.genericCli[i].command` | non-empty string | yes | the executable |
| `agents.genericCli[i].args` | string array | no | the argv template; a `{prompt}` element is replaced by the instruction, `{model}` by the model, and with no `{prompt}` the instruction follows `--` |
| `agents.genericCli[i].prompt` | `"argument"` or `"stdin"` | no, default `"argument"` | how the instruction reaches the binary |
| `agents.genericCli[i].env` | object of strings | no | extra environment for the child |
| `agents.genericCli[i].enabled` | boolean | no, default on | |
| `agents.genericCli[i].credential` | secret name | no | |
| `agents.genericCli[i].mcp` | object | no | how the binary is served JaiRA's tools over MCP; it must name `{mcpUrl}` or `{mcpConfig}` somewhere in `args`, `env` or `config`, and may name `{mcpConfig}` only with a `config` |
| `agents.genericCli[i].mcp.args` | string array | no | arguments added for a bridged run, after `args` and before an appended prompt |
| `agents.genericCli[i].mcp.env` | object of strings | no | variables set for a bridged run, over `env` and the key |
| `agents.genericCli[i].mcp.config` | any JSON | no | written for each bridged run to a file of its own, mode 0600, removed after; its path is `{mcpConfig}` |
| `agents.genericCli[i].mcp.configName` | file name, no folder | no, default `jaira-mcp.json` | the file's name |
| `agents.genericCli[i].mcp.builtinsOff` | boolean | no, default false | the person's statement that, started so, the binary has none of its own tools; a call held to a permission set is then held as codex is |

`{mcpUrl}` and `{mcpConfig}` are filled anywhere inside a string of `mcp.args`, `mcp.env` and `mcp.config` (keys included), never in `args` or `env`.

A `credential` anywhere must be a non-empty string with no whitespace.

Every block above also takes `shell` ([decision 0030](../decisions/0030-the-agents-shell.md)): `agents.claudeCode.shell`, `agents.claudeCli.shell`, `agents.codex.shell`, `agents.genericCli[i].shell`.

| Value | Meaning |
| --- | --- |
| absent, or `"emulated"` | the emulated shell: each of the agent's commands runs on its own, starting where the last ended |
| the absolute path of a `zsh`, `bash` or `sh` | one live shell per conversation, `cd`, variables and functions carrying over; a path is this machine's and does not travel to another |

Anything else is refused, naming why (`agents.claudeCli.shell must name a zsh, bash or sh ('fish' is none of them)`).

## Every refusal is an Error naming the field, thrown where the document is parsed

| Condition | Response | Caller does |
| --- | --- | --- |
| `limits.retryOnReset` is not true or false, or `limits` is not an object | `parseConfig` throws `config.limits.retryOnReset must be true or false` or `config.limits must be an object` | fix the field |
| `autopilot.askBelow` is not a number from 0 to 1, or `autopilot` is not an object | `parseConfig` throws `config.autopilot.askBelow must be a number between 0 and 1` or `config.autopilot must be an object` | fix the field |
| A field in a checked block has the wrong type, a refused name or a value outside its vocabulary | `parseConfig` throws `Error("config.<path> …")` naming the field and, for a misplaced field, where it belongs | fix the field |
| Either layer is not valid JSON | `readJsonFile` or `JSON.parse` throws | repair the file |
| The merge fails to parse at a project open | the open throws; the project does not open | fix the layer and reopen |
| `config:write` is sent a document whose merge fails to parse | the parser's error is thrown and nothing is written | fix and resend |
| `config:write` names one of a project's layers with no open project | `Refusal` "no project was named, so there is no project config to write" or "project '<ref>' is not open" | name an open project |
| `config:write` to Shared, the machine's or the personal layer breaks an open project it reaches | the parser's error, suffixed `(with <file> as the project layer)`, and nothing is written | fix the field, or that project's layers |
| `config:read` or `config:write` names a machine that is offline | "<label> is offline" | wait for it, or take it out of the path |
| `artifacts.destination` is not a valid template | the document saves and opens; `parseDestination` throws when a run is wired, see [artifact-placement](../units/artifact-placement.md) | fix the template and start again |

## A renamed or retyped field breaks every committed document, and nothing migrates one at open

- Nothing migrates a document at open. Renaming a field breaks every checkout that carries the old name until its documents are migrated.
- An old form is simply not read: a top-level `policy` or `smart` and a `models.default` are ignored like any unknown key in those places, and `integrations.review` is refused as an unknown field of `integrations`. A `files.hidden` list is always read as additions to the list under it.
- The deprecation path is to migrate the documents, then delete the old name's reader and the migration. The old name is not kept readable.
- Loosening a strict block to ignore unknown fields hides the misspelling it used to report. Tightening a lenient block refuses documents that open today.
- Changing a merge rule changes the effective configuration of every project that has both layers.

## Several blocks ignore what they do not know, and some fields do less than their names say

- An unknown key is ignored at the top level and inside `models`, `agents`, `artifacts`, `memo`, `workflows`, `files`, `execEnvironment`, `local.serve` and a `weights` entry. Only routes, executor nodes, steps, scopes, storage, `integrations`, `functions`, `mcp`, `appearance` and the four agent blocks refuse one.
- `MODEL_ROUTE_KEYS` lists `openai`, but `models.routes.openai` is refused as an unknown route by a message that lists `openai` as expected.
- `vendor` on a provider or agent node is refused as not a setting, although the node types declare it.
- `memo.enabled` is parsed and read by nothing.
- A `local` route with no `baseURL` parses.
- Arrays replace, except `files.hidden`. A project `workflows.path` replaces the generated path entirely, though the project's own `workflows` directory is still searched first.
- Parsed, `files.hidden` is the layers' lists concatenated WITHOUT the defaults; `hiddenRules` in `hiddenPaths.ts` puts the defaults in front, and the person's own list after.
- A `null` in the project layer replaces the base's block and then fails parse.
- An `execEnvironment` object in one layer and `"windows"` in the other resolves to whichever the project layer holds.
- A project created by `initProject` holds every default, so it overrides the shared layer's `storage`, `memo`, `artifacts` and `execEnvironment` until those keys are deleted. The personal layer is laid over it all the same.
- `conversations.mentions` is `"start"` (the default) or `"anywhere"`: where an @ in a message names who is asked. Further in than the start, a person's name, a file's path, and anything inside code or an attached file are never read as one.
- `STORAGE_CONCERN_TABLES.conversations` reads `operation_records + session_positions`. The concern is `operation_records`, `sessions` and `session_names`.
- `"both"` is not in the schema's `enum`, yet a layer that says it parses, read as `"file"`.
