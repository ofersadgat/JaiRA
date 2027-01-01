/** A composer's names, read from the engine (`chat:names`, `chat:asked`). An engine older than they are has none: an @ is a file's there. */
import { createContext, useEffect, useMemo, useRef, useState } from "react";
import type { Names } from "@declarative-ai/llm/names";
import type { JsonValue } from "@declarative-ai/json";
import type { ChatAskedView, ChatNamesView, ChatSettings } from "@jaira/shared/browser";
import { leadingOf, namesOfView, type Leading, type Moved } from "./chatNames";
import { invoke } from "./store";

/** Whose message it is: a conversation's, or the first of one that starts at `stateId`. */
export interface NamesHost {
  project?: string | undefined;
  taskId?: string | undefined;
  instanceId?: string | undefined;
  stateId?: string | undefined;
}

export interface AskedNames {
  view: ChatNamesView | undefined;
  leading: Leading | undefined;
  /** What sending it would do; held from the last answer while a newer one is on its way. */
  asked: ChatAskedView | undefined;
  /** What the box was asked for, of the workflow the message starts; `give` says all of it again. */
  given: Readonly<Record<string, JsonValue>>;
  give: (inputs: Record<string, JsonValue>) => void;
}

const NOTHING: Readonly<Record<string, JsonValue>> = {};

/** The names a project's messages may start with, read again each time `reading` begins. */
export function useChatNames(project: string | undefined, reading: boolean): ChatNamesView | undefined {
  const [held, setHeld] = useState<{ project: string | undefined; view: ChatNamesView }>();
  useEffect(() => {
    if (!reading) return;
    let live = true;
    invoke("chat:names", project !== undefined ? { project } : {}).then(
      (view) => live && setHeld({ project, view }),
      () => undefined,
    );
    return () => void (live = false);
  }, [project, reading]);
  return held !== undefined && held.project === project ? held.view : undefined;
}

/** `starts`: what the conversation asks, where that comes to a workflow now: a message with no @ starts it as if it named it. */
export function useAskedNames(host: NamesHost | undefined, draft: string, overrides: ChatSettings, starts?: string, since?: string): AskedNames {
  const { project, taskId, instanceId, stateId } = host ?? {};
  const view = useChatNames(project, host !== undefined && draft.includes("@"));
  const names = useMemo(() => (view === undefined ? undefined : namesOfView(view)), [view]);
  const leading = useMemo(() => (host === undefined || names === undefined ? undefined : leadingOf(draft, names)), [host === undefined, names, draft]);
  const head = leading?.head ?? (starts !== undefined && draft.trim() !== "" ? `@${starts} ` : "");
  const [filled, setFilled] = useState<{ head: string; inputs: Record<string, JsonValue> }>();
  const inputs = filled !== undefined && filled.head === head ? filled.inputs : NOTHING;
  const [asked, setAsked] = useState<ChatAskedView>();
  const given = JSON.stringify([overrides, inputs]);
  const settings = useRef(overrides);
  settings.current = inputs === NOTHING ? overrides : { ...overrides, run: { workflow: "", inputs } };
  useEffect(() => {
    if (head === "") return setAsked(undefined);
    let live = true;
    const at = { ...(project !== undefined ? { project } : {}), ...(taskId !== undefined ? { taskId, instanceId: instanceId ?? "" } : {}), ...(stateId !== undefined ? { stateId } : {}) };
    invoke("chat:asked", { message: head, overrides: settings.current, ...at }).then(
      (answer) => live && setAsked(answer ?? undefined),
      (e: unknown) => live && setAsked({ says: [], refused: e instanceof Error ? e.message : String(e) }),
    );
    return () => void (live = false);
  }, [head, given, project, taskId, instanceId, stateId, since]);
  return { view, leading, asked: head === "" ? undefined : asked, given: inputs, give: (next) => setFilled({ head, inputs: next }) };
}

/** What a transcript's messages say of the names they start with: which they are, and where the conversation moved, by turn. */
export const MessageNamesContext = createContext<{ names: Names; moves: ReadonlyMap<number, Moved> } | null>(null);
