/**
 * The pictures a conversation names (decision 0041 §9): kept by the engine as files, and read from it by
 * their paths. A picture is said in words, `pictureLine`'s, so here is what those words are drawn from.
 */
import { createContext, useEffect, useState } from "react";
import { type SaidPicture } from "@jaira/shared/browser";
import { fileFromText, type ComposerFile } from "./composerCards";
import { invoke } from "./store";

/** The framework's `PickedFile`, said here: its entry brings React Native's own timers into this package. */
interface PickedFile {
  name: string;
  size: number;
  type: string;
  text?: string;
  data?: string;
}

/** Read already, the newest last: a conversation scrolled back to draws its pictures at once. */
const read = new Map<string, Promise<string>>();
const KEPT = 40;

function srcOf(path: string, project: string | undefined): Promise<string> {
  const key = `${project ?? ""}\n${path}`;
  const held = read.get(key) ?? invoke("picture:read", { path, ...(project !== undefined ? { project } : {}) }).then(({ data, mediaType }) => `data:${mediaType};base64,${data}`);
  read.delete(key);
  read.set(key, held);
  held.catch(() => read.get(key) === held && read.delete(key));
  for (const old of read.keys()) if (read.size > KEPT) read.delete(old);
  return held;
}

/** A kept picture as something an image can draw: nothing while it is read, `null` when it is not there any more. */
export function useKeptPicture(path: string, project: string | undefined): string | null | undefined {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let live = true;
    setSrc(undefined);
    srcOf(path, project).then((next) => live && setSrc(next), () => live && setSrc(null));
    return () => void (live = false);
  }, [path, project]);
  return src;
}

/** What made a picture a message was answered with, and what it cost, as its caption says it. */
export interface MadeBy {
  model?: string;
  costUsd?: number;
}

/** What a transcript's pictures are read from, and what made each, by the turn it answers in. */
export const MessagePicturesContext = createContext<{ project: string | undefined; made: ReadonlyMap<number, MadeBy> } | null>(null);

/** `google/gemini-3-pro-image · $0.04`. What nobody could price says so: it is not free. */
export function madeWords({ model, costUsd }: MadeBy): string {
  const cost = costUsd === undefined ? "cost unknown" : costUsd > 0 && costUsd < 0.01 ? "under $0.01" : `$${costUsd.toFixed(2)}`;
  return [model?.slice(model.indexOf("/") + 1), cost].filter((word) => word !== undefined && word !== "").join(" · ");
}

// --- what goes with a message ------------------------------------------------------------------------

/** A picture a model can be given. An SVG is text, and goes as that. */
export const isPictureFile = ({ name, type }: { name: string; type: string }): boolean => (type !== "" ? type.startsWith("image/") && !type.startsWith("image/svg") : /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(name));

/** As big a picture as is kept (the engine's `PICTURE_MAX`). */
export const PICTURE_MOST = 30 * 1024 * 1024;

let coming = 0;

/**
 * Files picked or dropped, as they go with a message. A picture is handed to the engine to keep: `now` has
 * it as one on its way, and `later` says what became of it.
 */
export function receivedFiles(files: readonly PickedFile[], project: string | undefined): { now: ComposerFile[]; later: Array<Promise<{ coming: number; file: ComposerFile }>> } {
  const later: Array<Promise<{ coming: number; file: ComposerFile }>> = [];
  const now = files.map((file): ComposerFile => {
    if (!isPictureFile(file)) return fileFromText(file.name, file.size, file.type, file.text);
    if (file.data === undefined) return { name: file.name, note: file.size > PICTURE_MOST ? `${Math.round(file.size / 1024 / 1024)} MB — too large to include` : "could not be read" };
    const id = ++coming;
    later.push(
      invoke("picture:keep", { name: file.name, data: file.data, ...(project !== undefined ? { project } : {}) }).then(
        ({ name, path }: SaidPicture) => ({ coming: id, file: { name, picture: path } }),
        (e: unknown) => ({ coming: id, file: { name: file.name, note: e instanceof Error ? e.message : String(e) } }),
      ),
    );
    return { name: file.name, coming: id };
  });
  return { now, later };
}
