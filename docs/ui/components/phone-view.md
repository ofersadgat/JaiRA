---
id: ui/components/phone-view
type: ui-component
status: shipped
updated: 2026-12-31
realizes: [ux/patterns/say-what-it-is-doing-and-for-how-long, ux/patterns/context-beside-what-you-stand-on]
serves: [product/watch-agents-work-live, product/steer-agents-mid-task]
surfaces: [ui/surfaces/context-panel, ui/surfaces/app-window]
reuses: [ui/components/icon]
implemented_by: [packages/universal/src/components/phone/PhonesTab.tsx, packages/app/src/renderer/phoneScreen.tsx, packages/app/src/renderer/phoneStore.ts, packages/client/island/phone.tsx]
verified_by: [packages/app/test/phoneHub.test.ts, packages/app/shots/phones.mts]
mockups: []
siblings: [ui/components/terminal-card]
---

# Phone view

A phone, or an emulator, in the side panel's Phones tab ([decision 0039](../../engineering/decisions/0039-phones.md)).

**The list.** A row per phone: its name over what it is (`Emulator · Android 16`). One that is ready is a button.
One that is not says why in the same place ("allow USB debugging on its screen"), and an emulator that is not
running has `Start`. A caption names each machine once there are two. With no phone, the row's place says what is
missing.

**Shown.** Back, the name, `Look only`, and `Stop` for an emulator; the screen, as tall as the panel leaves it at
the phone's own shape; Back, Home, Recent apps and Power under it; and the address an agent uses, which can be
copied. While it connects, a line says so. When it ends, the line says why and offers `Try again`.

**The screen takes the pointer and the keyboard.** A press is a finger, the wheel scrolls, and what is typed goes to
the phone and to no shortcut of the window's. **Tab leaves it**: a person at the keyboard is never held there.

**Do not** open the tab because an agent used a phone, or show a phone that was not chosen.
