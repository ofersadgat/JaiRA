import type { JSX, ReactNode } from "react";
import { View as RNView, useWindowDimensions } from "react-native";
import { View, isWeb } from "@tamagui/core";
import { useTokens } from "@mist-weaver-framework/ui";
import { MenuLayer } from "@mist-weaver-framework/ui";

/**
 * A dialog over everything, on the scrim, centred — in the one layer the menus use (`MenuLayer`:
 * portalled into `<body>` on web, a transparent `Modal` on a phone). How it looks:
 *
 *   the scrim         over the whole window, --scrim, the dialog centred
 *   the dialog        --panel, 1px --line, radius 12, padding 18, 380 wide at least, at most 720 (or 90%
 *                     of the window), at most 90% of the window tall, --lift
 *   `height`          that tall, or 90% of the window where that is less: what it holds scrolls inside
 *   `wide`            1100 wide (or 94% of the window), at most 90% of its height, a column
 *
 * On JaiRA for Windows the pages (designs, artifacts in a pane) are windows of their own that draw over
 * the app: while a dialog is open they hide (`covers`, `MenuLayer.windows.tsx`).
 *
 * `onDismiss` is what a press on the scrim does, and Escape or Back: nothing, for a dialog that is not
 * let go of that way (an approval, a module to trust). `staged` draws the box alone, where it stands
 * (the specimens): no scrim, no least width, at most its place's, no shadow.
 */
export function ModalBox({
  wide = false,
  staged = false,
  onDismiss,
  label,
  testID,
  width,
  height,
  children,
}: {
  /** The dialog's own width, where it has one (the folder browser's min(560px, 90vw)): its cap too, in place of 720. */
  width?: number | string;
  /**
   * The dialog's own height, where it has one (the folder browsers'): at most 90% of the window's, so a
   * folder of many children scrolls inside it rather than growing it past the window.
   */
  height?: number;
  wide?: boolean;
  staged?: boolean;
  onDismiss?: (() => void) | undefined;
  label?: string;
  testID?: string;
  children: ReactNode;
}): JSX.Element {
  const t = useTokens();
  // At least 380 wide, but never past 90% of a window narrower than that (a phone's).
  const least = Math.min(380, Math.floor(useWindowDimensions().width * 0.9));
  const box = (
    <View
      flexDirection="column"
      backgroundColor={t.v("panel") as never}
      borderWidth={1}
      borderStyle="solid"
      borderColor={t.v("line") as never}
      borderRadius={12}
      padding={18}
      {...(staged
        ? { minWidth: 0, maxWidth: "100%", ...(wide ? { alignSelf: "stretch" } : { alignSelf: "flex-start" }) }
        : wide
          ? { width: isWeb ? "min(1100px, 94vw)" : "94%", maxWidth: isWeb ? "min(1100px, 94vw)" : "94%", maxHeight: isWeb ? "90vh" : "90%" }
          : { minWidth: least, maxWidth:
 !isWeb ? "90%" : width === undefined ? "min(720px, 90vw)" : typeof width === "number" ? `min(${width}px, 90vw)` : width, maxHeight: isWeb ? "90vh" : "90%" })}
      {...(width !== undefined ? { width } : {})}
      {...(height !== undefined ? { height: isWeb && !staged ? `min(${height}px, 90vh)` : height } : {})}
      {...((staged ? {} : { boxShadow: t.v("lift") }) as object)}
      {...(testID !== undefined ? { testID } : {})}
      {...((isWeb ? { role: "dialog", ...(label !== undefined ? { "aria-label": label } : {}) } : {}) as object)}
    >
      {children}
    </View>
  );
  if (staged) return box;
  return (
    <MenuLayer onClose={onDismiss ?? (() => undefined)} z={50} closeOnResize={false} covers>
      <RNView pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: String(t.v("scrim")) }}>
        {box}
      </RNView>
    </MenuLayer>
  );
}
