/**
 * Playing what reading aloud answers (`speech:speak`'s WAV, base64) where the window can: decoded and
 * played by Web Audio, which the Electron app's renderer has. Not an `Audio` of a blob URL: the page's
 * policy (`clientPolicy`, `default-src 'none'` with no `media-src`) refuses that ("Media load rejected by
 * URL safety check"), and Web Audio loads nothing by URL. JaiRA for Windows (React Native) has no Web
 * Audio, so there is nothing to play it with: {@link canPlaySound} says so, and Settings offers no "Try it" there.
 */

/** Can this window play a WAV: Web Audio. */
export function canPlaySound(): boolean {
  const scope = globalThis as { AudioContext?: unknown };
  return typeof scope.AudioContext === "function";
}

/** A WAV's bytes from its base64. */
export function wavBytesOf(base64: string): Uint8Array {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Play a WAV (base64) here, resolving once it has played to the end; rejects when this window cannot play
 * sound, or the WAV would not play. Its audio context is closed either way.
 */
export async function playWav(base64: string): Promise<void> {
  if (!canPlaySound()) throw new Error("this window cannot play sound");
  const context = new AudioContext();
  try {
    const sound = await context.decodeAudioData(wavBytesOf(base64).buffer as ArrayBuffer).catch(() => {
      throw new Error("the WAV it answered would not play");
    });
    await new Promise<void>((resolve) => {
      const source = context.createBufferSource();
      source.buffer = sound;
      source.connect(context.destination);
      source.onended = () => resolve();
      source.start();
    });
  } finally {
    void context.close();
  }
}
