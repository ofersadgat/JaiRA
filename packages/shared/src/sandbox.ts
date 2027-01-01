/**
 * The sandbox the commands an agent runs through JaiRA's own shell go in (decision 0036): which provider
 * holds them, and which of its limits are on — the `sandbox` block of the settings.
 *
 * JaiRA judges a command LINE. What a script does once it runs, no line says: `python gen.py` may open any
 * file and any connection the person could. A sandbox has the operating system refuse, while it runs, what
 * the call's permission set would have refused a tool.
 *
 * Pure, and read by the renderer: the settings screen and the engine take the same defaults from here.
 */

/** What can hold a command. `off`: nothing does, and a command may do what the person's account may. */
export const SANDBOX_PROVIDERS = ["off", "mxc"] as const;
export type SandboxProviderId = (typeof SANDBOX_PROVIDERS)[number];

/** The limits that can be switched one by one. */
export const SANDBOX_LIMITS = ["reading", "writing", "sites", "localhost", "clipboard"] as const;
export type SandboxLimit = (typeof SANDBOX_LIMITS)[number];

/** The `sandbox` block as a layer writes it: every field may be left to the layer under it. */
export interface JairaSandboxConfig {
  provider?: SandboxProviderId;
  /** `false` switches a limit off. Absent means on. */
  limits?: Partial<Record<SandboxLimit, boolean>>;
}

export interface SettledSandbox {
  provider: SandboxProviderId;
  limits: Record<SandboxLimit, boolean>;
}

/** The setting with its defaults filled in: no sandbox, and every limit on for when there is one. */
export function sandboxOf(config: { sandbox?: JairaSandboxConfig } | undefined): SettledSandbox {
  const said = config?.sandbox;
  return {
    provider: said?.provider ?? "off",
    limits: Object.fromEntries(SANDBOX_LIMITS.map((limit) => [limit, said?.limits?.[limit] !== false])) as Record<SandboxLimit, boolean>,
  };
}

/** Whether a provider can hold commands on this machine, as Settings shows it. */
export interface SandboxProviderStatus {
  id: Exclude<SandboxProviderId, "off">;
  available: boolean;
  /** Why it cannot, in a sentence. */
  why?: string;
}

export interface SandboxStatusView {
  providers: SandboxProviderStatus[];
}

/** Parse the `sandbox` block. Strict: a limit misspelled would leave a person thinking it is off, or on. */
export function parseSandbox(raw: unknown): JairaSandboxConfig {
  const block = objectOf(raw, "config.sandbox");
  onlyFields(block, ["provider", "limits"], "config.sandbox");
  const provider = block["provider"];
  if (provider !== undefined && !(SANDBOX_PROVIDERS as readonly unknown[]).includes(provider)) {
    throw new Error(`config.sandbox.provider must be one of ${SANDBOX_PROVIDERS.join(", ")}`);
  }
  const out: JairaSandboxConfig = provider !== undefined ? { provider: provider as SandboxProviderId } : {};
  if (block["limits"] === undefined) return out;
  const limits = objectOf(block["limits"], "config.sandbox.limits");
  onlyFields(limits, SANDBOX_LIMITS, "config.sandbox.limits");
  for (const [limit, on] of Object.entries(limits)) {
    if (typeof on !== "boolean") throw new Error(`config.sandbox.limits.${limit} must be true or false`);
  }
  return { ...out, limits: limits as Partial<Record<SandboxLimit, boolean>> };
}

function objectOf(raw: unknown, where: string): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be an object`);
  return raw as Record<string, unknown>;
}

function onlyFields(block: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(block).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) throw new Error(`${where} has no '${unknown[0]}' — it takes ${allowed.join(", ")}`);
}
