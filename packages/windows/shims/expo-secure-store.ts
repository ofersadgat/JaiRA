/**
 * `expo-secure-store` on Windows (experiment): kept in memory, so a pairing lasts until the window
 * closes. The real one would sit on the Windows Credential Locker (`PasswordVault`), through a native
 * module of this package's own.
 */
const kept = new Map<string, string>();

export async function getItemAsync(key: string): Promise<string | null> {
  return kept.get(key) ?? null;
}
export async function setItemAsync(key: string, value: string): Promise<void> {
  kept.set(key, value);
}
export async function deleteItemAsync(key: string): Promise<void> {
  kept.delete(key);
}
