/**
 * `expo-crypto` on Windows (experiment). Only `getRandomBytes` is used (`bridges/nearby.native.ts`), for
 * pairing by a code on the LAN. There is no secure source here yet, and a weak one would weaken the
 * pairing's key exchange, so it uses `crypto.getRandomValues` where the runtime has it and refuses
 * otherwise, rather than fall back to `Math.random`.
 */
export function getRandomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  const source = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (source?.getRandomValues === undefined) throw new Error("No secure random source on Windows yet.");
  source.getRandomValues(bytes);
  return bytes;
}
