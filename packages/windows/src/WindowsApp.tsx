// First: the window's size is put right before anything reads it.
import { rootLaidOut } from "./windowMetrics";
import type { JSX } from "react";
import { TextInput, View, type LayoutChangeEvent } from "react-native";
import { dispatchWindowKey, useFocusHome } from "@mist-weaver-framework/ui";
import { TamaguiProvider } from "@tamagui/core";
import { Replayed, TokenRoot, UniversalApp, config, installNativeErrorReporting } from "@jaira/universal";
import { useEffect, useState } from "react";
import { Remote } from "../../client/src/Remote";
import { StrictLayout } from "../../client/src/native/StrictLayout";
import { IslandsTab } from "../../client/src/native/IslandsTab";
import { OverlayHost } from "@mist-weaver-framework/ui";
import { host } from "./host";
import { SvgTest } from "./SvgTest";
import { ImageTest } from "./ImageTest";
import { BorderTest } from "./BorderTest";
import { FloatsTest } from "./FloatsTest";
import { SelfTest } from "./SelfTest";
import { SelectTest } from "./SelectTest";
import { TableTest } from "./TableTest";
import { MathTest } from "./MathTest";
import { TranscriptTest } from "./TranscriptTest";
import { ScrollTest } from "./ScrollTest";

/**
 * A test screen instead of the app, for a development check that needs no clicking: the island
 * harness (`IslandsTab`, what the phone's `&screen=islands` opens) when `%TEMP%\jaira-windows-screen.txt`
 * says `islands`.
 */
function useTestScreen(): string | undefined {
  const [screen, setScreen] = useState<string | undefined>(undefined);
  useEffect(() => {
    void host.readTextFile(`${host.env("TEMP")}\\jaira-windows-screen.txt`).then((text) => setScreen(text?.trim() || undefined));
  }, []);
  return screen;
}

/**
 * JaiRA in a native Windows window (react-native-windows): what Electron's window loads
 * (`packages/client/src/routes/index.web.tsx`), drawn by React Native instead of react-native-web.
 *
 * The window has its bridge before this loads (`desktopBridge.ts`, as Electron's preload), so `Remote`
 * passes straight through, as it does in Electron: no pairing, and the device is the machine
 * (`device:self`). The shell lays itself out at the window's size, as a desktop's does.
 */
installNativeErrorReporting();

const laidOut = (e: LayoutChangeEvent): void => rootLaidOut(e.nativeEvent.layout.width, e.nativeEvent.layout.height);

export function WindowsApp(): JSX.Element {
  const test = useTestScreen();
  const focus = useFocusHome();
  if (test === "scrolltest") return <ScrollTest />;
  if (test === "scrolltest:fast") return <ScrollTest fast />;
  if (test === "scrolltest:local") return <ScrollTest local />;
  if (test === "scrolltest:launch") return <ScrollTest launch />;
  if (test === "scrolltest:wheel") return <ScrollTest launch wheel />;
  if (test === "svg") return <SvgTest />;
  if (test?.startsWith("images:") === true) return <ImageTest uri={test.slice("images:".length)} />;
  if (test === "selftest") return <SelfTest />;
  if (test === "select") return <SelectTest />;
  if (test?.startsWith("transcript") === true) {
    return (
      <View style={{ flex: 1 }} onLayout={laidOut}>
        <TamaguiProvider config={config} defaultTheme="light">
          <Replayed>
            <TokenRoot palette="ink" scheme="light">
              <TranscriptTest mode={test.slice("transcript:".length)} />
              {/* Over it, as in the app: where a lane's buttons and the hover cards are drawn. */}
              <OverlayHost />
            </TokenRoot>
          </Replayed>
        </TamaguiProvider>
      </View>
    );
  }
  if (test === "borders" || test === "borders:min") {
    return (
      <View style={{ flex: 1 }} onLayout={laidOut}>
        <TamaguiProvider config={config} defaultTheme="light">
          <Replayed>
            <TokenRoot palette="ink" scheme="light">
              <BorderTest minimal={test === "borders:min"} />
            </TokenRoot>
          </Replayed>
        </TamaguiProvider>
      </View>
    );
  }
  if (test === "table" || test === "math") {
    return (
      <View style={{ flex: 1 }} onLayout={laidOut}>
        <TamaguiProvider config={config} defaultTheme="light">
          <Replayed>
            <TokenRoot palette="ink" scheme="light">
              {test === "math" ? <MathTest /> : <TableTest />}
            </TokenRoot>
          </Replayed>
        </TamaguiProvider>
      </View>
    );
  }
  if (test === "floats") {
    return (
      <TamaguiProvider config={config} defaultTheme="light">
        <Replayed>
          <TokenRoot palette="ink" scheme="light">
            <FloatsTest />
          </TokenRoot>
        </Replayed>
      </TamaguiProvider>
    );
  }
  if (test === "islands") {
    return (
      <View style={{ flex: 1 }} onLayout={laidOut}>
        <StrictLayout>
          <TamaguiProvider config={config} defaultTheme="light">
            <Replayed>
              <TokenRoot palette="ink" scheme="light">
                <IslandsTab />
              </TokenRoot>
            </Replayed>
          </TamaguiProvider>
        </StrictLayout>
      </View>
    );
  }
  return (
    <View
      // The window's size, by flex: what it says of itself is wrong (windowMetrics.ts).
      style={{ flex: 1 }}
      onLayout={laidOut}
      // Every key the window hears, for what listens on the whole window (`onWindowKey`): the menus'
      // Escape, the shown set's arrows, the composer stack's keys.
      // (React Native for Windows' props, which React Native's own typings do not have.)
      {...({
        onKeyDownCapture: (e: never) => dispatchWindowKey(e, "capture", TextInput.State.currentlyFocusedInput() != null),
        onKeyDown: (e: never) => dispatchWindowKey(e, "bubble", TextInput.State.currentlyFocusedInput() != null),
        ...focus.events,
      } as object)}
    >
      {focus.home}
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
