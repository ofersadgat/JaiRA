import { host } from "../src/host";

/** `expo-clipboard` on Windows: the system clipboard, through the window's module (`JairaHost`). */
export function setStringAsync(text: string): Promise<boolean> {
  return host.setClipboard(text);
}
export function getStringAsync(): Promise<string> {
  return host.getClipboard();
}
