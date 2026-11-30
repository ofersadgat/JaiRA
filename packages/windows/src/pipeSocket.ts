import type { FrameSocket } from "../../client/bridges/engineBridge";
import { host, log, onPipeClosed, onPipeFrame } from "./host";

/**
 * The engine's local pipe, as the `WebSocket` the bridge speaks to (`engineBridge`'s `socket`): one
 * message per frame. The native module does the length-prefixed framing (`enginePipe.ts`), so a frame
 * arrives here whole, as the JSON text it was sent as.
 *
 * `url` is the pipe's path (`\\.\pipe\jaira-<user>-<hash>`), read from `engine.json` before each attempt.
 */
export function pipeSocket(path: string): FrameSocket {
  let id: number | undefined;
  let closed = false;
  const unsubscribe: Array<() => void> = [];
  const socket: FrameSocket = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      if (id === undefined || closed) return;
      host.pipeSend(id, data).catch((e: unknown) => finish(e instanceof Error ? e.message : String(e)));
    },
    close() {
      if (closed) return;
      if (id !== undefined) host.pipeClose(id);
      finish("closed");
    },
  };
  const finish = (reason: string): void => {
    if (closed) return;
    closed = true;
    for (const off of unsubscribe) off();
    socket.onclose?.({ reason });
  };
  unsubscribe.push(
    onPipeFrame((event) => {
      if (event.id === id) socket.onmessage?.({ data: event.data });
    }),
    onPipeClosed((event) => {
      if (event.id === id) finish(event.reason);
    }),
  );
  host.pipeOpen(path).then(
    (opened) => {
      if (closed) {
        host.pipeClose(opened);
        return;
      }
      id = opened;
      socket.onopen?.({});
    },
    (e: unknown) => {
      let message = e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : String(e);
      // An engine started as administrator makes a pipe only an elevated process may write to.
      if (/access is denied/i.test(message)) message = "the engine runs as administrator and this window does not: start both the same way";
      log(`pipe ${path}: ${message}`);
      socket.onerror?.({ message });
      finish(message);
    },
  );
  return socket;
}
