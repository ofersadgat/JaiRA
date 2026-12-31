import { useEffect, useMemo, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import type { ConfigLayer, ConfigView, PathWrite, SandboxProviderId, SandboxStatusView } from "@jaira/shared/browser";
import { resetSandboxWrite, sandboxLimitWrite, sandboxPageOf, sandboxProviderWrite } from "@jaira/ui/sandboxModel";
import { invoke } from "@jaira/ui/store";
import { Txt, useTokens } from "@mist-weaver-framework/ui";
import { SettingsSection } from "@mist-weaver-framework/settings-ui";
import { Checkbox } from "../form/inputs";
import { SelectInput } from "./fields";
import { Act } from "./ProtectedBranchesSection";

const SUB = { voice: "app", scale: 11 / 12.5, lineHeight: 1.4, color: "dim" } as const;

/**
 * Settings → Tools → Sandbox (decision 0036): what holds an agent's commands while they run, and each of its
 * limits. How it looks:
 *
 *   the choice       a row: the menu, Reset where this layer says something; under it a line of what the
 *                    choice comes to (app 11, --dim), and in --warn why commands are being refused
 *   a limit          only with a sandbox chosen: a check, its name app 12.5, and app 11 --dim what it comes to
 *   the notes        app 11 --dim, under a line
 *   every row        padding 10 16
 */
export function SandboxSection({ machine, config, layer, locked, busy, onWrite }: { machine: string | undefined; config: ConfigView | null; layer: ConfigLayer; locked: boolean; busy: boolean; onWrite: (writes: PathWrite[]) => void }): JSX.Element {
  const t = useTokens();
  const [status, setStatus] = useState<SandboxStatusView | undefined>(undefined);
  useEffect(() => {
    let live = true;
    invoke("sandbox:status", machine !== undefined ? { machine } : {}).then(
      (next) => live && setStatus(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [machine]);
  const page = useMemo(() => sandboxPageOf(config, layer, status), [config, layer, status]);
  return (
    <SettingsSection id="sandbox" title="Sandbox" info="An agent’s permissions are checked on the command it asks to run. A sandbox also holds what that command does once it is running, such as the files a script opens." wide>
      <View flexDirection="column" gap={6} paddingVertical={10} paddingHorizontal={16}>
        <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={8}>
          <Txt spec={{ voice: "app", scale: 1 }}>Run commands in</Txt>
          <SelectInput value={page.provider} options={page.choices} disabled={locked || busy} onChange={(next) => onWrite([sandboxProviderWrite(next as SandboxProviderId)])} />
          {!locked && page.stated ? <Act t={t} words="Reset" label="Reset sandbox" onPress={() => onWrite([resetSandboxWrite()])} disabled={busy} /> : null}
        </View>
        <Txt spec={SUB}>{page.says}</Txt>
        {page.problem !== undefined ? <Txt spec={{ ...SUB, color: "warn" }}>{page.problem}</Txt> : null}
      </View>
      {page.provider !== "off"
        ? page.limits.map((limit) => (
            <View key={limit.key} testID={`sandbox-${limit.key}`} flexDirection="row" alignItems="flex-start" gap={8} paddingVertical={10} paddingHorizontal={16}>
              <Checkbox checked={limit.on} disabled={locked || busy} label={`Limit: ${limit.label}`} onChange={(on) => onWrite([sandboxLimitWrite(limit.key, on)])} />
              <View flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
                <Txt spec={{ voice: "app", scale: 1 }}>{limit.label}</Txt>
                <Txt spec={SUB}>{limit.says}</Txt>
              </View>
            </View>
          ))
        : null}
      {page.notes.length > 0 ? (
        <View flexDirection="column" gap={6} paddingVertical={10} paddingHorizontal={16} borderTopWidth={1} borderTopColor={t.v("line") as never}>
          {page.notes.map((note) => (
            <Txt key={note} spec={SUB}>
              {note}
            </Txt>
          ))}
        </View>
      ) : null}
    </SettingsSection>
  );
}
