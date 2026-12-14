// JaiRA.cpp : Defines the entry point for the application.
//

#include "pch.h"
#include "JaiRA.h"

#include "AutolinkedNativeModules.g.h"

#include "NativeModules.h"

// JaiRA's own module: the engine's pipe, files, the clipboard (registered by AddAttributedModules).
#include "JairaHost.h"
// WebView2 as a component (the islands): registered below, beside the attributed modules.
#include "JairaWebView.h"
// The island's own input (`IInternalCompositionRootView.SendMessage`): test input in a test build, and in
// every build a press in a page's cut-out (`JairaHost.h`, `g_toContent`).
#include <winrt/Microsoft.ReactNative.Composition.Experimental.h>
// The taskbar button's id and what pinning it pins (`TakeAppIdentity`).
#include <appmodel.h>
#include <propsys.h>
#include <shellapi.h>
#include <shobjidl_core.h>
#include <string>

// React Native for Windows' tooltips (`RN_TOOLTIP`, TooltipService.cpp) are plain popup windows: one
// placed over the pointer took the click meant for what is under it, and became the active window, so
// what was typed next went to the tooltip. Every one is made to pass the pointer through and never
// to be activated.
static bool IsTooltip(HWND window) noexcept {
  wchar_t name[32];
  return GetClassNameW(window, name, 32) > 0 && wcscmp(name, L"RN_TOOLTIP") == 0;
}

static LRESULT CALLBACK TooltipHitTest(HWND window, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR, DWORD_PTR) {
  if (message == WM_NCHITTEST) return HTTRANSPARENT;
  if (message == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
  return DefSubclassProc(window, message, wParam, lParam);
}

static HHOOK g_tooltipHook = nullptr;

#if _DEBUG || !BUNDLE
// Development builds: a test's mouse. The registered message "JairaTestInput", posted to the window,
// is given to React Native for Windows as the mouse message it carries (`IInternalCompositionRootView.SendMessage`:
// a press, a move, a release, the wheel) — the message in the high half of wParam, that message's own
// wParam (the buttons and keys held, the wheel's turn) in the low half, and lParam the point in the
// content's pixels. So a press, a drag or a hover is where the test says it is: a mouse message posted
// to the content itself is read at the person's real pointer, wherever that is.
static UINT g_testInput = 0;
static winrt::Microsoft::ReactNative::ReactNativeIsland g_testIsland{nullptr};

static LRESULT CALLBACK TestInput(HWND window, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR, DWORD_PTR) {
  if (message == g_testInput && g_testInput != 0 && g_testIsland) {
    g_testIsland.as<winrt::Microsoft::ReactNative::Composition::Experimental::IInternalCompositionRootView>().SendMessage(
        static_cast<uint32_t>(wParam >> 32), static_cast<uint64_t>(wParam & 0xFFFFFFFF), lParam);
    return 0;
  }
  return DefSubclassProc(window, message, wParam, lParam);
}
#endif

static LRESULT CALLBACK MendTooltips(int code, WPARAM wParam, LPARAM lParam) {
  if (code == HCBT_CREATEWND) {
    auto *create = reinterpret_cast<CBT_CREATEWNDW *>(lParam);
    if (create->lpcs->lpszClass != nullptr && !IS_INTRESOURCE(create->lpcs->lpszClass) &&
        wcscmp(create->lpcs->lpszClass, L"RN_TOOLTIP") == 0) {
      create->lpcs->dwExStyle |= WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
      SetWindowSubclass(reinterpret_cast<HWND>(wParam), TooltipHitTest, 1, 0);
    }
  } else if (code == HCBT_ACTIVATE && IsTooltip(reinterpret_cast<HWND>(wParam))) {
    return 1;
  }
  return CallNextHookEx(g_tooltipHook, code, wParam, lParam);
}

// The taskbar button this window joins. Windows groups windows, and matches them to a pinned shortcut,
// by their AppUserModelID; without one it goes by the exe's path. Each kind of JaiRA has its own, so a
// pin of one is never the button of another:
//
//   com.mistlabs.jaira                  Electron, installed (packages/app/package.mjs `appId`)
//   com.mistlabs.jaira.app              Electron from a checkout (`npm run app`, desktop.ts)
//   com.mistlabs.jaira.windows          this app, installed (installer.nsi gives its shortcut the same)
//   com.mistlabs.jaira.windows.app      this app from a checkout, a production build (`npm run app:native`)
//   com.mistlabs.jaira.windows.dev      this app from a checkout, served by Metro (`npm run dev:native`)
//
// The MSIX has its package's own, and nothing here touches it. A checkout's build is told its id by
// `scripts/dev.mjs` (`JAIRA_APP_ID`), with the command that builds and opens it again
// (`JAIRA_RELAUNCH_COMMAND`, `JAIRA_RELAUNCH_NAME`): set on the window, they are what "Pin to taskbar"
// pins, so the pin rebuilds the checkout rather than opening whatever build was last made.
struct AppIdentity {
  std::wstring id;
  std::wstring relaunchCommand;
  std::wstring relaunchName;
};

static std::wstring TakeEnvironment(const wchar_t *name) {
  DWORD length = GetEnvironmentVariableW(name, nullptr, 0);
  if (length == 0) return {};
  std::wstring value(length, L'\0');
  value.resize(GetEnvironmentVariableW(name, value.data(), length));
  // Not handed on to what this window starts (the engine, its agents).
  SetEnvironmentVariableW(name, nullptr);
  return value;
}

static AppIdentity TakeAppIdentity() {
  AppIdentity identity{TakeEnvironment(L"JAIRA_APP_ID"), TakeEnvironment(L"JAIRA_RELAUNCH_COMMAND"), TakeEnvironment(L"JAIRA_RELAUNCH_NAME")};
  UINT32 length = 0;
  if (GetCurrentPackageFamilyName(&length, nullptr) == ERROR_INSUFFICIENT_BUFFER) return {};
  if (identity.id.empty()) identity = {L"com.mistlabs.jaira.windows", {}, {}};
  return identity;
}

// The window's own properties: its id, and when it was given one, what pinning it pins. The process's
// id (`SetCurrentProcessExplicitAppUserModelID`) covers every window it opens; these are what Windows
// reads for "Pin to taskbar", and a relaunch command is only taken from a window that carries its id.
static void SetWindowAppIdentity(HWND hwnd, AppIdentity const &identity, std::wstring const &icon) {
  constexpr GUID appUserModel{0x9F4C2855, 0x9F79, 0x4B39, {0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3}};
  winrt::com_ptr<IPropertyStore> store;
  if (FAILED(SHGetPropertyStoreForWindow(hwnd, IID_PPV_ARGS(store.put())))) return;
  auto set = [&](DWORD pid, std::wstring const &value) {
    PROPVARIANT variant{};
    variant.vt = VT_LPWSTR;
    variant.pwszVal = const_cast<LPWSTR>(value.c_str());
    store->SetValue(PROPERTYKEY{appUserModel, pid}, variant);
  };
  set(5, identity.id); // System.AppUserModel.ID
  if (!identity.relaunchCommand.empty()) {
    set(2, identity.relaunchCommand); // System.AppUserModel.RelaunchCommand
    set(4, identity.relaunchName.empty() ? std::wstring(L"JaiRA") : identity.relaunchName); // ...RelaunchDisplayNameResource
    set(3, icon); // ...RelaunchIconResource
  }
  store->Commit();
}

// A PackageProvider containing any turbo modules you define within this app project
struct CompReactPackageProvider
    : winrt::implements<CompReactPackageProvider, winrt::Microsoft::ReactNative::IReactPackageProvider> {
 public: // IReactPackageProvider
  void CreatePackage(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) noexcept {
    AddAttributedModules(packageBuilder, true);
    RegisterJairaWebViewComponentView(packageBuilder);
  }
};

// The entry point of the Win32 application
_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE /* instance */, HINSTANCE, PSTR /* commandLine */, int /* showCmd */) {
  // Initialize WinRT
  winrt::init_apartment(winrt::apartment_type::single_threaded);

  // Enable per monitor DPI scaling
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  // Find the path hosting the app exe file
  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

  // Its taskbar button (`TakeAppIdentity`), before any window is made.
  AppIdentity identity = TakeAppIdentity();
  if (!identity.id.empty()) SetCurrentProcessExplicitAppUserModelID(identity.id.c_str());

  // The tooltips mended (`MendTooltips`), on this thread, where React Native makes them.
  g_tooltipHook = SetWindowsHookExW(WH_CBT, MendTooltips, nullptr, GetCurrentThreadId());

  // Create a ReactNativeWin32App with the ReactNativeAppBuilder
  auto reactNativeWin32App{winrt::Microsoft::ReactNative::ReactNativeAppBuilder().Build()};

  // Configure the initial InstanceSettings for the app's ReactNativeHost
  auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};
  // Register any autolinked native modules
  RegisterAutolinkedNativeModulePackages(settings.PackageProviders());
  // Register any native modules defined within this app project
  settings.PackageProviders().Append(winrt::make<CompReactPackageProvider>());

    // When loading the JS bundle from a file (not Metro):
  // Set the path (on disk) where the .bundle file is located
  settings.BundleRootPath(std::wstring(L"file://").append(appDirectory).append(L"\\Bundle\\").c_str());

  // Set the name of the bundle file (without the .bundle extension)
  settings.JavaScriptBundleFile(L"index.windows");

  // JS Entry file to use when loading from Metro:
  settings.DebugBundlePath(L"index");

#if BUNDLE
  // Disable hot reload - bundle will be loaded from prebuilt bundle file.
  settings.UseFastRefresh(false);
#else
  // Enable hot reload - load the JS bundle from Metro
  settings.UseFastRefresh(true);
  // `JAIRA_JS=prod` (set by `scripts/dev.mjs --prod-js`): Metro is asked for the production bundle —
  // React's production build, answered as bytecode — which has no fast refresh in it; a change is seen on reload.
  // (Fast refresh stays asked for: it is what has React Native for Windows load from Metro at all.)
  {
    WCHAR js[16];
    DWORD length = GetEnvironmentVariableW(L"JAIRA_JS", js, 16);
    if (length > 0 && length < 16 && _wcsicmp(js, L"prod") == 0) settings.RequestDevBundle(false);
  }
  // The bundle's source map by its address, as on Android and iOS, not inside the bundle (React Native
  // for Windows' default): inline, it is ~43 MB of base64 that Hermes hands the debugger whole, in one
  // `Debugger.scriptParsed` message, which reached Metro with bytes scrambled part-way and Metro, failing
  // to read it, exited (2026-12-04). Metro's debugger proxy fetches the map from the address.
  settings.RequestInlineSourceMap(false);
#endif
#if _DEBUG || !BUNDLE
  // Debug builds, and any build Metro serves — the optimized development build (`npm run dev:native`:
  // Release with `UseBundle=false`), where only the native code's own debugging is given up.
  // Enable Direct Debugging of JS — unless `JAIRA_DEBUGGER=off` (`scripts/dev.mjs --prod-js` without `--debugger`):
  // Hermes with its inspector on runs the app's JavaScript slower, whether or not a debugger is attached.
  {
    WCHAR debugger[16];
    DWORD length = GetEnvironmentVariableW(L"JAIRA_DEBUGGER", debugger, 16);
    settings.UseDirectDebugger(!(length > 0 && length < 16 && _wcsicmp(debugger, L"off") == 0));
  }
  // Enable the Developer Menu
  settings.UseDeveloperSupport(true);
#else
  // For Release builds:
  // Disable Direct Debugging of JS
  settings.UseDirectDebugger(false);
  // Disable the Developer Menu
  settings.UseDeveloperSupport(false);
#endif

  // Get the AppWindow so we can configure its initial title and size
  auto appWindow{reactNativeWin32App.AppWindow()};
  appWindow.Title(L"JaiRA");
  // The app's icon on the window, for the taskbar, Alt+Tab and the title row. An AppWindow's window
  // class has none, and the exe's icon (JaiRA.rc, IDI_ICON1) is only what Explorer shows for the file:
  // without this the taskbar button is blank. Each size loaded for its own slot, so Windows picks the
  // ICO's own 16/24/32 or 32/48 image (drawn by scripts/appIcon.ps1) instead of shrinking a big one.
  {
    HWND hwnd = winrt::Microsoft::UI::GetWindowFromWindowId(appWindow.Id());
    HINSTANCE self = GetModuleHandleW(nullptr);
    UINT dpi = GetDpiForWindow(hwnd);
    auto load = [&](int metric) {
      int size = GetSystemMetricsForDpi(metric, dpi);
      return static_cast<HICON>(LoadImageW(self, MAKEINTRESOURCEW(IDI_ICON1), IMAGE_ICON, size, size, LR_DEFAULTCOLOR));
    };
    if (HICON bigIcon = load(SM_CXICON)) SendMessageW(hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(bigIcon));
    // (Not `small`: rpcndr.h defines that as `char`.)
    if (HICON smallIcon = load(SM_CXSMICON)) SendMessageW(hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(smallIcon));
    if (!identity.id.empty()) {
      WCHAR exe[MAX_PATH];
      GetModuleFileNameW(nullptr, exe, MAX_PATH);
      // The exe's icon by its resource id (a negative number), for the pin.
      SetWindowAppIdentity(hwnd, identity, std::wstring(exe) + L",-" + std::to_wstring(IDI_ICON1));
    }
  }
  // Electron's first size (1440x900, `createWindow` in packages/app/src/main/desktop.ts), in DIPs: the
  // window's pixels at its monitor's scale, and no larger than that monitor's work area.
  {
    HWND hwnd = winrt::Microsoft::UI::GetWindowFromWindowId(appWindow.Id());
    double scale = GetDpiForWindow(hwnd) / 96.0;
    MONITORINFO monitor{sizeof(monitor)};
    GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor);
    int32_t areaW = monitor.rcWork.right - monitor.rcWork.left;
    int32_t areaH = monitor.rcWork.bottom - monitor.rcWork.top;
    int32_t w = (std::min)(static_cast<int32_t>(1440 * scale), areaW);
    int32_t h = (std::min)(static_cast<int32_t>(900 * scale), areaH);
    appWindow.MoveAndResize({monitor.rcWork.left + (areaW - w) / 2, monitor.rcWork.top + (areaH - h) / 2, w, h});
  }
  // The app draws its own title row, as Electron's frameless window does (`titleBarOverlay`): content
  // stands under the bar, the caption buttons stay the system's over a transparent ground, and the app
  // says which parts drag the window (`JairaHost.setNonClientRegions`).
  {
    auto bar = appWindow.TitleBar();
    bar.ExtendsContentIntoTitleBar(true);
    bar.PreferredHeightOption(winrt::Microsoft::UI::Windowing::TitleBarHeightOption::Standard);
    bar.ButtonBackgroundColor(winrt::Windows::UI::Colors::Transparent());
    bar.ButtonInactiveBackgroundColor(winrt::Windows::UI::Colors::Transparent());
  }

  // Closing with work going is asked about first, as Electron's window close is (`quitGuard.ts`): the
  // close is held while the script guards it, and the script is told (`JairaHostImpl::AllowClosing`).
  appWindow.Closing([](auto const &, winrt::Microsoft::UI::Windowing::AppWindowClosingEventArgs const &args) {
    if (!JairaHostImpl::AllowClosing()) args.Cancel(true);
  });

  // Get the ReactViewOptions so we can set the initial RN component to load
  auto viewOptions{reactNativeWin32App.ReactViewOptions()};
  viewOptions.ComponentName(L"JaiRA");



  // Start the app
  // Alt with a key (Alt+← and Alt+→ walk the side panel's history) comes as a system key, which React
  // Native for Windows does not hear (it listens to the island's `KeyDown` alone): heard here and said
  // to the script (`jairaSystemKey`). Never claimed, so Alt+F4 and the window menu stay the system's.
  // The mouse's back and forward buttons come the same way (below). Once the loop runs, when the
  // window's island stands.
  {
    auto rnWindow = reactNativeWin32App.ReactNativeWindow();
    HWND top = winrt::Microsoft::UI::GetWindowFromWindowId(appWindow.Id());
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([rnWindow, top]() {
#if _DEBUG || !BUNDLE
      // A test's mouse (`TestInput`).
      g_testInput = RegisterWindowMessageW(L"JairaTestInput");
      g_testIsland = rnWindow.ReactNativeIsland();
      SetWindowSubclass(top, TestInput, 2, 0);
#else
      (void)top;
#endif
      // The mouse in a page's hole, which the content's own input drops (`JairaHostImpl::ToContentInHole`).
      JairaHostImpl::g_toContent = [root = rnWindow.ReactNativeIsland()](UINT message, WPARAM w, LPARAM l) {
        root.as<winrt::Microsoft::ReactNative::Composition::Experimental::IInternalCompositionRootView>().SendMessage(
            message, static_cast<uint64_t>(w), static_cast<int64_t>(l));
      };
      auto island = rnWindow.ReactNativeIsland().Island();
      if (!island) {
        OutputDebugStringW(L"JaiRA: no island for system keys\n");
        return;
      }
      // The mouse's back and forward buttons, let go over the content (`jairaMouseButton`): React Native
      // for Windows raises no pointer event for them.
      auto pointers = winrt::Microsoft::UI::Input::InputPointerSource::GetForIsland(island);
      pointers.PointerReleased([](auto const &, winrt::Microsoft::UI::Input::PointerEventArgs const &args) {
        using winrt::Microsoft::UI::Input::PointerUpdateKind;
        auto kind = args.CurrentPoint().Properties().PointerUpdateKind();
        int button = kind == PointerUpdateKind::XButton1Released ? 3 : kind == PointerUpdateKind::XButton2Released ? 4 : 0;
        if (button != 0 && JairaHostImpl::g_mouseButton) JairaHostImpl::g_mouseButton(button);
      });
      auto keys = winrt::Microsoft::UI::Input::InputKeyboardSource::GetForIsland(island);
      keys.SystemKeyDown([](auto const &, winrt::Microsoft::UI::Input::KeyEventArgs const &args) {
        using winrt::Windows::System::VirtualKey;
        if (!args.KeyStatus().IsMenuKeyDown) return;
        auto vk = args.VirtualKey();
        std::string key;
        switch (vk) {
          case VirtualKey::Left: key = "ArrowLeft"; break;
          case VirtualKey::Right: key = "ArrowRight"; break;
          case VirtualKey::Up: key = "ArrowUp"; break;
          case VirtualKey::Down: key = "ArrowDown"; break;
          case VirtualKey::Home: key = "Home"; break;
          case VirtualKey::End: key = "End"; break;
          case VirtualKey::Enter: key = "Enter"; break;
          case VirtualKey::Back: key = "Backspace"; break;
          default: {
            auto code = static_cast<int32_t>(vk);
            if ((code >= 'A' && code <= 'Z') || (code >= '0' && code <= '9')) key = std::string(1, static_cast<char>(code >= 'A' && code <= 'Z' ? code + 32 : code));
          }
        }
        if (key.empty() || !JairaHostImpl::g_systemKey) return;
        bool shift = (GetKeyState(VK_SHIFT) & 0x8000) != 0;
        bool ctrl = (GetKeyState(VK_CONTROL) & 0x8000) != 0;
        JairaHostImpl::g_systemKey(std::move(key), shift, ctrl);
      });
    });
  }

  reactNativeWin32App.Start();

  // The window has closed: what the app asked to be done then (stopping the server it started).
  JairaHostImpl::RunExitCommand();
}
