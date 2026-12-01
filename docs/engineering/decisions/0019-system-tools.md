---
id: engineering/decisions/0019-system-tools
type: decision
status: built
updated: 2026-10-20
decides_for: [engineering/units/tool-policy, engineering/units/host-tools]
---

# 0019. System tools

Renamed 2026-11-23 ([0034](0034-the-permission-board.md)): `list_software` is `list_programs` and
`install_software` is `install_program`; the old names are read as the new ones. This record uses the new
names.

Amends decision 0007 (§3 and §4, and its amendment of 2026-10-20). Mockup — the real Settings →
Tools card as shipped, and the same component drawn over the proposed vocabulary:
https://claude.ai/artifact/N1wWRE6eKUz36ybZuKWuZh. Built 2026-10-20 — see Built, at the end, for where it
departs from the text above.

## Context

The person, 2026-10-20: "we should probably have another category for system. that can include tools
that involve things like system use. e.g. tools which would traditionally be done with claude work
would belong in that category." Asked how far it reaches, they chose:

- **Scope:** the machine and its desktop — processes, services, power, settings, installed software,
  the clipboard, opening apps — and driving the desktop: the screen, the mouse and the keyboard.
- **Granularity:** a few subjects, each with its own mode — not one `system` line, not one per action.
- **Look and change apart:** a set can let an agent look at processes and refuse stopping one, as
  `read_file` and `write_file` are apart.
- **Real tools now:** JaiRA implements them and serves them to agents, not only permission subjects
  the shell maps onto.

Today none of this has a place. Of PowerShell's 321 core cmdlets, 139 act on the machine with no
standard tool for it (`powershellCmdlets.test.ts`), and so do `ps`, `kill`, `systemctl`, `shutdown`,
`reg`, `winget`, `pbcopy` and their kind: each is a command of its own name under the `shell` line, so
a set either names every one of them or lets the shell's mode answer for all. Desktop control is
reachable only through an MCP server, whose tools answer to their own lines and to `other`.

## Decision

### 1. A System category of eight areas, each with a look and a change tool

`TOOL_CATEGORIES` gains `system` — "System: this machine and its desktop: processes, services,
software, settings, the clipboard, apps and the screen" — between Execution and Web.

| Area | Look | Change |
| --- | --- | --- |
| Machine | `read_system` — what the machine is: OS, hardware, disks, network, users, logs | `power` — restart, shut down, sleep, sign out, lock |
| Processes | `list_processes` — the programs running, and what each uses | `stop_process` — stop a running program |
| Services | `list_services` — the services, and whether each is running | `control_service` — start, stop, restart, enable, disable |
| Software | `list_programs` — programs, packages and modules installed | `install_program` — install, update, remove |
| Settings | `read_settings` — the registry, preferences, environment, time and time zone | `write_settings` — change one |
| Clipboard | `read_clipboard` — what is on it | `write_clipboard` — put text or an image on it |
| Apps & windows | `list_windows` — the apps and windows open | `open_app` — launch an app, open a file or link in its app, focus or close a window |
| Screen & input | `screenshot` — the screen, or one window | `control_input` — move and click the mouse, scroll, type, press keys |

Each is a standard tool: a line in every permission set, offered when present, and the subject the
shell's commands and an agent's own tools are judged as (§3, §4).

### 2. They are JaiRA's tools, served to every agent

Served as JaiRA's other tools are: injected into Claude, over the MCP bridge to codex, gated before
they run. Each runs on the machine the engine runs on, with no native module — PowerShell and the
programs every Windows has, and on macOS and Linux their own commands — so the packaging and the
licence page gain nothing.

- `read_system` — Node's `os`, and the OS's own: the registry and .NET on Windows (not WMI: a hung WMI
  is what hangs `taskkill`), `sw_vers`/`system_profiler` on macOS, `/etc/os-release`, `lsblk`, `ip`
  on Linux. Logs: `Get-WinEvent`, `log show`, `journalctl`, filtered and bounded.
- `list_processes` / `stop_process` — the toolhelp walk `killTree.ts` already has on Windows, `ps`
  elsewhere; stopping is `killTree`. JaiRA's own engine, app and agent processes are refused.
- `list_services` / `control_service` — the Service Control Manager (`Get-Service`, `sc.exe`),
  `systemctl`, `launchctl`. A service that needs an administrator says so instead of failing silently.
- `list_programs` / `install_program` — `winget` and PowerShell's modules on Windows, `brew` on macOS,
  the distribution's manager on Linux.
- `read_settings` / `write_settings` — the registry and the user's persistent environment variables,
  time and time zone on Windows; `defaults` and `systemsetup` on macOS; `gsettings` and `timedatectl`
  on Linux.
- `read_clipboard` / `write_clipboard` — text and images: `Get-`/`Set-Clipboard` and .NET's clipboard,
  `pbpaste`/`pbcopy`, `wl-paste`/`wl-copy` or `xclip`.
- `list_windows` / `open_app` — the desktop's windows (`EnumWindows` through `Add-Type`, as the
  toolhelp walk is), `ShellExecute`/`Start-Process`, `open`/`osascript`, `wmctrl`/`xdg-open`.
- `screenshot` — the whole screen, one monitor or one window, kept with the task as a file (as a
  downloaded CI artifact is) and handed back to the model as an image, scaled so its long side is at
  most 1568 px. `screencapture`, `grim`/`gnome-screenshot` elsewhere.
- `control_input` — the action set the computer-use tool defines, which models are trained on:
  `mouse_move`, `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click`,
  `left_click_drag`, `scroll`, `type`, `key`, `hold_key`, `cursor_position`, `wait`, in the
  coordinates of the last `screenshot`. `SendInput` on Windows; on macOS, CoreGraphics events through
  JavaScript for Automation (see Built: nothing to install).

### 3. The shell's commands are the same tools

As `cat` and `Get-Content` are `read_file`, the shell's system commands are the System tools, in every
dialect — so a set's `stop_process` line holds `kill`, `taskkill` and `Stop-Process` alike.

| Tool | POSIX | PowerShell | cmd |
| --- | --- | --- | --- |
| `read_system` | `uname`, `hostname`, `uptime`, `df`, `free`, `lscpu`, `journalctl`, `dmesg`, `sw_vers` | `Get-ComputerInfo`, `Get-HotFix`, `Get-EventLog`, `Get-WinEvent`, `Get-Volume` | `systeminfo`, `ver`, `ipconfig` |
| `power` | `shutdown`, `reboot`, `poweroff`, `systemctl reboot\|poweroff\|suspend` | `Restart-Computer`, `Stop-Computer` | `shutdown`, `logoff` |
| `list_processes` | `ps`, `pgrep`, `top -b` | `Get-Process` | `tasklist` |
| `stop_process` | `kill`, `pkill`, `killall` | `Stop-Process` | `taskkill` |
| `list_services` | `systemctl status\|list-units`, `service --status-all`, `launchctl list` | `Get-Service` | `sc query` |
| `control_service` | `systemctl start\|stop\|restart\|enable\|disable`, `launchctl load\|unload` | `Start-`, `Stop-`, `Restart-`, `Suspend-`, `Resume-`, `Set-`, `New-Service` | `sc start\|stop\|config`, `net start\|stop` |
| `list_programs` | `dpkg -l`, `rpm -qa`, `brew list`, `apt list --installed` | `Get-Package`, `Get-InstalledModule`, `Get-InstalledScript` | `winget list`, `choco list` |
| `install_program` | `apt`, `dnf`, `pacman`, `brew install\|uninstall`, `npm install -g` | `Install-`, `Uninstall-`, `Update-`, `Save-Module` and their kind | `winget install\|uninstall\|upgrade`, `choco`, `scoop` |
| `read_settings` | `defaults read`, `gsettings get`, `timedatectl status` | `Get-ItemProperty` on a registry drive, `Get-ExecutionPolicy` | `reg query` |
| `write_settings` | `defaults write`, `gsettings set`, `timedatectl set-*` | `Set-`, `New-`, `Remove-ItemProperty` on a registry drive, `Set-Date`, `Set-TimeZone`, `Set-ExecutionPolicy` | `reg add\|delete`, `setx` |
| `read_clipboard` | `pbpaste`, `wl-paste`, `xclip -o` | `Get-Clipboard` | — |
| `write_clipboard` | `pbcopy`, `wl-copy`, `xclip` | `Set-Clipboard` | `clip` |
| `list_windows` | `wmctrl -l` | — | — |
| `open_app` | `open`, `xdg-open`, `gio open` | `Invoke-Item` | `start`, `explorer` |
| `screenshot` | `screencapture`, `grim`, `gnome-screenshot`, `scrot`, `import` | — | — |
| `control_input` | `xdotool`, `ydotool`, `cliclick` | — | — |

`Invoke-Item` moves from `script` to `open_app`. `Start-Process` stays a runner: it opens the program
it starts, which is judged as itself. A registry path given to a file cmdlet (`HKCU:\…`) is a setting,
not a file. A project's own package manager (`npm install`, `pip install` in a venv) stays the command
it is, under the built-in install ask; a global install is `install_program`. What the 139 cmdlets of
`powershellCmdlets.test.ts` that act on the machine become is pinned there, cmdlet by cmdlet.

### 4. Agents' own system tools

Claude Code and codex have no system tools of their own; nothing is displaced. A connected MCP server
that drives the desktop (a computer-use server) answers to its own lines and `other`, as now — see Open.

### 5. What ships

As ruled (see Rulings, 2): every System tool asks, except that `read-only` allows the eight look
tools and refuses the eight change tools, and `full` allows all sixteen. `chat_control` holds none.
(Proposed was `allow` and `smart` in `auto`, and the clipboard and the screen refused in `read-only`.)

### 6. Built-ins

`power` is a built-in ask, as a push is; `install_program` keeps the install ask the shell's managers
have. `stop_process` refuses JaiRA's own processes whatever a set says.

## Rulings (the person, 2026-10-20)

The seven open questions of the proposal, answered:

1. **The card: B** — one row per area, its look and change modes side by side. The category is the
   existing kind (System is a `TOOL_CATEGORIES` entry like Git or CI); the paired row is new, made of
   the pieces every row already uses (the remove control, the name and hint, the mode picker).
2. **"The clipboard is read only. That said, system should default to ask."** Reading the clipboard
   (and, alike, the screen) is a read: `read-only` allows every look tool, refuses every change tool.
   Everywhere else a System tool ships as `ask` — `auto` asks for all sixteen, not `smart` or `allow`.
   §5 is restated to match.
3. **Windows first, macOS right after.** Linux is not asked for: there, a System tool refuses, saying
   it is not built for Linux yet.
4. **WSL: agreed** — the tools act on the machine the engine runs on.
5. **MCP computer-use servers: yes**, as a follow-up once the tools are in.
6. **The band while an agent drives the desktop: agreed** — with Stop.
7. **Names: as proposed.**

### §5 as ruled

| | `ask-first` | `read-only` | `auto` | `full` |
| --- | --- | --- | --- | --- |
| the eight look tools (`read_system`, `list_processes`, `list_services`, `list_programs`, `read_settings`, `read_clipboard`, `list_windows`, `screenshot`) | ask | allow | ask | allow |
| the eight change tools (`power`, `stop_process`, `control_service`, `install_program`, `write_settings`, `write_clipboard`, `open_app`, `control_input`) | ask | deny | ask | allow |

A permission set that holds no System tool offers none: the person's own sets need no migration, and
a shell command that is a System tool answers to that tool's line, then to `other`, as `cat` answers
to `read_file`'s.

## Build order

1. **The vocabulary.** The category, the sixteen specs (`unserved` until step 2 serves them), the
   areas (`SYSTEM_AREAS`, look and change per area), the shipped sets, the shell's commands judged as
   the tools (§3), the paired row on the card, the tools' titles and glyph in the conversation.
2. **The machine on Windows.** Fourteen tools — every one but `screenshot` and `control_input` —
   over PowerShell and .NET, no WMI; `stop_process` refuses JaiRA's own processes.
3. **The screen on Windows.** `screenshot` kept with the task and handed to the model as an image
   (the bridge learns to carry an image result: an upstream change), `control_input` through
   `SendInput`, and the band with Stop while it runs.
4. **macOS.** The same sixteen over macOS's own commands.
5. **The docs**, and this decision `built`.

Follow-ups, not in this build: MCP computer-use servers declared as System tools (ruling 5); Linux.

## Built (2026-10-20)

Uncommitted. Windows run on this machine; macOS written and its readers tested, not yet run on a Mac.

**Where it is.** The vocabulary — the `system` category, the sixteen specs (icon `system`), `SYSTEM_AREAS` —
in `shared/toolVocabulary.ts`; the shipped modes in the four `chat/*.json`. The shell's commands judged as
the tools in `shared/systemCommands.ts` (`systemToolOf`, `openerOf`/`openerTool`), read by
`runtime/commandParts.ts`. The tools in `runtime/systemTools.ts` over a `SystemBackend`
(`runtime/system/types.ts`): `system/windows.ts` with `system/powershell.ts`, `system/macos.ts`. The
always-ask in `runtime/policy.ts` (`ALWAYS_ASKING_TOOLS`, the compiled narrowing both gates read; a shell
`power` command is a built-in ask in `judgePart`). Registered in the run and typed-turn paths of
`service.ts`, the CLI and `registerAllTools`. The card's paired row is `AreaRow` (`universal`'s
`permissions/rows.tsx`); a returned picture is drawn under its call (`pictureOf`, `WorkRows.tsx`); the
band is `app/src/main/drivingBand.ts` with `desktop:driving`/`desktop:stop`. Upstream (declarative-ai,
uncommitted): `$images` — `json`'s `TOOL_IMAGES`/`splitToolImages`, `agents-api`'s `valueResult` (MCP
`image` content), `llm`'s `toModelOutput` (`image-data` parts).

**Where it departs from the text above.**

1. **macOS needs nothing installed** (§2, Open 3). JavaScript for Automation (`osascript -l JavaScript`)
   reaches CoreGraphics and AppKit for the windows, the displays and the mouse and keyboard; `screencapture`
   and `sips` take and scale the picture; `launchctl`, `defaults`, `pbcopy`/`pbpaste`, `pmset`, `ps`,
   `brew` the rest. What macOS asks for is permission — Screen Recording for a picture, Accessibility for
   input — and the tools say where to grant it rather than fail silently. Linux: every call answers that it
   is not built there yet.
2. **Some commands stay commands** (§3). A screenshot program writes its picture to a file the line names,
   which a look must not do. `reg export`/`reg save` and `powercfg /batteryreport` write files. cmd's
   `start`, like `Start-Process`, starts a program that is judged as itself. What changes nothing outside
   the line stays no request: `Get-TimeZone`, `Get-ExecutionPolicy`, `Get-Culture`, cmd's `ver`. A
   subcommand the table does not name leaves the program the command it is (`systemctl frobnicate`).
3. **`Invoke-Item`, `open`, `xdg-open`, `gio open`, `explorer` are openers** (§3): `open_app`, unless
   what they open would run as a program — a script or an executable, and on a POSIX desktop a file with no
   extension — which is `script`, as is `open --args`. A registry path handed to a file cmdlet is
   `read_settings`/`write_settings`.
4. **JaiRA's own windows take no input.** `control_input` refuses, step by step, a click on (or keys into) a
   window of JaiRA's own processes — a click there could answer the agent's own approval — and `open_app`
   will not close one.
5. **Stop keeps the agent off.** The band's Stop ends the input call where it stands, and that task may not
   use the mouse and keyboard again until the person next writes to it.
6. **`open_app` launches apps, not interpreters**: a shell, an interpreter or a script host, and a command
   the shell judges as a System tool, are refused, as is a link to any protocol but http(s), mailto, file and
   ms-settings.

**Tests.** `runtime/test/systemCommands.test.ts` (the shell's commands in three dialects, the shipped sets'
verdicts), `systemTools.test.ts` (a fake machine: protection, refusals, coordinates, Stop, always-ask),
`systemWindows.test.ts` (Windows itself, reads only), `systemMac.test.ts` (macOS's readers; reads on a
Mac), `powershellCmdlets.test.ts` (each system cmdlet's tool), `app/test/toolPictures.test.ts`; upstream
`json`'s `toolImages.test.ts` and the `$images` cases in `mcpTools.test.ts` and `llm`'s `tools.test.ts`.

**Not yet.** Run on a Mac; the band seen with an agent driving; Linux. (Ruling 5 is built — below.)

## Ruling 5, built (2026-10-20): an MCP server's tools mapped to JaiRA's permissions

Proposal (with the real components drawn over it): https://claude.ai/artifact/SgQ8gfoVKZ8aLQECHvS6YQ. The
person's rulings on it widened it beyond the System tools:

1. **Any permission.** A server's tool may count as ANY standard tool — the file tools, `shell`, web,
   Git, CI, the System tools — or `screen`. For one that acts on a place, the mapping names which of the
   tool's arguments holds it (`args`), so the scope tables judge it, and one counted as `shell` is taken
   apart and judged part by part.
2. **From the tool itself, else settings.** A tool may say itself what it counts as, in its `_meta`
   (`jaira/tool`, holding a mapping). That is a CLAIM: Connections shows it to accept, and only an
   accepted one — written into the server's `tools` in settings — counts. Without one, the mapping is the
   server's `tools` in settings, edited in Connections' MCP section.
3. **The stricter of the two.** A mapped call is judged by the tool's own line (or its server's) and by
   what it counts as, the stricter kept; where the set names neither the tool nor its server, what it
   counts as answers alone (and `other` only for that, as for any standard tool).
4. **`screen` splits by action** — `screenshot`, `cursor_position`, `zoom` look; every other action is
   `control_input`.
5. **Mapped tools show under their server only**, in a set's MCP section.
6. **JaiRA's own is preferred.** Where a set holds JaiRA's own implementation of what a tool counts as,
   the server's tool is withheld — refused, saying which of JaiRA's to call — unless that line picks
   `native`. So JaiRA's own `control_input`, with its window guard and band, is what drives the desktop.

As built: `mcp.ts` (shared) — `McpToolMapping`, a server's `tools`, `mcpMappingProblem`, `MCP_TOOL_CLAIM`
and `mcpClaimOf`, `mcpMappingOf`, `mappedCallOf` (the action split and the renamed places),
`McpToolInfo.claim`/`inputs`, `McpServerStatus.mappings`; the probe reads each tool's claim and argument
names; `decideMappedMcpCall` in `runtime/policy.ts`, called from the compiled policy's MCP narrowing (both
routes) and from `allowsCall` (the read-only judge), with the configured servers handed to
`compilePolicy` as `mcp`; the service lays the configured mappings over the probe's report, so editing one
starts no server. Connections: `serverSchemaOf` adds "what its tools count as" to the server's schema form
(the places offered follow the tool picked, from the tool's own arguments) and `unacceptedClaims` the
claims to accept; the card: `mappedMcpToolsOf`. Tests: `runtime/test/mcpMapping.test.ts`,
`app/test/mcpMappingModel.test.ts`, the claim case in `mcpServers.test.ts`.

## Posted input (2026-11-28)

The person: "send a click to an app ... get a handle to the actual hwnd and then send the event rather
than sending an actual mouse click", then "I dont want to remove the existing method, just add an
alternative ... the default will be the hwnd approach and we can fall back to the other approach. the llm
can also pass in an option for emulated: false".

On Windows `control_input` now posts each step to its window by default (`emulated`, default true): the
messages a click, a wheel notch, a character or a key makes go to the deepest child window under the point
(`WM_LBUTTONDOWN`/`UP`/`DBLCLK`, `WM_MOUSEWHEEL`, `WM_CHAR`, `WM_KEYDOWN`/`UP`), worked in that window's own
DPI awareness, and a push button gets `BM_CLICK`. The person's pointer and keyboard are left alone and the
window need not be in front. After a `screenshot` of one window, the steps go to that window even where
another covers it. Keys follow the last window a step went to, to that thread's focused control. Without
one they go to the window in front.

What a message cannot carry goes as the real mouse and keyboard (`SendInput`, unchanged), the window first
brought to the front: a chord with ctrl, alt, shift or win (a window reads modifiers from the keyboard's
state, not the message), a click with keys held, a drag and `hold_key`. The answer counts `posted` and
`real` steps and lists each fallback. `emulated: false` sends every step through `SendInput`, as before.
macOS keeps the real mouse and keyboard.

Measured on this machine, on a WinForms form and a Chromium page each covered by a topmost window: posted
clicks and typing reached both, the pointer did not move, and the foreground did not change. A posted ctrl+A
was seen without ctrl by both. A WinForms button ignores a posted click on a covered button, since it checks
`WindowFromPoint` on mouse-up, hence `BM_CLICK`. `screenshot` of one window was already `PrintWindow`
(`PW_RENDERFULLCONTENT`), drawn by the window itself. It shows a covered window, but a Chromium page
covered whole shows its last frame (Chromium stops painting occluded windows). A minimized window draws a
title-bar stub, so it is now refused.

The scripts' transport changed with it (`powershell.ts`). The command line carries only the fixed prelude
and the script follows on stdin ahead of its arguments, because the input script with its posting class
passed the 32767-character command line once encoded.

## Posted input, phase A (2026-11-28)

The person, on the abstraction: "attempt to send the same message the system would send if the
mouse/keyboard were actually doing the things we are attempting to emulate ... if this abstraction fails,
it may be necessary to be more ui framework specific. in that case though, we should be very cautious about
what we can guarantee". Then: best effort by default, guarantee "mostly wanted for things like testing";
no injection into running apps for now; the lock "is correctness, so we should endeavor to share the lock
with any other running application"; the idle wait a setting; a minimized window drawn off to the side for
its picture; a browser launched with occlusion off; a harness for what `open_app` starts, with "a stub for
phase b".

**Modifier state, without injection.** A window reads ctrl, alt and shift from its thread's key state
(`GetKeyState`), not from the message. A posted step that holds one now joins that thread's input
(`AttachThreadInput`), marks the keys down in the shared state (`SetKeyboardState`), posts the same
messages the keyboard would (alt without ctrl as `WM_SYSKEYDOWN` with the context bit), waits for the
window to take them (a sent `WM_NULL` per message, each answered on a later turn of its loop), and clears
only the bits it set. Measured: a WinForms text box saw `Control` held on ctrl+A, sent and posted; a
Chromium page took ctrl+A then X as select-all (`v=[X]`) and saw `shiftKey` on a shift-click, the window
covered, the foreground untouched. A window that does not answer, or will not share its key state (one
running as administrator), throws before anything is posted, so its step goes as real input and nothing
acts twice. What still needs the real ones: a key of Windows itself (win), `hold_key`, a drag from one
window to another (a drag inside one window is posted: down, ten moves with the button held, up).
The key state is the thread's, shared by all who send it input (2026-11-29): one call at a time holds
keys for a thread, by a named mutex `LocalJairaHeldKeys.<thread id>` every engine takes (waited for five
seconds, then the step goes as real input), and the window the person is in is used only once they have
left the keyboard alone for 0.7 s, else a key of theirs would arrive with ctrl down. Measured: two calls
posting ctrl+A to one WinForms window at once both landed, posted; with the turn held by another program
the step was not posted and went to real input; with the holder gone it posted again.
What a message and the thread's own state cannot carry — the real pointer (`GetCursorPos`,
`WindowFromPoint`, the "mouse left" message), `GetAsyncKeyState`, raw input — is phase B's.

**Modes.** `emulated`: `true`/`"best_effort"` (the default) posts everything it can; `"guarantee"` posts
only what `VERIFIED_POSTED` lists for the window's class — WinForms: `left_click`, `type`, `key`,
`key+mods`; Chromium and Electron: those and `left_click+mods`, each measured above — and sends the rest as
real input from the start, never after a posted try; `false` is the real input for every step.

**The real mouse and keyboard are shared.** Before its first real step a call takes `Local\JairaRealInput`,
a named mutex in the session's namespace that any program can take by that name (every JaiRA engine on the
machine does); a holder that dies leaves it abandoned, which the next one takes. Then it waits for no input
of anyone's (`GetLastInputInfo`) for `desktop.idleSeconds`, both within `desktop.waitSeconds`; when the
wait runs out, `desktop.whenBusy` refuses the step (default), proceeds past the person (never past the
lock), or posts it where it can be. While it holds them, a low-level hook watches input; its own carries a
mark in `dwExtraInfo` (the pointer is moved by marked absolute `SendInput`, not `SetCursorPos`), so input
without the mark is the person's or another program's, and with `desktop.stopWhenTouched` the call stops
there, letting go of every key and button it held. Measured: a held mutex refused the call after its wait;
a second program's `SendInput` stopped a `hold_key` and shift was up after. macOS: see below.
Settings → Runs → Desktop.

**A minimized window's picture.** `SetWindowPlacement` brings a window put wholly past the screens back
onto one, so moving it away does not hide it. Instead the window is made see-through and click-through
(`WS_EX_LAYERED` alpha 0, `WS_EX_TRANSPARENT`, its animation off), shown in place without activation
(`SW_SHOWNOACTIVATE`), drawn, minimized again (`SW_SHOWMINNOACTIVE`) and given its style back. Measured on
WinForms and Chromium: the screen at its place showed what was behind it, the picture was current (a page
changed while minimized showed the change), it was minimized after, and the foreground did not move. A
window that is layered already is refused (its own see-through would be lost).

**A covered Chromium window** cannot be made to draw unseen: moved off the screens it counts as occluded,
made see-through on top it counts itself hidden, and minimizing and restoring it — which does draw it —
activated it and left it on top of the person's work. So its picture is labelled: when no part of it can
be seen (by Chromium's own rule: off the screens or under shown, uncloaked, opaque windows above it) and
its program was not started with occlusion off, the answer says it may show what it last drew.

**The harness** (`system/harness.ts`). One long-lived helper per engine, a plain child of the engine. It
holds a Job Object with `KILL_ON_JOB_CLOSE` and no breakaway; libuv keeps the engine's children in a
kill-on-close job, so the engine ending, by quit or crash, ends the helper and with it every app it started
(measured: `taskkill /F` of the engine ended its app). On a quit `closeAppHarness` first posts `WM_CLOSE`
to their windows and waits three seconds. `open_app` launch and open go through it by default
(`harness`): the program is resolved as the shell would (a path, PATH, App Paths; a file or a link by its
association's command), started suspended, put in the job, and let run; between the two is where phase B's
hooks load (`HarnessHooks`, only `"none"`). A Chromium browser gets a profile of its own under
`<base>/system/browsers` (a second instance; a browser already running takes a new window into itself),
occlusion off, and `--remote-debugging-pipe` on descriptors 3 and 4 passed by the C runtime's inherited
handle block, only those two handles inherited; the helper relays its messages (`AppHarness.devtools`;
measured: `Browser.getVersion`, `Target.getTargets` saw the page). An Electron app gets occlusion off.
`harness: false` starts it through the shell; a new process still joins the job. What cannot be harnessed
says so and stays open after JaiRA quits: a Store app (Windows keeps it in a job of its own — Windows 11's
Notepad), and a program that ends at once having handed off to a copy already running.

## Posted input, phase A on macOS (2026-11-29)

The person, after phase A was committed: "finish the implementation". What Windows had and macOS did not:
the shared lock, the idle wait, the stop when touched, and the harness.

**The lock** is an exclusive BSD `flock` on `/tmp/JairaRealInput.lock` (`REAL_INPUT_LOCK_FILE`), taken by
opening the file with `O_EXLOCK | O_NONBLOCK` and asking again every 100 ms (`system/fileLock.ts`), so a
wait holds no libuv thread and sees an abort. Any program shares it by taking the same lock on the same
file; the kernel lets go when the descriptor closes, so a holder that dies leaves nothing behind. Every
macOS step is real input, so the whole call holds it (the engine-local turn-taking it replaces is gone).
Not taken within `desktop.waitSeconds`: refused, whatever `whenBusy` says.

**The idle wait and the stop** are in the input script. The quiet is
`CGEventSourceSecondsSinceLastEventType` (combined session state, any input event), waited for within what
the lock left of the wait; `whenBusy` `post` refuses as `refuse` does, saying so, since nothing is posted
on macOS. CoreGraphics gives a script no hook to watch input, and the events the agent posts count as
input there too, so between events the script compares: the pointer away from where its last event put it,
or an event newer than its own last one by more than 100 ms, is someone else's — the call stops, letting go
of the button or the keys it held. Measured only against a stand-in for CoreGraphics with a clock of its
own (`macInput.test.ts`): not yet on a Mac.

**The harness** (`system/macHarness.ts`). A Chromium browser (by bundle identifier) or an Electron app (its
`Contents/Resources/app.asar`) starts as the engine's own child from its bundle's executable, with the same
plan as on Windows (`chromiumPlan`: its own profile under `<base>/system/browsers`, occlusion off, the
DevTools pipe on descriptors 3 and 4, which Node gives a child directly; `DevtoolsPipe` relays it —
measured against Edge 158 on Windows through Node's own descriptors: `Browser.getVersion`,
`Target.getTargets`, `Browser.close`). Any other app starts through Launch Services (`open -a`), since a
second copy of a Mac app started by hand is not one it expects; it is JaiRA's when a process of its bundle
appears that was not there before, and stays the person's when the app was running already and only took
the request. On a quit each is asked as Command-Q asks (`NSRunningApplication.terminate`), and what is left
after three seconds is killed. macOS has no job that ends with its holder, so a watchdog — `/bin/sh`,
detached from the engine's process group, reading a pid a line from the engine's pipe — sends what is left
`TERM`, then `KILL`, when that pipe closes without the engine having stopped it first: the engine crashed or
was killed. No event says an app started through Launch Services ended, so every 30 s the harness forgets
those that have, and the watchdog never signals a pid reused since. Posting and the picture of a window
not on screen: below.

## Posted input, finished (2026-11-30)

The person: "finish the implementation", after the held-key turns were committed. What was left open:
putting back what the person had after real input, a use for the DevTools pipe, and macOS's posting and
the picture of a window it does not show.

**What the person had is put back.** A step that goes as the real mouse and keyboard in a posted mode
(`best_effort`, `guarantee`) is the call's own business, not the person's: when its real steps are done,
the pointer goes back where it was when the call took the mouse and keyboard, and the window the person had
in front comes forward again (`InputDone.restored`, `put_back_for_person` in the answer). Only when the
watch saw no input of anyone else's meanwhile (so only with `stopWhenTouched`); not when the window in
front is not one the call worked in (something new came up — a dialog, the Start menu — and the agent is
part-way through it), nor while it has a menu open (`GUI_INMENUMODE`, `GUI_POPUPMENUMODE`,
`GUI_SYSTEMMENUMODE`). With `emulated: false` nothing is put back: the agent drives the desktop as a person
would. Putting the person's window back means the agent's keys must not follow the foreground, so the engine
keeps, per conversation, the window the agent's last step went to and where its pointer was
(`InputOptions.keysTo`, `pointer`): the next call's keys go there, posted, and a step with no point is at
the agent's pointer, not the person's. macOS does the same with `CGWarpMouseCursorPosition` and the person's
app activated again.

Bringing a window forward no longer taps Alt. The tap reached the window in front and left it in its menu,
and the keys it was sent next were taken as the menu's (measured: a WinForms text box that got Alt from the
put-back took no typing after). A process that has just sent input may take the foreground at once; else a
press of an unassigned key (0x88) makes it the last input's sender. Measured: a test window brought
forward and the person's put back, the test window seeing no key.

Measured on this machine (WinForms, guarantee, a right-click the kind is not known to take posted): the
real right-click went to the test window, then the pointer was back to the pixel and the person's window in
front; the call named the window it worked in. A second run stopped at once: the person typed during it,
and their key had already landed in the test window the right-click had brought forward — what real input
costs, and why it stops when the person is seen.

**The page check** (`system/pageCheck.ts`): the DevTools pipe as the checker for `guarantee`, as proposed.
For a window of a browser JaiRA's harness started (`AppHarness.browsers`, by pid), the engine serves the
input script a check for that call over a named pipe only the call knows. Before a posted step it arms the
page: every showing tab whose viewport is the size of the window's page part (the shown
`Chrome_RenderWidgetHostHWND` child, which only marks where the page is — Chromium takes input at its top
window) gets a recorder, in a world of JaiRA's own the page cannot see, of the trusted mouse, wheel and key
events that reach its window. A pointer step outside the page part (the browser's own controls), or on a
frame of another document (iframe, embed), cannot be checked, and goes by `VERIFIED_POSTED` as before. After
the step the page is asked what it saw, for up to 0.8 s: the presses with their button and count, the key
with ctrl, shift and alt as held, a character, a wheel, the press and release of a drag.

A step the page did not take, or took in part, stops the call, saying so. It is not sent again as real
input, as first planned: what the page did not see, the browser's own controls may have taken (a bubble
drawn over the page, the address bar holding the focus), and sending it again could act twice. Measured
against Edge 158 started by the harness: a click, a click into a text box, typing and ctrl+A each confirmed
by the page (the text box held "hi", the page saw ctrl held on A); a click on an iframe posted by the table,
unconfirmed; best effort not checked; ctrl+L confirmed, then typing into the address bar it focused refused
as "the page did not take it", the page's text unchanged; the person's foreground never moved. A page's
own window listener that stops the event before JaiRA's (`stopImmediatePropagation` in an earlier capture
listener on the window) hides a step the page took: the call stops, wrongly but without acting twice.

Screenshots through DevTools were the pipe's other proposed use. They are not needed: a browser the harness
started draws while covered, and `PrintWindow` already takes it.

**macOS posts.** Each step goes to one app (`CGEventPostToPid`), marked as the events of the window under
them (the event's window fields, 91 and 92): the pointer stays, the app need not be in front, and the
modifiers ride on the event, so — unlike Windows — no key state is shared with anyone. Pointer steps go to
the window the last screenshot showed, else the window under the point; keys to the window the agent last
worked in, else the front app's. A held key and a drag from one window to another go as real input. Posted
steps need no lock: the script runs until the first real step, returns (`needsReal`), and the engine takes
the flock and runs it again from there. `guarantee` sends every step as real input on macOS, since nothing
is known to work posted there yet — but for a browser the harness started (below). Tested against the stand-in for CoreGraphics (`macInput.test.ts`): to
whom and as which window each event goes, the lock taken only for real steps, what is put back. Not run on
a Mac: whether an app that is not in front takes a posted click as a click (`acceptsFirstMouse`) and posted
keys without being key is exactly what a Mac must show.

**A macOS window not on screen.** CoreGraphics lists windows that are minimized, of a hidden app, or on
another Space alike, as not on screen; `list_windows` now lists them as `minimized` when they have a title
and a size a person would see. Their picture (`screencapture -l`) is what the window server kept, which is
what they last drew: labelled `kept` in the answer. They cannot be drawn unseen as on Windows — that would
take changing another app's window, which only the app or the Dock may. `open_app focus` brings a
minimized one back (System Events, `AXMinimized`, by its title). Not run on a Mac.

**The page check on macOS.** The person, asked what was left: "Yes, build it". The macOS harness holds
the same DevTools pipe (`MacAppHarness.browsers`), so `guarantee` checks a browser's steps there too.
JXA has no pipe to ask over, so the input script ends its run instead: before a step to such a browser it
returns `arm` (the step, its window's frame, the point on the screen, what is held, cmd as `meta`); the
engine arms the page and runs it again, which posts the step and returns `check`; the engine asks the page
and runs it from the next step (`driveMacInput`). What a run hands the next — whether the real mouse and
keyboard are taken, what the person had, the apps worked in — goes in `pass`, so a later run neither waits
for the person's quiet again nor forgets what to put back. No child window marks where the page is on macOS:
the tab is the showing one whose window frame (`screenX`, `screenY`, `outerWidth`, `outerHeight`, in
points) is the window's, within four points, and the point is on the page when it is below the browser's
controls (`outerHeight - innerHeight`, at the zoom `outerWidth / innerWidth`). A step the page cannot be
armed for goes as real input, as every macOS step in `guarantee` does; one the page did not take stops the
call, never sent again, and what the person had is put back first if real steps came before. Tested
against the stand-in for CoreGraphics through the engine's own loop (`macInput.test.ts`), and the frame
lookup against Edge 158 on Windows, which reports its frame the same way: a point on the page's button
armed the tab, one on the toolbar, on an iframe, or in another window's frame did not. A window with side
borders (Windows has 11 pixels a side) puts the point a little off; a Mac window has none. A page zoomed or
narrowed by a side panel is read at the wrong zoom; the point matters only for finding a frame of another
page there. Not run on a Mac.
