/**
 * What the composer SAYS at rest — the facts its chips are read from, and the words on them. What the
 * cards that open from the chips compute is `composerCards.ts`.
 */
import {
  agentDownOf,
  declaresTools,
  EXECUTOR_TITLES,
  DEFAULT_PERMISSION_SET_BUCKET,
  heldTools,
  matchPermissionSet,
  ownLinesOf,
  parsePermissionSet,
  PERMISSION_SET_LAYERS_KEY,
  PERMISSION_SET_REF_KEY,
  permissionSetBuckets,
  permissionSetLabel,
  permissionSetOfSettings,
  permissionSetsOfBucket,
  type ChatPlanView,
  type ChatSettings,
  type ModelParametersView,
  type PermissionSet,
  type PermissionSetChoice,
  type ProbeResult,
} from "@jaira/shared/browser";

/** The half before the first slash — who answers. Empty when the id names no route. */
export function routeOf(model: string): string {
  const cut = model.indexOf("/");
  return cut > 0 ? model.slice(0, cut) : "";
}

/**
 * The provider whose models an AGENT route can be asked for.
 *
 * `claude-cli` runs Anthropic's models on a subscription and `codex-cli` passes `-c model=…` through
 * to OpenAI's, so "which model" is a real question for both — they just have no catalog rows of their
 * own, because what they publish is a binary rather than a price list. Borrowing the provider's list
 * is what makes them choosable instead of a dead end reading "picks its own".
 */
export const ROUTE_BORROWS: Record<string, string> = {
  "claude-cli": "anthropic",
  "claude-code": "anthropic",
  "codex-cli": "openai",
};

/**
 * Everything the composer reads off the plan: the settings in force, where each came from, the map of
 * tools and what it matches, the effective values, and the route. `picked` is the bucket the person
 * chose on the Permissions card, if any.
 */
export function composerFactsOf(plan: ChatPlanView | null, picked: string | undefined, stackMap?: PermissionSet) {
  const settings = plan?.settings ?? {};
  const origin = plan?.origin ?? {
    model: "unset" as const,
    reasoning: "unset" as const,
    tools: "unset" as const,
    permissions: "unset" as const,
    implementations: "unset" as const,
    permissionSet: "unset" as const,
  };
  // What this project can hold a line for, and THE MAP in force over it: one permission set, read from
  // wherever the settings keep it — the map an earlier edit here wrote, or the list, block and
  // implementations a state's own declaration arrives as. The map is what reaches the executor; a
  // permission set's name is only what to CALL it, and no match means the map is nobody's — `custom`.
  const offered = plan?.available.tools ?? [];
  const registered = offered.map((tool) => tool.name);
  // A stack's map is what its layers come to (`composerStack.ts`), handed in; until then the settings' own lines.
  const map = stackMap ?? mapOfSettings(settings);
  const tools = heldTools(map);
  const permissionSets: readonly PermissionSetChoice[] = plan?.available.permissionSets ?? [];
  const buckets = permissionSetBuckets(permissionSets);
  const openedOn = plan?.available.bucket ?? DEFAULT_PERMISSION_SET_BUCKET;
  const bucket = picked !== undefined && buckets.some((row) => row.path === picked) ? picked : openedOn;
  const rows = permissionSetsOfBucket(permissionSets, bucket);
  const matched = matchPermissionSet(map, permissionSets, bucket, registered);
  // Never blank. A control with nothing in it cannot be read as "this is what will happen", which is
  // the only question this row exists to answer.
  const effective = plan?.effective ?? { reasoning: "…", permissions: "…" };
  // Which CLI is answering, if one is — it changes what "default" means for both model and tools.
  const cliRoute = ROUTE_BORROWS[routeOf(effective.model ?? "")] !== undefined ? routeOf(effective.model ?? "") : undefined;
  // What the box edits: the override if there is one, else the resolved value it would replace.
  const current = settings.model ?? effective.model ?? "";
  // The route the message would go out on — whose account's allowance the number beside the model
  // reads, and whether a message sent now waits for a reset (usage-readings contract).
  const route = routeOf(effective.model ?? "") || undefined;
  // One origin for both permission cards, for the same reason: a map chosen here is the person's
  // choice on both, and otherwise each says where its half of the state's declaration came from.
  const chosen = origin.permissionSet === "override";
  const permissionsOrigin = chosen ? ("override" as const) : origin.permissions;
  const toolsOrigin = chosen ? ("override" as const) : origin.tools;
  return { settings, origin, offered, registered, map, tools, permissionSets, buckets, openedOn, bucket, rows, matched, effective, cliRoute, current, route, permissionsOrigin, toolsOrigin };
}
export type ComposerFacts = ReturnType<typeof composerFactsOf>;

/**
 * The map a composer's settings say ON THEIR OWN: a whole map as it is, the lines a STACK writes beside
 * its `layers` (decision 0023 §2.6 — what the layers come to is the engine's to compose), nothing for a
 * bare reference, and the state's declaration where nothing is chosen. Never a parse of `layers` as a line.
 */
export function mapOfSettings(settings: ChatSettings): PermissionSet {
  const node = settings.permissionSet as unknown;
  if (typeof node === "string") return { entries: {} };
  if (node !== null && typeof node === "object" && !Array.isArray(node) && (Object.hasOwn(node, PERMISSION_SET_LAYERS_KEY) || Object.hasOwn(node, PERMISSION_SET_REF_KEY))) {
    return parsePermissionSet(ownLinesOf(node)).permissionSet;
  }
  return permissionSetOfSettings(settings).permissionSet;
}

/** The four chips' words at rest: the model, the thinking level, the permission set, the tools. */
export function chipValuesOf(plan: ChatPlanView | null, facts: ComposerFacts, thinking: ModelParametersView | undefined): { model: string; thinking: string; permissions: string; tools: string } {
  const { effective, tools, matched, cliRoute, settings } = facts;
  return {
    model: effective.model ?? "no model configured",
    // "—" for a model that takes no level: a level shown there would be one nothing sends.
    thinking: thinking?.reasoning === false ? "—" : effective.reasoning,
    // A MATCH, never a memory: the permission set's name while the map is exactly that permission set's,
    // `custom` the moment a line differs. A call that declares no tools has no map to
    // match, and says what decides instead — main words that, from the compiled policy.
    permissions: plan === null || tools.length === 0 ? effective.permissions : matched !== undefined ? permissionSetLabel(matched) : "custom",
    // An empty list means two different things and the chip has to say which. On a CLI
    // route with nothing declared it is the DEFAULT — leave the agent its own tools — and
    // reading "no tools" there was the chip contradicting what would run.
    tools:
      tools.length === 0
        ? cliRoute !== undefined && !declaresTools(settings)
          ? "default tools"
          : "no tools"
        : tools.length === 1
          ? tools[0]!
          : `${tools.length} tools`,
  };
}

/** The chips' words, by chip — `chipValuesOf`'s. */
export type ChipWords = ReturnType<typeof chipValuesOf>;

/**
 * How a narrow composer keeps its chips on one line (the composer mockups, 2026-10-25: design 1, "words
 * drop in steps", the rule the wait pills follow): every word; then shorter words; then the model's
 * name, and an icon for each other chip; then icons alone. A chip without words still names itself and
 * its answer in its title, and its card says it in full.
 */
export type ChipStep = 0 | 1 | 2 | 3;
export const CHIP_ORDER = ["model", "thinking", "permissions", "tools"] as const;

/** The shorter words: the model without its route, "default" for the model's own level, a count without "tools". */
export function shortChipWords(words: ChipWords): ChipWords {
  const cut = words.model.indexOf("/");
  const count = /^(\d+) tools$/.exec(words.tools);
  return {
    model: cut >= 0 && cut < words.model.length - 1 ? words.model.slice(cut + 1) : words.model,
    thinking: words.thinking === "the model's default" ? "default" : words.thinking,
    permissions: words.permissions,
    tools: count !== null ? count[1]! : words.tools === "default tools" ? "default" : words.tools === "no tools" ? "none" : words.tools,
  };
}

/** Each chip's words at a step; `null` is its icon alone. */
export function chipWordsAt(words: ChipWords, step: ChipStep): Record<keyof ChipWords, string | null> {
  if (step === 0) return words;
  const short = shortChipWords(words);
  if (step === 1) return short;
  return { model: step === 2 ? short.model : null, thinking: null, permissions: null, tools: null };
}

/** A chip's width, drawn, in each of its looks. */
export interface ChipWidths {
  full: number;
  short: number;
  icon: number;
}

/**
 * The first step whose chips fit `room`, `gap` apart — with the live note's words beside them while
 * there are words (`noteWords`, its gap in); icons alone when nothing does.
 */
export function chipStepOf(room: number, chips: readonly ChipWidths[], gap: number, noteWords = 0): ChipStep {
  const width = (step: ChipStep): number =>
    chips.reduce((sum, chip, i) => sum + (step === 0 ? chip.full : step === 1 ? chip.short : step === 2 && i === 0 ? chip.short : chip.icon), 0) + gap * Math.max(0, chips.length - 1) + (step <= 1 ? noteWords : 0);
  for (const step of [0, 1, 2] as const) if (width(step) <= room) return step;
  return 3;
}

/** The send button's tooltip: what Enter will do right now — nothing, while the route that would answer is down. */
export function sendTitleOf(spent: boolean, busy: boolean | undefined, down?: RouteDown): string {
  if (down !== undefined) return `Cannot send: ${down.why}`;
  return spent ? "Enter to send — it waits until the limit resets" : busy === true ? "Enter to send — this joins the turn in flight" : "Enter to send, Shift+Enter for a new line";
}

/**
 * Whether Enter does anything right now — `joinable` names the two hosts that say no while busy; `down`,
 * the route that would answer cannot (a message sent to it is refused before it goes anywhere).
 */
export function canSendOf(disabled: string | undefined, busy: boolean | undefined, joinable: boolean | undefined, down?: RouteDown): boolean {
  return disabled === undefined && down === undefined && (busy !== true || joinable === true);
}

/** Why the route a message would go to cannot take it, and whether signing in is the fix. */
export interface RouteDown {
  route: string;
  why: string;
  signIn: boolean;
  /** Its sign-in is on file and stopped working: the button says Sign in again. */
  again?: boolean;
  /** Who it is, as the agents are named (`EXECUTOR_TITLES`): the down chip's first words. */
  agent: string;
  /** What is wrong, in a few words: the down chip's last words, and all of them when it is short. */
  state: "signed out" | "sign-in expired" | "can't run here";
}

/**
 * The composer's route, when the last check found it down (`agentDownOf`): signed out, or not able to run.
 *
 * The route stays the one the composer shows (2026-11-12, the person: "the default route shouldnt change if
 * it becomes unavailable, it should stay but turn red"), and this is what turns it red, says why and holds
 * the send. `undefined` for a route no check has looked at, or one that is up.
 */
export function routeDownOf(route: string | undefined, probes: Readonly<Record<string, ProbeResult>> | undefined): RouteDown | undefined {
  if (route === undefined || route === "") return undefined;
  const probe = probes?.[route];
  const down = agentDownOf(probe);
  if (down === undefined) return undefined;
  const state = !down.signIn ? "can't run here" : down.again === true ? "sign-in expired" : "signed out";
  return { route, ...down, agent: EXECUTOR_TITLES[probe!.name] ?? probe!.name, state };
}

/**
 * The model chip's words while its route is down (2026-12-04, the person picked design B of the
 * signed-out composer: a split chip, "Claude Code · signed out" with Sign in beside it): who and what is
 * wrong in full, what is wrong alone when short. The route itself stays in the chip's title.
 */
export function downChipWords(down: RouteDown): { full: string; short: string } {
  return { full: `${down.agent} · ${down.state}`, short: down.state };
}

/** The half joined to the down chip, which fixes it there: sign in (again), or check again. */
export function downFixWordsOf(down: RouteDown, signing: boolean, checking: boolean): string {
  if (down.signIn) return signing ? "Signing in…" : down.again === true ? "Sign in again" : "Sign in";
  return checking ? "Checking…" : "Check again";
}
