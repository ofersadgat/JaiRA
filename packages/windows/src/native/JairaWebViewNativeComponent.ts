/**
 * The Windows app's own web view (`windows/JaiRA/JairaWebView.cpp`): WebView2, for the universal
 * tree's islands (react-native-webview has no Windows implementation for the new architecture).
 *
 * WebView2 cannot draw into React Native's composition tree here (its visuals are the system
 * compositor's, React Native's are WinAppSDK's, and an island of the one cannot be linked under the
 * other), so it is a window of its own, a child of the app's, kept over the component by the component
 * itself: the native side knows where it stands and hears what moves it (`JairaWebView.cpp`, `Follow`).
 * Being a window, it draws over anything React Native draws there: under a dialog it hides, and a menu
 * or a card over it is cut out of it (`holes`), as it is cut to what the scroll views round it show.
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
import type { DirectEventHandler, Float, Int32 } from "react-native/Libraries/Types/CodegenTypes";
import type * as React from "react";

type MessageEvent = Readonly<{ data: string }>;
type LoadEvent = Readonly<{ url: string }>;
/** A button pressed on the page: 0 the left, 1 the right, 2 the middle. */
type PressEvent = Readonly<{ button: Int32 }>;

export interface NativeProps extends ViewProps {
  /** What to load: an address, `https://island.jaira/<component>/index.html` for an island page. */
  source: string;
  /** Whether the page scrolls itself (an island sized to its content does not). */
  scrollEnabled?: boolean;
  /** No longer said or read (the component places itself): kept so the generated native code stands as it is. */
  frameX?: Float;
  frameY?: Float;
  frameWidth?: Float;
  frameHeight?: Float;
  /** No longer said or read, as the frame. */
  clipX?: Float;
  clipY?: Float;
  clipWidth?: Float;
  clipHeight?: Float;
  shown?: boolean;
  /**
   * Where the floats over the window are (a menu, a card), in the window's points: `x,y,w,h` each, `;`
   * between. The page cuts them out of its window, which would otherwise draw over them
   * (`floats/overlay.tsx`, `useFloatHole`).
   */
  holes?: string;
  onMessage?: DirectEventHandler<MessageEvent>;
  onLoadEnd?: DirectEventHandler<LoadEvent>;
  /**
   * A press on the page. It never reaches React Native's touch handling (the page is a window of its
   * own), and the keys go to the page after it (`JairaWebView.cpp`, `Mouse`): what React Native had
   * focused is told so here.
   */
  onPagePress?: DirectEventHandler<PressEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  postMessage: (viewRef: React.ElementRef<ComponentType>, data: string) => void;
  injectJavaScript: (viewRef: React.ElementRef<ComponentType>, script: string) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({ supportedCommands: ["postMessage", "injectJavaScript"] });

export default codegenNativeComponent<NativeProps>("JairaWebView") as ComponentType;
