import { engineJobFor, isModelDownloadJob, isSpeechJob, useLocalEngines, useSpeech } from "@jaira/ui/connectionsModel";
import { canPlaySound } from "@jaira/ui/speechPlayback";
import { modelDownloadSubject, speechEngineSubject, speechModelSubject, type ConnectRequest, type EnginesView, type JobView, type SpeechView } from "@mist-weaver-framework/settings-ui";
import { useShell } from "../../app/shell";

/**
 * This machine's engines and models, and what a press on them does: the engines under Connections and the
 * library and folders under Models draw the same look (`localEngines:look`, `speech:look`). An install
 * or a download is one of the install jobs, its log kept in the store; a use, a serve and a model's
 * options are settings writes in the layer Settings is editing.
 */
export interface EnginesHere {
  view: EnginesView | undefined;
  speech: SpeechView | undefined;
  /** Why this machine could not be looked at. */
  problem: string | undefined;
  speechProblem: string | undefined;
  busy: boolean;
  checking: boolean;
  /** Look again; `releases`: and ask which builds there are. */
  look: (releases?: boolean) => void;
  onConnect: (request: ConnectRequest) => Promise<void>;
  jobFor: (subject: string) => JobView | undefined;
  hide: (id: string) => void;
  /** Read a line aloud, in a window that can play sound. */
  onTrySpeak: ((text: string, voice: string | undefined, model?: string) => Promise<void>) | undefined;
}

export function useEngines(): EnginesHere {
  const { state, actions } = useShell();
  const engines = useLocalEngines(true, state.availability.checkedAt);
  const speech = useSpeech(true, state.availability.checkedAt);
  const layer = state.configLayer;
  const onSpeech = async (request: ConnectRequest): Promise<SpeechView | undefined | void> => {
    switch (request.type) {
      case "speech-install":
        // A speech build's id begins with its kind (`whisper:ggml-org:…`, `audiocpp:…`): its job's subject is the kind's.
        return actions.speechJob({ type: "install", build: request.build, subject: speechEngineSubject(request.build.startsWith("audiocpp:") ? "audiocpp" : "whisper") });
      case "speech-cancel-install":
        return actions.cancelSpeechJob({ type: "install", kind: request.kind });
      case "speech-engine-use":
        return actions.speechAct({ type: "use-engine", engine: request.engine }, layer);
      case "speech-engine-remove":
        return actions.speechAct({ type: "remove-engine", engine: request.engine }, layer);
      case "speech-model-download":
        return actions.speechJob({ type: "download", entry: request.entry, ...(request.into !== undefined ? { into: request.into } : {}), subject: speechModelSubject(request.entry) });
      case "speech-model-cancel":
        return actions.cancelSpeechJob({ type: "download", entry: request.entry });
      case "speech-model-remove":
        return actions.speechAct({ type: "remove-model", model: request.model }, layer);
      case "speech-use":
        return actions.speechAct({ type: "use", task: request.task, model: request.model, ...(request.voice !== undefined ? { voice: request.voice } : {}), ...(request.alias !== undefined ? { alias: request.alias } : {}) }, layer);
      default:
        return undefined;
    }
  };
  const onEngine = async (request: ConnectRequest): Promise<EnginesView | undefined | void> => {
    switch (request.type) {
      case "engine-install":
        return actions.installEngine(request.build);
      case "engine-use":
        return actions.engineAct({ type: "use", engine: request.engine }, layer);
      case "engine-remove":
        return actions.engineAct({ type: "remove", engine: request.engine }, layer);
      case "engine-serve":
        return actions.engineAct({ type: "serve", model: request.model }, layer);
      case "engine-options":
        return actions.engineAct({ type: "options", model: request.model, profile: request.profile }, layer);
      case "model-download":
        return actions.downloadModel({ repo: request.repo, revision: request.revision, quant: request.quant, ...(request.into !== undefined ? { into: request.into } : {}) }, modelDownloadSubject(request.repo, request.quant));
      case "model-remove":
        return actions.engineAct({ type: "remove-model", model: request.model }, layer);
      case "cancel":
        return isModelDownloadJob(state.installLogs, request.job) ? actions.cancelModelDownload(request.job) : actions.cancelEngineInstall(request.job);
      default:
        return undefined;
    }
  };
  return {
    view: engines.view,
    speech: speech.view,
    problem: engines.problem,
    speechProblem: speech.view === undefined ? speech.problem : undefined,
    busy: state.busy || engines.checking || speech.checking,
    checking: engines.checking || speech.checking,
    look: (releases = false) => {
      engines.check(releases);
      speech.check(releases);
    },
    onConnect: async (request) => {
      if (request.type.startsWith("speech-")) {
        const next = await onSpeech(request);
        if (next) speech.set(next);
        return;
      }
      const next = await onEngine(request);
      if (next) engines.set(next);
    },
    jobFor: engineJobFor(state.installLogs, engines.view, speech.view),
    hide: (id) => actions.hideInstallLog({ kind: isSpeechJob(state.installLogs, id) ? "speech" : isModelDownloadJob(state.installLogs, id) ? "model" : "engine", name: id }),
    onTrySpeak: canPlaySound() ? actions.trySpeak : undefined,
  };
}
