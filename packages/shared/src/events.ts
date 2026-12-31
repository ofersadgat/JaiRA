/**
 * The event vocabulary (decision 0010 §2) — what `on_event(name, filter?)` names, what each event
 * carries, and what a filter on it can say.
 *
 * An event is something that happened on a project's remote — its git (`git.*`), its merge requests
 * (`merge_request.*`), its CI (`pipeline.*`) — or in JaiRA (`task.*`), or a time that came
 * (`schedule.due`), or a request something else sent this machine (`webhook.received`, decision 0038). An event is named as the past
 * tense of what happened, which is the tool that does it where there is one (decision 0016 §4:
 * `git.pushed` for `git_push`, `merge_request.commented` for `comment_merge_request`), and one
 * occurrence may carry two names (a merge is `git.merged` and `merge_request.merged`). Here rather than
 * beside the watcher that raises them, for the reason `./userEvents` is: the RUNTIME raises and
 * delivers them, the LINT checks a guard's name and filter against them, the SETTINGS page lists them
 * with their labels, and the workflow editor offers `← event.x` picks from each payload's schema.
 * Four copies of "the push's branch is called `branch`" is four chances to disagree.
 *
 * Pure data, types and pure functions — this module is part of the browser entry.
 *
 * ## Spelling
 *
 * Payload fields are snake_case (`source_branch`, `head_sha`), because a payload is a workflow's
 * value — `event.merge_request.target_branch` in an expression, beside the snake_case of every other
 * workflow input — and not a TypeScript object that happens to cross a boundary.
 *
 * ## Filters
 *
 * {@link matchesEventFilter} reads `on_event`'s second argument. Every key takes a glob or a list of
 * globs (any one matching is enough), and every key given must match. What a key is matched against
 * depends on the event ({@link EVENT_FILTER_KEYS}); a key that has nothing to match on an event, or
 * a key that is not a filter at all, NEVER matches — a guard that cannot tell is a guard that waits,
 * which is the failure the lint names, rather than one that fires on everything.
 */
import type { JsonValue } from "@declarative-ai/json";
import { globToRegExp } from "./scopes";
import { scheduleOf } from "./schedules";
import type { TaskStatus } from "./task";

// --- the names ------------------------------------------------------------------------------------

/** Every event, in the order Settings lists them: the remote's first — git, merge requests, CI — then JaiRA's own. */
export const EVENT_NAMES = [
  "git.pushed",
  "git.merged",
  "merge_request.opened",
  "merge_request.updated",
  "merge_request.pushed",
  "merge_request.commented",
  "merge_request.merged",
  "merge_request.closed",
  "pipeline.succeeded",
  "pipeline.failed",
  "pipeline.canceled",
  "task.finished",
  "task.failed",
  "schedule.due",
  "webhook.received",
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

/** Where an event happens: on one of a project's git remotes (its forge), in JaiRA, on the clock, or in a request sent here. */
export type EventGroup = "remote" | "task" | "time" | "web";

/** Whether a string is one of {@link EVENT_NAMES}. */
export function isEventName(name: unknown): name is EventName {
  return typeof name === "string" && (EVENT_NAMES as readonly string[]).includes(name);
}

/** The group an event belongs to. */
export function eventGroupOf(name: EventName): EventGroup {
  return EVENT_SPECS[name].group;
}

/**
 * Whether an event has a switch in Settings → Events. A schedule and a webhook have none: each happens
 * only because a rule names it, so the rule is the switch — off until settings say `enabled: false`.
 */
export function hasEventSwitch(name: EventName): boolean {
  const group = eventGroupOf(name);
  return group === "remote" || group === "task";
}

// --- the payloads ---------------------------------------------------------------------------------

/** What every remote event carries: which remote it happened on, and the connection that saw it. */
export interface GitEventBase {
  /** The git remote's name in the project's `.git/config` — `origin`, `upstream`. */
  remote: string;
  /** The name of the connection (Settings → Connections → Forges) its host picked. */
  connection: string;
  /** The forge host — `github.com`, `gitlab.example.org`. */
  host: string;
  /** The project's path on the host: `owner/repo`, `group/sub/project`. */
  repository: string;
}

/** One commit a push brought. */
export interface EventCommit {
  sha: string;
  /** The whole message — subject, blank line, body. */
  message: string;
  /** Who wrote it, as the forge names them (a login when it knows one, else the commit's name). */
  author: string;
}

/**
 * The `before` of a push that created its branch — git's own convention, and the forges' webhooks',
 * so a workflow written against either reads it the same way.
 */
export const NEW_BRANCH_SHA = "0000000000000000000000000000000000000000";

export interface GitPushPayload extends GitEventBase {
  /** The branch's short name — `main`, `release/2.0`, never `refs/heads/…`. */
  branch: string;
  /** The head the watcher last saw; {@link NEW_BRANCH_SHA} when the branch is new to it. */
  before: string;
  /** The head now. */
  after: string;
  /** The commits in `before..after`, oldest first — the last is `after`. */
  commits: EventCommit[];
}

/** A merge request's state, as one word for both forges (a GitHub pull request is one too). */
export type EventMergeRequestState = "open" | "closed" | "merged";

/** A merge request, as much as a workflow needs to act on it or link to it. */
export interface EventMergeRequest {
  number: number;
  title: string;
  state: EventMergeRequestState;
  /** Who opened it, by login. */
  author: string;
  source_branch: string;
  target_branch: string;
  /** The source branch's head as the forge reports it. */
  head_sha: string;
  url: string;
}

export interface GitMergeRequestPayload extends GitEventBase {
  merge_request: EventMergeRequest;
}

/** Where on the diff a comment is anchored. */
export interface EventCommentAnchor {
  path: string;
  line: number;
  side: "before" | "after";
}

/** One comment on a merge request. */
export interface EventComment {
  id: string;
  author: string;
  body: string;
  /** ISO 8601. */
  created_at: string;
  /** The thread it belongs to, when the forge threads comments. */
  thread_id?: string;
  /** Where on the diff it is anchored — absent for a comment on the request as a whole. */
  anchor?: EventCommentAnchor;
}

/** ONE event however many comments arrived (decision 0010 §2) — each is an element of `comments`. */
export interface MergeRequestCommentedPayload extends GitMergeRequestPayload {
  /** Oldest first. */
  comments: EventComment[];
}

/** New commits on an open merge request's branch — the push, told as the request's. */
export interface MergeRequestPushedPayload extends GitMergeRequestPayload {
  /** The request's head before. */
  before: string;
  /** Its head now — `merge_request.head_sha`. */
  after: string;
  /** The commits in `before..after`, oldest first, when the forge could say. */
  commits: EventCommit[];
}

/** A pipeline that finished on a branch's head — under the names the CI tools take (decision 0016). */
export interface PipelinePayload extends GitEventBase {
  /** The branch it ran for, by its short name. */
  ref: string;
  /** The commit it ran on. */
  sha: string;
  /** What `read_pipeline` takes. */
  pipeline_id: number;
  /** GitHub: the workflow's name, or the app's; GitLab: the pipeline's, when it has one. */
  name?: string;
  /** Why it ran — push, merge_request, schedule, … */
  source: string;
  url: string;
}

/** A job of a failed pipeline that failed — what `read_pipeline_job` takes, and why. */
export interface EventFailedJob {
  job_id: number;
  name: string;
  /** GitLab's stage. */
  stage?: string;
  /** GitLab's `failure_reason` — `script_failure`, `stuck_pending_no_matching_runners`, … */
  failure_reason?: string;
  url: string;
}

export interface PipelineFailedPayload extends PipelinePayload {
  /** The jobs that failed — only those. */
  failed_jobs: EventFailedJob[];
}

/** What every `task.*` event carries. */
export interface TaskEventPayload {
  task_id: string;
  title: string;
  /** The task's workflow, as the task names it — `feature/plan`. */
  workflow: string;
  /** How it ended — `completed` for `task.finished`, `failed` for `task.failed`. */
  status: TaskStatus;
}

/** A schedule came due. */
export interface ScheduleDuePayload {
  /** The schedule, in one line — `every 30m`, `09:00 on mon-fri`. */
  schedule: string;
  /** The moment it was due — ISO 8601. */
  due_at: string;
  /** That moment's date where JaiRA runs — `2026-12-30`. */
  date: string;
  /** How many of its moments before this one went by without a run: JaiRA was closed, or the run before was still going. */
  missed: number;
}

/** A request something else sent to one of this project's webhook addresses. */
export interface WebhookPayload {
  /** The webhook's name — what the rule's filter names. */
  hook: string;
  method: string;
  /** The address's query, by name. */
  query: Record<string, string>;
  /** The request's headers, names in lower case, without the ones that carry credentials. */
  headers: Record<string, string>;
  /** The body: read, when it is JSON or a form; else its text. */
  body: JsonValue;
  /** The sender's own id for this delivery, when it gives one. */
  delivery_id?: string;
}

/** Each event's payload, by name. */
export interface EventPayloads {
  "git.pushed": GitPushPayload;
  "git.merged": GitMergeRequestPayload;
  "merge_request.opened": GitMergeRequestPayload;
  "merge_request.updated": GitMergeRequestPayload;
  "merge_request.pushed": MergeRequestPushedPayload;
  "merge_request.commented": MergeRequestCommentedPayload;
  "merge_request.merged": GitMergeRequestPayload;
  "merge_request.closed": GitMergeRequestPayload;
  "pipeline.succeeded": PipelinePayload;
  "pipeline.failed": PipelineFailedPayload;
  "pipeline.canceled": PipelinePayload;
  "task.finished": TaskEventPayload;
  "task.failed": TaskEventPayload;
  "schedule.due": ScheduleDuePayload;
  "webhook.received": WebhookPayload;
}

/** One event as it is delivered — its name, and the payload that name carries. Narrows on `name`. */
export type JairaEvent = { [N in EventName]: { name: N; payload: EventPayloads[N] } }[EventName];

// --- the payloads' schemas ------------------------------------------------------------------------

type Schema = Record<string, JsonValue>;

const text = (title: string, description: string, extra: Schema = {}): Schema => ({ type: "string", title, description, ...extra });

const object = (properties: Record<string, Schema>, optional: readonly string[] = []): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});

const GIT_BASE_PROPERTIES: Record<string, Schema> = {
  remote: text("remote", "The git remote's name in the project's .git/config — origin, upstream."),
  connection: text("connection", "The connection (Settings → Connections → Forges) the remote's host picked."),
  host: text("host", "The forge host — github.com, gitlab.example.org."),
  repository: text("repository", "The project's path on the host: owner/repo, group/sub/project."),
};

const COMMIT_SCHEMA: Schema = object({
  sha: text("sha", "The commit's id."),
  message: text("message", "The whole message — subject, blank line, body."),
  author: text("author", "Who wrote it, as the forge names them."),
});

const MERGE_REQUEST_SCHEMA: Schema = {
  ...object({
    number: { type: "integer", title: "number", description: "The request's number on the forge — !12, #12." },
    title: text("title", "The request's title."),
    state: text("state", "open, closed or merged.", { enum: ["open", "closed", "merged"] }),
    author: text("author", "Who opened it, by login."),
    source_branch: text("source branch", "The branch it asks to merge."),
    target_branch: text("target branch", "The branch it asks to merge into."),
    head_sha: text("head sha", "The source branch's head as the forge reports it."),
    url: text("url", "The request's page on the forge."),
  }),
  title: "merge request",
  description: "The merge request (a GitHub pull request is one too).",
};

const COMMENT_SCHEMA: Schema = object(
  {
    id: text("id", "The comment's id on the forge."),
    author: text("author", "Who wrote it, by login."),
    body: text("body", "What it says, as markdown.", { contentMediaType: "text/markdown" }),
    created_at: text("created at", "When it was written — ISO 8601."),
    thread_id: text("thread", "The thread it belongs to, when the forge threads comments."),
    anchor: {
      ...object({
        path: text("path", "The file, relative to the repository."),
        line: { type: "integer", title: "line", description: "The line on that side of the diff." },
        side: text("side", "before or after — which side of the diff the line is on.", { enum: ["before", "after"] }),
      }),
      title: "anchor",
      description: "Where on the diff the comment is anchored — absent for one on the request as a whole.",
    },
  },
  ["thread_id", "anchor"],
);

const FAILED_JOB_SCHEMA: Schema = object(
  {
    job_id: { type: "integer", title: "job id", description: "The job — what read_pipeline_job takes." },
    name: text("name", "The job's name."),
    stage: text("stage", "GitLab's stage."),
    failure_reason: text("failure reason", "Why it failed — script_failure, stuck_pending_no_matching_runners, …"),
    url: text("url", "Its page on the forge."),
  },
  ["stage", "failure_reason"],
);

const pipelineSchema = (own: Record<string, Schema> = {}): Schema => ({
  ...object(
    {
      ...GIT_BASE_PROPERTIES,
      ref: text("branch", "The branch it ran for, by its short name."),
      sha: text("sha", "The commit it ran on."),
      pipeline_id: { type: "integer", title: "pipeline id", description: "The pipeline — what read_pipeline takes." },
      name: text("name", "The workflow's name, or the app's (GitHub); the pipeline's own name (GitLab)."),
      source: text("source", "Why it ran — push, merge_request, schedule, trigger, api, web, external, other."),
      url: text("url", "Its page on the forge."),
      ...own,
    },
    ["name"],
  ),
});

const gitSchema = (own: Record<string, Schema>): Schema => object({ ...GIT_BASE_PROPERTIES, ...own });

const mergeRequestSchema = (own: Record<string, Schema> = {}): Schema => gitSchema({ merge_request: MERGE_REQUEST_SCHEMA, ...own });

const taskSchema = (status: TaskStatus): Schema =>
  object({
    task_id: text("task", "The task's id."),
    title: text("title", "The task's title."),
    workflow: text("workflow", "The task's workflow, as the task names it — feature/plan."),
    status: text("status", `How it ended — always ${status} here.`, { enum: [status] }),
  });

// --- the specs ------------------------------------------------------------------------------------

/**
 * The keys `on_event`'s filter takes, and what each is matched against:
 *
 *  - `branch` — a push's branch, a merge request's TARGET branch, the branch a pipeline ran for.
 *  - `remote` — the git remote's name, on every remote event.
 *  - `author` — a merge request's author on every merge request event (`commented` included: "on the
 *    requests X opened"), and the head commit's author on a push.
 *  - `source_branch`, `target_branch` — a merge request's own two branches.
 *
 *  - `every`, or `at` and `days` — a schedule's own: they say WHEN rather than narrow (`./schedules`).
 *  - `hook` — a webhook's name, exactly.
 *
 * Branches and remotes match case-sensitively, as git's refs do; an author does not, as neither
 * forge's logins do.
 */
export const EVENT_FILTER_KEYS = ["branch", "remote", "author", "source_branch", "target_branch", "every", "at", "days", "hook"] as const;

export type EventFilterKey = (typeof EVENT_FILTER_KEYS)[number];

/** `on_event`'s second argument: each key a glob or a list of globs. */
export type EventFilter = Partial<Record<EventFilterKey, string | readonly string[]>>;

export interface EventSpec {
  name: EventName;
  group: EventGroup;
  /** What Settings calls it — a noun phrase, sentence case. */
  label: string;
  /** One sentence: when it fires. */
  hint: string;
  /** The filter keys that mean something on it; any other key never matches. */
  filters: readonly EventFilterKey[];
  /** Whether Settings' per-event `branches` applies to it, and to which branch (the payload's). */
  branches: "branch" | "target_branch" | "ref" | undefined;
  /** The payload's JSON Schema — what `← event.x` picks are offered from, and what the lint reads. */
  schema: Schema;
}

const MERGE_REQUEST_FILTERS: readonly EventFilterKey[] = ["branch", "remote", "author", "source_branch", "target_branch"];

/** Every event's label, hint, group, filters and payload schema, by name. */
export const EVENT_SPECS: { readonly [N in EventName]: EventSpec & { name: N } } = {
  "git.pushed": {
    name: "git.pushed",
    group: "remote",
    label: "Pushed",
    hint: "A branch's head moved on the remote — what git_push does. One event for everything pushed since it was last seen.",
    filters: ["branch", "remote", "author"],
    branches: "branch",
    schema: gitSchema({
      branch: text("branch", "The branch's short name — main, release/2.0."),
      before: text("before", `The head last seen; ${NEW_BRANCH_SHA} when the branch is new.`),
      after: text("after", "The head now."),
      commits: { type: "array", title: "commits", description: "The commits pushed, oldest first — the last is after.", items: COMMIT_SCHEMA },
    }),
  },
  "git.merged": {
    name: "git.merged",
    group: "remote",
    label: "Merged",
    hint: "A merge request was merged into its target branch — what git_merge does. The same merge as merge_request.merged.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema(),
  },
  "merge_request.opened": {
    name: "merge_request.opened",
    group: "remote",
    label: "Merge request opened",
    hint: "A merge request was opened — what open_merge_request does.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema(),
  },
  "merge_request.updated": {
    name: "merge_request.updated",
    group: "remote",
    label: "Merge request updated",
    hint: "An open merge request changed — new commits on its branch, or its title or description.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema(),
  },
  "merge_request.pushed": {
    name: "merge_request.pushed",
    group: "remote",
    label: "Merge request pushed",
    hint: "New commits on an open merge request's branch — the push git.pushed tells, told as the merge request's.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema({
      before: text("before", "The request's head before."),
      after: text("after", "Its head now."),
      commits: { type: "array", title: "commits", description: "The commits pushed, oldest first, when the forge could say.", items: COMMIT_SCHEMA },
    }),
  },
  "merge_request.commented": {
    name: "merge_request.commented",
    group: "remote",
    label: "Merge request commented",
    hint: "New comments on a merge request — what comment_merge_request does. One event carrying every comment since the last.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema({
      comments: { type: "array", title: "comments", description: "The comments that arrived, oldest first.", items: COMMENT_SCHEMA },
    }),
  },
  "merge_request.merged": {
    name: "merge_request.merged",
    group: "remote",
    label: "Merge request merged",
    hint: "A merge request was merged into its target branch. The same merge as git.merged, under the merge request's name.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema(),
  },
  "merge_request.closed": {
    name: "merge_request.closed",
    group: "remote",
    label: "Merge request closed",
    hint: "A merge request was closed without being merged — what close_merge_request does.",
    filters: MERGE_REQUEST_FILTERS,
    branches: "target_branch",
    schema: mergeRequestSchema(),
  },
  "pipeline.succeeded": {
    name: "pipeline.succeeded",
    group: "remote",
    label: "Pipeline succeeded",
    hint: "A pipeline on a branch's head finished, and nothing in it failed.",
    filters: ["branch", "remote"],
    branches: "ref",
    schema: pipelineSchema(),
  },
  "pipeline.failed": {
    name: "pipeline.failed",
    group: "remote",
    label: "Pipeline failed",
    hint: "A pipeline on a branch's head finished, and a job in it failed or timed out.",
    filters: ["branch", "remote"],
    branches: "ref",
    schema: pipelineSchema({
      failed_jobs: { type: "array", title: "failed jobs", description: "The jobs that failed — only those.", items: FAILED_JOB_SCHEMA },
    }),
  },
  "pipeline.canceled": {
    name: "pipeline.canceled",
    group: "remote",
    label: "Pipeline canceled",
    hint: "A pipeline on a branch's head was canceled before it finished.",
    filters: ["branch", "remote"],
    branches: "ref",
    schema: pipelineSchema(),
  },
  "task.finished": {
    name: "task.finished",
    group: "task",
    label: "Task finished",
    hint: "A task in this project ran to its end.",
    filters: [],
    branches: undefined,
    schema: taskSchema("completed"),
  },
  "task.failed": {
    name: "task.failed",
    group: "task",
    label: "Task failed",
    hint: "A task in this project stopped on a failure nothing handled.",
    filters: [],
    branches: undefined,
    schema: taskSchema("failed"),
  },
  "schedule.due": {
    name: "schedule.due",
    group: "time",
    label: "On a schedule",
    hint: "A time came: every so often, or at a time of day. Missed while JaiRA was closed, it runs once at the next start.",
    filters: ["every", "at", "days"],
    branches: undefined,
    schema: object({
      schedule: text("schedule", "The schedule — every 30m, 09:00 on mon-fri."),
      due_at: text("due at", "The moment it was due — ISO 8601."),
      date: text("date", "That moment's date where JaiRA runs — 2026-12-30."),
      missed: { type: "integer", title: "missed", description: "How many of its moments before this one went by without a run." },
    }),
  },
  "webhook.received": {
    name: "webhook.received",
    group: "web",
    label: "Webhook received",
    hint: "Another program sent a request to this webhook's address.",
    filters: ["hook"],
    branches: undefined,
    schema: object(
      {
        hook: text("webhook", "The webhook's name."),
        method: text("method", "How it was sent — POST or PUT."),
        query: { type: "object", title: "query", description: "The address's query, by name." },
        headers: { type: "object", title: "headers", description: "The request's headers, names in lower case, without the ones that carry credentials." },
        body: { title: "body", description: "What was sent: read, when it is JSON or a form; else its text." },
        delivery_id: text("delivery", "The sender's own id for this delivery, when it gives one."),
      },
      ["delivery_id"],
    ),
  },
};

/** A webhook's name: part of its address, so letters, digits, `-` and `_`. */
export const isHookName = (name: unknown): name is string => typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);

/** What is wrong with a filter whose event takes more than globs — a schedule's, a webhook's — or `undefined`. */
export function eventFilterProblem(name: EventName, filter: Readonly<Record<string, string | readonly string[] | undefined>> | undefined): string | undefined {
  if (name === "schedule.due") {
    const read = scheduleOf(filter);
    return "error" in read ? read.error : undefined;
  }
  if (name === "webhook.received") {
    const hook = filter?.["hook"];
    const one = Array.isArray(hook) && hook.length === 1 ? (hook[0] as string) : hook;
    if (one === undefined || (Array.isArray(one) && one.length === 0)) return "name the webhook: hook ('deploys')";
    if (!isHookName(one)) return "hook is one name of letters, digits, - and _";
  }
  return undefined;
}

// --- matching -------------------------------------------------------------------------------------

/** The values a filter key is matched against on this event; `undefined` where it has none. */
export function eventFilterValues(event: JairaEvent, key: EventFilterKey): string[] | undefined {
  if (!EVENT_SPECS[event.name].filters.includes(key)) return undefined;
  const payload = event.payload as unknown as Record<string, unknown>;
  const request = payload["merge_request"] as EventMergeRequest | undefined;
  switch (key) {
    case "remote":
      return [String(payload["remote"])];
    case "hook":
      return [String(payload["hook"])];
    case "every":
    case "at":
    case "days":
      // They say when; whether an event is this schedule's is asked of the whole filter, below.
      return undefined;
    case "branch": {
      const field = EVENT_SPECS[event.name].branches;
      if (field === undefined) return undefined;
      return [String(field === "target_branch" ? request?.target_branch : payload[field])];
    }
    case "source_branch":
      return request === undefined ? undefined : [request.source_branch];
    case "target_branch":
      return request === undefined ? undefined : [request.target_branch];
    case "author": {
      if (request !== undefined) return [request.author];
      // A push has no author of its own; the head commit's is what "a push by X" means.
      const commits = (payload["commits"] ?? []) as EventCommit[];
      const head = commits.find((commit) => commit.sha === payload["after"]) ?? commits[commits.length - 1];
      return head === undefined ? undefined : [head.author];
    }
  }
}

/** Whether `value` matches one glob of `patterns` — a branch glob as a path glob, `*` stopping at `/`. */
export function matchesGlobs(value: string, patterns: string | readonly string[], caseInsensitive = false): boolean {
  const list = typeof patterns === "string" ? [patterns] : patterns;
  return list.some((pattern) => globToRegExp(pattern, caseInsensitive ? "i" : "").test(value));
}

/**
 * Whether an event passes `on_event`'s filter: every key given matches one of its globs. No filter,
 * or an empty one, passes everything. A key that means nothing on this event (`source_branch` on a
 * push), or that is not a filter key at all, never matches — see the module's note.
 */
export function matchesEventFilter(event: JairaEvent, filter: EventFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (event.name === "schedule.due") {
    const schedule = scheduleOf(filter);
    return !("error" in schedule) && schedule.text === event.payload.schedule;
  }
  for (const [key, patterns] of Object.entries(filter) as Array<[string, string | readonly string[] | undefined]>) {
    if (patterns === undefined) continue;
    if (!(EVENT_FILTER_KEYS as readonly string[]).includes(key)) return false;
    const values = eventFilterValues(event, key as EventFilterKey);
    if (values === undefined) return false;
    const caseInsensitive = key === "author";
    if (!values.some((value) => matchesGlobs(value, patterns, caseInsensitive))) return false;
  }
  return true;
}

// --- saying what happened -------------------------------------------------------------------------

/** A merge request's number as its forge writes it: `#42` on GitHub, `!42` elsewhere. */
function requestNumber(payload: { host?: unknown }, number: number): string {
  return `${typeof payload.host === "string" && /(^|\.)github\./i.test(payload.host) ? "#" : "!"}${number}`;
}

/**
 * What happened, in one short line — what a task the events task started says it came from
 * ("started by events · git.pushed a1b2c3d on main"). The event's name leads, so the line reads the
 * same whichever event it was; the rest is the one or two facts a person would look for first.
 */
export function eventSummary(event: { name: string; payload?: unknown }): string {
  if (!isEventName(event.name)) return event.name;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const short = (sha: unknown): string => (typeof sha === "string" ? sha.slice(0, 7) : "");
  const request = payload["merge_request"] as Partial<EventMergeRequest> | undefined;
  const plural = (n: number): string => `${n} comment${n === 1 ? "" : "s"}`;
  const words = ((): string => {
    switch (event.name) {
      case "git.pushed":
        return `${short(payload["after"])} on ${String(payload["branch"] ?? "")}`;
      case "git.merged":
      case "merge_request.opened":
      case "merge_request.updated":
      case "merge_request.merged":
      case "merge_request.closed":
        return request?.number === undefined ? "" : `${requestNumber(payload, request.number)}${request.author !== undefined ? ` by ${request.author}` : ""}`;
      case "merge_request.pushed":
        return request?.number === undefined ? short(payload["after"]) : `${requestNumber(payload, request.number)} at ${short(payload["after"])}`;
      case "merge_request.commented": {
        const count = Array.isArray(payload["comments"]) ? payload["comments"].length : 0;
        return request?.number === undefined ? plural(count) : `${requestNumber(payload, request.number)} · ${plural(count)}`;
      }
      case "pipeline.succeeded":
      case "pipeline.failed":
      case "pipeline.canceled":
        return `${short(payload["sha"])} on ${String(payload["ref"] ?? "")}`;
      case "task.finished":
      case "task.failed":
        return typeof payload["title"] === "string" ? `"${payload["title"]}"` : "";
      case "schedule.due":
        return typeof payload["schedule"] === "string" ? payload["schedule"] : "";
      case "webhook.received":
        return typeof payload["hook"] === "string" ? payload["hook"] : "";
    }
  })().trim();
  return words.length > 0 ? `${event.name} ${words}` : event.name;
}

/**
 * The one mark that says WHICH happening it was — a commit's short sha, or a request's `!42` / `#42` —
 * or nothing for an event that has neither (a task's end). What a notice in the inbox strip puts
 * after the event's name ("pipeline.failed a1b2c3d · 2 m"), where {@link eventSummary}'s whole line
 * would not fit.
 */
export function eventRef(event: { name: string; payload?: unknown }): string | undefined {
  if (!isEventName(event.name)) return undefined;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const short = (sha: unknown): string | undefined => (typeof sha === "string" && sha.length > 0 ? sha.slice(0, 7) : undefined);
  const request = payload["merge_request"] as Partial<EventMergeRequest> | undefined;
  switch (event.name) {
    case "git.pushed":
      return short(payload["after"]);
    case "pipeline.succeeded":
    case "pipeline.failed":
    case "pipeline.canceled":
      return short(payload["sha"]);
    case "git.merged":
    case "merge_request.opened":
    case "merge_request.updated":
    case "merge_request.pushed":
    case "merge_request.commented":
    case "merge_request.merged":
    case "merge_request.closed":
      return typeof request?.number === "number" ? requestNumber(payload, request.number) : undefined;
    case "schedule.due":
      return typeof payload["schedule"] === "string" ? payload["schedule"] : undefined;
    case "webhook.received":
      return typeof payload["hook"] === "string" ? payload["hook"] : undefined;
    default:
      return undefined;
  }
}
