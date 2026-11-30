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
_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE instance, HINSTANCE, PSTR /* commandLine */, int showCmd) {
  // Initialize WinRT
  winrt::init_apartment(winrt::apartment_type::single_threaded);

  // Enable per monitor DPI scaling
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  // Find the path hosting the app exe file
  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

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
#endif
#if _DEBUG
  // For Debug builds
  // Enable Direct Debugging of JS
  settings.UseDirectDebugger(true);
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
    winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread().TryEnqueue([rnWindow]() {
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
