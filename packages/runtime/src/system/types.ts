/**
 * What the System tools (decision 0019) ask of the machine, and what it answers — one interface each
 * operating system implements (`windows.ts`, `macos.ts`), so the tools themselves (`../systemTools.ts`)
 * hold the rules that are the same everywhere: what is refused, what is JaiRA's own, how much comes
 * back.
 *
 * Field names are the tools' own output names (snake_case, as every JaiRA tool answers), so a backend's
 * rows go back to the model as they are.
 */
import type { JsonValue } from "@declarative-ai/exec";

/** The machine, by part — `read_system`'s `about`. */
export type SystemAbout = "summary" | "hardware" | "disks" | "network" | "users" | "logs";
export const SYSTEM_ABOUT: readonly SystemAbout[] = ["summary", "hardware", "disks", "network", "users", "logs"];

export type LogLevel = "critical" | "error" | "warning" | "information";
export const LOG_LEVELS: readonly LogLevel[] = ["critical", "error", "warning", "information"];

/** Which entries of the machine's log `read_system` reads. */
export interface LogQuery {
  /** The log: Windows' event log by name (`System`, `Application`); macOS' unified log by subsystem. */
  log?: string;
  /** Only entries at least this severe. */
  level?: LogLevel;
  sinceMinutes: number;
  limit: number;
}

export type PowerAction = "restart" | "shut_down" | "sleep" | "hibernate" | "sign_out" | "lock" | "cancel";
export const POWER_ACTIONS: readonly PowerAction[] = ["restart", "shut_down", "sleep", "hibernate", "sign_out", "lock", "cancel"];

/** One program running, as `list_processes` answers it. */
export interface ProcessRow {
  pid: number;
  parent_pid?: number;
  name: string;
  /** When it started, as the backend writes it — handed back to `stop_process` to make sure it is the same one. */
  started?: string;
  memory_mb?: number;
  cpu_seconds?: number;
  path?: string;
  window_title?: string;
}

export type ServiceState = "running" | "stopped" | "paused" | "start_pending" | "stop_pending" | "continue_pending" | "pause_pending" | "unknown";
export type StartType = "automatic" | "manual" | "disabled" | "boot" | "system";
export const START_TYPES: readonly StartType[] = ["automatic", "manual", "disabled"];

export interface ServiceRow {
  name: string;
  display_name?: string;
  status: ServiceState;
  start_type?: StartType;
  can_stop?: boolean;
}

export type ServiceAction = "start" | "stop" | "restart" | "pause" | "resume" | "set_start_type";
export const SERVICE_ACTIONS: readonly ServiceAction[] = ["start", "stop", "restart", "pause", "resume", "set_start_type"];

/** What `list_programs` lists: installed programs, store apps, script modules, a package manager's packages. */
export type SoftwareKind = "programs" | "apps" | "modules" | "packages";
export const SOFTWARE_KINDS: readonly SoftwareKind[] = ["programs", "apps", "modules", "packages"];

export interface SoftwareRow {
  name: string;
  /** What `install_program` takes to name it, where there is such a thing. */
  id?: string;
  version?: string;
  publisher?: string;
  installed?: string;
  kind: "program" | "app" | "module" | "package";
}

export type InstallAction = "install" | "uninstall" | "upgrade";
export const INSTALL_ACTIONS: readonly InstallAction[] = ["install", "uninstall", "upgrade"];

/** Who installs: the OS's package manager (`winget`, `brew`), or PowerShell's module gallery. */
export type InstallManager = "winget" | "powershell" | "brew";

export interface InstallRequest {
  action: InstallAction;
  id: string;
  manager: InstallManager;
  version?: string;
}

export interface InstallResult {
  exit_code: number;
  /** The last of what the manager wrote. */
  output: string;
}

/** The kinds of setting: the registry, macOS' defaults, persistent environment variables, the clock and time zone. */
export type SettingsArea = "registry" | "defaults" | "environment" | "time";
export const SETTINGS_AREAS: readonly SettingsArea[] = ["registry", "defaults", "environment", "time"];

export interface ReadSettingsRequest {
  area: SettingsArea;
  /** A registry key (`HKCU\Software\…`) or a defaults domain (`com.apple.dock`). */
  key?: string;
  /** One value under it, or one environment variable. */
  name?: string;
}

/** What `write_settings` writes in: the registry, defaults, an environment variable, the time zone. */
export type WriteArea = "registry" | "defaults" | "environment" | "time_zone";
export const WRITE_AREAS: readonly WriteArea[] = ["registry", "defaults", "environment", "time_zone"];

export type ValueType = "string" | "expand_string" | "multi_string" | "dword" | "qword" | "binary" | "int" | "float" | "bool";
export const VALUE_TYPES: readonly ValueType[] = ["string", "expand_string", "multi_string", "dword", "qword", "binary", "int", "float", "bool"];

export interface WriteSettingsRequest {
  area: WriteArea;
  key?: string;
  name?: string;
  value?: string | number | boolean | string[];
  type?: ValueType;
  /** Remove the value (or the variable) instead of setting it. */
  delete?: boolean;
  /** An environment variable's: the user's own, or the whole machine's. */
  scope?: "user" | "machine";
}

export interface ClipboardContent {
  text?: string;
  files?: string[];
  /** A picture on the clipboard, as PNG. */
  image?: { png: Uint8Array; width: number; height: number };
}

export interface ClipboardWrite {
  text?: string;
  /** An image file to put on the clipboard, absolute. */
  imageFile?: string;
  /** Files, absolute, as a file drop. */
  files?: string[];
}

export interface WindowRow {
  window_id: number;
  title: string;
  app: string;
  pid: number;
  focused: boolean;
  minimized: boolean;
  bounds: { x: number; y: number; width: number; height: number };
}

export type OpenAction = "launch" | "open" | "focus" | "close";
export const OPEN_ACTIONS: readonly OpenAction[] = ["launch", "open", "focus", "close"];

export interface OpenRequest {
  action: OpenAction;
  /** An app by name or path (launch; open with it). */
  app?: string;
  /** A file (absolute) or a link (open). */
  target?: string;
  /** A window from `list_windows` (focus, close). */
  windowId?: number;
  /**
   * Launch and open: run the app as a child of JaiRA's harness (Windows; the default) — in a job that
   * ends with JaiRA, with what the harness knows to give its kind of app (a Chromium browser its own
   * profile, rendering while covered, and a DevTools pipe only the harness holds). `false`: started
   * through the shell as before, and still ended with JaiRA when it is a new process.
   */
  harness?: boolean;
}

/** A picture of the screen as PNG, perhaps scaled down, and the part of the screen it shows. */
export interface ScreenPicture {
  png: Uint8Array;
  /** The picture's own size. */
  width: number;
  height: number;
  /** What it shows, in the screen's own pixels on the virtual desktop — what a click on the picture maps back onto. */
  region: { x: number; y: number; width: number; height: number };
  /**
   * `minimized` (Windows): the window was minimized, so it was shown where it opens — unseen,
   * see-through and not activated — for the picture, and minimized again. Its region is where it opens.
   */
  parked?: "minimized";
  /**
   * The picture may show what the window last drew rather than what it shows now: a Chromium window
   * nothing of which can be seen, which Chromium stops drawing (unless JaiRA's harness started it).
   */
  stale?: boolean;
  /**
   * macOS: the window is not on screen (minimized, its app hidden, or on another Space), and the picture is
   * what the window server kept of it — what it last drew. No window of another app can be drawn unseen
   * there: that would take changing its window, which only the app itself or the Dock may.
   */
  kept?: boolean;
}

/** One thing on the screen, as the program drawing it describes it to a screen reader. */
export interface ScreenElement {
  /** `button`, `edit`, `text`, `link`… */
  kind: string;
  /** Its name, or what is written in it. Never what a password box holds. */
  text: string;
  /** Its middle, in the screen's own pixels. */
  x: number;
  y: number;
}

/** What a window, or everything uncovered on a monitor, says it shows. */
export interface ScreenTextRequest {
  windowId?: number;
  /** The part of the desktop a picture of the same shows: nothing outside it is told. */
  region: ScreenPicture["region"];
  /** At most this many, from the top of the window's own order. */
  limit: number;
}

export interface ScreenshotRequest {
  /** A window from `list_windows`; absent: a monitor. */
  windowId?: number;
  /** Which monitor, from 0; absent: the primary. */
  display?: number;
  /** The long side the picture is scaled to, at most. */
  maxSide: number;
}

/** One step of `control_input`, in the computer-use action set. Coordinates are the screen's own pixels. */
export type InputStep =
  | { action: "mouse_move"; x: number; y: number }
  | { action: "left_click" | "right_click" | "middle_click" | "double_click" | "triple_click"; x?: number; y?: number; keys?: string }
  | { action: "left_mouse_down" | "left_mouse_up" }
  | { action: "left_click_drag"; from: { x: number; y: number }; x: number; y: number }
  | { action: "scroll"; x?: number; y?: number; direction: "up" | "down" | "left" | "right"; amount: number }
  | { action: "type"; text: string }
  | { action: "key"; keys: string }
  | { action: "hold_key"; keys: string; seconds: number }
  | { action: "wait"; seconds: number }
  | { action: "cursor_position" };

/**
 * How `control_input`'s steps reach a window.
 *
 * - `best_effort` (the default): each step is posted to its window as the messages the real mouse or
 *   keyboard would make, with ctrl, alt and shift held in the key state that window's thread reads
 *   (Windows), or as events sent to its app alone with the modifiers on them (macOS) — the person's
 *   pointer and keyboard are left alone, the window need not be in front, and a covered one is reached.
 *   What cannot be carried so (a key of Windows itself, a held key, a drag between windows) goes as the
 *   real mouse and keyboard, and the person's pointer and front window are put back after.
 * - `guarantee`: in a browser JaiRA's harness started, posted with the page itself checking it
 *   took the step (`pageCheck.ts`) — one it did not take stops the call, never sent again; elsewhere
 *   posted only where a window of that kind is known to take that step so ({@link VERIFIED_POSTED}; none
 *   on macOS), everything else as the real mouse and keyboard from the start — never after a posted try,
 *   which could act twice.
 * - `real`: every step is the real mouse and keyboard (`SendInput`).
 */
export type InputMode = "best_effort" | "guarantee" | "real";
export const INPUT_MODES: readonly InputMode[] = ["best_effort", "guarantee", "real"];

/**
 * What a posted step is known to do in a kind of window — a window whose top-level class starts with
 * `classPrefix` — checked against a real one (decision 0019 §Posted input). `guarantee` posts only
 * these; a kind or a step not here goes as the real mouse and keyboard. The step kinds: `left_click`,
 * `left_click+mods` (ctrl or shift held), `type`, `key`, `key+mods` (with ctrl or shift).
 */
export const VERIFIED_POSTED: readonly { classPrefix: string; what: string; steps: readonly string[] }[] = [
  { classPrefix: "WindowsForms10.", what: "WinForms", steps: ["left_click", "type", "key", "key+mods"] },
  { classPrefix: "Chrome_WidgetWin_", what: "Chromium and Electron", steps: ["left_click", "left_click+mods", "type", "key", "key+mods"] },
];

/**
 * The real mouse and keyboard, shared: an agent takes them only while no one else is using them — the
 * person, or another program that holds the machine-wide lock ({@link REAL_INPUT_LOCK} on Windows,
 * {@link REAL_INPUT_LOCK_FILE} on macOS).
 * The person's settings (`desktop` in settings.json).
 */
export interface RealInputPolicy {
  /** How long the mouse and keyboard must have been left alone before an agent takes them, ms; 0: no wait. */
  idleMs: number;
  /** The longest an agent waits for the lock and for that quiet, ms. */
  waitMs: number;
  /** When the wait runs out: refuse the step, use the real input anyway (never past the lock), or post it where it can be. */
  whenBusy: "refuse" | "proceed" | "post";
  /** Stop a call where it stands when the person (or a program not holding the lock) uses the mouse or keyboard. */
  stopWhenTouched: boolean;
}

export const DEFAULT_REAL_INPUT: RealInputPolicy = { idleMs: 1500, waitMs: 30_000, whenBusy: "refuse", stopWhenTouched: true };

/**
 * The machine-wide lock on the real mouse and keyboard (Windows): a named mutex in the session's
 * namespace, held by whoever is sending real input — every JaiRA engine on the machine, and any other
 * program that takes it by this name. A holder that dies leaves it abandoned, which the next one takes.
 */
export const REAL_INPUT_LOCK = "Local\\JairaRealInput";

/**
 * The same lock on macOS: an exclusive `flock` on this file, which any program takes the same way
 * (`flock(fd, LOCK_EX)`, or `open` with `O_EXLOCK`). The kernel lets go of it when its holder ends.
 */
export const REAL_INPUT_LOCK_FILE = "/tmp/JairaRealInput.lock";

/** How `control_input`'s steps reach the window. */
export interface InputOptions {
  /** Ends the call early. */
  signal?: AbortSignal;
  /** {@link InputMode}; default `best_effort`. */
  mode?: InputMode;
  /** The window the last screenshot showed, if it showed one: posted steps go to it even where another covers it. */
  windowId?: number;
  /**
   * The window the agent's last call worked in ({@link InputDone.window}): its keys go there again
   * rather than to whatever the person has in front — which, after a call put the person's window back
   * ({@link InputDone.restored}), is theirs.
   */
  keysTo?: number;
  /** Where the agent's last call left its pointer ({@link InputDone.cursor}): a step with no point is there. */
  pointer?: { x: number; y: number };
  /** When an agent may take the real mouse and keyboard; default {@link DEFAULT_REAL_INPUT}. */
  realInput?: RealInputPolicy;
}

/** What `input` did. */
export interface InputDone {
  /** Where the pointer is after, on the screen: the real one, or the point the last posted step went to. */
  cursor?: { x: number; y: number };
  /** Steps posted to a window, and steps sent as the real mouse and keyboard. */
  posted?: number;
  real?: number;
  /** Each step that was to be posted and went as real input instead (or the other way), and why. */
  fallbacks?: string[];
  /** How long the call waited for the real mouse and keyboard, ms — the lock and the person's quiet. */
  waited_ms?: number;
  /** The window the call's last step went to, for the next call's {@link InputOptions.keysTo}. */
  window?: number;
  /**
   * What the call put back for the person after its real steps, in the posted modes: `pointer` where it
   * was, and `foreground` — the window they had in front, in front again.
   */
  restored?: ("pointer" | "foreground")[];
  /** Posted steps the page itself was seen to take (a browser JaiRA's harness started; `guarantee`). */
  confirmed?: number;
}

/**
 * Where one of a process's standard streams goes (decision 0032, ruling 6): a regular `file` (read and
 * followed), a Windows `console` (its screen read by attaching), or something JaiRA cannot read — a
 * `pipe` or `socket` another program holds, a `tty` (another app's terminal), `none` (closed, or the
 * null device), or `denied` (the process could not be looked into, with why).
 */
export interface OutputTarget {
  kind: "file" | "console" | "pipe" | "socket" | "tty" | "none" | "denied";
  /** `file`: the file, absolute. `tty`: the device. */
  path?: string;
  /** `denied`: why. */
  why?: string;
}

/** A process's stdout and stderr, each's target. */
export interface OutputTargets {
  stdout: OutputTarget;
  stderr: OutputTarget;
}

/** The machine, as the System tools reach it. Every method may throw; the message reaches the model. */
export interface SystemBackend {
  readonly os: "windows" | "macos" | "android";
  readSystem(about: SystemAbout, log: LogQuery): Promise<JsonValue>;
  power(action: PowerAction, delaySeconds: number): Promise<JsonValue>;
  processes(): Promise<ProcessRow[]>;
  /** Each process's account, by pid, where the OS lets it be read (decision 0032, ruling 4). */
  owners?(): Promise<Record<string, string>>;
  /** The accounts in an OS user group. */
  groupMembers?(group: string): Promise<string[]>;
  /** Stop one process (and, with `tree`, what it started) — the one started at `started`, if given. */
  stopProcess(pid: number, options: { started?: string; tree: boolean; force: boolean }): Promise<{ stopped: boolean; how: string }>;
  /** Where `pid`'s stdout and stderr go (decision 0032, ruling 6). A process gone or not opened answers `denied` with why. */
  outputTargets?(pid: number): Promise<OutputTargets>;
  /** Windows: the screen and scrollback of `pid`'s console, rows joined by `\n`, through the cursor's row. */
  readConsole?(pid: number): Promise<string>;
  services(): Promise<ServiceRow[]>;
  controlService(name: string, action: ServiceAction, startType?: StartType): Promise<ServiceRow>;
  software(kind: SoftwareKind): Promise<SoftwareRow[]>;
  installSoftware(request: InstallRequest, timeoutMs: number): Promise<InstallResult>;
  readSettings(request: ReadSettingsRequest): Promise<JsonValue>;
  writeSettings(request: WriteSettingsRequest): Promise<JsonValue>;
  readClipboard(): Promise<ClipboardContent>;
  writeClipboard(write: ClipboardWrite): Promise<void>;
  windows(): Promise<WindowRow[]>;
  openApp(request: OpenRequest): Promise<JsonValue>;
  screenshot(request: ScreenshotRequest): Promise<ScreenPicture>;
  /** The words and controls on the screen; absent where none is built (macOS). */
  screenText?(request: ScreenTextRequest): Promise<{ elements: ScreenElement[]; more: boolean }>;
  /** Run the steps in order; a step that would reach a window of one of `guarded` (JaiRA's own) is refused. */
  input(steps: readonly InputStep[], guarded: readonly number[], options?: InputOptions): Promise<InputDone>;
}

/** A refusal a backend or a tool says out loud, rather than a failure: it reaches the model as it is. */
export class SystemToolRefusal extends Error {}
