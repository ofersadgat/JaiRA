/**
 * Dictation in the composer: whether a model takes dictation (`speech:offer`, the settings alone), and a
 * recording sent to it (`speech:transcribe`). The microphone and the turn-taking are the framework's
 * (`@mist-weaver-framework/ui`'s `useDictation`); where this window has no microphone API (JaiRA for
 * Windows, a phone) the composer offers none.
 */
import { useEffect, useState } from "react";
import { invoke } from "./store";

/** Told on the window when Settings puts a speech model to use or stops it, so the composer asks again. */
export const SPEECH_CHANGED = "jaira:speech-changed";

/** The window's events, where it has them (React Native's `window` has none). */
const events = (): Pick<Window, "addEventListener" | "removeEventListener" | "dispatchEvent"> | undefined => {
  const scope = globalThis as { window?: Partial<Window> };
  return typeof scope.window?.addEventListener === "function" && typeof scope.window.dispatchEvent === "function" ? (scope.window as Window) : undefined;
};

/** Settings put a speech model to use or stopped it. */
export function announceSpeechChanged(): void {
  events()?.dispatchEvent(new Event(SPEECH_CHANGED));
}

/** Bytes as base64, in pieces small enough for `String.fromCharCode`. */
export function base64Of(bytes: Uint8Array): string {
  let raw = "";
  for (let at = 0; at < bytes.length; at += 0x8000) raw += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(raw);
}

/** A dictation (a WAV) as words, by what the focused project's family `transcribe` comes to. */
export async function transcribeHere(wav: Uint8Array): Promise<{ text: string }> {
  const { text } = await invoke("speech:transcribe", { wav: base64Of(wav) });
  return { text };
}

/**
 * Whether the composer may offer dictation: a model takes it. Asked on mount, when Settings
 * changes who does it, and when the window comes back to the front (another window may have).
 */
export function useDictationOffer(): boolean {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    const target = events();
    let live = true;
    const ask = (): void => {
      void invoke("speech:offer", undefined).then(
        (offer) => live && setOffered(offer.transcribe),
        () => live && setOffered(false),
      );
    };
    ask();
    target?.addEventListener(SPEECH_CHANGED, ask);
    target?.addEventListener("focus", ask);
    return () => {
      live = false;
      target?.removeEventListener(SPEECH_CHANGED, ask);
      target?.removeEventListener("focus", ask);
    };
  }, []);
  return offered;
}
