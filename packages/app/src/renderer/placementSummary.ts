/**
 * How a conversation came to run where it does, as the work summary tells work: phases of actions
 * (decision 0013 §5, ruled 2026-10-02). `PlacementSummary.tsx` draws it above the message, which is not
 * sent until it has somewhere to go.
 *
 *   Placing     each workspace asked is an action. One that has no room, or does not answer, is an
 *               action that failed (`3 workspaces asked 2✕`); a wait before asking again is one too.
 *               It ends in where the task went (`→ this machine / mist-server-3`).
 *   Starting    what was then done to get it going: its worktree made, its workflow pinned, the agent
 *               launched. A start that threw before the run said anything is "Could not start": the
 *               launch an action that failed, tagged with why (2026-12-03, a run whose setup threw
 *               read "Launching" for ever, and once that was fixed, "Launched" — neither true).
 *
 * A phase in progress shows its latest actions under it; a finished one rolls up to its chips. Placing is
 * the first round of asking, while where it goes is being decided; once a round found no room the phase
 * is Waiting for workspaces, in the waiting tone, and keeps counting (2026-12-03, the person: "placing
 * should mean that its trying to decide where to put it, 'waiting for workspaces' should mean that it
 * cannot place it anywhere"). A move between machines, one day, is a third phase in the same grammar.
 *
 * While it waits, `startNowOf` is what its "Start in …" offers: the workspaces it could be started in
 * anyway, the one suggested first.
 */
import type { HoldKind, PlacementAsk, PlacementNote, QueuedPlacement, RunTarget, StartStep } from "@jaira/shared/browser";
import { folderOf } from "./environmentModel";
import type { Said } from "./workSummary";

export type PlaceIcon = "folder" | "clock" | "arrow" | "pin" | "git" | "play";
/** What a chip is coloured as: an ask, a wait, where it went, and the three kinds of start step. */
export type PlaceHue = "ask" | "wait" | "found" | "pin" | "git" | "launch";

export interface PlaceChip {
  key: string;
  icon: PlaceIcon;
  hue: PlaceHue;
  label: string;
  /** How many of the actions it counts failed. */
  failed: number;
  /** Going on now: drawn with the pulse. */
  live?: true;
}

export interface PlaceRow {
  key: string;
  at?: number;
  icon: PlaceIcon;
  /** The machine the action was about: its row wears that machine's icon. */
  machineId?: string;
  said: Said[];
  /** Why the action failed, as its tag. */
  refused?: string;
  /** What went wrong, in full: a line of its own under the action, never cut. */
  detail?: string;
  wait?: true;
  live?: true;
  /** How long it took; or, going on now, since when. */
  tookMs?: number;
  since?: number;
}

export interface PlacePhase {
  name: string;
  /** `current`: in progress. `waiting`: in progress, and nothing has room. `done`: rolled up. `failed`: ended, and what failed is shown. */
  state: "current" | "waiting" | "done" | "failed";
  chips: PlaceChip[];
  /** Its latest actions, drawn under it while it is in progress. */
  rows: PlaceRow[];
  since: number;
  /** When it ended; absent while it is in progress. */
  until?: number;
}

export interface PlaceSummary {
  phases: PlacePhase[];
  /** Every action known, in order — what "Every step" opens. */
  every: PlaceRow[];
  /** How many actions there were in all (more than `every` holds, once it has asked more than one round). */
  steps: number;
  since: number;
  until?: number;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** A workspace as a row names it: `machine / folder`, the engine's own machine being "this machine". */
export function askNameOf(ask: Pick<PlacementAsk, "machineId" | "label" | "dir">, selfId: string | undefined): string {
  return `${ask.machineId === selfId ? "this machine" : ask.label} / ${folderOf(ask.dir)}`;
}

function askRows(asks: readonly PlacementAsk[], selfId: string | undefined): PlaceRow[] {
  return asks.map((ask, i) => ({
    key: `ask:${i}:${ask.project}`,
    at: ask.at,
    icon: "folder" as const,
    machineId: ask.machineId,
    said: [{ text: "Asked " }, { code: askNameOf(ask, selfId) }],
    ...(ask.why !== undefined ? { refused: `refused · ${ask.why}` } : {}),
  }));
}

/** What a wait is before: asking the one workspace, the one machine, or everything again. */
function againWords(target: RunTarget | undefined, asks: readonly PlacementAsk[], selfId: string | undefined): string {
  if (target?.project !== undefined) {
    const ask = asks.find((a) => a.project === target.project);
    return ask !== undefined ? `asking ${folderOf(ask.dir)} again` : "asking that workspace again";
  }
  if (target?.machine !== undefined) {
    const ask = asks.find((a) => a.machineId === target.machine);
    return `asking ${target.machine === selfId ? "this machine" : (ask?.label ?? "that machine")} again`;
  }
  return "asking again";
}

function askChips(asked: number, refused: number, waits: number): PlaceChip[] {
  const chips: PlaceChip[] = [];
  if (asked > 0) chips.push({ key: "asked", icon: "folder", hue: "ask", label: `${count(asked, "workspace")} asked`, failed: refused });
  if (waits > 0) chips.push({ key: "waits", icon: "clock", hue: "wait", label: count(waits, "wait"), failed: 0 });
  return chips;
}

/** The rounds before the latest, which nothing kept row by row: one line for all of them. */
function earlierRow(asked: number, shown: number): PlaceRow[] {
  const earlier = asked - shown;
  return earlier > 0 ? [{ key: "earlier", icon: "folder", said: [{ text: `Asked ${count(earlier, "workspace")} before that: none had room` }] }] : [];
}

const STEP_WORDS: Record<StartStep["kind"], { icon: PlaceIcon; hue: PlaceHue; chip: string; said: (what: string) => Said[] }> = {
  workspace: { icon: "git", hue: "git", chip: "worktree", said: (what) => [{ text: "Made the worktree for " }, { code: what }] },
  pin: { icon: "pin", hue: "pin", chip: "snapshot", said: (what) => [{ text: "Pinned " }, { code: what }, { text: " as it is now" }] },
  // The project's setup target its workflow asks for, run on the machine first (decision 0027).
  setup: { icon: "play", hue: "launch", chip: "setup", said: (what) => [{ text: "Ran the setup target " }, { code: what }] },
};

/**
 * The summary of a task that is being placed or waits (`queued`), or of one that was placed (`placed`,
 * with `starting` while its run has said nothing yet, and `failed` — why — when it ended before it
 * said anything). Nothing for a task that was never placed.
 */
export function placementSummaryOf(input: {
  queued?: QueuedPlacement | undefined;
  placed?: PlacementNote | undefined;
  starting?: boolean;
  failed?: string | undefined;
  agent?: string | undefined;
  selfId?: string | undefined;
}): PlaceSummary | undefined {
  const { queued, placed, selfId } = input;
  if (placed !== undefined) {
    const where = `${placed.on.machineId === selfId ? "this machine" : placed.on.label} / ${folderOf(placed.on.dir)}`;
    const found: PlaceChip = { key: "found", icon: "arrow", hue: "found", label: where, failed: 0 };
    const placing: PlacePhase = {
      name: "Placed",
      state: "done",
      chips: [...(placed.byHand === true ? [{ key: "hand", icon: "arrow" as const, hue: "ask" as const, label: "sent by hand", failed: 0 }] : []), ...askChips(placed.asked, placed.refused, placed.waits), found],
      rows: [],
      since: placed.since,
      until: placed.at,
    };
    const steps = placed.steps ?? [];
    const stepRows: PlaceRow[] = steps.map((step, i) => ({
      key: `step:${i}`,
      at: step.at,
      icon: STEP_WORDS[step.kind].icon,
      said: [...STEP_WORDS[step.kind].said(step.what), ...(step.detail !== undefined ? [{ text: ` — ${step.detail}` }] : [])],
      tookMs: step.tookMs,
    }));
    const last = steps.at(-1);
    const prepared = last !== undefined ? last.at + last.tookMs : placed.at;
    const failed = input.failed;
    const starting = failed === undefined && input.starting === true;
    const verb = failed !== undefined ? "Could not launch " : starting ? "Launching " : "Launched ";
    const launch: PlaceRow = {
      key: "launch",
      at: prepared,
      icon: "play",
      said: [{ text: verb }, ...(input.agent !== undefined ? [{ code: input.agent }, { text: " in " }] : [{ text: "the agent in " }]), { code: folderOf(placed.on.dir) }],
      ...(starting ? { live: true as const, since: prepared } : {}),
      ...(failed !== undefined ? { refused: "failed", detail: failed } : {}),
    };
    const kinds = [...new Set(steps.map((s) => s.kind))];
    const launchChip: PlaceChip = starting
      ? { key: "launch", icon: "play", hue: "launch", label: "launching", failed: 0, live: true }
      : { key: "launch", icon: "play", hue: "launch", label: input.agent ?? "agent", failed: failed !== undefined ? 1 : 0 };
    const start: PlacePhase = {
      name: failed !== undefined ? "Could not start" : starting ? "Starting" : "Started",
      state: failed !== undefined ? "failed" : starting ? "current" : "done",
      chips: [...kinds.map((kind) => ({ key: kind, icon: STEP_WORDS[kind].icon, hue: STEP_WORDS[kind].hue, label: count(steps.filter((s) => s.kind === kind).length, STEP_WORDS[kind].chip), failed: 0 })), launchChip],
      // A failed start keeps its actions open, the failed launch last: what the person has to read.
      rows: starting || failed !== undefined ? [...stepRows, launch] : [],
      since: placed.at,
      ...(starting ? {} : { until: prepared }),
    };
    const went: PlaceRow = { key: "found", at: placed.at, icon: "arrow", machineId: placed.on.machineId, said: [{ text: placed.byHand === true ? "Sent by hand to " : "Placed on " }, { code: where }] };
    return {
      phases: [placing, start],
      every: [...earlierRow(placed.asked, placed.asks.length), ...askRows(placed.asks, selfId), went, ...stepRows, launch],
      steps: placed.asked + placed.waits + 1 + steps.length + 1,
      since: placed.since,
      ...(starting ? {} : { until: prepared }),
    };
  }
  if (queued === undefined) return undefined;
  const waiting = queued.phase === "waiting";
  const rows = askRows(queued.asks, selfId);
  const wait: PlaceRow[] =
    waiting && queued.askedAt !== undefined
      ? [
          {
            key: "wait",
            at: queued.askedAt,
            icon: "clock",
            wait: true,
            said: [{ text: `Waiting ${Math.round(((queued.nextAt ?? queued.askedAt) - queued.askedAt) / 1000)} s before ${againWords(queued.target, queued.asks, selfId)}` }],
            since: queued.askedAt,
          },
        ]
      : [];
  const chips = askChips(queued.asked, queued.refused, queued.waits);
  const placing: PlacePhase = {
    name: waiting ? "Waiting for workspaces" : "Placing",
    state: waiting ? "waiting" : "current",
    chips: chips.length > 0 || waiting ? chips : [{ key: "asking", icon: "folder", hue: "ask", label: "asking", failed: 0, live: true }],
    rows: [...rows, ...wait],
    since: queued.since,
  };
  return { phases: [placing], every: [...earlierRow(queued.asked, queued.asks.length), ...rows, ...wait], steps: queued.asked + queued.waits, since: queued.since };
}

/** A workspace a waiting conversation was refused by: one it could be started in anyway (`held`), or not. */
export interface StartChoice {
  /** The workspace's project key: where `placement:runOn` sends it. */
  project: string;
  machineId: string;
  /** `machine / folder`, the engine's own machine being "this machine". */
  name: string;
  /** The folder alone: what the button names. */
  folder: string;
  /** Why it took no new run, as it said. */
  why: string;
  /** What holds it, when it could be started in anyway. Absent: nothing can start there now. */
  held?: HoldKind;
  /** What starting there anyway means, for the tooltip: "beside its uncommitted changes". */
  words?: string;
}

/** What a waiting conversation's "Start in …" offers: the suggested workspace, then every one refused. */
export interface StartNow {
  suggested: StartChoice;
  /** The suggested one first, then the others in the order they were asked. */
  choices: StartChoice[];
}

/** Mildest first: what the suggestion prefers to start past. */
const HOLD_ORDER: readonly HoldKind[] = ["changes", "cpu", "memory", "working", "full"];

const HOLD_WORDS: Record<HoldKind, string> = {
  changes: "beside its uncommitted changes",
  cpu: "though its machine is busy",
  memory: "though its machine is short of memory",
  working: "beside the task working in it",
  full: "past its cap on runs at once",
};

const sameKey = (a: string, b: string): boolean => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();

/**
 * What a conversation that waits for a workspace could be started in now, by hand (2026-12-03, the
 * person: "there should be a button / way to choose to force placement even if a workspace isnt free"):
 * every workspace the latest round asked and was refused by, and of them the suggested one — the
 * workspace it was started from when only its uncommitted changes hold it, else the one held by the
 * mildest thing (`HOLD_ORDER`), the earlier asked when level. Nothing while it is still being placed, and
 * nothing when no workspace could be started in (all offline, say).
 */
export function startNowOf(queued: QueuedPlacement | undefined, selfId: string | undefined): StartNow | undefined {
  if (queued === undefined || queued.phase !== "waiting") return undefined;
  const choices: StartChoice[] = queued.asks
    .filter((ask) => ask.why !== undefined)
    .map((ask) => ({
      project: ask.project,
      machineId: ask.machineId,
      name: askNameOf(ask, selfId),
      folder: folderOf(ask.dir),
      why: ask.why!,
      ...(ask.held !== undefined ? { held: ask.held, words: HOLD_WORDS[ask.held] } : {}),
    }));
  const rank = (c: StartChoice): number => (c.held === "changes" && sameKey(c.project, queued.project) ? -1 : HOLD_ORDER.indexOf(c.held!));
  let suggested: StartChoice | undefined;
  for (const c of choices) if (c.held !== undefined && (suggested === undefined || rank(c) < rank(suggested))) suggested = c;
  if (suggested === undefined) return undefined;
  return { suggested, choices: [suggested, ...choices.filter((c) => c !== suggested)] };
}
