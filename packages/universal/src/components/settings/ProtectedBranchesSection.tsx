import { useEffect, useMemo, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import type { ConfigLayer, ConfigView, PathWrite, ProtectedBranchesView } from "@jaira/shared/browser";
import { alsoProtectProblem, alsoProtectWrite, protectedBranchesPageOf, protectionWrite, resetProtectionWrite } from "@jaira/ui/protectedBranchesModel";
import { invoke } from "@jaira/ui/store";
import { Press, Txt, useTokens, type Tokens } from "@mist-weaver-framework/ui";
import { SettingsSection } from "@mist-weaver-framework/settings-ui";
import { Checkbox } from "../form/inputs";
import { TextField } from "./fields";

const SUB = { voice: "app", scale: 11 / 12.5, lineHeight: 1.4, color: "dim" } as const;

/**
 * Settings → Tools → Protected branches (decision 0007 §4, amended 2026-12-30): what a permission for
 * "any unprotected branch" leaves out. Two sources that are read, each switched here with what it comes to
 * now, and the names and prefixes written here. Each write is the page's layer's alone. How it looks:
 *
 *   a source         a check, its words app 12.5, and under them its branches data 11 and app 11 --dim (--warn
 *                    where it did not answer); padding 10 16, as the last row
 *   also protect     its branches as chips (data 10.5, --panel-2, radius 5), each with ×; a box and Add
 */
export function ProtectedBranchesSection({ project, config, layer, locked, busy, onWrite }: { project: string | null; config: ConfigView | null; layer: ConfigLayer; locked: boolean; busy: boolean; onWrite: (writes: PathWrite[]) => void }): JSX.Element {
  const t = useTokens();
  const [view, setView] = useState<ProtectedBranchesView | null | undefined>(project === null ? null : undefined);
  const [text, setText] = useState("");
  const said = useMemo(() => JSON.stringify((config?.effective as { permissions?: { protectedBranches?: unknown } } | undefined)?.permissions?.protectedBranches ?? null), [config]);
  // Read again when the setting changes: which sources count is part of what it says.
  useEffect(() => {
    if (project === null) {
      setView(null);
      return;
    }
    let live = true;
    invoke("permissions:protectedBranches", { project }).then(
      (next) => live && setView(next),
      () => live && setView({ remotes: [] }),
    );
    return () => {
      live = false;
    };
  }, [project, said]);
  const page = protectedBranchesPageOf(config, layer, view);
  const problem = text.trim() === "" ? undefined : alsoProtectProblem(text, page.also);
  const add = (): void => {
    if (text.trim() === "" || problem !== undefined || busy) return;
    onWrite([alsoProtectWrite([...page.also, text.trim()])]);
    setText("");
  };
  return (
    <SettingsSection id="protected-branches" title="Protected branches" info="A permission for “any unprotected branch” leaves these out, so a push to one still asks." wide>
      {page.sources.map((source) => (
        <View key={source.key} testID={`protect-${source.key}`} flexDirection="row" alignItems="flex-start" gap={8} paddingVertical={10} paddingHorizontal={16}>
          <Checkbox checked={source.on} disabled={locked || busy} label={source.label} onChange={(on) => onWrite([protectionWrite(source.key, on)])} />
          <View flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0}>
            <Txt spec={{ voice: "app", scale: 1 }}>{source.label}</Txt>
            {source.branches.length > 0 ? <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }}>{source.branches.join(", ")}</Txt> : null}
            {source.notes.map((note) => (
              <Txt key={note.text} spec={{ ...SUB, ...(note.warn && source.on ? { color: "warn" } : {}) }}>
                {note.text}
              </Txt>
            ))}
          </View>
        </View>
      ))}
      <View flexDirection="column" paddingVertical={10} paddingHorizontal={16}>
      <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={6}>
        <Txt spec={{ voice: "app", scale: 1 }}>Also protect</Txt>
        {page.also.map((branch) => (
          <View key={branch} flexDirection="row" alignItems="center" gap={4} paddingVertical={2} paddingHorizontal={6} borderRadius={5} backgroundColor={t.v("panel-2") as never}>
            <Txt spec={{ voice: "data", scale: 10.5 / 12 }}>{branch}</Txt>
            {!locked ? (
              <Press disabled={busy} onPress={() => onWrite([alsoProtectWrite(page.also.filter((each) => each !== branch))])} label={`Stop protecting ${branch}`} fill={false} paddingHorizontal={3}>
                <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }}>×</Txt>
              </Press>
            ) : null}
          </View>
        ))}
        {!locked ? (
          <>
            <TextField value={text} onChange={setText} placeholder="develop or release/**" mono width={190} label="Branch to protect" onSubmit={add} />
            <Act t={t} words="Add" label="Protect the branch" onPress={add} disabled={busy || text.trim() === "" || problem !== undefined} />
          </>
        ) : null}
        {!locked && page.stated ? <Act t={t} words="Reset" label="Reset protected branches" onPress={() => onWrite([resetProtectionWrite()])} disabled={busy} /> : null}
      </View>
      {problem !== undefined ? <Txt spec={{ ...SUB, color: "warn" }} marginTop={4}>{problem}</Txt> : null}
      {page.unknown !== undefined ? <Txt spec={{ ...SUB, color: "warn" }} marginTop={6}>{page.unknown}</Txt> : null}
      </View>
    </SettingsSection>
  );
}

/** A word that does something, on its --accent wash. */
export function Act({ t, words, label, onPress, disabled = false }: { t: Tokens; words: string; label: string; onPress: () => void; disabled?: boolean }): JSX.Element {
  return (
    <Press onPress={onPress} disabled={disabled} label={label} fill={false} box={({ hovered }) => ({ paddingVertical: 5, paddingHorizontal: 10, borderRadius: 7, backgroundColor: hovered ? t.tint("accent", 14) : t.tint("accent", 9) })}>
      <Txt spec={{ voice: "app", scale: 11.5 / 12.5, weight: 500, color: "accent" }}>{words}</Txt>
    </Press>
  );
}
