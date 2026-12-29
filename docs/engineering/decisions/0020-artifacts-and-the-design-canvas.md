---
id: engineering/decisions/0020-artifacts-and-the-design-canvas
type: decision
status: proposed
updated: 2026-10-24
decides_for: [engineering/units/host-tools, engineering/units/tool-policy]
---

# 0020. Artifacts and the design canvas, as Claude Code makes them

Mockup (approved 2026-10-24, "looks good"): `0020-canvas-mockup.html`. The instructions it relies on are
committed in `packages/shared/builtin/artifact-types/design/` (7ea524c4). The person's words are quoted
where they settle something; nothing below reopens them.

## Context

2026-10-20 to 10-24, task `t-yehfkd91ob`. Asked to test visualizations, then about mockups and "a figma
like design canvas", the person settled the goal:

- "claude should produce the same output that the desktop app renders into its ui and we should be able
  to take that output and render it the same way."
- "It shouldnt use any of the desktop client code, but should create its own renderer that mirrors as
  close as possible claudes renderer."
- "It shouldnt need any special login … we should be using our own [tool] (that has the same/similar
  contract)."
- On leaving the canvas out: "that is the main purpose of this feature request."
- "we should aim to be file compatible. we should also pass claude the exact same instructions."
- "Use the same instructions and commit it."

### Claude Code's artifacts (code.claude.com/docs/en/artifacts, read 2026-10-23)

A page artifact is one `.html`, `.htm` or `.md` file the model writes and publishes with its `Artifact`
tool. claude.ai serves it in a sandboxed `*.claudeusercontent.com` frame under a CSP allowing Google Fonts,
scripts from cdnjs, unpkg, `cdn.tailwindcss.com`, `code.jquery.com` and jsDelivr `/npm/`, images as data
URIs, `fetch` only to its own origin, no page-started downloads; each publish is a version. Publishing
needs a claude.ai login and is off under `-p` and the Agent SDK, which is why JaiRA's agents never see it.

### What `/design` is (read from the person's own run, 2026-10-24)

A tagandrestart session ran `/design` in Claude desktop. What it showed:

- `/design` is an **Artifact type** on claude.ai, "Design" (`…/artifact/QKN21svewxgyPb6SYRqWnd`, release
  `1792800572-07fb`, contract `0.2.47`; the service named `0.2.90` as the newest). The type carries the
  EDITOR (its `app.js`, `dc-runtime.js`, `fast-edit-worker.js`, fonts, page) and the INSTRUCTIONS
  (`SKILL.md` and `reference/*.md`), served to the model as tool results.
- The model's calls: `Artifact {action: "quickstart", intent: "design"}`; then
  `{action: "publish", type_url, title, auto_open}` with no files, whose answer carries the
  instructions; then publishes of its files, `{action: "publish", url, root, file_path, files}`.
- **What it writes**, under `project/`:
  - `canvas.json`, `"v": 3`: `title`, `launch`, `pages`, `boards` (per artboard file: the frame `x`,
    `y`, `w`, `h` and `title`, `page`, `expand`, `print`, `paper`, `is_interactive`, `guides`,
    `radius`, `frameless`), `order`, `notes` (titles, stickies, and the person's shapes: `rect`, `oval`,
    `pen`, `line`, `arrow`, `image`), `designSystems`, `createdOnFiles`.
  - one `<Name>.dc.html` per artboard: a "Design Component" — `<script src="./support.js">`, an `<x-dc>`
    template with `<helmet>`, `{{holes}}`, `<sc-for>`, `<sc-if>`, `<dc-import>`, links between
    artboards; a `<script type="text/x-dc" data-dc-script data-props='…'>` holding
    `class Component extends DCLogic { renderVals() }` (React class state and lifecycle); `data-props`
    declaring the Tweaks controls; uploaded assets at `/_blob/<id>`.
- A publish over a person's edit is refused and names the file to re-read: that is how hand edits reach
  the model.

## Decision

### 1. One tool, Claude Code's call shape

`show_artifact` keeps its name (the person, 2026-10-24) and takes the `Artifact` tool's inputs, because the
instructions are passed verbatim and name them:

| Input | Meaning |
| --- | --- |
| `action` | `publish` (absent), `read`, `list`, `quickstart` |
| `file_path` | the file published (a page: `.html`, `.htm`, `.md`; a canvas: one of its files, absolute); beside `content`, only its name |
| `content` | JaiRA's own: a page's text, or with `file_path` one canvas file's, sent in the call instead of written (amended 2026-11-05) |
| `root`, `files` | a canvas: the folder holding `project/`, and the other files by their `project/…` paths (`null` removes one; `{ "content": … }` sends its text) |
| `url` | the artifact to update — JaiRA's own address for it, `artifact://<task>/<id>` |
| `type_url`, `title`, `auto_open` | create an artifact of a type (§2); `title` also names a page with no `<title>` |
| `intent` | `quickstart`: `"design"` |
| `asset` | `true`: upload one image or font, answered with its `/_blob/<id>` address |
| `path` | `read`: one file of the artifact |
| `capabilities` | a page's declared capabilities; JaiRA honours `downloads` (§6) |
| `force` | publish over a newer version |

- The bytes are copied into JaiRA's artifact store at each call, never read from disk afterwards. Every
  publish is a version.
- Every permission set lets an agent write and read under the task's own artifact folder, in every mode —
  "producing a new file under the task's artifact directory is a cache write and does not count". The
  canvas's `root` lives there.
- Refused as Claude Code refuses: a file that does not decode or holds U+FFFD, a page over 16 MiB, a
  canvas over 512 files or 256 MB, a path outside `project/` or with `..`.
- **Amended 2026-11-05** (task `t-elvj5dhzoy`, under read-only-scratch). The agent wrote a design into its
  own folder, where the permission set let it write and read. Every publish was refused as "outside the
  workspace, the task's artifact folder and the temporary folder", a fixed list in the tool that the
  permission set never saw. Under plain read-only it could write nowhere, so nothing could be drawn. The
  bullet above, that every permission set lets an agent write under the task's artifact folder, did not
  hold: read-only refuses `write_file` everywhere. The person ruled:
  - "if the llm wants to publish an artifact from a file, it should follow the read_file permission." The
    gate judges every file a publish reads (`publishedReadsOf`: `file_path`, and each `files` entry naming
    a file, under `root` where relative) at `read_file`'s line, the strictest kept. It asks or refuses as a
    read of that file (`placeNarrowingFor`). Because of that, `show_artifact` is never pre-approved under a
    permission set. The tool reads such a file where it is, refusing only `.jaira/`, except this task's own
    artifact folder (until 2026-11-17: since then nothing in the tool refuses `.jaira/`, and the
    shipped sets' `read_file` line refuses only the machine key there).
  - "an llm should be able to publish an artifact without sourcing it from a file by giving the contents
    directly." This uses `content`, and `{ "content": … }` in `files`. Text sent in the call reads nothing
    and needs no write permission, so a read-only conversation can draw. It reads an artifact back with
    `action: "read"` and sends the changed text as the next version. A page sent this way is a new
    artifact unless the call gives `url`. The Design type's answer to a create is kept word for word, and
    JaiRA adds one paragraph after it saying so (`inlineCanvasNote`), because the instructions have the
    model write every file first.
- **Amended 2026-11-13** (task `t-wdxyhs1w6w`). The agent ended a turn with "Screenshots to look at:" and
  three paths: a `.png` was refused ("a page is a .html, .htm or .md file"), and nothing told it a picture
  could be shown. Its subagent also "couldn't view images": `read_file` handed a PNG over as 72,843
  characters of text, which the CLI refused as too long. The person ruled: "show_artifact should be
  similar to SendUserFile … any file whether it be on disk, inline, from an artifact path, url, etc … it
  should take any format, but it may error if the format doesnt have a renderer", and gave the shape
  (mockups: `0020` amendment artifact "Show Any File"):
  - `artifacts`: one `ArtifactSource`, a list, or a list of `{ artifact, caption }`; `caption` over all of
    it. A source is a string, a path (absolute or from the workspace) or a URI (`file://`, `https://`,
    `artifact://<task>/@<id>[/<path in it>]`, `data:`), or `{ data, encoding?: utf8 | base64, name?,
    mimeType? }` sent in the call, typed by `name` or `mimeType`. `file_path` stays the one-item spelling.
    The answer lists `shown` (`url`, `version`, `source`, `from`, `caption`) and `refused` (`source`,
    `why`); a call fails only when it showed nothing.
  - What a source is shown as is decided by its type alone: a page, a Markdown document, or a new kind,
    `file` (migration 35 widens `artifact_versions.kind`): one file, its `entry` the source (what showing
    it again matches, so the same path or address is the next version; data sent in the call matches by
    its `name`), its text, or its bytes as a `data:` URI for a picture, clip or track. The window draws a
    file with the value views a tool's result gets. A type none of them draws (a PDF, an archive, bytes
    that are not text) is refused, naming what would have worked.
  - Sources are judged where reading them would be: a path at `read_file`'s line (`publishedReadsOf`), an
    address at `web_fetch`'s (`publishedFetchesOf`), fetched once and kept as fetched. Data in the call
    and an artifact of this task read nothing.
  - Several pictures in one call draw as a gallery under the call; anything else as stacked cards. What a
    subagent showed is drawn under its line in the conversation too (`shownInChain`).
  - `read_file` on a PNG, JPEG, GIF or WebP answers `$images`, which the model sees, up to 3.75 MB.
  - The chat prompt and the tool's description tell the agent to show a file rather than name a path.
- Claude Code's own `Artifact` never runs: it publishes to claude.ai. It is declared as `show_artifact`'s
  native, which displaces it, and `show_artifact` is `appOnly`: the composer offers no pick, and a
  permission set entry recording `implementation: "native"` is not honoured.

### 2. The Design type ships with JaiRA

JaiRA has one built-in artifact type, `design`, and answers as Claude Code's tool does:

- `/design <brief>` in a JaiRA conversation sends `command.md` with the brief.
- A design asked for in words starts the same way (ruled 2026-11-01, after a mock-up requested in plain
  words came back as a plain page). Nothing expands it, so the model is told: the conversation's system
  prompt and `show_artifact`'s description both say that for a design or a mock-up, in whatever words, the
  first call is `quickstart`, before any file is written; a page or a document is for what is not a design.
  Both, because the tool's description is deferred behind ToolSearch and a model that never loads it reads
  only the system prompt, and a state outside `chat/session` reads only the description.
- `quickstart` answers `quickstart-result.md`; the create call answers `created-result.md` (which carries
  `SKILL.md` and `reference/format.md`); a publish answers `updated-result.md`. The placeholders
  (`{{canvas_url}}`, `{{version}}`, `{{version_id}}`, `{{file_path}}`) are filled with JaiRA's values; the
  text is otherwise as served.
- `type_url` is accepted as the type's claude.ai address, which is what the instructions name.
- A `read` of a type file the run never captured (`craft.md`, `diagrams.md`, `print.md`, …) answers that
  it is not available. Each is added, verbatim, when a `/design` run that reads it is captured.
- A canvas's support file is `support.js`, served by JaiRA (§4).

### 3. The view row, and the Artifact view

As the mockup draws it:

- The view toggle is always shown, and gains **Artifact**: a page running under §4's frame, or a canvas
  drawn by §5's editor. `Rendered` stays today's inert drawing; `Source` the bytes (a canvas: its files).
- Every tab on a canvas is a view of the **whole canvas** (the person, 2026-12-29: "all the buttons should
  be different views of the canvas itself, not an item in the canvas"). They had read its first artboard.
  A canvas has three: `Artifact`, the canvas drawn; `JSON`, every file by its path, `canvas.json` parsed;
  `Source`, every file as written, each under its path. It has no `Rendered`, which would be `Artifact`
  again, and no `Code`, which reads one file in one language.
- The **version** picker is a segment in the same box, in the toggle's own type.
- An artifact's **title bar** — glyph, title (a page's `<title>`, a canvas's `title`), detail, `Open` —
  sits ABOVE that row and never replaces it.
- The **artifact list** (one row per artifact, its latest version, its kind) is one render function: inline
  in the conversation and as the side panel's Artifacts tab.
- A publish is a piece of the answer, not a step: it is kept under a work summary, never folded into its
  chips (`keptUnderSummary`). A refused publish and a `read` stay in the summary.
- **Where an artifact can be looked at** (the person, 2026-11-01). The title bar's right holds two verbs,
  wherever the artifact is drawn:
  - *Open it on its own, in the side panel*: pushed on the panel's stack, a place on its path. It has the
    whole panel (`PanelFace`'s `full`): the tabs of the entry under it are not drawn, the body is edge to
    edge, and the way back is the head's Back and crumbs.
  - *⇤ Show this artifact in the main view*: drawn over the room's middle column, which stays mounted under
    it, with a ‹ on its title bar. Going to another task or room takes it away. A phone has no ⇤: its
    panel's sheet is already the whole screen.
- Markdown stays as it is today (the person, 2026-10-24).

### 4. The page frame

A page artifact, and each artboard, runs in JaiRA's own frame, mirroring what a Claude Code artifact page is
written for. Nothing is uploaded and no Claude service is used.

- Served from the `jaira-artifact:` scheme with its own origin per grant, never `srcdoc`.
- CSP: scripts inline and from the five CDNs; styles inline and Google Fonts; fonts Google Fonts and data;
  images data and blob (a canvas also its `/_blob/` assets); `connect-src` own origin and Google Fonts;
  no frames, forms or base.
- `sandbox="allow-scripts allow-popups"`, with `allow-same-origin` once a per-artifact origin is shown to
  give storage without reaching the app; `allow="clipboard-write"`; no downloads.
- The phone draws the same page from the engine's HTTP route, by the same token:
  `/artifact/<token>/<path>`, and `/_blob/<id>` answered from a live grant that holds it. The phone
  reaches the engine at one address, so there a grant is not an origin of its own; every response
  carries a CSP `sandbox` (no `allow-same-origin`) and each page runs in an opaque origin instead -
  ruled 2026-11-01 over a native scheme handler and an unsandboxed shared origin. Its cost: no
  storage or cookies inside an artifact on a phone. The phone's engine bridge rewrites a grant's
  `jaira-artifact:` address to that route on the address it reaches the engine at.

### 5. The canvas editor

Superseded in part by [0024](0024-canvas-opens-to-edit.md) (2026-11-07). A canvas now opens in this
editor, not a board you can only look at. Play is ▶ on an interactive artboard, run in place. Comments
were added.

JaiRA's own editor over `canvas.json` and the `.dc.html` files — "a person should be able to do all the same
things they can in the claude design canvas":

- **The `.dc.html` runtime**, JaiRA's own (`support.js`): the `<x-dc>` template, holes, `sc-for`, `sc-if`,
  `dc-import`, `helmet`, `DCLogic` on React, `data-props`, links between artboards for Play.
- **The board**: pan and zoom, frames at `boards`' positions in `order`, name strips with `title`, the
  interactive mark and ▶ on `is_interactive`, pages, guides, notes.
- **Tools**: pointer (select, move, resize elements and artboards), hand, text, artboard (a new frame, or
  wrap in a stack or grid), note, pen, rectangle, oval, arrow, line.
- **Panels**: Properties (layout, size, fill, border, radius, type — written to the element's inline
  `style`), Tweaks (the artboard's `data-props`), Layers.
- **Play** runs the artboards; **Export** gives PNG or PDF per artboard.
- **Saving**: an element edit rewrites its `.dc.html`; notes and shapes are `notes` entries in
  `canvas.json`. Each save is a version marked as the person's; the model's next publish over a file the
  person changed is refused, naming the file to re-read, as claude.ai refuses it.

### 6. Capabilities

`downloads`: a page cannot start a download; one that declared it posts `{type: "download", name, mime,
data}` and JaiRA asks where to save. Connectors, comments, `db`, `room` and design-system libraries are
not part of this decision.

## Consequences

- The format is Anthropic's and moving (0.2.47 → 0.2.90 already). JaiRA pins 0.2.47 and moves only with a
  newly captured run: instructions, then runtime and editor to match.
- `show_artifact`'s old inputs (`path` + `content`, `mediaType`, `interactive`) go; the `smart` size rule
  reads the published files' size. Recorded calls keep what they were written with; nothing under
  `~/.jaira` names the old inputs (checked at the build, no back-compat readers).
- The artifact store gains versions and multi-file artifacts (a canvas is one artifact of many files).
- Pages reach Google Fonts and five CDNs from the person's machine when drawn.

## Build order

1. Store: versions and multi-file artifacts (migration).
2. `show_artifact`'s new contract and the `design` type's answers (§1–2); `/design`.
3. The page frame (§4) and the view row (§3).
4. The `.dc.html` runtime, then the read-only board (the Artifact view).
5. The editor's tools, panels, saving and conflicts; Play; Export.
6. Downloads.
