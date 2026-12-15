---
id: ui/surfaces/inbox-strip
type: ui-surface
status: shipped
updated: 2026-12-14
kind: notification
realizes: [ux/patterns/waiting-requests-gathered, ux/patterns/ordered-by-urgency-then-recency, ux/patterns/park-and-ask]
serves: [product/everything-waiting-on-you-together, product/decisions-stay-yours, product/agents-ask-instead-of-guessing, product/risky-actions-wait-for-approval, product/all-projects-in-one-place]
components: [ui/components/status-pill]
mockups: [ui/assets/inbox-strip/empty.html, ui/assets/inbox-strip/success.html, ui/assets/inbox-strip/partial.html, ui/assets/inbox-strip/error.html, ui/assets/inbox-strip/explore-status-bar.html, ui/assets/inbox-strip/explore-status-bar-2.html]
siblings: [ui/surfaces/app-window, ui/surfaces/error-notice, ui/surfaces/gate-modal, ui/surfaces/task-context]
---

# Activity bar (was the inbox strip)

One line across the foot of the window to the right of the sidebar, under whichever room is open, always there: what waits on the person, what is running, and, pressed, the history under it. It is the framework's `ActivityBar` (`@mist-weaver-framework/threads-ui`, shared with Inklings) over JaiRA's run rows (`activityRowsModel.ts`, drawn by `ActivityStrip.tsx`). It replaced the project lanes of 2026-11-24 (2026-12-14): the person asked for one activity bar that opens like an accordion, with the history under it. The lanes' hued left edge went with them.

## Closed, it is one line

- **Waiting.** `Waiting on you`, a `⏸ {n}` count on the warn ground, and the oldest request as a pill: what it asks, then the chat or task it is under; `+{n}` for the rest. A move's question is not one.
- **Running.** `Running`, and the oldest run as a pill with its spinner; `+{n}` for the rest.
- **Neither.** `Nothing waits on you, and nothing runs`.
- **The notice.** The newest unread event notice at the right end, outside what pressing the bar does: 🔔, the project's chip, its text, its meta, `+{n}`, and ×, in at most 40% of the bar. Choosing it opens the events task at the firing and reads it; × reads it.
- **Ground.** `--panel` with a 1px `--line` on top; `--panel-2` while open or pointed at.

## Pressed, the history opens under it

The window above gets shorter (the history scrolls past 40% of the window's height). Pressing the bar again closes it.

| Group | Rows | Button |
| --- | --- | --- |
| Waiting on you | every question, command approval and gate, oldest first | Open |
| Running | every task or conversation whose run is going and that asks nothing | Stop (cancels the task) |
| Today, Yesterday | what ended — finished, failed, stopped, interrupted — newest first, with the day's count | |
| Older | the days before, under their own fold | |

- A row is its time, how it stands (a round mark), its title, and its place: the project, then the top-level chat or task and those between, down to the one that asks (`topodiff › Lesson: investigate first`). A waiting row is titled by the TOP-LEVEL chat or task its request rolls up to (`parentTaskOf`), as the lanes filed them; the person, 2026-11-24: "the message itself belongs to a nested task, but presented at top level, so you have no idea what top level thing its talking about".
- Choosing a row, or its Open, goes where it belongs: a conversation in Chat, a task in Tasks with its conversation beside it, the task that parked a request selected (`openAttention`).
- The events task (always listening) and the engine's processes are not runs a person started and are left out. The history holds the newest 200 that ended.

## States

| State | Surface shows |
| --- | --- |
| empty | `Nothing waits on you, and nothing runs`; opened, a sentence that the tasks and conversations started show here. |
| loading | Cannot occur: rows come from what the window already holds. |
| success | The bar's line, and the history while open. An answered request leaves Waiting; a run that ends moves to its day. |
| error | A request whose task is not known is titled by its task id or what it asks, and has no Open. |

## Words and sizes

The bar's look is the framework's (`ActivityBar.tsx`, `threads-ui`), in JaiRA's tokens through `usePanelColors`. No row has a coloured edge.
