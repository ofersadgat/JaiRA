---
id: engineering/decisions/0036-sandbox
type: decision
status: accepted
updated: 2026-12-30
decides_for: [engineering/units/host-tools, engineering/units/tool-policy, engineering/contracts/settings-json, engineering/contracts/ipc-channels]
---

# 0036. A sandbox for the commands an agent runs, chosen in Settings, each limit switched by itself

## The person's words

The person, 2026-12-30:

> is there a way to properly sandbox an agent on windows? E.g. if it has script running permissions, but
> not permissions to access files in a certain directory, is it possible to let it run the script but
> stop the access?

> I think we should have a pluggable sandbox system which we can optionally swap between in the settings
> (including disabled). Then we can have the MXC implementation (and later potentially implement an srt
> implementation).

> Ideally, under MXC the llm should be able to do all the things it has permission to do through tools in
> a script. It should simply be prevented from doing the things it isnt allowed to do in the script. If
> this isnt possible, then mandating it go through tools should be a fallback.

> in the settings where you choose the sandbox provider, you should be able to turn on/off individual
> sandbox features/resource limitations.

## Context

JaiRA judges a command LINE. What a script does once it runs, no line says: `python gen.py` may open any
file the person can. [0032](0032-background-commands.md) says so of itself: "None of this is a sandbox."

Microsoft MXC (`@microsoft/mxc-sdk` 1.3.0) runs a command in a Windows container without elevation, and
takes the files, network and clipboard it may have as a request. Everything below was measured on Windows
26300.9974, not taken from its documentation.

## Decision

1. **A provider is an interface** (`SandboxProvider` in `mxc.ts`): `status()` says whether it can hold
   commands here and why not, `hold(command)` answers the argv and environment that run it held. `off` and
   `mxc` are the choices; `srt` would be a third.
2. **Off by default.** The setting is `sandbox.provider`, layered like any other, read when a command starts.
3. **Never without it.** A command that cannot be held is refused, and the agent told why: the sandbox is
   missing or cannot hold every limit on this Windows, the project's commands run in WSL or a container, the
   launcher failed, or the set could not be worked out.
4. **A script gets what its set ALLOWS, and no more** (`sandboxPolicyOf`). Nobody can be asked while a script
   runs, so `ask`, a function and `smart` are all no. The task's kept answers count. Where no set governs the
   line (a workflow's `run_command`), the set its line is judged by does.
5. **What the line itself was approved for is added, for that call**: the files and sites its own parts name.
6. **Five limits, each switched by itself**: reading files, changing files, websites, servers on this
   computer, the clipboard. One that is off leaves the others as they were.
7. **Three things hold whatever the set says and whatever is switched off**: `~/.jaira/system` (the keys) is
   never readable; `~/.jaira` and a project's `.jaira` are never writable, so a script cannot switch its own
   sandbox off; a repository's `hooks` and `config` are never writable, since git runs what they name.
8. **Some sites** go through a proxy of JaiRA's own on this machine, for that command alone; MXC keeps the
   command from going round it. An allowed name that leads to this machine is refused unless localhost is.
9. **What MXC always blocks** is said in Settings, since no limit switches it: controlling other programs,
   changing the registry, services, scheduled tasks. For those an agent uses JaiRA's tools, the fallback the
   person named.

## What it does not do

- It holds JaiRA's own `shell` and `run_command`. Claude's built-in shell, Codex and the person's own
  terminal are not held.
- **File NAMES outside what is allowed can be listed**, contents not. MXC grants listing by whole tree, and a
  program such as Node does not start without the folders above it. A folder the set names and keeps back is
  blocked, names included.
- A pattern (`**/.env`) is looked for when the command starts, in the project's folders, kept for 15 seconds,
  and not in `node_modules` or `.git`. A match made later, or elsewhere on a disk the set allows, is not
  kept back.
- A pattern keeps back every match, source files included: `**/*secrets.*` in `security/standard` keeps a
  script from `src/secrets.ts`, so a build that reads it fails until the set allows it.
- Localhost is all or nothing, a server the agent started itself included. Names always resolve, so DNS is a
  way out for a little data. A site is opened by its host, never by a path.
- PowerShell cannot read its own script rule in there, and would run none (`npm` is `npm.ps1`), so it is handed
  the person's: the same rule as outside.
- Writable implies readable. The folders on the `PATH` are readable. The environment is passed as before.
- A hard link already in an allowed folder reads what it leads to.
- Git Bash, and git's hooks, which run in it, crash inside MXC.

## Consequences

- `wxc-exec.exe` (13 MB, MIT) is shipped with JaiRA's Windows builds, out of the package, by
  `buildSandbox.mjs`; nothing else of the package is.
- Each command starts later by the time to work out its policy and start its container.

Tests: `sandbox` (shared, runtime, cli), `sandboxModel` (app), and `shots/sandbox.mts` in both windows. Those
that need MXC are skipped where Windows has none, so a machine without it does not check that a script is held.
