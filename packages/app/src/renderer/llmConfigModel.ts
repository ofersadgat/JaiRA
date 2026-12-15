/**
 * What the call-settings form decides, as pure functions — its categories and their one-line
 * summaries, the fields each draws, the rail's keys, and what the Advanced box's text means.
 * `LlmConfigForm` (`packages/universal/src/components/form/LlmConfigForm.tsx`) draws from it.
 *
 * The generic part moved to the framework with the Models pane (`@mist-weaver-framework/settings-ui`'s
 * `callSettings.ts`) and is taken from there; what stays here is JaiRA's: the reasoning schema its
 * engine answers for a model.
 */
import { REASONING_EFFORTS, type ModelParametersView } from "@jaira/shared/browser";
import type { CallCategory, CallNumberField, CallSettings } from "@mist-weaver-framework/settings-ui/models";
import type { Schema } from "./schemaForm/types";

export {
  KNOWN_KEYS,
  LIMIT_FIELDS,
  SAMPLING_FIELDS,
  SAMPLING_KEYS,
  STOPS_FIELD,
  advancedEdit,
  advancedTextOf,
  extrasOf,
  llmCategoriesOf,
  llmSummariesOf,
  numOf,
  railMoveOf,
  railStep,
  reasoningOf,
  refusedSamplingOf,
  stopsFromText,
  stopsOf,
  summariseLlmConfig,
  withKey,
  withoutSampling,
  type CategoryKey,
  type RailMove,
} from "@mist-weaver-framework/settings-ui/models";

/** The config as a plain document — what a preset or an executor's `models.config` holds. */
export type LlmConfigDoc = CallSettings;
export type LlmCategory = CallCategory;
export type LlmNumberField = CallNumberField;

/**
 * The `reasoning` object's schema for SchemaForm: the resolved model's own (its levels as an `enum`
 * with their descriptions, a budget only where it takes one), or — for a model nothing describes — the
 * usual levels as SUGGESTIONS and a budget, since what it takes is not known.
 */
export function reasoningSchemaOf(view: ModelParametersView | undefined): Schema {
  const own = view?.reasoningSchema;
  if (own !== null && typeof own === "object" && !Array.isArray(own) && view?.levels !== undefined) return own as Schema;
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      effort: { type: "string", examples: [...REASONING_EFFORTS], description: "A level rather than a number of tokens. A model that tops out lower clamps rather than refusing." },
      budgetTokens: { type: "integer", minimum: 1, description: "A token ceiling on the thinking itself, for the models that take one." },
    },
  };
}
