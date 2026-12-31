---
id: engineering/decisions/0037-tools-on-another-machine
type: decision
status: accepted
updated: 2026-12-30
decides_for: [engineering/units/host-tools, engineering/units/tool-policy, engineering/contracts/host-tool-vocabulary]
---

# 0037. The same tools, pointed at another machine by an address

## The person's words

The person, 2026-12-30:

> I think that we may want to use this to allow remote access to other things too (e.g. a remote browser,
> an app running remotely, etc), also, for permissions/tools, this shouldnt need new tools, it should
> simply use the existing tools but the resource path should indicate a remote machine.

> it depends on the path provided. you should be able to differentiate between a url (i.e. schema://path),
> windows path, and unix path. If the path is a url, that addresses the machine that the URL points to.

> "screenshot: allow" means everywhere, but we should be able to use paths as previously mentioned if we
> want to specify a specific machine

> System, files, and shell. The sandbox rules on the remote machine are whatever that machines settings are.

> if we're already using jaira-machine:// should we use that here too? for the gaps, we can add an option to
> the screenshot tool to ask for text.

Asked who decides a call that acts elsewhere, the person chose: the conversation's rules, asked where the
person is.

## Decision

1. **An address is `jaira-machine://<machine>/<path>`** (`machineAddress.ts`), the scheme a workspace's key on
   another machine already had. The machine is its name in Settings → Machines or its id; `localhost` is this
   one. `~` and `$PROJECT` after it are that machine's. A path is told from an address by shape: a scheme has
   two letters or more, so `C:/x` is a path, and `\\nas\share` is a share.
2. **No new tools.** A file tool takes the address as its `path`, `shell` as its `cwd`, a System tool as
   `machine` (a bare name will do). An address nowhere else in a call is only text.
3. **The conversation decides.** The call is judged where the conversation is, by its set, before anything is
   sent; the person is asked there. A shell line is read in the other machine's language, and nothing of this
   machine's files, packages or shell is looked at for it.
4. **A rule that names no machine is about every machine.** A path written from the top of a disk is the
   exception: `C:/work` and `/home/me` are this machine's. `~`, `$PROJECT` and a bare path are that folder on
   whichever machine is acted on. Where the project is not known there, a rule about it matches nothing.
5. **A rule may name one**: `"screenshot": { "jaira-machine://localhost": "allow" }`. It ranks as its path
   does, and above the same path without a machine. **What is said of a machine is never loosened by a rule
   that names none**: `jaira-machine://mac: deny` holds under `**/*.md: allow`.
6. **An answer about another machine is kept for that machine**, by its id, so a rename leaves it standing. The
   card says its name.
7. **It runs there by that machine's settings**: its sandbox, its limits on the real mouse and keyboard, its
   band while an agent drives, with its Stop. Its sandbox knows none of the asker's rules, so a script may
   write in the command's folder alone; and what it would ask about ([0036](0036-sandbox.md), 10) it refuses,
   as nobody there can be asked.
8. **Two things that machine holds whatever it is sent**, as the sandbox does ([0036](0036-sandbox.md)):
   `~/.jaira/system` is not read, and no `.jaira` folder is written.
9. **What cannot be carried out is refused in words, and nobody is asked**: a machine not paired, offline, or
   running an older JaiRA; two with one name; another scheme; a phone, for any tool but the ones that act on one
   ([0039](0039-phones.md)); a command to keep running; `$PROJECT`
   where that machine has no one copy of this project open. It is never tried here instead: that path is some
   other file on this machine. The machine that is sent a call takes whole paths alone: any other would be read
   from wherever its engine was started.
10. **An executor with a scope floor stays here.** The floor lists folders on this machine and refuses what it
    does not name.
11. **An agent's own tools reach this machine alone** (Claude's `Read`, `Bash`). Handed an address they are
    refused, and told which of JaiRA's tools can.
12. **A script can name a machine too**: `jaira-tool read_file path=jaira-machine://mac/~/a.txt` goes through
    the same gate, and is carried the same way.
13. **`shell` on this machine stays in the workspace**, by its address as by a full path.
14. **`screenshot` takes `text: true`**: the words and controls on the screen, each with the x and y to click it
    at, instead of a picture. What a password box holds is never told.

## How a call crosses

Over the link two paired machines have ([0013](0013-machines.md)): `fleet:tool` runs one call and answers,
`fleet:toolStop` ends one, `fleet:folders` says where `~` is. A machine that goes offline has the calls it
asked for stopped. A list (`list_windows`) is filtered by the asker's line on the machine that reads it, since
only it knows whose each row is; a row the line asks about is left out, as nobody there can be asked.

Pairing already lets a machine do on another whatever its window can, so this widens no trust between them.

A device on a machine, `jaira-machine://pixel-9.mac`, was an address with nothing behind it until 2026-12-31:
[0039](0039-phones.md).

## What it does not do

- **`run_in_background`**, and watching a command's output as it runs: the answer comes at the end.
- **The desktop's facts.** What is on the other machine's screen is not known when the call is judged, so a
  rule about one program there asks for a picture of the whole screen as the strictest of them all.
- `text: true` reads Windows alone.
- The board and the set editor show an address as written, with the id an answer was kept by.

Tests: `machineAddress` (shared), `machineTools` and `sandbox` (runtime), `toolMachines` (app, two paired engines),
and `shots/machine-tools.mts`: a real agent, two engines on one computer, the card in both windows. Two real
computers have not been tried.
