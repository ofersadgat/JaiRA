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

The person, 2026-12-30, of what the first version left: "do all of them".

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
4. **A script gets what its set ALLOWS, and no more** (`sandboxPolicyOf`). `ask` and a function are no until
   answered (10). `smart` is a yes inside the workspace alone (the project, the worktree, the agent's own
   folder), and only for a line that was itself put to JaiRA's judge or the person: under `auto`, which judges
   everything, a script could otherwise not open its own project. The task's kept answers count. Where no set
   governs the line (a workflow's `run_command`), the set its line is judged by does.
5. **What the line itself was approved for is added, for that call**: the files and sites its own parts name.
6. **Five limits, each switched by itself**: reading files, changing files, websites, servers on this
   computer, the clipboard. One that is off leaves the others as they were.
7. **Three things hold whatever the set says and whatever is switched off**: `~/.jaira/system` (the keys) is
   never readable; `~/.jaira` and a project's `.jaira` are never writable, so a script cannot switch its own
   sandbox off; a repository's `hooks` (where `core.hooksPath` puts them too) and `config`, and the files an
   agent takes commands from (`.claude/settings.json`, `.claude/settings.local.json`, `.mcp.json`,
   `.codex/config.toml`, `.codex/hooks.json`), are never writable: what they name runs outside the sandbox.
8. **Some sites** go through a proxy of JaiRA's own on this machine, for that command alone; MXC keeps the
   command from going round it. An allowed name that leads to this machine is refused unless localhost is.
9. **What MXC always blocks** is said in Settings, since no limit switches it: controlling other programs,
   changing the registry, services, scheduled tasks. For those there are JaiRA's tools, the fallback the
   person named, and a script can call them (11).
10. **What the set asks about is asked** (`sandbox.ts`), through the gate the call was decided at. A site: the
   script's connection waits at the proxy, and the command's time limit stands still. A file: a script cannot
   wait at one, so once the command has FAILED, the files its output names are asked about, and it is run
   again from the start with those allowed, three times at most. The question says that it will run again. Never
   for what the set denies or (7) holds, and never for a background command's files.
11. **A script can ask for JaiRA's tools**: `jaira-tool stop_process pid=4242` (`sandboxTools.ts`). The request
   goes through a folder made for that one command, the answers in a part of it the script cannot write; the
   tool runs outside, as the agent's own call would: same gate, same set, same questions. Not `shell`. A folder
   and not a connection, so that it opens none of the limits. The agent is told of it when it is refused.
12. **An agent has no other shell while the sandbox is on** (`agentHold.ts`), whatever its set says and with no
   set. Claude's Bash, PowerShell and Monitor are denied and JaiRA's `shell` handed over. Codex is run with
   `--ignore-user-config` and its own shell, apps, plugins, browser, computer use and hooks off, since with
   the shell alone off it still read a file through a server of the person's `config.toml`; so that file (its
   default model, its servers) is not read. A generic agent whose tools cannot be switched off is refused.

## What it does not do

- It holds JaiRA's own `shell` and `run_command`, not the person's own terminal.
- **MCP servers are not held.** A server is a program the person added, and an agent's set is no measure of what it
  needs to start (`npx` its cache and the npm registry, then its own service). Each of its tools is judged by the
  set. The services connected to the person's Claude account, which Claude offers in JaiRA too, run elsewhere.
- **WSL, containers, Linux and Mac have no provider**, and commands in the first two are refused. `srt`
  (`@anthropic-ai/sandbox-runtime` 0.0.84, Apache-2.0) would hold Linux, WSL 2 and Mac. It was not written because
  nothing here could run it (this machine's WSL is version 1), and a limit nobody has seen hold is not one.
- **File NAMES outside what is allowed can be listed**, contents not. MXC grants listing by whole tree, and a
  program such as Node does not start without the folders above it. A folder the set names and keeps back is
  blocked, names included.
- A pattern is looked for when the command starts, in the project's folders, kept for 15 seconds, and not in
  `node_modules` or `.git`. A whole name (`**/.env`) is also kept from being made where a project or a package
  of it starts. A match of a pattern with a wildcard (`**/*.pem`) made later, or any match elsewhere on a disk
  the set allows, is not kept back.
- The shipped patterns about files of values (`**/*secrets.*`, `**/*secret.*`, `**/*credentials*`), where they
  ask, do not keep a script from source code of such a name (`src/secrets.ts`). The tools still ask.
- A file a command was stopped at is found in what the command printed. One that prints nothing, or a path
  relative to a folder it changed to, is not asked about.
- Localhost is all or nothing, a server the agent started itself included. Names always resolve, so DNS is a
  way out for a little data. A site is opened by its host, never by a path.
- PowerShell cannot read its own script rule in there, and would run none (`npm` is `npm.ps1`), so it is handed
  the person's: the same rule as outside.
- Writable implies readable. The folders on the `PATH` are readable. The environment is passed as before.
- A hard link already in an allowed folder reads what it leads to.
- Git Bash and every program of its runtime (`sh`, `cat`) end with 0xC0000142 inside MXC, whatever is granted.
  Git runs its hooks in it, so a commit with a `pre-commit` hook fails, with no message: the agent is told why,
  and not to pass `--no-verify`. It is that runtime's to fix; others' sandboxes meet it too.

## Consequences

- `wxc-exec.exe` (13 MB, MIT) is shipped with JaiRA's Windows builds, out of the package, by
  `buildSandbox.mjs`; nothing else of the package is.
- Each command starts later by the time to work out its policy and start its container.

Tests: `sandbox` (shared, runtime, cli), `agentHold` (runtime), `sandboxModel` (app), and `shots/sandbox.mts` in both windows. Those
that need MXC are skipped where Windows has none, so a machine without it does not check that a script is held.
