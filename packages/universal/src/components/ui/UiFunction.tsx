import { Component, createContext, createElement, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ErrorInfo, type JSX, type ReactNode } from "react";
import type { JsonValue } from "@declarative-ai/json";
import { GET_UI_SUBMIT_VALUE, uiComponentNameOf, type UiFunctionInfo } from "@jaira/shared/browser";
import { invoke } from "@jaira/ui/store";
import { Txt } from "../../primitives";
import { loadUiModule } from "./uiModules";
import type { UiModuleAddress } from "./uiRequire";

/**
 * A workflow's own React component, drawn in the conversation (decision 0035).
 *
 * The component is the task's — frozen into its snapshot when the run began, approved as code that
 * runs with the app's privileges — and this is the host around it: it loads the code once per task and
 * name, mounts it with the props the workflow passed, and keeps a component that throws from taking
 * the page with it.
 *
 *  - Drawn by NAME (a plain render), it gets its props alone.
 *  - Asked through `get_ui_submit_value`, it also gets `onSubmit`; the FIRST call is the answer, and
 *    the host ignores any after it (§3).
 *  - Once answered it is drawn again with `submitted` — present, even when the answer was null, so
 *    `'submitted' in props` tells an answered component from one still asking (§2).
 */
export function UiFunctionView({
  taskId,
  project,
  name,
  props,
  onSubmit,
  submitted,
}: {
  taskId: string;
  project?: string | undefined;
  name: string;
  props: Record<string, unknown>;
  onSubmit?: ((value: unknown) => void) | undefined;
  /** The answer, once there is one — `{ value }` so a null answer is still an answer. */
  submitted?: { value: unknown } | undefined;
}): JSX.Element {
  const loaded = useUiComponent({ taskId, name, project });
  const answered = useRef(false);
  const submit = useMemo(
    () =>
      onSubmit === undefined
        ? undefined
        : (value?: unknown): void => {
            if (answered.current) return;
            answered.current = true;
            onSubmit(value === undefined ? null : value);
          },
    [onSubmit],
  );
  if ("error" in loaded) return <Problem>{`${name} could not be drawn: ${loaded.error}`}</Problem>;
  if (loaded.component === undefined) return <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>Loading {name}…</Txt>;
  const given: Record<string, unknown> = { ...props };
  if (submitted !== undefined) given["submitted"] = submitted.value;
  else if (submit !== undefined) given["onSubmit"] = submit;
  return (
    <UiBoundary name={name}>
      {createElement(loaded.component, given)}
    </UiBoundary>
  );
}

type Loaded = { component: ComponentType<Record<string, unknown>> | undefined } | { error: string };

/** Loaded components by task and name: a conversation draws one component many times. */
const components = new Map<string, Promise<ComponentType<Record<string, unknown>>>>();

function useUiComponent(address: UiModuleAddress): Loaded {
  const key = `${address.project ?? ""}\u0000${address.taskId}\u0000${address.name}`;
  const [loaded, setLoaded] = useState<Loaded>({ component: undefined });
  useEffect(() => {
    let live = true;
    let pending = components.get(key);
    if (pending === undefined) {
      pending = loadUiModule(address).then((exports) => {
        const found = exports[address.name] ?? exports["default"];
        if (typeof found !== "function") throw new Error(`its module exports no component named '${address.name}'`);
        return found as ComponentType<Record<string, unknown>>;
      });
      // A failed load is not kept: the next draw asks again (the engine may simply not have been there).
      pending.catch(() => components.delete(key));
      components.set(key, pending);
    }
    pending.then(
      (component) => live && setLoaded({ component }),
      (e: unknown) => live && setLoaded({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return loaded;
}

/**
 * The names of a task's UI functions (`ui:functions`) — what tells a call that DREW something from any
 * other call. Read once per task; empty until it is read, and for a task with none.
 */
const listed = new Map<string, Promise<Record<string, UiFunctionInfo>>>();
const NONE: ReadonlySet<string> = new Set();

export function useUiFunctionNames(taskId: string | undefined, project: string | undefined): ReadonlySet<string> {
  const key = taskId === undefined ? undefined : `${project ?? ""}\u0000${taskId}`;
  const [names, setNames] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    if (key === undefined || taskId === undefined) return;
    let live = true;
    let pending = listed.get(key);
    if (pending === undefined) {
      pending = invoke("ui:functions", { taskId, ...(project !== undefined && project !== "" ? { project } : {}) });
      pending.catch(() => listed.delete(key));
      listed.set(key, pending);
    }
    pending.then(
      (found) => live && setNames(new Set(Object.keys(found))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key, taskId, project]);
  return names;
}

/**
 * The task a transcript's calls were made by, for a view whose rows carry none of their own (a program's
 * rows in the task view: `RunTranscript`'s `ProgramRows`). A conversation's rows carry it on their
 * `ArtifactSurface`, which wins.
 */
export const UiFunctionTaskContext = createContext<{ taskId: string; project?: string | undefined } | undefined>(undefined);

/**
 * What a call row draws under itself when the call was a UI function's (decision 0035): the component a
 * plain call drew, with the props it was called with, or the one `get_ui_submit_value` asked, drawn
 * with what was submitted. `undefined` for any other call, a call that failed, and an ask still open
 * (the open question is the gate's, drawn by `CallGateContext`).
 */
/** A call row's entry: `fn` is the function a program's call made, where `name` is its step's label. */
type UiCall = { name: string; fn?: string | undefined; args?: JsonValue | undefined; result?: JsonValue | undefined; ok?: boolean | undefined };
type UiHost = { taskId?: string | undefined; project?: string | null | undefined } | undefined;

function useUiTask(host: UiHost): { taskId: string | undefined; project: string | undefined; names: ReadonlySet<string> } {
  const fallback = useContext(UiFunctionTaskContext);
  const taskId = host?.taskId ?? fallback?.taskId;
  const project = (host?.taskId !== undefined ? host.project : fallback?.project) ?? undefined;
  return { taskId, project, names: useUiFunctionNames(taskId, project) };
}

const argsOf = (call: UiCall): Record<string, JsonValue> => (call.args !== null && typeof call.args === "object" && !Array.isArray(call.args) ? (call.args as Record<string, JsonValue>) : {});

/** Which UI function a call drew, if it drew one: its own name, or the component it asked through the helper. */
function drawnBy(call: UiCall, names: ReadonlySet<string>): string | undefined {
  if (call.ok === false) return undefined;
  const fn = call.fn ?? call.name;
  if (names.has(fn)) return fn;
  const component = uiComponentNameOf(argsOf(call)["component"]);
  return fn === GET_UI_SUBMIT_VALUE && component !== undefined && names.has(component) ? component : undefined;
}

/** Whether a call drew a UI function — kept out of a summary's fold, as a question is, so it is seen. */
export function useDrawsUi(host: UiHost): (call: UiCall) => boolean {
  const { names } = useUiTask(host);
  return (call) => drawnBy(call, names) !== undefined;
}

export function useUiFunctionCall(call: UiCall, host: UiHost): ReactNode | undefined {
  const { taskId, project, names } = useUiTask(host);
  const drawn = drawnBy(call, names);
  if (taskId === undefined || drawn === undefined) return undefined;
  const args = argsOf(call);
  if (drawn === (call.fn ?? call.name)) return <UiFunctionView taskId={taskId} project={project} name={drawn} props={args} />;
  const component = drawn;
  if (call.result === undefined) return undefined;
  const props = args["props"];
  return (
    <UiFunctionView
      taskId={taskId}
      project={project}
      name={component}
      props={props !== null && typeof props === "object" && !Array.isArray(props) ? (props as Record<string, unknown>) : {}}
      submitted={{ value: call.result }}
    />
  );
}

function Problem({ children }: { children: string }): JSX.Element {
  return <Txt spec={{ voice: "app", scale: 13 / 12.5, color: "bad" }}>{children}</Txt>;
}

/** A component that throws says so in its place; the conversation around it carries on. */
class UiBoundary extends Component<{ children: ReactNode; name: string }, { error: string | undefined }> {
  override state: { error: string | undefined } = { error: undefined };

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {}

  override render(): ReactNode {
    if (this.state.error !== undefined) return <Problem>{`${this.props.name} failed while drawing: ${this.state.error}`}</Problem>;
    return this.props.children;
  }
}
