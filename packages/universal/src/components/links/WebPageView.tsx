import { useRef, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { Txt, edge } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { SpIcon } from "../panel/SidePanel";
import { openExternal } from "./links";
import { WebPage, type WebPageHandle, type WebPageState } from "@mist-weaver-framework/ui";

/**
 * A web page a link opened in context (`web` entry), wherever it is placed: a bar over the live page.
 *
 *   the bar      row, centred, gap 2, padding 3 6, --panel-2, a --line under it
 *                ‹ back, › forward, ↻ reload (dimmed while it loads), then where the page is now in data
 *                10.5/12 --dim on one line (its title before it, app 11.5/12.5 --text, when it has one),
 *                then ↗ "Open in your browser" — what it is at NOW, not the link it opened at
 *   the page     fills the rest (`WebPage`)
 */
export function WebPageView({ url }: { url: string }): JSX.Element {
  const t = useTokens();
  const page = useRef<WebPageHandle>(null);
  const [state, setState] = useState<WebPageState>({ url, canBack: false, canForward: false, loading: true });
  return (
    <View flex={1} flexDirection="column" minHeight={0}>
      <View flexDirection="row" alignItems="center" gap={2} paddingVertical={3} paddingHorizontal={6} backgroundColor={t.v("panel-2") as never} {...(edge(t, { bottom: 1 }) as object)}>
        <SpIcon icon="back" label="Back" disabled={!state.canBack} onPress={() => page.current?.back()} />
        <SpIcon icon="back" label="Forward" flip disabled={!state.canForward} onPress={() => page.current?.forward()} />
        <SpIcon icon="refresh" label={state.loading ? "Loading…" : "Reload"} onPress={() => page.current?.reload()} />
        <View flex={1} minWidth={0} flexDirection="row" alignItems="baseline" gap={6} paddingHorizontal={4}>
          {state.title !== undefined ? (
            <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "text" }} numberOfLines={1} flexShrink={2}>
              {state.title}
            </Txt>
          ) : null}
          <Txt spec={{ voice: "data", scale: 10.5 / 12, color: "dim" }} numberOfLines={1} flexShrink={1}>
            {state.url}
          </Txt>
        </View>
        <SpIcon icon="external" label="Open in your browser" onPress={() => openExternal(state.url)} />
      </View>
      <View flex={1} minHeight={0}>
        <WebPage ref={page} url={url} onState={setState} />
      </View>
    </View>
  );
}
