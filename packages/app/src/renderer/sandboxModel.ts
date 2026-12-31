/**
 * Settings → Tools → Sandbox (decision 0036): what holds the commands an agent runs in JaiRA's shell, and
 * each of its limits, switched one by one. The setting is the page's layer's; whether a sandbox can be used
 * is the machine's, asked of its engine (`sandbox:status`). Nothing here draws.
 */
import { SANDBOX_LIMITS, sandboxOf, type ConfigLayer, type ConfigView, type JairaSandboxConfig, type PathWrite, type SandboxLimit, type SandboxProviderId, type SandboxStatusView } from "@jaira/shared/browser";
import { settledAt } from "./describeModel";

export interface SandboxLimitRow {
  key: SandboxLimit;
  label: string;
  /** What it comes to while it is on, or what is open while it is off. */
  says: string;
  on: boolean;
}

export interface SandboxPage {
  provider: SandboxProviderId;
  /** The choices, as `SelectInput` takes them: one this machine cannot use says so. */
  choices: Array<readonly [label: string, value: SandboxProviderId, off?: { note: string }]>;
  /** What the choice comes to. */
  says: string;
  /** Why commands are being refused: the sandbox chosen cannot be used here. */
  problem?: string;
  limits: SandboxLimitRow[];
  /** What holds whichever limits are on, and what is not held at all. */
  notes: string[];
  /** The page's own layer says something here. */
  stated: boolean;
}

const LIMITS: Record<SandboxLimit, { label: string; on: string; off: string }> = {
  reading: { label: "Reading files", on: "Only what its permissions let it read without asking, and the programs it runs. File names elsewhere can still be listed.", off: "It may read any file you can, except JaiRA’s keys." },
  writing: { label: "Changing files", on: "Only what its permissions let it change without asking.", off: "It may change any file it may read, except JaiRA’s settings." },
  sites: { label: "Websites", on: "Only the sites its permissions let it open without asking.", off: "It may reach any site." },
  localhost: { label: "Servers on this computer", on: "Only where its permissions allow localhost. Applies to servers it started earlier too.", off: "It may reach any server running on this computer." },
  clipboard: { label: "Clipboard", on: "Only what its permissions allow.", off: "It may read and change the clipboard." },
};

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const saidIn = (doc: unknown): JairaSandboxConfig | undefined => {
  const said = isObject(doc) ? doc["sandbox"] : undefined;
  return isObject(said) ? (said as JairaSandboxConfig) : undefined;
};

/** The section as it stands. `status`: what the machine can do — `undefined` until it has answered. */
export function sandboxPageOf(config: ConfigView | null, layer: ConfigLayer, status: SandboxStatusView | undefined): SandboxPage {
  const { provider, limits } = sandboxOf({ sandbox: saidIn(settledAt(config, layer)) ?? {} });
  const mxc = status?.providers.find((each) => each.id === "mxc");
  const why = mxc !== undefined && !mxc.available ? (mxc.why ?? "It cannot be used here.") : undefined;
  return {
    provider,
    choices: [["Off", "off"], why !== undefined && provider !== "mxc" ? ["Microsoft MXC", "mxc", { note: why }] : ["Microsoft MXC", "mxc"]],
    says: provider === "off" ? `A script an agent runs can do anything you can.${why !== undefined ? ` Microsoft MXC cannot be used here: ${why}` : ""}` : "Windows holds each command to the limits below while it runs. One that cannot be held is not run.",
    ...(provider !== "off" && why !== undefined ? { problem: `Commands are not being run: ${why}` } : {}),
    limits: SANDBOX_LIMITS.map((key) => ({ key, label: LIMITS[key].label, says: limits[key] ? LIMITS[key].on : LIMITS[key].off, on: limits[key] })),
    notes:
      provider === "off"
        ? []
        : [
            "Always blocked, whatever is ticked: controlling other programs, changing the registry, services and scheduled tasks, reading JaiRA’s keys and changing its settings.",
            "Holds the commands JaiRA’s own shell runs. Claude’s built-in shell and Codex are not held by it, and commands in WSL or a container are refused.",
          ],
    stated: saidIn(config?.[layer]) !== undefined,
  };
}

export const sandboxProviderWrite = (provider: SandboxProviderId): PathWrite => [["sandbox", "provider"], provider];
export const sandboxLimitWrite = (limit: SandboxLimit, on: boolean): PathWrite => [["sandbox", "limits", limit], on];
/** Take the layer's word away, for the one under it to say. */
export const resetSandboxWrite = (): PathWrite => [["sandbox"], undefined];
