import { DeviceEventEmitter, NativeModules, TurboModuleRegistry } from "react-native";

/**
 * The window's own native module (`windows/JaiRA/JairaHost.h`): what Windows gives the JaiRA window
 * that React Native does not. Electron's main process gives its window the same through the preload.
 */
export interface JairaHostModule {
  homeDir(): string;
  /** The folder the executable runs from. */
  appDir(): string;
  env(name: string): string;
  userName(): string;
  readTextFile(path: string): Promise<string | null>;
  pipeExists(path: string): boolean;
  pipeOpen(path: string): Promise<number>;
  pipeSend(id: number, text: string): Promise<boolean>;
  pipeClose(id: number): void;
  setClipboard(text: string): Promise<boolean>;
  getClipboard(): Promise<string>;
  spawnDetached(commandLine: string, cwd: string): Promise<number>;
  /** Runs a command to its end; its stderr meanwhile as `jairaCommandOutput` events (`{ id, text }`). */
  runCommand(id: number, commandLine: string, cwd: string): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  openExternal(target: string): Promise<boolean>;
  setWindowTitle(title: string): void;
  /**
   * The taskbar button (`taskbar.ts`): the badge's pixels (BGRA, `size` square, base64; "" for none), its
   * words for a screen reader, and the bar under it: `none`, `indeterminate`, `paused` or `error`.
   */
  setTaskbar(badge: string, size: number, description: string, progress: string): void;
  log(line: string): void;
  /** Development: Hermes's sampling profiler started, or stopped and written to `path` (a Chrome trace). */
  jsProfile(start: boolean, path: string): boolean;
  setExitCommand(commandLine: string): void;
  /** That this window started its server; remembered for the window's life, across reloads of the script. */
  markStartedServer(): void;
  startedServerHere(): boolean;
  saveFileDialog(name: string, base64: string): Promise<string | null>;
  /** The answer to a web view's `jairaArtifactRequest` (`artifacts.ts`). */
  answerArtifact(id: number, status: number, contentType: string, policy: string, body: string, base64: boolean): void;
  /** A page drawn unseen at a size and taken as a PNG or a PDF: its bytes, base64. */
  exportPage(url: string, width: number, height: number, format: "png" | "pdf"): Promise<string>;
  /** Closing the window (the quit guard's, `quit.ts`): held while guarded, told as `jairaCloseRequested`. */
  setCloseGuard(on: boolean): boolean;
  closeRequestSeen(): void;
  closeWindow(): void;
  focusWindow(): void;
  /** The OS's own question box: the index pressed, `cancelIndex` when it was closed. */
  askChoice(title: string, message: string, detail: string, buttonsJson: string, cancelIndex: number): Promise<number>;
  dismissChoice(): void;
  /** Writes a text file (UTF-8), making its folder: whether it was written. */
  writeTextFile(path: string, text: string): Promise<boolean>;
  /** Downloads to `path` and resolves the file's SHA-512 (base64); progress as `jairaDownload` events. */
  downloadFile(id: number, url: string, path: string): Promise<string>;
  /** The package family name when running as the MSIX; "" unpackaged. */
  packageFamily(): string;
  /**
   * Has Windows stage an MSIX update, registered once the app has closed; with `restart`, registered now:
   * Windows ends the app and starts it again. Progress as `jairaDownload` (percent).
   */
  stagePackage(id: number, uri: string, anyVersion: boolean, restart: boolean): Promise<boolean>;
}

export const host: JairaHostModule = (TurboModuleRegistry.get("JairaHost") ?? NativeModules["JairaHost"]) as JairaHostModule;

if (host === undefined || host === null) throw new Error("The JairaHost native module is missing: rebuild the Windows app.");

/** A line in the window's log (`%TEMP%\jaira-windows.log`). */
export function log(...parts: unknown[]): void {
  try {
    host.log(parts.map((p) => (p instanceof Error ? `${p.message}\n${p.stack ?? ""}` : typeof p === "string" ? p : JSON.stringify(p))).join(" "));
  } catch {
    // A log must not become the failure.
  }
}

/** The console's warnings and errors go to the log as well: there is no browser console to read them in. */
export function mirrorConsole(): void {
  for (const level of ["warn", "error"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      log(`[console.${level}]`, ...args);
      original(...args);
    };
  }
}

/** A frame from one of the module's pipes. */
export function onPipeFrame(listener: (event: { id: number; data: string }) => void): () => void {
  const sub = DeviceEventEmitter.addListener("jairaPipeFrame", listener);
  return () => sub.remove();
}

/** One of the module's pipes closed (the engine went away, or it was closed here). */
export function onPipeClosed(listener: (event: { id: number; reason: string }) => void): () => void {
  const sub = DeviceEventEmitter.addListener("jairaPipeClosed", listener);
  return () => sub.remove();
}
