/**
 * A call's settings as JaiRA hands them to the one form for a call (`CallForm`, from
 * `@mist-weaver-framework/settings-ui`): their one-line summary, and what the engine knows of the model
 * that will be asked, in the form's words.
 */
import type { ModelParametersView } from "@jaira/shared/browser";
import type { CallModelFacts } from "@mist-weaver-framework/settings-ui/call/model";
import type { CallSettings } from "@mist-weaver-framework/settings-ui/models";
import { levelsFooter } from "./modelParameters";

export { llmSummariesOf, summariseLlmConfig } from "@mist-weaver-framework/settings-ui/models";

/** The config as a plain document — what an alias's `set` or an executor's `defaults` holds. */
export type LlmConfigDoc = CallSettings;

/** What the model takes, with the sentences under the levels: which model it is, what it lacks, where the levels come from. */
export function modelFactsOf(view: ModelParametersView | undefined): CallModelFacts {
  const noReasoning = view?.resolved !== undefined && view.reasoning === false;
  const noBudget = view?.resolved !== undefined && view.budget === false;
  return {
    ...(view?.levels !== undefined ? { levels: view.levels } : {}),
    noReasoning,
    noBudget,
    ...(view?.pictures !== undefined ? { pictures: view.pictures as Record<string, unknown> } : {}),
    notes: [
      ...(view?.via !== undefined ? [view.via] : []),
      ...(noReasoning ? [`${view!.resolved} takes no reasoning request, so nothing set here is sent.`] : noBudget ? [`No thinking budget: ${view!.resolved} takes a level only.`] : []),
      levelsFooter(view),
    ],
  };
}
