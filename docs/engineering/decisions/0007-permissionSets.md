---
id: engineering/decisions/0007-permissionSets
type: decision
status: built
updated: 2026-12-30
decides_for: [engineering/units/tool-policy, engineering/units/host-tools, engineering/units/agent-executors, engineering/units/executor-tree, engineering/units/chat-turns, engineering/contracts/host-tool-vocabulary, engineering/contracts/settings-json]
---

# 0007. A permission set is the permission model: subject → mode, in buckets; one shell line is several requests

> **Amended 2026-11-19:** the control conversation's own sets (`control/*`, written `chat_control/*` below)
> no longer ship: a dynamic workflow holds no conversation (decision 0005, amended).

## Context

What a state's agent may do is said in four places that overlap:

- `environment.tools` — a list of names. On a delegated agent it is a
  *grant*, not a fence: the agent keeps its own built-ins beside it.
- `environment.permissions` — a mode per tool, a `default`, and a
  `profile` (`read-only` | `plan` | `full`), which exists to restrain those
  built-ins through whatever channel the transport has.
- `ToolSpec.readOnly`, from which the profiles are generated.
- The composer's four presets, which are *functions* of `readOnly`
  (`tool.readOnly ? "allow" : "deny"`) spent the moment they are clicked.

[0006](0006-built-in-layer.md) first proposed naming two of these —
permission sets and permission sets — and every example needed one of each:
`workflow` with `control`, `session` with `session`. Two things that only
travel together are one thing, and the shipped Tools card already says so:
a tool's line carries its tick, its implementation and its mode together.

Two pieces exist and stay:

- **Native names.** `TOOL_SPECS` carries `natives: { claude: "Read" }`, and
  `planAgentTools` turns a grant into what is injected, which natives are
  forced through the permission callback, and which are denied. The
  per-tool *implementation* choice (ours or the agent's) is in the card.
- **A shell parser.** `parseCommand` splits a line on separators and
  unwraps `sh -c`, `env`, `sudo`, `npx`; `decideCommand` judges every
  command on the line and keeps the strictest verdict; a line it cannot
  model is never allowed without asking.

19 authored states declare `"profile": "read-only"`, one `"full"`, none
`"plan"`.

## Options

| Option | For | Against |
| --- | --- | --- |
| A. Permission sets and permission sets as two named fragments (0006 as first written) | Mirrors the two fields that exist | They only ever travel in pairs; two pickers, two editors, and `profile` needs a name in the UI |
| B. One set: subject → mode, with `readOnly` classes (`@read`, `@write`) so a rule covers tools registered later | Keeps the presets' "a new tool is covered" property | Keeps `readOnly` as a second source of truth about what a tool is; "read-only" means two things |
| C. One set: subject → mode, as plain data; "read-only" *is* a permission set; `other` covers what is not named (**chosen**) | One concept, one picker, one editor; nothing to derive a meaning from but the map a person can read | A tool registered later falls to `other` until a set names it; the shipped sets have to be kept current |
| D. Categorize shell commands (read / write / network) and map categories to modes | Small maps | A category is a judgement somebody else made; `git commit` and `rm` both "write" and deserve different answers |

## Decision

**C.**

### 1. A permission set is a map from a subject to a mode

```jsonc
// $SYSTEM/permission-sets/chat/read-only.json
{
  "read_file": "allow", "glob": "allow", "grep": "allow",
  "web_fetch": "ask",
  "bash": "deny",
  "git status": "allow", "git log": "allow", "git diff": "allow",
  "other": "deny"
}
```

- **Present means offered, with that mode. Absent means not offered.**
  Modes are the four that exist: `allow`, `ask`, `deny`, `smart`.
- A **subject** is a standard tool (`read_file`), a command (`git commit`,
  §4), `script` (§4), or **`other`** — everything no entry names, which is
  also where a native tool with no standard equivalent lands (§3).
- A value may be an object when the implementation is chosen too:
  `"write_file": { "mode": "ask", "implementation": "native" }`.
- **A state names one**: `"tools": "$/permission-sets/chat/read-only"` — a bare
  string in an object position is already a reference (WORKFLOWS.md §2.2).
  It may start from one and say more, which is also already there:
  `{ "$ref": "$/permission-sets/chat/read-only", "write_file": "ask" }`. A
  permission set file starts from another the same way. An inline map is legal.
- `readOnly`, `TOOL_PROFILES`, `permissions.profile` and the presets'
  `modeFor` **go**. "Read-only" is the permission set of that name and nothing
  else. `plan` goes with them; nothing uses it.
- `environment.permissions` is folded in: `tools` become entries,
  `default` becomes `other`. The old list form of `tools` and the old
  `permissions` block are still read, so an unmigrated state runs as it did.

### 2. Permission sets live in buckets

```text
permission-sets/chat/ask-first.json        permission-sets/chat_control/ask-first.json
permission-sets/chat/read-only.json        permission-sets/chat_control/read-only.json
permission-sets/chat/auto.json             permission-sets/chat_control/auto.json
permission-sets/chat/full.json             permission-sets/chat_control/full.json
```

A **bucket** is a folder: a place with its own versions of the same names.
`chat/ask-first` asks before every tool a conversation holds;
`chat_control/ask-first` holds only the task and workflow tools
([0005](0005-connect.md)) and asks before those. A bucket may nest
(`feature/implementation/…`). Buckets layer like everything else (0006):
what ships is `$SYSTEM/permission-sets/**`, and a file at the same path in
`~/.jaira/` or `.jaira/` wins.

`chat/session` names `$/permission-sets/chat/ask-first`; `chat/control` names
`$/permission-sets/chat_control/ask-first`. The four that ship in `chat` are
today's four presets written down as data.

### 3. An agent gets the permission set and nothing else

- **Each agent executor declares its native tools and which standard tool
  each one is** — `{ Read: "read_file", Bash: "bash", Edit: "edit", … }` —
  and, for a transport whose only channel is coarse, which standard
  subjects each switch unlocks (codex: `workspace-write` ⇐ `write_file`,
  `edit`, `bash`). The `natives.claude` column leaves the central table;
  the table keeps being the one standard list, and it is expected to grow
  toward what agents actually have.
- For a call, per standard tool: **not in the permission set → the native is
  removed** (the deny list, the sandbox switch left off). **In it →** our
  implementation is injected and displaces the native, which stays the
  default; or, where the entry says `native`, the built-in is kept and
  forced through the permission callback, so the entry's mode still
  decides. The choice stays a button on the tool's line.
- **A native with no standard tool answers to `other`.** It is not removed
  up front; it is asked about, allowed or denied as `other` says.
- An agent is never handed a tool its permission set does not hold.

### 4. One shell line is several requests

A `bash` call is not judged as a tool. It is **taken apart, and each part
is a request of its own**, checked against the same map:

`rm foo.txt && git commit -m wip` → a `write_file` request on `foo.txt`,
and a `git commit` request.

- **Apart at:** `&&`, `||`, `;`, `&`, `|`, newlines, `( … )`, `{ … }`;
  command substitution `$( … )`, backticks, process substitution `<( … )`.
- **Redirects are requests:** `>`, `>>`, `2>`, `&>`, a here-doc target —
  `write_file` on the target; `<` — `read_file` on the source.
- **Embedders are opened, recursively:** `sh` / `bash` / `zsh -c`,
  `powershell -Command`, `eval`, `exec`, `find … -exec` / `-execdir` /
  `-ok`, `xargs`, `env`, `sudo`, `nohup`, `time`, `timeout`, `nice`,
  `watch`, `parallel`, `ssh host …`, `docker exec …`, `git -c alias.…`,
  `git submodule foreach`, `npx` / `pnpm dlx`. The list is data and is
  expected to grow; an embedder it does not know is a command like any
  other, and what it embeds is not seen — which is what `other` is for.
- **What a part is a request *for*:**
  - a file utility is the **standard tool on its path** — `cat`, `head`,
    `tail`, `less` → `read_file`; `ls`, `find`, `tree` → `glob`; `grep`,
    `rg` → `grep`; `rm`, `mv`, `cp`, `touch`, `mkdir`, `chmod`, `tee`,
    `sed -i` → `write_file`; `curl`, `wget` → `web_fetch`. Path scopes
    therefore apply to the shell exactly as they do to the tools. `cd`,
    `echo`, `pwd`, `test`, `true` are no request at all. This table is the
    shell's own native mapping, and lives beside the executors' (§3);
  - **running a file is `script`** — `./x.sh`, `bash x.sh`, `python x.py`,
    `node x.js`, `npm run <name>`, `make <target>`. What a script does
    cannot be read off the line, so it is its own permission;
  - **anything else is a command subject**: the program and its subcommand,
    in the matcher shape the policy rules already use — `git commit`,
    `git log`, `npm install` — refined by a flag where an entry says so
    (`git push --force`). A program with no entry of its own falls to the
    `bash` entry, which is what "any other command" means.
- **The line runs only if every part may.** Any part denied → the line is
  refused. Any part asking → one approval.
- **The approval shows the line in the colours of its parts**, and under it
  one row per part in the same colour: what was typed, what it is a request
  *for*, and whether the permission set allows it or asks. What joins the parts
  (`&&`, `|`, a space) is dim. **The tint is the whole part; the underline
  is only the words that matched** the permission set's line — `git commit` and not
  its flags, `rm` in `-exec rm {}`, the program alone when nothing but the
  shell's own line matched.
- **One Allow and one Deny**, each with an arrow. The menu asks two things
  in order. **What the answer covers**: this subcommand (`git commit`) or
  every command of the program (`git`) — which is how a program the permission set
  has never heard of (`terraform plan`) gets a line at the width the person
  means. Then **how far it reaches**: *once* (the button itself), *for this
  run* (the ledger, nothing written), or **add to the permission set** — which
  writes that line (`"git commit": "allow"`, or `"git": "allow"`) into the
  permission set that asked, in this project or for all projects. It is the asking
  **parts** that are remembered, never the line.
- A line that cannot be taken apart is never allowed without asking, and
  the built-in destructive floor (`rm -r .git`, a force push) stays above
  every permission set. Both are existing invariants.

### 5. The composer keeps both cards

- **Permissions keeps its look and holds permission sets.** Its rows are the
  permission sets of one bucket — for `chat`: ask first, read-only, auto, full
  access, as today. Where the head said where the value came from, it has
  a **picker of the bucket hierarchy**; choosing a bucket changes the rows.
  A **`+`** in the head keeps the current map as a new permission set in that
  bucket. Picking a row writes its ticks, implementations and modes onto
  the Tools card.
- **Tools is unchanged**: tick, implementation, mode, per tool and per
  section. Execution lists the shell, `script`, and the commands the
  permission set names **grouped under their program**: `git` is a line that opens
  onto `git status`, `git log`, `git commit`, `git rm`, each with its own
  mode, the group's own mode standing for any other `git`. A last line adds
  a subcommand to a group, or a command to the section.
- **A label is a match, never a memory.** Permissions reads a permission set's
  name while the map is exactly that permission set's, and `custom` otherwise —
  which is what it does today. Tools counts, as it does today.

### 6. Settings → Permission sets

One pane, layered (0006), in **the rail-and-detail layout Settings already
uses** for a model's configuration. The rail is the bucket hierarchy — a
bucket's name and the layer that defines it, then its permission sets, each with a
line of summary and a dot where this layer sets it, then "+ permission set"; "+
bucket" closes it. The detail is the permission set, **drawn as the composer's
Tools card is**: its path, where its value comes from and which states use
it; the card's sections; a line per subject with its implementation and its
mode; commands grouped under their program, the group's own mode standing
for the rest of that program. Every held line starts with **a red minus in
a circle at the far left**, and each section and group ends with a line
that adds one. The built-in layer reads the same and offers only the two
overrides.

### What draws

Mockups: [0007-assets/](0007-assets/), published with the others at
<https://claude.ai/artifact/QSSuGXa9XPVuZdTgauzAqT>.

Beside this decision and not part of it, the same folder has
`presets-tabs.html`: Settings → Executors → **Presets** redrawn as nested
vertical tabs — a rail of presets to the left of the rail of sections that
ships, then the detail — so that two presets are no longer two editors
stacked. That one is built: what ships is described in
[ui/surfaces/settings-models](../../ui/surfaces/settings-models.md).

## Consequences

**Easy.** One thing to pick, read, edit and override. "Why was this
allowed?" is answered by one file. A shell line is held to the same paths
and the same modes as the tools it imitates.

**Hard.** The shipped permission sets are a list somebody has to keep current as
tools are added; until then a new tool is `other`. The opener list (§4) is
never complete, and what an unknown embedder hides is only caught by
`other`. Upstream's `permissions.profile` stops being emitted, so the
transports' restraints have to be re-derived from §3's tables — the codex
sandbox most of all.

**Foreclosed.** Categories of command (D). A `profile` anybody names. A
preset that is a function.

## Build order

1. **The map**: `tools` as subject → mode, `$ref` + siblings, `other`;
   the reader for the old list and `permissions` block. *Built 2026-09-20*
   ([tool-policy](../units/tool-policy.md)): a map-form state is lowered
   to the list and block the engine takes before it loads; command
   subjects, `script` and a run's `native` are carried and not enforced.
2. **Executors declare natives** and coarse switches; `planAgentTools`
   reads them; `other` for unmapped natives. `readOnly` and the profiles
   go when nothing reads them. *Built 2026-09-21*
   ([tool-policy](../units/tool-policy.md),
   [agent-executors](../units/agent-executors.md)): the declarations sit
   beside the executors and `withAgentPermissionSet` applies the plan at each
   agent route, through the two fields the upstream executor already
   builds its deny list from. **Removal is a map's rule.** A state still
   written as a list is the legacy reading and runs exactly as it did —
   the agent keeps the built-ins the list does not mention — until the
   migration (7), which is where a state chooses; a lowered map carries
   two marks in `permissions.tools` so a run can tell the two apart
   through the gate, which is all it sees. An old `profile` is read as the
   map it meant and no lowering writes one; a list-form file still reaches
   the engine with its profile in it. Two things it does not do, because
   the engine hands an executor a state's resolved tools and gate and not
   its block: a run's `implementation: "native"` still injects ours, and a
   run cannot tell a written `other: "ask"` from the gate's last resort.
3. **Shell**: redirects, substitutions and the embedder list in
   `parseCommand`; the utility → standard-tool table; `script`; parts as
   requests, and the approval that lists them. *Engine half built
   2026-09-21* ([tool-policy](../units/tool-policy.md)): a line is taken
   apart with spans, each part judged against the permission set under the rules
   and the floor, and an approval request carries the parts and remembers
   them at a width for the run. What composes how is written there — an
   entry that names the program replaces a built-in ask; `bash` lowers as
   `smart` with its mode among the subjects. *UI half built 2026-09-21*
   ([command-approval](../../ui/components/command-approval.md)): the
   line in the colours of its parts, a row per part, the two split
   buttons, and "add to the permission set". What was decided while building:
   - **Which permission set asked** is carried, because nothing downstream of
     lowering knew: lowering writes `permissions.source` beside
     `subjects`, the reference the state named its permission set by, or
     `inline`; the policy puts it on the approval. A `$ref` with siblings
     counts as `inline`, since a sibling is an entry no file holds and
     would shadow a line written to the file.
   - **Past four parts** the four hues repeat in source order, and
     pointing at a row lights its words on the line.
   - **Several asking parts** get one width choice per distinct set of
     widths (two `git commit`s are one choice; `script` is listed with
     nothing to choose), and one reach for all of them.
   - **The write**: a layer that holds the permission set gets the line added in
     place, layout kept; a layer that does not gets an override that
     keeps following the nearest lower layer's by its explicit root,
     `{ "$ref": "$SYSTEM/permission-sets/<bucket>/<name>", "<subject>": "<mode>" }`.
     Only a bare `$/permission-sets/<bucket>/<name>` reference says which file;
     an inline map, an explicit-root or relative reference, and a YAML
     file offer once and this run, and say why. The answer also remembers
     the widths for the run, since a started task reads its pinned
     snapshot.
4. **Buckets** in `$SYSTEM/permission-sets/**` (needs 0006): the four `chat`
   permission sets as data; `chat_control`. *Built 2026-09-21*
   ([tool-policy](../units/tool-policy.md)): eight files under
   `packages/shared/builtin/permission-sets/`. The `chat` four are held by a test
   to the maps the function presets wrote, and `other` is what each preset
   gave a name it had never heard of. The `chat_control` four hold the
   eight workflow tools of [0005](0005-connect.md) §3 and `other: "deny"`.
   Those tools were not built, so the standard list named them in a new
   category, Tasks & workflows, with the mark `unserved`: a permission set could
   hold one and the linter knew it, while lowering, the agent plan and the
   runtime's registration each left it out, so nothing was handed a tool
   nobody served. **[0005](0005-connect.md) step 6 built them (2026-09-21),
   and deleting the mark was indeed the whole change**: `TOOL_SPECS` carries
   none now, the eight are in the list lowering writes and in what
   `planAgentTools` injects, and `registerWorkflowTools` registers them. The
   `unserved` mechanism stays for the next tool named before it is served.
   Two things went with the mark: the composer's "· not served yet" suffix,
   and the frozen-preset test's claim that `chat_control` hands nobody
   anything. **The four `chat` permission sets grew the eight lines**, because a
   session holds the project's tools AND the workflow tools ([0005](0005-connect.md)
   §3) and `chat/ask-first` asks before every tool a conversation holds. The
   rule that keeps one bucket from drifting from the other, and what the
   frozen-preset test now asserts: a `chat/<name>` gives a workflow tool
   whatever `chat_control/<name>` gives it, while the nine project tools stay
   exactly the maps the four function presets wrote.
   The function presets are gone; "which preset is this" is
   `matchPermissionSet`. Two things a file has no place for are kept beside the
   code instead: the shipped permission sets' labels, hints and glyphs, and the
   order the four names are listed in. The workflow tools were first named
   `start`, `move`, `stop` and so on, which shadowed the shell programs of
   those names as command subjects; they were renamed to `start_task`,
   `move_task`, `stop_task` and the rest (2026-09-21), and a permission set can
   name `start`, `move` and `stop` as commands again.
5. **The composer**: Permissions rows from the bucket, the bucket picker,
   `+`; Execution's command lines. *Built 2026-09-21*
   ([composer-setting-chip](../../ui/components/composer-setting-chip.md)):
   both cards read one `PermissionSet` and every edit sends the whole map as
   `ChatSettings.permissionSet`, so a turn a person touched is a map and is held
   to it (§3), where an untouched one still inherits its state's list. The
   plan carries every permission set on the search path, references followed, and
   the bucket to open on. **That bucket is found by match, not read off
   the state**: a loaded state holds what its permission set lowered to, and the
   reference is gone, so the card opens on the first bucket holding a
   permission set the inherited map exactly is, and on `chat` otherwise. `chat/agent`
   still declares a list of three tools, which is no shipped permission set, so a
   new conversation reads `custom` until it names
   `$/permission-sets/chat/ask-first`. A program's mode button is the entry for
   the bare program and is not derived from its subcommands, which is
   where the build departs from the mockup's `custom` on `git`. An
   unticked tool has no line in a map, so the mode its row shows is kept
   beside the map for as long as the composer lives and is never sent.
   `+` writes through `permissionSet:save`, which refuses the built-in layer, a
   name or bucket a reference could not carry, a map that does not parse,
   and an id the layer already holds. The name, the place and a new
   command are asked through the schema form, so the `+` form is taller
   than the mockup's single line.
6. **Settings → Permission sets.** *Built 2026-09-21*
   ([settings-tools](../../ui/surfaces/settings-tools.md),
   [permissionSet-card](../../ui/components/permissionSet-card.md),
   [tools-field](../../ui/components/tools-field.md)): the rail is the bucket
   hierarchy, the detail is the permission set drawn as the composer's Tools card is,
   and the layer picker gained the third segment 0006 left for it. What the
   build settled:
   - **The rows are the composer's, moved out and not copied.** `permissionSetRows.tsx`
     holds `ToolRow`, `CategoryRow`, `SubjectRow`, `CommandGroupRow`,
     `ModePicker`, `ImplPicker`, `AddLine` and the mode and icon tables;
     `composer.tsx` imports them. Two props carry the whole difference between
     the hosts: `held` (the card lists what the permission set HOLDS, so the name is
     text and a red minus starts the line, where the composer lists every tool
     and ticks it) and `readOnly`. A third piece, `AddMenu`, is new, because a
     card that lists only what it holds needs a way back to what it does not.
   - **A section's mode button is not drawn on a permission set being edited.** It
     cascades onto every line under it, which in the composer includes unticked
     ones; on a file, the lines ARE the statement and a head that re-moded them
     is a second way to do what each line's own button does.
   - **A reading leaves an empty section out** rather than drawing a heading
     over nothing — the opposite of the composer, where an empty category is a
     fact about the project worth stating.
   - **What a save IS depends on the layer**, and is chosen by the writer and
     named in the answer (`PermissionSetWriteKind`): `edit` in place, format kept;
     `override` holding only the lines that differ, by the lower layer's explicit
     root; `create`; and `detach` — because a line LEFT OUT of an override means
     "as the lower layer says", so a draft that drops one cannot be written as
     an override at all. The pane says which before the save, not after.
   - **"Override here" writes `{ "$ref": … }` and nothing else.** An override
     that says nothing is still an override: it is how a person takes a shipped
     permission set into a layer they own without freezing today's version of it.
   - **Reset is refused where there is nothing below.** Deleting a permission set that
     states name is the Files view's act, with its own question about referrers.
   - **"Used by" is a best-effort SCAN and says so**: every `workflows/**` file
     under `paths.roots`, first layer winning per state id, searched for a
     `tools` key naming `…/permission-sets/<id>`. It does not see a relative reference,
     one reached through another permission set's `$ref`, or a state that inherits its
     tools from an ancestor's `environment` — the ancestor is listed, its
     descendants are not.
   - **`PermissionSetLayerFile.decl` is the RESOLVED map**, references followed, which
     is why an override's decl always contains what it follows. `overridesOf`
     is what turns a whole map back into siblings.
   - **The state editor's one field is chosen by the DOCUMENT, never inferred**:
     `showsToolsField` says yes for a `tools` that is a reference, a `$ref` with
     siblings, or a map, and only where no old `permissions` block carries a
     profile, a default or a tool map. An unmigrated state keeps both old fields
     and is untouched, which is what leaves step 7 the only place a state
     changes meaning.
   - **A sibling the field cannot read is carried through**, not dropped, and
     said under the card: the linter reports it, and a form that deleted what it
     could not draw would be deleting the evidence.
   - **Lines over a permission set never write `other`.** `declOfPermissionSet` always does,
     because a whole permission set should say what happens to everything it does not
     name; a state's lines say only what they CHANGE, and a written catch-all
     would override the permission set's own on every state ever opened in the form.
   - **The field's permission sets arrive by context**, read once per project with
     `usedBy: false` — the pane's "used by" scan reads every state file, and the
     field wants the permission sets alone.
7. **Migration**: `"profile": "read-only"` → a reference to a read-only
   permission set; `permissions.tools` / `default` → entries and `other`. A
   mechanical rewrite of authored workflows, `~/.jaira` included.
   *Built 2026-09-21* ([tool-policy](../units/tool-policy.md),
   [jaira-cli](../contracts/jaira-cli.md)):
   `jaira workflow migrate-toolsets [--project <dir> | --base]`, a dry run
   unless `--write`. **It is not a mechanical rewrite, and could not be.** A
   list is a grant and a map is a fence, so rewriting what a state SAYS takes
   claude's own `Glob`, `Grep`, `WebFetch` and `WebSearch` off every read-only
   state in the tree. What the migration writes is derived from what the state
   **does**: `handedToClaude` runs one effective block through the engine, the
   agent wrapper and the upstream executor to the options a real `claude` would
   be spawned with, and every rewrite is held to that measurement — per state,
   per chain, per level, before and after. A file any state fails under is taken
   back out and the rest measured again, so what is written is what passed.
   What was decided while building:
   - **The two things a map cannot say about the shell**, each refused until it
     is named, because migrating is where a state's author chooses.
     `unlisted-shell`: the list never granted `bash` and claude kept its own,
     which no map can hold, so the map takes the shell away. `shell-judged`: the
     list pinned the shell to a mode of its own and asked before every line,
     which a RUN cannot be told — lowering puts the authored mode in
     `permissions.subjects` and `literalPermissions` hands the policy a state's
     `tools`, `default`, `other` and `scopes` and drops the rest, so the line is
     judged by the project's command policy. The second is §4's own destination
     and still opt-in, since it may run what a person used to be asked about.
   - **A map's `bash` is the one entry not read off the measurement.** It is the
     answer for "any other command", not a mode for the tool, and `smart` there
     means "the policy decides" — which is what a list that named the shell and
     gave it no mode got from the baseline. So it is the mode the legacy reading
     resolved, `smart` where nothing said, and the measurement then says whether
     that preserved anything.
   - **`chat/read-only` is no base for a state with no shell.** It holds
     `"bash": "deny"`, and a held entry is a door: the tool is offered and
     lowers as `smart`. A line cannot take a subject out of a map, so such a
     state gets an inline map instead. The shipped file is the preset's map and
     is held to it by invariant 17; this is that trap, met from the other side.
   - **Equality is of reach and decision**, not of mechanism: claude's `Glob`
     under the gate and JaiRA's `glob` at the same mode are one grant, a way in
     that is refused is not a way in, a shell every line of which is refused is
     not a shell, and a native removed up front and one refused at the callback
     are one answer.
   - **`--base` never opens the shared root as a project**, because opening one
     creates its layout; `--write` there takes `--shared-root` beside it and
     copies `workflows/` to a timestamped backup before the first byte.
   - The dry run for `~/.jaira` is
     [0007-assets/migration-dry-run.txt](0007-assets/migration-dry-run.txt): 33
     blocks in 33 files, 2 as a reference plus lines and 19 inline, 12 refused
     for the shell alone, 0 unproven; with both consents, all 33 migrate. 19 of
     them are the same map, which wants a permission set file of its own. Nothing under
     `~/.jaira` was written.

### Amended 2026-09-22: a denied shell is withheld, and a run reads the map's shell

Steps 3 and 7 left a safety defect, recorded as a failure row in
[tool-policy](../units/tool-policy.md): `"bash": "deny"` is a present entry,
so the shell was offered and lowered as `smart` with the authored mode in
`permissions.subjects`, and a RUN never saw `subjects` (upstream
`literalPermissions` hands the policy a block's `tools`, `default`, `other`,
`profile` and `scopes` only). In a run the deny was lost: claude's lines were
judged by the project's command policy, and codex's writing sandbox was
turned on by a held shell. The shipped `chat/read-only` handed an agent a
shell. What changed:

- **A shell the map denies outright is withheld.** `"bash": "deny"` with no
  command subject or `script` entry that allows, asks or defers (`smart`)
  anything is held and handed to nobody (`shellWithheld`): it is left off the
  lowered `tools` list, the gate answers `deny` for it, claude's `Bash` is on
  the deny list and codex's writing sandbox stays off. The entry is still
  what the author wrote and reads back as held, so a permission set still matches
  itself (invariant 43). A `cat` or `ls` that a file tool would have allowed
  through the shell goes with it; the file tools serve those directly.
  Measured with `handedToClaude`: `chat/read-only` now hands claude no shell.
- **"No shell but these commands" is judged by the map in a run too.** When a
  command subject does let something through (`"bash": "deny", "git status":
  "allow"`) the shell stays offered, and lowering carries the subjects a
  second time in a key of `permissions.tools`, `jaira:shell:{…}`, which
  `literalPermissions` passes whole. The policy's narrowing reads that key
  where `subjects` is gone. Upstream merges `permissions.tools` per key, so a
  child can inherit a parent's key beside its own; the line is then judged
  under each and the strictest answer kept. A pair of marks,
  `jaira:bash-deny±`, tells a run's gate that the offered shell's own entry is
  `deny`, so codex's sandbox follows the authored mode as a conversation
  turn's does. This is host-side and needs no upstream change; the upstream
  change that would retire the key is for `literalPermissions` to pass
  `subjects` and `source` through. A refusing run was considered and not
  chosen: the map can be enforced, so refusing it would only take away a
  permission set the decision's own §1 example writes.
- **Consequences for the migration (step 7).** `chat/read-only` IS now a base
  for a state with no shell, and the migration picks it by reference where it
  measures the same. `shell-judged` changes meaning: a map's `bash: "ask"`
  now asks in a run as it does in a conversation, so a list that asked before
  every line and whose tools all ask needs no consent; what still needs it is
  a line whose parts the map answers differently from how the list answered
  the whole line (a policy-judged `rm` the map does not hold, a `cat` that
  asked beside a `read_file` that allowed). The dry run above predates this.
- **`chat/read-only` does not ship `git status`, `git log` or `git diff`.**
  §1's example had them. They are left out on purpose: `git diff --output=<file>`
  and `git log --output` write a file, `--ext-diff` and a configured pager run
  another program, and `git diff --no-index` reads outside the workspace
  where no scope table sees it — a per-part judgement of `git diff` cannot
  tell those apart without flag entries nobody has written, and a permission set
  named read-only should not need them. Its shell is withheld instead, and
  the file tools do the reading. A person who wants them adds the lines with
  "add to the permission set"; that map is then safe in a run by the carried key.
  Invariant 17 is unchanged: the shipped file is the preset's map.
- A task started before this keeps its pinned snapshot, lowered the old way,
  and runs as it did.

### Amended 2026-09-22 (later): a run is handed the state's block

The upstream change the amendment above named is made (declarative-ai
`3f5e5cc`, additive): `literalPermissions` passes every key of a `permissions`
block it does not read through verbatim, so the gate's and the narrowing's
`authored` carry `subjects`, `source` and `implementations`; and the engine
publishes the state's resolved block on `ExecServices.authored` beside the
gate, with or without an approver, cleared for a call whose environment
carries none. JaiRA reads it in a run exactly as a conversation turn reads its
permission set (`viewOfServices` through `permissionSetOfEnvironment`). Four failure rows
in [tool-policy](../units/tool-policy.md) closed, each measured with
`handedToClaude` (and a new `handedToCodex`) through the real chain:

- **A written `other: "ask"` forces `Task`, `Agent` and `SlashCommand` to the
  callback in a run.** The block says whether `other` was written; the gate's
  last-resort `ask` still forces nothing.
- **`implementation: "native"` holds in a run.** The built-in is kept under an
  ask rule and the tool is taken out of the copy of `ctx.tools` the executor is
  handed, so ours is not injected beside it. A claude agent reached as a
  FUNCTION still gets ours: a function call has nowhere to write the ask rule a
  kept built-in needs.
- **A child's own shell entries win over its parent's.** Nothing writes the
  `jaira:shell:` key or the `jaira:bash-deny±` pair any more: `subjects` merges
  per key of `permissions`, so a child's replaces its parent's, where a carried
  key inherited per key of `tools` sat beside the child's own and the line was
  judged under both. The readers stay — a block with `subjects` is judged by
  them alone, and one without (a snapshot pinned between the amendment above
  and this, handed over by an older engine) by its carried keys, strictest
  kept — so a task pinned in that window keeps running as it did.
- **An agent reached as a function is held to its permission set.**
  `holdAgentFunction` wraps the claude, codex and generic CLI functions: codex
  gets `permissionMode: "plan"` (`--sandbox read-only`) over the call's own
  where the permission set leaves the writing switch off, and a generic CLI refuses a
  permission set that denies anything, as their prompt routes do.

`PERMISSION_SET_MARKERS` stay: they are the map/legacy discriminator, now read off the
block, and a key of their own would inherit down the chain just as they do
while changing every migrated state's lowered block. Two consequences worth
naming. A run with NO approver (`jaira run`) is now held to its map — the
block is published without a gate — where it used to be read as legacy. And a
task pinned before the first amendment, whose snapshot has `subjects` and no
carried key, now has its shell lines judged by its map rather than by the
project's policy alone; a `bash: "deny"` with nothing allowed is still
offered there (it was lowered as `smart`), and refuses every part the map does
not allow.

### Amended 2026-09-22 (last): the list form and the migration tool are removed

The migration (step 7) has been run on every workflow there is: all 32 blocks
under `~/.jaira` are maps, the project's own `.jaira` holds none in the old
form, and the one shipped state still written as a list, `chat/agent`, was
rewritten to the inline map the migration measured for it. So the code that
existed only to keep the old form working is gone:

- **The list form of `tools` and the old `permissions` block are refused.**
  A list (written, or in a file a reference names), and a `permissions` block
  that says `tools`, `default`, `other` or `profile`, are lint **errors**, and
  a run will not start under either; `permissions` holds `scopes` and nothing
  else. `permissionSetOfLegacy`, `applyLegacyProfile`, the frozen
  `LEGACY_NON_READ_ONLY_TOOLS` / `LEGACY_NARROWING_PROFILES`, `PermissionSet.legacy`
  and the rule that a list-form permission set keeps the agent natives it never
  mentions are deleted. The state editor's old Permissions control (profile,
  default, per-tool rows) is gone; a `tools` value the Tools field cannot draw
  shows read-only.
- **The readers kept for snapshots lowered the old way are deleted**: the
  `jaira:shell:{…}` key, the `jaira:bash-deny±` pair (`SHELL_DENIED_MARKERS`),
  the strictest-of judgement across carried keys, and `viewOfServices`'
  fallback for an engine without `ExecServices.authored`.
- **`jaira workflow migrate-toolsets` is removed**, with `permissionSetMigration.ts`,
  `permissionSetMigrateEdit.ts` and `handedDifferences`. `handedToClaude` and
  `handedToCodex` stay, as the measurement tests of the map hold the chain to.
  [0007-assets/migration-dry-run.txt](0007-assets/migration-dry-run.txt) is
  kept as the record of what the migration measured, and nothing reads it.
- **`PERMISSION_SET_MARKERS` stay, for a different reason.** A map no longer needs
  telling from a list, but it still needs telling from a state that declares
  no permission set at all — which is not the statement "nothing": an empty map
  removes every built-in, and saying nothing leaves the agent as its executor
  built it, under the gate. Both lower to a block with no tools in it. The
  marks stay a pair, where one would do, because every block lowered since the
  migration carries the pair and a pinned snapshot's map must not start
  reading as no declaration.

A task pinned to a snapshot lowered before the migration now reads as the new
form. In a RUN its block has no marks, so its agent is handed on untouched, as a
state that declares no permission set — which is what the list form got too — and the
engine still seeds a `profile` such a block carries. In a CONVERSATION TURN
continuing it, the inherited list and block are read back as a map: the agent
loses the built-ins the list does not name, and a `profile` or `default` in the
block is no longer read, so a listed tool with no mode of its own (a `bash` an
old `read-only` profile used to refuse) falls to the project baseline. A carried
`jaira:shell:` key or `jaira:bash-deny±` pair is read as an un-offered tool
entry of that name and judges nothing. Starting the task again pins the map.

### Amended 2026-09-22 (closing): a CLI run, and a permission set inside a referenced block

Two failure rows in [tool-policy](../units/tool-policy.md) closed.

- **A run started by `jaira` is governed as an app run is.** Both hosts now
  compile a run's policy with one recipe, `compileRunPolicy` (the project's
  rules, the executor's scope floor, `askAboveBytes`, the run's part grants) and
  fold `securityFloorOf` over the prompt executor; the CLI audits into
  `command_log` through the same `policyAuditRow` and calls
  `grantAlwaysGrantedTools` as `startRun` does. What differs is only the
  approver. At a terminal the CLI asks, drawing the request as the app does —
  the line with its parts, their subjects, verdicts and deciders — and "for
  this run" remembers the asking parts at a width. With nobody to ask (no
  terminal, `--non-interactive`, or `--approve deny`) each ask is refused at
  once, and the refusal names why and what would allow it: the permission set line
  where a permission set judged the part, the `policy.rules` entry where a built-in or
  the default asked. There is deliberately no flag that allows everything.
  `handedToClaude` and `handedToCodex` take the host's `policy` and `approve`,
  and measure a CLI run and an app run handing claude and codex the same.
- **A permission set inside a referenced block lowers as one on the state.** An
  `environment`, `operation` or mount `environment` that is itself a reference
  is opened down its chain; its permission set is lowered from the target's file and
  written beside the reference as sibling `tools` and `permissions`, which the
  engine's `$ref` merge lets replace the target's map. The reference stays, so
  nothing else in the target moves; the snapshot stores the resolved state, so
  a pinned task keeps the lowered map.

### Amended 2026-09-22 (codex and functions): codex is served its tools, a function call is handed what its route is, and a child's map is its own

Two failure rows in [tool-policy](../units/tool-policy.md) closed, and one layering
question settled. Upstream: declarative-ai branch `task/codex-held-tools`, additive.

- **Codex runs a state held to a permission set as claude does.** Measured against the
  installed `codex-cli 0.147.0` with a real `codex exec` against a real bridge:
  codex takes MCP servers as `-c mcp_servers.<name>={url=…}` overrides, and under
  the `approval_mode = "auto"` upstream used to write, every call came back `user
  cancelled MCP tool call`; under `approval_mode = "approve"` the call reaches the
  bridge. Codex also does not wait for a server: with the handshake held back 8 s
  the turn began without the tools and the run exited 0 having answered without
  them. `required = true` makes codex block until the server has listed its
  tools and fail (`required MCP servers failed to initialize`, exit 1) past
  `startup_timeout_sec`; that closes the handshake race the claude adapter closes
  by holding its prompt. `tool_timeout_sec` is a day, since a gated call may wait
  on a person. Codex has no permission callback, so upstream `AgentExecutor` puts
  every call that crosses the bridge to `ctx.gate` before the tool runs — the
  subject and input the claude callback would have been asked about — and
  `codexRefusal` no longer refuses served tools. A real run through the rebuilt
  executor: an approver's yes ran the tool and codex answered with its result; a
  no ran nothing and codex said it was refused.
- **§3's rule for a coarse transport, restated now that ours reach codex.** A
  subject held with our implementation is served and gated; displacing codex's
  native for it is shutting the sandbox, since codex cannot lose one tool alone.
  So `workspace-write` opens only where an entry KEEPS a writer of codex's own
  (`"bash": { "implementation": "native" }` keeps `shell`, `edit` keeps
  `apply_patch`), not merely where a writing subject is held — which is what
  invariant 35 said before and what let codex's own writers bypass an `ask` on
  our tool. A kept codex writer answers to the sandbox, not to its entry's mode;
  the composer now offers the implementation pick on codex's line.
- **A claude agent reached as a function is handed what its route is.** Upstream's
  function entry takes `wrapExecutor`, a wrapper around the executor it builds for
  each call; JaiRA passes the route's own `withAgentPermissionSet`, so an entry that
  says `native` keeps the built-in under an ask rule written into the op the entry
  builds — where a wrapper of the function's `run` could not reach. Measured with
  `handedToClaude` by route and by function: identical but for `show_artifact`,
  which the engine grants to prompt states only, and claude's question tool,
  withheld from the route's structured-output call. `agentServices` is gone.
- **A child that writes a permission set does not inherit its parent's implementation
  choices.** §1 makes a map the whole statement of what a state holds and whose
  code serves it; a state that wants its parent's permission set and more says so with
  `$ref` and siblings. Lowering therefore writes `implementations` on every map,
  empty where none was chosen, so the engine's per-key merge of `permissions`
  replaces a parent's instead of carrying a `native` down to a child whose line
  said nothing of it. `other` is still inherited where a child writes none: a map
  cannot write "no `other`", and an unwritten one is the gate's last resort, not
  a choice to override.
### Amended 2026-09-22 (a mode that is a function)

The person's ruling: "a better generalization is to allow a function as a tool
option (where the function returns true/false) … the function can be an LLM call
which takes a command and returns true false and that call can be configured by
the user", and "if the function wants to ask the user, it should call the function
which shows the ui to ask the user … its return value is either allow/deny". So:

- **A mode may be a function.** `"bash": { "function": "smart" }`, on any line — a
  tool, a command, `script`, `bash`, `other` — and beside an implementation as
  `{ "function": …, "implementation": "native" }`. The reference is a callee as an
  expression names one: a bare name on the search path, a dotted module symbol, a
  `$ROOT/…` path. It is anything an expression can call with one argument (a host
  function, a prompt or function operation document, a `.ts` symbol) or an
  expression document that reads `.inputs.request`. §1's "the four modes" is now
  three words and a function.
- **What it is handed and what it answers.** One argument, `request`
  (`PermissionFunctionRequest` in `@jaira/shared`): `tool`, `subject`, `function`,
  `input`, and for a shell line `line` and the ONE `part` being judged (its text,
  kind, subject, span, program, subcommand, args, flags, paths, url, via), with
  `cwd`, `state`, `task` and `permissionSet`. It answers `"allow"` or `"deny"` and nothing
  else; anything else, a failure, or a function that does not load, has not
  decided, and the part is put to the person with the reason.
- **Where it is asked** is exactly where a mode applies, per part of a line (§4),
  which closes the Open item below. A part's verdict is `function` until the
  function answers, ranked between `allowed` and `asks`: rules, the floor,
  `.jaira/` and an unreadable line are decided before any function is; a built-in
  ask is stricter than a function on `bash`, and an entry that names the program
  replaces it as it replaces any built-in ask. One denied part refuses the line and
  the functions after it are not asked. What is remembered "for this run" is still
  the asking parts, never a part a function decided.
- **The approval prompt is a function.** `approve_tool_call(request)` shows the
  approval and returns what the person answered. It is registered like a gate
  component (interactive, `approve_tool_call` in `COMPONENT_NAMES`), parked on the
  gate hub for the task, so it is durable (`pending_interactions`) and drawn in the
  conversation; a seeded answer after a restart names the request it answered and a
  resumed run that asks about another call is asked again. It is an approval, so it
  is not in `ANSWERABLE_COMPONENTS` and a fast-forward's conversation is never
  offered it (0005 §4, unchanged).
- **`smart` is a shipped function** — a host function, registered beside the approval prompt
  rather than a file: one model call judges the request `allow`,
  `deny` or `unsure`, and `unsure` (or a judge that failed) calls the approval
  prompt. Its model and prompt are **Settings → Configuration → smart**
  (`smart.model`, `smart.prompt`), layered like every setting; a document named
  `smart` on the path replaces it. The word `smart` is removed from the vocabulary
  (`PERMISSION_MODES` is `allow`, `deny`, `ask`; a scope table takes the same three)
  and a permission set that writes it is refused, with the spelling that replaces it. The
  shipped `chat/auto` and `chat_control/auto` give every line `{ "function": "smart" }`.
- **Lowering, re-derived.** A function is `ask` wherever the gate reads a mode, and
  its reference rides in `permissions.functions`, by subject — on EVERY lowered map,
  empty when nothing is a function, because `permissions` merges per key and a
  child's map must never inherit its parent's function. The shell is `ask` whatever
  its line says (it was `smart`), or `deny` when withheld: `ask` reaches the host
  with the line in hand every time, and the host decides. The upstream `smart` mode
  is no longer written by any lowering; the project `policy` still uses it for a
  state that declares no permission set (command tools, and `show_artifact` where
  `policy.tools` names it), which is the policy's own vocabulary.
- **The host decides before anybody is asked.** `withPermissionFunctions` wraps the
  approver (`ApprovalHub.approver` applies it, so every host that parks approvals
  gets it): a line the parts allow runs without a person, a denied one is refused,
  the parts a function names are put to it in order, and only what still asks
  reaches the person — with each function's answer on the request, drawn as the
  function's name beside its verdict. A tool call (not a line) whose line names a
  function is found the same way: the narrowing notes it against the call's input.
- **Module approval.** A function is loaded as the one state it runs as
  (`permissionFunctionState`) with the workflow's own load options, so a `.ts`
  module it reaches contributes only if approved: lowering checks every function a
  permission set names and an unresolvable one is a lint error and refuses the start; an
  unapproved module raises `ApprovalRequired` naming the file, like any other; the
  modules it reaches are frozen into the run's digest (`snapshotWithModules`).

Measured with `handedToClaude`: a map whose `write_file` and `bash` name a function
serves both, pre-approves neither, and each call and each shell part is what the
function answered; a function that denies everything leaves no way in; with no
runner every such call asks; a written `other` that is a function forces `Task`,
`Agent` and `SlashCommand` to the callback. `handedToCodex`: a writer a function
answers for is served over the bridge and each call is what the function said, with
codex's sandbox shut (ours serves the line, as the codex amendment above has it); a
line that keeps codex's native opens it, the function still judging each call.

**A CLI run** asks the functions too: `governRun` takes the same
`PermissionFunctionsOptions`, `jaira run` builds them as the app does (the run's
registry and prompt executor, `smart` with the project's settings, a function loaded
along the run's own path and module approvals), and the approval prompt is asked at
the terminal in the approvals' queue — `[y] allow  [n] deny` — or, with nobody to
ask, fails, so the call it was about is refused by the hub saying why. A host whose
whole approver `handedToClaude` holds (`run`) counts a call as asked only when a
person was (`answeredWithoutAsking`), which is what measures a CLI run and an app run
handing claude and codex the same under a map whose lines name functions.

For `~/.jaira`, `"bash": "smart"` becomes `"bash": { "function": "smart" }`.

### Amended 2026-09-23: the project policy block is dissolved, and each function's defaults live under `functions`

The person's rulings, in the Settings redesign: command rules belong to the `bash` tool of each
permission set, and each function's defaults live in one place, a layered `functions` block in
`settings.json`. So:

- **The permission set is the only authority over a line, besides the built-in floor.** `policy.rules`,
  `policy.default`, `policy.tools` and `policy.toolDefault` are gone, and with them the composition
  that put an authored rule ahead of the floor and let a permission set only tighten it. A part is judged by
  `.jaira/` (until 2026-11-17, when it became the shipped sets' lines — decision 0023 §2.4), then the
  floor and the built-in asks, then the permission set, as §4 has it; with no permission set
  judging the line, what the built-ins do not name is allowed. `JairaPolicy` is `{ builtins?: boolean }`,
  read off `functions.bash.builtins`, and it is the one thing a project says above every permission set.
- **`functions`** holds `smart` (`model`, `prompt` — the top-level `smart` block, moved),
  `review_artifacts` (`publish`, from `policy.remote.publish`; `settleAfter`, from
  `integrations.review.settleAfter`; both in their old formats) and `bash` (`builtins`, from
  `policy.builtins`, default `true`). It is parsed strictly, carries every default, layers like every
  other block, and is one declared section of Settings. `policy`, `smart` and `integrations.review`
  are refused by name, saying where each went.
- **A one-shot migration runs at open**, before the configuration is read, in the app and the CLI
  alike (`migrateSettingsLayers`, called by `openProject` and `openSharedProject`), per layer: it
  moves the three values, writes each rule as a command line into every permission set the layer can name —
  its own files in place, a lower layer's as an override that keeps following it — carries a stricter
  `policy.default` onto each `bash` line and a `policy.toolDefault` onto a set with no `other`, and
  deletes `policy` and `smart`. It never adds a line that would hand a set a shell it did not offer, never
  replaces a line a set already names, and never widens an allow; what it cannot say exactly
  (`argIncludes`, a rule with no program, an earlier rule that hid a later one) it reports, with a copy
  of every file it changed in place under the layer's `system/logs/`. What it cannot preserve is listed
  in [tool-policy](../units/tool-policy.md): a line no permission set judges (`run_command`'s, a state's with
  no permission set, an inline map) no longer answers to the rules, and a set whose own line was looser than a
  rule is now looser. This repository's `.jaira/settings.json` held an empty block; `~/.jaira` held none.
- **Removed 2026-09-27** (the person: "lets get rid of all the back compat code"): the migration and
  the refusals that named where `policy`, `smart` and `integrations.review` went are gone. Nothing
  migrates a layer at open, and an old block is not read.
- **Permission sets are to be renamed "permission sets"** in the same redesign. That is a separate,
  mechanical change; the code still says permission set.

### Amended 2026-09-23 (later): an MCP server is a group, as a program is

Round five of the Settings redesign configures MCP servers (`mcp.servers`, [mcp-servers](../units/mcp-servers.md)) and hands them to every agent run, so a permission set says what each of their tools may do. It says it the way §4 and §5 already say it for a shell program:

- **`mcp__<server>__<tool>`** — the name every agent gives the tool — is a line for one tool, and **`mcp__<server>`** is the server's own line, the mode for every tool of it no line names. A call answers to its tool's line, then its server's, then `other`: `git commit`, then `git`, then the shell's line. Neither is offered: nothing JaiRA registers is served under them, and the agent that has the server calls the tool by that name. They were `unknown-tool` warnings until now; they are the subject kind `mcp`.
- **In a run**, the lines lower into `permissions.tools` at their gate modes, a tool with no line is asked about by its server's name (`translatedGate`, as a native is asked about by its standard tool's), and the narrowing judges the call as ONE part — its line the tool's name, its widths the tool and its server — so the approval draws it, "for this run" remembers it at the tool or the whole server, and "add to the permission set" writes a TOOL line by default. A tool the map refuses, and a server every line of which refuses, go on claude's deny list, and such a server is not handed over at all.
- **Codex is asked as claude is.** Codex could not be asked about a tool of a server it calls itself — the call never crosses the bridge — so this amendment first wrote the map into codex's own config: an allowed tool `approval_mode = "approve"`, anything else taken away. The same day the person asked for codex to ask as well, and upstream's bridge now PROXIES each configured server (declarative-ai `task/mcp-server-proxy`): codex is pointed at the bridge under the server's own name, and every call is put to the gate there, by `mcp__<server>__<tool>` and the call's input, before it is forwarded. Every mode — `allow`, `ask`, a function, `deny` — answers on codex as on claude, and nothing of the map is written into codex's config.
- **Settings → Tools** draws the MCP section as Execution draws a program: a group per configured server, its button the server's line (`other` until the first change writes one), a line per named tool, and a line that names another from the tools the server listed. A tool named from that list starts at what the server says of it: `readOnlyHint` allows, `destructiveHint` refuses.

### Amended 2026-09-26: `chat/read-only` ships the commands that only read

The person, 2026-09-26, naming the work summary's phases by what `chat/read-only` lets through: "why is git status / git diff marked as not read only? those should be included. common read only commands should be in that list." And on what may be in it: "read-only should effectively still guarantee nothing is written, the only exception are running tests … running tests is so common and needed and 99% of the time read only that we want to include it by default"; read-only lint and typechecks are valid exceptions too, lint and typechecks that modify the source are not, and `git status` is, "because the state that's being changed should be idempotent". This reverses the 2026-09-22 bullet "`chat/read-only` does not ship `git status`, `git log` or `git diff`": its reasons were real, and each is now answered by a line, or by the judging, rather than by withholding the shell.

- **The guarantee.** Read-only writes nothing, with named exceptions whose writes are incidental: tests, which run the project's own code and nearly always leave the tree as it was; lint and typechecks that only report; and git's own index refresh under `git status`. A command that modifies the source is never among them.
- **What ships.** `git status`, `diff`, `log`, `show`, `blame`, `rev-parse`, `ls-files`, `ls-tree`, `describe` and `grep`, with `--output`, `--ext-diff`, `--no-index` and `grep -O` denied where they apply; `vitest`, `jest`, `pytest`, `go test`, `go vet`, `cargo test`, `cargo check`, `cargo clippy`, `cargo fmt --check`, `tsc --noEmit`, `eslint` and `prettier --check`, each denying the flag that makes it write (`-u`, `--update`, `--updateSnapshot`, `--fix`, `--write`, `--build`). The shell is therefore offered, and every line is judged by the map.
- **A package script is what it runs.** `npm run lint`, `npm test`, `pnpm typecheck` and `yarn lint` are judged by the lines the script runs out of the nearest `package.json` — its `pre` script, the script with the words passed on to it, and its `post` script, each part standing in the runner's place and saying which runner it came through — in every permission set, not only read-only. So `"lint": "eslint ."` is allowed and `"lint": "eslint --fix ."` is not, and read-only names no package manager at all. Workspaces are followed as each manager follows them (the person: "if the command writes files it isn't read only"; then "add pnpm and yarn workspaces too"): npm's `-w` by name, path or parent folder, `-ws`, `--include-workspace-root`, `--prefix`, `--if-present`, flags anywhere before `--`; pnpm's `--filter` by name, name glob, `./path` or `{path}`, `!` exclusions, `-r`, `-w`, `-C`, its root's `pnpm-workspace.yaml`, and passing over workspaces without the script when several are picked; yarn's `workspace <name>`, `workspaces run`, and `workspaces foreach` with `-A`, `--include`, `--exclude` (`-R` read as every workspace, which judges more, never less) — each picked workspace's script judged in its own directory. The workspace lists are globbed with `tinyglobby` (MIT), picks matched with `picomatch` (MIT), and `pnpm-workspace.yaml` read with `yaml` (ISC). A script that cannot be read — no `package.json`, no such script, a pick no workspace is, a picked workspace without the script where the manager fails, a pick by what a package depends on (`app...`, `^...`) or by git history (`[origin/main]`, `--since`), a manager flag this does not model (`--script-shell`), more than four scripts deep — is `script`, as before.
- **git's own options are not vouched for.** `-c`, `--config-env` and `--exec-path=` written before the subcommand (`git -c diff.external=./x diff`) change what git runs, and a part with one asks, in every set. The parser now keeps the flags written before a subcommand apart from the subcommand's, so `git grep -c` (count) and `git log -c` are the subcommand's flags and allowed.
- **A flag entry matches the spellings a flag has.** `--output` matches `--output=a.patch`, and a one-letter flag matches inside a cluster of short ones or with its value joined on (`-f` in `-fu`, `-O` in `-Ovim`). Where an allowing and a refusing entry are equally specific, the refusing one already won.
- **A variable that changes what runs is not vouched for.** The judging skipped `VAR=value` words, so `GIT_EXTERNAL_DIFF=./x git diff` was an allowed `git diff`, and `export`, `declare`, `read` and `printf -v` were no request at all, so `export PATH=/tmp/x; git status` ran whatever `git` was there. A part that sets a variable now asks, whether it sets it before its command, through an embedder (`env`, `sudo`), with an exporting builtin, or alone for the rest of the line. The exceptions are colour, locale, time zone, terminal size and `CI`, and a lower-case name a builtin sets without exporting (`read -r line`), since no program's environment carries one. `hash -p` always asks.
- **`diff`, `stat`, `file`, `jq` and `sort` are `read_file`** on their operands, as `cat` is, and `sort -o` is `write_file`.
- **Why it matters beyond read-only.** The work summary names a phase Changed when a call is one `chat/read-only`, read through every layer, does not let through (`allowsCall`). A project that adds `make check` to its read-only set sees `make check` counted as checking, not changing.

### Amended 2026-09-26 (later): command runners are a gate

The person, 2026-09-26: "bash, pnpm, yarn, npm, cargo, etc. (i.e. a command runner) should be grouped under an execution privilege for command runner which lets you enable/disable/ask/etc the group as a whole. script should still be separate … this doesnt change the permission for the command that the command runner runs, which is separate"; and, asked whether that covers a manager's own commands: "it should be the whole program … this is a top level check that acts as a gate … within the command runner block, this simply determines whether we should be examining the contents". Then: "we can add make as a command runner as well. you can use the make dryrun capability … sudo et al are also command runners."

- **A runner line is a gate, not a verdict.** `runner:*` is the group's line and `runner:<program>` one runner's (`COMMAND_RUNNERS` in `commandRunners.ts`: the package managers, `make`, `just`, `cargo`, the shells, the wrappers `env`, `nohup`, `time`, `timeout`, `nice`, `watch`, `xargs`, `parallel`, `eval`, `exec`, and `sudo`, `doas`, `su`, `ssh`, `docker`, `podman`, `kubectl`). `deny` refuses the runner without looking inside; `allow` looks inside and lets each command there decide on its own line; `ask` or a function is asked about the runner, and what is inside is judged all the same. The gate is a part of the line of the new kind `runner`, remembered for the run at `runner:<program>` or `runner:*`.
- **Membership is the whole program.** `npm install` passes the gate too, and is then judged as the command `npm install`, since it runs nothing inside; read-only names no such line, so it is refused.
- **A command line naming the program decides it outright.** `npm: allow` or `npm run build: allow` in Execution settles every such command, and nothing inside is read — no script, no dry run, no opened `sudo` line.
- **No runner line, no gate.** A set that names no runner judges runners as before: an opened wrapper is no request of its own, and what it runs is judged.
- **The parser puts an opened runner ahead of what it runs.** `sh -c`, `env`, `sudo`, `npx` and the rest come back as a request marked `opened` — `kept` where it was one already (`ssh`, `docker exec`) — which the gate judges; `find` and `git` are not runners, and what they embed is opened as before.
- **make is read off its dry run, guarded.** `make <targets>` (its `-C`, `-f`, `-j`, quiet flags and assignments read; `-t`, `--eval`, `-q`, `SHELL=` and the like not) is resolved by `make -n` in its directory, with a five-second limit, cached by the makefiles' modification times — but only when reading the makefile runs nothing: no `$(shell …)`, `!=`, `$(file …)`, `$(guile …)`, `$(eval …)`, `+` recipe line, `$(MAKE)`, `include`, or `SHELL` of its own, each of which GNU make runs or honours even under `-n`. Otherwise, or when the dry run fails, the target is `script`. A line that is a dry run already (`make -n`) runs nothing it prints.
- **`script` stays apart:** running a file (`./build.sh`, `bash x.sh`, `python x.py`), and what a runner runs that could not be read (`just`, `cargo run`, `bun run`, `deno task`, a guarded make).
- **What ships.** read-only: `runner:*` allow, the seven that change who or where a command runs deny, `script` deny. ask-first: `runner:*` and `script` ask. auto: `runner:*` and `script` smart, the seven ask. full: `runner:*` and `script` allow. `chat_control` has no shell and names none.
- **Settings.** Execution gains a Command runners group after the program groups ([permissionSet-card](../../ui/components/permissionSet-card.md)); "Functions an agent calls" gains the runner lines between the commands and `script`.

### Amended 2026-09-26 (latest): one approval prompt, and it is a tool the tool called

The person, 2026-09-26: "why are there two approval functions? approve_tool_call and approve? … can we make that handle everything? that being said it should be called approve_tool_call"; and "this should essentially function like a tool calling another tool … the new tool should be shown as a new line in the tools list and should also be a tools chip … the tool call with result should be a normal part of the conversation record. therefore, it should be able to survive a restart with no special mechanics."

- **One prompt.** `approve_tool_call` is the only approval prompt. The policy's own ask and a permission function asking the person (`smart`, unsure) both park on the approval hub (`ApprovalHub.askFor` for a function) and are drawn by the one approval surface. A function's question carries `asker`: the surface says who asked, and offers Allow and Deny with no reach menu, as before. It no longer parks on the gate hub, so the recovered-gate seeding and `approvalRequestKey` are gone; a run resumed after a restart asks again.
- **A call with a result, in the record.** Asked, `approve_tool_call` is written into the conversation as a `tool_use` made by the call that needs permission (`calledBy`, the caller found by its input), and answered as a `tool_result` whose `data` is the decision, its scope, who answered (`person`, or nobody: `stopped`, `closed`) and how long the call waited. Both ride the live turn and its flushed partial; `withHostCalls` folds them in after their caller when the record settles. `messagesOfRecord` never replays them and the native-session fold never pairs with them: the model made no such call.
- **On screen** (the person's pick of round-2 option 1, nested like option 3): a step with its own shield icon and chip; while it waits, its prompt sits in the latest row the work summary shows ("Waiting for you to approve …"), or under the summary with its own row when the summary shows none; answered, the row reads Approved, Denied or Not answered, by whom, how far and after how long, nested under its caller in Every step.
- **One call, one question.** A tool the host serves over the bridge and gates itself is pre-approved to the CLI under the name the CLI calls it by (`mcp__dai__<name>`, `cliArgv`); named by its logical name the pre-approval matched nothing, and the CLI's permission prompt asked about a call the tool's own gate then asked about again.

### Amended 2026-10-20: PowerShell is taken apart as PowerShell, and an agent's shell is read in its own language

The person, 2026-10-20: "add powershell command parsing as well so that the permission system can properly handle powershell commands". The PowerShell dialect had been a heuristic that refused any line with `$(`, `@(`, a backtick or `iex` outright, so every such line asked, and Claude Code's own `PowerShell` tool was no shell at all to the policy: it answered to `other`, its line never read.

- **A parser of its own** (`powershellCommand.ts`), calibrated against PowerShell's: statements, keyword statements, script blocks, subexpressions, hash literals, here-strings, parameters (cut short, with a colon value), arrays, the call operator and dot-source, `--%`, PowerShell 7's `&&` and `||` (a lone `&`, its background operator, is refused, as Windows PowerShell refuses it: in a line JaiRA ran it was a URL's `&` left unquoted, 2026-11-25). A native program is handed an array written with no blank around its commas (`--size=1,2`) as one argument, as PowerShell hands it. Every place PowerShell runs code is taken apart where it is written; a line PowerShell would refuse is unparsed.
- **An alias is its cmdlet** (`rm` → `remove-item`), and a command answers to the cmdlet's line and the alias's. A cmdlet is its whole verb: no subcommand. The cmdlets are in the tables as the POSIX utilities are — `Get-Content` is `read_file`, `Remove-Item` `write_file`, `Select-String` `grep`, `Invoke-WebRequest` `web_fetch` — and the built-ins know PowerShell's spellings of the floor and the asks.
- **What acts without a command is never waved through.** A .NET call, a property set, a member called on every object (`ForEach-Object Delete`) and a provider item (`${C:\x}`) are code nobody can read off the line: the subject `script`, as `python -c` is — unless the call is one that changes nothing (`POWERSHELL_PURE_METHODS`, `POWERSHELL_PURE_STATICS`). `$env:X`, `$function:x`, `$alias:x`, `$PSDefaultParameterValues`, `Set-Alias` and the `env:` and `function:` drives change what runs after them, and are not vouched for.
- **Embedders in their own languages.** `Invoke-Expression` opens a line it can read and is unreadable otherwise; `Start-Process` opens the program it starts; `Invoke-Command` and `Start-Job` run their block; `cmd /c` runs cmd's language (a third dialect), `wsl` POSIX, `powershell -Command` every word after the switch. `Invoke-Command`, `Invoke-Expression`, `Start-Process`, `Start-Job`, `Start-ThreadJob` and `wsl` are command runners; `invoke-command` and `wsl` change where a command runs, and ship with lines of their own beside `ssh` (read-only `deny`, auto `ask`).
- **An agent's shell is read in its own language.** Claude Code's `PowerShell` is `bash`, beside its `Bash`: removed, displaced and kept with it. Its line is PowerShell and `Bash`'s is POSIX wherever the project runs (`nativeShellDialect`); the translated gate notes which against the call's input as it asks about either as `bash`, and the narrowing, the scope walk, `allowsCall` and the Changes tab read it back. JaiRA's own `bash` runs where the project runs, as before.
- **A line that holds no request is allowed.** A line that was read and runs nothing outside the shell (`$PSVersionTable`, `[IO.Path]::Combine(…)`, `x=1`, a comment) no longer asks; an empty line still does.

Then, the same day: "we should change the tool in execution from "bash" to "shell". This way, it covers all shells, not just bash … powershell commands should be mapped to the other existing permissions. E.g. Get-Content should be file read. Get-Item as well as the other commands should all be mapped so that can properly abstract away the shell."

- **The shell tool is `shell`.** The standard tool every shell answers to — JaiRA's own (what it serves an agent), Claude's `Bash` and `PowerShell`, codex's `shell` — is `shell`, as is its line in every permission set (`"shell": "deny"`, "any other command") and its function's settings (`functions.shell.builtins`). Everything above that says `bash` for the tool now reads `shell`; `bash` is the program (`bash -c`, `runner:bash`). The shipped sets and the two sets in `~/.jaira` that named it were migrated (backup `~/.jaira/permission-sets.backup-20261020-125021`), and nothing reads the old name: snapshots pinned before the rename hold `bash`, all of them by finished tasks.
- **Every cmdlet of PowerShell's own modules is accounted for** (`powershellCmdlets.test.ts`, 321 of Windows PowerShell 5.1's): reading one item, its content or what it is (`Get-Item`, `Get-Acl`, as `stat` is), is `read_file`; listing or resolving places `glob`; `Select-String` `grep`; every cmdlet that writes, moves, removes, exports or signs a file `write_file`; the web cmdlets `web_fetch`; running code `script` or an opened runner; pointing a name elsewhere not vouched for; looking at or shaping the session's own state no request. What is left acts on the machine with no standard tool for it — processes, services, the computer, event logs, remoting, packages — and is a command of its own name under the shell's line, as `kill` and `systemctl` are.

## Open

Nothing. (`smart` on a command subject — what the approver is shown for one part of
a line — closed 2026-09-22 by the amendment above: the part, handed to a function.)

## Revisit when

`other` is answering most calls — the standard list has fallen behind what
agents have — or people keep wanting two permission sets at once, which `$ref`
plus siblings cannot say.

### Amended 2026-10-21: a question the app closes under is asked again from the record

The person, 2026-10-21: "when a conversation asks for permission and the app restarts the permission request is gone. permissions and permission requests should persist across restarts. the data should already support this as it should be in the record"; and "an agent can either manually request permission or makes a tool call which asks permission. either way, the agent record should be written, so we should be able to replay that record and thus present the permission and have it properly run if permission is given".

- **Closing is not an answer.** A quit stops the agents first and only then lets go of what they were asking; nothing is written for it. The `approve_tool_call` stays in the record with no result, and so does an agent's own `AskUserQuestion`, which is flushed into the record the moment it is asked. A stop is an answer: it is written as `stopped` beside the request, a chat's stop too (`denyFor`, which leaves the gate open), and a question the run was asking gets a `stopped` result beside the agent's call.
- **The record is where it is found.** On open, a record cut while it waited (`interrupted`, or `failed` and `canceled`) with nothing of its task begun after it is read for asks with no result (`unansweredAsksOf`). Each is offered as a pending approval or question with `recovered: true`, under the call's own id (`approve_…`, `ask_<call>`), and the instance it was asked in. The call carries the whole request (`parts`, and `input` when the call that asked is not beside it) so the prompt draws as it did. A new message or a run of the task overtakes it; an archived task waits on nobody, and the archive rule leaves a waiting task alone.
- **Answering continues the cut call.** The answer is written beside the request, given ahead of time to the call it answers (`ApprovalHub.seed`, `QuestionHub.seed`, matched by tool and input, or by the questions), and the cut call is continued FROM ITS RECORD (`withContinuation`): the store reopens it keeping what it said in front of everything written next (`carried`); the call is made with a note saying what was answered, written into the record as JaiRA's words; a transport that resumes resumes the call's own provider session; one that replays is handed the call's own turns with a result for every call left without one. Both CLIs, resumed on a call with no result, fill it in as interrupted and the model makes the call again (measured: claude-cli 2.1.287, codex 0.147), and that call meets the seeded answer, so it runs and the person is not asked twice. A workflow task is resumed; a chat turn is re-sent in place. Any cut call that is resumed continues this way, with a plain "carry on" note when nothing was asked.
- **The reach is recorded.** An answer's result says how far the person said it reaches (`workflow-run`, …) and the part widths it remembers; a run resumed in a new process, and a chat's first turn in one, remember them again from the record (`rememberAgain`). Request ids are stamped with the process, so an id never names a call an earlier process left in the record.

Then, the same day: "a close and reopen of the client should be transparent as possible".

- **Waiting reads as waiting, everywhere.** A task waiting on the person — a gate, its agent's approval or question, live or found in the record — wears the ⏸ waiting pill on its card, stands in the Paused lane, and names what it waits on (`BoardCard.asking`, stamped from the inbox by `markAsking`), whatever its run's status says. A live approval or question used to leave the card reading ▶ running. The panel's head reads ⏸ and offers Cancel, never Start again or Resume; its Conversation tab carries the amber `!`; the panel's conversation draws the approval or question where it was asked (it never drew a run's before), and its strip says where the run waits and counts from the run's start. The sidebar counts such a task as a run parked on a person, not as an ended one.
- **A continued chat turn keeps the settings it was sent with.** A chat record files the composer's choices beside its request (`chatSettings`, outside the record's identity); a turn the app closed under is continued with them, and a message held for an account's reset keeps them too (`WaitingItem.overrides`). A fork's copy and a resume's load strip the key, and `openingBy`, before hashing.
- **A crash is known at the reopen.** A claim made on this host by a process that no longer runs is ended at once (`JobStore.deadOwners`, migration 30), so a task the app crashed under is recovered at the next open — its cut records settled, what it was asking offered — rather than left `running` for the claim's stale window; one the open cannot judge is looked at again when it would go stale (`watchClaims`).

### Amended 2026-10-24: a function's check is a step of the call, and the status line says who it waits on

The person, 2026-10-24: "When permissions are on 'Auto' the UI says that its asking me for permission when its actually waiting for the llm to answer. We should differentiate these states. Also, it seems like it was recently waiting for the llm to answer for 7 minutes." Then, shown mockups (three ways to draw the check, today's capture first): "Build option B: auto's check as its own step under the call, plus the shared status line (amber Waiting for you, Checking with auto)."

What the 7 minutes were: `smart` had judged each call in about ten seconds and was UNSURE four times; each became a question to the person, drawn nowhere, and each was cut at 300 s by the claude CLI, which aborts an HTTP MCP call it has heard nothing from in that long. Three fixes came first:

- **A call the host is still answering keeps the agent's call alive.** The bridge (`agents-cli`, `withHeartbeat`) sends MCP progress on the request's own `progressToken` every 30 s while the host works on a forwarded call, a question waiting on a person above all. Measured against claude 2.1.287 with its idle limit lowered: a 70 s silent call completes with it and is aborted without it.
- **An ask whose call ended without it is let go of.** When the call that asked gets its result while its approval is still parked (the agent gave up on it), the approval is answered `abandoned`, in the record and off the hub (`ApprovalHub.abandon`, `abandonEndedAsks`); never while the app closes, so a question cut by a quit is still asked again.
- **A pending ask is always drawn somewhere.** A conversation shows the NEWEST pending ask (`askOfTask`); it is drawn at its call only where an open work summary draws it, and under the page otherwise (`askDrawnAtItsCall`). The oldest had been shown, and once the agent said something after a dead ask, it was drawn nowhere while the status line said "Waiting for you to approve".

Then B:

- **A check is a call the tool made.** A permission function asked about a call is written into the conversation beside it the way `approve_tool_call` is: `check_permission`, `calledBy` the call, with `{ function, tool, subject, command?, part? }` as its input — one per part of a shell line — and a result whose `data` is `{ verdict: allow | deny | unsure | failed, reason?, tookMs }`. It opens when the function is asked (`onAsking`) and closes with what `smart`'s judge came to the moment it does (`onJudged`, before an unsure call is put to the person), or with what any other function answered (`onDecided`). Never replayed to a model, never a change in the Changes tab, and no work of the agent's: it names no phase.
- **On screen.** While it decides, the call's row reads `Fetch {url} · not run yet` (never "Fetched" or "Fetching") and under it, nested, `Auto is checking it · smart`. Then `Allowed by auto` (`--ok`), `Denied by auto` (`--bad`), `Auto is unsure` or `Auto could not decide` (`--warn`), each with its reason and how long; an unsure check is followed by the approval, nested beside it, whose row reads `Waiting for you to approve` in the waiting amber with the pause mark, and whose prompt leaves the reason to the check's row. A star chip counts them (`1 auto check`). `smart` is "auto" to a person — the permission set they chose — and any other function is named as itself.
- **The status line says who it waits on**: `Checking with auto` with the star while a function decides; `Waiting for you` in the waiting amber with the pause mark while the person is asked; `Running` only when the tool runs; `Thinking`, `Answering`, `Writing` and `Working` for the model. A host call's line names the call it is about (`to approve · Fetch page · https://example.com`).

### Amended 2026-10-24 (later): a refused call failed, and says why and who

The person, 2026-10-24, looking at a chat's failed calls: "we should have different failure messages for the tool itself failing and us denying access to the tool due to permission". Shown mockups (today's rendering first, canvas https://claude.ai/artifact/4ajtxqw76UvfBsTZj521Cw): "denial as a whole should indicate that the tool/task failed. Perhaps the tool is marked as failure though the denial is colored normally (since the action of denial didnt fail). Although showing a task failure due to denial vs due to tool error is important too"; of the next round, "i like d+e"; then "Build D+E as drawn".

What it was: a refusal reached the agent in one of three shapes and the conversation in two. A tool JaiRA serves, refused by its own wrapper, answered the agent an ordinary result (`{"denied":true,"tool":…,"reason":…}`) and was drawn ✓, as if it had worked; an agent's own tool, refused through its permission callback, was an error and drawn ✕, exactly like a tool that broke; every refusal said `tool 'X' denied by permission policy`, whoever said no. The nine failed calls of that chat were neither: each was an approval nobody answered, cut by the claude CLI at 300 s (the amendment above).

- **A refused call is an error on every route, in words.** The bridge answers a refused call with the refusal's sentence as an error (`agents-api` `deniedResult`, for JaiRA's own tools, a proxied server's, and codex's), as the agent's own permission callback always did; the composed loop throws it (`promptop` `adaptTools`), and the record keeps an AI SDK result's `error-text` as an error (`llm` `blockOfPart`). A wrapped tool still returns `PermissionDenied` to an in-process caller (`run_command`).
- **The words say what happened and who.** Upstream's one decision says WHICH step refused — `profile`, `mode`, `narrowed`, `smart` or `approver` (`RefusalCause`) — and asks the policy for the words (`ExecPolicy.refusal`, threaded beside `scopeOf` into every gate and wrapped tool). Who stands behind the step is JaiRA's, written down by whoever decided (`refusals.ts`, by the call's canonical input): the approval hub for the person, a stop, the app closing, a call that ended first or a host answering for nobody there; the permission functions for `smart` (with its reason) and any other function; the policy for a rule — the permission set's line or part, the built-in rules, the scopes, a person's earlier no remembered for longer than one call, the profile. The agent reads `Not run: …`, then who, why when known, `Nothing was <read | changed | run | fetched | searched | done>.`, and what it may do: `Not run: the person denied this call. Nothing was fetched. Do not make it again; carry on without it, or ask them what they want instead.` An approver nobody wrote down for says `this call was not approved`.
- **A rule's refusal is a step under the call**, as a function's verdict and the person's answer are: `check_permission` with `rule: true`, its `function` the rule's name in the conversation (`the permission set`, `the built-in rules`, `the scopes`, `your earlier answer`, `the conversation's mode`), coming to `deny` at once with the rule's reason (`CompilePolicyOptions.onRefused`, `recordRuleRefusal`). A refusal by a function or the person is not told: their own steps say it.
- **On screen (D+E).** Who refused a call is read off the steps under it, never off its result's words (`markRefusals`, `ToolEntry.refused`: `denied` by someone, or `not run` — an approval answered by nobody, or never answered by a call that has its end). A call that did not do its work FAILED, whatever stopped it: its row is red, its end mark says why — ✕ it broke, a lock it was denied, "–" nobody answered — and grey words before the time say who (`denied by the permission set`, `denied by you`, `denied by auto`, `not answered`). The step that denied it stays in the plain ink with a grey lock: `Denied by auto`, `Denied · by you`, `Denied by the permission set`; `Not answered` keeps its dash. The work summary counts the three apart: a chip carries ✕ for what broke, a red lock for what was refused and a red dash for what nobody answered, and is red for any; a row's pills read `1 failed`, `🔒 1 denied`, `– 1 not run`, a lone call's followed by who (`by the permission set`, `nobody answered`); a refused call's sentence is what it would have done (`Edit settings.json`, not `Edited`), a refused edit is not counted edited, and a call that did not run names no phase.

### Amended 2026-11-05: `chat/read-only-scratch` — read-only, with scratch space in the agent's own folder

The person, 2026-11-05: "make another default permission set: read-only-scratch which is like read only, but it provides the llm scratch space in its agent workspace … scratch space to write". It ships as `$SYSTEM/permission-sets/chat/read-only-scratch.json`, labelled `read-only, with scratch` and listed after `read-only`. Every line is `read-only`'s but `write_file` and `edit`, which refuse at `**` and allow at `$AGENT_WORKSPACE` (decision 0023 ruling 19), refusing every credential place there too — a refusal is never loosened into a question.

- **The writers are `implementation: "native"`.** JaiRA's own `write_file` and `edit` keep the workspace (0023 ruling 18) and would refuse the agent's folder whatever the line said, so the set hands Claude its own Write and Edit, kept and put to the gate per call (`askNatives`), with an allow rule for the folder alone; a write anywhere else reaches the gate and is refused there. They are never pre-approved (the place may narrow).
- **Codex is served ours.** A switch cannot be told where, so a native line with places keeps its sandbox shut and serves ours instead (§3.9). Until 2026-11-11 ours kept the workspace and Codex wrote nothing under this set; since 0023 ruling 18's amendment ours writes the calling agent's folder, so Codex writes in its declared one (`~/.codex/sessions`) and nowhere else. An agent that declares no workspace has no `$AGENT_WORKSPACE`, and writes nothing.
- **`chat_control` has no copy.** A control conversation holds no file tools, so its `read-only-scratch` would be its `read-only` under another name.
- **Amended 2026-11-11: Claude keeps its own Read beside them.** Claude's Edit and Write refuse a file its own Read has not read ("File has not been read yet"), and the set displaced Read with ours, so under it Claude could create a file and never change one: in t-elvj5dhzoy every update of its memory index was refused, and the Read it reached for next was "disabled for this session". Wherever a plan keeps an agent's own writer un-refused (`keepsOwnWriter`, any set, claude's `tools` channel only), it keeps that agent's reader too, put to the gate per call and judged by the `read_file` line at its places; ours is still served beside it. Since 0023 ruling 18's amendment of the same day JaiRA's own writers also write the agent's folder, so the native writers are no longer the only way there; the set keeps them, and Codex — served ours — now has its scratch in its declared folder too.

Tests: `permissionPresets` (the set is `read-only` line for line but the writers; their places), `runtime/test/readOnlyScratch` (Claude keeps Write and Edit, its rules name only its folder, Codex's sandbox stays shut, nothing pre-approved, a write judged at its place and by its agent).

### Amended 2026-11-05 (later): the conversation presets are at the top level, and `chat_control/` is `control/`

The person, 2026-11-05: "can we move the chat/* permission sets out of chat and into the global namespace so its just read-only.json? … sure, rename chat_control to control as well". So `$SYSTEM/permission-sets/{ask-first, read-only, read-only-scratch, auto, full}.json`, referenced as `$/permission-sets/read-only`, and `$SYSTEM/permission-sets/control/{ask-first, read-only, auto, full}.json`. `chat/session` names `$/permission-sets/ask-first`; `chat/control` names `$/permission-sets/control/ask-first`. This reverses §2's "a set lives in a bucket" for the top level only: buckets stay folders, and nest.

- **The top level is the bucket `""`.** A set there is named by its bare name (id `read-only`, `permissionSetIdAt`), the lister reads files directly in `permission-sets/`, the set browser's tree has them as the scope's own `sets`, and the picker's row for them is `top level`, first. A conversation opens on it (`DEFAULT_PERMISSION_SET_BUCKET`), and its standing layers are `permissions.layers[""]` — settings refused an empty bucket key before; now `""` means the top level, and an all-blank one is still refused.
- **Three names are reserved there.** A stack names a layer by id, and `tools`, `runtime` and `inline` are layers that are no file. Before, a set id always had a `/`, so a bare word was never a set; now `isPermissionSetId` says which is which, a reference to `$/permission-sets/tools` names nothing, the lister skips such a file, and saving one is refused (`permissionSetPlaceProblem`). In a bucket the names are free.
- **Migrated, not aliased** (no-back-compat rule; `permissionSetsMove.ts`). At each open, a layer root's own `permission-sets/chat/*` move up and `chat_control/*` into `control/` (a file whose new place is taken stays, and is logged), and the old references in its set files, workflows and settings are renamed, with the bucket keys `chat` → `""` and `chat_control` → `control`. A workspace's task files are renamed too, and a CONVERSATION that never picked a stack is given the renamed set its pinned snapshot names: a snapshot is frozen — its hash is its content — and the composer reads a conversation's bottom layer from it (`stackFormOf`'s `source`), so that conversation would otherwise name a file that is gone. Migration 32 renames the composer settings filed beside each turn's request, which a rewind or a fork takes back. History is left as it was: snapshots, the journal, tool output, the layer an old approval names.

Tests: `permissionSetsMove` (the moves and a taken place, workflows and settings with their bucket keys, a conversation's own stack and one given its snapshot's, a workflow task left alone, migration 32), `permissionSetBuckets` (the top level's row, the reserved names), and every listing of the shipped sets.

### Amended 2026-11-17: a generic CLI can be served its tools over the bridge, as codex is

The person, 2026-11-17, after the shipped sets began refusing writes to `.jaira/` and so refusing every generic CLI: "cant we do the MCP trick for the generic agents that we do with claude code?", and on the answer, "Yes, build it". A generic CLI declared channel `none` (§3), so a permission set that refused anything refused it; and every shipped set refuses something.

- **The registration says how, because JaiRA knows nothing of the binary.** `agents.genericCli[i].mcp` (`JairaGenericCliMcp`): `args`, `env` and a `config` file, filled per run with `{mcpUrl}`, the bridge's URL, and `{mcpConfig}`, the file's path; and `builtinsOff`, the person's statement that, started so, the binary has none of its own tools. JaiRA cannot check that statement; it is the person's, as `command` is.
- **Its own tools off, it is held as codex is.** A call held to a permission set runs bridged under `GENERIC_BRIDGED_TOOLS` — channel `switches`, no natives, no switches — so every tool the set holds is ours, served over the bridge, each call put to the gate there; its record says `policyEnforcement: "config"`. A call no permission set holds runs the binary as it always ran, with its own tools: such a state said nothing about tools, and the engine hands it only `show_artifact`, so bridging it would leave the agent unable to read a file. As a function, such a call is refused where the gate would not answer `allow` for `shell` — §8.2's start check, which now passes the `config` record, made where the call is known to be unheld.
- **Its own tools kept, it is still `none`.** The tools a state holds are served and a pre-approval of them travels; a set that refuses anything is refused as before.
- **A tool every state is granted is left out, not refused,** for a binary that cannot be served it: the engine grants `show_artifact` to every state, so refusing over it refused every generic run.
- **What ships.** `gemini-cli` and `opencode` are bridged, read from each version's own code (gemini-cli 0.68.0's bundle, opencode 1.19.6's binary), not run: neither binary was started, and neither is signed in here.
  - gemini-cli: our settings are its system file (`GEMINI_CLI_SYSTEM_SETTINGS_PATH`), which it merges after the person's and the workspace's; `tools.core: ["mcp_dai_*"]` registers none of its built-ins and lets our server's tools past the deny-everything rule a core list adds (which outranks a trusted server's allow); `--allowed-mcp-server-names dai` starts no other server, the person's or an extension's. It replaces the machine's real system settings file for the run.
  - opencode: `OPENCODE_CONFIG` names our file, `OPENCODE_DISABLE_PROJECT_CONFIG=1` keeps a repository's own `opencode.json` and `.opencode/` from re-allowing a tool, `--agent jaira` runs an agent of ours whose rules deny all but `dai_*`, and `OPENCODE_PERMISSION` applies the same rules after every file. A project's own opencode settings are not read for the run.
  - `antigravity-cli` and `muse-code` are not: it is not known whether either can be pointed at an MCP server with its own tools off.

Tests: `genericAgent` (the query's bridge, the refusal rule, held and unheld calls), `agentPermissionSet` (the route held to a set), `genericBridge.e2e` (a real process reading the file and calling the production bridge, an `allow` run, an `ask` put to the approver), `builtinAgents` (the shipped blocks), `shared` (the block's parse).

### Amended 2026-11-25: a line is read through the variables it sets, and its rows are drawn as they run

The person, 2026-11-25: "some environments use variables for parts of the command. I want you to resolve the variables when evaluating the command for permission", with `$e="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"; … & $e --headless …` — whose `& $e` asked as "what runs is decided when the line runs" — and "in the permission dialog, the run command should show the actual command, but the segments below should show the resolved command". Then, asked: resolve in every word; leave a secret-looking name alone; all three dialects; leave a value that is not certain unresolved.

- **A reference whose value is certain is its value** (`shellVariables.ts`), while the line is taken apart: the program, the paths and the places are judged on what runs. Certain is: assigned exactly once, at the top of the text (no block, branch, loop, pipeline, `&&` or `&`), as a literal — a quoted string, a POSIX word — whose own references are certain, before it is read; or, never touched by the line, an environment variable (`$env:X`, a POSIX `$X`, cmd's `%X%`) the environment holds. The environment is the task shell's for JaiRA's `shell` (decision 0030's), the agent's for Claude's own `Bash` and `PowerShell` (`CompilePolicyOptions.agentEnv`), none in WSL or a container.
- **Never read through:** a name that looks like a secret's (its value would be drawn); a variable the shell keeps (`$PWD`, `$_`, `$HOME` in PowerShell, `%ERRORLEVEL%`); a member or an index of one (`$e.Trim()`); anything on a text that can set variables a way this does not follow (`eval`, `read`, `source`, `Set-Variable`, `iex`, `[ref]`, `-OutVariable`, dot-sourcing, a `.ps1` it runs, cmd's `set`); a POSIX or cmd value unquoted that the shell would split, glob or read again as syntax.
- **A payload is a text of its own.** `powershell -Command "& $e"` hands the value the outer string expanded; `sh -c '$X'` reads `$X` in the environment it inherits, less any name the line around it sets.
- **The approval draws both.** `CommandApproval.variables` holds each reference read through, with its span. The line is drawn as written; each row is the part as it runs, the value where its reference was. Reference and value are highlighted alike in the part's hue — underlined where the entry matched — and say, pointed at, what they stand for (`$e = …`, `… ← $e`). Gallery: *Approve a command* › *Read through its variables*.

Tests: `shellVariables` (the three dialects, what is and is not certain, payloads, secrets), `approvalModel` (the rows and the line for the person's own line).

### Amended 2026-11-25 (later): an assignment reaches a program by the environment, not by its case

The person, 2026-11-25, asked why `E=/usr/bin/foo; $E` asked where `e=/usr/bin/foo; $e` did not: "why are we treating upper case differently than lower case?", then "yes, use the environment instead of case". A POSIX assignment that is not exported (`E=x`, `read E`, `local E=x`) changes what a program after it is handed only when the name is in the environment already. Without the environment, the parser had guessed that from the case — a program's variables upper case, a shell's own lower case — which asked for a scratch `E` and let `http_proxy=…; curl …` through.

- **The environment decides** (`reachesPrograms`): such an assignment is not vouched for when the environment the line runs in (the amendment above: the task shell's, or the agent's) holds the name, whatever its case — and is a shell's own otherwise. Where no environment is given (WSL, a container, the transcript), the case is still the guess, and the lower-case proxies (`http_proxy`, `https_proxy`, `ftp_proxy`, `all_proxy`, `no_proxy`, `rsync_proxy`) count as the environment's.
- **`export E` is an export** as `export E=x` is: `e=/x; export e; git status` sets `e` for git, and asks.

Tests: `shellVariables` (statements of assignments, with and without an environment), `policy` (the setting builtins).

### Amended 2026-11-25 (latest): setting an environment variable is a subject of its own, `set_env`

The person, 2026-11-25: "perhaps we should have a specific permission for 'override environment variable'? so that the permission layer can properly decide what the behavior should be?", then "yes, build it with set_env". A line that set a variable a program after it reads was a part nobody could vouch for: it asked on every line, no line of a set could answer it, nothing could be remembered, and no function was put to it.

- **`set_env NAME`, then `set_env`.** Every way a line sets a variable a program reads is a part of its own (kind `env`), its span the assignment and its underline the name: `export X=…` and `export X`, `declare -x`, `X=…` and `read`/`local`/`printf -v` where the environment holds the name (the amendment before), `X=1 cmd` and `env X=1 cmd` (for that one command), PowerShell's `$env:X = …` and a cmdlet that writes `env:X`, cmd's `set X=…`. The parser emits them beside the command; a harmless name (`TZ`, `LANG`, `CI`, …) is none. It is matched as `git commit` is matched under `git`: a line naming the variable (in any case), then the bare `set_env`, and remembered at those two widths. A permission function deciding one is handed the command `set_env` with the name as its subcommand.
- **Not "any other command".** `shell` does not answer for it, and a set that writes no `set_env` line asks about it whatever its `other` says — as every such line asked before; with no set judging the line, it asks too.
- **What makes a program run something else asks as a built-in** (`CONTROLLING_VARIABLES`): `PATH`, `LD_PRELOAD`, `DYLD_*`, `NODE_OPTIONS`, `PYTHONPATH`, `BASH_ENV`, `GIT_*`, `EDITOR`, the proxies, and the like. A line naming the variable (`"set_env PATH": "allow"`) may answer it; the bare `set_env` may not.
- **The shipped sets say so:** `read-only`, `read-only-scratch` and `improve/simulation` deny it, `ask-first`, `auto` and `full` ask, and each base set gives it its own mode.
- `hash -p` points a name at another binary and is still a part nobody can vouch for, as are `$function:`/`$alias:` and `Set-Alias`.

Tests: `shellVariables` (the requests each dialect emits), `policy` (the lookup, the built-in asks, the widths, a function's command), `powershellCommand`.

### Amended 2026-12-04: `du` is a listing

The person, 2026-12-04, after `read-only-scratch` refused `ls research | head -100; ls research | wc -l; du -sh research` as `shell`: "That command should be the directory list/glob permission". `ls`, `head` and `wc` were already `glob` and `read_file`; `du` was in no table, so it was a command like any other and fell to `shell`, which the read-only sets deny.

- **`du` is `glob`** on its operands, as `ls` and `tree` are: it reports the sizes of what it is given and writes nothing. `-d`/`--max-depth`, `-B`/`--block-size`, `-t`/`--threshold` and `--time-style` take a value that is not a place; `-X FILE` names a file it reads, so that value stays a place.

Tests: `policy` (`du` is the listing tool).

### Amended 2026-12-29: `full` lets a line set a variable, but for the ones that change what runs

The person, 2026-12-29, after `full` asked twice in one conversation about `$env:TOPODIFF_DATA='…'; npx …`: "Can we find a way to make sure that not all environment variables are marked as a security issue?" `full` allows any command and any script, so a question about a program's own variable protected nothing; of the 48 `set_env` questions kept in `command_log`, 43 were under `full`.

- **`full` writes `set_env: allow`, and `ask` for each of `CONTROLLING_VARIABLES` by name** (`PATH`, `NODE_OPTIONS`, `GIT_*`, the proxies, …), as `security/standard` does. It stands on `security/guarded` alone, which names no variable, so the bare `allow` without them would have let `PATH` through too.
- **The other sets are as they were:** the read-only sets and `improve/simulation` deny, `ask-first` and `auto` ask.
- A layer that allowed `set_env` at a place over `full` no longer reaches those names there: the line naming the variable is the more specific. `"set_env PATH": "allow"` says so again.

Tests: `policy` (`full`'s answer for a program's own variable, and for every one of `CONTROLLING_VARIABLES`).

### Amended 2026-12-29 (later): a variable is read as each value it may have

The person, 2026-12-29, of eight questions in one conversation about `$edge = @("…\msedge.exe","…\msedge.exe") | ? { Test-Path $_ } | Select -First 1; & $edge …`: "I thought that we added a way to resolve variables in powershell scripts, no? If not, I think we should do that to know what is actually being executed". The amendment of 2026-11-25 reads a variable only where its value is certain, and which path exists is not.

- **Each variable has the list of every value the line may give it** (the person, the same day: "we should maintain a list of all possible values for the variable, so we should know what the options are and then we fall back to using the strictest possible permission for all options"). The line is judged once for each value (`readingsOf`), and may run only if every reading may: the strictest reading's answer is the line's.
- **Every place that sets it counts,** in a branch, a loop or straight on, before the reference or after it (a loop brings it back). A place gives values that can be read off it: a literal or a number; one picked from a written list by `Select-Object -First 1` or `-Last 1`, after any `Where-Object { … }`; `if (…) { 'a' } else { 'b' }`; strings put together with `+`; `Join-Path`; the items a `foreach` walks, written there or held by a variable; and in POSIX an assignment, `export`, and `for … in …`. One variable's values may be made of another's: the line is looked at until the lists stop growing.
- **A list holds only when every place was read.** One that was not (`$b = git branch --show-current`, `$i++`, `Set-Variable`, a parameter) leaves the variable unknown, for the next amendment to answer.
- **What it is before anything sets it is on the list** — empty, or the environment's in POSIX — unless a place that surely ran set it: straight on, or in every branch of an `if` with an `else`. `& $e` empty runs nothing; `"$e\*"` is `\*`, and is judged there; `$e` alone is no argument.
- **Past 64 readings** the variable of the most values is taken as unknown, then the next.
- **The approval has a row for each value.** `CommandPart.variables` holds what that row was read through; the line's own reference says every value, joined by "or". A part every reading holds alike is one row, and a backgrounded line's own part is one, the strictest.
- **Only the judge reads it so.** `takeApart` — the transcript, the change log — leaves such a variable undecided.
- **A parameter is not the variable of its name outside:** `$x = 'ls'; & { param($x) & $x } rm` was read as running `ls`.

Tests: `shellVariables` (the forms, the empty pick, what stays undecided, the limit), `policy` (the strictest value decides wherever it is in the list, places, the parts), `approvalModel` (a row for each).

### Amended 2026-12-29 (later still): an argument nobody knows takes the strictest line it could match

The person, 2026-12-29: "if an unknown argument exists, then we should look at the existing rules which match the known arguments and take the most strict one. e.g. 'node $file' would look at the 'node' rule and all sub rules, 'git push $x' would look at 'git push' and all sub rules of that". Before, an unknown word in the subcommand's place asked whatever the set said (`msedge $url` as much as `git $x`), and one anywhere else was not looked at (`git push $x` was `git push`, though `$x` could be `--force`).

- **A part takes the strictest of** what the lines matching it as written answer, and what each line an unknown word COULD make it match answers (`possibleCommandEntries`). From the first unknown word on anything may follow. What is written of a word counts: `git re$x` could be `git reset`, not `git push`.
- **This is for a word whose values are not listed** (the amendment above). **A refusal it could match refuses:** under `full`, which stands on `security/guarded`, `$b = git branch --show-current; git push origin $b` is refused, since `$b` could be `--force`. The reason names the line and the word, and says to write the value out.
- **A word is no flag where it cannot be one:** after `--`, as the value of a program's own `-C`, with something else written before it (`HEAD:$branch`), or in a cmdlet, which binds a variable as a value unless it is splatted.
- **An unknown file handed to an interpreter** (`node $file`) is `script`, after the program's lines.
- **No program is special** (the person: "you shouldnt need to know anything about the specific commands. i.e. for `docker $x` you simply iterate the rules to see what rules match"): `docker $x`, `npm $x`, `systemctl $x` and `schtasks $x` take the strictest of the lines naming them, else the shell's. So a line about what a subcommand would have made it — `control_service` for `systemctl stop`, `script` for `npm run`, `shell --untracked` for `setsid` — does not speak for it. `security/guarded` therefore also names the subcommands that start an untracked process: `schtasks /create`, `wmic process call create` and `launchctl submit` are `deny`, so `schtasks $x` is refused. Only a program itself unknown (`& $x`) still asks as "what runs is decided when the line runs".
- **Places are never guessed:** a line that could match answers at the places the part is known to be about, as any line does.
- **The same goes for** the `shell --run_in_background` and `shell --untracked` lines, and for a refusal kept for this run.
- **A word past an unknown one is not the subcommand:** `git $x status` does not match `git status`.

Tests: `policy` (the strictest line, what a word can still be, where it is no flag, what still asks, the reason, answers for this run, background starts).

### Amended 2026-12-29 (last): a function's parameters are what its calls hand it

The person, 2026-12-29, of a line that asked with "command could not be parsed ('function' is not modelled)": "should we fix this?", then "the full fix for both makes sense. that being said, I thought we already handled situations like this […] Didnt we essentially accumulate all commands and all possible completions of those commands to check what permission to use? With that, what does some separate rule here add?" It added nothing but a question. A function's body was judged where it was written already; its parameters were the one kind of variable the lists of the amendments above left out.

- **Each call is a place that sets the parameters,** all of them together: `function f($p) { rm $p }; f a; f b` is read once for each call, so sixty calls of three parameters are sixty readings. A call may be made of a loop's variable or of another function's parameters. `function` and `filter` no longer leave a line unparsed; `class`, `enum`, `workflow` and `configuration` still do.
- **PowerShell binds them as it does:** by name or the start of one, then in order, a default where one is a literal, the rest `$args` (also `$args[0]`, `@args`). **POSIX** has `$1`…, `"$@"`, and `local x=$1`, for `f() { … }` and `function f { … }` alike.
- **Unknown, so the strictest line it could match,** when nothing is seen to call the function; when a call is not followed (`& $x`, a splat, an alias, `eval`, `export -f`); when the body changes the parameter (`shift`, `$p = …`); when a type or an attribute may change it; and from the first unquoted glob or unknown word of a POSIX call on.
- **A call that surely runs the function is no request:** `function git { ls }; git push --force` runs `ls`. It stays one when the function is defined in a branch, when an alias of the name comes first (`r`), and in a block that runs in another session (`Start-Job { … }`).
- **A body acts where it is called.** On a line that changes directory after defining a function, its body is judged in every directory the line is in from there on; past one that changes directory itself, everything is judged in every directory the line is ever in. The strictest answer decides.

Replayed over 6,779 logged commands: of the 94 that define a function, 47 no longer ask under `full` (the other 47 set `PATH` or call `r`), `read-only` lets through 5 that only read, and no other line changed.

Tests: `shellVariables` (the calls, the binding, what stays unknown, both shells), `powershellCommand`, `policy` (the strictest call decides, the directories).

### Amended 2026-12-30: an answer is about the permission and the place, not the tool

The person, 2026-12-30: "we are currently designing the permission system around resource + access which then maps to tool calls, but when the LLM makes a tool call which maps back to a permission which asks, the user only answers for the tool, not for the resource+permission". A person who allowed `sed` in `src` was asked again for `tee` in `src`.

**The permission model is unchanged.** An answer is a few of the set's own lines at a place, which is what the board writes already.

- **A part says what it needs** (`commandParts.ts`). A command that reads and writes files is a part for each permission it needs, at the files it needs it for: `sed -i` reads and writes; `python gen.py` reads `gen.py` besides running it. `needOf` ties them to the command. A line that names the program still answers for all of it.
- **`permissionAnswers.ts` is the one expansion.** `permissionChoicesOf(part)` offers what was asked for, narrower (only this program) and wider (all file access); `wheresOf(part)` its places; `linesOfAnswer(part, answer)` the lines. What a conversation keeps, what a permission set is given and what `Show rules` prints are all that one result, worked out by the host from the part it recorded, so a screen cannot write a line the part did not offer.
- **An answer is kept for the conversation**, meaning the task: a new turn no longer empties it, and it is read back from the record in a new process. The person lets go of it in the composer. A permission set is changed only when one is picked.
- **A row can be left to a function** (`continue`): the function then decides this call and the ones after it. Code nobody could read is never handed to one.
- **`$UNPROTECTED` is a branch place** (the person: "there should also be a scope "for any non-protected branch" and also a way to manually define … what a protected branch is"). It covers every branch the project does not protect: the default branch, those GitLab or GitHub protects where this machine is signed in, and `permissions.protectedBranches.also`. It is read as each push is judged. While a source that is on has not answered, it matches nothing and the push asks (`protectedBranches.ts`).
- **A command JaiRA does not know can be described** (`permissions.commands`, `commandUses.ts`): which of its words are files it reads, writes or runs. A description allows nothing; it only lets the call be asked about by the permissions its files need. A call it does not cover is a program again.

- **Their screens.** A command is described in a window opened from its approval, for the conversation unless a person picks the project or every project; Settings → Tools lists what was described, and has the protected branches. Both sections write the page's own layer and never clear a stronger one, as other settings do: a change on Shared must not drop what a project protects.

Tests: `permissionAnswers`, `commandNeeds`, `describedCommands`, `protectedBranches` (runtime), `commandUses`, `protectedBranches` (shared), `approvalModel` (the card), `describeModel`, `protectedBranchesModel` (the screens). Seen in Electron and the Windows app with `packages/app/shots/approval-card.mts` and `describe-command.mts`.
