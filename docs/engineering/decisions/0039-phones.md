---
id: engineering/decisions/0039-phones
type: decision
status: accepted
updated: 2026-12-31
decides_for: [engineering/units/host-tools, engineering/contracts/host-tool-vocabulary]
---

# 0039. A phone shown and controlled, and reached by the same tools

## The person's words

The person, 2026-12-30 and 31, after asking how t3code shows a simulator:

> how can we add this to JaiRA?

> for permissions/tools, this shouldnt need new tools, it should simply use the existing tools but the
> resource path should indicate a remote machine.

> start with the addresses and then prototype the stream.

> Build the phone view

"Phone" here is a phone that is **shown**: a real one or an emulator. A phone that *runs* JaiRA is a paired
device ([0013](0013-machines.md)), and the two have nothing to do with each other.

## Decision

1. **The side panel has a Phones tab**, beside Terminals: the phones of this machine and of every paired one,
   and the one chosen, shown and used in place. Nothing opens it but the person.
2. **A phone has a name** made of its own (`Pixel 9` is `pixel-9`; two alike take the last
   four of their serials), and its address is `jaira-machine://<phone>.<machine>`, or `….localhost` for one
   here. The whole serial is shown only for a phone that says no name of its own.
3. **Agents get no new tools.** The System tools take that address as `machine`, and six act on a phone:
   `screenshot` (with `text`), `control_input`, `open_app`, `list_windows`, `list_programs`, `read_system`.
   The conversation's rules decide, as for any other machine ([0037](0037-tools-on-another-machine.md)); a rule
   may name one phone. Any other tool there is refused in words, before anyone is asked.
4. **The person's own hands are not asked about.** The tab is theirs, as the Terminals tab is. *Look only*
   shows the phone and sends it nothing, and it is the engine that holds to that, not the page.
5. **scrcpy's server does the work on the phone** (v4.0, Apache-2.0), and no other part of scrcpy is used. It
   ships in the built-in folder with its licence, unchanged; its SHA-256 is the one its project publishes, and
   a test holds it to that. It is put in `/data/local/tmp` when a phone is first shown, removes its file as it
   starts, and ends when JaiRA lets go, 20 s after the last look.
6. **Android's tools are the person's.** `adb` and `emulator` are found where `ANDROID_HOME`, the path or
   Android Studio has them; JaiRA installs none, and the tab says so where there are none.
7. **An emulator can be started and stopped** from the tab. A real phone is only ever let go of.

## How the picture travels

```text
phone ── adb ──> engine ── WebSocket on its own listener ──> canvas (WebCodecs)
       H.264      9 bytes of head + the picture           <── touches, keys, text (JSON)
```

`phone:watch` answers with a **grant**: an address of 128 random bits on the engine's listener, gone a minute
after its last use. The stream is not on the client's own connection, so a picture never waits behind the
window's work, nor the work behind a picture. A page that falls 4 MB behind is sent nothing more until a
picture that stands on its own. A place is a fraction of the screen, so a page need not know the phone's size.

A paired machine's phone is granted **there**, and this machine's engine passes the stream on: the page talks to
one engine, and that machine decides what may be done.

The page is one component (`phoneScreen.tsx`): inline in Electron's window, an island in JaiRA for Windows. Only
the `phone` island's page may open a socket, and Electron's page only one to `127.0.0.1`.

## What it does not do

- **iPhones.** A simulator needs a Mac and Apple's own tools, and there was none to try it on.
- **Files and the shell on a phone.** `read_file` and `shell` are refused there; an agent with `adb` in its
  shell has its own way, by that command's rules.
- **Sound**, and **composed input** (an IME's): a pasted text and an accented letter do go across.
- **A browser over plain `http`** from another device has no video decoder, and the page says so. The windows
  and an `https` address have one.
- The agent's hands leave no mark on the picture: it is seen by what changes.

Tests: `phones`, `machineAddress` (shared), `phone` (runtime), `phoneHub` (app, two paired engines), and
`shots/phones.mts`: an Android 16 emulator in both windows, the same one through a second engine on this
computer, and a real agent. A phone on a cable, and two real computers, have not been tried.
