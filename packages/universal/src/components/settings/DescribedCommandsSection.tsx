import type { JSX } from "react";
import { View } from "@tamagui/core";
import type { ConfigLayer, ConfigView, PathWrite } from "@jaira/shared/browser";
import { describedRowsOf, undescribeWrite } from "@jaira/ui/describeModel";
import { Txt, useTokens } from "@mist-weaver-framework/ui";
import { SettingsSection } from "@mist-weaver-framework/settings-ui";
import { Act } from "./ProtectedBranchesSection";

/**
 * Settings → Tools → Commands you described (decision 0007 §4, amended 2026-12-30): what somebody said each
 * command does with its files, from its approval — listed, and taken back. How it looks:
 *
 *   a row     row, gap 10, min height 34, padding 5 16: its name data 12/600, 150 wide; what it
 *             does app 11.5 --dim; Remove, where this layer says it, else `set in another layer`
 */
export function DescribedCommandsSection({ config, layer, locked, busy, onWrite }: { config: ConfigView | null; layer: ConfigLayer; locked: boolean; busy: boolean; onWrite: (writes: PathWrite[]) => void }): JSX.Element {
  const t = useTokens();
  const rows = describedRowsOf(config, layer);
  return (
    <SettingsSection id="described-commands" title="Commands you described" info="What a command does with its files, so its calls are asked about by the files they use. This allows nothing. A command is described from its approval." wide>
      {rows.length === 0 ? <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} paddingVertical={10} paddingHorizontal={16}>None yet. When a command JaiRA does not know asks for approval, its card offers to describe it.</Txt> : null}
      {rows.map((row) => (
        <View key={row.command} flexDirection="row" alignItems="center" gap={10} minHeight={34} paddingVertical={5} paddingHorizontal={16}>
          <View width={150} flexShrink={0}>
            <Txt spec={{ voice: "data", scale: 1, weight: 600 }} ellip>
              {row.command}
            </Txt>
          </View>
          <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
            {row.says}
          </Txt>
          {!row.stated ? <Txt spec={{ voice: "app", scale: 10.5 / 12.5, color: "tok-hint" }}>set in another layer</Txt> : !locked ? <Act t={t} words="Remove" label={`Remove what was said of ${row.command}`} onPress={() => onWrite([undescribeWrite(row.command)])} disabled={busy} /> : null}
        </View>
      ))}
    </SettingsSection>
  );
}
