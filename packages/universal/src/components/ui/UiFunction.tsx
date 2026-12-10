import { createContext, useContext, useEffect, useState, type JSX, type ReactNode } from "react";
import type { JsonValue } from "@declarative-ai/json";
import type { UiFunctionInfo } from "@jaira/shared/browser";
import { drawnBy } from "@declarative-ai/hw-ui";
import { UiFunctionView as HostedView } from "@declarative-ai/hw-ui/react";
import { invoke } from "@jaira/ui/store";
import { Txt } from "@mist-weaver-framework/ui";
import { loadUiModule } from "./uiModules";

/**
 * A workflow's own React component, drawn in the conversation (decision 0035).
 *
 * The component is the task's — frozen into its snapshot when the run began, approved as code that
 * runs with the app's privileges — and `@declarative-ai/hw-ui/react` is the host around it: it loads
 * the code once per task and name, mounts it with the props the workflow passed, and keeps a component
 * that throws from taking the page with it. What is JaiRA's here is where the code comes from and how
 * a problem or a wait reads.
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
  return (
    <HostedView
      name={name}
      cacheKey={`${project ?? ""}\u0000${taskId}\u0000${name}`}
      load={() => loadUiModule({ taskId, name, project })}
      props={props}
      onSubmit={onSubmit}
      submitted={submitted}
      renderProblem={(message) => <Problem>{message}</Problem>}
      renderLoading={(drawn) => <Txt spec={{ voice: "app", scale: 12 / 12.5, color: "dim" }}>Loading {drawn}…</Txt>}
    />
  );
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
