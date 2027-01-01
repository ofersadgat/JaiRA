---
id: engineering/units/model-routing
type: engineering-unit
status: shipped
updated: 2026-12-31
implements: [product/bring-your-own-models-and-agents, ui/surfaces/settings-connections, ui/components/provider-row, ui/components/model-cascade, ux/patterns/checked-status-with-the-fix, ux/patterns/refuse-with-the-reason-and-the-fix]
layer: core
owns_contracts: []
requires: [engineering/units/executor-tree, engineering/units/secret-chain, engineering/units/agent-executors]
implemented_by: [packages/runtime/src/modelRoutes.ts, packages/runtime/src/localServers.ts, packages/runtime/src/wiring.ts, packages/runtime/src/callNames.ts, packages/shared/src/modelAvailability.ts]
verified_by: [packages/runtime/test/modelRoutes.test.ts, packages/runtime/test/localServers.test.ts, packages/app/test/forgeSignIn.test.ts, packages/app/test/localEngines.test.ts, packages/app/test/speech.test.ts, packages/runtime/test/callNames.test.ts, packages/shared/test/modelAvailability.test.ts]
siblings: [engineering/units/executor-tree, engineering/units/agent-executors, engineering/units/secret-chain, engineering/units/engine-wiring]
---

# Model routing

## Routing decides which routes can answer a model on this machine, and refuses a run whose models nothing here serves

`modelRoutes.ts` and `defaultExecutorTree` in `wiring.ts` answer, from configuration and this machine:

- `modelRouterOptions(models, secrets)`: the provider routes as upstream `ModelRouterOptions`, with keys resolved. A remote route's key is its named `credential`, else its conventional variable `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENROUTER_API_KEY`, both looked up through the secret chain; a disabled route gets none. `local` takes `baseURL`, `headers`, `supportsStructuredOutputs`, `serve` and a named credential only; `embedded` becomes a resolver over its `weights`.
- `usableRouteKeys(models, secrets)`: the routes a derived tree is built from. A remote route needs a key the chain can find, `local` needs a `baseURL`, and `embedded` needs one weights file that exists.
- `agentPromptRoutes(agents, options)`: one prompt executor per enabled agent, keyed by its registry name, each wrapped in `normaliseAgentModel` so `""`, `default` and `<agent>/default` all reach the transport as `<agent>/default`. `agentPromptRouteNames` lists them with `claude-cli` first; `agentRouteVendors` says `claude-cli` and `claude-code` serve `anthropic`, `codex-cli` serves `openai`, and a generic CLI serves no vendor.
- `probeModelRoutes(models, options)`: a no-cost check of every route in `MODEL_ROUTE_KEYS`, reported as `ProbeResult`. The embedded route's line is decided from `checkWeightsFiles` (one row per model: stat'd, with its size, a split GGUF named by its first part and its parts summed) and `checkEmbeddedLoader` (does `node-llama-cpp` resolve), which `checkEmbeddedWeights` also answers IPC `model:checkWeights` with, so the list and the line cannot disagree.
- `discoverLocalServers(options)` in `localServers.ts`: IPC `model:probeLocal`, on demand only. `GET {base}/models` at Ollama `:11434/v1`, LM Studio `:1234/v1`, llama.cpp `:8080/v1`, vLLM `:8000/v1` and Jan `:1337/v1` in parallel, 800 ms each; `up` only for an OpenAI `{data: [{id}]}` list, so another program on the port is not a server; `inUse` on the row the `local` route's `baseURL` names (`sameServerUrl`: case, trailing slash and `localhost`/`127.0.0.1`/`[::1]`/`0.0.0.0` do not matter), and that URL asked too as a `Configured` row when it is none of them.
- Local engines (Settings → Connections → Engines, and their models in Settings → Models → Library, 2026-12-19): llama.cpp's `llama-server`s on this machine, the prebuilt builds that run here and the GGUFs in Hugging Face's cache are the framework's (`@mist-weaver-framework/connections/engines` over `@declarative-ai/llm/engines`), drawn by settings-ui's `EnginesSection`. JaiRA's side is `AppService.probeEngines`, `installEngine`, `useEngine`, `removeEngine` and `serveEngine` behind IPC `localEngines:*`: its own builds go to `<base>/system/engines`, an install is an install job (`install:output` of target `{ kind: "engine" }`), and Serve writes `models.routes.local = { baseURL, serve }` into the layer Settings is editing through `writeConfig`, on the port the route already serves on, else a free one; Stop unsets only a route with a `serve` block.
- Getting a model from Hugging Face (Models → Library, 2026-12-19): the questions, the download and the removal are the framework's (`answerHub`, `downloadModel`, `removeModel`, over `@declarative-ai/llm/engines`' hub). JaiRA's side is `AppService.askHub` (IPC `localEngines:hub`, the machine of the last look for each quant's fit), `downloadHubModel` and `cancelModelDownload` (`localEngines:download`, `localEngines:cancelDownload`: an install job whose output is `install:output` of target `{ kind: "model", name: downloadSubjectOf(repo, quant) }`, into Hugging Face's own cache with no `fetch` of JaiRA's, the machine looked at again after) and `removeEngineModel` (`localEngines:removeModel`: the framework's refusal, for the model the `local` route serves among others, said as JaiRA's).
- A model's launch options (its row's Options panel, 2026-12-20): what each choice costs, the command it comes to and what the engine takes are the framework's (`lookAtEngines` fills `info`, `capabilities`, `profiles`, `kvCache` and `commands`; the view, `EngineModelView.options`). JaiRA's side is `AppService.setEngineOptions` (IPC `localEngines:options`, the panel's `engine-options`): the profile remembered for the model in `<base>/system/engines` (the framework's `rememberProfile`; `{}` forgets it), the machine looked at again so the view shows it, and, when the `local` route serves that model, the route written again in the layer named as Serve writes it, through `localRouteForModel` with the profile: its flags in `serve.args` and the profile itself in `serve.profile`. Its served key changes with the write, so the router kept for the old one is let go of and its `llama-server` stops; the next `local/…` call starts it with the new options.
- Speech (engines in Connections, models in Models → Library, 2026-12-20): whisper.cpp's and audio.cpp's servers here, the builds that run here, the curated speech models in Hugging Face's cache and what putting one to use writes are the framework's (`lookAtSpeech`, `speechViewOf`, `installSpeechEngine`, `downloadSpeechModelJob`, `removeSpeechModelOf`, `speechSettingsFor`, `speechRoutesWith`, over `@declarative-ai/llm/engines`), drawn by settings-ui's `Library` and JaiRA's `EngineRows`. JaiRA's side is `AppService.probeSpeech`, `installSpeech`, `downloadSpeech`, `useSpeechEngine`, `removeSpeechEngine`, `removeSpeechModel` and `useSpeech` behind IPC `speech:*`: its own speech builds go to `<base>/system/engines/speech` (also audio.cpp's model links and home), an install or a download is an install job (`install:output` of target `{ kind: "speech", name: "speech-engine:<kind>" | "speech-model:<entry>" }`), and a use writes `models.speech.<name>`, an alias and the family `transcribe` or `speak` into the layer Settings is editing through `writeConfig` (`withModelEntries`), on the port the model already used, else a free one; a use of an engine says each model of its kind again in the layer that says it. What answers a call is what the family comes to then, or the name it was asked with (`speechCall`). `speech:transcribe` (a WAV, base64) and `speech:speak` (a WAV back, base64) go through ONE kept `createSpeechRouter`, built over `models.speech` as it is and kept while it stays so: `writeConfig` closes it when no open project's settings have those models any more (its servers stop; the next call starts what is chosen now), and `AppService.close` closes it. The page's "Try it" plays the WAV where the window can (`speechPlayback.ts`: an `Audio` of a blob URL, the Electron app); JaiRA for Windows cannot play sound, so it is not offered there and the part says so. `models.speech`, the aliases that start from it and the two families are this machine's and never sync.
- The router lifetime a `serve` block needs: a router built with one may start `llama-server` on its first `local/…` call, only that router stops it, and a later router finds the port answering and adopts it. A prompt tree hands every router it builds to `TreeDeps.onRouter` (`PromptExecutorOptions.onRouter`); `AppService.promptWiring` keeps each one whose settings start a server in `@declarative-ai/llm`'s shared `ServedRouters`, under `servedKeyOf` of those settings (a route turned off starts nothing). `writeConfig` lets go of every key no open project's settings serve any more, which stops the routers kept for it, and `AppService.close` stops the rest (`stopAll`). Without this the server outlived the app, and a switch of model on the same port went on answering with the old one. The CLI's in-process runs hand their routers to no one yet.
- `knownModels()`: the upstream `ModelInfo` catalog as `{route}/{model}` ids with their input and output modalities and what each is called (`naming`: its name, family and version, by `ModelInfo.naming`), for the model picker. No list of models is JaiRA's own: what the library's catalog lacks, the picker lacks.
- `namesIn(config)` in `callNames.ts`: the aliases, families and routes a call may name. The layer that applies them is `withNames` of `@declarative-ai/promptop`, over `@declarative-ai/llm/names`; `buildPromptExecutor` puts it outside everything else in the tree, and JaiRA supplies the names and what is known as a call goes (`AppService.factsFor`: what can answer here, how much allowance is left, who asked).
- `defaultExecutorTree(config, bundle, opts)`: the resolved default tree, and the start-time refusal.

It deliberately does not own:

- Placing a bare id, picking a route for a state that names none, and the refusal texts `namedModelAnswer` and `unnamedModelAnswer` write: [executor-tree](executor-tree.md).
- Looking up and storing a credential: [secret-chain](secret-chain.md).
- Driving an agent, its spawn and its function registration: [agent-executors](agent-executors.md).
- The availability snapshot's refresh and caching, which `AppService.refreshAvailability` in `service.ts` does.

## Routing is core code between configuration and the engine's model router, called by both drivers

- Layer `core`, package `@jaira/runtime`. It calls [executor-tree](executor-tree.md), [secret-chain](secret-chain.md) and the spawn and enablement helpers of [agent-executors](agent-executors.md).
- Upstream seams: `ModelRouterOptions`, `ModelInfo` and `keyForModel` from `@declarative-ai/llm`; `AgentApiExecutor` and `AGENT_DEFAULT_MODEL` from `@declarative-ai/agents-api`; `AgentCliExecutor`, `AgentCodexExecutor` and `StartMcpBridge` from `@declarative-ai/agents-cli`.
- Boundary: secrets live in the environment. Key values are read in the main process and never cross IPC; a probe reports only the `SecretOrigin`.
- Callers: CLI `buildRunEnvironment`; app `promptWiring`, `defaultTree`, `computeAvailability`, `probeModelRoutes` behind IPC `model:probe`, and `knownModels` for the composer. `buildPromptExecutor` puts `withNames` in front of the tree whenever a caller passes `names`, which both drivers do for every run that is not scripted.

## Routing reads configuration and the machine, and keeps nothing but the app's last probe

| Data | Read / written | Source of truth | Who else touches it |
| --- | --- | --- | --- |
| `models.routes`, `models.aliases`, `models.families`, `agents`, `executors.default` | read | layered `settings.json` | [project-config](project-config.md) parses and writes it |
| Credential values | read through `SecretResolver.lookup` | the keychain, `.env` files and the environment | [secret-chain](secret-chain.md) |
| A local server's answer | one bounded `GET` per probe | the server | none |
| The llama.cpp builds JaiRA installed, and which engine serves | written by the framework's `EngineStore` on Install, Use and Remove | `<base>/system/engines` | Settings → Connections → Engines |
| Each model's launch options | written by the framework's `rememberProfile` on a model's Options Apply (`{}` forgets them) | `<base>/system/engines/profiles.json` | Settings → Models → Library |
| The speech builds JaiRA installed, which speech engine serves each kind, and audio.cpp's model links and home | written by the framework's `SpeechEngineStore` and `speechSettingsFor` on Install, Use and Remove | `<base>/system/engines/speech` | Settings → Connections → Engines |
| The speech router that may have started a `whisper-server` or `audiocpp_server` | kept in memory while `models.speech` stays as it is (`AppService`) | the process | `writeConfig` and `AppService.close` close it |
| A GGUF downloaded or removed from Settings | written by the framework's `downloadModel` and `removeModel` | Hugging Face's cache (`HF_HUB_CACHE`, else `~/.cache/huggingface/hub`), shared with every program that uses it | Settings → Models → Library |
| The routers that may have started a `llama-server` | kept in memory until what they serve is not served (`@declarative-ai/llm`'s `ServedRouters`, held by `AppService`) | the process | `writeConfig` and `AppService.close` let them go |
| Weights files and the `node-llama-cpp` package | `existsSync` and module resolution | the filesystem | none |
| Route probe results | written into `AvailabilitySnapshot.routes` | in memory in the app | Settings reads it; executor probes fill `executors` beside it |
| The model catalog | read | the `ModelInfo` snapshot upstream ships | none |

## A name comes to one model at each message, before a route is chosen

A call's `configRef` and `model` are names (decision [0041](../decisions/0041-one-name-for-whatever-answers.md)): `withNames` comes to one model and its settings, lays what the call states over them, drops `configRef`, and only then does the router read `op.config.model`. The model is taken from the call's own `model`, then its `configRef`, then the default executor's model, then the family called `text`.

A family's lines are read at every message. A conversation therefore moves when its line does: a sign-in lost halfway through sends the next message to the next line. A model named outright never moves. When the model a name came to can't answer here, the call fails with each one tried and why, and the turn shows that as any failed turn does.

The call's record keeps how the name chose (`LlmOutput.named`); `sessionHistory` carries it on each `SessionRef` (`namedAnswers`), and a run's Outputs tab draws it as **Who answered**.

Available is `modelAvailabilityIn(configured, id, health)`: the id resolves to a route in the default tree built from every CONFIGURED route (a bare id through `servingRoutes`, agents first; a pinned leaf serves every id), and that route's health is good. The app's health is `routeHealthOf(availability)`: a route whose last probe `failed` or `needs-sign-in` is out, one never checked is in. Its lookup is `AppService.modelAvailabilityFor`. The CLI passes no health: configured is its whole test. Settings → Models asks the same question of `AvailabilitySnapshot.configured` for each alias (`standingOf`), and asks the engine itself what a name comes to (`names:resolve`, `AppService.tryNames`), so what it says answers right now is what the next message would take.

The start-time check asks about every model a name may come to (`nameServed`): the run starts when any of them is served, and is refused naming each one and its reason when none is.

## The invariants judge a route by the same key that serves it, and refuse at start what would fail at the first prompt

| # | Invariant | Asserted by |
| --- | --- | --- |
| 1 | A named credential is resolved into the router, the conventional variable is found through the chain, a named credential wins over it, and a disabled route gets no key | `modelRoutes.test.ts` "RESOLVES a named credential into the router, which is how a keychain key reaches the provider", "finds the CONVENTIONAL variable through the chain when config names no credential", "lets a NAMED credential win over the conventional variable", "still says nothing for a route that is turned OFF, whatever the chain holds" |
| 2 | A route counts as usable only when its key resolves, never for a named credential that resolves to nothing | `modelRoutes.test.ts` "counts a provider route whose key resolves", "does NOT count a route whose named credential resolves to nothing" |
| 3 | The CLI agent is listed first, and a generic CLI's prompt route declares its own capabilities | `modelRoutes.test.ts` "names the CLI agent first, because it is the one that needs no API key", "a generic CLI's prompt route declares its OWN capabilities, not claude's" |
| 4 | A run naming a route this machine cannot reach is refused at start, and the same model written bare is accepted when an agent serves its family | `modelRoutes.test.ts` `"refuses a model whose route this machine cannot reach — the API-key failure, caught at start"`, "accepts the same model written BARE, because the CLI agent serves that family" |
| 5 | A bare model no configured route serves, and a prompt workflow nothing here can answer, are refused at start with the fix named | `modelRoutes.test.ts` "refuses a bare model no configured route serves, and says whose family it is", `"still refuses when genuinely nothing can answer — and names both fixes"`, "refuses a machine whose only route serves nothing but models a state names" |
| 6 | No refusal comes from a scripted run, a workflow with no prompt state, a caller that only reads the tree, or an agent whose binary a probe could not find | `modelRoutes.test.ts` "stays out of the way of a scripted run", "asks for nothing at all from a workflow with no prompt state", "says nothing about models when the caller only wants to READ the tree", "does not refuse over an agent whose binary a probe could not find" |
| 7 | A probe fails a remote route with no key, connects to a local server, passes an unanswered local route JaiRA may start, and fails embedded weights that are missing or have no loader | `modelRoutes.test.ts` "fails a remote route with no key rather than calling it 'not checked'", "CONNECTS to a local server rather than trusting that a URL means one is there", "still passes an unanswered local route that JaiRA is allowed to START", "fails embedded weights whose file is not on disk, naming the path", "fails embedded weights that exist but have no loader installed" |
| 8 | A probe of a named credential reports its origin and never its value | `modelRoutes.test.ts` "passes a remote route whose named credential resolves, and names only its origin" |
| 9 | The agent placeholder keeps its route prefix, and a real model passes through unchanged | `modelRoutes.test.ts` "keeps the ROUTE on the placeholder, so the session stays bound to the transport that ran", "leaves a real model alone" |
| 10 | A name is applied before routing, with its settings, under what the call states, and is held to the security floor | runtime `callNames.test.ts` "has its model before a route is chosen, and the settings that come with it", "asks the Default model when it names nothing, a name there included", "is still held to the security floor" |
| 11 | A name none of whose models can answer fails the call naming each and why | runtime `callNames.test.ts` "fails, saying each one tried and why, when none can answer" |
| 12 | A family's lines are read at each message, and the record keeps how they chose | runtime `callNames.test.ts` "reads the lines again at each message, so a conversation follows them"; app `namesService.test.ts` "says why each line before the one that answered did not hold, for a message that names nothing" |
| 13 | A candidate is unavailable when no configured route serves it or its route's probe failed or needs a sign-in, and the next serving route is tried | shared `modelAvailability.test.ts` "falls to the next route that serves it when the first is signed out, and says why when none is left" |

## Some routes pass the start check and fail at the first call, because the check is cheaper than the probe

| When | Behavior | Recovery | UX state |
| --- | --- | --- | --- |
| A route names a credential nobody set | the route is not usable; a state naming `<route>/…` is refused at start with `'<model>' names the '<route>' route, which is not available here …` | store the secret, or drop the prefix | the run is refused with the fix; Connections shows the route failed |
| A local server is down | the probe fails unless the route has `serve`, but `usableRouteKeys` counts it by `baseURL` alone | start the server | Connections shows it failed; a run starts and its first call fails |
| Embedded weights exist and `node-llama-cpp` is not installed | the probe fails and the route still counts as usable | install the loader | a run starts and its first call fails |
| An agent's binary is missing and a bare model names its family | named models are checked against every configured agent, while the run's tree holds only agents a probe passed, so the call goes to a usable provider of that family or fails at dispatch | install the binary, or add a provider key | the run starts and, with no provider key, its first prompt fails |
| No probe has run yet in the app | `availableExecutors` is `undefined`, so every enabled agent is a route | none needed | a missing binary fails at the call |
| Two availability refreshes overlap | a request during a pass gets one follow-up pass, coalesced, and never the stale answer | none needed | Settings updates when the follow-up lands |
| A local server does not answer the probe in time | the fetch is aborted after `ROUTE_TIMEOUT_MS` and reported as `no answer in time` | Recheck | Connections shows it failed |
| The process dies mid-probe | nothing durable is written; the snapshot is rebuilt at the next start | none needed | none |
| Nothing a family's lines name can answer when a message is sent | the call fails permanently, naming each model tried and why | sign an agent in, add a key, or edit the family's lines | the turn fails with the sentence |
| `models.routes.openai` is written in `settings.json` | the parser refuses the block, so the route takes only `OPENAI_API_KEY` and cannot be disabled or given a `baseURL` or credential | supply `OPENAI_API_KEY` through the chain and write no `openai` block | the settings are refused with `config.models.routes.openai names an unknown route` |

## The one budget is the local probe's timeout

- `ROUTE_TIMEOUT_MS = 1_500` in `packages/runtime/src/modelRoutes.ts`, overridable per call through `RouteProbeOptions.timeoutMs`.

## Routing checks named models against configuration rather than probes, on purpose

- A model a state names is checked against every configured agent rather than the probed ones, because a missing binary is a fact about this moment and a missing credential a fact about the configuration, and only the second should stop a whole run.
