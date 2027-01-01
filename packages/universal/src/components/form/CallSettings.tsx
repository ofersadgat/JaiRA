import type { JSX } from "react";
import { CallForm } from "@mist-weaver-framework/settings-ui";
import { modelFactsOf, type LlmConfigDoc } from "@jaira/ui/llmConfigModel";
import { useModelParameters } from "@jaira/ui/modelParameters";
import type { WidgetProps } from "@jaira/ui/schemaForm/types";

/**
 * The one form for a call (`CallForm`), in a place with no prompts or tools of its own: what the default
 * model is asked with, one route's calls, a schema's `llm-config`. `levelsFor` is the model it is about,
 * where the document does not name one; its levels are the engine's.
 */
export function CallSettingsForm({ value, onChange, levelsFor, disabled = false }: { value: LlmConfigDoc; onChange: (next: LlmConfigDoc) => void; levelsFor?: string | undefined; disabled?: boolean }): JSX.Element {
  const named = typeof value["model"] === "string" ? value["model"] : undefined;
  const facts = modelFactsOf(useModelParameters(levelsFor ?? named));
  return <CallForm value={value} onChange={onChange} model={facts} disabled={disabled} />;
}

/** The `llm-config` widget of the schema form. */
export function LlmConfigWidget({ value, onChange, ctx }: WidgetProps): JSX.Element {
  return <CallSettingsForm value={(value ?? {}) as LlmConfigDoc} disabled={ctx.disabled === true} onChange={(next) => onChange(Object.keys(next).length === 0 ? undefined : next)} />;
}
