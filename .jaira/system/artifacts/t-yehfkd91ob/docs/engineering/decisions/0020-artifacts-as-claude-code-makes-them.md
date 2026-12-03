---
id: engineering/decisions/0020-artifacts-as-claude-code-makes-them
type: decision
status: proposed
updated: 2026-10-24
decides_for: [engineering/units/host-tools, engineering/units/tool-policy]
---

# 0020. Artifacts as Claude Code makes them

Mockup (today's rendering first, then the proposal): `docs/engineering/decisions/0020-artifacts-mockup.html`.
The person's words are quoted where they settle something.

## Context

2026-10-20, task `t-yehfkd91ob`. Asked to test visualizations, the agent produced an SVG chart, an
interactive HTML chart, a static HTML dashboard, a Markdown report and a CSV through `show_artifact`.
Asked about mockups and a Figma-like canvas, the person settled what they want:

- "claude should produce the same output that the desktop app renders into its ui and we should be able
  to take that output and render it the same way."
- "It shouldnt use any of the desktop client code, but should create its own renderer that mirrors as
  close as possible claudes renderer."
- "It shouldnt need any special login … we should be using our own [tool] (that has the same/similar
  contract)."

### What Claude Code does (read 2026-10-23, code.claude.com/docs/en/artifacts)

- Claude writes ONE file — `.html`, `.htm` or `.md`, UTF-8 (or UTF-16LE by BOM) — and calls its
  `Artifact` tool with the path. "Content always comes from file_path – there is no inline content
  parameter." Unless told where, the file goes in a temporary directory outside the project.
- The tool takes a title (the page's `<title>` in its first 8 KB wins over it), a browser-tab icon
  matching what the page is, and declared runtime capabilities (connector calls, file downloads).
  Publishing again from the same conversation updates the same artifact; another conversation updates it
  by URL. Each publish is a version. `action: "list"` lists them (`scope` mine / shared / all).
  Concurrent writes conflict (409) unless `force`.
- Claude Code wraps the file in an HTML document shell and serves it from a sandboxed
  `*.claudeusercontent.com` origin under a strict CSP:
  - fonts from Google Fonts only (`fonts.googleapis.com`, `fonts.gstatic.com`);
  - scripts from cdnjs, unpkg, `cdn.tailwindcss.com`, `code.jquery.com` and jsDelivr's `/npm/` only;
  - no external images, stylesheets or fonts — images as data URIs;
  - `fetch`, XHR and WebSocket to the page's own origin and the Google Fonts hosts only;
  - downloads the page starts itself are blocked, `data:` and `blob:` links included;
  - relative links do not resolve (in-page anchors only); at most 16 MiB rendered.
- Markdown "render[s] as styled document pages with syntax-highlighted code".
- "Claude applies a built-in design skill when it builds an artifact": a deliberate palette, typography
  and layout; it looks for the project's design system (e.g. `CLAUDE.md`) first; the project's system
  outranks its own choices and the prompt outranks both; Google Fonts or an inlined `@font-face`, always
  with a fallback stack.
- It needs a claude.ai login and is off under `-p` and the Agent SDK — which is why JaiRA's agents never
  see it, and why we do not use it.

### What JaiRA does today

`show_artifact` (`runtime/fileTools.ts`) takes `path` + `content` (or `path` alone to show a file
that exists), `mediaType` and `interactive`; it writes under `$CENTRAL` and records the bytes in the
artifact store. A page is drawn by the `artifact` island: static `sandbox=""` by default; with
`interactive`, from the `jaira-artifact:` scheme (`main/desktop.ts`) with
`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;
font-src data:; connect-src 'none'; …`, in `sandbox="allow-scripts"`. A second call to the same path
replaces the bytes. Markdown is drawn by the conversation's own Markdown component.

So a page Claude writes for claude.ai draws differently here: its CDN library and Google Font are
refused, its scripts are inert unless it asked, and its earlier versions are lost.

## Decision

### 1. The tool: Claude Code's contract, JaiRA's store

One tool replaces `show_artifact`. Its inputs are Claude Code's:

| Input | Meaning |
| --- | --- |
| `file_path` | the file Claude wrote: `.html`, `.htm` or `.md`. Required unless `action` is `list`. |
| `title?` | used only when an HTML page has no `<title>` in its first 8 KB; Markdown keeps its file name |
| `icon?` | what the page is, from a fixed list (chart, table, calendar, document, diagram, …) — the glyph JaiRA draws |
| `artifact?` | an artifact this conversation did not publish, to update it in place (the id `list` returns; Claude Code's `url`) |
| `capabilities?` | `["downloads"]` (§5). Connectors are not offered (§5). |
| `action?` | `publish` (absent) or `list` |
| `force?` | publish over a newer version another conversation wrote |

- There is no `content`, `mediaType` or `interactive`. Every page runs its scripts, as on claude.ai —
  the frame is what makes that safe, not a flag the model remembers to set.
- The bytes are COPIED into the artifact store at the call; the file on disk is the model's working
  copy, never what the viewer reads. Each publish is a new version; the same `file_path` in the same
  conversation, or `artifact`, names the same artifact.
- Where the file comes from: every permission set lets an agent write and read under the task's own
  artifact folder (`$CENTRAL/<task>/pages/`), in every mode, read-only and plan included. That is the
  person's definition — "producing a new file under the task's artifact directory is a cache write and
  does not count" as a change — and it is what lets a read-only state still draw, as `show_artifact`'s
  `content` does today. The tool's description says to write there.
- Refused, with the line and column, as Claude Code refuses: a file that does not decode, one holding
  U+FFFD, one over 16 MiB rendered, an extension outside the three.
- Other producers (a `blob` output slot, `download_pipeline_artifact`, a workflow's `write_file`) keep
  storing what they store, SVG and CSV included; this decision changes what an AGENT publishes and how a
  page is drawn, not what the store holds.

### 2. The description and the design guidance

The model writes what the tool tells it. Both texts are JaiRA's own, written from the public contract
above — Claude Code's tool description and design skill are Anthropic's and are not copied.

- The tool description carries the contract: one self-contained page, what the page may load, data URIs
  for images, anchors not links, the title rule, when to publish again rather than make a new one.
- A built-in `artifact-design` guide, given to every agent that has the tool: a deliberate palette,
  type and layout; the project's design system first (its `CLAUDE.md`, a theme file, JaiRA's own
  `styles.css` tokens when the project is JaiRA); the prompt above both; Google Fonts or an inlined
  face, always with a fallback stack; SVG or HTML/CSS for diagrams before raster images; summarise large
  data rather than inline it.

### 3. The renderer: claude.ai's page, JaiRA's chrome

What is drawn INSIDE the frame mirrors claude.ai. What is drawn AROUND it is JaiRA's (§4).

- **Served, never `srcdoc`.** Every artifact page comes from the `jaira-artifact:` scheme, which wraps
  the file in a document shell (doctype, `meta charset`, `meta viewport`, nothing else until §6 says
  otherwise) and answers with claude.ai's policy:

  ```
  default-src 'none';
  script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://unpkg.com https://cdn.tailwindcss.com
             https://code.jquery.com https://cdn.jsdelivr.net/npm/;
  style-src 'unsafe-inline' https://fonts.googleapis.com;
  font-src https://fonts.gstatic.com data:;
  img-src data: blob:;
  connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com;
  frame-src 'none'; form-action 'none'; base-uri 'none'
  ```

  Whether claude.ai also allows `'unsafe-eval'` (some CDN libraries need it) is §6's to check.
- **Its own origin per artifact.** A page written for claude.ai may use `localStorage`, and a page in
  an opaque origin throws on it. Each grant is served from its own host
  (`jaira-artifact://<token>/`), a standard, secure scheme distinct from the app's, so
  `allow-same-origin` gives the page storage of its own without reaching the app — the danger the
  current code guards against is a frame SAME-origin as its embedder, which this is not. Until §6
  confirms the scheme's storage works in Electron, the frame stays opaque.
- **Sandbox** `allow-scripts allow-same-origin allow-popups` (a link opens in the person's browser, as a
  claude.ai artifact's would open a tab); no `allow-downloads`, no `allow-forms`, no `allow-top-navigation`.
  `allow="clipboard-write"`, so a page's "Copy as prompt" button — the pattern Claude Code's docs
  recommend for bringing a result back — works.
- **Markdown** becomes a document page in the same frame: rendered to HTML by the engine (our own
  stylesheet — reading width, a serif or sans body, highlighted code, tables), not by the conversation's
  Markdown component. Its look is checked against a published page (§6), not copied from one.
- **Anchors:** `#view` on an artifact's link opens the page at that anchor.
- **Everywhere:** desktop, web and the phone draw the same served page. Today a phone's WebView cannot
  load `jaira-artifact:`; it loads the same bytes, with the same headers, from the engine's own HTTP
  route (`clientFiles.ts` already serves the client with a CSP header), by the same token.

### 4. Where it appears

As the mockup draws them:

- **In the conversation:** a card — the glyph, the title, the version and when, `Open`, and ⋯ (Source,
  Download file, Copy path) — over the running page fitted to 190 tall. A conversation always renders
  inline (the standing rule); the card is a render function the caller places.
- **In the side panel:** the viewer — title, a version picker, `Page` / `Source` / `Changes` (a version
  against the one before), full height, the page's own scroll.
- **The Artifacts disclosure** lists one row per artifact (not per file write) with its latest version
  and where it came from — what `action: "list"` returns.
- The existing bridge stays: a page's `postMessage({type: "prompt", text})` fills the composer and never
  sends.

### 5. Capabilities

- **Downloads.** A page cannot start a download (no `allow-downloads`), as on claude.ai. A page that
  declared `downloads` may post `{type: "download", name, mime, data}`; JaiRA asks where to save it.
  The message shape is ours, documented in the tool description — claude.ai's own page API is not public.
- **Connectors** (a page calling MCP tools when viewed) are not part of this decision. JaiRA's MCP
  servers could answer through the same bridge, but what a page may call, under whose permission set, is
  a decision of its own.

### 6. To verify before the renderer is called finished

Read off one artifact the person publishes from their own Claude Code (signed in to claude.ai), in a
browser's developer tools — observing what is served, copying none of it:

1. the CSP header the page is served with, and the iframe's `sandbox` and `allow` attributes;
2. the document shell around the file;
3. whether `localStorage` and the clipboard work in the page;
4. the Markdown page's look (width, faces, code colours), to match by eye with our own stylesheet.

### 7. Out of scope

Claude Design canvases (`/design`), Slides decks (`/slides`) and Claude Docs are claude.ai's own
editors, and their formats are not public: no file the model writes carries them. A canvas in JaiRA
would be its own format (HTML artboards on a board) and its own decision.

## Consequences

- `show_artifact` is renamed and its inputs change; recorded calls keep the name and inputs they were
  written with. The built-in permission sets, `ALWAYS_GRANTED_TOOLS`, `READ_ONLY_PRESET_TOOLS`, the
  `smart` size rule (`policy.ts` `CONTENT_TOOLS` — it now reads the file's size, not `content`'s) and the
  vocabulary move with it. Nothing under `~/.jaira` names `show_artifact` to migrate — to be checked at
  the build, per the no-back-compat rule.
- The artifact store gains versions: an artifact id, its versions in order, each with its bytes, title,
  icon, capabilities and the call that published it. The existing `interactive` column goes (every page
  runs).
- The `artifact` island draws only served pages; the static `srcdoc` path (`Html`, `sandbox=""`) stays
  for an HTML VALUE that is not an artifact (a fenced block, a workflow output).
- Pages reach the network: Google Fonts and five CDNs, from the person's machine, whenever a page is
  drawn. That is claude.ai's posture and the price of drawing the same page; a setting can turn it off
  (pages then draw as today, fallbacks and all).

## Open questions

1. The tool's NAME. Claude Code's is `Artifact`; an MCP tool reaches Claude as `mcp__dai__<name>`, so it
   cannot be the same name anyway. `show_artifact` says what it does in JaiRA (nothing is published
   anywhere); `publish_artifact` matches Claude Code's verb.
2. Whether a conversation's Markdown artifact still opens in the markdown EDITOR when a person edits it
   (today's `edit` path), or is a page only, as on claude.ai.

## Build order

1. §6 verification, from one published artifact.
2. The store's versions (migration) and the tool (§1), its description and the design guide (§2).
3. The served page (§3): shell, policy, per-artifact origin, sandbox, Markdown page, the engine's HTTP
   route for the phone.
4. The card, the viewer and the list (§4).
5. Downloads (§5).
