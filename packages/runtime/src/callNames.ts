/**
 * The names a call may go by (decision 0041), from this project's settings: what `model: "coder/checker"`
 * comes to is `@declarative-ai/llm/names`, applied in front of the prompt tree by `withNames`. JaiRA says
 * which names there are; the host says what it knows as a call goes ({@link CallNames.facts}).
 *
 * In front of everything `buildPromptExecutor` stacks: a model a name came to decides the route, a repair
 * turn stays on it, and the settings a name brings are still held to the project's security floor.
 */
import type { NamesOptions } from "@declarative-ai/promptop";
import { ModelInfo } from "@declarative-ai/llm";
import { everyModel, typeFor, withSpeech, type Names } from "@declarative-ai/llm/names";
import { MODEL_ROUTE_KEYS, type JairaConfig } from "@jaira/shared";
import { agentPromptRouteNames, knownModels } from "./modelRoutes";

export type CallNames = NamesOptions;
export type { WorkflowAsk, WorkflowEnd, WorkflowPort } from "@declarative-ai/promptop";

/** Every name a model field may hold here. */
export function namesIn(config: Pick<JairaConfig, "models" | "agents" | "executors">): Names {
  const { aliases, families, speech } = config.models;
  const names: Names = {
    ...(aliases !== undefined ? { aliases } : {}),
    ...(families !== undefined ? { families } : {}),
    routes: [...new Set([...MODEL_ROUTE_KEYS, ...Object.keys(agentPromptRouteNames(config.agents)), ...Object.keys(config.executors)])],
    // What a model does, as the catalog has it: one that only makes pictures is asked for a picture.
    typeOf: (model, wanted) => typeFor(ModelInfo.instance.lookup(model) ?? ["openai", "anthropic"].map((route) => ModelInfo.instance.lookup(`${route}/${model}`)).find((row) => row !== undefined), wanted),
  };
  return withSpeech(names, speech);
}

/** Every name a chat's @ may say: those, this machine's models and the project's permission sets. */
export function chatNamesIn(config: Parameters<typeof namesIn>[0] & Pick<JairaConfig, "conversations">, permissionSets: readonly string[]): Names {
  return { ...namesIn(config), models: knownModels().map((model) => model.id), permissionSets, counts: config.conversations.mentions };
}

/** The name a prompt's config asks: its model, over the older `configRef` of a frozen workflow. */
export function askedBy(config: unknown): string | undefined {
  if (config === null || typeof config !== "object" || Array.isArray(config)) return undefined;
  const { model, configRef } = config as Record<string, unknown>;
  const said = [configRef, model].filter((name): name is string => typeof name === "string" && name !== "");
  return said.length === 0 ? undefined : said.join("/");
}

/**
 * Whether anything a name may come to can be served, asked before a run starts. One is enough: which line
 * holds is read at each call, and a run must not be refused for a line it may never reach.
 */
export function nameServed(
  asked: string,
  names: Names,
  served: (model: string) => { answers: true } | { answers: false; reason: string },
): { answers: true; names: boolean } | { answers: false; reason: string } {
  const every = everyModel(asked, names);
  if ("refused" in every) return { answers: false, reason: every.refused };
  if (every.models.length === 0 && every.workflows.length === 0) return { answers: true, names: false };
  if (every.workflows.some((workflow) => names.workflows?.includes(workflow))) return { answers: true, names: true };
  const refusals = every.workflows.map((workflow) => `'${asked}' may come to the workflow '${workflow}', ${names.workflows === undefined ? "which only the app runs for a step" : "and there is none here"}`);
  for (const model of every.models) {
    const answer = served(model);
    if (answer.answers) return { answers: true, names: true };
    refusals.push(answer.reason);
  }
  return { answers: false, reason: refusals.length === 1 && (every.models[0] === asked || every.models.length === 0) ? refusals[0]! : `nothing '${asked}' may come to is served here: ${refusals.join("; ")}` };
}
