/**
 * What a conversation's model is told of the workflows its messages started (decision 0041 §7). Such a message
 * is answered by the workflow and never reaches the model: the next one that does carries what was asked and
 * what came back, after the person's own words.
 */
import type { SaidPicture } from "./attachedFiles";

export interface NamedRunNote {
  task: string;
  workflow: string;
  /** The message that started it. */
  message: string;
  standing: "running" | "done" | "failed" | "stopped";
  /** Its answer, or why it failed. */
  said?: string;
  /** The pictures its answer is, where it is one or a list of them. */
  pictures?: SaidPicture[];
}

const HEADING = "Since the last reply, workflows named in this conversation:";
const STANDS: Readonly<Record<NamedRunNote["standing"], string>> = { running: "is still running", done: "has finished", failed: "failed", stopped: "was stopped" };
/** How much of one answer goes with the message; the rest is read with `list_tasks`. */
const SAID_LIMIT = 20_000;

/** How a note begins: also how a later message knows it was already told. */
const opening = ({ task, workflow, standing }: Pick<NamedRunNote, "task" | "workflow" | "standing">): string => `The workflow ${workflow} (task ${task}) ${STANDS[standing]}`;

export const toldOf = (told: string, note: Pick<NamedRunNote, "task" | "workflow" | "standing">): boolean => told.includes(opening(note));

export function withNamedRuns(message: string, notes: readonly NamedRunNote[]): string {
  if (notes.length === 0) return message;
  const one = (note: NamedRunNote): string => {
    const said = note.said === undefined || note.said === "" ? "." : note.said.length > SAID_LIMIT ? `: ${note.said.slice(0, SAID_LIMIT)}… (cut short)` : `: ${note.said}`;
    return `${opening(note)}, started by my message "${note.message}"${said}`;
  };
  return `${message}\n\n${HEADING}\n\n${notes.map(one).join("\n\n")}`;
}

/** A message's own words, and the workflows it told of. */
export function withoutNamedRuns(message: string): { said: string; told: string[] } {
  const at = message.lastIndexOf(`\n\n${HEADING}\n\n`);
  if (at < 0) return { said: message, told: [] };
  const told = [...message.slice(at).matchAll(/^The workflow (\S+) \(task [^)\s]+\) (?:is still running|has finished|failed|was stopped), started by my message "/gm)].map((found) => found[1]!);
  return { said: message.slice(0, at), told: [...new Set(told)] };
}
