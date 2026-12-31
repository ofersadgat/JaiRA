import { useState, type JSX } from "react";
import { ScrollView } from "react-native";
import { View } from "@tamagui/core";
import type { CommandUses, DescribeCommandRequest, DescriptionReach, FlagUse, PendingApproval } from "@jaira/shared/browser";
import { REACH_WORDS, chooseUse, describeRequestOf, describeViewOf, forgetRequestOf } from "@jaira/ui/describeModel";
import { invoke } from "@jaira/ui/store";
import { Button, Txt, useTokens } from "@mist-weaver-framework/ui";
import { SelectInput } from "../settings/fields";
import { ModalBox } from "./Modal";

const SUB = { voice: "app", scale: 11.5 / 12.5, lineHeight: 1.4, color: "dim" } as const;
/** Past this many rows, they scroll. */
const ROOM = 5;

/**
 * What a command does with its files, said by the person (decision 0007 §4, amended 2026-12-30): opened
 * from its approval, one row per word and flag of the call, each set to what it is. It allows nothing.
 * Saved, the waiting call is judged again and its card asks about the files. How it looks:
 *
 *   the dialog       `ModalBox`, 520 wide; its title app 17/700
 *   a row            a --line rule over it, padding 9 0: the words data 12/600 over app 11.5 --dim, and
 *                    what they are, a select, at the end
 *   the foot         how long it is remembered, a select, under a rule; then the buttons, at the end
 */
export function DescribeCommand({ pending, uses, onClose, staged = false }: { pending: PendingApproval; uses: CommandUses; onClose: () => void; staged?: boolean }): JSX.Element {
  const t = useTokens();
  const [chosen, setChosen] = useState<Record<string, FlagUse>>({});
  const [reach, setReach] = useState<DescriptionReach>("conversation");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = describeViewOf(uses, chosen);
  const send = async (request: DescribeCommandRequest): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await invoke("permissions:describeCommand", request);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const rule = { borderTopWidth: 1, borderTopColor: t.v("line") as never } as const;
  const rows = view.rows.map((row) => (
    <View key={row.key} testID={`describe-row-${row.key}`} flexDirection="row" alignItems="center" gap={10} paddingVertical={9} {...rule}>
      <View flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
        <Txt spec={{ voice: "data", scale: 1, weight: 600 }}>{row.text}</Txt>
        <Txt spec={SUB}>{row.how}</Txt>
      </View>
      <SelectInput value={row.use} options={row.options} disabled={busy} onChange={(use) => setChosen(chooseUse(chosen, row, use as FlagUse))} />
    </View>
  ));
  return (
    <ModalBox staged={staged} {...(busy ? {} : { onDismiss: onClose })} label={view.title} testID="describe-command" width={520}>
      <Txt spec={{ voice: "app", scale: 17 / 12.5, weight: 700, lineHeight: 1.35 }}>{view.title}</Txt>
      <Txt spec={SUB} marginTop={4} marginBottom={12}>
        {view.lead}
      </Txt>
      {rows.length > ROOM ? <ScrollView style={{ maxHeight: 300 }}>{rows}</ScrollView> : rows}
      <View flexDirection="row" alignItems="center" gap={8} paddingTop={12} {...rule}>
        <Txt spec={{ voice: "app", scale: 1 }}>Remember</Txt>
        <SelectInput value={reach} options={(Object.keys(REACH_WORDS) as DescriptionReach[]).map((each) => [REACH_WORDS[each], each] as const)} disabled={busy} onChange={(next) => setReach(next as DescriptionReach)} />
      </View>
      {error !== null ? (
        <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "bad" }} marginTop={10}>
          {error}
        </Txt>
      ) : null}
      <View flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap={8} marginTop={16}>
        {uses.by === "conversation" ? (
          <View marginRight="auto">
            <Button kind="ghost" onPress={() => void send(forgetRequestOf(pending, uses))} testID="describe-forget">
              Forget this
            </Button>
          </View>
        ) : null}
        <Button kind="ghost" onPress={onClose} testID="describe-cancel">
          Cancel
        </Button>
        <Button kind="primary" onPress={() => void send(describeRequestOf(pending, uses, chosen, reach))} testID="describe-save">
          Save description
        </Button>
      </View>
    </ModalBox>
  );
}
