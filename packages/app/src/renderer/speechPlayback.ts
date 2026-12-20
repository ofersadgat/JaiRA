/**
 * Playing what reading aloud answers (`speech:speak`'s WAV, base64) where the window can: an `Audio` of a
 * blob URL, which the Electron app's renderer has. JaiRA for Windows (React Native) has no `Audio`, so
 * there is nothing to play it with: {@link canPlaySound} says so, and Settings offers no "Try it" there.
 */

/** Can this window play a WAV: an `Audio` element and blob URLs. */
export function canPlaySound(): boolean {
  const scope = globalThis as { Audio?: unknown; URL?: { createObjectURL?: unknown }; Blob?: unknown };
  return typeof scope.Audio === "function" && typeof scope.Blob === "function" && typeof scope.URL?.createObjectURL === "function";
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
 * sound, or the WAV would not play. Its blob URL is let go of either way.
 */
export async function playWav(base64: string): Promise<void> {
  if (!canPlaySound()) throw new Error("this window cannot play sound");
  const url = URL.createObjectURL(new Blob([wavBytesOf(base64) as BlobPart], { type: "audio/wav" }));
  try {
    const audio = new Audio(url);
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("the WAV it answered would not play"));
      audio.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
