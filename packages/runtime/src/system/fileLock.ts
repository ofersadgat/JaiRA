/**
 * The machine-wide lock on the real mouse and keyboard on macOS (decision 0019 §Posted input): an
 * exclusive BSD `flock` on {@link REAL_INPUT_LOCK_FILE}, taken by opening the file with `O_EXLOCK`.
 * Any program shares it by taking the same lock on the same file; the kernel lets go of it when the
 * descriptor closes — the call done, or its holder ended however it ended.
 *
 * Asked without blocking (`O_NONBLOCK`) and again every {@link LOCK_POLL_MS}, so a wait never holds
 * one of libuv's threads and an abort is seen within one poll.
 */
import { closeSync, constants, openSync } from "node:fs";
import { SystemToolRefusal } from "./types";

/** Darwin's `open` flags Node does not name. */
const O_EXLOCK = 0x20;
const O_NONBLOCK = 0x4;

export const LOCK_POLL_MS = 100;

type Opener = (path: string, flags: number, mode: number) => number;

/**
 * Take the lock, waiting at most `waitMs`: the descriptor that holds it (close it to let go), or
 * `undefined` when another holder kept it the whole wait. An abort ends the wait as the person's stop.
 */
export async function takeFileLock(path: string, waitMs: number, signal?: AbortSignal, open: Opener = openSync): Promise<number | undefined> {
  const flags = constants.O_RDONLY | constants.O_CREAT | O_EXLOCK | O_NONBLOCK;
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (signal?.aborted === true) throw new SystemToolRefusal("stopped by the person");
    try {
      // 0o666: another person's program on this Mac can take the same lock (the umask has the last word).
      return open(path, flags, 0o666);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "EAGAIN" && code !== "EWOULDBLOCK") throw e;
    }
    if (Date.now() >= deadline) return undefined;
    await new Promise((resolve) => setTimeout(resolve, Math.min(LOCK_POLL_MS, Math.max(1, deadline - Date.now()))));
  }
}

/** Let go of a lock {@link takeFileLock} took. */
export function releaseFileLock(fd: number, close: (fd: number) => void = closeSync): void {
  try {
    close(fd);
  } catch {
    // Closed already: nothing is held.
  }
}
