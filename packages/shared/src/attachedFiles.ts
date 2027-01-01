/** The files that go with a chat message, written after its words as blocks: how the composer puts them in, and how they are found again. */

export interface AttachedFile {
  name: string;
  /** What is in it. Absent: it is only named, with `note` saying why. */
  text?: string;
  note?: string;
  /** A picture: the file it is kept in, which the message names in place of what is in it. */
  picture?: string;
}

/** A picture a conversation names: one sent with a message, or one a message was answered with. */
export interface SaidPicture {
  name: string;
  path: string;
}

/** How a conversation says a picture. A model that is given only text reads that there is one, and where. */
export const pictureLine = ({ name, path }: SaidPicture): string => `Attached: ${name} (picture: ${path})`;
const PICTURE = /^Attached: (.+?) \(picture: (.+)\)$/;

const blockOf = (file: AttachedFile): string =>
  file.picture !== undefined ? pictureLine({ name: file.name, path: file.picture }) : file.text === undefined ? `Attached: ${file.name} (${file.note ?? "not included"})` : `Attached: ${file.name}\n\`\`\`\n${file.text}\n\`\`\``;

export function withAttached(text: string, files: readonly AttachedFile[]): string {
  return files.length === 0 ? text : [text, ...files.map(blockOf)].filter((part) => part !== "").join("\n\n");
}

/** A message's words, and everything from its first file on. */
export function splitAttached(message: string): { text: string; files: string } {
  const at = /(^|\n\n)Attached: /.exec(message);
  return at === null ? { text: message, files: "" } : { text: message.slice(0, at.index), files: message.slice(at.index + at[1]!.length) };
}

/** What a turn says, and the pictures it names: a line of its own each, and never one inside a fence, which is some file's text. */
export function splitPictures(said: string): { text: string; pictures: SaidPicture[] } {
  if (!said.includes("(picture: ")) return { text: said, pictures: [] };
  const pictures: SaidPicture[] = [];
  let fence: string | undefined;
  const kept = said.split("\n").filter((line) => {
    const opens = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (opens !== undefined && (fence === undefined || opens.startsWith(fence))) fence = fence === undefined ? opens : undefined;
    const found = fence === undefined ? PICTURE.exec(line) : null;
    if (found !== null) pictures.push({ name: found[1]!, path: found[2]! });
    return found === null;
  });
  return pictures.length === 0 ? { text: said, pictures } : { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), pictures };
}

/** The pictures among `known` that a message names with an @: `what is in @fox.png?`. */
export function picturesNamed(message: string, known: readonly SaidPicture[]): SaidPicture[] {
  const { text } = splitAttached(message);
  return known.filter(({ name }, index) => !known.slice(index + 1).some((one) => one.name === name) && new RegExp(`(?:^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`).test(text));
}
