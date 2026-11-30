#pragma once
// JairaWebView: WebView2 as a React Native component on the new architecture (Fabric), for the
// universal tree's islands (Monaco, CodeMirror, documents, artifacts). react-native-webview has no
// Windows implementation for the new architecture, so the app carries its own.
//
// It is a child window of the app's window, kept over the component where JavaScript measured it
// (`src/native/JairaWebViewNativeComponent.ts` says why, and what that costs). The page speaks
// react-native-webview's protocol (`packages/client/island/host.tsx`): `window.ReactNativeWebView.
// postMessage(text)` out (onMessage), `message` events on `window` in (the postMessage command). Island
// pages are served at https://island.jaira/<component>/index.html.

#include "NativeModules.h"

void RegisterJairaWebViewComponentView(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder);

#include <functional>
#include <string>

/**
 * A page drawn at `width`×`height` CSS pixels in a web view of its own, never seen, then taken as a PNG
 * or a PDF (`shell:exportArtboard`, as Electron's offscreen window does it): `done` gets the bytes as
 * base64, or an empty string and why. Called on the UI thread.
 */
void JairaExportPage(std::wstring const &url, int width, int height, bool pdf, std::function<void(std::string base64, std::string error)> done) noexcept;
