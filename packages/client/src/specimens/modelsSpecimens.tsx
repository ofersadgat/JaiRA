import { useState, type JSX } from "react";
import type { ConfigLayer, ConfigView } from "@jaira/shared/browser";
import type { CandidateStatus } from "@jaira/ui/presetCandidates";
import { PresetAliases } from "@jaira/universal";
import type { Specimen } from "./registry";

/**
 * Settings → Models' aliases (the framework's `ModelAliases`, as `ModelsPage.tsx` feeds it) as a
 * specimen, over a configuration held in the page: what ships (simple, coder, planner), one alias of the
 * project's own, and a machine where the CLI agents answer and no API key is set. A write lands in the
 * held configuration, so adding, editing, renaming and removing an alias work as on the page.
 *
 *  - `models-aliases` — the project layer, its first alias open.
 */

const SHIPPED = {
  simple: { model: { candidates: ["claude-haiku-4-5", "gpt-5.6-luna"], choose: "first-available" } },
  coder: { model: { candidates: ["anthropic/claude-opus-5-5", "claude-cli/opus", "codex-cli/gpt-5.6-terra"], choose: "first-available" }, reasoning: { effort: "high" } },
  planner: { model: { candidates: ["claude-cli/opus", "codex-cli/gpt-5.6-terra"], choose: "most-left" }, reasoning: { effort: "xhigh" } },
};

const PROJECT = { local: { model: "local/llama3.3", maxOutputTokens: 2000 } };

/** This machine: the CLI agents signed in, no API key, no local server. */
function lookup(model: string): CandidateStatus {
  if (model.startsWith("anthropic/")) return { state: "unavailable", why: "no key: ANTHROPIC_API_KEY is not set" };
  if (model.startsWith("local/")) return { state: "unavailable", why: "the local server is not answering" };
  if (model.startsWith("codex-cli/") || model.startsWith("gpt")) return { state: "available", route: "codex-cli", plan: "ChatGPT Pro" };
  if (model.startsWith("claude-cli/") || model.startsWith("claude")) return { state: "available", route: "claude-cli", plan: "Max" };
  return { state: "unavailable", why: `no route serves '${model}' here` };
}

const docOf = (presets: Record<string, unknown>): Record<string, unknown> => ({ models: { presets } });

function viewOf(project: Record<string, unknown>): ConfigView {
  return {
    base: null,
    project: docOf(project),
    system: docOf(SHIPPED),
    you: null,
    machine: null,
    projectMachine: null,
    projectYou: null,
    effective: docOf({ ...SHIPPED, ...project }),
    baseFile: "",
    projectFile: "",
    youFile: "",
  } as unknown as ConfigView;
}

function ModelAliasesSpecimen(): JSX.Element {
  const [project, setProject] = useState<Record<string, unknown>>(PROJECT);
  return (
    <PresetAliases
      config={viewOf(project)}
      layer={"project" as ConfigLayer}
      locked={false}
      lookup={lookup}
      usageLeft={(_model, route) => (route === "codex-cli" ? 64 : 31)}
      catalogIds={["claude-cli/sonnet", "claude-cli/haiku", "anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "openrouter/openai/gpt-5.5"]}
      onSave={(fields) =>
        setProject((current) => {
          const next = { ...current };
          for (const [path, value] of Object.entries(fields)) {
            const name = path.slice("presets.".length);
            if (value === undefined) delete next[name];
            else next[name] = value;
          }
          return next;
        })
      }
    />
  );
}

export const MODELS_SPECIMENS: Record<string, Specimen> = {
  "models-aliases": { width: 900, rn: ModelAliasesSpecimen },
};
