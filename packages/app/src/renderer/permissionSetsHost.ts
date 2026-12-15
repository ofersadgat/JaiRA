/**
 * Settings → Tools → Permission sets' host: the state the view is drawn from, the writes it asks main
 * for, and what the rail lists — as a hook and pure functions. Nothing here draws: `PermissionSets.tsx`
 * (`packages/universal/src/components/settings/permissions`) does.
 */
import { useCallback, useEffect, useState } from "react";
import {
  declOfPermissionSet,
  overridesOf,
  parsePermissionSet,
  permissionSetIdAt,
  permissionSetFileLabel,
  permissionSetOfAt,
  permissionSetsAt,
  rebasePermissionSetChange,
  resolvePermissionSetChoice,
  type ConfigLayer,
  type McpServerStatus,
  type PermissionSet,
  type PermissionSetAt,
  type PermissionSetDecl,
  type PermissionSetDrafts,
  type PermissionSetsView as PermissionSetsData,
  type SetLayer,
  type WritableLayer,
  type WritableSetLayer,
  JAIRA_PERMISSIONS,
} from "@jaira/shared/browser";
import { permissionSetRailRows as railRows, type PermissionSetChoiceOf, type PermissionSetRailRow, type RailFolds, type StandingLayers } from "@mist-weaver-framework/settings-ui/permissions/rail";

// What the rail has chosen and its tabs' ids are the framework's (`settings-ui`'s `rail.ts`, 2026-12-14).
export { BUCKET_TAB, choiceOfTab, newTab, permissionSetTab, tabOfChoice } from "@mist-weaver-framework/settings-ui/permissions/rail";
export type { PermissionSetChoiceOf } from "@mist-weaver-framework/settings-ui/permissions/rail";

/**
 * What the pane reads, and where a change lands, for the layer Settings' path makes.
 *
 * Every one of the settings' six holds permission sets of its own (`SetLayer`, decision 0023 amended
 * 2026-11-18): a layer the engine lists reads its own and writes its own. One it does not — an engine
 * from before, which keeps sets only in the project and Shared, read on another machine — reads as the
 * nearest layer that does (this project when one is read, else Shared), and has nowhere to write until
 * the person says which.
 */
export function permissionSetLayersOf(layer: ConfigLayer, layers: readonly SetLayer[]): { reads: SetLayer; writesTo: WritableSetLayer | undefined } {
  if (layers.includes(layer)) return { reads: layer, writesTo: layer };
  return { reads: layers.includes("project") ? "project" : "base", writesTo: undefined };
}

// The rail's folds, a bucket's standing layers, and the rail's rows are the framework's (`rail.ts`).
export { newPermissionSetProblem, standingBucketsOf, standingIdsOf } from "@mist-weaver-framework/settings-ui/permissions/rail";
export type { PermissionSetRailRow, RailFolds, StandingLayers } from "@mist-weaver-framework/settings-ui/permissions/rail";

/** `permissions.layers` of the settings in effect, or none — what the rail's bucket headings list. */
export function standingLayersOf(config: { effective?: unknown } | null | undefined): StandingLayers {
  const effective = config?.effective;
  const block = effective !== null && typeof effective === "object" && !Array.isArray(effective) ? (effective as Record<string, unknown>)["permissions"] : undefined;
  const layers = block !== null && typeof block === "object" && !Array.isArray(block) ? (block as Record<string, unknown>)["layers"] : undefined;
  if (layers === null || typeof layers !== "object" || Array.isArray(layers)) return {};
  const out: Record<string, string[]> = {};
  for (const [bucket, list] of Object.entries(layers as Record<string, unknown>)) {
    if (Array.isArray(list)) out[bucket] = list.filter((each): each is string => typeof each === "string" && each.trim().length > 0).map((each) => each.trim());
  }
  return out;
}

/**
 * The rail, as rows — the framework's (`permissionSetRailRows`), with JaiRA's model, where a layer with
 * nowhere to write (`writesTo` absent) has no `+` rows and no dots.
 */
export function permissionSetRailRows(ats: readonly PermissionSetAt[], writesTo: WritableSetLayer | undefined, drafts: PermissionSetDrafts, folds?: RailFolds, standing: StandingLayers = {}): PermissionSetRailRow[] {
  return railRows(JAIRA_PERMISSIONS, ats, writesTo !== undefined, drafts, folds, standing);
}

/**
 * What saving this draft will do to the file, where that is worth saying BEFORE the save: a line the
 * followed permission set holds was taken out, which `$ref` plus siblings cannot say, so the file is written
 * whole and stops following. Names the lines, or is empty.
 */
export function detachingLines(at: PermissionSetAt, draft: PermissionSet | undefined): string[] {
  if (draft === undefined || !at.here || at.source.follows === undefined || at.lower?.decl === undefined) return [];
  return overridesOf(at.lower.decl, declOfPermissionSet(draft)).dropped;
}

/** The map a new permission set starts as: nothing offered, and everything else asked about. */
export const NEW_PERMISSION_SET: PermissionSetDecl = { other: "ask" };

export const LOWER_NAME: Readonly<Record<SetLayer, string>> = {
  system: "what ships",
  base: "the shared one",
  project: "this project's",
  machine: "this machine's",
  projectMachine: "this project's on this machine",
  you: "yours",
  projectYou: "yours for this project",
};
/** A layer a copy can be written into, as "Copy to …" and "copied to …" name it. */
export const INTO_NAME: Readonly<Record<WritableSetLayer, string>> = {
  base: "Shared",
  project: "this project",
  machine: "this machine",
  projectMachine: "this project on this machine",
  you: "Just you",
  projectYou: "you in this project",
};
/**
 * What a layer the engine keeps no permission sets for is told, in place of a copy of its own — an
 * engine before 2026-11-18, read on another machine, has them only in the project and Shared.
 */
export const NO_SETS_HERE = "That machine's JaiRA is older and keeps permission sets only in a project and in Shared";

const NO_STANDING: StandingLayers = {};

/** The three calls the pane makes — the host's, so the view has no channel of its own. */
export interface PermissionSetsChannel {
  read: () => Promise<PermissionSetsData>;
  write: (request: { id: string; layer: WritableSetLayer; permissionSet: PermissionSetDecl }) => Promise<unknown>;
  reset: (request: { id: string; layer: WritableSetLayer }) => Promise<unknown>;
}

/** Everything the view is drawn from, and every write it asks for — `PermissionSetsView`'s props. */
export interface PermissionSetsViewProps {
  data: PermissionSetsData;
  layer: SetLayer;
  writesTo: WritableSetLayer | undefined;
  choice: PermissionSetChoiceOf | undefined;
  onChoice: (next: PermissionSetChoiceOf) => void;
  drafts: PermissionSetDrafts;
  onDraft: (id: string, next: PermissionSet | undefined) => void;
  comparing: boolean;
  onCompare: (open: boolean) => void;
  naming: { bucket?: string; name?: string };
  onNaming: (next: { bucket?: string; name?: string }) => void;
  locked: boolean;
  problem: string | null;
  onSave: (id: string, permissionSet: PermissionSet) => void;
  onReset: (id: string) => void;
  onCopy: (id: string, next: PermissionSet) => void;
  asking?: string | undefined;
  onCopyTo: (into: WritableLayer | null) => void;
  puttingBack: boolean;
  onPutBack: (open: boolean) => void;
  told: string | null;
  onAdd: (bucket: string, name: string) => void;
  folds?: ReadonlySet<string> | undefined;
  startAdding?: string | undefined;
  startMode?: { subject: string; open: "menu" | "function" } | undefined;
  mcp?: readonly McpServerStatus[] | undefined;
  openBuckets?: ReadonlySet<string> | undefined;
  onBucket?: ((bucket: string) => void) | undefined;
  /** Each bucket's standing layers, from settings (`permissions.layers`). */
  standing: StandingLayers;
  /** "Show it in a stack" (decision 0023 §4.3): whether the table is drawn, and the base picked for it. */
  stack: { shown: boolean; base?: string | undefined };
  onStack: (next: { shown: boolean; base?: string | undefined }) => void;
}

/** A change made on the personal layer, held while the person says which layer it goes to. */
interface HeldChange {
  id: string;
  /** The map as the card showed it, and as the change left it — what {@link rebasePermissionSetChange} replays. */
  from: PermissionSetDecl;
  to: PermissionSetDecl;
}

/**
 * The state the view is drawn from, and the writes it asks for.
 *
 * Drafts are kept PER LAYER AND PERMISSION_SET, so that looking at another permission set loses
 * nothing. The selection is an id, not an index, which is the whole of "the selection survives a
 * save" — and a first change's copy: the records are re-read, the host does not remount, and the id
 * still resolves, now to the layer's own file. Until the first read, what the page says instead.
 */
export function usePermissionSetsHost({
  channel,
  layer,
  busy,
  focus,
  onData,
  mcp,
  standing = NO_STANDING,
}: {
  channel: PermissionSetsChannel;
  layer: ConfigLayer;
  busy: boolean;
  focus?: { id: string; nonce: number } | undefined;
  onData?: ((data: PermissionSetsData) => void) | undefined;
  mcp?: readonly McpServerStatus[] | undefined;
  standing?: StandingLayers | undefined;
}): { props: PermissionSetsViewProps } | { waiting: string } {
  const [data, setData] = useState<PermissionSetsData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [wanted, setWanted] = useState<PermissionSetChoiceOf | undefined>(undefined);
  const [pending, setPending] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, PermissionSetDrafts>>>({});
  const [comparing, setComparing] = useState(false);
  const [naming, setNaming] = useState<{ bucket?: string; name?: string }>({});
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [puttingBack, setPuttingBack] = useState(false);
  const [held, setHeld] = useState<HeldChange | null>(null);
  const [told, setTold] = useState<string | null>(null);
  /**
   * Where each set's personal-layer changes went, once asked: the next change to it goes there too
   * without asking again, for as long as the page is open.
   */
  const [sentTo, setSentTo] = useState<Readonly<Record<string, WritableLayer>>>({});
  /** The rail's open buckets — see {@link RailFolds}. */
  const [openBuckets, setOpenBuckets] = useState<ReadonlySet<string>>(new Set());
  /** The bucket the chosen set was last opened in, so choosing one opens its bucket once, not always. */
  const [opened, setOpened] = useState<string | undefined>(undefined);
  /** "Show it in a stack": kept across the sets, so a base once picked stays picked. */
  const [stack, setStack] = useState<{ shown: boolean; base?: string | undefined }>({ shown: false });

  const load = useCallback(
    (): Promise<void> =>
      channel.read().then(
        (next) => {
          setData(next);
          setFailed(null);
          onData?.(next);
        },
        (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)),
      ),
    [channel, onData],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (focus === undefined) return;
    setWanted({ permissionSet: focus.id });
    setComparing(false);
    setProblem(null);
  }, [focus]);
  // A question asked on one layer is not a question on another.
  useEffect(() => {
    setHeld(null);
    setTold(null);
    setPuttingBack(false);
  }, [layer]);

  if (data === null) return { waiting: failed !== null ? `Permission sets could not be read — ${failed}` : "Reading permission sets…" };

  const { reads, writesTo } = permissionSetLayersOf(layer, data.layers);
  const ats = permissionSetsAt(data.records, reads);
  const chosenId = wanted !== undefined && wanted !== "bucket" && "permissionSet" in wanted ? wanted.permissionSet : undefined;
  const resolved = resolvePermissionSetChoice(ats, chosenId, pending);
  const choice: PermissionSetChoiceOf | undefined = wanted === "bucket" || (wanted !== undefined && "newIn" in wanted) ? wanted : resolved !== undefined ? { permissionSet: resolved } : undefined;
  if (pending !== null && ats.some((at) => at.id === pending)) setPending(null);
  // The bucket of what is on screen — and every bucket above it — opens when the choice moves there.
  const holding = choice === undefined || choice === "bucket" ? undefined : "newIn" in choice ? choice.newIn : ats.find((at) => at.id === choice.permissionSet)?.bucket;
  if (holding !== undefined && holding !== opened) {
    setOpened(holding);
    const parts = holding.split("/");
    setOpenBuckets((current) => new Set([...current, ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))]));
  }

  const dropDraft = (at: SetLayer, id: string): void =>
    setDrafts((current) => {
      const { [id]: _gone, ...rest } = current[at] ?? {};
      return { ...current, [at]: rest };
    });

  /** One write at a time, re-read after it, and whatever it was refused with said in the pane. */
  const run = (act: () => Promise<unknown>, after: () => void): void => {
    setWriting(true);
    setProblem(null);
    void act()
      .then(after, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
      .then(load)
      .finally(() => setWriting(false));
  };

  /**
   * A personal-layer change, sent where the person said: replayed over the set as THAT layer sees it
   * (so none of a nearer layer's lines ride along), written there, and said — with where it landed,
   * and when a nearer copy means the layer being read will not show it.
   */
  const send = ({ id, from, to }: HeldChange, into: WritableLayer): void => {
    const there = permissionSetsAt(data.records, into).find((one) => one.id === id);
    const onto = there?.source.decl !== undefined ? declOfPermissionSet(parsePermissionSet(there.source.decl).permissionSet) : from;
    const file = there?.here === true ? there.source.file : permissionSetFileLabel(into, id);
    const nearer = ats.find((one) => one.id === id);
    const hidden = into === "base" && reads === "project" && nearer?.here === true && nearer.source.follows?.startsWith("$BASE/") !== true;
    run(
      () => channel.write({ id, layer: into, permissionSet: rebasePermissionSetChange(from, to, onto) }),
      () => {
        setHeld(null);
        setSentTo((current) => ({ ...current, [id]: into }));
        setTold(`${there?.here === true ? `Changed in ${INTO_NAME[into]}` : `Copied to ${INTO_NAME[into]}, with your change`} — ${file}.` + (hidden ? " This project has its own copy, and that is the one it reads." : ""));
      },
    );
  };

  return {
    props: {
      data,
      layer: reads,
      writesTo,
      choice,
      onChoice: (next) => {
        setWanted(next);
        setComparing(false);
        setProblem(null);
        setPuttingBack(false);
        setHeld(null);
        setTold(null);
      },
      drafts: drafts[reads] ?? {},
      onDraft: (id, next) => (next === undefined ? dropDraft(reads, id) : setDrafts((current) => ({ ...current, [reads]: { ...current[reads], [id]: next } }))),
      comparing,
      onCompare: setComparing,
      naming,
      onNaming: setNaming,
      locked: busy || writing,
      problem,
      mcp,
      standing,
      stack,
      onStack: setStack,
      openBuckets,
      onBucket: (bucket) =>
        setOpenBuckets((current) => {
          const next = new Set(current);
          if (next.has(bucket)) next.delete(bucket);
          else next.add(bucket);
          return next;
        }),
      onSave: (id, permissionSet) => {
        if (writesTo === undefined) return;
        run(
          () => channel.write({ id, layer: writesTo, permissionSet: declOfPermissionSet(permissionSet) }),
          () => dropDraft(reads, id),
        );
      },
      onReset: (id) => {
        if (writesTo === undefined) return;
        run(
          () => channel.reset({ id, layer: writesTo }),
          () => {
            dropDraft(reads, id);
            setComparing(false);
            setPuttingBack(false);
          },
        );
      },
      puttingBack,
      onPutBack: setPuttingBack,
      onCopy: (id, next) => {
        const at = ats.find((one) => one.id === id);
        if (at?.source.decl === undefined) return;
        const to = declOfPermissionSet(next);
        if (writesTo !== undefined) {
          // The map as shown, with the one change: the writer keeps what the lower layer says as a
          // `$ref` and writes only the line that differs — the copy and the change are one write.
          run(
            () => channel.write({ id, layer: writesTo, permissionSet: to }),
            () => setWanted({ permissionSet: id }),
          );
          return;
        }
        const change: HeldChange = { id, from: declOfPermissionSet(permissionSetOfAt(at)), to };
        const known = sentTo[id];
        if (known !== undefined) send(change, known);
        else {
          setTold(null);
          setHeld(change);
        }
      },
      asking: held?.id,
      onCopyTo: (into) => {
        if (held === null) return;
        if (into === null) setHeld(null);
        else send(held, into);
      },
      told,
      onAdd: (bucket, name) => {
        if (writesTo === undefined) return;
        const id = permissionSetIdAt(bucket, name);
        run(
          () => channel.write({ id, layer: writesTo, permissionSet: NEW_PERMISSION_SET }),
          () => {
            setPending(id);
            setWanted({ permissionSet: id });
            setNaming({});
          },
        );
      },
    },
  };
}
