/**
 * Where a picture is kept (decision 0041 §9): a file, which a record and a conversation name by its path and
 * never hold. One a model makes is its task's artifact, beside what the task's tools keep; one a person
 * attaches is kept before there need be a task, in the project's own folder for them.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { mediaTypeOf, type FileKeeper } from "@declarative-ai/llm";
import { extensionForMime, pictureLine, type SaidPicture } from "@jaira/shared";
import type { CiArtifactSink } from "./ciArtifacts";

export { isPicture } from "@declarative-ai/promptop";

/** Where the pictures a task's calls make are, among its artifacts. */
export const PICTURES_ROOT = "pictures";
/** The folder of what people attach, beside the tasks' own. */
const ATTACHED_DIR = "attached";

/** The largest picture that is taken from a person, or read back for a window. */
export const PICTURE_MAX = 30 * 1024 * 1024;

/** A file's name from what was asked for: its first few words. */
export function pictureNameOf(prompt: string | undefined): string {
  const words = (prompt ?? "").normalize("NFKD").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.slice(0, 5).join("-").slice(0, 48) || "picture";
}

/** `name.ext`, or the first `name-2.ext`, `name-3.ext`… nothing has. */
function freeName(name: string, extension: string, taken: (file: string) => boolean): string {
  for (let n = 1; ; n++) {
    const file = `${name}${n === 1 ? "" : `-${n}`}.${extension}`;
    if (!taken(file)) return file;
  }
}

const pictureType = (bytes: Uint8Array): string => {
  const type = mediaTypeOf(bytes);
  if (type === undefined) throw new Error("it is not a picture JaiRA can read");
  return type;
};

/** The pictures of one task's calls. `taken`: whether the task has an artifact at that path. */
export function pictureKeeper(options: { sink: () => CiArtifactSink; taken: (logical: string) => boolean }): FileKeeper {
  return {
    async keep({ bytes, mediaType }, { prompt }) {
      const type = mediaTypeOf(bytes) ?? mediaType;
      const name = freeName(pictureNameOf(prompt), extensionForMime(type) ?? "png", (file) => options.taken(`${PICTURES_ROOT}/${file}`));
      const saved = options.sink().save(`${PICTURES_ROOT}/${name}`, bytes);
      return { name, mediaType: type, path: saved.file, hash: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
    },
    // What is read is sent to a model, so a path that names some other file is not read for it.
    async read(path) {
      const bytes = readFileSync(path);
      pictureType(bytes);
      return bytes;
    },
    words: (files) => files.map(pictureLine).join("\n\n"),
  };
}

/** Keep a picture a person attached: the one it already is, where the same bytes are there under its name. */
export function keepAttachedPicture(artifactsDir: string, name: string, bytes: Uint8Array): SaidPicture {
  if (bytes.length > PICTURE_MAX) throw new Error(`it is ${Math.round(bytes.length / 1024 / 1024)} MB, and ${PICTURE_MAX / 1024 / 1024} MB is the most that can be sent`);
  const extension = extensionForMime(pictureType(bytes)) ?? "png";
  const dir = join(artifactsDir, ATTACHED_DIR);
  mkdirSync(dir, { recursive: true });
  const stem = basename(name).replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} _.-]+/gu, "-").trim().slice(0, 80) || "picture";
  let same = false;
  const file = freeName(stem, extension, (each) => {
    const at = join(dir, each);
    return existsSync(at) && !(same = Buffer.compare(readFileSync(at), bytes) === 0);
  });
  if (!same) writeFileSync(join(dir, file), bytes);
  return { name: file, path: join(dir, file) };
}

/** Whether a path a conversation names is a file kept under `dir`, and not merely written as if it were. */
export function keptUnder(dir: string, path: string): boolean {
  if (!isAbsolute(path) || !existsSync(path) || !existsSync(dir)) return false;
  const inside = relative(realpathSync(dir), realpathSync(path));
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
}

/** A kept picture's bytes, and what kind they are. */
export function readKeptPicture(path: string): { bytes: Uint8Array; mediaType: string } {
  const bytes = readFileSync(path);
  return { bytes, mediaType: pictureType(bytes) };
}

/** A picture as a value: what an input that takes one is given, and what `.session.images` holds. */
export const pictureValue = ({ name, path }: SaidPicture): { artifact: true; name: string; format: string; path: string } => {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return { artifact: true, name, format: extension === "jpg" ? "image/jpeg" : `image/${extension === "svg" ? "svg+xml" : extension}`, path };
};
