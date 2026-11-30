/**
 * The Windows app's own web view (`windows/JaiRA/JairaWebView.cpp`): WebView2, for the universal
 * tree's islands (react-native-webview has no Windows implementation for the new architecture).
 *
 * WebView2 cannot draw into React Native's composition tree here (its visuals are the system
 * compositor's, React Native's are WinAppSDK's, and an island of the one cannot be linked under the
 * other), so it is a window of its own, a child of the app's, kept over the component: the component
 * measures where it stands in the window and says so (`frameX`…`frameHeight`, in the window's DIPs;
 * the shim in `shims/react-native-webview.tsx`). Being a window, it draws over anything React Native
 * draws there (a menu, a dialog), and a scroller round it cuts it only as the component says (`clip…`).
 * The page draws into that window as a DirectComposition visual, with no window of its own: the pointer
 * over it is the window's, handed to the page (`JairaWebView.cpp`, `Mouse`).
 *
 * It speaks what the island pages expect of react-native-webview (`packages/client/island/host.tsx`):
 * `window.ReactNativeWebView.postMessage` out, `message` events in.
 *
 * The codegen for the native side reads this file (`npm run codegen`).
 */
import { codegenNativeCommands, codegenNativeComponent } from "react-native";
import type { HostComponent, ViewProps } from "react-native";
import type { DirectEventHandler, Float } from "react-native/Libraries/Types/CodegenTypes";
import type * as React from "react";

type MessageEvent = Readonly<{ data: string }>;
type LoadEvent = Readonly<{ url: string }>;

export interface NativeProps extends ViewProps {
  /** What to load: an address, `https://island.jaira/<component>/index.html` for an island page. */
  source: string;
  /** Whether the page scrolls itself (an island sized to its content does not). */
  scrollEnabled?: boolean;
  /** Where the component stands in the window, in DIPs; shown only while `shown` and the frame has a size. */
  frameX?: Float;
  frameY?: Float;
  frameWidth?: Float;
  frameHeight?: Float;
  /** The part of the window the scrollers round it let it show in, in DIPs; absent, all of it. */
  clipX?: Float;
  clipY?: Float;
  clipWidth?: Float;
  clipHeight?: Float;
  shown?: boolean;
  onMessage?: DirectEventHandler<MessageEvent>;
  onLoadEnd?: DirectEventHandler<LoadEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  postMessage: (viewRef: React.ElementRef<ComponentType>, data: string) => void;
  injectJavaScript: (viewRef: React.ElementRef<ComponentType>, script: string) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({ supportedCommands: ["postMessage", "injectJavaScript"] });

export default codegenNativeComponent<NativeProps>("JairaWebView") as ComponentType;
