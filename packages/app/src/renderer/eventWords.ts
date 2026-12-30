/**
 * What each event of an agent's run says, in words — one row each in the full list of steps.
 *
 * Two vocabularies, both the agent's own: what it STREAMED (`wordsOfEvent`: `system`/`status`,
 * `rate_limit_event`, `api_retry`, …) and what it wrote in its session file (`wordsOfLine`: the context
 * it added, its queue, its requests). Every type JaiRA has seen has a sentence; one it has not keeps the
 * agent's own name for it, so nothing is ever left out. The whole payload stays behind the row.
 *
 * The list is the full log; the chips are what a reader looks at. So an event also says whether it is
 * worth counting there: `routine` is the agent talking to its provider and to itself (a request sent, a
 * limit that is fine), and no chip counts it. A usage limit that warns or blocks is a chip of its own
 * (`limit`), and what the person has to see without opening anything is a `notice`.
 *
 * Pure: a payload in, words out.
 */
import type { JsonValue } from "@declarative-ai/json";
import { toolDisplayOf } from "@jaira/shared/browser";

export type EventTone = "plain" | "warn" | "bad";

/** A line of the conversation in its own right, kept out of every fold: why a turn ended, a refusal. */
export interface EventNotice {
  title: string;
  /** What follows the title: the provider's own explanation, or what it means for the reply. */
  more?: string;
  /** What the person can do about it, while it is the last thing in the conversation. */
  next?: "continue" | "compact";
  /** The call it is about, where the notice is that call's permission being refused. */
  denied?: { callId?: string };
}

export interface EventWords {
  text: string;
  tone: EventTone;
  routine?: true;
  /** A usage limit's chip: "Usage at 91%". */
  limit?: string;
  notice?: EventNotice;
}

type Fields = Record<string, unknown>;

const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {});
/** A string with something in it. A large one is held as a placeholder (`{$blob}`), which is not one. */
const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const sizeOf = (value: unknown): number | undefined => (Array.isArray(value) ? value.length : undefined);
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** `authentication_failed` as words. */
const spaced = (code: string): string => code.replace(/[_-]+/g, " ");
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const join = (...parts: Array<string | undefined>): string => parts.filter((part) => part !== undefined && part.length > 0).join(" · ");
const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

const routine = (text: string): EventWords => ({ text, tone: "plain", routine: true });
const note = (text: string, tone: EventTone = "plain"): EventWords => ({ text, tone });
const noticed = (tone: EventTone, notice: EventNotice): EventWords => ({ text: join(notice.title, notice.more), tone, notice });

/** `claude-opus-5-6` as a person says it: "Opus 5.6". Any other id is left as it is. */
export function modelNameOf(id: string): string {
  const known = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/.exec(id);
  if (known === null) return id;
  return `${known[1]![0]!.toUpperCase()}${known[1]!.slice(1)} ${known[2]}${known[3] !== undefined ? `.${known[3]}` : ""}`;
}

/** "about 2k tokens": an estimate, and said as one. */
export function aboutTokens(tokens: number): string {
  return `about ${tokenFigure(tokens)} tokens`;
}
/** 850, 2k, 6.2k, 1.3M. */
export function tokenFigure(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const [n, unit] = tokens < 999_500 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"];
  return `${n < 100 ? Number(n.toFixed(1)) : Math.round(n)}${unit}`;
}

/** When a limit starts again, on the person's clock: the time today, else the day too. */
function resetOf(seconds: number | undefined, now: number): string | undefined {
  if (seconds === undefined) return undefined;
  const at = new Date(seconds * 1000);
  const today = at.toDateString() === new Date(now).toDateString();
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  return `resets ${today ? at.toLocaleTimeString([], clock) : at.toLocaleString([], { month: "short", day: "numeric", ...clock })}`;
}

const WINDOWS: Record<string, string> = {
  five_hour: "5-hour window",
  seven_day: "weekly limit",
  seven_day_opus: "weekly Opus limit",
  seven_day_sonnet: "weekly Sonnet limit",
  seven_day_overage_included: "weekly limit with extra usage",
  overage: "extra usage",
};

function limitWords(info: Fields, now: number): EventWords {
  const type = str(info["rateLimitType"]);
  const window = type === undefined ? undefined : (WINDOWS[type] ?? spaced(type));
  const status = str(info["status"]);
  if (status === "allowed") return routine(join("Usage is within its limit", window));
  const resets = resetOf(num(info["resetsAt"]), now);
  if (status === "rejected") return { text: join("Usage limit reached", window, resets), tone: "warn", limit: "Usage limit reached" };
  const used = num(info["utilization"]);
  if (status === "allowed_warning") {
    const label = used !== undefined ? `Usage at ${Math.round(used * 100)}%` : "Usage near its limit";
    return { text: join(label, window, resets), tone: "warn", limit: label };
  }
  return routine(join("Usage limits checked", window));
}

function statusWords(e: Fields): EventWords {
  const status = str(e["status"]);
  if (status === "requesting") return routine("Asked the model for its next step");
  if (status === "compacting") return routine("Compacting the conversation");
  if (status !== undefined) return routine(`Status: ${spaced(status)}`);
  const failed = str(e["compact_error"]);
  if (failed !== undefined || e["compact_result"] === "failed") return note(join("The conversation could not be compacted", failed), "warn");
  if (e["compact_result"] !== undefined) return routine("Finished compacting the conversation");
  const mode = str(e["permissionMode"]);
  return routine(mode !== undefined ? `Permission mode: ${spaced(mode)}` : "Status cleared");
}

function retryWords(e: Fields): EventWords {
  const attempt = num(e["attempt"]);
  const most = num(e["max_retries"]);
  const code = num(e["error_status"]);
  const why = str(e["error"]);
  return note(
    join(
      code !== undefined ? `The model's service answered with an error (${join(String(code), why !== undefined ? spaced(why) : undefined)}), tried again` : "The model didn't answer, tried again",
      attempt !== undefined ? `${attempt}${most !== undefined ? ` of ${most}` : ""}` : undefined,
    ),
    "warn",
  );
}

/** How a background task or subagent ended, which the agent says as this line and nothing else. */
function taskEndWords(e: Fields): EventWords {
  const summary = str(e["summary"]);
  const name = summary !== undefined ? ` “${oneLine(summary)}”` : "";
  if (e["status"] === "failed") return note(`the background task${name} failed`, "bad");
  if (e["status"] === "stopped") return note(`the background task${name} was stopped before it finished`, "warn");
  return note(join("Background task finished", summary !== undefined ? oneLine(summary) : undefined));
}

function hookWords(subtype: string, e: Fields): EventWords {
  const name = join(str(e["hook_name"]) ?? "a hook", str(e["hook_event"]));
  if (subtype === "hook_started") return routine(`Hook started: ${name}`);
  if (subtype === "hook_progress") return routine(`Hook running: ${name}`);
  const outcome = str(e["outcome"]);
  if (outcome === undefined || outcome === "success") return routine(`Hook ran: ${name}`);
  return note(`Hook ${outcome === "error" ? "failed" : spaced(outcome)}: ${name}`, "warn");
}

function systemWords(subtype: string, e: Fields): EventWords | undefined {
  switch (subtype) {
    case "init": {
      const model = str(e["model"]);
      return routine(join("Session started", model !== undefined ? modelNameOf(model) : undefined));
    }
    case "status":
      return statusWords(e);
    case "api_retry":
      return retryWords(e);
    case "api_error": {
      const error = fieldsOf(e["error"]);
      const said = str(error["formatted"]) ?? str(error["message"]);
      return note(join("A request to the model failed", said !== undefined ? oneLine(said) : undefined), "warn");
    }
    case "commands_changed": {
      const n = sizeOf(e["commands"]);
      return routine(n !== undefined ? `${count(n, "command")} available to the agent` : "The agent's commands changed");
    }
    case "background_tasks_changed": {
      const n = sizeOf(e["tasks"]);
      return routine(n === undefined || n === 0 ? "No background tasks running" : `${count(n, "background task")} running`);
    }
    case "task_started":
      return routine(join(str(e["subagent_type"]) !== undefined ? "Subagent started" : e["is_backgrounded"] === true ? "Background task started" : "Task started", str(e["description"])));
    case "task_updated": {
      const status = str(fieldsOf(e["patch"])["status"]);
      return routine(join("Task updated", status !== undefined ? spaced(status) : undefined));
    }
    case "task_notification":
      return taskEndWords(e);
    case "task_summary":
      return note(join("What the agent is doing", str(e["detail"]) ?? str(e["summary"])));
    case "post_turn_summary":
      return note(join("The agent's summary of this turn", str(e["status_detail"]), str(e["needs_action"]) !== undefined ? `needs you: ${str(e["needs_action"])!}` : undefined));
    case "hook_started":
    case "hook_progress":
    case "hook_response":
      return hookWords(subtype, e);
    case "session_state_changed":
      return routine(join("The agent's session", str(e["state"]) !== undefined ? spaced(str(e["state"])!) : "changed"));
    case "notification": {
      const said = str(e["text"]);
      return said === undefined ? undefined : note(oneLine(said));
    }
    case "local_command_output": {
      const said = str(e["content"]);
      return note(join("Command output", said !== undefined ? oneLine(said) : undefined));
    }
    case "files_persisted": {
      const n = sizeOf(e["files"]);
      return routine(n !== undefined ? `${count(n, "file")} saved` : "Files saved");
    }
    case "memory_recall": {
      const n = sizeOf(e["memories"]);
      return note(n !== undefined ? `Recalled ${count(n, "memory", "memories")}` : "Recalled its memories");
    }
    case "mirror_error":
      return note(join("The session could not be copied to its store", str(e["error"])), "warn");
    case "permission_denied": {
      const tool = str(e["tool_name"]);
      const callId = str(e["tool_use_id"]);
      const why = str(e["decision_reason"]) ?? str(e["message"]);
      return noticed("bad", {
        title: `Permission denied${tool !== undefined ? `: ${toolDisplayOf(tool).title}` : ""}`,
        ...(why !== undefined ? { more: oneLine(why) } : {}),
        denied: { ...(callId !== undefined ? { callId } : {}) },
      });
    }
    case "informational": {
      const said = str(e["content"]);
      if (said === undefined) return undefined;
      const level = str(e["level"]);
      if (level === undefined || level === "info") return note(oneLine(said));
      return noticed(level === "warning" ? "warn" : "plain", { title: oneLine(said) });
    }
    case "model_refusal_fallback": {
      const from = str(e["original_model"]);
      const to = str(e["fallback_model"]);
      const why = str(e["api_refusal_explanation"]);
      const said = str(e["content"]);
      // Going back to the first model is said in the agent's own words: nobody declined anything then.
      const switched =
        e["direction"] !== "revert" && from !== undefined && to !== undefined
          ? `${modelNameOf(from)} declined, so ${modelNameOf(to)} ${e["scope"] === "local" ? "gave this one answer" : "answered from here"}.`
          : said !== undefined
            ? sentence(oneLine(said))
            : undefined;
      const withdrawn = (sizeOf(e["retracted_message_uuids"]) ?? 0) > 0 ? "What was written before that was withdrawn." : undefined;
      const more = [switched, why !== undefined ? sentence(oneLine(why)) : undefined, withdrawn].filter((s) => s !== undefined).join(" ");
      return noticed("plain", { title: "Switched to another model", ...(more.length > 0 ? { more } : {}) });
    }
    case "model_refusal_no_fallback":
      return declined(str(e["api_refusal_explanation"]) ?? str(e["content"]));
    default:
      return undefined;
  }
}

const declined = (why: string | undefined): EventWords => noticed("bad", { title: "The model declined to answer this", ...(why !== undefined ? { more: sentence(oneLine(why)) } : {}) });

/** A streamed event, or a `system` line of the session file, in words. */
export function wordsOfEvent(payload: JsonValue, now = Date.now()): EventWords {
  const e = fieldsOf(payload);
  const type = str(e["type"]) ?? "provider event";
  const subtype = str(e["subtype"]) ?? "";
  const known = ((): EventWords | undefined => {
    switch (type) {
      case "system":
        return systemWords(subtype, e);
      case "rate_limit_event":
        return limitWords(fieldsOf(e["rate_limit_info"]), now);
      case "tool_progress": {
        const tool = str(e["tool_name"]);
        const s = num(e["elapsed_time_seconds"]);
        return routine(join(`${tool !== undefined ? toolDisplayOf(tool).title : "A call"} is still running`, s !== undefined ? `${Math.round(s)} s so far` : undefined));
      }
      case "tool_use_summary": {
        const said = str(e["summary"]);
        return said === undefined ? undefined : note(oneLine(said));
      }
      case "auth_status": {
        const error = str(e["error"]);
        if (error !== undefined) return note(join("Signing in failed", oneLine(error)), "warn");
        return routine(e["isAuthenticating"] === true ? "Signing in" : "Signed in");
      }
      case "prompt_suggestion": {
        const said = str(e["suggestion"]);
        return note(join("Suggested next message", said !== undefined ? oneLine(said) : undefined));
      }
      case "control_response":
        return routine("The agent answered a request from JaiRA");
      default:
        return undefined;
    }
  })();
  // A type with no words here keeps the agent's own name: its vocabulary grows, and a filter would
  // quietly shrink the log each time it did.
  return known ?? note(subtype.length > 0 ? `${type}: ${subtype}` : type);
}

const names = (value: unknown): string | undefined => {
  const list = Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];
  if (list.length === 0) return undefined;
  return list.length <= 3 ? list.join(", ") : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;
};

/** What the agent put in front of the model beside the conversation: one `attachment` line. */
function contextWords(a: Fields): EventWords {
  const type = str(a["type"]);
  switch (type) {
    case "prompt_snapshot":
      return routine("System prompt recorded");
    case "deferred_tools_delta":
    case "deferred_tools_record": {
      const n = sizeOf(a["addedNames"]);
      return routine(type === "deferred_tools_record" ? "Tools it can load recorded" : n !== undefined && n > 0 ? `Told the model of ${count(n, "tool")} it can load` : "The tools it can load changed");
    }
    case "mcp_instructions_delta":
      return routine(join("Added instructions from connected servers", names(a["addedNames"])));
    case "date":
    case "date_change":
      return routine(join("Told the model the date", str(a["date"]) ?? str(a["newDate"])));
    case "instructions": {
      const n = sizeOf(a["files"]);
      return routine(join("Added the project's instructions", n !== undefined && n > 0 ? count(n, "file") : undefined));
    }
    case "skill_listing": {
      const n = num(a["skillCount"]);
      return routine(n !== undefined ? `Told the model of ${count(n, "skill")}` : "Told the model of its skills");
    }
    case "agent_listing_delta":
      return routine(join("Told the model which subagents it has", names(a["addedTypes"])));
    case "environment":
      return routine(join("Told the model where it is working", str(fieldsOf(a["snapshot"])["workingDirectory"])));
    case "model":
      return routine(join("Told the model which one it is", str(fieldsOf(a["identity"])["marketingName"])));
    case "session_context":
      return routine("Added details of this session");
    case "credential_org":
      return routine("Signed-in organization recorded");
    case "silent_turn_reminder":
      return routine("Reminded the agent to say what it is doing");
    case "structured_output":
      return routine("Structured answer recorded");
    case "total_tokens_reminder":
      return routine("Told the model how many tokens are left");
    case "remote_session_change":
      return routine("Told the agent how to sign its commits");
    case "queued_command":
      return routine("A waiting message reached the agent");
    case "thinking_drop":
      return routine("Older thinking left out of the request");
    case "edited_text_file":
      return note(join("A file changed since the agent read it", str(a["filename"])));
    case "command_permissions":
      return routine("Permissions for a command recorded");
    case "task_reminder":
      return routine("Reminded the agent of its task list");
    case "file":
    case "compact_file_reference":
      return routine(join("Added a file to the conversation", str(a["displayPath"]) ?? str(a["filename"])));
    case "hook_additional_context":
      return note(join("A hook added context", str(a["hookName"])));
    case "critical_system_reminder":
      return routine("Reminded the agent of its instructions");
    default:
      return note(type !== undefined ? `context: ${type}` : "context");
  }
}

/** A line of the agent's own session file, in words. */
export function wordsOfLine(line: JsonValue): EventWords {
  const e = fieldsOf(line);
  const type = str(e["type"]) ?? "unknown line";
  switch (type) {
    case "attachment":
      return contextWords(fieldsOf(e["attachment"]));
    case "queue-operation": {
      const op = str(e["operation"]);
      if (op === "enqueue") return routine("A message joined the agent's queue");
      if (op === "dequeue") return routine("The agent took a message from its queue");
      if (op === "remove") return routine("A message left the agent's queue");
      return note(`queued: ${op ?? "operation"}`);
    }
    case "api-request": {
      const model = str(fieldsOf(e["params"])["model"]);
      return routine(join("Request sent to the model", model !== undefined ? modelNameOf(model) : undefined));
    }
    case "api-request-blob":
      return routine("Part of a request to the model");
    case "api-request-shape":
      return routine("Prompt and tools of a request recorded");
    case "session-owner":
      return routine("Signed-in account recorded");
    case "mode":
      return routine(join("Mode", str(e["mode"]) !== undefined ? spaced(str(e["mode"])!) : undefined));
    case "tools-used":
      return routine(join("Tools used so far", names(e["tools"])));
    case "cost-state": {
      const cost = num(e["totalCostUSD"]);
      return routine(join("Running cost recorded", cost !== undefined ? `$${cost.toFixed(2)}` : undefined));
    }
    case "file-history-snapshot":
      return routine("File versions recorded");
    case "data-flow-records":
    case "data-flow-incomplete":
      return routine("Where the agent's data came from, recorded");
    // Its meaning is not published: its own name, and what it is.
    case "atis-latch":
      return routine("Claude Code's own bookkeeping · atis-latch");
    default:
      return note(type);
  }
}

/** Why a turn stopped before its answer was done — the finish reasons that say so; any other ending adds nothing. */
export function wordsOfEnding(reason: string, detail?: string): EventWords | undefined {
  switch (reason) {
    case "context-full":
      return noticed("warn", { title: "Stopped: the conversation is full", more: "The reply may be cut off.", next: "compact" });
    case "length":
      return noticed("warn", { title: "Stopped: the reply reached its length limit", next: "continue" });
    case "max-turns":
      return noticed("warn", { title: "Stopped: the agent used all the steps it was allowed", next: "continue" });
    case "max-budget":
      return noticed("warn", { title: "Stopped: the run reached its spending limit" });
    case "content-filter":
      return declined(detail);
    default:
      return undefined;
  }
}
