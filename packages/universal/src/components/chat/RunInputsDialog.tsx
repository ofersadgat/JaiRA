import { useState, type JSX } from "react";
import { ScrollView } from "react-native";
import { View } from "@tamagui/core";
import type { JsonValue } from "@declarative-ai/json";
import type { ChatRunView } from "@jaira/shared/browser";
import { useRunCheck } from "@jaira/ui/newTaskModel";
import { runInputsOf, type RunField, type RunValues } from "@jaira/ui/runForm";
import { useTouched } from "@jaira/ui/schemaForm/check";
import { Button, Txt, useEnterSubmits } from "@mist-weaver-framework/ui";
import { ModalBox } from "../floats/Modal";
import { RunInputs } from "../panel/RunPanel";

const SUB = { voice: "app", scale: 11.5 / 12.5, lineHeight: 1.4, color: "dim" } as const;

const joined = (names: readonly string[]): string => names.join(" and ");

/**
 * Everything a workflow named in a message takes (decision 0041 §7), less what the message itself gives it:
 * the form its run panel has, holding what its alias and the box have said so far. Nothing is sent from
 * here; the message is, with these.
 *
 *   the dialog   `ModalBox`, 480 wide; its title app 17/700, what the message gives under it app 11.5 --dim
 */
export function RunInputsDialog({ run, onUse, onClose }: { run: ChatRunView; onUse: (inputs: Record<string, JsonValue>) => void; onClose: () => void }): JSX.Element {
  const asked = run.inputs.filter((input) => input.from !== "text" && input.from !== "files");
  const fields: RunField[] = asked.map(({ name, schema, description, required }) => {
    const shape = schema !== null && typeof schema === "object" && !Array.isArray(schema) ? (schema as Record<string, JsonValue>) : {};
    return { name, schema: description !== undefined ? { ...shape, description } : shape, declared: shape, required, description: description ?? "" };
  });
  const [values, setValues] = useState<RunValues>(() => Object.fromEntries(asked.flatMap(({ name, value }) => (value !== undefined ? [[name, value]] : []))));
  const check = useRunCheck(fields, values);
  const { touched, touch } = useTouched(run.workflow);
  const unset = asked.filter(({ name, required }) => required && values[name] === undefined).map(({ name }) => name);
  const blocked = unset.length > 0 || check.errors.length > 0;
  const use = (): void => {
    if (blocked) return;
    onUse(runInputsOf(fields, values) as Record<string, JsonValue>);
    onClose();
  };
  const form = useEnterSubmits(use);
  const typed = run.inputs.filter((input) => input.from === "text").map(({ name }) => name);
  const attached = run.inputs.filter((input) => input.from === "files").map(({ name }) => name);
  const gives = [...(typed.length > 0 ? [`what you typed is its ${joined(typed)}`] : []), ...(attached.length > 0 ? [`what you attach is its ${joined(attached)}`] : [])].join(", ");
  return (
    <ModalBox onDismiss={onClose} label={`What ${run.workflow} is given`} testID="run-inputs" width={480}>
      <View ref={form as never} flexDirection="column">
        <Txt spec={{ voice: "app", scale: 17 / 12.5, weight: 700, lineHeight: 1.35 }}>{`What ${run.workflow} is given`}</Txt>
        <Txt spec={SUB} marginTop={4} marginBottom={12}>
          {gives === "" ? "It goes with your message." : `${gives[0]!.toUpperCase()}${gives.slice(1)}.`}
        </Txt>
        <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
          <RunInputs fields={fields} values={values} check={check} touched={touched} touch={touch} onChange={setValues} />
        </ScrollView>
        <View flexDirection="row" justifyContent="flex-end" gap={8} marginTop={16}>
          <Button kind="ghost" onPress={onClose}>
            Cancel
          </Button>
          <Button kind="primary" disabled={blocked} title={unset.length > 0 ? `${joined(unset)} ${unset.length === 1 ? "is" : "are"} not set` : ""} onPress={use}>
            Use these
          </Button>
        </View>
      </View>
    </ModalBox>
  );
}
