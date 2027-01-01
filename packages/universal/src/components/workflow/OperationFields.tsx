import type { JSX, ReactNode } from "react";
import { View } from "@tamagui/core";
import { NO_ISSUES, fieldClass, type FormIssues } from "@jaira/ui/issues";
import { CallForm, PutIn, withHole } from "@mist-weaver-framework/settings-ui";
import { modelFactsOf } from "@jaira/ui/llmConfigModel";
import { useModelParameters } from "@jaira/ui/modelParameters";
import {
  CONVERSATION_MODES,
  JSON_FIELDS,
  SIMPLE_FIELDS,
  type ConversationForm,
  type JsonField,
  type OperationFieldsForm,
  type SessionForm,
  type SimpleField,
} from "@jaira/ui/operationForm";
import {
  CONVERSATION_TITLE,
  FORK_TITLE,
  LINKED_NOTE,
  REF_HINT,
  SESSION_CHOICES,
  SESSION_NAME_TITLE,
  SESSION_TITLE,
  STRUCTURED_SESSION,
  RESERVED_KEYS,
  callOf,
  callProblemsOf,
  heldOf,
  promptsSummaryOf,
  simpleFieldShown,
  toolsSummaryOf,
  withCall,
  withField,
  withJson,
  withRef,
} from "@jaira/ui/operationFieldsModel";
import { useRunReading } from "@jaira/ui/reading";
import { useToolsFieldData } from "@jaira/ui/toolsFieldModel";
import { tip } from "@mist-weaver-framework/ui";
import { Area, Box, FieldName, Pick, SlotOpt, Sub, markOf, useLists, useReadOnly } from "./controls";
import { LinkInput, LinkPreview, LinkToggle, ReadValue } from "./Links";
import { RowControls, SlotTable } from "./SlotTable";
import { ToolsFieldControl } from "./ToolsField";

/**
 * One `operation` or `environment` block of the workflow editor: which function or model answers, the one
 * form for a call (`CallForm`: its prompts, which here may also be links, its tools, and what it is asked
 * with), then what is the step's own: the operation's inputs and output, the session and the conversation.
 * Which fields show and what an edit writes are `operationFieldsModel.ts`'s. How it looks:
 *
 *   the block            column, gap 8
 *   a field              a column, gap 4: its name (app 11/12.5 --dim 0.04em upper) over the control
 *   the fork switch      app 11/12.5
 */

/** A field: its name over its control, and what hangs under it. */
export function Field({ name, children, gap = 4 }: { name: ReactNode; children: ReactNode; gap?: number }): JSX.Element {
  return (
    <View flexDirection="column" gap={gap} minWidth={0}>
      {typeof name === "string" ? <FieldName>{name}</FieldName> : name}
      {children}
    </View>
  );
}

function SimpleFieldControl({
  spec,
  form,
  targets,
  path,
  issues,
  onChange,
  onLink,
  label = spec.label,
  under,
}: {
  spec: SimpleField;
  form: OperationFieldsForm;
  targets: readonly string[];
  path?: string | undefined;
  issues: FormIssues;
  onChange: (name: string, value: string) => void;
  onLink: (name: string, ref: string | null) => void;
  label?: string;
  /** Under the box while it holds words of its own. */
  under?: ReactNode;
}): JSX.Element | null {
  const readOnly = useReadOnly();
  const lists = useLists();
  const structured = form.structured[spec.name] === true;
  const ref = form.refs[spec.name];
  const linked = ref !== undefined;
  const value = form.fields[spec.name] ?? "";
  if (!simpleFieldShown(readOnly, form, spec)) return null;
  const mark = markOf(path === undefined ? "" : fieldClass(issues, `${path}.${spec.key}`));
  const title = structured ? REF_HINT : spec.hint;
  return (
    <Field
      name={
        <View flexDirection="row" alignItems="center">
          <FieldName>{label}</FieldName>
          {spec.linkable === true ? <LinkToggle linked={linked} disabled={structured} onToggle={(next) => onLink(spec.name, next ? (ref ?? "") : null)} /> : null}
        </View>
      }
    >
      {linked ? (
        <LinkInput value={ref} targets={targets} mark={mark} onChange={(next) => onLink(spec.name, next)} />
      ) : spec.multiline ? (
        <Area value={value} onChange={(v) => onChange(spec.name, v)} rows={spec.name === "prompt" ? 6 : 3} placeholder={structured ? "" : spec.placeholder} disabled={structured} mark={mark} title={title} />
      ) : (
        <Box value={value} onChange={(v) => onChange(spec.name, v)} placeholder={structured ? "" : spec.placeholder} disabled={structured} mark={mark} {...(tip(title) as object)} listed={spec.name === "functionRef" && lists.functions} {...(spec.type === "number" ? { inputMode: "decimal" as const } : {})} />
      )}
      {structured || linked || readOnly ? null : under}
      {structured ? <Sub>{REF_HINT}</Sub> : null}
      {linked ? <Sub>{LINKED_NOTE}</Sub> : null}
      {linked && ref !== undefined && ref.length > 0 ? <LinkPreview reference={ref} /> : null}
    </Field>
  );
}

function JsonFieldControl({ spec, form, onChange }: { spec: JsonField; form: OperationFieldsForm; onChange: (name: string, value: string) => void }): JSX.Element | null {
  if (useReadOnly() && (form.json[spec.name] ?? "").trim().length === 0) return null;
  return (
    <Field name={spec.label}>
      <Area value={form.json[spec.name] ?? ""} onChange={(v) => onChange(spec.name, v)} rows={3} code minHeight={220} placeholder={spec.placeholder} title={spec.hint} />
    </Field>
  );
}

function SessionControl({ value, path, issues, onChange }: { value: SessionForm; path?: string | undefined; issues: FormIssues; onChange: (session: SessionForm) => void }): JSX.Element | null {
  if (useReadOnly() && value.mode === "absent") return null;
  return (
    <Field name="Session">
      <RowControls>
        <Pick
          value={value.mode}
          options={[...SESSION_CHOICES, ...(value.mode === "structured" ? [STRUCTURED_SESSION] : [])]}
          disabled={value.mode === "structured"}
          mark={markOf(path === undefined ? "" : fieldClass(issues, `${path}.session`))}
          title={value.mode === "structured" ? REF_HINT : SESSION_TITLE}
          onChange={(mode) => onChange({ ...value, mode: mode as SessionForm["mode"] })}
        />
        {value.mode === "named" ? <Box value={value.name} onChange={(name) => onChange({ ...value, name })} placeholder="review" {...(tip(SESSION_NAME_TITLE) as object)} /> : null}
        {value.mode === "structured" ? <Box value={value.text} onChange={() => undefined} disabled {...(tip(REF_HINT) as object)} /> : null}
      </RowControls>
    </Field>
  );
}

function ConversationControl({ value, onChange }: { value: ConversationForm; onChange: (conversation: ConversationForm) => void }): JSX.Element | null {
  if (useReadOnly() && value.mode.length === 0) return null;
  return (
    <Field name="Conversation">
      <RowControls>
        <Pick
          value={value.mode}
          options={[{ value: "", label: "not declared" }, ...CONVERSATION_MODES.map((mode) => ({ value: mode, label: mode }))]}
          title={CONVERSATION_TITLE}
          onChange={(mode) => onChange({ ...value, mode: mode as ConversationForm["mode"] })}
        />
        {value.mode === "selected_artifacts" ? <Box value={value.artifacts} onChange={(artifacts) => onChange({ ...value, artifacts })} placeholder="plan_doc, critique" /> : null}
      </RowControls>
    </Field>
  );
}

export function OperationFieldsEditor({
  form,
  show,
  targets,
  path,
  issues = NO_ISSUES,
  inputs = [],
  onChange,
}: {
  form: OperationFieldsForm;
  show: { prompt: boolean; function: boolean };
  targets: readonly string[];
  bindingListId?: string | undefined;
  path?: string | undefined;
  issues?: FormIssues;
  /** The state's inputs, by name: what a prompt can be put together from. */
  inputs?: readonly string[];
  onChange: (form: OperationFieldsForm) => void;
}): JSX.Element {
  const readOnly = useReadOnly();
  const reading = useRunReading();
  const toolsFieldData = useToolsFieldData();
  const namedModel = form.fields["model"]?.trim();
  const thinking = useModelParameters(namedModel === "" ? undefined : namedModel);
  const setField = (name: string, value: string): void => onChange(withField(form, name, value));
  const setJson = (name: string, value: string): void => onChange(withJson(form, name, value));
  const setRef = (name: string, ref: string | null): void => onChange(withRef(form, name, ref));
  const simple = (spec: SimpleField, more: { label?: string; under?: ReactNode } = {}): JSX.Element => (
    <SimpleFieldControl key={spec.name} spec={spec} form={form} targets={targets} path={path} issues={issues} onChange={setField} onLink={setRef} {...more} />
  );
  const named = (name: string): SimpleField => SIMPLE_FIELDS.find((spec) => spec.name === name)!;
  const holes = inputs.filter((name) => name.trim() !== "").map((name) => ({ hole: `.inputs.${name}`, label: "" }));
  const toolsSummary = toolsSummaryOf(form);
  // A function's name leads the block; where a prompt may answer instead (the kind is inherited), it follows.
  const called = show.function ? (
    <>
      {simple(named("functionRef"))}
      <JsonFieldControl spec={JSON_FIELDS[0]!} form={form} onChange={setJson} />
    </>
  ) : null;
  return (
    <View flexDirection="column" gap={8} minWidth={0}>
      {show.prompt ? null : called}
      {show.prompt ? simple(named("model")) : null}
      <CallForm
        value={callOf(form)}
        onChange={(next) => onChange(withCall(form, next))}
        model={modelFactsOf(thinking)}
        reserved={RESERVED_KEYS}
        held={heldOf(form)}
        problems={callProblemsOf(issues, path)}
        reading={readOnly}
        {...(show.prompt
          ? {
              prompts: {
                hint: "What this step is told, and what it is asked.",
                summary: promptsSummaryOf(form),
                body: (
                  <View flexDirection="column" gap={13}>
                    {simple(named("system"), { label: "System prompt" })}
                    {simple(named("prompt"), {
                      label: "User prompt",
                      ...(holes.length > 0 ? { under: <PutIn holes={holes} onPut={(hole) => setField("prompt", withHole(form.fields["prompt"] ?? "", hole))} /> } : {}),
                    })}
                  </View>
                ),
              },
            }
          : {})}
        tools={{
          summary: toolsSummary,
          empty: toolsSummary === "not set",
          body:
            form.toolsField !== undefined ? (
              <ToolsFieldControl
                value={form.toolsField}
                permissionSets={toolsFieldData.permissionSets}
                tools={toolsFieldData.tools}
                readOnly={readOnly}
                {...(path !== undefined ? { block: path } : {})}
                onChange={(toolsField) => onChange({ ...form, toolsField })}
              />
            ) : (
              simple(named("tools"))
            ),
        }}
      />
      {show.prompt ? called : null}
      <SlotTable
        title="Operation inputs"
        rows={form.input}
        optional
        bindingHint=".inputs.instruction"
        targets={targets}
        {...(path === undefined ? {} : { path: `${path}.input`, issues })}
        onChange={(input) => onChange({ ...form, input })}
      />
      <SlotTable
        title="Operation output"
        rows={form.output}
        bindingHint=""
        emptyBindingMeans="the call returns this name"
        targets={targets}
        {...(path === undefined ? {} : { path: `${path}.output`, issues })}
        onChange={(output) => onChange({ ...form, output })}
      />
      {path === "operation" ? <ReadValue value={reading?.output} /> : null}
      <SessionControl value={form.session} path={path} issues={issues} onChange={(session) => onChange({ ...form, session })} />
      {readOnly && !form.fork ? null : (
        <View flexDirection="row">
          <SlotOpt wide checked={form.fork} onChange={(fork) => onChange({ ...form, fork })} title={FORK_TITLE}>
            fork the session rather than appending
          </SlotOpt>
        </View>
      )}
      <ConversationControl value={form.conversation} onChange={(conversation) => onChange({ ...form, conversation })} />
      {simple(named("path"))}
    </View>
  );
}
