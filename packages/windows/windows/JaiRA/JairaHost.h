#pragma once
// JairaHost: what the JaiRA window needs from Windows that React Native does not give it, as one
// attributed module (`AddAttributedModules` in JaiRA.cpp registers it).
//
// - The engine's local pipe (`\\.\pipe\jaira-<user>-<hash>`, packages/service/src/enginePipe.ts):
//   frames are a 4-byte big-endian length, then that many bytes of UTF-8 JSON. The framing is done
//   here; JavaScript sends and receives whole frames as strings (`jairaPipeFrame`, `jairaPipeClosed`).
// - Files and environment the discovery reads (`engine.json` under the base root).
// - The clipboard, and starting a detached process (`jaira serve` when no engine runs).

#include "NativeModules.h"

#include <atomic>
#include <climits>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <commctrl.h>
#include <shellapi.h>
#include <shlobj.h>
#include <windowsx.h>
#include <winrt/Microsoft.UI.Input.h>
#include <winrt/Microsoft.UI.Windowing.h>
#include <winrt/Microsoft.UI.interop.h>
#include <winrt/Windows.Graphics.h>
#include <winrt/Windows.UI.h>
#include <shobjidl.h>
#include <wincrypt.h>
#include <wininet.h>
#include <bcrypt.h>
#include <appmodel.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Management.Deployment.h>
#pragma comment(lib, "wininet.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "comctl32.lib")

// JairaWebView.cpp: a granted artifact a web view asks for, told to the script (`jairaArtifactRequest`),
// and its answer (`answerArtifact`).
extern std::function<void(int64_t id, std::string token, std::string path)> g_jairaArtifactAsk;
void JairaAnswerArtifact(int64_t id, int status, std::string const &contentType, std::string const &policy, std::string const &body, bool base64) noexcept;

// JairaWebView.cpp: a page drawn unseen and taken as a PNG or a PDF (`exportPage`).
void JairaExportPage(std::wstring const &url, int width, int height, bool pdf, std::function<void(std::string base64, std::string error)> done) noexcept;

namespace JairaHostImpl {

/**
 * The mouse's back and forward buttons let go over the window's content (3 and 4, as web numbers
 * them), said to the script as `jairaMouseButton`: React Native for Windows raises no pointer event
 * for them. Heard on the island's pointer source (JaiRA.cpp).
 */
inline std::function<void(int button)> g_mouseButton;

/**
 * Whether the window is the active one, as web's `window` `focus`/`blur` say it (`useWindowFocused`):
 * React Native for Windows' `AppState` is always "active". Followed on the top window's `WM_ACTIVATE`
 * (JaiRA.cpp), said to the script as `jairaWindowFocus` and read at start with `windowFocused`.
 */
inline std::atomic<bool> g_windowActive{true};

/**
 * What the taskbar button carries over the app's icon (`setTaskbar`), as Electron's `setOverlayIcon` and
 * `setProgressBar` give its window: the badge, its words, and the bar's state. The UI thread's alone.
 */
struct Taskbar {
  HICON badge{nullptr};
  std::wstring words;
  TBPFLAG bar{TBPF_NOPROGRESS};
};
inline Taskbar g_taskbar;

/** `g_taskbar` put on the window's button. On the UI thread. */
inline void DrawTaskbar(HWND window) noexcept {
  static winrt::com_ptr<ITaskbarList3> list = []() {
    winrt::com_ptr<ITaskbarList3> made;
    if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(made.put()))) || FAILED(made->HrInit())) made = nullptr;
    return made;
  }();
  if (!list || window == nullptr) return;
  list->SetOverlayIcon(window, g_taskbar.badge, g_taskbar.words.c_str());
  list->SetProgressState(window, g_taskbar.bar);
  // A state of its own colour is drawn over a full bar; the moving one has no value.
  if (g_taskbar.bar == TBPF_PAUSED || g_taskbar.bar == TBPF_ERROR) list->SetProgressValue(window, 1, 1);
}
inline std::function<void(bool focused)> g_windowFocus;

/**
 * A text React Native for Windows could not draw (this package's patch to it: `JairaSetDrawReport`), said
 * to the script as `jairaDrawReport`, which puts it in the engine's log (Settings → Logs, `drawReports.ts`).
 * Heard on the UI thread.
 */
inline std::function<void(int32_t hr, float scale, uint32_t tries, int32_t outcome)> g_drawReport;
inline void __cdecl DrawReported(int32_t hr, float scale, uint32_t tries, int32_t outcome) noexcept {
  if (g_drawReport)
    g_drawReport(hr, scale, tries, outcome);
}

/**
 * React Native for Windows' store of text surfaces grown past its budget (this package's patch to it:
 * `JairaSetSurfaceReport`), said to the script as `jairaSurfaceReport`, which puts it in the engine's log
 * (`drawReports.ts`). Heard on the UI thread.
 */
inline std::function<void(uint64_t bytes, uint32_t surfaces, uint64_t taken, uint64_t budget)> g_surfaceReport;
inline void __cdecl SurfacesReported(uint64_t bytes, uint32_t surfaces, uint64_t taken, uint64_t budget) noexcept {
  if (g_surfaceReport)
    g_surfaceReport(bytes, surfaces, taken, budget);
}

/**
 * The wheel turned with Control held (this package's patch to React Native for Windows:
 * `JairaSetZoomWheel`), said to the script as `jairaZoomWheel`: `delta` over nought is away from the
 * person, larger; `x` and `y` are the window's points. Heard on the UI thread.
 */
inline std::function<void(int32_t delta, float x, float y)> g_zoomWheel;
inline void __cdecl ZoomWheeled(int32_t delta, float x, float y) noexcept {
  if (g_zoomWheel)
    g_zoomWheel(delta, x, y);
}

/**
 * The title row's regions, in the window's client pixels (`setNonClientRegions`), for the content
 * window's hit test below: WinAppSDK's own non-client window is layered with nothing drawn, so the
 * mouse falls through it to the content (the DesktopChildSiteBridge), which says "client" everywhere.
 * Subclassed, the content says "transparent" over the caption (less the controls in it), and Windows
 * asks the top-level window, which answers "caption": a drag, a double-click and Snap are the system's.
 */
inline std::mutex g_regionLock;
inline std::vector<RECT> g_caption;
inline std::vector<RECT> g_passthrough;

/**
 * The window's content, as a mouse message for it (`IInternalCompositionRootView.SendMessage`, JaiRA.cpp):
 * the point in the content's pixels, as a test's mouse gives it.
 */
inline std::function<void(UINT message, WPARAM w, LPARAM l)> g_toContent;

/**
 * Whether a point on the screen is in a page's hole: inside a page's window (`JairaWebView.cpp`), in what
 * it cut out of itself for a float over it (`Place`). Windows sends a press there to the content, the page's
 * region not covering it, but the content takes the page's window for what stands there - it asks which
 * child holds the point, which a region does not answer - and the press is no one's: the composer's Tools
 * panel over a design in the split took no press (2026-12-05, the person: "when I dismissed the side panel,
 * the clicks started working properly again").
 */
inline bool InPageHole(HWND top, POINT screen) {
  bool hole = false;
  for (HWND child = GetWindow(top, GW_CHILD); child != nullptr; child = GetWindow(child, GW_HWNDNEXT)) {
    wchar_t name[32];
    RECT at{};
    if (!IsWindowVisible(child) || GetClassNameW(child, name, 32) == 0 || wcscmp(name, L"JairaWebViewHost") != 0) continue;
    if (!GetWindowRect(child, &at) || !PtInRect(&at, screen)) continue;
    HRGN region = CreateRectRgn(0, 0, 0, 0);
    bool cut = GetWindowRgn(child, region) != ERROR && !PtInRegion(region, screen.x - at.left, screen.y - at.top);
    DeleteObject(region);
    if (!cut) return false;  // the page's own: the page has it
    hole = true;
  }
  return hole;
}

/** A press begun in a page's hole, given to the content to its end wherever the pointer goes. */
inline bool g_holePress = false;

/**
 * The mouse in a page's hole, given to the content itself (`g_toContent`) rather than to the content's own
 * input, which drops it: a press, its moves and its release, a move (a hover) and the wheel.
 */
inline bool ToContentInHole(HWND content, HWND top, UINT message, WPARAM w, LPARAM l) {
  if (!g_toContent) return false;
  UINT mouse = 0;
  WPARAM keys = 0;
  POINT screen{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
  bool wheel = false;
  switch (message) {
    case WM_POINTERDOWN:
    case WM_POINTERUP:
    case WM_POINTERUPDATE:
    case WM_POINTERWHEEL:
    case WM_POINTERHWHEEL: {
      POINTER_INFO info{};
      if (!GetPointerInfo(GET_POINTERID_WPARAM(w), &info) || info.pointerType != PT_MOUSE) return false;
      bool down = (info.pointerFlags & POINTER_FLAG_DOWN) != 0;
      bool up = (info.pointerFlags & POINTER_FLAG_UP) != 0;
      auto change = info.ButtonChangeType;
      if (message == WM_POINTERWHEEL || message == WM_POINTERHWHEEL) {
        mouse = message == WM_POINTERWHEEL ? WM_MOUSEWHEEL : WM_MOUSEHWHEEL;
        wheel = true;
        keys = MAKEWPARAM(0, static_cast<WORD>(GET_WHEEL_DELTA_WPARAM(w)));
      } else if (down || up) {
        bool left = change == POINTER_CHANGE_FIRSTBUTTON_DOWN || change == POINTER_CHANGE_FIRSTBUTTON_UP;
        bool right = change == POINTER_CHANGE_SECONDBUTTON_DOWN || change == POINTER_CHANGE_SECONDBUTTON_UP;
        bool middle = change == POINTER_CHANGE_THIRDBUTTON_DOWN || change == POINTER_CHANGE_THIRDBUTTON_UP;
        if (!left && !right && !middle) return false;
        mouse = down ? (left ? WM_LBUTTONDOWN : right ? WM_RBUTTONDOWN : WM_MBUTTONDOWN) : (left ? WM_LBUTTONUP : right ? WM_RBUTTONUP : WM_MBUTTONUP);
      } else {
        mouse = WM_MOUSEMOVE;
      }
      if (!wheel) {
        if (IS_POINTER_FIRSTBUTTON_WPARAM(w)) keys |= MK_LBUTTON;
        if (IS_POINTER_SECONDBUTTON_WPARAM(w)) keys |= MK_RBUTTON;
        if (IS_POINTER_THIRDBUTTON_WPARAM(w)) keys |= MK_MBUTTON;
      }
      if (GetKeyState(VK_SHIFT) & 0x8000) keys |= MK_SHIFT;
      if (GetKeyState(VK_CONTROL) & 0x8000) keys |= MK_CONTROL;
      break;
    }
    case WM_LBUTTONDOWN:
    case WM_LBUTTONUP:
    case WM_RBUTTONDOWN:
    case WM_RBUTTONUP:
    case WM_MBUTTONDOWN:
    case WM_MBUTTONUP:
    case WM_MOUSEMOVE: {
      ClientToScreen(content, &screen);
      mouse = message;
      keys = w;
      break;
    }
    case WM_MOUSEWHEEL:
    case WM_MOUSEHWHEEL:
      mouse = message;
      keys = w;
      wheel = true;
      break;
    default:
      return false;
  }
  bool press = mouse == WM_LBUTTONDOWN || mouse == WM_RBUTTONDOWN || mouse == WM_MBUTTONDOWN;
  bool release = mouse == WM_LBUTTONUP || mouse == WM_RBUTTONUP || mouse == WM_MBUTTONUP;
  if (!g_holePress && !InPageHole(top, screen)) return false;
  if (!g_holePress && release) return false;  // the release of a press the content had itself
  if (press) g_holePress = true;
  if (release && (keys & (MK_LBUTTON | MK_RBUTTON | MK_MBUTTON)) == 0) g_holePress = false;
  // The wheel's point is the screen's, as the message has it; the rest the window's client pixels.
  POINT at = screen;
  if (!wheel) ScreenToClient(top, &at);
  g_toContent(mouse, keys, MAKELPARAM(at.x, at.y));
  return true;
}

inline LRESULT CALLBACK ContentHitTest(HWND window, UINT message, WPARAM w, LPARAM l, UINT_PTR, DWORD_PTR top) {
  if (ToContentInHole(window, reinterpret_cast<HWND>(top), message, w, l)) return 0;
  if (message == WM_NCHITTEST) {
    POINT at{GET_X_LPARAM(l), GET_Y_LPARAM(l)};
    ScreenToClient(reinterpret_cast<HWND>(top), &at);
    std::lock_guard<std::mutex> lock(g_regionLock);
    auto in = [&](std::vector<RECT> const &rects) {
      for (auto const &r : rects) {
        if (PtInRect(&r, at)) return true;
      }
      return false;
    };
    if (in(g_caption) && !in(g_passthrough)) return HTTRANSPARENT;
  }
  return DefSubclassProc(window, message, w, l);
}

/** Subclasses the content window of `top` once. */
inline void HookContentHitTest(HWND top) {
  static HWND hooked = nullptr;
  HWND content = FindWindowExW(top, nullptr, L"Microsoft.UI.Content.DesktopChildSiteBridge", nullptr);
  if (content == nullptr || content == hooked) return;
  if (SetWindowSubclass(content, ContentHitTest, 1, reinterpret_cast<DWORD_PTR>(top))) hooked = content;
}

inline std::atomic<bool> g_startedServer{false};

/**
 * Closing the window (`AppWindow.Closing`, JaiRA.cpp), held while the script guards it (`setCloseGuard`)
 * and let go when the script says so (`closeWindow`). The script is told of each attempt
 * (`jairaCloseRequested`) and says it heard (`closeRequestSeen`); one it has not heard within a few
 * seconds — a script that is hung or gone — is let through, so a window can always be closed.
 */
inline std::atomic<bool> g_closeGuarded{false};
inline std::atomic<bool> g_closeAllowed{false};
inline std::atomic<uint64_t> g_closeAskedAt{0};
inline std::mutex g_closeLock;
inline std::function<void()> g_requestClose;
/**
 * A key pressed with Alt (a system key: `WM_SYSKEYDOWN`), said to the script as `jairaSystemKey`:
 * React Native for Windows hears the island's `KeyDown` and never its `SystemKeyDown`, so Alt+← and
 * the like reached no handler. Set while a script is loaded (`JairaHost::Initialize`).
 */
inline std::function<void(std::string key, bool shift, bool ctrl)> g_systemKey;

/** The thread an OS question box (`askChoice`) runs on, while one is up. */
inline std::atomic<DWORD> g_choiceThread{0};

inline bool AllowClosing() noexcept {
  if (g_closeAllowed || !g_closeGuarded) return true;
  uint64_t now = GetTickCount64();
  uint64_t asked = g_closeAskedAt.load();
  if (asked != 0 && now - asked > 4000) return true;
  if (asked == 0) g_closeAskedAt = now;
  std::function<void()> tell;
  {
    std::lock_guard<std::mutex> lock(g_closeLock);
    tell = g_requestClose;
  }
  if (!tell) return true;
  tell();
  return false;
}
/**
 * What runs once the window has closed (`setExitCommand`): stopping the server this window started,
 * as Electron's quit does unless `engine.keepServerRunning` says to keep it. Empty: nothing.
 */
inline std::mutex g_exitLock;
inline std::wstring g_exitCommand;

inline void RunExitCommand() noexcept {
  std::wstring line;
  {
    std::lock_guard<std::mutex> lock(g_exitLock);
    line = g_exitCommand;
  }
  if (line.empty()) return;
  // Run from the person's profile, not this window's folder: `cmd.exe` looks for a bare command in the
  // folder it runs in before the PATH, and `.EXE` before `.CMD`, so there `jaira` was this app's own
  // `JaiRA.exe`, and closing the window opened another (2026-12-03).
  PWSTR profile = nullptr;
  std::wstring dir;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Profile, 0, nullptr, &profile))) dir = profile;
  CoTaskMemFree(profile);
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  PROCESS_INFORMATION process{};
  if (CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW | DETACHED_PROCESS, nullptr, dir.empty() ? nullptr : dir.c_str(), &startup, &process)) {
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
  }
}

inline std::wstring Wide(std::string const &utf8) {
  if (utf8.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  std::wstring out(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), n);
  return out;
}

inline std::string Narrow(std::wstring const &wide) {
  if (wide.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), n, nullptr, nullptr);
  return out;
}

/**
 * Files as the window's script reads them (openFilesDialog, a drop): a JSON array of
 * `{ name, size, text?, data? }`, `text` the file's UTF-8 when it is at most `maxText` bytes, and
 * `data`, for a picture, all of it in base64 (`MAX_PICTURE`: what the engine keeps one of).
 */
constexpr long long MAX_PICTURE = 30LL * 1024 * 1024;
inline bool IsPicturePath(std::wstring const &path) {
  for (auto end : {L".png", L".jpg", L".jpeg", L".gif", L".webp", L".avif", L".bmp"}) {
    size_t length = wcslen(end);
    if (path.size() > length && _wcsicmp(path.c_str() + path.size() - length, end) == 0) return true;
  }
  return false;
}

inline std::string FilesJson(std::vector<std::wstring> const &paths, int maxText) {
  struct Picked {
    std::string name;
    long long size{0};
    bool hasText{false};
    std::string text;
    std::string data;
  };
  std::vector<Picked> list;
  for (auto const &path : paths) {
    Picked file;
    auto slash = path.find_last_of(L"\\/");
    file.name = JairaHostImpl::Narrow(slash == std::wstring::npos ? path : path.substr(slash + 1));
    HANDLE handle = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    LARGE_INTEGER size{};
    if (handle != INVALID_HANDLE_VALUE && GetFileSizeEx(handle, &size)) {
      file.size = size.QuadPart;
      if (IsPicturePath(path)) {
        if (size.QuadPart > 0 && size.QuadPart <= MAX_PICTURE) {
          std::string bytes(static_cast<size_t>(size.QuadPart), '\0');
          DWORD got = 0;
          DWORD chars = 0;
          if (ReadFile(handle, bytes.data(), static_cast<DWORD>(bytes.size()), &got, nullptr) && got == bytes.size() &&
              CryptBinaryToStringA(reinterpret_cast<BYTE const *>(bytes.data()), got, CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &chars)) {
            file.data.assign(chars, '\0');
            CryptBinaryToStringA(reinterpret_cast<BYTE const *>(bytes.data()), got, CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, file.data.data(), &chars);
            file.data.resize(chars);
          }
        }
      } else if (size.QuadPart <= maxText) {
        std::string bytes(static_cast<size_t>(size.QuadPart), '\0');
        DWORD got = 0;
        if (bytes.empty() || ReadFile(handle, bytes.data(), static_cast<DWORD>(bytes.size()), &got, nullptr)) {
          bytes.resize(got);
          // Through UTF-16 and back: valid UTF-8 whatever the file held (a stray byte becomes U+FFFD,
          // a NUL stays one, which is how a binary file is told).
          int wide = MultiByteToWideChar(CP_UTF8, 0, bytes.data(), static_cast<int>(bytes.size()), nullptr, 0);
          std::wstring text(wide, L'\0');
          MultiByteToWideChar(CP_UTF8, 0, bytes.data(), static_cast<int>(bytes.size()), text.data(), wide);
          int back = WideCharToMultiByte(CP_UTF8, 0, text.data(), wide, nullptr, 0, nullptr, nullptr);
          file.text.assign(back, '\0');
          WideCharToMultiByte(CP_UTF8, 0, text.data(), wide, file.text.data(), back, nullptr, nullptr);
          file.hasText = true;
        }
      }
    }
    if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
    list.push_back(std::move(file));
  }
  // As JSON: a list of objects travels most simply as one string.
  auto quote = [](std::string const &s) {
    std::string out = "\"";
    for (unsigned char c : s) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
          if (c < 0x20) {
            char buf[8];
            sprintf_s(buf, "\\u%04x", c);
            out += buf;
          } else {
            out += static_cast<char>(c);
          }
      }
    }
    return out + "\"";
  };
  std::string json = "[";
  for (size_t i = 0; i < list.size(); ++i) {
    if (i > 0) json += ",";
    json += "{\"name\":" + quote(list[i].name) + ",\"size\":" + std::to_string(list[i].size);
    if (list[i].hasText) json += ",\"text\":" + quote(list[i].text);
    if (!list[i].data.empty()) json += ",\"data\":\"" + list[i].data + "\"";
    json += "}";
  }
  json += "]";
  return json;
}

/**
 * Files dragged onto the window (Electron's window takes a drop where the page says, the composer):
 * where the drag is while it moves (`jairaFileDrag`, `{ phase: "over" | "leave", x, y }` in the window's
 * DIPs) and what was dropped (`jairaFileDrop`, `{ x, y, files }`, `files` as `FilesJson`'s, read off this
 * thread). The script says which part of the window takes it (`useFileDropZone`, desktop.windows.ts).
 */
struct FileDropTarget : winrt::implements<FileDropTarget, ::IDropTarget> {
  std::function<void(wchar_t const *, winrt::Microsoft::ReactNative::JSValueObject &&)> emit;
  HWND window{nullptr};
  bool files{false};
  POINTL last{LONG_MIN, LONG_MIN};

  void Where(POINTL at, winrt::Microsoft::ReactNative::JSValueObject &body) const {
    POINT p{at.x, at.y};
    ScreenToClient(window, &p);
    double scale = GetDpiForWindow(window) / 96.0;
    body["x"] = p.x / scale;
    body["y"] = p.y / scale;
  }

  void Tell(char const *phase, POINTL at) {
    winrt::Microsoft::ReactNative::JSValueObject body;
    body["phase"] = phase;
    Where(at, body);
    if (emit) emit(L"jairaFileDrag", std::move(body));
  }

  HRESULT __stdcall DragEnter(::IDataObject *data, DWORD, POINTL at, DWORD *effect) noexcept override {
    FORMATETC format{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    files = data != nullptr && SUCCEEDED(data->QueryGetData(&format));
    *effect = files ? DROPEFFECT_COPY : DROPEFFECT_NONE;
    last = at;
    if (files) Tell("over", at);
    return S_OK;
  }

  HRESULT __stdcall DragOver(DWORD, POINTL at, DWORD *effect) noexcept override {
    *effect = files ? DROPEFFECT_COPY : DROPEFFECT_NONE;
    if (files && (at.x != last.x || at.y != last.y)) Tell("over", at);
    last = at;
    return S_OK;
  }

  HRESULT __stdcall DragLeave() noexcept override {
    if (files) Tell("leave", last);
    files = false;
    return S_OK;
  }

  HRESULT __stdcall Drop(::IDataObject *data, DWORD, POINTL at, DWORD *effect) noexcept override {
    *effect = DROPEFFECT_NONE;
    if (!files || data == nullptr) return S_OK;
    files = false;
    FORMATETC format{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    STGMEDIUM medium{};
    if (FAILED(data->GetData(&format, &medium))) return S_OK;
    std::vector<std::wstring> paths;
    if (auto drop = static_cast<HDROP>(GlobalLock(medium.hGlobal))) {
      UINT count = DragQueryFileW(drop, 0xFFFFFFFF, nullptr, 0);
      for (UINT i = 0; i < count; ++i) {
        UINT n = DragQueryFileW(drop, i, nullptr, 0);
        std::wstring path(n, L'\0');
        DragQueryFileW(drop, i, path.data(), n + 1);
        // A folder is not a file to attach.
        if (!(GetFileAttributesW(path.c_str()) & FILE_ATTRIBUTE_DIRECTORY)) paths.push_back(std::move(path));
      }
      GlobalUnlock(medium.hGlobal);
    }
    ReleaseStgMedium(&medium);
    *effect = DROPEFFECT_COPY;
    winrt::Microsoft::ReactNative::JSValueObject where;
    Where(at, where);
    double x = where["x"].AsDouble(), y = where["y"].AsDouble();
    auto tell = emit;
    std::thread([tell, paths, x, y]() {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["x"] = x;
      body["y"] = y;
      body["files"] = FilesJson(paths, 200000);
      if (tell) tell(L"jairaFileDrop", std::move(body));
    }).detach();
    return S_OK;
  }
};

inline std::string LastError(char const *what) {
  DWORD code = GetLastError();
  wchar_t *text = nullptr;
  FormatMessageW(
      FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
      nullptr, code, 0, reinterpret_cast<wchar_t *>(&text), 0, nullptr);
  std::string message = std::string(what) + ": " + (text != nullptr ? Narrow(text) : std::to_string(code));
  if (text != nullptr) LocalFree(text);
  while (!message.empty() && (message.back() == '\n' || message.back() == '\r' || message.back() == ' ')) message.pop_back();
  return message;
}

// One open pipe: a handle opened for overlapped I/O, so the reader blocked in ReadFile does not hold up
// a write (a synchronous handle serializes the two).
struct Pipe {
  HANDLE handle{INVALID_HANDLE_VALUE};
  std::mutex writing;
  std::atomic<bool> closed{false};
  std::thread reader;
};

} // namespace JairaHostImpl

REACT_MODULE(JairaHost)
struct JairaHost {
  using Pipe = JairaHostImpl::Pipe;

  REACT_INIT(Initialize)
  void Initialize(winrt::Microsoft::ReactNative::ReactContext const &context) noexcept {
    m_context = context;
    // A close held for the script (`JairaHostImpl::AllowClosing`) is said to it as an event; a script
    // loaded again guards again, so it starts unguarded.
    std::lock_guard<std::mutex> lock(JairaHostImpl::g_closeLock);
    JairaHostImpl::g_closeGuarded = false;
    JairaHostImpl::g_closeAskedAt = 0;
    JairaHostImpl::g_requestClose = [context]() {
      winrt::Microsoft::ReactNative::JSValueObject body;
      Emit(context, L"jairaCloseRequested", std::move(body));
    };
    JairaHostImpl::g_systemKey = [context](std::string key, bool shift, bool ctrl) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["key"] = std::move(key);
      body["shiftKey"] = shift;
      body["ctrlKey"] = ctrl;
      Emit(context, L"jairaSystemKey", std::move(body));
    };
    JairaHostImpl::g_mouseButton = [context](int button) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["button"] = button;
      Emit(context, L"jairaMouseButton", std::move(body));
    };
    JairaHostImpl::g_windowFocus = [context](bool focused) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["focused"] = focused;
      Emit(context, L"jairaWindowFocus", std::move(body));
    };
    JairaHostImpl::g_drawReport = [context](int32_t hr, float scale, uint32_t tries, int32_t outcome) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["hr"] = static_cast<int64_t>(static_cast<uint32_t>(hr));
      body["scale"] = static_cast<double>(scale);
      body["tries"] = static_cast<int64_t>(tries);
      body["outcome"] = outcome;
      Emit(context, L"jairaDrawReport", std::move(body));
    };
    using SetDrawReport = void(__cdecl *)(void(__cdecl *)(int32_t, float, uint32_t, int32_t));
    if (auto set = reinterpret_cast<SetDrawReport>(
            GetProcAddress(GetModuleHandleW(L"Microsoft.ReactNative.dll"), "JairaSetDrawReport")))
      set(&JairaHostImpl::DrawReported);
    JairaHostImpl::g_surfaceReport = [context](uint64_t bytes, uint32_t surfaces, uint64_t taken, uint64_t budget) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["bytes"] = static_cast<int64_t>(bytes);
      body["surfaces"] = static_cast<int64_t>(surfaces);
      body["taken"] = static_cast<int64_t>(taken);
      body["budget"] = static_cast<int64_t>(budget);
      Emit(context, L"jairaSurfaceReport", std::move(body));
    };
    using SetSurfaceReport = void(__cdecl *)(void(__cdecl *)(uint64_t, uint32_t, uint64_t, uint64_t));
    if (auto set = reinterpret_cast<SetSurfaceReport>(
            GetProcAddress(GetModuleHandleW(L"Microsoft.ReactNative.dll"), "JairaSetSurfaceReport")))
      set(&JairaHostImpl::SurfacesReported);
    JairaHostImpl::g_zoomWheel = [context](int32_t delta, float x, float y) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["delta"] = delta;
      body["x"] = static_cast<double>(x);
      body["y"] = static_cast<double>(y);
      Emit(context, L"jairaZoomWheel", std::move(body));
    };
    using SetZoomWheel = void(__cdecl *)(void(__cdecl *)(int32_t, float, float));
    if (auto set = reinterpret_cast<SetZoomWheel>(
            GetProcAddress(GetModuleHandleW(L"Microsoft.ReactNative.dll"), "JairaSetZoomWheel")))
      set(&JairaHostImpl::ZoomWheeled);
    // A web view's request for a granted artifact (on the UI thread), to the script that fetches it.
    g_jairaArtifactAsk = [context](int64_t id, std::string token, std::string path) {
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["id"] = id;
      body["token"] = std::move(token);
      body["path"] = std::move(path);
      Emit(context, L"jairaArtifactRequest", std::move(body));
    };
  }

  /**
   * The answer to a `jairaArtifactRequest`: the bytes (base64 when `base64`), their type and the grant's
   * policy (`Content-Security-Policy`), as Electron's `jaira-artifact:` handler answers.
   */
  REACT_METHOD(answerArtifact)
  void answerArtifact(int64_t id, int status, std::string contentType, std::string policy, std::string body, bool base64) noexcept {
    // The request and its deferral are the UI thread's; this method runs on JavaScript's.
    m_context.UIDispatcher().Post([id, status, contentType, policy, body = std::move(body), base64]() {
      JairaAnswerArtifact(id, status, contentType, policy, body, base64);
    });
  }

  // ---- Closing (the quit guard's) ----

  /** Whether closing the window waits for the script's say (`quitGuard`), from now on. */
  REACT_SYNC_METHOD(setCloseGuard)
  bool setCloseGuard(bool on) noexcept {
    JairaHostImpl::g_closeGuarded = on;
    return on;
  }

  /** The script heard the attempt (`jairaCloseRequested`) and will answer it. */
  REACT_METHOD(closeRequestSeen)
  void closeRequestSeen() noexcept {
    JairaHostImpl::g_closeAskedAt = 0;
  }

  /** Close the window, let through whatever the guard said before. */
  REACT_METHOD(closeWindow)
  void closeWindow() noexcept {
    JairaHostImpl::g_closeAllowed = true;
    if (HWND window = MainWindow()) PostMessageW(window, WM_CLOSE, 0, 0);
  }

  /**
   * Follows the mouse while its left button stays down (a drag the script began on a press, `Lift`):
   * `jairaMouseTrack` events `{ phase: "move" | "up", x, y }` in the window's DIPs, about sixty a second,
   * until the button comes up. React Native for Windows hands a mouse drag's moves to no JavaScript
   * handler, so the window reads them itself.
   */
  REACT_METHOD(trackMouse)
  void trackMouse() noexcept {
    static std::atomic<bool> tracking{false};
    if (tracking.exchange(true)) return;
    auto context = m_context;
    HWND window = MainWindow();
    std::thread([context, window]() {
      auto where = [window](POINT p, winrt::Microsoft::ReactNative::JSValueObject &body) {
        ScreenToClient(window, &p);
        double scale = GetDpiForWindow(window) / 96.0;
        body["x"] = p.x / scale;
        body["y"] = p.y / scale;
      };
      POINT last{LONG_MIN, LONG_MIN};
      while ((GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) & 0x8000) != 0) {
        POINT p{};
        GetCursorPos(&p);
        if (p.x != last.x || p.y != last.y) {
          last = p;
          winrt::Microsoft::ReactNative::JSValueObject body;
          body["phase"] = "move";
          where(p, body);
          Emit(context, L"jairaMouseTrack", std::move(body));
        }
        Sleep(16);
      }
      POINT p{};
      GetCursorPos(&p);
      winrt::Microsoft::ReactNative::JSValueObject body;
      body["phase"] = "up";
      where(p, body);
      Emit(context, L"jairaMouseTrack", std::move(body));
      tracking = false;
    }).detach();
  }

  /** Files dragged onto the window are told to the script from now on (`JairaHostImpl::FileDropTarget`). */
  REACT_METHOD(enableFileDrop)
  void enableFileDrop() noexcept {
    auto context = m_context;
    // OLE's drag and drop is the window's thread's.
    m_context.UIDispatcher().Post([context]() {
      HWND window = MainWindow();
      if (window == nullptr) return;
      OleInitialize(nullptr);
      // A script loaded again registers again: the old target goes.
      RevokeDragDrop(window);
      auto target = winrt::make_self<JairaHostImpl::FileDropTarget>();
      target->window = window;
      target->emit = [context](wchar_t const *name, winrt::Microsoft::ReactNative::JSValueObject &&body) { Emit(context, name, std::move(body)); };
      RegisterDragDrop(window, target.get());
    });
  }

  /** Whether the window is the active one now (`jairaWindowFocus` says each change after). */
  REACT_SYNC_METHOD(windowFocused)
  bool windowFocused() noexcept {
    return JairaHostImpl::g_windowActive;
  }

  /** Bring the window to the front (an attempt while the question is already up). */
  REACT_METHOD(focusWindow)
  void focusWindow() noexcept {
    if (HWND window = MainWindow()) {
      if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
      SetForegroundWindow(window);
    }
  }

  /**
   * A question in the OS's own box, as Electron's `dialog.showMessageBox` (the quit guard's, when the
   * window did not draw its own): `buttonsJson` a JSON list of labels; resolves the index pressed, or
   * `cancelIndex` when the box was closed. A task dialog where comctl32 6 is there (looked up, not
   * linked, so the app starts where it is not); else a Yes/No/Cancel box that names the three.
   */
  REACT_METHOD(askChoice)
  void askChoice(std::string title, std::string message, std::string detail, std::string buttonsJson, int cancelIndex, winrt::Microsoft::ReactNative::ReactPromise<int> promise) noexcept {
    HWND owner = MainWindow();
    std::vector<std::wstring> labels;
    {
      // `["a","b"]`: each quoted string in order (the labels are the app's own words, with no quotes in them).
      size_t at = 0;
      while ((at = buttonsJson.find('"', at)) != std::string::npos) {
        size_t end = buttonsJson.find('"', at + 1);
        if (end == std::string::npos) break;
        labels.push_back(JairaHostImpl::Wide(buttonsJson.substr(at + 1, end - at - 1)));
        at = end + 1;
      }
    }
    std::thread([owner, title, message, detail, labels, cancelIndex, promise]() mutable {
      JairaHostImpl::g_choiceThread = GetCurrentThreadId();
      std::wstring wTitle = JairaHostImpl::Wide(title), wMessage = JairaHostImpl::Wide(message), wDetail = JairaHostImpl::Wide(detail);
      int chosen = cancelIndex;
      using TaskDialogIndirectFn = HRESULT(WINAPI *)(const TASKDIALOGCONFIG *, int *, int *, BOOL *);
      HMODULE comctl = LoadLibraryW(L"comctl32.dll");
      auto taskDialog = comctl != nullptr ? reinterpret_cast<TaskDialogIndirectFn>(GetProcAddress(comctl, "TaskDialogIndirect")) : nullptr;
      bool shown = false;
      if (taskDialog != nullptr && !labels.empty()) {
        std::vector<TASKDIALOG_BUTTON> buttons;
        for (size_t i = 0; i < labels.size(); ++i) buttons.push_back({static_cast<int>(100 + i), labels[i].c_str()});
        TASKDIALOGCONFIG config{};
        config.cbSize = sizeof(config);
        config.hwndParent = owner;
        config.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW;
        config.pszWindowTitle = wTitle.c_str();
        config.pszMainInstruction = wMessage.c_str();
        config.pszContent = wDetail.c_str();
        config.cButtons = static_cast<UINT>(buttons.size());
        config.pButtons = buttons.data();
        config.nDefaultButton = 100;
        int pressed = 0;
        if (SUCCEEDED(taskDialog(&config, &pressed, nullptr, nullptr))) {
          shown = true;
          if (pressed >= 100 && pressed < 100 + static_cast<int>(labels.size())) chosen = pressed - 100;
        }
      }
      if (!shown) {
        std::wstring text = wMessage + L"\n\n" + wDetail;
        static wchar_t const *keys[] = {L"Yes", L"No", L"Cancel"};
        for (size_t i = 0; i < labels.size() && i < 3; ++i) text += std::wstring(i == 0 ? L"\n\n" : L"\n") + keys[i] + L": " + labels[i];
        int answer = MessageBoxW(owner, text.c_str(), wTitle.c_str(), (labels.size() >= 3 ? MB_YESNOCANCEL : labels.size() == 2 ? MB_YESNO : MB_OK) | MB_ICONQUESTION);
        chosen = answer == IDYES ? 0 : answer == IDNO ? 1 : answer == IDCANCEL && labels.size() >= 3 ? 2 : cancelIndex;
      }
      if (comctl != nullptr) FreeLibrary(comctl);
      JairaHostImpl::g_choiceThread = 0;
      promise.Resolve(chosen);
    }).detach();
  }

  /** Close the OS's box, if one is up (the window answered first): it resolves its cancel. */
  REACT_METHOD(dismissChoice)
  void dismissChoice() noexcept {
    DWORD thread = JairaHostImpl::g_choiceThread.load();
    if (thread == 0) return;
    EnumThreadWindows(
        thread,
        [](HWND window, LPARAM) -> BOOL {
          PostMessageW(window, WM_CLOSE, 0, 0);
          return TRUE;
        },
        0);
  }

  ~JairaHost() {
    std::map<int, std::shared_ptr<Pipe>> pipes;
    {
      std::lock_guard<std::mutex> lock(m_lock);
      pipes.swap(m_pipes);
    }
    for (auto &[id, pipe] : pipes) Shut(pipe);
  }

  // ---- Environment and files ----

  REACT_SYNC_METHOD(homeDir)
  std::string homeDir() noexcept {
    PWSTR path = nullptr;
    std::string out;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Profile, 0, nullptr, &path))) out = JairaHostImpl::Narrow(path);
    CoTaskMemFree(path);
    return out;
  }

  REACT_SYNC_METHOD(env)
  std::string env(std::string name) noexcept {
    std::wstring wide = JairaHostImpl::Wide(name);
    DWORD n = GetEnvironmentVariableW(wide.c_str(), nullptr, 0);
    if (n == 0) return {};
    std::wstring value(n, L'\0');
    n = GetEnvironmentVariableW(wide.c_str(), value.data(), n);
    value.resize(n);
    return JairaHostImpl::Narrow(value);
  }

  /** The folder the executable runs from (the package's `JaiRA\`): what the build put beside it. */
  REACT_SYNC_METHOD(appDir)
  std::string appDir() noexcept {
    wchar_t path[MAX_PATH * 4];
    DWORD n = GetModuleFileNameW(nullptr, path, static_cast<DWORD>(std::size(path)));
    std::wstring dir(path, n);
    auto slash = dir.find_last_of(L"\\/");
    return JairaHostImpl::Narrow(slash == std::wstring::npos ? dir : dir.substr(0, slash));
  }

  REACT_SYNC_METHOD(userName)
  std::string userName() noexcept {
    wchar_t name[257];
    DWORD n = 257;
    if (!GetUserNameW(name, &n)) return {};
    return JairaHostImpl::Narrow(std::wstring(name, n > 0 ? n - 1 : 0));
  }

  /** The file's text (UTF-8), or null when it cannot be read. */
  REACT_METHOD(readTextFile)
  void readTextFile(std::string path, winrt::Microsoft::ReactNative::ReactPromise<winrt::Microsoft::ReactNative::JSValue> promise) noexcept {
    HANDLE file = CreateFileW(
        JairaHostImpl::Wide(path).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
      promise.Resolve(winrt::Microsoft::ReactNative::JSValue::Null.Copy());
      return;
    }
    std::string text;
    char buffer[16384];
    DWORD got = 0;
    while (ReadFile(file, buffer, sizeof(buffer), &got, nullptr) && got > 0) text.append(buffer, got);
    CloseHandle(file);
    promise.Resolve(winrt::Microsoft::ReactNative::JSValue(std::move(text)));
  }

  /** Whether a pipe of that name exists and is listening (without connecting to it). */
  REACT_SYNC_METHOD(pipeExists)
  bool pipeExists(std::string path) noexcept {
    std::wstring wide = JairaHostImpl::Wide(path);
    if (WaitNamedPipeW(wide.c_str(), 1)) return true;
    return GetLastError() == ERROR_SEM_TIMEOUT;
  }

  // ---- The engine's pipe ----

  /** Connects; resolves the connection's id. Frames then arrive as `jairaPipeFrame` events. */
  REACT_METHOD(pipeOpen)
  void pipeOpen(std::string path, winrt::Microsoft::ReactNative::ReactPromise<int> promise) noexcept {
    std::wstring wide = JairaHostImpl::Wide(path);
    HANDLE handle = INVALID_HANDLE_VALUE;
    for (int tries = 0; tries < 20; ++tries) {
      handle = CreateFileW(wide.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr);
      if (handle != INVALID_HANDLE_VALUE) break;
      if (GetLastError() != ERROR_PIPE_BUSY) break;
      WaitNamedPipeW(wide.c_str(), 250);
    }
    if (handle == INVALID_HANDLE_VALUE) {
      promise.Reject(JairaHostImpl::LastError("could not open the engine's pipe").c_str());
      return;
    }
    auto pipe = std::make_shared<Pipe>();
    pipe->handle = handle;
    int id;
    {
      std::lock_guard<std::mutex> lock(m_lock);
      id = ++m_nextId;
      m_pipes[id] = pipe;
    }
    auto context = m_context;
    pipe->reader = std::thread([pipe, id, context]() { ReadLoop(pipe, id, context); });
    promise.Resolve(id);
  }

  /** Sends one frame: `text` is its JSON. Resolves when written. */
  REACT_METHOD(pipeSend)
  void pipeSend(int id, std::string text, winrt::Microsoft::ReactNative::ReactPromise<bool> promise) noexcept {
    auto pipe = Find(id);
    if (!pipe || pipe->closed) {
      promise.Reject("the pipe is closed");
      return;
    }
    std::string frame;
    uint32_t n = static_cast<uint32_t>(text.size());
    frame.reserve(text.size() + 4);
    frame.push_back(static_cast<char>((n >> 24) & 0xff));
    frame.push_back(static_cast<char>((n >> 16) & 0xff));
    frame.push_back(static_cast<char>((n >> 8) & 0xff));
    frame.push_back(static_cast<char>(n & 0xff));
    frame.append(text);
    std::lock_guard<std::mutex> lock(pipe->writing);
    size_t at = 0;
    while (at < frame.size()) {
      OVERLAPPED overlapped{};
      overlapped.hEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
      DWORD wrote = 0;
      BOOL ok = WriteFile(pipe->handle, frame.data() + at, static_cast<DWORD>(frame.size() - at), nullptr, &overlapped);
      if (!ok && GetLastError() != ERROR_IO_PENDING) {
        CloseHandle(overlapped.hEvent);
        promise.Reject(JairaHostImpl::LastError("could not write to the engine's pipe").c_str());
        return;
      }
      ok = GetOverlappedResult(pipe->handle, &overlapped, &wrote, TRUE);
      CloseHandle(overlapped.hEvent);
      if (!ok) {
        promise.Reject(JairaHostImpl::LastError("could not write to the engine's pipe").c_str());
        return;
      }
      at += wrote;
    }
    promise.Resolve(true);
  }

  REACT_METHOD(pipeClose)
  void pipeClose(int id) noexcept {
    std::shared_ptr<Pipe> pipe;
    {
      std::lock_guard<std::mutex> lock(m_lock);
      auto found = m_pipes.find(id);
      if (found == m_pipes.end()) return;
      pipe = found->second;
      m_pipes.erase(found);
    }
    Shut(pipe);
  }

  // ---- Clipboard ----

  REACT_METHOD(setClipboard)
  void setClipboard(std::string text, winrt::Microsoft::ReactNative::ReactPromise<bool> promise) noexcept {
    std::wstring wide = JairaHostImpl::Wide(text);
    if (!OpenClipboard(nullptr)) {
      promise.Resolve(false);
      return;
    }
    EmptyClipboard();
    size_t bytes = (wide.size() + 1) * sizeof(wchar_t);
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes);
    bool ok = false;
    if (memory != nullptr) {
      void *target = GlobalLock(memory);
      memcpy(target, wide.c_str(), bytes);
      GlobalUnlock(memory);
      ok = SetClipboardData(CF_UNICODETEXT, memory) != nullptr;
      if (!ok) GlobalFree(memory);
    }
    CloseClipboard();
    promise.Resolve(ok);
  }

  REACT_METHOD(getClipboard)
  void getClipboard(winrt::Microsoft::ReactNative::ReactPromise<std::string> promise) noexcept {
    std::string out;
    if (OpenClipboard(nullptr)) {
      HANDLE data = GetClipboardData(CF_UNICODETEXT);
      if (data != nullptr) {
        auto text = static_cast<wchar_t const *>(GlobalLock(data));
        if (text != nullptr) out = JairaHostImpl::Narrow(text);
        GlobalUnlock(data);
      }
      CloseClipboard();
    }
    promise.Resolve(out);
  }

  // ---- Processes and the shell ----

  /** Starts `commandLine` detached, with no window; resolves its pid. */
  REACT_METHOD(spawnDetached)
  void spawnDetached(std::string commandLine, std::string cwd, winrt::Microsoft::ReactNative::ReactPromise<int> promise) noexcept {
    std::wstring line = JairaHostImpl::Wide(commandLine);
    std::wstring dir = JairaHostImpl::Wide(cwd);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    BOOL ok = CreateProcessW(
        nullptr, line.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
        nullptr, dir.empty() ? nullptr : dir.c_str(), &startup, &process);
    if (!ok) {
      promise.Reject(JairaHostImpl::LastError("could not start the engine").c_str());
      return;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    promise.Resolve(static_cast<int>(process.dwProcessId));
  }

  /**
   * Runs `commandLine` with no window and resolves `{ exitCode, stdout, stderr }` once it has ended;
   * what it writes to stderr meanwhile arrives as `jairaCommandOutput` events (`{ id, text }`), for a
   * long command's progress (`jaira plugin install`). Output is read as UTF-8.
   */
  REACT_METHOD(runCommand)
  void runCommand(int id, std::string commandLine, std::string cwd, winrt::Microsoft::ReactNative::ReactPromise<winrt::Microsoft::ReactNative::JSValue> promise) noexcept {
    auto context = m_context;
    std::thread([id, commandLine, cwd, context, promise]() mutable {
      SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
      HANDLE outRead = nullptr, outWrite = nullptr, errRead = nullptr, errWrite = nullptr;
      if (!CreatePipe(&outRead, &outWrite, &inherit, 0) || !CreatePipe(&errRead, &errWrite, &inherit, 0)) {
        promise.Reject(JairaHostImpl::LastError("could not make the command's pipes").c_str());
        return;
      }
      SetHandleInformation(outRead, HANDLE_FLAG_INHERIT, 0);
      SetHandleInformation(errRead, HANDLE_FLAG_INHERIT, 0);
      STARTUPINFOW startup{};
      startup.cb = sizeof(startup);
      startup.dwFlags = STARTF_USESTDHANDLES;
      startup.hStdInput = nullptr;
      startup.hStdOutput = outWrite;
      startup.hStdError = errWrite;
      PROCESS_INFORMATION process{};
      std::wstring line = JairaHostImpl::Wide(commandLine);
      std::wstring dir = JairaHostImpl::Wide(cwd);
      BOOL ok = CreateProcessW(nullptr, line.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, dir.empty() ? nullptr : dir.c_str(), &startup, &process);
      CloseHandle(outWrite);
      CloseHandle(errWrite);
      if (!ok) {
        std::string why = JairaHostImpl::LastError("could not run the command");
        CloseHandle(outRead);
        CloseHandle(errRead);
        promise.Reject(why.c_str());
        return;
      }
      CloseHandle(process.hThread);
      std::string out, err;
      std::thread errReader([&err, errRead, id, context]() {
        char buffer[4096];
        DWORD got = 0;
        while (ReadFile(errRead, buffer, sizeof(buffer), &got, nullptr) && got > 0) {
          std::string chunk(buffer, got);
          err += chunk;
          winrt::Microsoft::ReactNative::JSValueObject body;
          body["id"] = id;
          body["text"] = chunk;
          Emit(context, L"jairaCommandOutput", std::move(body));
        }
      });
      char buffer[4096];
      DWORD got = 0;
      while (ReadFile(outRead, buffer, sizeof(buffer), &got, nullptr) && got > 0) out.append(buffer, got);
      errReader.join();
      WaitForSingleObject(process.hProcess, INFINITE);
      DWORD code = 0;
      GetExitCodeProcess(process.hProcess, &code);
      CloseHandle(process.hProcess);
      CloseHandle(outRead);
      CloseHandle(errRead);
      winrt::Microsoft::ReactNative::JSValueObject result;
      result["exitCode"] = static_cast<int64_t>(code);
      result["stdout"] = out;
      result["stderr"] = err;
      promise.Resolve(winrt::Microsoft::ReactNative::JSValue(std::move(result)));
    }).detach();
  }

  // ---- Updates and the jaira command (decision 0034 §5, §2) ----

  /** Writes `text` (UTF-8) to `path`, making its folder; resolves whether it was written. */
  REACT_METHOD(writeTextFile)
  void writeTextFile(std::string path, std::string text, winrt::Microsoft::ReactNative::ReactPromise<bool> promise) noexcept {
    std::wstring wide = JairaHostImpl::Wide(path);
    std::wstring folder = wide.substr(0, wide.find_last_of(L"\\/"));
    SHCreateDirectoryExW(nullptr, folder.c_str(), nullptr);
    HANDLE file = CreateFileW(wide.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
      promise.Resolve(false);
      return;
    }
    DWORD wrote = 0;
    BOOL ok = WriteFile(file, text.data(), static_cast<DWORD>(text.size()), &wrote, nullptr);
    CloseHandle(file);
    promise.Resolve(ok && wrote == text.size());
  }

  /**
   * Downloads `url` (redirects followed) to `path`, and resolves the file's SHA-512, base64 (what the
   * feed says of it, `windows-<channel>.json`). Progress arrives as `jairaDownload` events
   * (`{ id, done, total }`, total 0 when the server does not say).
   */
  REACT_METHOD(downloadFile)
  void downloadFile(int id, std::string url, std::string path, winrt::Microsoft::ReactNative::ReactPromise<std::string> promise) noexcept {
    auto context = m_context;
    std::thread([id, url, path, context, promise]() mutable {
      HINTERNET session = InternetOpenW(L"JaiRA for Windows", INTERNET_OPEN_TYPE_PRECONFIG, nullptr, nullptr, 0);
      if (session == nullptr) {
        promise.Reject(JairaHostImpl::LastError("could not open the internet session").c_str());
        return;
      }
      HINTERNET request = InternetOpenUrlW(session, JairaHostImpl::Wide(url).c_str(), nullptr, 0, INTERNET_FLAG_RELOAD | INTERNET_FLAG_NO_CACHE_WRITE | INTERNET_FLAG_SECURE, 0);
      if (request == nullptr) {
        std::string why = JairaHostImpl::LastError("could not reach the download");
        InternetCloseHandle(session);
        promise.Reject(why.c_str());
        return;
      }
      DWORD status = 0, size = sizeof(status);
      HttpQueryInfoW(request, HTTP_QUERY_STATUS_CODE | HTTP_QUERY_FLAG_NUMBER, &status, &size, nullptr);
      wchar_t length[32]{};
      DWORD lengthSize = sizeof(length);
      int64_t total = HttpQueryInfoW(request, HTTP_QUERY_CONTENT_LENGTH, length, &lengthSize, nullptr) ? _wtoi64(length) : 0;
      if (status != 200) {
        InternetCloseHandle(request);
        InternetCloseHandle(session);
        promise.Reject(("the download answered HTTP " + std::to_string(status)).c_str());
        return;
      }
      std::wstring target = JairaHostImpl::Wide(path);
      std::wstring folder = target.substr(0, target.find_last_of(L"\\/"));
      SHCreateDirectoryExW(nullptr, folder.c_str(), nullptr);
      std::wstring partial = target + L".part";
      HANDLE file = CreateFileW(partial.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
      BCRYPT_ALG_HANDLE algorithm = nullptr;
      BCRYPT_HASH_HANDLE hash = nullptr;
      bool ready = file != INVALID_HANDLE_VALUE && BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA512_ALGORITHM, nullptr, 0) == 0 &&
          BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) == 0;
      std::string failure = ready ? "" : "could not write the download";
      int64_t done = 0;
      ULONGLONG told = 0;
      std::vector<char> buffer(1 << 16);
      while (ready) {
        DWORD got = 0;
        if (!InternetReadFile(request, buffer.data(), static_cast<DWORD>(buffer.size()), &got)) {
          failure = JairaHostImpl::LastError("the download broke off");
          break;
        }
        if (got == 0) break;
        DWORD wrote = 0;
        if (!WriteFile(file, buffer.data(), got, &wrote, nullptr) || wrote != got) {
          failure = JairaHostImpl::LastError("could not write the download");
          break;
        }
        BCryptHashData(hash, reinterpret_cast<PUCHAR>(buffer.data()), got, 0);
        done += got;
        ULONGLONG now = GetTickCount64();
        if (now - told > 250) {
          told = now;
          winrt::Microsoft::ReactNative::JSValueObject body;
          body["id"] = id;
          body["done"] = done;
          body["total"] = total;
          Emit(context, L"jairaDownload", std::move(body));
        }
      }
      std::string digest;
      if (ready && failure.empty()) {
        UCHAR bytes[64];
        BCryptFinishHash(hash, bytes, sizeof(bytes), 0);
        DWORD chars = 0;
        CryptBinaryToStringA(bytes, sizeof(bytes), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &chars);
        digest.resize(chars);
        CryptBinaryToStringA(bytes, sizeof(bytes), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, digest.data(), &chars);
        digest.resize(chars);
      }
      if (hash != nullptr) BCryptDestroyHash(hash);
      if (algorithm != nullptr) BCryptCloseAlgorithmProvider(algorithm, 0);
      if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
      InternetCloseHandle(request);
      InternetCloseHandle(session);
      if (!failure.empty()) {
        DeleteFileW(partial.c_str());
        promise.Reject(failure.c_str());
        return;
      }
      if (!MoveFileExW(partial.c_str(), target.c_str(), MOVEFILE_REPLACE_EXISTING)) {
        promise.Reject(JairaHostImpl::LastError("could not keep the download").c_str());
        return;
      }
      promise.Resolve(digest);
    }).detach();
  }

  /** This app's package family name when it runs as the MSIX, "" when it runs unpackaged. */
  REACT_SYNC_METHOD(packageFamily)
  std::string packageFamily() noexcept {
    UINT32 length = 0;
    if (GetCurrentPackageFamilyName(&length, nullptr) != ERROR_INSUFFICIENT_BUFFER) return {};
    std::wstring name(length, L'\0');
    if (GetCurrentPackageFamilyName(&length, name.data()) != ERROR_SUCCESS) return {};
    name.resize(length > 0 ? length - 1 : 0);
    return JairaHostImpl::Narrow(name);
  }

  /**
   * The MSIX's update (decision 0034 §5): Windows downloads and stages the package at `uri`, and
   * registers it once this app has closed (`DeferRegistrationWhenPackagesAreInUse`). `anyVersion` lets
   * a channel switch go back a version. `restart` registers it now instead: Windows ends the app and
   * starts it again once updated. Progress arrives as `jairaDownload` events in percent
   * (`{ id, done, total: 100 }`).
   */
  REACT_METHOD(stagePackage)
  void stagePackage(int id, std::string uri, bool anyVersion, bool restart, winrt::Microsoft::ReactNative::ReactPromise<bool> promise) noexcept {
    auto context = m_context;
    // Restarting: Windows ends this app to register the update, and starts it again after, as it does
    // for an app registered for restart.
    if (restart) RegisterApplicationRestart(L"", 0);
    std::thread([id, uri, anyVersion, restart, context, promise]() mutable {
      try {
        winrt::init_apartment(winrt::apartment_type::multi_threaded);
      } catch (...) {
      }
      try {
        winrt::Windows::Management::Deployment::PackageManager manager;
        winrt::Windows::Management::Deployment::AddPackageOptions options;
        options.DeferRegistrationWhenPackagesAreInUse(!restart);
        options.ForceTargetAppShutdown(restart);
        options.ForceUpdateFromAnyVersion(anyVersion);
        auto operation = manager.AddPackageByUriAsync(winrt::Windows::Foundation::Uri(JairaHostImpl::Wide(uri)), options);
        operation.Progress([id, context](auto const &, winrt::Windows::Management::Deployment::DeploymentProgress const &progress) {
          winrt::Microsoft::ReactNative::JSValueObject body;
          body["id"] = id;
          body["done"] = static_cast<int64_t>(progress.percentage);
          body["total"] = 100;
          Emit(context, L"jairaDownload", std::move(body));
        });
        auto result = operation.get();
        if (!result.IsRegistered() && result.ExtendedErrorCode() < 0) {
          promise.Reject(JairaHostImpl::Narrow(std::wstring(result.ErrorText())).c_str());
          return;
        }
        promise.Resolve(true);
      } catch (winrt::hresult_error const &e) {
        promise.Reject(JairaHostImpl::Narrow(std::wstring(e.message())).c_str());
      }
    }).detach();
  }

  // ---- The log ----

  /**
   * Development: Hermes's own sampling profiler, by the functions its DLL exports — started, or stopped
   * with what it sampled written to `path` (a Chrome trace: `scripts/bench/profile.mjs` reads it). The
   * debugger is no way to one: React Native for Windows 0.85.2 aborts when a profile or a trace is asked
   * for over it (2026-12-01). Answers whether Hermes took the call.
   */
  REACT_SYNC_METHOD(jsProfile)
  bool jsProfile(bool start, std::string path) noexcept {
    HMODULE hermes = GetModuleHandleW(L"hermes.dll");
    if (hermes == nullptr) return false;
    using Plain = int32_t(__cdecl *)();
    using Dump = int32_t(__cdecl *)(const char *);
    if (start) {
      auto enable = reinterpret_cast<Plain>(GetProcAddress(hermes, "hermes_sampling_profiler_enable"));
      return enable != nullptr && enable() == 0;
    }
    auto disable = reinterpret_cast<Plain>(GetProcAddress(hermes, "hermes_sampling_profiler_disable"));
    auto dump = reinterpret_cast<Dump>(GetProcAddress(hermes, "hermes_sampling_profiler_dump_to_file"));
    if (disable == nullptr || dump == nullptr) return false;
    disable();
    return dump(path.c_str()) == 0;
  }

  /** One line to `%TEMP%\jaira-windows.log` (the window's own log: its connection, and its console's errors). */
  REACT_METHOD(log)
  void log(std::string line) noexcept {
    static std::mutex logging;
    std::lock_guard<std::mutex> lock(logging);
    wchar_t temp[MAX_PATH];
    DWORD n = GetTempPathW(MAX_PATH, temp);
    if (n == 0) return;
    std::wstring path = std::wstring(temp, n) + L"jaira-windows.log";
    HANDLE file = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    SYSTEMTIME now;
    GetLocalTime(&now);
    char stamp[32];
    sprintf_s(stamp, "%02d:%02d:%02d.%03d ", now.wHour, now.wMinute, now.wSecond, now.wMilliseconds);
    std::string text = std::string(stamp) + line + "\r\n";
    DWORD wrote = 0;
    WriteFile(file, text.data(), static_cast<DWORD>(text.size()), &wrote, nullptr);
    CloseHandle(file);
  }

  /**
   * The window's own title bar, drawn by the app as Electron's frameless window is (`titleBarOverlay`):
   * `caption` the rectangles the window is dragged by, `passthrough` the controls inside them that take
   * presses — each `[x, y, width, height]` in the window's DIPs, as JSON
   * (`{"caption":[[…]],"passthrough":[[…]]}`). The caption buttons are the system's.
   */
  REACT_METHOD(setNonClientRegions)
  void setNonClientRegions(std::string json) noexcept {
    HWND window = MainWindow();
    if (window == nullptr) return;
    float scale = static_cast<float>(GetDpiForWindow(window)) / 96.0f;
    auto rectsOf = [&](char const *key) {
      std::vector<winrt::Windows::Graphics::RectInt32> out;
      std::string marker = std::string("\"") + key + "\":[";
      auto at = json.find(marker);
      if (at == std::string::npos) return out;
      at += marker.size();
      // `[[x,y,w,h],[…]]`: read numbers four at a time until the list closes.
      std::vector<double> nums;
      int depth = 1;
      std::string number;
      for (; at < json.size() && depth > 0; ++at) {
        char c = json[at];
        if ((c >= '0' && c <= '9') || c == '.' || c == '-' || c == 'e') {
          number += c;
          continue;
        }
        if (!number.empty()) {
          nums.push_back(std::atof(number.c_str()));
          number.clear();
        }
        if (c == '[') ++depth;
        else if (c == ']') --depth;
      }
      for (size_t i = 0; i + 3 < nums.size(); i += 4) {
        out.push_back({static_cast<int32_t>(nums[i] * scale), static_cast<int32_t>(nums[i + 1] * scale), static_cast<int32_t>(nums[i + 2] * scale), static_cast<int32_t>(nums[i + 3] * scale)});
      }
      return out;
    };
    auto caption = rectsOf("caption");
    auto passthrough = rectsOf("passthrough");
    {
      std::lock_guard<std::mutex> lock(JairaHostImpl::g_regionLock);
      auto asRects = [](std::vector<winrt::Windows::Graphics::RectInt32> const &list) {
        std::vector<RECT> out;
        for (auto const &r : list) out.push_back({r.X, r.Y, r.X + r.Width, r.Y + r.Height});
        return out;
      };
      JairaHostImpl::g_caption = asRects(caption);
      JairaHostImpl::g_passthrough = asRects(passthrough);
    }
    // The window's input objects are the UI thread's; this method runs on JavaScript's.
    m_context.UIDispatcher().Post([window, caption, passthrough]() {
      JairaHostImpl::HookContentHitTest(window);
      try {
        auto id = winrt::Microsoft::UI::GetWindowIdFromWindow(window);
        auto source = winrt::Microsoft::UI::Input::InputNonClientPointerSource::GetForWindowId(id);
        source.SetRegionRects(winrt::Microsoft::UI::Input::NonClientRegionKind::Caption, caption);
        source.SetRegionRects(winrt::Microsoft::UI::Input::NonClientRegionKind::Passthrough, passthrough);
      } catch (winrt::hresult_error const &e) {
        OutputDebugStringW((L"JairaHost.setNonClientRegions: " + std::wstring(e.message())).c_str());
      }
    });
  }

  /** The caption buttons' ink (`#rrggbb`), for the theme: drawn on the app's own ground, which shows through. */
  REACT_METHOD(setCaptionInk)
  void setCaptionInk(std::string ink, std::string hover) noexcept {
    HWND window = MainWindow();
    if (window == nullptr) return;
    auto color = [](std::string const &hex) {
      unsigned v = std::strtoul(hex.c_str() + (hex.size() > 0 && hex[0] == '#' ? 1 : 0), nullptr, 16);
      return winrt::Windows::UI::ColorHelper::FromArgb(255, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
    };
    auto fore = color(ink);
    auto ground = color(hover);
    m_context.UIDispatcher().Post([window, fore, ground]() {
      try {
        auto app = winrt::Microsoft::UI::Windowing::AppWindow::GetFromWindowId(winrt::Microsoft::UI::GetWindowIdFromWindow(window));
        auto bar = app.TitleBar();
        bar.ButtonForegroundColor(fore);
        bar.ButtonHoverForegroundColor(fore);
        bar.ButtonPressedForegroundColor(fore);
        bar.ButtonInactiveForegroundColor(fore);
        bar.ButtonHoverBackgroundColor(ground);
        bar.ButtonPressedBackgroundColor(ground);
      } catch (winrt::hresult_error const &e) {
        OutputDebugStringW((L"JairaHost.setCaptionInk: " + std::wstring(e.message())).c_str());
      }
    });
  }

  /** The command line to run once the window has closed; empty for none (`JairaHostImpl::RunExitCommand`). */
  REACT_METHOD(setExitCommand)
  void setExitCommand(std::string commandLine) noexcept {
    std::lock_guard<std::mutex> lock(JairaHostImpl::g_exitLock);
    JairaHostImpl::g_exitCommand = JairaHostImpl::Wide(commandLine);
  }

  /** That this window started the server it is on: the window's to remember, since a reload forgets the script's state. */
  REACT_SYNC_METHOD(markStartedServer)
  bool markStartedServer() noexcept {
    JairaHostImpl::g_startedServer = true;
    return true;
  }

  REACT_SYNC_METHOD(startedServerHere)
  bool startedServerHere() noexcept {
    return JairaHostImpl::g_startedServer.load();
  }

  // ---- The window ----

  REACT_METHOD(setWindowTitle)
  void setWindowTitle(std::string title) noexcept {
    if (HWND window = MainWindow()) SetWindowTextW(window, JairaHostImpl::Wide(title).c_str());
  }

  /** The taskbar button's badge and bar (`JairaHostImpl::Taskbar`; `taskbar.ts` says what they are). */
  REACT_METHOD(setTaskbar)
  void setTaskbar(std::string badge, int size, std::string words, std::string bar) noexcept {
    HWND window = MainWindow();
    std::vector<BYTE> pixels;
    DWORD length = 0;
    if (!badge.empty() && size > 0 && size <= 256) {
      CryptStringToBinaryA(badge.c_str(), static_cast<DWORD>(badge.size()), CRYPT_STRING_BASE64, nullptr, &length, nullptr, nullptr);
      pixels.resize(length);
      if (length > 0) CryptStringToBinaryA(badge.c_str(), static_cast<DWORD>(badge.size()), CRYPT_STRING_BASE64, pixels.data(), &length, nullptr, nullptr);
    }
    m_context.UIDispatcher().Post([window, size, pixels = std::move(pixels), words = JairaHostImpl::Wide(words), bar = std::move(bar)]() {
      HICON icon = nullptr;
      if (size > 0 && pixels.size() == static_cast<size_t>(size) * size * 4) {
        // The colours carry their own alpha; the mask an icon must have hides nothing.
        std::vector<BYTE> open(static_cast<size_t>((size + 15) / 16 * 2) * size, 0);
        HBITMAP color = CreateBitmap(size, size, 1, 32, pixels.data());
        HBITMAP mask = CreateBitmap(size, size, 1, 1, open.data());
        ICONINFO info{TRUE, 0, 0, mask, color};
        icon = CreateIconIndirect(&info);
        DeleteObject(color);
        DeleteObject(mask);
      }
      HICON was = JairaHostImpl::g_taskbar.badge;
      JairaHostImpl::g_taskbar.badge = icon;
      JairaHostImpl::g_taskbar.words = words;
      JairaHostImpl::g_taskbar.bar = bar == "indeterminate" ? TBPF_INDETERMINATE : bar == "paused" ? TBPF_PAUSED : bar == "error" ? TBPF_ERROR : TBPF_NOPROGRESS;
      JairaHostImpl::DrawTaskbar(window);
      if (was != nullptr) DestroyIcon(was);
    });
  }

  /**
   * Asks where to save `name` and writes `base64`'s bytes there (`shell:saveFile`): resolves the path,
   * or null when the person cancelled. The dialog runs on a thread of its own, in a single-threaded
   * apartment as the shell's dialogs need, owned by the app's window.
   */
  REACT_METHOD(saveFileDialog)
  void saveFileDialog(std::string name, std::string base64, winrt::Microsoft::ReactNative::ReactPromise<winrt::Microsoft::ReactNative::JSValue> promise) noexcept {
    HWND owner = MainWindow();
    std::thread([name, base64, owner, promise]() mutable {
      winrt::init_apartment(winrt::apartment_type::single_threaded);
      std::wstring chosen;
      bool ok = false;
      {
        winrt::com_ptr<IFileSaveDialog> dialog;
        if (SUCCEEDED(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(dialog.put())))) {
          std::wstring file = JairaHostImpl::Wide(name);
          auto slash = file.find_last_of(L"\\/");
          if (slash != std::wstring::npos) file = file.substr(slash + 1);
          dialog->SetFileName(file.c_str());
          if (SUCCEEDED(dialog->Show(owner))) {
            winrt::com_ptr<IShellItem> item;
            PWSTR path = nullptr;
            if (SUCCEEDED(dialog->GetResult(item.put())) && SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path))) {
              chosen = path;
              CoTaskMemFree(path);
            }
          }
        }
      }
      winrt::uninit_apartment();
      if (chosen.empty()) {
        promise.Resolve(winrt::Microsoft::ReactNative::JSValue::Null.Copy());
        return;
      }
      DWORD size = 0;
      CryptStringToBinaryA(base64.c_str(), static_cast<DWORD>(base64.size()), CRYPT_STRING_BASE64, nullptr, &size, nullptr, nullptr);
      std::vector<BYTE> bytes(size);
      if (size > 0) CryptStringToBinaryA(base64.c_str(), static_cast<DWORD>(base64.size()), CRYPT_STRING_BASE64, bytes.data(), &size, nullptr, nullptr);
      HANDLE file = CreateFileW(chosen.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
      if (file != INVALID_HANDLE_VALUE) {
        DWORD wrote = 0;
        ok = WriteFile(file, bytes.data(), size, &wrote, nullptr) && wrote == size;
        CloseHandle(file);
      }
      if (!ok) {
        promise.Reject(JairaHostImpl::LastError("could not write the file").c_str());
        return;
      }
      promise.Resolve(winrt::Microsoft::ReactNative::JSValue(JairaHostImpl::Narrow(chosen)));
    }).detach();
  }

  /**
   * Asks for files to attach (the composer's clip): resolves a JSON array of `{ name, size, text? }`,
   * `text` the file's UTF-8 when it is at most `maxText` bytes (what the web's File API reads), `[]` when
   * the person cancelled.
   */
  REACT_METHOD(openFilesDialog)
  void openFilesDialog(int maxText, winrt::Microsoft::ReactNative::ReactPromise<std::string> promise) noexcept {
    HWND owner = MainWindow();
    std::thread([maxText, owner, promise]() mutable {
      winrt::init_apartment(winrt::apartment_type::single_threaded);
      std::vector<std::wstring> paths;
      {
        winrt::com_ptr<IFileOpenDialog> dialog;
        if (SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(dialog.put())))) {
          FILEOPENDIALOGOPTIONS options = 0;
          dialog->GetOptions(&options);
          dialog->SetOptions(options | FOS_ALLOWMULTISELECT | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM);
          if (SUCCEEDED(dialog->Show(owner))) {
            winrt::com_ptr<IShellItemArray> items;
            DWORD count = 0;
            if (SUCCEEDED(dialog->GetResults(items.put())) && SUCCEEDED(items->GetCount(&count))) {
              for (DWORD i = 0; i < count; ++i) {
                winrt::com_ptr<IShellItem> item;
                PWSTR path = nullptr;
                if (SUCCEEDED(items->GetItemAt(i, item.put())) && SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path))) {
                  paths.emplace_back(path);
                  CoTaskMemFree(path);
                }
              }
            }
          }
        }
      }
      winrt::uninit_apartment();
      std::string json = JairaHostImpl::FilesJson(paths, maxText);
      promise.Resolve(json);
    }).detach();
  }

  /**
   * An artboard as a PNG or a PDF (`shell:exportArtboard`): `url` drawn at `width`×`height` CSS pixels
   * where nobody sees it (`JairaExportPage`); resolves the bytes as base64.
   */
  REACT_METHOD(exportPage)
  void exportPage(std::string url, int width, int height, std::string format, winrt::Microsoft::ReactNative::ReactPromise<std::string> promise) noexcept {
    std::wstring wide = JairaHostImpl::Wide(url);
    bool pdf = format == "pdf";
    // The web view and its window are the UI thread's; this method runs on JavaScript's.
    m_context.UIDispatcher().Post([wide, width, height, pdf, promise]() mutable {
      JairaExportPage(wide, width, height, pdf, [promise](std::string data, std::string error) mutable {
        if (data.empty()) {
          promise.Reject(error.c_str());
        } else {
          promise.Resolve(data);
        }
      });
    });
  }

  /** Opens a URL or a path with what Windows opens it with. */
  REACT_METHOD(openExternal)
  void openExternal(std::string target, winrt::Microsoft::ReactNative::ReactPromise<bool> promise) noexcept {
    auto result = reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", JairaHostImpl::Wide(target).c_str(), nullptr, nullptr, SW_SHOWNORMAL));
    promise.Resolve(result > 32);
  }

 private:
  static void Emit(winrt::Microsoft::ReactNative::ReactContext const &context, wchar_t const *name, winrt::Microsoft::ReactNative::JSValueObject &&body) noexcept {
    auto payload = std::make_shared<winrt::Microsoft::ReactNative::JSValue>(std::move(body));
    context.EmitJSEvent(L"RCTDeviceEventEmitter", name, [payload](winrt::Microsoft::ReactNative::IJSValueWriter const &writer) {
      payload->WriteTo(writer);
    });
  }

  static void ReadLoop(std::shared_ptr<Pipe> pipe, int id, winrt::Microsoft::ReactNative::ReactContext context) noexcept {
    std::string pending;
    std::vector<char> buffer(65536);
    std::string reason = "the engine closed the pipe";
    HANDLE event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    while (!pipe->closed) {
      OVERLAPPED overlapped{};
      overlapped.hEvent = event;
      ResetEvent(event);
      DWORD got = 0;
      BOOL ok = ReadFile(pipe->handle, buffer.data(), static_cast<DWORD>(buffer.size()), nullptr, &overlapped);
      if (!ok && GetLastError() != ERROR_IO_PENDING && GetLastError() != ERROR_MORE_DATA) {
        if (!pipe->closed) reason = JairaHostImpl::LastError("reading the engine's pipe");
        break;
      }
      ok = GetOverlappedResult(pipe->handle, &overlapped, &got, TRUE);
      if (!ok && GetLastError() != ERROR_MORE_DATA) {
        if (!pipe->closed) reason = JairaHostImpl::LastError("reading the engine's pipe");
        break;
      }
      if (got == 0) continue;
      pending.append(buffer.data(), got);
      // Every whole frame in what has arrived, in order.
      size_t at = 0;
      while (pending.size() - at >= 4) {
        auto b = reinterpret_cast<unsigned char const *>(pending.data() + at);
        uint32_t n = (uint32_t(b[0]) << 24) | (uint32_t(b[1]) << 16) | (uint32_t(b[2]) << 8) | uint32_t(b[3]);
        if (pending.size() - at - 4 < n) {
          // The rest of a large frame is on its way: room for all of it at once, not grown read by read.
          if (at == 0 && pending.capacity() < size_t(n) + 4) pending.reserve(size_t(n) + 4);
          break;
        }
        winrt::Microsoft::ReactNative::JSValueObject body;
        body["id"] = id;
        body["data"] = pending.substr(at + 4, n);
        Emit(context, L"jairaPipeFrame", std::move(body));
        at += 4 + n;
      }
      // Only what was handed on is dropped. `erase(0, 0)` still moves the whole string onto itself: once
      // for every read of a frame still arriving, which made a large answer cost its size squared — a
      // 48 MB one was some 17 GB of copying on this thread (2026-12-01).
      if (at > 0) pending.erase(0, at);
    }
    CloseHandle(event);
    if (!pipe->closed.exchange(true)) {
      std::lock_guard<std::mutex> lock(pipe->writing);
      CloseHandle(pipe->handle);
      pipe->handle = INVALID_HANDLE_VALUE;
    }
    winrt::Microsoft::ReactNative::JSValueObject body;
    body["id"] = id;
    body["reason"] = reason;
    Emit(context, L"jairaPipeClosed", std::move(body));
  }

  // Whoever flips `closed` first owns closing the handle: here, after the reader has stopped using it;
  // in the reader, when the engine went away first.
  static void Shut(std::shared_ptr<Pipe> const &pipe) noexcept {
    bool wasOpen = !pipe->closed.exchange(true);
    if (wasOpen) CancelIoEx(pipe->handle, nullptr);
    if (pipe->reader.joinable()) {
      if (pipe->reader.get_id() == std::this_thread::get_id()) pipe->reader.detach();
      else pipe->reader.join();
    }
    if (wasOpen) {
      std::lock_guard<std::mutex> lock(pipe->writing);
      CloseHandle(pipe->handle);
      pipe->handle = INVALID_HANDLE_VALUE;
    }
  }

  /** This process's visible top-level window: the app's. */
  static HWND MainWindow() noexcept {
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

  std::shared_ptr<Pipe> Find(int id) noexcept {
    std::lock_guard<std::mutex> lock(m_lock);
    auto found = m_pipes.find(id);
    return found == m_pipes.end() ? nullptr : found->second;
  }

  winrt::Microsoft::ReactNative::ReactContext m_context{nullptr};
  std::mutex m_lock;
  std::map<int, std::shared_ptr<Pipe>> m_pipes;
  int m_nextId{0};
};
