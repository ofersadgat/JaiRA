---
id: ui/surfaces/chat-view
type: ui-surface
status: shipped
updated: 2026-12-31
kind: screen
realizes: [ux/patterns/unattended-run-never-waits-silently, ux/patterns/stream-then-settle, ux/patterns/follow-the-live-edge, ux/patterns/say-what-it-is-doing-and-for-how-long, ux/patterns/show-the-request-not-the-outcome, ux/patterns/arm-the-cut-then-confirm, ux/patterns/second-deliberate-step-for-irreversible, ux/patterns/choose-a-side-where-it-divided]
serves: [product/nothing-stalls-in-silence, product/chat-with-agents, product/steer-agents-mid-task, product/watch-agents-work-live, product/rewind-to-where-it-went-wrong, product/try-another-direction, product/read-what-work-produced]
components: [ui/components/transcript, ui/components/message, ui/components/work-row, ui/components/produced-artifacts, ui/components/fork-mark, ui/components/composer, ui/components/environment-bar, ui/components/placement-summary, ui/components/machine-icon, ui/components/composer-setting-chip, ui/components/model-cascade, ui/components/value-view, ui/components/splitter, ui/components/context-menu]
mockups: [ui/assets/chat-view/empty.html, ui/assets/chat-view/thread.html, ui/assets/chat-view/producing.html, ui/assets/chat-view/armed.html, ui/assets/chat-view/divided.html, ui/assets/chat-view/error.html, ui/assets/chat-view/controlling.html, ui/assets/chat-view/where.html, ui/assets/chat-view/where-list.html, ui/assets/chat-view/placing.html, ui/assets/chat-view/queued.html, ui/assets/chat-view/starting.html, ui/assets/chat-view/placed.html]
siblings: [ui/surfaces/conversation-list, ui/surfaces/sidebar, ui/surfaces/context-panel, ui/surfaces/tasks-view, ui/surfaces/run-conversation, ui/surfaces/inbox-strip]
---

# Chat view

The Chat room: one conversation read as a single transcript on a white sheet with the composer under it, or, when none is open, a centred box asking what to do. It fills the window right of the sidebar, whose Chat row lists the conversations, and takes the place of the other rooms. It has no panel beside it until a value is pinned.

## A conversation may be steering work, and the list says which one is

The Chat view starts **`session`** ([decision 0005](../../engineering/decisions/0005-connect.md) §3, [decision 0029](../../engineering/decisions/0029-workflows-that-learn-from-corrections.md) §2): a conversation — a program looping over the person's messages — that may work in the project, start a workflow, or only talk. What it starts becomes its children and nothing about the conversation changes. A dynamic workflow, made when a person MOVES a task somewhere no workflow relates it to, holds no conversation since 2026-11-19 (decision 0005, amended): it is a task on the board, not a row here.

- **The row of a conversation that controls work** carries a count after its title — `3 tasks` — in the provenance face. A count and not the titles: what each task is doing is the conversation's to say, and it says it.
- **The composer's chips read the conversation's own permission set.** A session shows the project's tools and the workflow tools.

## The conversation reads first and the box to answer it sits under it

- **Title bar.** The open conversation's title, or `New conversation`, in the app face at the app base in `--dim`. It is a name, not an address, and has no crumbs. Beside it a chip says where the conversation runs: the [machine-icon](../components/machine-icon.md) and `machine / workspace`, dashed and reading `automatic` while nothing is decided.
- **Produced.** When the conversation has produced files, a [produced-artifacts](../components/produced-artifacts.md) strip above the scroller reading `Produced` and a count, which never scrolls away.
- **Thread.** A scroller on `--bg` holding a floating day chip and the [transcript](../components/transcript.md) on a `--panel` sheet at most 900px wide and centred: [message](../components/message.md)s, [work-row](../components/work-row.md)s and the gaps between turns.
- **Live status.** While a turn is in flight: a pulse, the verb in `--accent` at weight 600, what it works on in mono, and the time or size so far, with the tokens while it thinks. A wait to ask the model again is `Retrying` in `--warn` with a pause mark, `{n} of {m}, next try in {t}`. Where it stands is `appearance.conversation.liveStatus`: a pill over the thread's end, first in the row the waits' pills stand in (the default), or the composer's first line. Neither stands between the thread and the foot, so the foot's 18px fade falls on the thread alone.
- **Foot.** Under a `--line` rule: the armed banner, then a red error line when a send failed, then the [composer](../components/composer.md) with its [composer-setting-chip](../components/composer-setting-chip.md)s and the [model-cascade](../components/model-cascade.md) behind the model chip, and tucked under it the [environment-bar](../components/environment-bar.md) stating the machine, the workspace and its checkout.
- **Placement.** In a project with more than one workspace, the [placement-summary](../components/placement-summary.md) stands at the top of the sheet, above the first message: how the conversation was placed and started.
- **Pinned value.** Choosing `Open in context panel` on any value adds a divider and a second column 420px wide holding that value, drawn by [context-panel](context-panel.md). Closing it returns the room to one column.

## The room offers a start, then shows the thread in whatever state its latest turn is in

| State | Surface shows | Mockup |
| --- | --- | --- |
| empty | No conversation open: `What are we doing?` at 1.6 times the app base, the sentence `This conversation works in the open project — it asks before it runs or changes anything.`, and the composer reading `Ask for a change, or a question about the code…` with chips showing what the first message will run under. With no project open the sentence is `No project is open, so this runs in JaiRA's own root. Open one to talk about your code.` and `@` offers no files. | [empty.html](../assets/chat-view/empty.html) |
| choosing where | In a project with more than one workspace the sentence reads `This conversation runs {choice} — it asks before it runs or changes anything.`, the choice in `--accent` over a dashed line with a chevron: `in the first workspace with room`, `on {machine}, in its first workspace with room`, or `in {workspace} on {machine}`. The sentence, the title's chip and the bar under the composer state the same choice, and each opens the same list. | [where.html](../assets/chat-view/where.html), [where-list.html](../assets/chat-view/where-list.html) |
| placing | The first message has been given and its workspaces are being asked for room: the summary's `Placing` phase in progress, the message under it dashed and faded, the composer greyed with `Finding somewhere for this conversation to run…`, the chip reading `automatic · choosing`. | [placing.html](../assets/chat-view/placing.html) |
| waiting | Nothing it may run on has room: `Placing` in the waiting tone, counting every workspace asked and every wait; the message amber with `queued · {time}`, `Edit` and `Delete`; the composer greyed with `This conversation starts when a workspace has room.`, its chips still changing what the first message runs under; the chip and the bar saying what it waits for, and both still opening the list. A conversation sent to a machine or a workspace waits for that one. | [queued.html](../assets/chat-view/queued.html) |
| starting | A workspace took it: `Placed` rolled up, `Starting` in progress, the message sent, the bar naming the workspace and its branch. When the workspace that took it is not the one it was asked for in, the room follows it there. | [starting.html](../assets/chat-view/starting.html), [placed.html](../assets/chat-view/placed.html) |
| loading | The first message stands as a bubble while the conversation is created and read. With nothing yet on the page the sheet reads `Working…` while the conversation runs and `This conversation has not said anything yet.` otherwise. A failed re-read never blanks a thread that was already showing. | [producing.html](../assets/chat-view/producing.html) |
| thread | The settled conversation and the composer reading `Reply…`. | [thread.html](../assets/chat-view/thread.html) |
| producing | The answer arrives as plain text and settles into a message. The status line reads `Thinking`, `Answering`, `Writing`, `Running` or `Working`, says who it waits on when it is not the model — `Checking with auto` with the star while a permission function decides whether a call may run, and `Waiting for you` in the waiting amber with the pause mark while the person is asked, both naming the call they are about (`to approve · Fetch page · {url}`) — and has `Jump to live ↓` at its far end once the reader has scrolled away. The composer offers a stop button beside send — red, with a square — and says whether a message sent now `joins this turn` or `waits for this turn`. | [producing.html](../assets/chat-view/producing.html) |
| armed | Editing, forking or rewinding from a message puts a banner above the box: an `--accent` wash for `Replacing “{first line}” — everything after it is left behind.` with the old text in the box and `Say this instead…`, or for `Forking {before or after} “{first line}” — your next message starts a new conversation from there. This one is not changed.` with an empty box and `Start the new conversation with…`; a `--bad` wash for `Rewind to before “{first line}” — the messages after it are deleted. This cannot be undone.` with `Cancel` and a filled `Rewind`. A rewind fades every message from the cut under `{n} messages below this line will be deleted`. | [armed.html](../assets/chat-view/armed.html) |
| divided | A forked conversation carries a torn seam reading `forked from: {parent title}, {label}` between what it inherited and its own turns; a deleted parent reads `a task since deleted`. A replaced message divides the thread at a seam reading `fork: {n} of {m} — {label}`, whose menu lists the sides; the side not taken shows no edit verbs and no live tail. Only the newest replacement is drawn, and it takes the place of the origin seam. | [divided.html](../assets/chat-view/divided.html) |
| error | A send or a start that failed puts its message on a `--bad` wash above the composer. A conversation that can no longer be continued greys the composer with `This conversation cannot be continued.`. | [error.html](../assets/chat-view/error.html) |

The first line quoted in a banner is cut at 60 characters. Rewinding to a reply rather than a sent message drops the word `before` and leaves two spaces in its place.

## A program's other calls are drawn among its messages, and a message sent mid-reply is queued

A conversation is a program ([decision 0033](../../engineering/decisions/0033-one-view-of-a-run.md)): besides its replies it reads the conversation,
checks for a correction, starts a lesson. Those calls are drawn where they happened, each by the renderer
its function and role find (`callRenderers.ts`, `programCalls.ts`): a call the script marks an aside
(`renderUI`) folds into the work summary under the reply, a started run is its child-run row, and a call
whose role is hidden is not drawn. The person's message is drawn once, by the thread.

- **Queued.** A message sent while a reply is being written is shown at once under the thread as a queued
  bubble ("queued · 12 s") with Edit and Delete, and **Send now** while the reply can take a message; the
  program's next wait takes the oldest. Queued messages outlive a restart.
- **Interrupt.** Stop asks which call when the program has several going ("Interrupt which?", a button
  each by its title, and "All of them"). The queued message that goes next carries **Interrupt** while
  anything it waits for runs: it stops that, and the program takes the message (2026-12-29; it was a
  button over the box, about what the box held). A running program call's row carries its own
  **Interrupt**.
- **Sending empties the box.** In JaiRA for Windows the box empties itself on Enter and hands over its own
  words, so nothing typed while the window is busy brings a sent message back, or is left out of one.
- **The box's note** says a message now is queued: "queued for after this turn", or "queued · can join
  this turn" where Send now would join it.

## Zoom draws the whole conversation larger or smaller

Everything in the conversation grows together: text, boxes, gaps, pictures, the composer and the bar under it.
It is not a text size, which is Settings' and is every window's. What is around the conversation keeps its size
— the title bar, the sidebar, the side panel, and what floats: menus, cards and tips.

- **The pane's ⋯ menu** has a `Zoom` row: `−`, the size as a percentage, `+`. The menu stays open while it is
  pressed, and a press on the percentage returns to 100%.
- **Ctrl with `+`, `−` or `0`** (⌘ on a Mac) steps the conversation last used, and **Ctrl with the wheel** the one
  under the pointer. A pill over the composer then reads `Zoom {n}%` with `−`, `+` and `Reset`, and goes by itself. The
  menu shows no pill: it says the size already.
- **The steps** are 80, 90, 100, 110, 125, 150, 175 and 200%.
- **It is the conversation's own**, kept on this device across a restart; a new one starts at 100%. A run's
  conversation in the side panel, and a subagent's, zoom the same way.
- **The place is kept.** At the live edge it stays there; anywhere else the line being read stays where it was.
- **Not on a phone**, and not in the native Mac app, whose React Native has no such patch.

## The list in the sidebar opens a conversation and the conversation marks itself read

- The sidebar's `Chat` row inside a project, or `All conversations` at the root, opens the room with the [conversation-list](conversation-list.md) under the row. Its `+` opens the start box; at the root the start box works in JaiRA's own root.
- Choosing a row opens that conversation. Reading marks it read, and it marks itself read again each time it moves while open.
- Sending the first message creates the conversation, selects it and starts it, on the machine or in the workspace chosen, or wherever has room first.
- `Edit` on a waiting message returns to the start box with the message, where it was sent and what it was to run under; `Delete` removes the waiting conversation.
- Forking from a message opens the new conversation once its first message is sent. The origin chip opens the conversation it came from.
- The room hosts no questions, approvals or gates. A question from a chat waits on the [inbox-strip](inbox-strip.md), which leads to the Tasks room.
- Leaving for another room, opening another conversation or deleting this one from its row's menu leaves the room.

## The thread follows its newest line and forgets an unsent message

- **Resize.** The sheet and the composer keep a 900px measure, centred, and narrow with the window. The pinned column's divider sets it between 280 and 1200px, a double-click restores 420px, and the width survives a restart.
- **Live edge.** While the reader is at the bottom, arriving text keeps the view there. Opening another conversation starts at its end, and sending pins the view to the end again.
- **Theme.** Sheet, bubbles, washes and seams are tokens with a light and a dark value.
- **Focus.** Nothing takes focus on arrival, the composer's box included.
- **Pictures.** One that was made or sent is drawn in its message, no taller than 420 (in the person's bubble, 280 wide), and sized as any picture is; under one that was made: its name, what made it, and its cost or `cost unknown`. A file that is gone is said to be. Attached, a picture is a chip with itself in small. A name that starts from a picture (`@image_edit`) shows the chat's last one as attached, and × takes it out; with none, the line over the chips says to attach it and nothing can be sent. An @ lists `Pictures in this chat`, and naming one sends it again.
- **Unsaved work.** The unsent message, its attachments and an armed banner belong to the open conversation and are lost on opening another or leaving the room, with no warning. What its chips are set to is the conversation's, kept on it, and comes back when it is opened again. Where the next conversation is to run is kept until that conversation is started.
- **Waiting.** A waiting conversation keeps its message, where it was sent and what it runs under across a restart, and starts as it was asked to when room opens.
