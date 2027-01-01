import { useMemo, useState, type JSX } from "react";
import { namesOver, tryNames, type Facts, type NamesConfig } from "@declarative-ai/llm/names";
import { CANNOT, withChanges, withWorkflows, type WorkflowOption, type ModelOption, type NameTrial, type Standing } from "@mist-weaver-framework/settings-ui/names";
import { NamesSections } from "@jaira/universal";
import type { Specimen } from "./registry";

/**
 * Settings → Models' Families and Aliases as a specimen, over names held in the page: what ships, two of the
 * project's own, and a machine where the CLI agents answer and no API key is set. An edit lands in the held
 * names, and Try it asks the same code the engine does, so everything works as on the page.
 */
const SHIPPED: NamesConfig = {
  aliases: {
    opus_deep: { from: "claude-opus-5-6", set: { reasoning: { effort: "high" } } },
    sol_deep: { from: "gpt-6.2-sol", set: { reasoning: { effort: "high" } } },
  },
  families: {
    text: { type: "text", lines: [{ when: { canAnswer: "claude-cli/default" }, then: "claude-cli/default" }, { then: "claude-sonnet-5-6" }] },
    simple: { type: "text", lines: [{ when: { canAnswer: "claude-haiku-5-5" }, then: "claude-haiku-5-5" }, { then: "gpt-6-luna" }] },
    coder: { type: "text", lines: [{ when: { left: "sol_deep", moreThan: "opus_deep" }, then: "sol_deep" }, { then: "opus_deep" }] },
  },
};
const PROJECT: NamesConfig = {
  aliases: {
    local_coder: { from: "local/qwen3-coder-30b", set: { maxOutputTokens: 8000 } },
    release_notes: { from: { workflow: "release/notes" }, type: "text", inputs: { request: { from: "text" }, audience: { value: "users" }, screenshots: { from: "files" } }, output: ".outputs.notes" },
    brief: { from: { type: "text" }, set: { system: "Answer in three sentences or fewer.", prompt: "Briefly: {{text}}" } },
  },
};
const text = { type: "string" };
const picture = { type: "string", contentMediaType: "image/png" };
const WORKFLOWS: WorkflowOption[] = [
  {
    id: "release/notes",
    signature: {
      inputs: {
        request: { schema: { ...text, description: "What to write about." }, required: true },
        since: { schema: { ...text, default: "the last tag", description: "Where to start reading the history." }, required: true },
        audience: { schema: { ...text, enum: ["users", "developers"] }, required: true },
        screenshots: { schema: { type: "array", items: picture }, required: false },
      },
      outputs: { notes: { schema: text }, version: { schema: text } },
    },
  },
  { id: "docs/illustrate", signature: { inputs: { subject: { schema: { ...text, description: "What the picture is of." }, required: true }, style: { schema: text, required: true } }, outputs: { pictures: { schema: { type: "array", items: picture } }, caption: { schema: text } } } },
  { id: "docs/summary", signature: { inputs: { request: { schema: text, required: true } }, outputs: { summary: { schema: text } } } },
];
const MODELS: ModelOption[] = [
  ...["claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-haiku-5-5"].map((id) => ({ id, group: "Claude Code" })),
  ...["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna"].map((id) => ({ id, group: "Codex" })),
  { id: "local/qwen3-coder-30b", group: "Local server" },
];

function standing(model: string): Standing {
  if (/^(claude-cli\/|claude-)/.test(model)) return { through: "Claude Code" };
  if (/^(codex-cli\/|gpt-)/.test(model)) return { through: "Codex" };
  return { warn: model.startsWith("local/") ? "the local server is not answering" : "no route here serves it" };
}
const facts: Facts = {
  askedBy: { kind: "person" },
  canAnswer: (model) => {
    const at = standing(model);
    return "through" in at ? { available: true, route: at.through } : { available: false, why: at.warn };
  },
  left: (model) => (model.startsWith("gpt") ? 64 : 31),
};

function ModelNamesSpecimen(): JSX.Element {
  const [here, setHere] = useState<NamesConfig>(PROJECT);
  const names = useMemo(() => ({ ...namesOver(SHIPPED, here), routes: ["claude-cli", "codex-cli", "local"], models: MODELS.map((one) => one.id) }), [here]);
  const tryIt = async (message: string): Promise<NameTrial> => tryNames(message, withWorkflows(names, WORKFLOWS), facts);
  return <NamesSections names={names} here={here} shipped={SHIPPED} onWrite={(changes) => setHere((now) => withChanges(now, changes))} tryIt={tryIt} standing={standing} models={MODELS} workflows={WORKFLOWS} cannot={CANNOT} layerWord="this project" />;
}

export const MODELS_SPECIMENS: Record<string, Specimen> = {
  "models-names": { width: 900, rn: ModelNamesSpecimen },
};
