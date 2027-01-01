---
id: ui/components/command-approval
type: ui-component
status: shipped
updated: 2026-12-30
realizes: [ux/patterns/park-and-ask, ux/patterns/consent-to-exactly-what-was-shown]
serves: [product/risky-actions-wait-for-approval, product/agents-act-only-where-allowed]
surfaces: [ui/surfaces/run-conversation, ui/surfaces/task-context, ui/surfaces/gate-modal, ui/surfaces/components-view]
reuses: [ui/components/icon]
implemented_by: [packages/universal/src/components/floats/ApprovalSurface.tsx, packages/universal/src/components/floats/DescribeCommand.tsx, packages/universal/src/components/floats/Dialogs.tsx, packages/app/src/renderer/approvalModel.ts, packages/app/src/renderer/describeModel.ts, packages/shared/src/permissionAnswers.ts]
verified_by: [packages/app/test/approvalModel.test.ts, packages/app/test/describeModel.test.ts, packages/app/shots/describe-command.mts, packages/app/test/approvalPermissionSet.test.ts, packages/app/test/approvals.test.ts, packages/runtime/test/permissionAnswers.test.ts, packages/app/shots/approval-card.mts, packages/runtime/test/hostCalls.test.ts, packages/cli/test/commandApproval.test.ts, packages/app/shots/parityWorld.mts#gallery-approval, packages/app/shots/parityWorld.mts#gallery-approval-function, packages/app/shots/parityWorld.mts#gallery-approval-menu, packages/client/src/specimens/floatSpecimens.tsx#approval-dialog, packages/client/src/specimens/floatSpecimens.tsx#gallery-approval-layers, packages/client/src/specimens/shellSpecimens.tsx#gate-settled-approval]
mockups: [ui/assets/command-approval/permission-first.html, ui/assets/command-approval/asking.html, ui/assets/command-approval/answer-menu.html, ui/assets/command-approval/embedded.html, ui/assets/command-approval/outside-a-conversation.html, ui/assets/command-approval/function.html]
siblings: [ui/components/agent-question, ui/components/gate-surface, ui/components/confirm-action-gate]
---

# Command approval

A block under a running agent's words: the tool, the command in a bordered mono box with each of its commands tinted in its own colour, and under each command a row per PERMISSION it needs and where — `Write files in build/copy.txt` — with a button at the right saying what the row is set to. Under them, who judged the call, and two matching split buttons: a filled `Allow this conversation` and a red-outlined `Deny this conversation`, each with an arrow.

An answer is about the permission and the place, not the tool or the command that happened to ask (decision 0007 §4, amended 2026-12-30): `echo x > build/a.txt`, `tee build/a.txt` and `write_file` are one row, and one answer settles all three. The card is drawn by `PermissionCard` in mist-weaver-framework; `approvalModel.ts` works out everything it says. Mockups made before 2026-12-30 show the card it replaced; [permission-first.html](../assets/command-approval/permission-first.html) shows this one, the window that describes a command, and the protected branches of [Settings → Tools](../surfaces/settings-tools.md).

## A command approval asks about one tool call that policy held back

**Use when.** An agent's tool call resolved to ask: a shell line with a part the state's permission set asks about, a command a policy rule or a built-in holds back, or a write the policy wants a person to see. The agent waits for a person to allow or deny it.

**Do not use when.** A running agent asks a question of its own: use [agent-question](agent-question.md). A process declares a yes-or-no on its next step: use [confirm-action-gate](confirm-action-gate.md). Code a process calls needs approving before work starts: that is the module approval dialog, which shows whole files.

## The line reads first, then its requests, the reason, and the answers last

- **Place.** In the conversation: under the transcript of the step whose agent is running, after a 2px `--accent` rule with 12px above it and 8px under it. With no task to hold it: alone in a centred modal on `--panel`, radius 12px, 18px padding and the lift shadow, over the window's scrim.
- **Heading.** A 16px shield glyph in `--dim`, then `Approve this command?` in `--text` at 17/12.5 of the app size, 8px above the tool line.
- **Tool.** The tool's name in `--dim` at 11/12.5 of the app size.
- **Line.** 12px under the tool, a box on `--bg` with a 1px `--line` border, radius 8px and 10px padding, in the data face at 12/12: the command as written. Each request is a tint of its own hue at 13%, radius 4px, padded 1px by 3px, and keeps its tint on every line it wraps onto. Inside a tint, only the words that matched the entry that decided are underlined, 2px in the hue at 75% and weight 600: `git commit` without its flags, `rm` inside `-exec rm {}`, a redirect's operator, the program alone when nothing but the shell's own entry matched, a script's whole invocation. What joins the requests, `&&`, `|`, a space, an embedder that is no request itself, is `--tok-hint` with no tint.
- **Nesting.** A character belongs to the innermost request whose span covers it: `rm {}` inside its `find` is the find's colour either side and its own in the middle. What a command runner runs is a row under the runner's, 17px further in per level, however deep its scripts go; a row that would repeat the runner's words reads `what it runs` instead, so the line is not listed twice.
- **Hues.** Requests take `--p1`, `--p2`, `--p3`, `--p0` in source order. A fifth request takes `--p1` again.
- **Groups.** Under the box, one per command: a 9px swatch in its hue and its words in the data face with the same underline. Pointing at a group lights its words on the line, and pointing at the words lights the group.
- **Rows.** Under its command, one per permission it needs: an icon for the kind of thing, the permission in weight 600, `in` / `from` / `to` / `of`, the place in the data face, and at the right the button. `sed -i` has two rows, `Read files` and `Write files`; `python gen.py` reads `gen.py` as well as running it. The permission and the place are each words with a chevron that open a menu, and plain words where there is nothing to choose between. The row is tinted by what it is set to: `--warn` while it asks, `--ok` allowed, `--bad` denied, `--accent` for a function.
- **Notes.** Under a row, in `--dim`: who decided it, or what it was set to and for how long. What a choice takes with it that its name does not say is a line of its own in `--text`: `Files with a rule of their own still ask`.
- **A settled row** (allowed or denied already) has no menus: its verdict, and `☆ {function}` where a function gave it.
- **What a command does with its files.** Under the rows of a command JaiRA does not know: `JaiRA does not know which files {name} uses.` and `Describe {name}…` in `--accent`. One it knows has `What {name} does…` in `--dim` at the end of its own line, and, where a person described it, `Files as you described {name}, {how long}` under its rows. Neither is there on a call nothing would judge again: one read back from the record, one a function asked about, one of no conversation.
- **A covered row.** A row that another row's answer settles too reads `covered`, and `Covered by “{permission}”`. It has nothing to answer.
- **Reason.** Under the rows: the stack that judged the call, oldest first, each layer in the data face, `Judged by ask-first + build-safe, then this conversation`. A request no permission set decided keeps `Policy: {reason}`.
- **Buttons.** `Allow` and `Deny`, the same shape: the verb, how long it is kept in a lighter weight, and an arrow divided from it by a hairline. `Show rules` stands under them at the right.
- **Menus.** One at a time, each beside what opened it, in Electron and on Windows alike (a sheet at the window's foot on a phone). A long one scrolls inside itself.

## The block asks until it is answered, then leaves nothing behind

| State | Rendered as | Mockup |
| --- | --- | --- |
| empty | Cannot occur: the block is drawn only while a call waits on approval. | |
| loading | Cannot occur: the call arrives whole with the request, and a pressed answer shows nothing until the agent carries on. | |
| asking | In the conversation, as above. A tool with no command line shows its input as lines — each field by name, what an edit takes out and puts in — and `Full input` gives the JSON. | [permission-first.html](../assets/command-approval/permission-first.html) |
| a menu open | The permission's, the place's, the row button's, or the arrow of `Allow` or `Deny`. | [permission-first.html](../assets/command-approval/permission-first.html) |
| a row set | Its button reads `allow`, `ask`, `deny`, `auto` or a function's name, and the row takes that tint. Nothing is sent, and nothing written, until a button at the foot is pressed. | [permission-first.html](../assets/command-approval/permission-first.html) |
| every row set | The pair becomes `Run` (all allowed), `Refuse` (one denied) or `Continue` (a function decides), beside `Cancel`. | [permission-first.html](../assets/command-approval/permission-first.html) |
| code nobody could read | The row says so. It can be allowed, asked or denied, and never handed to a function. What can be kept is this exact line, or what one file prints, and for this conversation only. | [permission-first.html](../assets/command-approval/permission-first.html) |
| a call of no parts | A tool that names nothing a permission set has a place for is answered whole: once, or `this run`, by its tool. | |
| embedded, scripts, many parts | A command inside another is indented; a script underlines its whole invocation; hues repeat past four. | [embedded.html](../assets/command-approval/embedded.html) |
| outside a conversation | A request that names no task, in the modal. When an answer fails, the reason follows under the buttons in `--bad` at 11/12.5 of the app size. | [outside-a-conversation.html](../assets/command-approval/outside-a-conversation.html) |
| error | In the conversation, a failed answer, a permission set file that could not be written among them, is reported in the window's [error-notice](../surfaces/error-notice.md) and the block stays as it was, still asking. | |
| success | Cannot occur as its own look: the block goes in the same frame the answer is given, never drawn settled in its place first, and the agent's tool row in the transcript shows the call running or refused. | |
| reopened | The answered row, opened: the prompt as it was asked, read-only — the line, its parts and their rows as they were set, the pressed button filled with a `✓`, the other one dimmed. A record too old to say that much shows its arguments. | |

## A function that asks the person asks through the same approval prompt

A function a permission set line names answers `allow` or `deny`; when it wants the person, it calls `approve_tool_call(request)` — the one approval prompt, the same one the policy asks through (decision 0007, amended 2026-09-26 latest). The shipped `smart` does this when its judge is unsure. The subtitle adds `asked by ☆ {function}`.

Before it asks, the function's own check is a step of the call too (decision 0007, amended 2026-10-24): `check_permission`, nested under the call, reading `Auto is checking it · smart` while it decides, then `Allowed by auto`, `Denied by auto`, `Auto is unsure` or `Auto could not decide` with its reason and how long. Under a summary row that follows an unsure check, this surface leaves its reason off — the check's row says it.

A refusal is a step in the plain ink with a grey lock — `Denied · by you`, `Denied by auto`, and, for a call a rule refused without anybody being asked, `Denied by the permission set` (a `check_permission` with `rule: true`): the denial did not fail. The call it refused did, and says so on its own row: red, a lock for its mark, and who in grey (decision 0007, amended 2026-10-24 later).

## In the conversation: a tool the tool called

Asked, the approval is a step of the work: `approve_tool_call`, called by the call that needs permission, with its own shield row and chip. While it waits, this surface sits under the latest row the work summary shows, which reads "Waiting for you to approve" in `--warn` with the pause mark, on `--warn` 12%, nested under the call it is about (which says the line; an approval with no such call beside it says the line itself) — the surface's own heading is left off there, the row says it; when the summary shows no rows, the row and the surface sit under the summary. The newest pending approval of a conversation is the one shown, and when no open summary holds its call it is drawn under the page, so a pending approval is always drawn somewhere (decision 0007, amended 2026-10-24). Answered, the surface goes and the row reads **Approved** / **Denied** / **Not answered**, then `by you · {reach} · after {wait}` (or `the run stopped while it waited`), nested under its caller in Every step; opened, it is the prompt as it was answered. An approval with no answer recorded reads **Approve** only while its stretch is still being written, or while it is still on offer after the app closed under it (below); in a stretch that is over nobody is being asked, and it reads **Not answered** with the line it was about and the `–` of a call that was cut off. The call and its result are in the conversation's record.

A request the app closed under is still asked when the app opens again (decision 0007, amended 2026-10-21): it is found in the record, unanswered, and offered as it was — the same surface, the same parts — under its row in the conversation, which reads **Approve**, and in the inbox. The task reads as waiting wherever it is drawn: ⏸ on its card and in the panel's head, in the Paused lane, the Conversation tab marked `!`, Cancel offered and never Resume — as it does while its agent asks live. The Tasks panel's conversation draws the surface too. Answering it writes the answer beside it and continues the conversation, which starts with a note marked **Written by JaiRA** saying what was answered. The same holds for an agent's question.

- **Reason.** `Permission set {bucket/name}: {subject} is decided by the function {function}, which asks you.`
- **Answers.** The same rows and buttons. The function that asked was unsure of this call, so the person always answers this one: a row set to `auto` says `Auto was unsure about this call, so you still answer it. Auto decides the next one.` A call with nothing to keep an answer about offers `Once` alone.
- **Who answers.** Only the person. A fast-forward's conversation is never offered it (`ANSWERABLE_COMPONENTS` does not hold it).

## Each row can be set on its own, and Allow and Deny answer the rest for this conversation

| On | Does | Feedback |
| --- | --- | --- |
| `Allow` | Lets the call run, and keeps each unset row's permission at its place for this conversation | The block goes and the tool row carries on; the next call that needs the same does not ask |
| `Deny` | Refuses the call, and keeps the refusal for this conversation | The block goes and the tool row shows the refusal |
| The arrow | Chooses how long that button keeps its answer: `Once`, `This conversation`, or one copy of one permission set. Answers nothing | The button's own words change; a permission set also says under the buttons which file changes and for whom |
| A row's permission | Offers narrower ones (`Only sed`), what was asked for, and wider ones (`All file access`) | The row's words change, and a wider one says what else it covers |
| A row's place | Offers the file, its folder, the project, anywhere; for a push the branch, `any unprotected branch` and any; and so on for each kind of place. Where a rule for a kind of file asked, its own places are under `The .pem rule that asked` and the rest under `Wider than that rule` | As above |
| A row's button | Sets the row to allow, ask, deny, `auto` or a function of the project, and under `Keep this row for`, how long: `Same as the rest`, `Once`, `This conversation`, `Permission set ›` | The row's tint, button and note |
| `Run` / `Continue` / `Refuse` | Sends what the rows say. One denied row refuses the whole call, and a refusal grants nothing a person did not set | The block goes |
| `Cancel` | Refuses this call and keeps nothing chosen on the card | The block goes and the tool row shows the refusal |
| `Describe {name}…` / `What {name} does…` | Opens the window that describes the command | The window, over the card |
| `Show rules` | Shows the lines an `Allow` would keep and where, as a permission set's file has them | `Hide rules` |
| A press outside a menu, or Escape | Closes the menu | |

**A permission set changes only when one is picked** (the person, 2026-12-30: "these UI's shouldnt be changing outer permission sets by default"). Every set of the stack is offered under `Change {set}`, one line per copy, with whom it reaches. What ships is never written: a layer that does not hold the file gets a copy that starts from it. A write that fails answers nothing, and the block stays.

**This conversation** is the task, whichever of its turns asked, and after the app is closed and opened again, until the person lets go of the answer in the composer's shield.

## Describing a command is separate from allowing it

The person, 2026-12-30: "'A command JaiRA does not know' conflates the UI for assigning meaning to the command with allowing that command the permission it needs." So it is a window of its own, and saving it answers nothing: the waiting call is judged again under the same request, and the card then asks about the files (`Write files in build/notes.html`) in place of the program. What had been chosen on the old rows is let go, since the rows are others.

- **Window.** 520 wide, `What {name} does with its files` over `This describes {name}. It allows nothing: the card still asks.`, with `These are guesses.` where nobody has described it, or `This came with JaiRA; saving replaces it.`
- **A row per word and flag of this call.** Its text in the data face; under it which words of any call it stands for (`the first word`, `every word that is no flag`, `the value of -o`) and why it was guessed; at the end a select: `not a file` · `a file it reads` · `a file it writes` · `a file it reads and writes` · `code it reads and runs`, and for a flag `takes no value`, which gives the word after it back to the command. Past five rows they scroll.
- **Remember.** `for this conversation` always, until `for this project` or `for every project` is picked. Those two are settings, listed and removed in Settings → Tools → Commands you described.
- **Foot.** `Cancel` and `Save description`; `Forget this` where this conversation described it. An error stays in the window, in `--bad`.

## The copy names the permission, the place, and how long

| Where | String |
| --- | --- |
| Heading | `Approve this command?` · `Approve this?` |
| Permission | `Read files` · `Write files` · `Push` · `Fetch pages` · `Run {program}` … · narrower `Only {program}` · wider `All file access` |
| Place | the place itself · `this project` · `anywhere` · `any .pem` · `any unprotected branch` · `any branch, protected too` · `this exact line` · `what {file} prints` |
| Row button | `asks` · `allow` · `ask` · `deny` · `auto` · `{function}` · `covered` |
| Row, who decided | `{layer} allows` / `asks` / `denies` · `, by its rule for {place}` · `no layer above names it` · `no layer names {subject}` · `{branch} is protected` |
| Row, set | `Goes ahead` · `You answer this call, and are asked again next time` · `Refused, and the whole call with it` · `{function} decides`, then `kept for this call only` / `kept for this conversation` / `changes {set}` |
| Row, notes | `Files with a rule of their own still ask` · `Follows the setting: a branch protected later asks again` · `Protected branches included` · `This could not be read well enough to keep an answer about it, so it is asked about every time.` |
| How long | `Once` — `this call only; nothing is kept` · `This conversation` — `until it ends` · `Change {set}`: `This project` · `Just you in this project` · `This project on this machine` · `Just you` · `This machine` · `All projects`, each with whom it reaches |
| Buttons | `Allow` · `Deny` · `Run` · `Continue` · `Refuse` · `Cancel`, then `once` / `this conversation` / `{set}, {copy}` |
| Under the buttons | `Allow and Deny answer the rows you have not set.` · `One part is denied, so the whole call is refused.` · `A function decides before this runs.` · `{verb} changes {set}, {copy} ({whom}): {file}` |
| Values | `{variable} is {value} or {value}` · `{variable} is not shown: its name looks like a secret’s` |
| Failed answer, modal only | `{error}` |

## The command is never cut, and nothing about the block moves the focus

- In the conversation it spans the sheet, from the 360px context panel to a wide conversation column; the modal is 380px wide at least and at most 720px or nine tenths of the window.
- The line's box wraps long lines anywhere and scrolls inside itself past 320px, so a long command is always shown whole. A row cuts its words with an ellipsis and carries them whole in its title; the line above is where they are read in full.
- A file path is shortened to its ends, `.jaira/permission-sets/…/writes-asking.json`.
- Theme: every colour is a token; the hues, the reason's `--warn` and `Deny`'s `--bad` hold in both themes.
- Focus: the block takes no focus when it arrives, and the modal does not trap it. Every word that opens a menu, every row's button and both arrows are buttons in reading order; a menu's items are radios, and Escape closes the menu and not the modal.
- Missing content: with no reason there is no reason line; with no parts there are no rows.

## The tool's name and what a line is made of depart from the two voices

- The tool's name is data, such as `write_file`, and is set in the app face.
- Subjects, permission set names, widths and the line to be written are data and are set in the data face, inside sentences in the app face.
