import { useMemo, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { SECRET_TARGET_LABELS, type SecretTarget } from "@jaira/shared/browser";
import type { CatalogState } from "@jaira/ui/catalogModel";
import { secretTargetsOf } from "@jaira/ui/connectionsModel";
import { MODEL_PROVIDERS } from "@jaira/ui/providerSpecs";
import type { ProvidersPaneProps } from "@jaira/ui/providersPaneTypes";
import { catalogSourcesOf } from "@jaira/ui/sourcesModel";
import { invoke } from "@jaira/ui/store";
import { Button } from "@mist-weaver-framework/ui";
import type { EnginesView } from "@mist-weaver-framework/settings-ui";
import { Sources, type SourceRow } from "@mist-weaver-framework/settings-ui/library";
import { Hint, Mark } from "./bits";
import { RouteSettings } from "./connections/ProviderRows";
import { Problem } from "./connections/Row";
import { SelectInput, TextField } from "./fields";

/**
 * Settings → Models → Sources: the framework's rows (`settings-ui/library`) over JaiRA's catalog, its
 * model folders and Hugging Face. A model API's or a local server's own settings are in its row; an
 * agent's are under Connections, where it is installed and signed in.
 */
export function SourceRows({ catalog, providers, engines, onConnections, onFolders, onToken }: {
  catalog: CatalogState;
  providers: ProvidersPaneProps;
  engines: EnginesView | undefined;
  onConnections: () => void;
  onFolders: () => void;
  /** A Hugging Face token was kept, or taken away. */
  onToken: () => void;
}): JSX.Element {
  const { view, now } = catalog;
  const { routeProbes } = providers;
  const rows = useMemo((): SourceRow[] => {
    const routes = catalogSourcesOf(view, now, (route) => routeProbes[route]?.credential !== undefined).map((source): SourceRow => {
      const spec = MODEL_PROVIDERS.find((one) => one.id === source.route);
      const { setUp, action, route: _route, ...row } = source;
      return {
        ...row,
        mark: <Mark brand={source.route} state={source.state === "ready" ? "available" : source.state === "failed" ? "unavailable" : "unconfigured"} />,
        ...(action !== undefined ? { action: { label: action, ...(setUp === "agent" ? { onPress: onConnections } : {}) } } : {}),
        ...(spec !== undefined && setUp !== "agent" ? { body: () => <RouteSettings key={providers.layer} {...providers} spec={spec} /> } : {}),
      };
    });
    const found = engines?.folders ?? [];
    const here = found.reduce((sum, folder) => sum + folder.models, 0);
    const there = found.filter((folder) => folder.exists).length;
    return [
      ...routes,
      ...(engines?.folders !== undefined
        ? [{ key: "folders", name: "Model folders", mark: <Mark brand="folders" state={here > 0 ? "available" : "unconfigured"} />, state: here > 0 ? "ready" : "off", says: there === 0 ? "no folder of them is there yet" : `read from ${there === 1 ? "the one folder" : `the ${there} folders`} below`, ...(here > 0 ? { count: here === 1 ? "1 model" : `${here} models` } : {}), action: { label: "Folders", onPress: onFolders } } satisfies SourceRow]
        : []),
      {
        key: "hub",
        name: "Hugging Face",
        mark: <Mark brand="hugging-face" state="available" />,
        state: "ready",
        says: `models to install here, searched as you type${engines?.hubToken === "app" ? " · token kept, for the ones behind their maker's terms" : engines?.hubToken === "machine" ? " · uses this machine's own token" : ""}`,
        count: "searched",
        action: { label: engines?.hubToken === undefined ? "Add a token" : "Token…" },
        body: (close) => <HubToken kept={engines?.hubToken} providers={providers} onDone={() => (onToken(), close())} />,
      },
    ];
  }, [view, now, routeProbes, providers, engines]);
  return <Sources sources={rows} />;
}

/** The token that downloads a model whose maker asks a person to accept its terms first. */
function HubToken({ kept, providers, onDone }: { kept: EnginesView["hubToken"]; providers: ProvidersPaneProps; onDone: () => void }): JSX.Element {
  const targets = secretTargetsOf(providers.secrets, false);
  const [value, setValue] = useState("");
  const [target, setTarget] = useState<SecretTarget>(targets[0] ?? "base-env-local");
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const write = (next: string): void => {
    setProblem(undefined);
    invoke("secret:set", { name: "HF_TOKEN", value: next, target }).then(onDone, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };
  return (
    <View flexDirection="column" gap={8} marginLeft={30} maxWidth={520}>
      <Hint>
        {kept === "machine"
          ? "This machine is signed in to Hugging Face already (HF_TOKEN, or hf auth login), and JaiRA uses that. One kept here is used instead."
          : "Most models need none. For one behind its maker's terms, accept them on huggingface.co, then make a token that can read at huggingface.co/settings/tokens."}
      </Hint>
      <TextField value={value} label="Hugging Face token" mono secure width="100%" placeholder="hf_…" onChange={setValue} />
      <View flexDirection="row" flexWrap="wrap" alignItems="center" gap={8}>
        <SelectInput value={target} options={targets.map((one) => [SECRET_TARGET_LABELS[one], one])} onChange={(v) => setTarget(v as SecretTarget)} />
        <Button kind="primary" disabled={value.trim() === ""} onPress={() => write(value.trim())}>
          Keep it
        </Button>
        {kept === "app" ? (
          <Button kind="ghost" title="JaiRA forgets the token. It still works elsewhere until you revoke it on huggingface.co." onPress={() => write("")}>
            Forget it
          </Button>
        ) : null}
      </View>
      {problem !== undefined ? <Problem>{problem}</Problem> : null}
    </View>
  );
}
