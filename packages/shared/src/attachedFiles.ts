/** The files that go with a chat message, written after its words as blocks: how the composer puts them in, and how they are found again. */

export interface AttachedFile {
  name: string;
  /** What is in it. Absent: it is only named, with `note` saying why. */
  text?: string;
  note?: string;
}

const blockOf = (file: AttachedFile): string => (file.text === undefined ? `Attached: ${file.name} (${file.note ?? "not included"})` : `Attached: ${file.name}\n\`\`\`\n${file.text}\n\`\`\``);

export function withAttached(text: string, files: readonly AttachedFile[]): string {
  return files.length === 0 ? text : [text, ...files.map(blockOf)].filter((part) => part !== "").join("\n\n");
}

/** A message's words, and everything from its first file on. */
export function splitAttached(message: string): { text: string; files: string } {
  const at = /(^|\n\n)Attached: /.exec(message);
  return at === null ? { text: message, files: "" } : { text: message.slice(0, at.index), files: message.slice(at.index + at[1]!.length) };
}
