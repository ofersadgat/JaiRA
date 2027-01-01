/**
 * The rest of `settings.json`, declared — so the settings screen is a FORM rather than a JSON box.
 *
 * Providers and Executors have purpose-built screens because they are what people configure daily.
 * Everything else — where artifacts go, whether calls are memoized, which distro commands run in,
 * where workflows are looked up — was left to a raw JSON editor, which is the same failure the LLM
 * config box had: it makes the user the parser. You had to already know the field is `inlineMaxBytes`
 * and not `maxInlineBytes`, that `execEnvironment` takes either a string or an object, and that
 * `artifacts.destination` is a template over a closed variable set — none of which the box told you,
 * and all of which it would accept and then refuse on save.
 *
 * So each setting is declared here with its type, its label and what it is FOR, and the same
 * signature-driven renderer that draws the executor steps draws these. One declaration, read by the
 * form and by anyone reading the config.
 *
 * What a command may run is NOT here: that is each permission set's `shell` line and its command lines, edited
 * in Settings → Permission sets. What is here is each shipped function's defaults, under `functions`.
 */
import type { JsonValue } from "@declarative-ai/json";
import { DEFAULT_CONVERSATIONS, DEFAULT_SMART_PROMPT } from "./config";
import { DEFAULT_PUBLISH_MODE, DEFAULT_SETTLE_AFTER, PUBLISH_MODES } from "./forge";

/** A JSON Schema node, the same shape the executor steps use. */
export type ConfigSchema = Record<string, JsonValue>;

export interface ConfigSectionSpec {
  /** The config key this section edits — also the dotted path a field is written under. */
  key: string;
  title: string;
  /** One line, addressed to someone deciding whether they care about this section at all. */
  hint: string;
  schema: ConfigSchema;
}

/**
 * The sections, in the order the screen offers them.
 *
 * Artifacts first because it is the one with a real decision in it; the exec environment next because
 * it is the one that is wrong most often on Windows; storage after those, because it is the decision
 * a project makes once when it decides whether its run history is shared; memo and workflows last,
 * because most projects never touch them.
 */
export const CONFIG_SECTIONS: ConfigSectionSpec[] = [
  {
    key: "artifacts",
    title: "Artifacts",
    hint: "Where a file an agent produces actually lands, and how much of it is kept inline.",
    schema: {
      $type: "artifacts",
      type: "object",
      properties: {
        destination: {
          $type: "artifact-destination",
          type: "string",
          title: "destination",
          description:
            "A path template, not a mode: WHICH backend and HOW the path is derived are independent questions. $DEFAULT is the workspace; virtual: keeps content in memory and writes nothing.",
        },
        dir: {
          type: "string",
          title: "artifact directory",
          description: "What $ARTIFACT_DIR expands to, relative to the workspace.",
        },
        inlineMaxBytes: {
          type: "number",
          title: "keep inline below (bytes)",
          description:
            "Content smaller than this rides along in bindings and prompts rather than being read back from disk. Larger is fewer reads and bigger prompts. Not a limit: a bigger artifact still succeeds.",
        },
        askAboveBytes: {
          type: "number",
          title: "ask above (bytes)",
          description:
            "Producing an artifact bigger than this asks you first. There is no ceiling on size — this is a question, not a refusal. 0 turns it off.",
        },
      },
    },
  },
  {
    key: "execEnvironment",
    title: "Where commands run",
    hint: "Natively on Windows, or inside a WSL distro — which is where git and every agent then run too. A project's setup may run one workspace's commands in a container.",
    schema: {
      $type: "exec-environment",
      type: "object",
      properties: {
        wsl: {
          type: "string",
          title: "WSL distro",
          description:
            "Empty runs everything natively. Named, git and agents run INSIDE that distro — deliberately not Windows git against \\\\wsl$, which is slow and permission-fragile.",
        },
        container: {
          type: "string",
          title: "container",
          description:
            "Set by a project's setup (use: docker, or use: devcontainer with in: container) in that workspace's settings on this machine: the commands JaiRA runs go through docker exec into it. Git, files and agents stay on the machine. Mac and Linux.",
        },
        user: { type: "string", title: "container user", description: "Who commands in the container run as — a Dev Container's remoteUser." },
        from: { type: "string", enum: ["devcontainer", "docker"], title: "made by", description: "What made the container." },
      },
    },
  },
  {
    key: "storage",
    title: "Storage",
    hint: "Which run state lives in files and which in the database — files merge in git, SQLite does not.",
    schema: {
      $type: "storage",
      type: "object",
      properties: {
        journal: {
          type: "string",
          enum: ["file", "db"],
          title: "journal",
          description:
            "The engine's event stream. In a file it is one JSONL per run, which two people can append to on one branch without conflicting; in the database it is one table nobody can merge.",
        },
        conversations: {
          type: "string",
          enum: ["file", "db"],
          title: "conversations",
          description:
            "Every model call and the transcripts they make up. In files these are readable by tooling JaiRA did not write, which is most of the reason to choose it.",
        },
        tasks: {
          type: "string",
          enum: ["file", "db"],
          title: "tasks",
          description: "What was asked for, and where each run of it got to.",
        },
        artifacts: {
          type: "string",
          enum: ["file", "db"],
          title: "artifact map",
          description:
            "The map from what a producer said it wrote to where the bytes went. The bytes themselves are already files and are not affected by this.",
        },
        format: {
          type: "string",
          enum: ["claude", "codex"],
          title: "session line shape",
          description:
            "Which agent's JSONL a file-backed conversation is WRITTEN in. Reading accepts either whatever this says, because a repository outlives a preference.",
        },
      },
    },
  },
  {
    key: "memo",
    title: "Memoization",
    hint: "Remember what a model answered and reuse it. Off by default, because it changes what a re-run observes.",
    schema: {
      $type: "memo",
      type: "object",
      properties: {
        enabled: {
          type: "boolean",
          title: "remember model answers",
          description:
            "It saves real money, and it is not a pure optimization: a re-run returns the first run's answer rather than asking again — surprising if you re-ran precisely because you wanted a fresh one.",
        },
      },
    },
  },
  {
    key: "autopilot",
    title: "Fast-forward",
    hint: "When a fast-forward lets the conversation answer a question for you, and when it leaves it.",
    schema: {
      $type: "autopilot",
      type: "object",
      properties: {
        askBelow: {
          type: "number",
          title: "leave it to me below",
          description:
            "A fast-forward runs the states between where the work stands and where you sent it, and the conversation steering it answers the questions that come up — each marked, and each a point you can rewind to. Under this confidence it does not: the question waits for you, as it would have. 1 means never answer for me; 0 means always. It has nothing to do with any threshold a workflow of your own declares.",
        },
      },
    },
  },
  {
    key: "limits",
    title: "When usage runs out",
    hint: "What a message or a run does when an account has no usage left.",
    schema: {
      $type: "limits",
      type: "object",
      properties: {
        retryOnReset: {
          type: "boolean",
          title: "try again when the limit resets",
          description:
            "Whether \"Try again at …\" starts checked on a message or a run the provider refused because the account ran out. Checked, it is tried again when the window resets; each one can still be changed where it is shown. A message sent while the account is already known to be out always waits for the reset.",
        },
      },
    },
  },
  {
    key: "archive",
    title: "Finished tasks",
    hint: "When finished tasks leave the board by themselves. Archived tasks are kept, and shown again from the foot of the Finished lane.",
    schema: {
      $type: "archive",
      type: "object",
      properties: {
        auto: {
          type: "boolean",
          title: "archive by themselves",
          description: "Off, a task is archived only when you archive it.",
        },
        keepLatest: {
          type: "integer",
          minimum: 0,
          title: "always keep the latest",
          description: "How many of a project's newest finished tasks stay on the board, however old they are.",
        },
        failedAfterDays: {
          type: "number",
          minimum: 0,
          title: "failed or canceled, after (days)",
          description: "How long after it finished a task that did not succeed is archived, when it is not among the latest.",
        },
        succeededAfterDays: {
          type: "number",
          minimum: 0,
          title: "succeeded, after (days)",
          description: "How long after it finished a task that succeeded is archived, when it is not among the latest.",
        },
      },
    },
  },
  {
    key: "desktop",
    title: "Desktop",
    hint: "When an agent may take the real mouse and keyboard. Most of what an agent does on the desktop goes straight to a window and leaves them alone; what cannot waits for you here.",
    schema: {
      $type: "desktop",
      type: "object",
      properties: {
        idleSeconds: {
          type: "number",
          minimum: 0,
          maximum: 600,
          title: "after I stop for (seconds)",
          description: "How long the mouse and keyboard must have been left alone before an agent takes them. 0 takes them at once.",
        },
        waitSeconds: {
          type: "number",
          minimum: 0,
          maximum: 600,
          title: "wait at most (seconds)",
          description: "How long an agent waits for that quiet — and for another program that holds the mouse and keyboard to let them go.",
        },
        whenBusy: {
          type: "string",
          enum: ["refuse", "proceed", "post"],
          title: "when the wait runs out",
          description: "refuse: the agent is told you are busy and stops there. proceed: it takes them anyway — never while another program holds them. post: it sends the step straight to its window where it can, as it does most steps, and stops where it cannot.",
        },
        stopWhenTouched: {
          type: "boolean",
          title: "stop when I touch them",
          description: "Moving the mouse or pressing a key while an agent is using them stops it where it stands, and lets go of any key or button it held.",
        },
      },
    },
  },
  {
    key: "updates",
    title: "Updates",
    hint: "Which releases this machine follows (decision 0011).",
    schema: {
      $type: "updates",
      type: "object",
      properties: {
        channel: {
          type: "string",
          enum: ["stable", "nightly"],
          title: "update track",
          description:
            "stable follows releases; nightly follows the builds the next release is promoted from, several a day at most. Unset, the track the installed build came from. Switching installs the other track's newest version at the next check, even when it is older than this one.",
        },
      },
    },
  },
  {
    key: "engine",
    title: "Engine",
    hint: "Where the desktop runs the engine (decision 0012).",
    schema: {
      $type: "engine",
      type: "object",
      properties: {
        separateServer: {
          type: "boolean",
          title: "separate server",
          description:
            "Off, the desktop runs the engine in its own process. On, it starts jaira serve and connects to it, so runs carry on without a window. Either way, a desktop that finds an engine already running connects to that one.",
        },
        keepServerRunning: {
          type: "boolean",
          title: "keep the server running",
          description: "Whether the server the desktop started keeps running after the desktop quits. Only with a separate server.",
        },
        separateTailscale: {
          type: "boolean",
          title: "separate Tailscale process",
          description:
            "Off, JaiRA's own Tailscale runs inside the engine's process. On, it runs in a process of its own. Applies the next time Tailscale connects. Not used where the Tailscale app is installed.",
        },
      },
    },
  },
  {
    key: "functions",
    title: "Functions",
    hint: "The defaults of the functions JaiRA ships — each function's settings, in one place.",
    schema: {
      $type: "functions",
      type: "object",
      properties: {
        smart: {
          type: "object",
          title: "smart",
          description:
            "The permission function a permission set line names as { \"function\": \"smart\" }: one model call judges each tool call allow, deny or unsure, and unsure asks you through the approval prompt.",
          properties: {
            model: {
              type: "string",
              title: "model",
              description:
                "Which model judges each call, written as a state's model is — claude-haiku-4-5, or claude-cli/haiku to insist on a route — or a preset's name, which means the model that preset chooses (JaiRA ships simple here). Empty uses whatever this machine's default executor answers with. A fast, cheap model is the point: it runs once per call.",
            },
            prompt: {
              type: "string",
              title: "prompt",
              contentMediaType: "text/markdown",
              default: DEFAULT_SMART_PROMPT,
              description:
                "What the judge is told. The call it judges — the tool, the part of a shell line, the state, the task — is added below this, as JSON. Empty uses the prompt JaiRA ships.",
            },
          },
        },
        review_artifacts: {
          type: "object",
          title: "review_artifacts",
          description:
            "The review gate, when a workflow also opens its review on a forge (a state's remote block): what it may send there, and how long it waits for more comments.",
          properties: {
            publish: {
              type: "string",
              enum: [...PUBLISH_MODES],
              title: "publish",
              default: DEFAULT_PUBLISH_MODE,
              description: `Whether a workflow may push a branch and open a merge request from here without asking. ask — once per task, saying exactly what will be sent and as whom; allow — without asking; deny — never. A remote in a workflow file is a request, never the authorization. Default ${DEFAULT_PUBLISH_MODE}.`,
            },
            settleAfter: {
              type: "string",
              title: "wait after a comment",
              default: DEFAULT_SETTLE_AFTER,
              description: `How long a review stays open after the last comment on the forge before it goes back with everything said — a duration like 10m, 90s or 2h, and 0 settles on the first comment. A decision, a merge or a close never waits. A state's own remote.settle_after overrides it. Default ${DEFAULT_SETTLE_AFTER}.`,
            },
          },
        },
      },
    },
  },
  {
    key: "conversations",
    title: "Conversations",
    hint: "Which workflow a conversation runs (decision 0021), and where an @ in a message names who is asked (decision 0041). Any workflow that takes one required text input can be one: what is typed fills it.",
    schema: {
      $type: "conversations",
      type: "object",
      properties: {
        workflow: {
          type: "string",
          title: "a new conversation runs",
          default: DEFAULT_CONVERSATIONS.workflow,
          description: `What the Chat view starts a conversation as. Where it is disabled, the Chat view asks which workflow to run instead. Default ${DEFAULT_CONVERSATIONS.workflow}.`,
        },
        mentions: {
          type: "string",
          enum: ["start", "anywhere"],
          enumDescriptions: ["at the start of a message", "anywhere in a message"],
          title: "an @ names who is asked",
          default: DEFAULT_CONVERSATIONS.mentions,
          description: "At the start, @opus further in is only words. Anywhere, every @ that is a name here asks: one that is a person's or a file's is still only words, and so is one inside code. Default at the start.",
        },
      },
    },
  },
  {
    key: "workflows",
    title: "Workflow lookup",
    hint: "The roots a bare workflow reference is searched along — shell PATH semantics, first match wins.",
    schema: {
      $type: "workflows",
      type: "object",
      properties: {
        path: {
          $type: "path-list",
          type: "array",
          title: "search path",
          description:
            "Empty means the layers in order, generated from the roots — which is what almost every project wants. Setting it REPLACES that list rather than extending it, so a project that sets it takes on naming every root it wants.",
        },
      },
    },
  },
];

/** The artifact destinations worth offering as a starting point. Anything else is a template. */
export const ARTIFACT_DESTINATIONS: Array<{ value: string; label: string; what: string }> = [
  { value: "$DEFAULT", label: "the workspace", what: "beside the code the run is working on" },
  { value: "$CENTRAL", label: "one directory per task", what: "outside the repo, grouped by task" },
  { value: "$CENTRAL_FLAT", label: "one flat directory", what: "outside the repo, filenames derived" },
  { value: "virtual:", label: "memory only", what: "recorded, but nothing is written to disk" },
];

/** The variables an artifact destination template may use. Shown beside the box, not enforced here. */
export const ARTIFACT_VARIABLES = ["$JAIRA", "$PROJECT", "$TASK_ID", "$RELPATH", "$ARTIFACT_DIR"];
