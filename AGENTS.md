# Working on JaiRA

For any model or agent that changes this repository. `CLAUDE.md` is this file.

## Every UI feature works in both windows

JaiRA has two desktop windows, and they are kept in sync, always:

- **Electron's** (`npm run app`): `packages/universal` drawn by react-native-web.
- **JaiRA for Windows** (`npm run app:native`): the same `packages/universal` drawn natively by react-native-windows.

The person, 2026-12-30: "the electron UI and the native UI should always be kept in sync. If a feature is
developed, it should work in both."

So a change to what the app draws or how it is pressed is done only when it has been **seen working in
both windows**. Passing tests and a clean typecheck do not show it: neither runs the native window. The
phone draws the same tree, and a feature has its narrow form too.

1. **One implementation.** The component is in `packages/universal`, its logic in
   `packages/app/src/renderer`. Never a feature behind `isWeb`, and never one window's own copy. Where a
   platform lacks something, the platform's layer is mended (`@mist-weaver-framework/ui`'s `.windows.ts`
   files, `packages/windows`), so the component asks for one thing everywhere. A fix that is not JaiRA's
   own goes in the library that owns it, when the library is ours (`mist-weaver-framework`), never in a
   copy here.
2. **`isWeb` means the DOM, not "desktop".** What a mouse and a keyboard do (hover, a tooltip, a
   right-click, a shortcut) is `isDesktop`, `hoverProps`, `useCanHover`, `onWindowKey`: `isWeb` leaves
   JaiRA for Windows out.
3. **Run it in both.** Electron with `packages/app/shots/driver.mts`, JaiRA for Windows with
   `packages/app/shots/nativeDriver.mts`: the same steps, pressed and typed, and the pictures of the two
   looked at side by side. `ask-several.mts` and `ask-several-native.mts` are a pair to copy. How, and what
   goes wrong natively that no browser shows: [docs/ui/building.md](docs/ui/building.md), "In JaiRA for
   Windows".
4. **Say what was not checked.** Where one window could not be run, the work is reported as not finished
   there, by name. "It should work natively, the code is shared" is not a check.

A difference found on the way is fixed in the same change, or told to the person. It is not left.

## Where to read

- [docs/ui/building.md](docs/ui/building.md): how to add or change something the app draws, and check it.
- [docs/engineering/standards.md](docs/engineering/standards.md): the rules a change is reviewed against.
- [docs/engineering/architecture.md](docs/engineering/architecture.md), [docs/index.md](docs/index.md):
  the parts, and every other document.
- [WORKFLOW.md](WORKFLOW.md): the phases a feature goes through.

What models exist, what they are called and what they cost is `@declarative-ai/llm`'s to say. No list of
them is written here.
