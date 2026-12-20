import { useEffect, useState, type JSX } from "react";
import { TextInput, View } from "react-native";
import { OverlayHost, dispatchWindowKey } from "@mist-weaver-framework/ui";
import { TamaguiProvider } from "@tamagui/core";
import { Replayed, TokenRoot, UniversalApp, config, installNativeErrorReporting } from "@jaira/universal";
import { Remote } from "../../client/src/Remote";
import { StrictLayout } from "../../client/src/native/StrictLayout";
import { host } from "./host";
import { OpacityTest } from "./OpacityTest";

/**
 * A test screen instead of the app, for a development check that needs no clicking: what
 * `$TMPDIR/jaira-macos-screen.txt` names (JaiRA for Windows' `%TEMP%\jaira-windows-screen.txt`).
 * `undefined` until the file has been read, `""` when it names none.
 */
function useTestScreen(): string | undefined {
  const [screen, setScreen] = useState<string | undefined>(undefined);
  useEffect(() => {
    void host.readTextFile(`${host.tempDir()}/jaira-macos-screen.txt`).then(
      (text) => setScreen(text?.trim() ?? ""),
      () => setScreen(""),
    );
  }, []);
  return screen;
}

/**
 * JaiRA in a native Mac window (react-native-macos): what Electron's window loads
 * (`packages/client/src/routes/index.web.tsx`), drawn by React Native instead of react-native-web, as
 * JaiRA for Windows' is (`packages/windows/src/WindowsApp.tsx`).
 *
 * The window has its bridge before this loads (`desktopBridge.ts`, as Electron's preload), so `Remote`
 * passes straight through: no pairing, and the device is the machine (`device:self`). The shell lays
 * itself out at the window's size, as a desktop's does.
 */
installNativeErrorReporting();

export function MacApp(): JSX.Element | null {
  const test = useTestScreen();
  if (test === undefined) return null;
  if (test === "opacity") {
    return (
      <TamaguiProvider config={config} defaultTheme="light">
        <OpacityTest />
      </TamaguiProvider>
    );
  }
  return (
    <View
      style={{ flex: 1 }}
      // The view the window hands a key to when no view has the focus (`AppDelegate.mm`, `JairaWindow`),
      // found by this name; it is never folded into its parent, having one.
      nativeID="jaira-window-keys"
      // Every key the window hears, for what listens on the whole window (`onWindowKey`): the menus'
      // Escape, the shown set's arrows, the composer stack's keys.
      // (react-native-macos' props, which React Native's own typings do not have.)
      {...({
        onKeyDown: (e: never) => {
          const typing = TextInput.State.currentlyFocusedInput() != null;
          // Option with an arrow in a text box moves by a word there, as on any Mac, and is the box's
          // alone: the history it walks on Windows (Alt+←, Alt+→) is ⌘[ and ⌘] here, the menu bar's.
          const key = (e as { nativeEvent: { key?: string; altKey?: boolean } }).nativeEvent;
          if (typing && key.altKey === true && (key.key === "ArrowLeft" || key.key === "ArrowRight")) return;
          dispatchWindowKey(e, "capture", typing);
          dispatchWindowKey(e, "bubble", typing);
        },
      } as object)}
    >
      <StrictLayout>
        <Remote
          frame={(screen) => (
            <TamaguiProvider config={config} defaultTheme="light">
              <Replayed>
                <TokenRoot palette="ink" scheme="light">
                  {screen}
                </TokenRoot>
              </Replayed>
            </TamaguiProvider>
          )}
        >
          <TamaguiProvider config={config} defaultTheme="light">
            <Replayed>
              <View style={{ flex: 1 }}>
                <UniversalApp />
                {/* Over everything: what web portals into `<body>` (tooltips, hover cards). */}
                <OverlayHost />
              </View>
            </Replayed>
          </TamaguiProvider>
        </Remote>
      </StrictLayout>
    </View>
  );
}
