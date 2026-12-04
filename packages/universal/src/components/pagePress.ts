import { createContext } from "react";

/**
 * What a press on a page React Native's touch handling never hears tells the views round it. On
 * Windows a web view's page is a window of its own over its component (`JairaWebView.cpp`): a press
 * there reaches no responder, so the split pane it stands in, which takes the focus on a press in it
 * (`SplitPane.tsx`, `focusProps`), is told here instead. Null outside a pane of a split.
 */
export const PagePress = createContext<(() => void) | null>(null);
