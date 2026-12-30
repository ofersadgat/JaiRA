/**
 * What the composer's CARDS compute — a model id's parts, the words beside a thinking level,
 * where a value came from, and a mentioned or attached file. The cards themselves are
 * `packages/universal/src/components/chat/ComposerCards.tsx`; what the model picker works out is
 * `modelPicker.ts`'s.
 */
import type { WritableSetLayer } from "@jaira/shared/browser";

/** What each thinking level buys, so the word is not the only thing to go on. */
export const EFFORT_HINTS: Record<string, string> = {
  none: "no reasoning at all",
  minimal: "barely any",
  low: "quickest, least deliberation",
  medium: "a balance",
  high: "works the problem",
  xhigh: "deeper — slower and dearer",
  max: "as deep as the model goes",
  ultra: "max, and hands parts off",
};

/** A model as the picker sees it — the id, and what it can be given and produce. */
export interface PickModel {
  id: string;
  input: string[];
  output: string[];
  /** An agent's own row: its reasoning levels in a few words (`low–max`). */
  levels?: string;
  /** The library's id for the model itself, the same on every route; the thinking levels it takes (none: `[]`), and its own default. */
  canonical?: string;
  efforts?: string[];
  defaultEffort?: string;
  /** What it is called and the parts of that, by the library (`ModelNaming`). Absent from an engine older than it. */
  naming?: { name: string; short: string; family: string; version: string; latest: boolean; variant?: string; runs?: { short: string; version: string } };
  /** When it came out, in seconds; dollars per million tokens; what an alias runs now. Absent where the catalog does not say. */
  released?: number;
  price?: { input: number; output: number };
  runs?: string;
}

/**
 * The tier between route and model, when a route HAS one.
 *
 * `openrouter/openai/gpt-5` names a route, then whose model it is, then the model — three parts.
 * `anthropic/claude-sonnet-5` has two. Read off the id rather than a list of special cases, so any other
 * aggregating route gets it for free.
 */
export function tierOf(id: string): { route: string; group?: string; leaf: string } {
  const parts = id.split("/");
  const route = parts[0] ?? "";
  if (parts.length >= 3) return { route, group: parts[1]!, leaf: parts.slice(2).join("/") };
  return { route, leaf: parts.slice(1).join("/") };
}

/** Every modality any known model mentions, so the filters are the real vocabulary and not a guess. */
export function modalitiesOf(models: readonly PickModel[], side: "input" | "output"): string[] {
  return [...new Set(models.flatMap((m) => m[side]))].sort();
}

/**
 * The glyph for one modality.
 *
 * Icons rather than words because these are the least interesting thing on the row and the most
 * repeated: four words twice over crowds out the columns, which are what the menu is for.
 */
export function modalityIcon(mode: string): "read" | "web" | "note" | "think" {
  if (mode === "image") return "read";
  if (mode === "audio") return "web";
  if (mode === "text") return "note";
  return "think";
}

/** Whether a model does everything asked for: AND across what is ticked. */
export const modalityMatch = (m: PickModel, needs: { input: readonly string[]; output: readonly string[] }): boolean => needs.input.every((mode) => m.input.includes(mode)) && needs.output.every((mode) => m.output.includes(mode));

/** Where a value came from — what a chip's card says in its head (`CardHead`). */
export function originWordsOf(origin: "override" | "unset" | "inherited" | string, from?: string): { text: string; tone: "own" | "unset" | "plain" } {
  if (origin === "override") return { text: "your choice for this conversation", tone: "own" };
  if (origin === "unset") return { text: "nothing here sets it", tone: "unset" };
  return { text: from === undefined ? "inherited" : `inherited from ${from}`, tone: "plain" };
}

/** Where a kept permission set goes, as the form words it — any of the settings' six layers (decision 0023, amended 2026-11-18). */
export const KEEP_WHERE: Readonly<Record<WritableSetLayer, string>> = {
  project: "in this project",
  base: "for all projects",
  projectYou: "for you in this project",
  you: "for just you",
  projectMachine: "in this project on this machine",
  machine: "on this machine",
};

/**
 * The layers a stack can be kept in, in the order the form offers them: this project's first (else
 * Shared's), as before the other four could be written; then the rest, nearest first. With no project
 * open, none of a project's three.
 */
export function keepLayersOf(hasProject: boolean): WritableSetLayer[] {
  return hasProject ? ["project", "base", "projectYou", "you", "projectMachine", "machine"] : ["base", "you", "machine"];
}

/** Where a bucket is, in a sentence: `at the top level`, `in control`. */
export function bucketPhraseOf(bucket: string): string {
  return bucket === "" ? "at the top level" : `in ${bucket}`;
}

/** The Permissions card's sentence under its rows. */
export function permissionsHintOf(rows: number, matched: boolean, tools: number, bucket: string): string {
  return rows === 0
    ? `No permission sets ${bucketPhraseOf(bucket)} yet. + keeps the tools and modes under Tools as the first.`
    : !matched && tools > 0
      ? `These tools and modes match no permission set ${bucketPhraseOf(bucket)} — + keeps them as a new one.`
      : "A permission set: which tools are offered, and what happens when each is called. Change any of it under Tools and this becomes custom.";
}

/**
 * A file going with the message — dropped on the composer, picked from its clip, or `@`-mentioned.
 *
 * `text` is the file's content when it could be read as text, `note` is why it could not. Both are
 * absent from a file that is empty, which is a fact worth sending rather than an error.
 */
export interface ComposerFile {
  /** What it is called — a bare filename from a drop, a project-relative path from a mention. */
  name: string;
  text?: string;
  /** Why this file is a name and not a content — "3.4 MB, too large to inline", "not text". */
  note?: string;
}

/** As big a file as goes in a message. Past it the name and the size are the honest content. */
export const FILE_MAX = 200_000;

/**
 * One file's bytes, read: named, not decoded, when it is too large or not text.
 *
 * Binary files are named, not decoded. `File.text()` on a PNG succeeds and produces replacement
 * characters, and sending sixty kilobytes of those to a model is worse than saying "it is a PNG".
 */
export function fileFromText(name: string, size: number, type: string, text: string | undefined): ComposerFile {
  if (size > FILE_MAX || text === undefined) return { name, note: `${Math.round(size / 1024)} KB — too large to include` };
  // A NUL byte is the oldest and most reliable "this is not text" test there is, and it costs one
  // scan of a file we have already read.
  if (text.includes("\u0000")) return { name, note: `${type || "binary"} — not text` };
  return { name, text };
}

/**
 * The message as it is actually sent: what was typed, then each file under a heading.
 *
 * Fenced, with the name on the fence, because the alternative is a model guessing where a pasted
 * file starts and stops. The typed text comes FIRST — it is the instruction, and burying it under
 * four attachments is how an instruction gets skimmed past.
 */
export function withFiles(text: string, files: readonly ComposerFile[]): string {
  if (files.length === 0) return text;
  const blocks = files.map((file) => (file.text === undefined ? `Attached: ${file.name} (${file.note ?? "not included"})` : `Attached: ${file.name}\n\`\`\`\n${file.text}\n\`\`\``));
  return [text, ...blocks].filter((part) => part !== "").join("\n\n");
}

/**
 * Where an `@` completion stands, or `null`: only an `@` at the start of a WORD opens the picker, so
 * an email address in a pasted paragraph does not — and only while the run of characters after it has
 * no space in it, which is what makes the list close by itself when the person carries on writing.
 */
export function mentionAt(text: string, caret: number): { at: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  const opens = at === 0 || (at > 0 && /\s/.test(before[at - 1] ?? ""));
  const query = before.slice(at + 1);
  if (at === -1 || !opens || /\s/.test(query)) return null;
  return { at, query };
}

/** The draft with a picked path put where the `@` was. */
export function withMention(draft: string, mention: { at: number; query: string }, path: string): string {
  return `${draft.slice(0, mention.at)}@${path} ${draft.slice(mention.at + 1 + mention.query.length)}`;
}
