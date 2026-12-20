/**
 * Every tool JaiRA can gate, what it does, and what the agents call it — the one table.
 *
 * There were three lists of tools before this and they disagreed. `JAIRA_TOOLS` in the runtime named
 * three; the composer rendered those three and offered a fourth choice called "default" that was not
 * a tool at all; and a delegated agent turned up with a dozen built-ins nobody had written down, so a
 * `read-only` state watched `Glob`, `Grep` and `Read` run twenty times without a prompt — not because
 * the gate failed, but because a tool the gate has never heard of cannot be classified, and an
 * unclassifiable tool is escalated or waved through, never decided.
 *
 * So this is the vocabulary, in `shared`, because all four consumers need the SAME answer:
 *
 *  - the runtime registers implementations for these names;
 *  - the permission menu draws them, grouped by {@link ToolCategory};
 *  - a permission set is a map over them (`permissionSets.ts`, decision 0007);
 *  - each agent executor says which of ITS tools is which of these (`agentTools.ts`) — the table
 *    holds no agent's names, and stays the one standard list.
 *
 * ## Categories are derived, never stored
 *
 * A category has no setting of its own. It SHOWS the setting of what is under it — every child the
 * same means the category reads as that, and anything else reads as `custom`. That keeps one map on
 * disk (`permissions.tools`) and keeps the menu from growing a precedence chain between a category, a
 * tool and a preset, which is three places for one answer to come from.
 *
 * ## `other` is not `default`
 *
 * They are different questions and the distinction is the whole reason an agent's built-ins were
 * ungoverned. `default` is what a KNOWN tool falls back to when nobody has set it — the base of the
 * table below. `other` is what happens to a name that is not in the table at all: an agent's built-in
 * we have not modelled, an MCP tool from someone else's server, anything that appears at runtime.
 * With only `default`, "I have not decided about `write_file` yet" and "I have never heard of this
 * tool" resolved to the same answer, and one of those deserves to be `deny`.
 */

/** The groups a permission menu shows. Hard-coded: these are a taxonomy, not data. */
export type ToolCategoryId = "files" | "execution" | "system" | "web" | "git" | "ci" | "tasks" | "mcp";

export interface ToolCategory {
  id: ToolCategoryId;
  label: string;
  /** One line under the heading — what saying "allow" to the whole group would mean. */
  hint: string;
}

export const TOOL_CATEGORIES: readonly ToolCategory[] = [
  { id: "files", label: "File permissions", hint: "reading, searching and changing files in the workspace" },
  { id: "execution", label: "Execution", hint: "running commands on this machine" },
  // Decision 0019: the machine the engine runs on and its desktop, each area a look and a change.
  { id: "system", label: "System", hint: "this machine and its desktop: processes, services, software, settings, the clipboard, apps and the screen" },
  { id: "web", label: "Web", hint: "reaching the network" },
  // Decision 0010 §1: the repository's forge, reached through the connection signed in on Connections.
  { id: "git", label: "Git", hint: "the repository and its merge requests, through the connection signed in on Connections" },
  // Decision 0016: the pipelines that ran on the repository's commits — CI, not git.
  { id: "ci", label: "CI", hint: "the pipelines that ran on the repository's commits, through the same connection" },
  // The workflow tools of decision 0005 §3 — all of what `control/*` holds, and part of every top-level set.
  { id: "tasks", label: "Tasks & workflows", hint: "starting, moving and answering tasks" },
  { id: "mcp", label: "MCP", hint: "tools served by connected MCP servers" },
];

/**
 * The glyph a tool is drawn with wherever a call to it is shown. Named here, drawn by the app's icon
 * set, which fails to compile if it cannot draw one of these.
 */
export type ToolIconName = "read" | "search" | "write" | "terminal" | "system" | "web" | "git" | "workflow" | "artifact" | "agent" | "tool";

/**
 * The kinds of PLACE a line's decision can be narrowed to (decision 0023 §3.1): a path on the disk, a
 * site on the network, a branch, a repository on the forge (`owner/name`), a workflow id, a host a
 * runner reaches (`runner:ssh`) — and what the System tools act on: a program (a process's, an app's
 * or a window's, by name), a service, a package of installed software (`Git.Git`), a part of the
 * machine (an `area`: `logs/System`, `registry/HKCU/Software/x`, `environment/PATH`, written as a
 * path is), whose it is (an `owner`: `session`, `jaira`, `user`, `system`, `account:<name>`),
 * which machine (`machine`, by its name in Settings → Machines), what is done to it (an `action`:
 * `stop`, `lock`, `uninstall`), and the package manager that does it (`manager`).
 */
export type PlaceKind =
  | "path"
  | "site"
  | "branch"
  | "repository"
  | "workflow"
  | "program"
  | "host"
  | "area"
  | "package"
  | "service"
  | "owner"
  | "machine"
  | "action"
  | "manager";

/** Every kind of place, for a reader that checks a word against them. */
export const PLACE_KINDS: readonly PlaceKind[] = ["path", "site", "branch", "repository", "workflow", "program", "host", "area", "package", "service", "owner", "machine", "action", "manager"];

export interface ToolSpec {
  /** The LOGICAL name — what a workflow authors, what a policy is written against. */
  name: string;
  /** The short word the permission menu lists it under. */
  label: string;
  /**
   * What a PERSON calls a call to it — "List merge requests" — on a transcript's row, where the name
   * the agent called (`mcp__dai__list_merge_requests`) is transport, not a word anybody reads.
   */
  title: string;
  icon: ToolIconName;
  category: ToolCategoryId;
  /** What granting it actually lets the model do, in one line, for the menu. */
  hint: string;
  /**
   * Which of this tool's arguments name a PLACE — what a scope table is resolved against.
   *
   * In the table rather than beside the implementations because it is the same fact the tool's
   * `inputSchema` states, and a permission that read it from a second list would drift from the tool
   * the day somebody renamed an argument. A tool with none is not about a place at all.
   */
  pathArgs?: readonly string[];
  /** The same, for arguments naming a URL — the web tools scope by those instead. */
  urlArgs?: readonly string[];
  /**
   * The KIND of place a call to this tool is about (decision 0023 §3.1): what a place map on its line
   * names, and how `places.ts` matches and ranks one. Beside {@link pathArgs} and {@link urlArgs},
   * which say where in the call the place is read; this says what kind of thing it is, which is what
   * the matcher, the card and the dialog need to know to read and offer one.
   *
   * Absent for a tool whose calls name no place (`web_search`: a query is no place; `read_system`), and
   * a place map on such a line is refused by the linter. Command lines, `script` and `runner:*` are not
   * tools and have no spec — `placeKindOf` in `places.ts` answers for every subject.
   */
  scope?: PlaceKind;
  /**
   * For a tool whose {@link scope} is no path or site: the arguments that name its place — the branch
   * `git_push` pushes, the state `start_task` starts, the service `control_service` acts on — read by
   * `callPlacesOf` (`places.ts`), as {@link pathArgs} and {@link urlArgs} are for the others. Absent, or
   * not given on a call, and the call names no place: the line's own mode answers, or the line below it
   * (decision 0023 §3.4) — `git_push` with no `branch` pushes the current one, which only the forge
   * knows, and a merge request's tools name a number, not a repository.
   */
  placeArgs?: readonly string[];
  /**
   * For a tool whose {@link scope} is `program`: the arguments that name a running process by its pid
   * (`stop_process`'s `pid`). A pid is no program, so the call is about the program the process IS,
   * read off the machine when the call is judged (`PlaceOptions.programOfPid`, `places.ts`); a process
   * whose program cannot be read matches only `**`.
   */
  pidArgs?: readonly string[];
  /**
   * For a tool whose {@link scope} is `program`: the arguments that name a window on the desktop
   * (`screenshot`'s `window_id`). The call is about the program the window belongs to, read off the
   * machine when the call is judged (`PlaceOptions.programOfWindow`); a window that cannot be read
   * matches only `**`.
   */
  windowArgs?: readonly string[];
  /**
   * For a tool whose {@link scope} is `program`: the argument holding input steps (`control_input`'s
   * `steps`). Keys go to the window that has the keyboard, so a call of only keyboard steps is about
   * that window's program, read off the desktop when it is judged; a pointer step goes to whatever window
   * is under the pointer as it runs, which nobody can say beforehand, so a call with one is about no one
   * program, and only `**` answers it.
   */
  inputArgs?: readonly string[];
  /**
   * The OTHER kinds of place a call's resources have, beside {@link scope} (decision 0023 §3.1, amended
   * 2026-11-23): a process has a program (its {@link scope}), and an owner and a machine too. A line
   * writes a rule map per kind — `{ "owner": { "session": "allow" }, "program": { "node": "allow" } }`,
   * kept as `owner=session` and `node` — and a resource is answered by the strictest of its kinds'
   * answers: every kind must allow it. What the agent asked for (`list_processes`' `scope`, its
   * `name` filter) only narrows what it touches; it is never what a permission matches.
   */
  dimensions?: readonly PlaceKind[];
  /**
   * True for a tool that LISTS resources (`list_processes`, `list_windows`): it is not judged by what
   * it asked for, but its answer is filtered — each row it would show judged as a resource, the ones the
   * set refuses left out, the ones it asks about put to the person once.
   */
  lists?: true;
  /**
   * For a tool whose {@link scope} is `path`: a call naming none of {@link pathArgs} is about no path,
   * rather than the project root (`write_clipboard` with only `text` reads no file).
   */
  pathOptional?: true;
  /**
   * True when JaiRA has no implementation of its own, so `app` is not a choice that can be made.
   *
   * Listed anyway, and that is the point: a tool we cannot SERVE is still a tool we can GOVERN. The
   * agent has one, it will use it, and the only way to say anything about that is to have a name for
   * it here.
   */
  nativeOnly?: boolean;
  /**
   * True when the agent's own tool doing this job must never run, so `native` is not a choice that can
   * be made: `show_artifact`, whose counterpart in Claude Code publishes to claude.ai (decision 0020).
   *
   * The counterpart is still declared, which is what displaces it. This says only that nobody can keep
   * it: the composer is offered no pick (`nativeNamesByRoute`), and an entry recording one is not honoured
   * (`planAgentTools`).
   */
  appOnly?: boolean;
  /**
   * Available whether or not anybody granted it — the tool list does not decide this one.
   *
   * Reserved for a tool that adds no CAPABILITY: `show_artifact` writes only under the task's own
   * artifact directory and cannot address anything else, so a state that omits it is not making a
   * decision about reach, it simply never thought about drawing. Leaving it to the list means a
   * conversation asked for a mockup gets HTML pasted into the answer instead, which is what
   * happened — the model had no other way to hand a picture over.
   *
   * Two things this deliberately is NOT. It is not exemption from the gate: the mode still resolves,
   * and the size rule on `CONTENT_TOOLS` still asks before a huge one. And it is not immunity from an
   * EXPLICIT `deny` — an author who names this tool and refuses it has decided, and an omission is
   * the only thing being overridden here. Refused at every place, it is not handed over at all
   * (`planAgentTools` for a chat, `grantAlwaysGrantedTools` for a run): a model is shown every tool it
   * is handed, and a server that takes no structured answer beside a tool (`llama-server`) would
   * otherwise fail a structured state over a tool its author had already refused.
   */
  alwaysGranted?: boolean;
  /**
   * NAMED, and not yet SERVED: the tool is in the standard list so a permission set can hold it, the menu
   * can draw it and the linter knows the name — and nothing registers an implementation for it yet.
   *
   * Everything that would HAND a tool to somebody skips one marked this way, in one place each:
   * `offeredTools` (so lowering never writes it into the `tools` list the engine resolves against
   * the registry, and `viewOfPermissionSet` never sees it held), `planAgentTools` (never injected), and
   * `JAIRA_TOOLS` in the runtime (never registered, wrapped, or asserted against an implementation).
   * Its MODE still travels — a mode for a name nothing calls is inert — so the day the tool is
   * implemented, deleting this mark is the whole change.
   *
   * The workflow tools of decision 0005 §3 carried it until step 6 built them, and `wait_for_event`
   * (decision 0010 §1) until the event hub that serves it was built, and the System tools (decision
   * 0019) until `runtime/systemTools.ts` served them. Nothing carries it today.
   */
  unserved?: true;
  /**
   * The arguments a line of this tool can be REFINED by (decision 0032, ruling 1a), by argument name —
   * as a command's line is refined by its subcommand and flag (decision 0007 §4): `shell
   * --run_in_background`, `list_processes --scope=user`, `stop_process --scope=group --group=docker`.
   * What a flag line is and how a call is matched to one is `toolFlags.ts`.
   *
   * Only an argument named here can be written on a line: a set that names another is refused, with the
   * spelling the tool offers. Absent, the tool's line cannot be refined, and `tool --x` is read as a
   * command line, as it always was — which is what keeps `grep --include` a command of the program
   * `grep` and not a flag of the tool.
   */
  flags?: Readonly<Record<string, ToolFlagSpec>>;
}

/**
 * One argument a tool's line can be refined by (decision 0032, ruling 1a):
 *
 *  - `boolean`: written `tool --name`, matching a call that passes `name: true`;
 *  - `choice`: written `tool --name=value`, one of `values`; a call that leaves the argument out has
 *    the tool's `default`, and is matched as if it had passed it — `list_processes` with no `scope` is
 *    `list_processes --scope=session`;
 *  - `text`: written `tool --name=value`, any value without whitespace; matched as written, ignoring case
 *    (a user group on Windows is `Administrators` or `administrators`).
 */
export type ToolFlagSpec = { type: "boolean" } | { type: "choice"; values: readonly string[]; default?: string } | { type: "text" };


/**
 * The table.
 *
 * Ordered within a category by how ordinary the tool is, because that is the order somebody scans
 * looking for the one they are about to grant.
 */
export const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: "read_file",
    label: "read",
    title: "Read file",
    icon: "read",
    category: "files",
    hint: "read a file in the workspace",
    pathArgs: ["path"],
    scope: "path",
  },
  {
    name: "glob",
    label: "glob",
    title: "Find files",
    icon: "search",
    category: "files",
    hint: "list files matching a pattern",
    pathArgs: ["path"],
    scope: "path",
  },
  {
    name: "grep",
    label: "grep",
    title: "Search files",
    icon: "search",
    category: "files",
    hint: "search file contents for a pattern",
    pathArgs: ["path"],
    scope: "path",
  },
  {
    name: "edit",
    label: "edit",
    title: "Edit file",
    icon: "write",
    category: "files",
    hint: "replace exact text in an existing file",
    pathArgs: ["path"],
    scope: "path",
  },
  {
    name: "write_file",
    label: "write",
    title: "Write file",
    icon: "write",
    category: "files",
    hint: "create a file, or replace one whole",
    pathArgs: ["path"],
    scope: "path",
  },
  {
    name: "show_artifact",
    label: "show",
    title: "Show artifact",
    icon: "artifact",
    category: "files",
    /*
     * ALWAYS GRANTED, and it is the confinement above that pays for it.
     *
     * The tool list answers "what may this agent reach", and this tool reaches nothing a state could
     * want to withhold — it produces a new file under the task's own artifact directory and cannot
     * address anything else. So its absence from a list is never a decision, only an omission, and
     * honouring the omission costs the thing the tool exists for: a conversation asked for a mockup
     * pastes 29k characters of HTML into its answer, because that is the only way left to hand a
     * picture over. See {@link ToolSpec.alwaysGranted} for what this does not exempt it from.
     */
    alwaysGranted: true,
    appOnly: true,
    hint: "produce something to look at — a page, a document, a design canvas",
    // Decision 0020: it READS the files it publishes (`file_path`, a canvas's `root`) and adds a version
    // to the task's own store — so the paths it names answer to the file rules, as a read's do. Each file
    // it reads is also judged at `read_file`'s line (amended 2026-11-05: `publishedReadsOf`, judged in
    // `placeNarrowingFor`); text sent in the call reads nothing.
    pathArgs: ["file_path", "root", "path"],
    scope: "path",
    // Claude Code declares one: its own `Artifact`, which publishes to claude.ai (`CLAUDE_TOOLS`), and
    // which this displaces wherever it is held - always, since it is always granted.
  },
  {
    name: "shell",
    label: "shell",
    title: "Run command",
    icon: "terminal",
    category: "execution",
    hint: "run shell commands, under the policy",
    pathArgs: ["cwd"],
    // Where a line runs, and every path a part of it names as a file tool (decision 0023 §3.1).
    scope: "path",
    // Decision 0032: a line started to keep running is a permission of its own, `shell --run_in_background`.
    // `shell --untracked`: a line that starts a process out of every tree JaiRA follows (`setsid`, `schtasks
    // /create`, `crontab`) — no call argument, read off the line itself; `shell --untracked schtasks` names one.
    flags: { run_in_background: { type: "boolean" }, untracked: { type: "boolean" } },
  },
  // The System tools (decision 0019, `runtime/systemTools.ts`): the machine the engine runs on and its
  // desktop, in the areas of {@link SYSTEM_AREAS} — each area's look, then its change. Each is scoped by
  // the RESOURCES it touches (decision 0023 §3.1, amended 2026-11-23): a process, a window, a service, a
  // package, a setting, the machine itself — each with its kinds of place (`scope`, then `dimensions`),
  // answered by the strictest of them. A list is filtered to what the set allows (`lists`); what cannot
  // be filtered — a picture of a whole display, a shell's `ps aux` — takes the strictest answer of
  // everything it could touch.
  { name: "read_system", label: "read_system", title: "Read the system", icon: "system", category: "system", hint: "what the machine is: its OS, hardware, disks, network, users and logs", scope: "area", dimensions: ["machine"] },
  { name: "power", label: "power", title: "Power", icon: "system", category: "system", hint: "restart, shut down, sleep, sign out or lock the machine", scope: "action", dimensions: ["machine"] },
  { name: "list_processes", label: "list_processes", title: "List processes", icon: "system", category: "system", hint: "the programs running on this machine, and what each is using", scope: "program", dimensions: ["owner", "machine"], lists: true },
  { name: "stop_process", label: "stop_process", title: "Stop process", icon: "system", category: "system", hint: "stop a running program", scope: "program", pidArgs: ["pid"], dimensions: ["owner", "machine", "action"] },
  { name: "read_process", label: "read_process", title: "Read process output", icon: "system", category: "system", hint: "what a running program has printed: whole for what this session started, from the first read for the rest", scope: "program", pidArgs: ["pid"], dimensions: ["owner", "machine"] },
  { name: "wait_process", label: "wait_process", title: "Wait for process", icon: "system", category: "system", hint: "wait until a running program exits, or prints what is asked for (\"until ready\")", scope: "program", pidArgs: ["pid"], dimensions: ["owner", "machine"] },
  { name: "list_services", label: "list_services", title: "List services", icon: "system", category: "system", hint: "the machine's services, and whether each is running", scope: "service", dimensions: ["machine"], lists: true },
  { name: "control_service", label: "control_service", title: "Control service", icon: "system", category: "system", hint: "start, stop, restart, enable or disable a service", scope: "service", placeArgs: ["name"], dimensions: ["machine", "action"] },
  { name: "list_programs", label: "list_programs", title: "List programs", icon: "system", category: "system", hint: "what is installed: programs, packages and modules", scope: "package", dimensions: ["machine"], lists: true },
  { name: "install_program", label: "install_program", title: "Install program", icon: "system", category: "system", hint: "install, update or remove a program, a package or a module", scope: "package", placeArgs: ["id"], dimensions: ["machine", "action", "manager"] },
  { name: "read_settings", label: "read_settings", title: "Read settings", icon: "system", category: "system", hint: "the machine's settings: the registry, preferences, environment, time and time zone", scope: "area", dimensions: ["owner", "machine"] },
  { name: "write_settings", label: "write_settings", title: "Change settings", icon: "system", category: "system", hint: "change a setting of the machine", scope: "area", dimensions: ["owner", "machine", "action"] },
  { name: "read_clipboard", label: "read_clipboard", title: "Read clipboard", icon: "system", category: "system", hint: "what is on the clipboard", scope: "machine" },
  { name: "write_clipboard", label: "write_clipboard", title: "Write clipboard", icon: "system", category: "system", hint: "put text or an image on the clipboard", scope: "path", pathArgs: ["image_path", "files"], pathOptional: true, dimensions: ["machine"] },
  { name: "list_windows", label: "list_windows", title: "List windows", icon: "system", category: "system", hint: "the apps and windows open on the desktop", scope: "program", dimensions: ["owner", "machine"], lists: true },
  { name: "open_app", label: "open_app", title: "Open app", icon: "system", category: "system", hint: "launch an app, open a file or a link in its app, focus or close a window", scope: "program", placeArgs: ["app"], windowArgs: ["window_id"], dimensions: ["owner", "machine", "action", "path", "site"] },
  { name: "screenshot", label: "screenshot", title: "Take screenshot", icon: "system", category: "system", hint: "a picture of the screen, or of one window", scope: "program", windowArgs: ["window_id"], dimensions: ["owner", "machine"] },
  { name: "control_input", label: "control_input", title: "Control mouse & keyboard", icon: "system", category: "system", hint: "move and click the mouse, scroll, type and press keys", scope: "program", inputArgs: ["steps"], dimensions: ["owner", "machine", "action"] },
  {
    name: "web_fetch",
    label: "fetch",
    title: "Fetch page",
    icon: "web",
    category: "web",
    hint: "fetch a URL and read what comes back",
    urlArgs: ["url"],
    scope: "site",
  },
  {
    name: "web_search",
    label: "search",
    title: "Search the web",
    icon: "web",
    category: "web",
    hint: "search the web",
  },
  // The Git tools (decision 0010 §1, renamed by 0016): the repository and its merge requests on the
  // forge of the workspace's own git remote, through the connection signed in for its host
  // (`runtime/gitTools.ts`). Named for what each acts on; `git_merge` and `git_push` are git's own verbs
  // done on the forge. The readers first, then what leaves the machine.
  { name: "list_merge_requests", label: "list_merge_requests", title: "List merge requests", icon: "git", category: "git", hint: "this repository's merge requests, by state, author, branch", scope: "repository" },
  { name: "read_merge_request", label: "read_merge_request", title: "Read merge request", icon: "git", category: "git", hint: "one merge request: description, state, threads, comments, approvals, its latest pipeline", scope: "repository" },
  { name: "open_merge_request", label: "open_merge_request", title: "Open merge request", icon: "git", category: "git", hint: "push the branch and open (or update) its merge request", scope: "repository" },
  { name: "comment_merge_request", label: "comment_merge_request", title: "Comment on merge request", icon: "git", category: "git", hint: "comment on a merge request, reply in a thread, resolve it", scope: "repository" },
  { name: "git_merge", label: "git_merge", title: "Merge", icon: "git", category: "git", hint: "merge a merge request", scope: "branch" },
  { name: "close_merge_request", label: "close_merge_request", title: "Close merge request", icon: "git", category: "git", hint: "close a merge request without merging", scope: "repository" },
  { name: "git_push", label: "git_push", title: "Push branch", icon: "git", category: "git", hint: "push the current branch with the connection's credentials", scope: "branch", placeArgs: ["branch"] },
  // The CI tools (decision 0016, `runtime/ciTools.ts`): pipelines, their jobs, and what the jobs left.
  // Reads only — a download is kept with the task, never in the workspace.
  { name: "list_pipelines", label: "list_pipelines", title: "List pipelines", icon: "git", category: "ci", hint: "the pipelines of a merge request, a branch or a commit", scope: "repository" },
  { name: "read_pipeline", label: "read_pipeline", title: "Read pipeline", icon: "git", category: "ci", hint: "one pipeline: its jobs and why each failed, its artifacts, its test counts", scope: "repository" },
  { name: "read_pipeline_job", label: "read_pipeline_job", title: "Read pipeline job", icon: "git", category: "ci", hint: "one job: the machine it ran on, its steps, why it failed, its artifacts", scope: "repository" },
  { name: "download_pipeline_artifact", label: "download_pipeline_artifact", title: "Download pipeline artifact", icon: "git", category: "ci", hint: "keep a job's log, a report or its files with the task, to read", scope: "repository" },
  // Served by the event hub (decision 0010 §2–3, `runtime/eventHub.ts`): any event — the remote's or JaiRA's own —
  // so it sits with the tasks and workflows rather than with git (decision 0016 §5).
  { name: "wait_for_event", label: "wait_for_event", title: "Wait for an event", icon: "workflow", category: "tasks", hint: "wait for an event — a push, a merge request, a pipeline, a task's end — or its timeout" },
  // The workflow tools (decision 0005 §3): the host's own operations, offered to a conversation.
  // `control/*` holds nothing else; the top-level sets hold them beside the project's tools. Served since
  // step 6 (`runtime/workflowTools.ts`, over the host the app lends) — the `unserved` mark they
  // carried until then is gone, and deleting it was the whole change here.
  { name: "list_workflows", label: "list_workflows", title: "List workflows", icon: "workflow", category: "tasks", hint: "list workflows, and what a state takes and produces" },
  { name: "start_task", label: "start_task", title: "Start task", icon: "workflow", category: "tasks", hint: "start a task in a workflow, or a subagent, from this conversation", scope: "workflow", placeArgs: ["state"] },
  { name: "move_task", label: "move_task", title: "Move task", icon: "workflow", category: "tasks", hint: "move a task to another state — forward, backward or across workflows", scope: "workflow", placeArgs: ["to"] },
  { name: "list_tasks", label: "list_tasks", title: "List tasks", icon: "workflow", category: "tasks", hint: "what was started here, where each stands and what it produced" },
  { name: "answer_question", label: "answer_question", title: "Answer question", icon: "workflow", category: "tasks", hint: "settle a question a task is asking" },
  { name: "hold_task", label: "hold_task", title: "Hold task", icon: "workflow", category: "tasks", hint: "hold a task where it stands" },
  { name: "release_task", label: "release_task", title: "Release task", icon: "workflow", category: "tasks", hint: "release a held task" },
  { name: "stop_task", label: "stop_task", title: "Stop task", icon: "workflow", category: "tasks", hint: "stop a task" },
  // The skills (decision 0029 §10, `runtime/skills.ts`): read-only, from every layer the project reads.
  { name: "list_skills", label: "list_skills", title: "List skills", icon: "workflow", category: "tasks", hint: "the skills this project has, and what each is for" },
  { name: "load_skill", label: "load_skill", title: "Load skill", icon: "workflow", category: "tasks", hint: "read a skill's instructions, to follow for the work it describes" },
];

/**
 * The System category's areas (decision 0019 §1): each a LOOK and a CHANGE, so a permission set can let
 * an agent look at the processes and refuse stopping one. The card draws an area as one row, the two
 * modes side by side; each tool is its own line in the set all the same.
 */
export interface SystemArea {
  id: string;
  label: string;
  /** What looking, then changing, does — one line under the area's name. */
  hint: string;
  look: string;
  change: string;
}

export const SYSTEM_AREAS: readonly SystemArea[] = [
  { id: "machine", label: "Machine", hint: "what it is: OS, hardware, disks, users, logs · restart, shut down, sleep, lock", look: "read_system", change: "power" },
  { id: "processes", label: "Processes", hint: "the programs running · stop one", look: "list_processes", change: "stop_process" },
  { id: "services", label: "Services", hint: "the services and their state · start, stop, restart, enable, disable", look: "list_services", change: "control_service" },
  { id: "software", label: "Software", hint: "what is installed · install, update, remove", look: "list_programs", change: "install_program" },
  { id: "settings", label: "Settings", hint: "registry, preferences, environment, time · change one", look: "read_settings", change: "write_settings" },
  { id: "clipboard", label: "Clipboard", hint: "what is on it · put text or an image on it", look: "read_clipboard", change: "write_clipboard" },
  { id: "apps", label: "Apps & windows", hint: "what is open · launch, open a file or link, focus, close", look: "list_windows", change: "open_app" },
  { id: "screen", label: "Screen & input", hint: "a picture of the screen · the mouse and keyboard", look: "screenshot", change: "control_input" },
];

/** The area a System tool belongs to, by the tool's name. */
export const SYSTEM_AREA_OF: ReadonlyMap<string, SystemArea> = new Map(SYSTEM_AREAS.flatMap((area) => [[area.look, area], [area.change, area]] as const));

/** By logical name — the lookup every consumer wants. */
/**
 * The names a tool had (decision 0034, 2026-11-23: what is installed is programs — `list_software` and
 * `install_software` were renamed). A permission set, a setting or a state that still writes one means
 * the tool it is now: a line's subject reads as the new name (`normalizeSubject`, which says so), and
 * the spec is found by either.
 */
export const TOOL_ALIASES: Readonly<Record<string, string>> = { list_software: "list_programs", install_software: "install_program" };

/** A tool's name as it is now: an old name read as the new one, anything else as it is. */
export const canonicalToolName = (name: string): string => TOOL_ALIASES[name] ?? name;

export const TOOL_SPEC_BY_NAME: ReadonlyMap<string, ToolSpec> = new Map([
  ...TOOL_SPECS.map((spec) => [spec.name, spec] as const),
  ...Object.entries(TOOL_ALIASES).map(([old, now]) => [old, TOOL_SPECS.find((spec) => spec.name === now)!] as const),
]);

/** Is this a standard tool something SERVES today? See {@link ToolSpec.unserved}. */
export function isServedTool(name: string): boolean {
  const spec = TOOL_SPEC_BY_NAME.get(name);
  return spec !== undefined && spec.unserved !== true;
}

/**
 * The tools a declared list does not get to leave out — see {@link ToolSpec.alwaysGranted}.
 *
 * Derived rather than restated, because three call sites need the same answer: what an agent is
 * handed (`planAgentTools`), what is wrapped for it (`gateTools`'s names), and what a state's own
 * `environment.tools` resolves to at the top of a run. A second copy is a third place for a tool to
 * go missing from.
 */
export const ALWAYS_GRANTED_TOOLS: readonly string[] = TOOL_SPECS.filter((spec) => spec.alwaysGranted === true).map(
  (spec) => spec.name,
);

/** A declared list with the always-granted tools folded in, order preserved, no duplicates. */
export function withAlwaysGranted(tools: readonly string[]): string[] {
  return [...tools, ...ALWAYS_GRANTED_TOOLS.filter((name) => !tools.includes(name))];
}

/** The tools in one category, in table order. */
export function toolsInCategory(category: ToolCategoryId): ToolSpec[] {
  return TOOL_SPECS.filter((spec) => spec.category === category);
}

/**
 * The three fixed modes, restated here so this module stands alone for a renderer that only draws
 * them. A permission set line may also name a FUNCTION (`PermissionSetMode` in `operationVocabulary.ts`); a scope
 * table may not — where a tool may act is a fixed answer.
 */
export type ToolMode = "ask" | "allow" | "deny";

/**
 * What a category reads as, given the modes under it — see the module header on derivation.
 *
 * `undefined` for a category whose tools are not all the same, which the menu draws as `custom`. Not
 * a mode: "these disagree" is a different statement from any of the modes, and collapsing it to one
 * would make the row lie about what pressing it would preserve. Two functions agree when they name
 * the same one.
 */
export function categoryModeOf<M extends string | { function: string }>(category: ToolCategoryId, modeOf: (tool: string) => M): M | undefined {
  const tools = toolsInCategory(category);
  if (tools.length === 0) return undefined;
  const first = modeOf(tools[0]!.name);
  const key = (mode: M): string => JSON.stringify(mode);
  return tools.every((spec) => key(modeOf(spec.name)) === key(first)) ? first : undefined;
}
