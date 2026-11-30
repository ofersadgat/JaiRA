import { DeviceEventEmitter } from "react-native";
import { artifactPolicy, type ArtifactPolicy } from "@jaira/shared/browser";
import { host, log } from "./host";

/**
 * Granted artifacts (decision 0020 §4) in JaiRA for Windows. The engine names a grant as the desktop
 * window loads it, `jaira-artifact://<token>/<path>`, which Electron answers with a protocol handler of
 * its own (`registerArtifactProtocol`, desktop.ts), and a phone loads from the engine's HTTP route. This
 * window reaches its engine over a pipe, with no HTTP, so its web views answer an address of their own:
 * `https://<token>.artifact.jaira/<path>` — every grant an origin of its own, as on the desktop. A web
 * view's request for one (`JairaServeArtifacts`, JairaWebView.cpp) comes here; the bytes are the
 * engine's (`engine:servedArtifact`, the peer channel Electron's own link asks), served under the
 * grant's policy, as Electron's handler serves them.
 */
const HOST = "artifact.jaira";

/** Where a grant is loaded from here (`engineBridge`'s `artifactAddress`). */
export function artifactAddressOf(served: string): string {
  const grant = /^jaira-artifact:\/\/([0-9a-f]+)(\/.*)?$/.exec(served);
  return grant === null ? served : `https://${grant[1]!}.${HOST}${grant[2] ?? "/"}`;
}

export interface Served {
  body: string;
  mediaType: string;
  policy: ArtifactPolicy;
  /** A binary body (a canvas's image or font) crosses the pipe as base64. */
  base64?: true;
}

export function installArtifactServing(served: (token: string, path: string) => Promise<Served | null>): void {
  DeviceEventEmitter.addListener("jairaArtifactRequest", (request: { id: number; token: string; path: string }) => {
    void served(request.token, request.path).then(
      (answer) => {
        if (answer === null) {
          host.answerArtifact(request.id, 404, "text/plain; charset=utf-8", "", "no such artifact", false);
          return;
        }
        const binary = answer.base64 === true;
        host.answerArtifact(request.id, 200, binary ? answer.mediaType : `${answer.mediaType}; charset=utf-8`, artifactPolicy(answer.policy), answer.body, binary);
      },
      (e: unknown) => {
        log("artifacts: the engine did not serve", request.token, request.path, e);
        host.answerArtifact(request.id, 502, "text/plain; charset=utf-8", "", "the engine did not answer", false);
      },
    );
  });
}
