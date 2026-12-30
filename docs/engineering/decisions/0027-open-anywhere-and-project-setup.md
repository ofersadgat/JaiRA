---
id: engineering/decisions/0027-open-anywhere-and-project-setup
type: decision
status: built
updated: 2026-12-29
decides_for: [engineering/decisions/0013-machines, engineering/decisions/0026-settings-follow-the-person, engineering/units/forge-integrations, engineering/units/tool-policy, engineering/units/project-config]
---

# 0027. Open a project from a forge or any machine onto any machine, and set it up from `.jaira/setup.json`

The person, 2026-11-17: "if you have gitlab/github, when you press new/open, you can checkout a git
project as well". Over the design that followed (the canvas *Open from GitHub or GitLab*), it grew into:
choosing a project, deciding where it goes, how it gets there, and a file that says how a project's
environment is set up.

## Context

- **Open** opened a folder on this machine (the OS dialog) or on a paired machine (the folder browser,
  [0013](0013-machines.md) §8). Nothing cloned, nothing copied between machines, nothing listed a
  forge's repositories.
- **A project is known by its git remote** (0013 §4): clones of one repository are its workspaces. A
  second workspace on another machine was made by hand, outside JaiRA.
- **Nothing said how a checkout is made ready** — tools, dependencies, the files git ignores. Dev
  Containers, version files, lockfiles and CI files each say part of it.

## Decisions

### 1. Open is four steps that keep their answers

`+ Open → Open project…` opens a dialog whose steps run across its top, each keeping its answer: **the
project** (a folder on any machine, or a repository on a signed-in forge, at a branch), **where it goes**
(a machine — each with its status for this project on the right: ready, installs …, password, can't,
offline — and a folder: the machine's projects folder and the project's name, numbered `name-1`,
`name-2`… when taken, or any folder the person opens), **how it gets there** (what is copied, what Bring
takes, the setup's steps with where each came from), and **go** (the progress, phase by phase and step
by step, with what it prints). A finished step can be pressed to go back to it.

- **From a forge**: a clean clone at the branch, with the forge connection's credentials handed to git
  in its environment (`pushCredentials`), never written into a URL or a config. With no token, where the
  connection goes through `gh` or `glab` ([0004](0004-remote-review.md), amended 2026-11-20), the command
  line is git's only credential helper for that host for the clone (`cliGitCredentials`), so it signs in
  as the command line is signed in, and Windows' credential manager does not open a window from a job.
- **From a folder on a machine**: copied **as it is** — everything git does not ignore: the branch, its
  commits pushed or not, the changes staged and not, new files. Nothing git ignores travels with the copy
  (dependencies, build output, `.env` files); Bring takes the ignored files the setup names. Where the
  folder has a remote, the history comes from the remote and only the commits it lacks travel between the
  machines, as a git bundle. The remote is cloned as the source names it, and **an ssh remote stays ssh
  until no way over ssh is left** (the person, 2026-11-20: "you should try to preserve an ssh checkout
  until you have no other option"). An ssh address works on the source with its keys and the hosts it
  trusts, which the target may not have; when the clone fails there, the target tries, each only where
  the one before could not mend it (`sshLadder`, `runtime/src/sshAccess.ts`):
  1. **The host key.** A host the target has never seen is trusted only for a key that a machine already
     trusting it vouches for: the source's `known_hosts` entries for the host travel in the pack
     (`hostKeys`, public), and GitHub's published keys (`/meta`) count too. What the host offers now
     (`ssh-keyscan`) is matched against them and written to the target's `known_hosts`. A key that
     changed from the one the target knows is never replaced.
  2. **Keys ssh did not offer.** On Windows, its own OpenSSH, which reaches the Windows ssh-agent that
     Git's bundled ssh cannot; then each private key in `~/.ssh` that needs no passphrase, alone. A key
     that needs a passphrase is named, never asked about.
  3. **A new key on the account.** `~/.ssh/jaira_<host>_ed25519`, made once, added to the account the
     target's connection for the host signs in as (`ForgeProvider.addSshKey`, through the token or
     through `gh`/`glab`) and titled `JaiRA on <machine>`. A sign-in that may not add keys says which
     scope it lacks (gh's `admin:public_key`, GitLab's `api`). Not where the connection says
     `makeSshKey: false`.
  The same key is made ahead of any clone (the person, 2026-11-20: "if the setting allows it, the
  system should automatically create keys for those forges"): after each availability check, every
  signed-in forge's check carries which of this machine's keys let it in (`ForgeCheck.ssh`,
  `checkSshKeys` — the account's own list, else `ssh -T` with each key), and where none does and the
  connection's `makeSshKey` is not `false`, the key is made, added and checked again. Settings →
  Connections → a forge shows the keys and the switch ([settings-connections](../../ui/surfaces/settings-connections.md)).
  `gh repo clone` and `glab repo clone` are no route of their own: they run `git clone` over ssh or https
  by their `git_protocol`, with no ssh credentials of theirs. A key route leaves `core.sshCommand` in the
  copy, so its fetches and pushes go the same way; the person's ssh config is not changed. Only then is
  the https address cloned, signed in through the target's connection (the token, or the forge's command
  line as git's only credential helper for the host), and kept as the copy's remote. Every step says
  what it did and why it did not get through; a failure names git's first line that gives a reason
  (`Host key verification failed.`), not the last line of its advice. (2026-11-20: a Mac's checkout opened
  on a Windows machine failed with "Cloning failed: and the repository exists.", Windows having never
  trusted gitlab.com's host key.)
- **To the machine it is on**: it opens there; nothing is copied.

### 2. Add a workspace is Open with the project chosen

The project crumb's machine menu lists every machine; the row under the pointer shows **Add** — a
machine that has a workspace already takes a second one, named `name-1`. Add opens a card where the
menu stood: four lines — Project (the forge and the project / branch, or the machine and folder copied),
Where (the machine and the folder, numbered when taken), Bring and Then — and `Add <machine>`. Project
and Where open the dialog at that step with everything filled in; Bring and Then open under their line;
More… opens it at How it gets there. Once pressed, the card follows the job in place (Details opens the
dialog at Go). **Add a workspace…** at the bottom opens the dialog at Where it goes. The project's remote is cloned, or — with no remote — one of its
workspaces is copied, this machine's first. A project of one workspace has the same crumb, pill and
all — the machine that workspace is on listed (another machine, when the project lives only there), and
every machine with none, this one among them, offering Add. The person, 2026-11-20: "it should always be
there. thats how you can add new workspaces or switch between them".

The person, 2026-11-20: adding a local workspace of a project that lives on another machine asks only
where it goes; the dialog shows the project and lets the person go back and change it, but what it says
must be right. So, adding: the machine a copied folder is on is a place a second workspace goes, not `open
it there`; `‹ Project` is in the foot, and Project opens at the project chosen; Bring offers only machines
that hold a workspace of the project, says the one it will take the files from, and the window sends that
one (`bringFrom`, the copy's own folder when it names the copy's machine), so what it says is what
happens.

**A folder already there joins as it is** (amended 2026-11-21). The person: "the add workspace flow
should also allow adding an existing workspace. i.e. if you navigate to a project folder and that folder
belongs to the same project (i.e. has a same git remote) then you should be able to add that workspace to
the existing project. also, if you add a new project and that project has the same git remote as an
existing project, it should be added to the existing project." What a project is stays decision 0013 §4's
identity (`upstream` over `origin`, normalized), so what joins here is what the sidebar groups as one.

- A folder listing (`files:browse`, on any machine) says each clone's identity (`FolderEntry.identity`,
  read many at a time by `readRepositoryIdentities`), and the folder browsed to itself (`here`), so a
  folder can be chosen from inside it (`Choose <name>`). Project's list chips a folder with the project it
  is open in (`jaira · open`) or would join (`jaira`).
- Where the chosen project stands (`standingOf`): `joins` — the same repository as a project the person
  has, not yet one of its workspaces; `workspace` — already one; `new`; and, adding, `other` with why
  (another project's workspace, no remote, another remote). A note above the foot says it
  (`standingWords`), except for what Add always did.
- **Adding**, a folder of the project not yet open is taken to its own machine and opened there, nothing
  copied: Project's primary is `Add <folder> to <project>`. A workspace of it is copied as before. Anything
  else is refused, saying why — Add takes only the project it adds to. Add's card has a last line, `Or ·
  use a folder already on <machine>`, opening the dialog at Project on that machine's folders.
- **Where it goes takes one too** (amended 2026-12-28). The person: "Jaira isnt letting me select an existing
  folder. Its trying to create a new workspace inside that existing folder." A folder of the project gone
  into there is the workspace, as it is; one with no git remote is by a button (`usedInPlace`). The project
  chosen stays what it was, so making a new folder instead, or taking another machine, still clones it.
- **A new folder inside a git repository is warned of**, not refused (amended 2026-12-28; the person: "it
  should warn you if you try to add a new workspace within an existing git repo"): the plan names the nearest
  repository above it (`insideRepository`).
- **Opening**, a folder or repository of a project the person has is said to join it (a folder opened where
  it is says `Add <folder> to <project>`; one already open says `Go to <folder>`); opened, the sidebar
  groups it with the project's other workspaces.

### 3. Each machine has a projects folder

A machine-local setting (Settings → Machines, the machine's own section, read from and written to that
machine; `machine.json` `projectsFolder`). Unset, it is the folder most of the machine's workspaces
already sit in, else `Code` in its home folder (`guessProjectsFolder`).

### 4. The setup file: `.jaira/setup.json` (or `.yaml`), and `.local` for one machine

```json
{
  "version": 1,
  "default": [
    { "target": "node" },
    { "install": "vips" },
    { "run": "brew bundle", "on": ["mac"] },
    { "bring": ".env*.local" },
    { "bring": "vendor/sdk", "from": "https://github.com/acme/sdk.git#a1b2c3d" },
    { "bring": ".npmrc", "data_template": "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n" },
    { "run": "pnpm install", "again": ["pnpm-lock.yaml"] },
    { "remove": ["dist", "*.tmp"] }
  ],
  "node": [{ "install": "node", "version": ".nvmrc" }, { "install": "pnpm", "version": "package.json" }],
  "environment": [{ "first": [{ "use": "compose", "file": "compose.dev.yml", "when": "open" }, { "install": "postgres", "version": "16" }] }]
}
```

- `version` is the format; every other key is a **target**. `default` is what a new workspace runs.
- A step does one thing: `install` (a tool or a package, at an optional version or a file holding one),
  `target` (run another target), `use` (hand over to another tool — `devcontainer`, `github`, `gitlab`,
  `docker`, `compose`, `nvm`, `fnm`, `pyenv`, `rbenv`, `rustup`, `mise`, `asdf`, `uv`, `poetry`, `venv`,
  `conda`, `bundler`, `nix`, `devbox`, `shell`, `make`, `just`, `npm` — with its settings in fields:
  `file`, `job`, `from`, `through`, `skip`, `part`, `in`, `rule`, `recipe`, `script`…), `run`, `bring`,
  `remove`, `first` (the first alternative this machine can do).
- **`bring` takes from a machine or from a repository** (amended 2026-12-07; the person: "what if we
  made it so that bring can specify a git url which results in a checkout? this way, the url can have
  the repo at a specific hash/commit/etc", then "could you make the contents of the git repo referenced
  clone in to the root of the resulting directory?"). From a machine, `bring` is patterns of files git
  ignores, written to the same paths. When `from` is a git repository — a URL, an scp-like address, or
  anything ending in `.git` — with its ref after `#` (a commit, a tag or a branch; none: the default
  branch), `bring` names the one folder it goes in, relative to the workspace: `"."` is the workspace
  itself, and a leading `..` puts it beside (as CI's `../lib`).
  - A missing or empty folder becomes the repository's checkout, at the ref; inside the workspace, it is
    kept out of the workspace's changes on that machine (`.git/info/exclude`), never in its `.gitignore`.
  - A checkout of the same repository is moved to the ref — refused, and left as it is, when it has
    changes of its own.
  - Any other folder that is there — the workspace itself, with `"."` — has the repository's files at the
    ref written into it, over what is there; the folder's own `.git` is left alone, so they stand as the
    workspace's changes.
  - It signs in as Open does: the forge connection for its host, else none (a public repository). A CI
    part's second checkout (`actions/checkout` of another repository) goes the same way
    (`checkoutRepository`; the engine's `checkoutInto`).
- **`bring` writes a file the step says** (amended 2026-12-07; the person: "expand bring a little more
  to allow writing data into a file. Also allow writing an environment variable into a file. so, bring
  names the destination and "data" names the raw data and "env" names the environment variable name",
  then "data should be raw data. we can have "data_template" which allows template variables in it").
  `bring` names the one file, inside the workspace, and one of:
  - `data` — written as it is, `$` and all.
  - `data_template` — each `${NAME}` filled in; `$${` is a literal `${`, any other `$` itself.
  - `env` — one variable's value is the whole file.
  A variable is looked up as JaiRA looks up any secret on that machine (`SecretResolver`): the
  keychain (Settings), the workspace's `.jaira/.env.local`, `.jaira/.env`, `.env.local`, `.env`, the
  machine's `~/.jaira/.env.local` and `.env`, then the engine's environment — a variable exported in a
  shell is often not in an engine the app started. One that is not set anywhere is said before the setup
  runs (the step `cannot`) and fails the step, naming it; nothing is written. The file is replaced each
  run. A file holding a variable's value is a secret's: its text is never in the log, the plan or the
  result; it is readable by its owner alone on Mac and Linux; and it is kept out of the workspace's
  changes on that machine (`.git/info/exclude`), so it is not committed by mistake. Approval covers the
  setup file, so a variable's name, not its value. In the plan these steps, and a repository's, are
  `writes` (`SetupStepNeed`), shown under Then.
- **`remove`** (amended 2026-12-07; the person: "we should have run "rm ..." work and on windows
  platforms translate it to do the right thing", then "lets go with an imperative remove step") takes
  patterns, as Bring writes them (a bare name at any depth, `./dist` or `/dist` the workspace's own), and
  removes what they match, a folder whole, through the engine's own file calls: no shell, so it reads the
  same on every machine. `run` lines are not translated — rewriting one shell's commands into another's
  works for some lines and not others, with no way to tell which. `remove` keeps to the workspace (no
  `..`, not the workspace itself or all of it) and never touches `.git`.
- Any step: `on` (machine tags — the OS tag `mac`/`linux`/`windows`, and `wsl`, its own: `["linux",
  "wsl"]` means either — an architecture, the person's tags, or machine names), `when: "open"`, `again`,
  `check`, `optional`. A whole target may be `{ "on": [...], "steps": [...] }`.
- **JSON first, YAML accepted** (both present is an error). `.jaira/setup.local.json` (or `.yaml`) sits
  beside it uncommitted: a target it names replaces the committed one; a new name adds one.
- **A CI file is reused a part at a time**: a job's steps `from`/`through`/`skip`, or a composite action;
  a GitLab job's `before_script` (hidden `.setup` jobs, `extends`, `!reference`). Setup actions become
  installs, `run:` lines become runs in their working directory, the code's own checkout and caches are
  dropped, another repository's checkout is cloned beside the workspace, and a step needing a CI secret
  is said as one that cannot run.
- **A Dev Container runs on the machine by default** (`in: "machine"`): features become installs,
  lifecycle commands become runs (start commands each open). With `in: "container"` the workspace runs
  inside it instead, as `use: "docker"` runs it inside an image (§9).
- **No file**: the setup the checkout states — version files, lockfiles, a Dev Container, the `.env`
  files its `.gitignore` names — is used and shown as found (`inferSetup`).

### 5. `install` goes through the tool installer agents already use

The agent installer's general half becomes the tool installer (`@jaira/runtime` install module): a
catalog of tools and packages, found where they are, installed through whatever installed them there
before (Homebrew, npm, WinGet, a version manager the machine already uses), with versions read and
matched, apt/dnf where a password is needed (the command is said, to run on that machine). The agents
and git use the same code.

### 6. The person's press is the approval; a workflow may ask for a target

Go / Add, with the plan in front of the person, approves the setup on that machine; its hash is kept
per workspace (`<base>/system/setup-approvals.json`). A workflow's root state may name a target with
`setup`; absent, the file's `environment` target is used. It runs in the task's folder before a fresh
start — a step whose `check` passes is skipped — and is recorded as a `setup` start step. A setup that
changed since its approval waits. A failing target refuses the start, leaving the task startable.

### 7. Agents and `.jaira/`

Not a rule in the code: the permission sets JaiRA ships refuse writing under `.jaira/` by default, a line
like any other a set may change ([tool-policy](../units/tool-policy.md)).

### 8. Settings are addressed by a path

The layer switch became a breadcrumb beside the Settings label: `Settings › [project] › [machine] › [Just
you] › +`, any part left out meaning all of them, `+` a picker of what can be added. Least to most
specific: a project, then a machine, then you — `Settings › Just you` outranks `Settings › atlas ›
build-01`. A machine in the path reads and writes that machine's settings.

### 9. A workspace may run in its container, on a Mac or Linux

The person, 2026-11-17: Dev Containers run on the machine by default, with an option to run in the
container. `use: "docker"` (an `image`, or a Dockerfile as `file`) and `use: "devcontainer"` with `in:
"container"` bring the workspace's container up; the setup's steps after it run inside.

- **The same path.** The workspace is mounted at its own absolute path inside (`-v <dir>:<dir> -w
  <dir>`; a Dev Container's `workspaceMount` and `workspaceFolder` laid over), and so is the folder its
  task worktrees go in (`.jaira-worktrees/<name>` beside it). A file is where it was, so the machine's
  git, the file tools, JaiRA's own reads and every path a task records stay right.
- **What runs where.** The commands JaiRA runs for the workspace — its shell tool, a state's
  `run_command`, the setup's steps (`run` lines, and `install` through the tool installer as it works
  inside a Linux machine) — run inside, through `docker exec -i [-u <user>] -w <cwd> [-e NAME …]
  <container> sh -lc …`, and are judged as POSIX. Each runs in a process group of its own there (under
  `setsid`), its id in `/tmp/.jaira-exec-<token>.pid`: Docker keeps a process running when its `docker
  exec` ends, so Stop and a timeout run a second `docker exec` that sends the group TERM, and KILL two
  seconds later. Git, the file and search tools, the agents (their
  CLIs, sign-ins, installs and MCP servers) and a person's terminal stay on the machine. An agent CLI's
  own built-in shell runs where the agent runs — on the machine — unless JaiRA's shell is served to it
  in its place.
- **Said for that workspace on that machine.** `execEnvironment: { "container": "<name>", "user":
  "<remoteUser>", "from": "devcontainer" | "docker" }` in the workspace's `.jaira/settings.local.json`
  (the project-on-machine layer), written as the container comes up — through `writeConfig` while the
  workspace is open, so its session reads it at once. Its other workspaces, and other machines, are
  untouched.
- **Made.** `use: "docker"`: the image, or the Dockerfile built (`docker build -t jaira-<hash>`, its
  folder the context); then `docker run -d --name jaira-<first 8 of the folder's sha-256> --init -v … -w
  <dir> <image> sleep infinity`. A container of that name is used again: started when stopped, made
  again only when it was made from another image. A Dev Container goes through the Dev Containers CLI
  when the machine has it (`devcontainer up --workspace-folder <dir> --config <file> --override-config
  <tmp>`, the container read from its JSON answer, its name kept); the CLI runs the features and
  lifecycle commands, and JaiRA none of them again. `{ "install": "devcontainer" }` installs it (npm
  `@devcontainers/cli`, or Homebrew). Without the CLI, a devcontainer.json that names only an `image`
  is made as `use: "docker"` makes one — its `initializeCommand` on the machine first, its features (as
  installs) and lifecycle commands inside after; one that builds a Dockerfile needs the CLI; one made
  from a compose file is refused in its container, since the compose file, not JaiRA, says where the
  workspace is mounted.
- **Kept up.** Each time the workspace opens, its container is started when it is stopped
  (`ensureContainer`; one that is gone is said — making it again is the setup's, which the person
  approved), and the setup's open steps bring it up again with its start commands.
- **Where it cannot.** A Windows host, or from inside WSL: refused with why, in the plan (`cannot`)
  and when it runs. Without Docker the plan says `cannot`, unless an earlier step installs it.

### 10. A folder is a project by being listed, and `.jaira/` is made at the first write (2026-12-29)

The person, 2026-12-29: "if jaira is set up, topodiff should use the jaira project/workspace definition
instead of having its own. along with that, it should have the same project/workspace idea that the
other apps have", and "if the project/workspace is defined but no jaira folder exists, jaira (or whatever
app) should create it when it needs to do a write to a file in that folder".

- **One list, every app.** The folders open on a machine are `projects` in `~/.jaira/user-settings.json`.
  topodiff and Inklings read and write that same list when JaiRA is set up
  (`@mist-weaver-framework/projects` `openWorkspaceList`), so a folder opened in one is open in all; without
  JaiRA each keeps its own file in the same shape. What a project is (a repository known by its remote),
  how clones group, the person's order, finding a project's icon and drawing its tile are that package's,
  moved out of JaiRA.
- **Listed is enough.** Open, and the restore at start, take a listed folder with no `.jaira/` as it is:
  nothing is written there for being opened, the restore forgets only a folder that is gone, and the
  "Set up JaiRA in …?" question is no more. `.jaira/` and its `.gitignore` are made before the first file
  JaiRA keeps there (`Project.ensureLayout`), and the workspace id stays in the database until then. The
  CLI still refuses a folder with no `.jaira/`: it was not opened as a project, it is where a command ran.
- **Each app shows what it likes.** The person, 2026-12-29: "every app should have the ability to
  show/hide projects/workspaces so that they can limit what the user sees to what they care about. That
  should be in the settings as well as a right click menu", and "every app should show every
  project/workspace unless its hidden. We can optionally have a setting to also filter projects/workspaces
  which dont have the appropriate file". Each app's view sits beside the list, under `workspaceViews` by the
  app's name: what it hides (a project by its repository, a workspace by its folder) and whether it shows
  only folders with its own file (`.jaira/` here). JaiRA's engine marks each listed workspace with why
  JaiRA hides it (`ProjectSummary.hiddenBy`), the rail leaves those out, and `project:hide`,
  `project:filter` and `project:view` change and read the view: a tile's menu, and Settings → Projects.
- **Seen while it runs.** The engine watches the list and opens what another app adds to it. A folder
  another app takes out of the list stays open here: closing it would stop work running in it.

## Built

- `@declarative-ai/workspace-setup` (in declarative-ai, moved there 2026-12-07): the format — `setup.ts`
  (reading, `.local`, planning), `delegates.ts` (what a `use` step comes to), `infer.ts` (the found
  setup), `needs.ts` (`SetupStepNeed`, `readinessOf`) — and, from `/run`, the runner (`runner.ts`:
  what a setup would take, and running it, over a shell port per place), the files a step writes
  (`files.ts`: `checkoutRepository`, `removeMatching`, `writeSetupFile`), and a workspace's container
  (`container.ts`: `dockerUp`, `devcontainerUp`, `ensureContainer`, `containerPort`). `@jaira/shared`
  re-exports the format, `@jaira/runtime` the runner.
- `@jaira/shared`: `workspaces.ts` (the wire types), `guessProjectsFolder` /
  `workspaceFolderName`, `ForgeRepository`, `StartStep` kind `setup`, the state schema's `requires` and
  `setup`.
- `@jaira/runtime`: `workspaceMake.ts` (pack, unpack, collect and write ignored files, over the package's
  git), `setupRun.ts` (the package's runner re-exported, and `execShell`: a setup's line run by JaiRA's
  Exec in its place), the forge providers' `repositories()` and
  `fileText()`.
- `@jaira/service`: `workspaces.ts` (`WorkspaceMaker`: `forge:repositories`, `forge:branches`,
  `workspace:inspect`, `workspace:plan`, `workspace:create`, `workspace:cancel`; pushes
  `workspace:progress` and `workspace:finished`; peer channels `workspace:pack`, `workspace:packChunk`,
  `workspace:ignored`, `workspace:files`, `workspace:inspect`), the task hook in `startRun`, and a window's
  `project:open`/`project:init` naming another machine routed there (they opened the path here before).
- The engine runs a workspace's setup past its making: `when: "open"` steps each time it opens, and
  `again` steps when its checkout's HEAD moves (looked at every 20 seconds, so a pull by anyone counts),
  for the files that changed between the two — `WorkspaceMaker.runPhase`, `Service.workspaceOpened` and
  `checkHeads`. Only a setup approved on that machine runs; one that is not is logged under `setup`.
- A workspace's container (§9): the package's `container.ts`, and `@jaira/runtime` `container.ts`
  (`workspaceContainerPort`: named `jaira-<hash>`, docker run natively), the third `ExecEnv` (`paths.ts`: `isContainerEnv`,
  `machineEnvOf`, `onMachine`, `containerRefusal`; `exec.ts`: `containerInvocation`), the setup's
  container port (the package's `runner.ts`: `SetupContainerPort`, `runContainerStep`, `needsOf`), the
  installer inside a container (`inGuest`), `devcontainer` in the tool catalog; the package's
  `devcontainerShapeOf` and `devcontainerOverrideOf`, and `execEnvironment`'s `{ container }`;
  `@jaira/service` `WorkspaceMaker.environmentFor` and the engine's `recordWorkspaceEnv` and
  `keepContainerUp`; Settings' Where commands run row (`containerLine`).
- The window: `OpenProject.tsx` (the dialog), `AddWorkspace.tsx` (Add's card), `openProjectModel.ts`
  (`addLines`, `standingOf`, `standingWords`, `folderChip`), the store's `opening` and `workspaceJobs`,
  menu rows with an action under the pointer.

## Not yet

- A Dev Container made from a compose file, in its container; a person's terminal inside a workspace's
  container; `on` tags for the steps after a container step (they are still planned for the machine).
- `jaira run` from a terminal does not start a stopped container first. An image without `setsid`
  (rare: util-linux and BusyBox both have it) has its command stopped, not what the command started.

