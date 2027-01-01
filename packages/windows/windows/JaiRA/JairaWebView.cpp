#include "pch.h"

#include "JairaWebView.h"

#include "codegen/react/components/JairaWindows/JairaWebView.g.h"

#include <shellapi.h>
#include <wrl.h>
#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>

#include <winrt/Microsoft.ReactNative.Composition.Input.h>

// CreateRectRgn (the page cut to its scrollers, `Place`).
#pragma comment(lib, "gdi32.lib")

// The page drawn as a DirectComposition visual on the host window (`CreateHost`).
#include <dcomp.h>
#pragma comment(lib, "dcomp.lib")
#include <commctrl.h>
#pragma comment(lib, "comctl32.lib")
#include <windowsx.h>

#include <cmath>
#include <cstdlib>
#include <functional>
#include <optional>
#include <string>
#include <vector>

// How it is hosted (see JairaWebViewNativeComponent.ts): a child window of the app's top-level window,
// placed over the component where JavaScript measured it, with the page drawn into it as a
// DirectComposition visual (WebView2's composition controller). Drawing WebView2 into React Native's own
// composition tree is not possible here: WebView2 renders into system (Windows.UI.Composition) or
// DirectComposition visuals, React Native's tree is WinAppSDK's, and an island of a system visual cannot
// be linked under a lifted one — tried 2026-11-27: ChildSiteLink's Connect fails fast in Microsoft.UI.Input
// (SiteInputSiteWinRT::ConnectIsland, 0x8007139F).
//
// Its mouse is the app's to hand on. A windowed WebView2 (its own Chromium window over the app) heard no
// real mouse at all - WinAppSDK routes the pointer by what the window's content draws, not by the windows
// over it - and messages posted to Chromium's window made clicks but no drags or hover: Windows, thinking
// the pointer elsewhere, told Chromium it had left at every move. So the page has no window of its own:
// the pointer over it is the host window's (`Mouse`), said to the page with `SendMouseInput`.

// Granted artifacts answered from the engine (end of this file): every web view of the app serves them.
void JairaServeArtifacts(ICoreWebView2 *webview) noexcept;

namespace winrt::JaiRA {

namespace {

std::wstring Wide(std::string const &utf8) {
  if (utf8.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  std::wstring out(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), n);
  return out;
}

std::string Narrow(wchar_t const *wide) {
  if (wide == nullptr || *wide == 0) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, wide, -1, nullptr, 0, nullptr, nullptr);
  std::string out(n > 0 ? n - 1 : 0, '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide, -1, out.data(), n, nullptr, nullptr);
  return out;
}

/** This process's visible top-level window: the web views' parent. */
HWND MainWindow() noexcept {
  struct Search {
    DWORD pid;
    HWND found;
  } search{GetCurrentProcessId(), nullptr};
  EnumWindows(
      [](HWND window, LPARAM param) -> BOOL {
        auto s = reinterpret_cast<Search *>(param);
        DWORD pid = 0;
        GetWindowThreadProcessId(window, &pid);
        if (pid == s->pid && IsWindowVisible(window) && GetWindow(window, GW_OWNER) == nullptr) {
          s->found = window;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&search));
  return search.found;
}

/** The window class of a web view's own window: nothing but a place for WebView2's. */
wchar_t const *HostClass() noexcept {
  static wchar_t const *name = [] {
    WNDCLASSEXW wc{sizeof(WNDCLASSEXW)};
    wc.lpfnWndProc = DefWindowProcW;
    // Double clicks as the system counts them, handed to the page (`Mouse`).
    wc.style = CS_DBLCLKS;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"JairaWebViewHost";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassExW(&wc);
    return L"JairaWebViewHost";
  }();
  return name;
}

/**
 * Where island pages are: `<app>\island` when they were packaged with the app; else, in a development
 * build (whose layout is inside the repository), the client's build of them, `packages\client\dist-island`
 * (`npm --workspace @jaira/client run build:island`), found by walking up from the app.
 */
std::wstring IslandFolder() {
  wchar_t path[MAX_PATH];
  GetModuleFileNameW(nullptr, path, MAX_PATH);
  PathCchRemoveFileSpec(path, MAX_PATH);
  std::wstring here(path);
  auto isDir = [](std::wstring const &p) {
    DWORD a = GetFileAttributesW(p.c_str());
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY) != 0;
  };
  if (isDir(here + L"\\island")) return here + L"\\island";
  std::wstring at = here;
  for (int up = 0; up < 12; ++up) {
    std::wstring candidate = at + L"\\packages\\client\\dist-island";
    if (isDir(candidate)) return candidate;
    auto slash = at.find_last_of(L'\\');
    if (slash == std::wstring::npos) break;
    at = at.substr(0, slash);
  }
  return here + L"\\island";
}

/** What the page is given before its own scripts: react-native-webview's two ends, over WebView2's. */
constexpr wchar_t kBridgeScript[] = LR"JS(
(function () {
  // Whether a turn of the wheel at node scrolls anything there (an element, or the document), the way
  // it would go (dy): a turn that does not, and that the page does not take for itself (heard, below),
  // is the app's to scroll (Mouse, WheelHeard).
  function room(el, dy, root) {
    if (el.scrollHeight <= el.clientHeight + 1) return false;
    if (!root) {
      var o = getComputedStyle(el).overflowY;
      if (o !== 'auto' && o !== 'scroll' && o !== 'overlay') return false;
    }
    return dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0;
  }
  function scrolls(node, dy) {
    for (var el = node && node.nodeType === 1 ? node : node && node.parentElement; el; el = el.parentElement) {
      if (room(el, dy, false)) return true;
    }
    return document.scrollingElement ? room(document.scrollingElement, dy, true) : false;
  }
  // What became of a turn, told to say: used where it scrolls something, and where the page kept it
  // (preventDefault: a canvas that pans or zooms with the wheel, an artboard that passes it to its
  // canvas), which is known only once the page's own listeners have heard it.
  function heard(e, say) {
    if (e.deltaY !== 0 && scrolls(e.target, e.deltaY)) { say('used'); return; }
    setTimeout(function () {
      if (e.defaultPrevented) say('used');
      else if (e.deltaY !== 0) say('unused');
    }, 0);
  }
  // A frame in the page (a published artifact's) tells the page, which tells the app.
  if (window !== window.top) {
    window.addEventListener('wheel', function (e) {
      heard(e, function (what) { try { window.top.postMessage({ __jairaWheel: what }, '*'); } catch (x) {} });
    }, { passive: true, capture: true });
    return;
  }
  if (window.ReactNativeWebView) return;
  window.ReactNativeWebView = {
    postMessage: function (data) { window.chrome.webview.postMessage(String(data)); }
  };
  window.chrome.webview.addEventListener('message', function (e) {
    window.dispatchEvent(new MessageEvent('message', { data: e.data }));
  });
  window.addEventListener('message', function (e) {
    if (!e.data || typeof e.data !== 'object' || !e.data.__jairaWheel) return;
    e.stopImmediatePropagation();
    window.chrome.webview.postMessage('\u0001wheel:' + e.data.__jairaWheel);
  }, true);
  window.addEventListener('wheel', function (e) {
    heard(e, function (what) { window.chrome.webview.postMessage('\u0001wheel:' + what); });
  }, { passive: true, capture: true });
})();
)JS";

/** One WebView2 environment for the app: every web view shares its browser process. */
void WithEnvironment(std::function<void(ICoreWebView2Environment *)> use) {
  static winrt::com_ptr<ICoreWebView2Environment> environment;
  static std::vector<std::function<void(ICoreWebView2Environment *)>> waiting;
  static bool creating = false;
  if (environment) {
    use(environment.get());
    return;
  }
  waiting.push_back(std::move(use));
  if (creating) return;
  creating = true;
  // A page drawn into a visual is told it is hidden by Chromium's own reckoning of what covers its
  // window, and then draws and measures nothing: a page sized to what it holds, born a pixel tall,
  // never said how tall it is. The window is the app's to show and hide (`Place`).
  auto options = ::Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
  options->put_AdditionalBrowserArguments(L"--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows");
  CreateCoreWebView2EnvironmentWithOptions(
      nullptr, nullptr, options.Get(),
      ::Microsoft::WRL::Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          [](HRESULT result, ICoreWebView2Environment *env) -> HRESULT {
            creating = false;
            if (SUCCEEDED(result) && env != nullptr) environment.copy_from(env);
            auto ready = std::move(waiting);
            waiting.clear();
            for (auto &use : ready) use(environment.get());
            return S_OK;
          })
          .Get());
}

} // namespace

struct JairaWebViewComponentView : public winrt::implements<JairaWebViewComponentView, winrt::IInspectable>,
                                   Codegen::BaseJairaWebView<JairaWebViewComponentView> {
  ~JairaWebViewComponentView() {
    if (m_host) RemoveWindowSubclass(m_host, HostProc, 1);
    if (m_controller) m_controller->Close();
    if (m_host) DestroyWindow(m_host);
  }

  void Initialize(winrt::Microsoft::ReactNative::ComponentView const &view) noexcept override {
    m_view = winrt::make_weak(view);
    // Out of the tree, the window goes too: a page left standing over the app would cover what
    // replaced it.
    view.Unmounted([weak = get_weak()](auto const &, auto const &) {
      if (auto self = weak.get()) {
        self->m_mounted = false;
        self->Unfollow();
        self->Place();
      }
    });
    view.Mounted([weak = get_weak()](auto const &, auto const &) {
      if (auto self = weak.get()) {
        self->m_mounted = true;
        self->Follow();
        self->Place();
      }
    });
  }

  /**
   * Where the component stands is the component's to know (2026-12-02): it hears the layout of
   * everything that holds it and the scrolling of every scroll view round it, and places its window
   * then — as React Native for Windows places an island of its own (ContentIslandComponentView).
   * Before, JavaScript measured it: on a timer while nothing moved and at every frame while anything
   * did, which with one page in a conversation kept the window's script at 60% of a processor at rest,
   * and left the page a few frames behind a scroll.
   */
  void Follow() noexcept {
    Unfollow();
    auto view = m_view.get();
    if (!view) return;
    auto weak = get_weak();
    for (auto at = view; at; at = at.Parent()) {
      // A layout pass moves several of them, one after another: placed once it is over.
      m_laidOut.push_back(at.LayoutMetricsChanged(winrt::auto_revoke, [weak](auto const &, auto const &) {
        if (auto self = weak.get()) self->PlaceSoon();
      }));
      if (auto scroller = at.try_as<winrt::Microsoft::ReactNative::Composition::ScrollViewComponentView>()) {
        // A scroll is already where it is: placed at once, to stay under it.
        auto token = scroller.ViewChanged([weak](auto const &, auto const &) {
          if (auto self = weak.get()) self->Place();
        });
        m_scrollers.push_back({winrt::make_weak(scroller), token});
      }
    }
  }

  void Unfollow() noexcept {
    m_laidOut.clear();
    for (auto &one : m_scrollers) {
      if (auto scroller = one.view.get()) scroller.ViewChanged(one.token);
    }
    m_scrollers.clear();
  }

  void PlaceSoon() noexcept {
    if (m_placing) return;
    auto queue = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread();
    if (!queue) {
      Place();
      return;
    }
    m_placing = true;
    queue.TryEnqueue([weak = get_weak()]() {
      if (auto self = weak.get()) {
        self->m_placing = false;
        self->Place();
      }
    });
  }

  /**
   * Where a view stands, and the part of it that shows: cut to every view round it that cuts what it
   * holds to its box (a scroll view, `overflow: hidden`) — this package's patch to React Native for Windows says it.
   */
  static bool ShownRectOf(winrt::Microsoft::ReactNative::ComponentView const &view, RECT &rect, RECT &shown) noexcept {
    using Fn = bool(__cdecl *)(void *, RECT *, RECT *);
    static Fn fn = reinterpret_cast<Fn>(GetProcAddress(GetModuleHandleW(L"Microsoft.ReactNative.dll"), "JairaComponentViewShownRect"));
    return fn != nullptr && fn(winrt::get_abi(view), &rect, &shown);
  }

  void UpdateProps(
      winrt::Microsoft::ReactNative::ComponentView const &view,
      winrt::com_ptr<Codegen::JairaWebViewProps> const &newProps,
      winrt::com_ptr<Codegen::JairaWebViewProps> const &oldProps) noexcept override {
    Codegen::BaseJairaWebView<JairaWebViewComponentView>::UpdateProps(view, newProps, oldProps);
    if (!newProps) return;
    // `frame…` and `clip…` are no longer said (the shim's own note): the component places itself (`Follow`).
    m_shown = newProps->shown.value_or(true);
    // The floats over the window (`holes`, the shim's `usePageHoles`): changed, the window is cut again.
    auto holes = HolesOf(newProps->holes.value_or(""));
    if (holes != m_holes) {
      m_holes = std::move(holes);
      m_placed = false;
    }
    m_scrolls = newProps->scrollEnabled.value_or(true);
    if (!m_host) CreateHost();
    if (newProps->source != m_source) {
      m_source = newProps->source;
      Navigate();
    }
    Place();
  }

  /** A float over the window, in its points (`floats/overlay.tsx`, `useFloatHole`). */
  struct Hole {
    float x, y, w, h;
    bool operator==(Hole const &other) const noexcept {
      return x == other.x && y == other.y && w == other.w && h == other.h;
    }
  };

  /** `x,y,w,h;x,y,w,h` as the shim says it; what does not read as four numbers is left out. */
  static std::vector<Hole> HolesOf(std::string const &said) noexcept {
    std::vector<Hole> out;
    size_t at = 0;
    while (at < said.size()) {
      size_t end = said.find(';', at);
      if (end == std::string::npos) end = said.size();
      Hole hole{};
      if (sscanf_s(said.substr(at, end - at).c_str(), "%f,%f,%f,%f", &hole.x, &hole.y, &hole.w, &hole.h) == 4 && hole.w > 0 && hole.h > 0) out.push_back(hole);
      at = end + 1;
    }
    return out;
  }

  void HandlePostMessageCommand(std::string data) noexcept override {
    if (m_webview) {
      m_webview->PostWebMessageAsString(Wide(data).c_str());
    } else {
      m_pendingMessages.push_back(std::move(data));
    }
  }

  void HandleInjectJavaScriptCommand(std::string script) noexcept override {
    if (m_webview) m_webview->ExecuteScript(Wide(script).c_str(), nullptr);
  }

 private:
  using Kind = COREWEBVIEW2_MOUSE_EVENT_KIND;

  static constexpr UINT_PTR kWheelTimer = 2;

  /** The page's word on the wheel it was given: used, the turn is done; not, the app scrolls by it. */
  void WheelHeard(bool used) noexcept {
    KillTimer(m_host, kWheelTimer);
    int turned = m_wheel;
    m_wheel = 0;
    if (used || turned == 0) return;
    POINT screen;
    GetCursorPos(&screen);
    if (HWND site = InputSite()) SendMessageW(site, WM_MOUSEWHEEL, MAKEWPARAM(m_wheelKeys, static_cast<short>(turned)), MAKELPARAM(screen.x, screen.y));
  }

  static LRESULT CALLBACK HostProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam, UINT_PTR, DWORD_PTR self) {
    // No word from the page (a frame that runs no script): the turn was not its.
    if (message == WM_TIMER && wParam == kWheelTimer) {
      reinterpret_cast<JairaWebViewComponentView *>(self)->WheelHeard(false);
      return 0;
    }
    LRESULT result = 0;
    if (reinterpret_cast<JairaWebViewComponentView *>(self)->Mouse(message, wParam, lParam, result)) return result;
    return DefSubclassProc(window, message, wParam, lParam);
  }

  /**
   * The mouse as the host window hears it, which (the page having no window of its own) is where the
   * pointer over the page goes: handed to the page as it came. The page's own cursor shows over it.
   */
  bool Mouse(UINT message, WPARAM wParam, LPARAM lParam, LRESULT &result) noexcept {
    if (!m_composition) return false;
    auto keys = static_cast<COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS>(GET_KEYSTATE_WPARAM(wParam));
    POINT at{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
    auto send = [&](Kind kind, UINT32 data = 0) {
      m_composition->SendMouseInput(kind, keys, data, at);
      m_last = at;
      m_inside = kind != COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE;
    };
    switch (message) {
      case WM_MOUSEMOVE:
        if (!m_tracking) {
          TRACKMOUSEEVENT track{sizeof(track), TME_LEAVE, m_host, 0};
          m_tracking = TrackMouseEvent(&track) != FALSE;
          // Coming onto the page, the pointer leaves what the window's content drew - which it does not
          // hear: a tooltip it was showing (React Native's `RN_TOOLTIP`) would stay up over the page.
          EnumThreadWindows(
              GetCurrentThreadId(),
              [](HWND window, LPARAM) -> BOOL {
                wchar_t name[32];
                if (GetClassNameW(window, name, 32) > 0 && wcscmp(name, L"RN_TOOLTIP") == 0) ShowWindow(window, SW_HIDE);
                return TRUE;
              },
              0);
        }
        send(COREWEBVIEW2_MOUSE_EVENT_KIND_MOVE);
        return true;
      case WM_MOUSELEAVE:
        m_tracking = false;
        send(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE);
        return true;
      case WM_LBUTTONDOWN:
      case WM_RBUTTONDOWN:
      case WM_MBUTTONDOWN:
      case WM_LBUTTONDBLCLK:
      case WM_RBUTTONDBLCLK:
      case WM_MBUTTONDBLCLK:
        // The keys follow the press into the page, and a drag out of it stays the page's.
        if (m_controller) m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        SetCapture(m_host);
        send(static_cast<Kind>(message));
        // React Native never hears this press, and still holds what it had focused (a composer, which
        // goes on showing its caret): told, it lets go of it, and a press there after is a focus that
        // brings the keys back (React Native takes them back only when what it has focused changes).
        if (auto emitter = EventEmitter()) {
          Codegen::JairaWebViewEventEmitter::OnPagePress event;
          event.button = message == WM_RBUTTONDOWN || message == WM_RBUTTONDBLCLK ? 1 : message == WM_MBUTTONDOWN || message == WM_MBUTTONDBLCLK ? 2 : 0;
          emitter->onPagePress(std::move(event));
        }
        return true;
      case WM_LBUTTONUP:
      case WM_RBUTTONUP:
      case WM_MBUTTONUP:
        send(static_cast<Kind>(message));
        if ((wParam & (MK_LBUTTON | MK_RBUTTON | MK_MBUTTON)) == 0) ReleaseCapture();
        return true;
      case WM_MOUSEWHEEL:
      case WM_MOUSEHWHEEL: {
        // A page sized to what it holds does not scroll itself, but what is in it may (a published
        // artifact's frame): the page is given the turn and says whether it was used (`WheelHeard`);
        // a turn it did not use, or did not answer for, is the scroller's round it, in the window's content.
        if (!m_scrolls) {
          if (message == WM_MOUSEHWHEEL) {
            if (HWND site = InputSite()) SendMessageW(site, message, wParam, lParam);
            return true;
          }
          m_wheel += GET_WHEEL_DELTA_WPARAM(wParam);
          m_wheelKeys = GET_KEYSTATE_WPARAM(wParam);
          SetTimer(m_host, kWheelTimer, 150, nullptr);
        }
        ScreenToClient(m_host, &at);  // a wheel's point is the screen's
        send(static_cast<Kind>(message), static_cast<UINT32>(static_cast<int>(GET_WHEEL_DELTA_WPARAM(wParam))));
        return true;
      }
      case WM_SETCURSOR:
        if (LOWORD(lParam) == HTCLIENT) {
          HCURSOR cursor = nullptr;
          if (SUCCEEDED(m_composition->get_Cursor(&cursor)) && cursor != nullptr) {
            SetCursor(cursor);
            result = TRUE;
            return true;
          }
        }
        return false;
      default:
        return false;
    }
  }

  /** The window's content's input window, which a wheel the page does not take is handed to. */
  HWND InputSite() noexcept {
    if (m_inputSite != nullptr && IsWindow(m_inputSite)) return m_inputSite;
    m_inputSite = nullptr;
    EnumChildWindows(
        m_parent,
        [](HWND window, LPARAM out) -> BOOL {
          wchar_t name[64];
          GetClassNameW(window, name, 64);
          if (wcscmp(name, L"InputSiteWindowClass") != 0) return TRUE;
          *reinterpret_cast<HWND *>(out) = window;
          return FALSE;
        },
        reinterpret_cast<LPARAM>(&m_inputSite));
    return m_inputSite;
  }

  void CreateHost() noexcept {
    HWND parent = MainWindow();
    if (parent == nullptr) return;
    m_parent = parent;
    m_host = CreateWindowExW(
        0, HostClass(), L"", WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS, 0, 0, 1, 1, parent, nullptr,
        GetModuleHandleW(nullptr), nullptr);
    SetWindowSubclass(m_host, HostProc, 1, reinterpret_cast<DWORD_PTR>(this));
    // The page's visual, on the host window, above whatever it draws itself.
    // (WebView2's own sample: a device with no DXGI device of its own, a root on the window, the page's
    // visual under it.)
    winrt::com_ptr<IDCompositionVisual> root;
    if (SUCCEEDED(DCompositionCreateDevice2(nullptr, __uuidof(IDCompositionDevice), m_dcomp.put_void())) &&
        SUCCEEDED(m_dcomp->CreateTargetForHwnd(m_host, TRUE, m_target.put())) && SUCCEEDED(m_dcomp->CreateVisual(root.put())) &&
        SUCCEEDED(m_dcomp->CreateVisual(m_visual.put()))) {
      m_target->SetRoot(root.get());
      root->AddVisual(m_visual.get(), TRUE, nullptr);
      m_dcomp->Commit();
    } else {
      m_visual = nullptr;
    }
    auto weak = get_weak();
    HWND host = m_host;
    WithEnvironment([weak, host](ICoreWebView2Environment *env) {
      if (env == nullptr) return;
      winrt::com_ptr<ICoreWebView2Environment> environment;
      environment.copy_from(env);
      auto env3 = environment.try_as<ICoreWebView2Environment3>();
      if (!env3) return;
      env3->CreateCoreWebView2CompositionController(
          host,
          ::Microsoft::WRL::Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(
              [weak](HRESULT result, ICoreWebView2CompositionController *composition) -> HRESULT {
                auto self = weak.get();
                if (self && SUCCEEDED(result) && composition != nullptr) self->Created(composition);
                return S_OK;
              })
              .Get());
    });
  }

  void Created(ICoreWebView2CompositionController *composition) noexcept {
    m_composition.copy_from(composition);
    m_controller = m_composition.try_as<ICoreWebView2Controller>();
    if (!m_controller) return;
    if (m_visual) {
      m_composition->put_RootVisualTarget(m_visual.get());
      m_dcomp->Commit();
    }
    if (auto controller2 = m_controller.try_as<ICoreWebView2Controller2>()) {
      controller2->put_DefaultBackgroundColor({0, 255, 255, 255});
    }
    m_controller->get_CoreWebView2(m_webview.put());

    winrt::com_ptr<ICoreWebView2Settings> settings;
    if (SUCCEEDED(m_webview->get_Settings(settings.put()))) {
      settings->put_AreDevToolsEnabled(TRUE);
      settings->put_IsStatusBarEnabled(FALSE);
      settings->put_IsZoomControlEnabled(FALSE);
    }
    if (auto webview3 = m_webview.try_as<ICoreWebView2_3>()) {
      webview3->SetVirtualHostNameToFolderMapping(L"island.jaira", IslandFolder().c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);
    }
    m_webview->AddScriptToExecuteOnDocumentCreated(kBridgeScript, nullptr);
    JairaServeArtifacts(m_webview.get());

    auto weak = get_weak();
    ::EventRegistrationToken token;
    m_webview->add_WebMessageReceived(
        ::Microsoft::WRL::Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [weak](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) -> HRESULT {
              auto self = weak.get();
              if (!self) return S_OK;
              LPWSTR text = nullptr;
              if (SUCCEEDED(args->TryGetWebMessageAsString(&text)) && text != nullptr) {
                // The bridge's word on a turn of the wheel (`kBridgeScript`), not the page's message.
                if (wcsncmp(text, L"\u0001wheel:", 7) == 0) {
                  self->WheelHeard(wcscmp(text + 7, L"used") == 0);
                  CoTaskMemFree(text);
                  return S_OK;
                }
                if (auto emitter = self->EventEmitter()) {
                  Codegen::JairaWebViewEventEmitter::OnMessage event;
                  event.data = Narrow(text);
                  emitter->onMessage(std::move(event));
                }
                CoTaskMemFree(text);
              }
              return S_OK;
            })
            .Get(),
        &token);
    m_webview->add_NavigationCompleted(
        ::Microsoft::WRL::Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [weak](ICoreWebView2 *webview, ICoreWebView2NavigationCompletedEventArgs *) -> HRESULT {
              auto self = weak.get();
              if (!self) return S_OK;
              LPWSTR url = nullptr;
              webview->get_Source(&url);
              if (auto emitter = self->EventEmitter()) {
                Codegen::JairaWebViewEventEmitter::OnLoadEnd event;
                event.url = Narrow(url);
                emitter->onLoadEnd(std::move(event));
              }
              CoTaskMemFree(url);
              return S_OK;
            })
            .Get(),
        &token);
    // Links a page opens in a new window go to the person's browser, as Electron's window sends them.
    m_webview->add_NewWindowRequested(
        ::Microsoft::WRL::Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) -> HRESULT {
              LPWSTR uri = nullptr;
              if (SUCCEEDED(args->get_Uri(&uri)) && uri != nullptr) {
                if (wcsncmp(uri, L"http://", 7) == 0 || wcsncmp(uri, L"https://", 8) == 0) {
                  ShellExecuteW(nullptr, L"open", uri, nullptr, nullptr, SW_SHOWNORMAL);
                }
                CoTaskMemFree(uri);
              }
              args->put_Handled(TRUE);
              return S_OK;
            })
            .Get(),
        &token);

    // The page is new: it is told where it stands whatever the window was already told.
    m_placed = false;
    Place();
    Navigate();
    for (auto &message : m_pendingMessages) m_webview->PostWebMessageAsString(Wide(message).c_str());
    m_pendingMessages.clear();
  }

  void Navigate() noexcept {
    if (!m_webview || m_source.empty()) return;
    m_webview->Navigate(Wide(m_source).c_str());
  }

  /** The window over the component, where it stands now in the app's window, or hidden. */
  void Place() noexcept {
    if (!m_host) return;
    auto view = m_view.get();
    // Where it stands, cut to what the views round it let show — the scroll views, and any that keeps
    // what it holds inside its own box (a pane, a card of a set height): the window is not theirs to
    // clip, and uncut it drew over whatever stood beside the box it had outgrown.
    RECT at{};
    RECT shown{};
    bool visible = m_mounted && m_shown && view && ShownRectOf(view, at, shown) && at.right > at.left && at.bottom > at.top;
    if (!visible) {
      Hide();
      return;
    }
    // Hidden only when wholly outside: a page still a pixel tall (one sized to what it holds, before
    // it has said how tall) must show, or it never draws and so never measures itself.
    if (shown.right <= shown.left || shown.bottom < shown.top) {
      Hide();
      return;
    }
    // In a zoomed chat (the framework's `Zoom`) the page is as much larger as what is round it: the
    // component's own scale over its window's.
    const float windowScale = static_cast<float>(GetDpiForWindow(m_host)) / 96.0f;
    const double zoom = windowScale > 0 && view.LayoutMetrics().PointScaleFactor > 0
        ? static_cast<double>(view.LayoutMetrics().PointScaleFactor / windowScale)
        : 1.0;
    if (m_controller && std::abs(zoom - m_zoom) > 0.001) {
      m_controller->put_ZoomFactor(zoom);
      m_zoom = zoom;
    }
    // Nothing moved (a layout that left it where it was): nothing is asked of the window.
    if (m_placed && EqualRect(&at, &m_at) && EqualRect(&shown, &m_shownAt)) return;
    int width = at.right - at.left;
    int height = at.bottom - at.top;
    // Cut to what shows, and the floats over it cut out (a menu, a card): being a window, it would draw
    // over them. The holes are in the window's points, the window's place in its pixels.
    HRGN region = nullptr;
    if (!EqualRect(&shown, &at)) region = CreateRectRgn(shown.left - at.left, shown.top - at.top, shown.right - at.left, shown.bottom - at.top);
    if (!m_holes.empty()) {
      const float scale = windowScale > 0 ? windowScale : 1;
      for (auto const &hole : m_holes) {
        RECT cut{
            static_cast<LONG>(std::floor(hole.x * scale)),
            static_cast<LONG>(std::floor(hole.y * scale)),
            static_cast<LONG>(std::ceil((hole.x + hole.w) * scale)),
            static_cast<LONG>(std::ceil((hole.y + hole.h) * scale))};
        RECT over{};
        if (!IntersectRect(&over, &cut, &shown)) continue;
        if (region == nullptr) region = CreateRectRgn(0, 0, width, height);
        HRGN gone = CreateRectRgn(over.left - at.left, over.top - at.top, over.right - at.left, over.bottom - at.top);
        CombineRgn(region, region, gone, RGN_DIFF);
        DeleteObject(gone);
      }
    }
    // The window owns the region from here (SetWindowRgn); none is the whole window.
    SetWindowRgn(m_host, region, TRUE);
    SetWindowPos(m_host, HWND_TOP, at.left, at.top, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    if (m_controller) {
      if (!m_placed || width != m_at.right - m_at.left || height != m_at.bottom - m_at.top) m_controller->put_Bounds({0, 0, width, (std::max)(height, 1)});
      m_controller->put_IsVisible(TRUE);
    }
    m_at = at;
    m_shownAt = shown;
    m_placed = true;
    m_hidden = false;
  }

  void Hide() noexcept {
    // Already hidden, and the page told so: a scroll far from it asks nothing of the window.
    if (m_hidden && m_hiddenPage == (m_controller != nullptr)) return;
    if (m_inside && m_composition) m_composition->SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, m_last);
    m_inside = false;
    m_placed = false;
    ShowWindow(m_host, SW_HIDE);
    if (m_controller) m_controller->put_IsVisible(FALSE);
    m_hidden = true;
    m_hiddenPage = m_controller != nullptr;
  }

  /** What the page was last told to be drawn at (`put_ZoomFactor`): 1 is a page's own. */
  double m_zoom{1.0};
  HWND m_parent{nullptr};
  HWND m_host{nullptr};
  winrt::com_ptr<ICoreWebView2CompositionController> m_composition;
  winrt::com_ptr<ICoreWebView2Controller> m_controller;
  winrt::com_ptr<IDCompositionDevice> m_dcomp;
  winrt::com_ptr<IDCompositionTarget> m_target;
  winrt::com_ptr<IDCompositionVisual> m_visual;
  winrt::com_ptr<ICoreWebView2> m_webview;
  std::string m_source;
  std::vector<std::string> m_pendingMessages;
  /** The component, what it follows (`Follow`), and where its window was last put. */
  winrt::weak_ref<winrt::Microsoft::ReactNative::ComponentView> m_view;
  std::vector<winrt::Microsoft::ReactNative::ComponentView::LayoutMetricsChanged_revoker> m_laidOut;
  struct Scroller {
    winrt::weak_ref<winrt::Microsoft::ReactNative::Composition::ScrollViewComponentView> view;
    winrt::event_token token;
  };
  std::vector<Scroller> m_scrollers;
  bool m_placing{false};
  bool m_placed{false};
  /** Whether the window is hidden, and whether the page (once there is one) was told. */
  bool m_hidden{false};
  bool m_hiddenPage{false};
  RECT m_at{};
  RECT m_shownAt{};
  bool m_shown{true};
  /** The floats over the window, cut out of it (`Place`). */
  std::vector<Hole> m_holes;
  bool m_mounted{true};
  bool m_scrolls{true};
  /** Whether the page's leaving is watched for, and whether it was last told the pointer is over it, and where. */
  bool m_tracking{false};
  bool m_inside{false};
  POINT m_last{-1, -1};
  /** The window's content's input window (`InputSite`). */
  HWND m_inputSite{nullptr};
  /** The wheel given to a page sized to what it holds, not yet answered for (`WheelHeard`), and its keys. */
  int m_wheel{0};
  WORD m_wheelKeys{0};
};

} // namespace winrt::JaiRA

void RegisterJairaWebViewComponentView(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) {
  winrt::JaiRA::Codegen::RegisterJairaWebViewNativeComponent<winrt::JaiRA::JairaWebViewComponentView>(packageBuilder, nullptr);
}

// ---- Export (shell:exportArtboard) ----

#include <wincrypt.h>
#include <WebView2EnvironmentOptions.h>
#include <winrt/Microsoft.UI.Dispatching.h>

namespace {

std::wstring ExportWide(std::string const &utf8) {
  if (utf8.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  std::wstring out(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), n);
  return out;
}

std::string Base64Of(BYTE const *data, DWORD size) {
  if (size == 0) return {};
  DWORD n = 0;
  CryptBinaryToStringA(data, size, CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &n);
  std::string out(n, '\0');
  CryptBinaryToStringA(data, size, CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, out.data(), &n);
  out.resize(n);
  while (!out.empty() && out.back() == '\0') out.pop_back();
  return out;
}

/**
 * The export's own web view environment: a data folder apart from the islands' (two environments may
 * not share one with different arguments), and Chromium told not to stop painting a window it thinks
 * is hidden — the export's never shows, and an occluded page draws nothing to capture.
 */
void WithExportEnvironment(std::function<void(ICoreWebView2Environment *)> use) {
  static winrt::com_ptr<ICoreWebView2Environment> environment;
  static std::vector<std::function<void(ICoreWebView2Environment *)>> waiting;
  static bool creating = false;
  if (environment) {
    use(environment.get());
    return;
  }
  waiting.push_back(std::move(use));
  if (creating) return;
  creating = true;
  wchar_t temp[MAX_PATH];
  DWORD n = GetTempPathW(MAX_PATH, temp);
  std::wstring folder = std::wstring(temp, n) + L"jaira-export-webview2";
  auto options = ::Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
  options->put_AdditionalBrowserArguments(L"--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows");
  HRESULT started = CreateCoreWebView2EnvironmentWithOptions(
      nullptr, folder.c_str(), options.Get(),
      ::Microsoft::WRL::Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          [](HRESULT result, ICoreWebView2Environment *env) -> HRESULT {
            creating = false;
            if (SUCCEEDED(result) && env != nullptr) environment.copy_from(env);
            auto ready = std::move(waiting);
            waiting.clear();
            for (auto &use : ready) use(environment.get());
            return S_OK;
          })
          .Get());
  if (FAILED(started)) {
    creating = false;
    auto ready = std::move(waiting);
    waiting.clear();
    for (auto &one : ready) one(nullptr);
  }
}

wchar_t const *ExportHostClass() noexcept {
  static bool registered = false;
  if (!registered) {
    WNDCLASSW wc{};
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"JairaExportHost";
    RegisterClassW(&wc);
    registered = true;
  }
  return L"JairaExportHost";
}

struct Export {
  HWND host{nullptr};
  winrt::com_ptr<ICoreWebView2Controller> controller;
  winrt::com_ptr<ICoreWebView2> webview;
  std::function<void(std::string, std::string)> done;
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer timer{nullptr};
  /** Gives up on an export that never ends, saying where it stood. */
  winrt::Microsoft::UI::Dispatching::DispatcherQueueTimer deadline{nullptr};
  char const *stage{"starting"};
  bool finished{false};

  void Finish(std::string data, std::string error) noexcept {
    if (finished) return;
    finished = true;
    // Stopped and let go: their handlers hold this job, and would keep it for ever.
    if (timer) timer.Stop();
    if (deadline) deadline.Stop();
    timer = nullptr;
    deadline = nullptr;
    auto callback = std::move(done);
    // Closed once this turn is over: Finish runs inside the web view's own completion handlers
    // (CapturePreview's, PrintToPdf's), and a controller closed under its own callback crashes WebView2.
    auto closing = std::move(controller);
    HWND window = host;
    webview = nullptr;
    host = nullptr;
    auto close = [closing, window]() {
      if (closing) closing->Close();
      if (window != nullptr) DestroyWindow(window);
    };
    auto queue = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread();
    if (!queue || !queue.TryEnqueue(close)) close();
    if (callback) callback(std::move(data), std::move(error));
  }
};

/** Once `ms` have gone, on this (the UI) thread. */
void After(std::shared_ptr<Export> const &job, int ms, std::function<void()> then) {
  auto queue = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread();
  if (!queue) {
    then();
    return;
  }
  job->timer = queue.CreateTimer();
  job->timer.Interval(std::chrono::milliseconds(ms));
  job->timer.IsRepeating(false);
  job->timer.Tick([then](auto const &, auto const &) { then(); });
  job->timer.Start();
}

void Take(std::shared_ptr<Export> const &job, bool pdf, int width, int height) {
  if (job->finished || !job->webview) return;
  job->stage = pdf ? "printing it" : "capturing it";
  if (!pdf) {
    winrt::com_ptr<IStream> stream;
    if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, stream.put()))) return job->Finish({}, "could not make the picture's buffer");
    job->webview->CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream.get(),
        ::Microsoft::WRL::Callback<ICoreWebView2CapturePreviewCompletedHandler>([job, stream](HRESULT result) -> HRESULT {
          if (FAILED(result)) {
            job->Finish({}, "the page could not be captured");
            return S_OK;
          }
          HGLOBAL memory = nullptr;
          GetHGlobalFromStream(stream.get(), &memory);
          STATSTG stat{};
          stream->Stat(&stat, STATFLAG_NONAME);
          auto bytes = static_cast<BYTE const *>(GlobalLock(memory));
          std::string data = bytes != nullptr ? Base64Of(bytes, static_cast<DWORD>(stat.cbSize.QuadPart)) : std::string{};
          if (memory != nullptr) GlobalUnlock(memory);
          job->Finish(std::move(data), data.empty() ? "the picture was empty" : "");
          return S_OK;
        }).Get());
    return;
  }
  auto webview7 = job->webview.try_as<ICoreWebView2_7>();
  winrt::com_ptr<ICoreWebView2Environment> env;
  if (auto webview2 = job->webview.try_as<ICoreWebView2_2>()) webview2->get_Environment(env.put());
  auto env6 = env ? env.try_as<ICoreWebView2Environment6>() : nullptr;
  if (!webview7 || !env6) return job->Finish({}, "this WebView2 runtime cannot print a PDF");
  winrt::com_ptr<ICoreWebView2PrintSettings> settings;
  env6->CreatePrintSettings(settings.put());
  settings->put_PageWidth(width / 96.0);
  settings->put_PageHeight(height / 96.0);
  settings->put_MarginTop(0);
  settings->put_MarginBottom(0);
  settings->put_MarginLeft(0);
  settings->put_MarginRight(0);
  settings->put_ShouldPrintBackgrounds(TRUE);
  settings->put_ShouldPrintHeaderAndFooter(FALSE);
  wchar_t temp[MAX_PATH];
  DWORD n = GetTempPathW(MAX_PATH, temp);
  std::wstring file = std::wstring(temp, n) + L"jaira-export-" + std::to_wstring(GetTickCount64()) + L".pdf";
  webview7->PrintToPdf(
      file.c_str(), settings.get(),
      ::Microsoft::WRL::Callback<ICoreWebView2PrintToPdfCompletedHandler>([job, file](HRESULT result, BOOL ok) -> HRESULT {
        std::string data;
        if (SUCCEEDED(result) && ok) {
          HANDLE handle = CreateFileW(file.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
          if (handle != INVALID_HANDLE_VALUE) {
            LARGE_INTEGER size{};
            GetFileSizeEx(handle, &size);
            std::vector<BYTE> bytes(static_cast<size_t>(size.QuadPart));
            DWORD got = 0;
            if (!bytes.empty() && ReadFile(handle, bytes.data(), static_cast<DWORD>(bytes.size()), &got, nullptr)) data = Base64Of(bytes.data(), got);
            CloseHandle(handle);
          }
          DeleteFileW(file.c_str());
        }
        job->Finish(std::move(data), data.empty() ? "the page could not be printed" : "");
        return S_OK;
      }).Get());
}

} // namespace

void JairaExportPage(std::wstring const &url, int width, int height, bool pdf, std::function<void(std::string, std::string)> done) noexcept {
  auto job = std::make_shared<Export>();
  job->done = std::move(done);
  if (auto queue = winrt::Microsoft::UI::Dispatching::DispatcherQueue::GetForCurrentThread()) {
    job->deadline = queue.CreateTimer();
    job->deadline.Interval(std::chrono::seconds(20));
    job->deadline.IsRepeating(false);
    job->deadline.Tick([weak = std::weak_ptr<Export>(job)](auto const &, auto const &) {
      if (auto alive = weak.lock()) alive->Finish({}, std::string("the export timed out while ") + alive->stage);
    });
    job->deadline.Start();
  }
  // Drawn where no screen is, at the artboard's size in pixels (a scale of 1: a CSS pixel each).
  job->host = CreateWindowExW(
      WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, ExportHostClass(), L"", WS_POPUP | WS_VISIBLE, -32000, -32000, width, height, nullptr, nullptr,
      GetModuleHandleW(nullptr), nullptr);
  if (job->host == nullptr) return job->Finish({}, "could not make the export's window");
  HWND host = job->host;
  WithExportEnvironment([job, host, url, width, height, pdf](ICoreWebView2Environment *env) {
    if (env == nullptr) return job->Finish({}, "WebView2 could not start");
    job->stage = "making its view";
    env->CreateCoreWebView2Controller(
        host,
        ::Microsoft::WRL::Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [job, url, width, height, pdf](HRESULT result, ICoreWebView2Controller *controller) -> HRESULT {
              if (FAILED(result) || controller == nullptr || job->finished) {
                job->Finish({}, "WebView2 could not make the export's view");
                return S_OK;
              }
              job->controller.copy_from(controller);
              if (auto controller3 = job->controller.try_as<ICoreWebView2Controller3>()) {
                controller3->put_ShouldDetectMonitorScaleChanges(FALSE);
                controller3->put_RasterizationScale(1.0);
              }
              if (auto controller2 = job->controller.try_as<ICoreWebView2Controller2>()) controller2->put_DefaultBackgroundColor({255, 255, 255, 255});
              job->controller->put_Bounds({0, 0, width, height});
              job->controller->put_IsVisible(TRUE);
              job->controller->get_CoreWebView2(job->webview.put());
              JairaServeArtifacts(job->webview.get());
              ::EventRegistrationToken token;
              job->webview->add_NavigationCompleted(
                  ::Microsoft::WRL::Callback<ICoreWebView2NavigationCompletedEventHandler>(
                      [job, pdf, width, height](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *args) -> HRESULT {
                        BOOL ok = FALSE;
                        args->get_IsSuccess(&ok);
                        if (!ok) {
                          job->Finish({}, "the artboard did not load");
                          return S_OK;
                        }
                        // As Electron's: a beat more for the fonts and the runtime's first render.
                        job->stage = "waiting for its first render";
                        After(job, 800, [job, pdf, width, height]() { Take(job, pdf, width, height); });
                        return S_OK;
                      })
                      .Get(),
                  &token);
              job->stage = "loading the artboard";
              job->webview->Navigate(url.c_str());
              return S_OK;
            })
            .Get());
  });
}

// ---- Granted artifacts (decision 0020 §4) ----
//
// The desktop window loads a grant as `jaira-artifact://<token>/<path>`, answered by its own protocol
// handler from the engine. Here a grant is `https://<token>.artifact.jaira/<path>` (`artifacts.ts` puts
// it there): every grant an origin of its own, as there. A web view asks for one; the script fetches it
// from the engine over the pipe (`engine:servedArtifact`) and answers with the bytes and the grant's
// policy as headers (`JairaAnswerArtifact`), while the request waits on its deferral.

#include <map>

std::function<void(int64_t id, std::string token, std::string path)> g_jairaArtifactAsk;

namespace {

struct PendingArtifact {
  winrt::com_ptr<ICoreWebView2Deferral> deferral;
  winrt::com_ptr<ICoreWebView2WebResourceRequestedEventArgs> args;
  winrt::com_ptr<ICoreWebView2Environment> environment;
};
std::map<int64_t, PendingArtifact> g_pendingArtifacts;
int64_t g_nextArtifact = 0;
constexpr wchar_t kArtifactSuffix[] = L".artifact.jaira";

std::string NarrowUtf8(std::wstring const &wide) {
  if (wide.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), n, nullptr, nullptr);
  return out;
}

/** An answer with no body from the engine: the request goes on at once. */
void Respond(ICoreWebView2Environment *environment, ICoreWebView2WebResourceRequestedEventArgs *args, int status, wchar_t const *reason) {
  winrt::com_ptr<ICoreWebView2WebResourceResponse> response;
  if (environment != nullptr && SUCCEEDED(environment->CreateWebResourceResponse(nullptr, status, reason, L"Content-Type: text/plain", response.put()))) {
    args->put_Response(response.get());
  }
}

} // namespace

void JairaServeArtifacts(ICoreWebView2 *webview) noexcept {
  if (webview == nullptr) return;
  winrt::com_ptr<ICoreWebView2> view;
  view.copy_from(webview);
  // From every frame and worker of the page: a published page's frame is the island's iframe.
  if (auto view22 = view.try_as<ICoreWebView2_22>()) {
    view22->AddWebResourceRequestedFilterWithRequestSourceKinds(L"https://*.artifact.jaira/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL);
  } else {
    view->AddWebResourceRequestedFilter(L"https://*.artifact.jaira/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
  }
  ::EventRegistrationToken token;
  view->add_WebResourceRequested(
      ::Microsoft::WRL::Callback<ICoreWebView2WebResourceRequestedEventHandler>(
          [](ICoreWebView2 *sender, ICoreWebView2WebResourceRequestedEventArgs *args) -> HRESULT {
            winrt::com_ptr<ICoreWebView2WebResourceRequest> request;
            args->get_Request(request.put());
            LPWSTR raw = nullptr;
            if (!request || FAILED(request->get_Uri(&raw)) || raw == nullptr) return S_OK;
            std::wstring uri(raw);
            CoTaskMemFree(raw);
            winrt::com_ptr<ICoreWebView2Environment> environment;
            winrt::com_ptr<ICoreWebView2> self;
            self.copy_from(sender);
            if (auto self2 = self.try_as<ICoreWebView2_2>()) self2->get_Environment(environment.put());
            // https://<token>.artifact.jaira/<path>[?query]
            constexpr size_t scheme = 8;  // "https://"
            size_t hostEnd = uri.find(L'/', scheme);
            std::wstring host = uri.substr(scheme, hostEnd == std::wstring::npos ? std::wstring::npos : hostEnd - scheme);
            std::wstring path = hostEnd == std::wstring::npos ? L"/" : uri.substr(hostEnd);
            size_t query = path.find_first_of(L"?#");
            if (query != std::wstring::npos) path = path.substr(0, query);
            size_t suffix = host.size() >= wcslen(kArtifactSuffix) ? host.size() - wcslen(kArtifactSuffix) : std::wstring::npos;
            if (suffix == std::wstring::npos || suffix == 0 || host.compare(suffix, std::wstring::npos, kArtifactSuffix) != 0) {
              Respond(environment.get(), args, 404, L"Not Found");
              return S_OK;
            }
            std::wstring grant = host.substr(0, suffix);
            if (!g_jairaArtifactAsk) {
              Respond(environment.get(), args, 503, L"Service Unavailable");
              return S_OK;
            }
            PendingArtifact pending;
            args->GetDeferral(pending.deferral.put());
            pending.args.copy_from(args);
            pending.environment = environment;
            int64_t id = ++g_nextArtifact;
            g_pendingArtifacts[id] = std::move(pending);
            g_jairaArtifactAsk(id, NarrowUtf8(grant), NarrowUtf8(path));
            return S_OK;
          })
          .Get(),
      &token);
}

void JairaAnswerArtifact(int64_t id, int status, std::string const &contentType, std::string const &policy, std::string const &body, bool base64) noexcept {
  auto found = g_pendingArtifacts.find(id);
  if (found == g_pendingArtifacts.end()) return;
  PendingArtifact pending = std::move(found->second);
  g_pendingArtifacts.erase(found);
  std::vector<BYTE> bytes;
  if (base64) {
    DWORD size = 0;
    CryptStringToBinaryA(body.c_str(), static_cast<DWORD>(body.size()), CRYPT_STRING_BASE64, nullptr, &size, nullptr, nullptr);
    bytes.resize(size);
    if (size > 0) CryptStringToBinaryA(body.c_str(), static_cast<DWORD>(body.size()), CRYPT_STRING_BASE64, bytes.data(), &size, nullptr, nullptr);
  } else {
    bytes.assign(body.begin(), body.end());
  }
  winrt::com_ptr<IStream> stream;
  HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, (std::max)(bytes.size(), static_cast<size_t>(1)));
  if (memory != nullptr) {
    if (!bytes.empty()) {
      void *target = GlobalLock(memory);
      memcpy(target, bytes.data(), bytes.size());
      GlobalUnlock(memory);
    }
    if (FAILED(CreateStreamOnHGlobal(memory, TRUE, stream.put()))) GlobalFree(memory);
    else {
      ULARGE_INTEGER size{};
      size.QuadPart = bytes.size();
      stream->SetSize(size);
    }
  }
  std::wstring headers = L"Content-Type: " + ExportWide(contentType) + L"\r\nX-Content-Type-Options: nosniff";
  if (!policy.empty()) headers += L"\r\nContent-Security-Policy: " + ExportWide(policy);
  winrt::com_ptr<ICoreWebView2WebResourceResponse> response;
  if (pending.environment &&
      SUCCEEDED(pending.environment->CreateWebResourceResponse(stream.get(), status, status == 200 ? L"OK" : status == 404 ? L"Not Found" : L"Bad Gateway", headers.c_str(), response.put()))) {
    pending.args->put_Response(response.get());
  }
  pending.deferral->Complete();
}
