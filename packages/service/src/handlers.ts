/**
 * The requests every host answers the same way (decision 0012 §1): one dispatch from a channel of the
 * IPC contract to the {@link AppService} method that answers it. The desktop's main process hands it to
 * Electron's IPC today; the local server's pipe is the next transport over the same table.
 *
 * What is not here is the HOST's own: a save dialog, a download and a clipboard bitmap are Electron's,
 * and the app's updater, its plugin downloads, its licence file and its `jaira` command belong to the
 * installed app — {@link HOST_CHANNELS}. A host answers those itself, and the two tables together cover
 * every channel (checked where they meet, in the desktop's `index.ts`).
 */
import { resolve } from "node:path";
import { isProcessTaskId } from "@jaira/shared";
import type { DetectSchemaRequest, InputSourcesRequest, IpcChannel, TaskAdoptRequest, TaskConnectRequest, TaskConnectUndoRequest, TaskMoveRequest, CopyChoice } from "@jaira/shared";
import type { JsonValue } from "@declarative-ai/json";
import type { DescribeCommandRequest, AgentInstallRequest, GitCliName, HealthItem, LogLevel, MachineForm, SubmitApprovalRequest } from "@jaira/shared";
import type { EngineHostInfo } from "./enginePipe";
import type { EngineClientInfo } from "./engineHost";
import type { AppService, CrashKind } from "./service";
import { LAZY_OVER_LOCAL } from "./lazy";
import type { ChatThreadView, SessionView } from "@jaira/shared";

/** A channel's handler: its request in, its answer (or a promise of it) out. */
export type Handler = (request: never) => unknown;

/** The channels a host answers itself — see the header. */
export const HOST_CHANNELS = [
  "shell:saveFile",
  "shell:exportArtboard",
  "shell:download",
  "shell:copyImageAt",
  "shell:edit",
  "shell:spelling",
  "licenses:read",
  "update:state",
  "update:check",
  "update:download",
  "update:install",
  "update:dismiss",
  "quit:state",
  "quit:answer",
  "quit:shown",
  "plugin:list",
  "plugin:install",
  "plugin:remove",
  "cli:status",
  "cli:install",
  "engine:status",
  "device:self",
] as const satisfies readonly IpcChannel[];

export type HostChannel = (typeof HOST_CHANNELS)[number];
export type ServiceChannel = Exclude<IpcChannel, HostChannel>;

/**
 * Every request the service answers, by channel — this machine's projects here, another machine's
 * forwarded to it (decision 0013 §7, `Federation.route`).
 */
export function serviceHandlers(service: AppService, options: { local?: boolean; lazyOver?: number } = {}): Record<ServiceChannel, Handler> {
  const table = homed(service, localHandlers(service));
  // Another machine asking: answered with THIS machine's workspaces only. Forwarding on would send its
  // own requests back to it, and two machines asking each other for everything would never stop. And
  // whole: a machine keeping a copy keeps what it copies.
  if (options.local === true) return table;
  // A window: a transcript's large values as placeholders, fetched when drawn (decision 0018 §6).
  // `JAIRA_LAZY_OVER` sets it for a window on this machine — to see a phone's transcripts on a desktop.
  const fromEnv = Number(process.env["JAIRA_LAZY_OVER"]);
  lazyViews(service, table, options.lazyOver ?? (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : LAZY_OVER_LOCAL));
  const routed = {} as Record<ServiceChannel, Handler>;
  for (const [channel, handler] of Object.entries(table) as Array<[ServiceChannel, Handler]>) {
    // Homed BEFORE routing too: a task another machine owns is forwarded there whatever the window named.
    routed[channel] = ((asked: unknown) => {
      refuseProcessTask(channel, asked);
      const request = withHome(service, asked);
      return service.federation.route(channel, request) ?? (handler as (request: unknown) => unknown)(request);
    }) as Handler;
  }
  // Starting a task PLACES it, where its project has several workspaces (decision 0013 §5). Only a
  // request made here: one forwarded from another machine was placed there already.
  routed["task:start"] = ((request: Parameters<typeof service.startTask>[0]) => {
    refuseProcessTask("task:start", request);
    return service.federation.route("task:start", request) ?? service.placeAndStart(request);
  }) as Handler;
  // A conversation moved is moved from HERE, the machine whose window asked: it reaches both ends,
  // where the machine the conversation is on may not reach the one it goes to.
  routed["task:relocate"] = ((request: Parameters<typeof service.relocateConversation>[0]) => {
    refuseProcessTask("task:relocate", request);
    return service.relocateConversation(withHome(service, request) as Parameters<typeof service.relocateConversation>[0]);
  }) as Handler;
  // The root's lists span every machine: each online one's, keyed for forwarding, and each offline
  // one's from this machine's copy of it.
  routed["task:all"] = (async (request: unknown) => {
    const local = (await (table["task:all"] as (request: unknown) => unknown)(request)) as unknown[];
    const remote = await service.federation.everyMachine("task:all", request);
    return [...local, ...remote, ...service.offlineTasks(request as { workflows?: string[] } | undefined)];
  }) as Handler;
  // So does what is typed and not sent: each conversation's words are with the engine that owns it.
  routed["draft:list"] = (async (request: unknown) => [...service.draftedChats(), ...(await service.federation.everyMachine("draft:list", request))]) as Handler;
  return routed;
}

/**
 * A request about a task answered where the task is (`AppService.homeOf`), whatever project it named.
 *
 * Every channel whose request names a `taskId` (or `taskIds`, all of one project) means that task's
 * own project by its `project`, so this is one rule rather than one per method — and a new channel
 * gets it without anybody remembering to. The project a request names is the window's guess; the
 * owner is a row in the database, and where they differ the guess is the one that is wrong.
 */
function homed(service: AppService, table: Record<ServiceChannel, Handler>): Record<ServiceChannel, Handler> {
  const out = {} as Record<ServiceChannel, Handler>;
  for (const [channel, handler] of Object.entries(table) as Array<[ServiceChannel, Handler]>) {
    out[channel] = ((request: unknown) => {
      refuseProcessTask(channel, request);
      return (handler as (request: unknown) => unknown)(withHome(service, request));
    }) as Handler;
  }
  return out;
}

/**
 * The channels that take a process task's id (decision 0032, "The view"): its detail is the process,
 * and cancelling, deleting or archiving it stops it. Every other channel about a task refuses one: a
 * process task has no workflow, run, journal or conversation to act on.
 */
const PROCESS_TASK_CHANNELS = new Set<string>(["task:detail", "task:cancel", "task:delete", "task:archive", "task:unarchive", "process:get"]);

function refuseProcessTask(channel: string, request: unknown): void {
  if (PROCESS_TASK_CHANNELS.has(channel) || request === null || typeof request !== "object") return;
  const { taskId, taskIds } = request as { taskId?: unknown; taskIds?: unknown };
  const ids = [taskId, ...(Array.isArray(taskIds) ? taskIds : [])].filter((id): id is string => typeof id === "string");
  const id = ids.find(isProcessTaskId);
  if (id !== undefined) throw new Error(`${id} is a process task: it has no workflow, run or conversation to act on. Open it with process:get (or task:detail), and stop it with process:stop; task:cancel, task:delete and task:archive stop it too`);
}

function withHome(service: AppService, request: unknown): unknown {
  if (request === null || typeof request !== "object") return request;
  const { taskId, taskIds, project } = request as { taskId?: unknown; taskIds?: unknown; project?: unknown };
  const id = typeof taskId === "string" ? taskId : Array.isArray(taskIds) && typeof taskIds[0] === "string" ? taskIds[0] : undefined;
  if (id === undefined) return request;
  const home = service.homeOf(id, typeof project === "string" ? project : undefined);
  return home === undefined || home === project ? request : { ...request, project: home };
}

/**
 * A window's transcripts with their large values as placeholders over `over` (`lazy.ts`): the session
 * views and chat threads, the only views a tool's whole input and output reach.
 */
export function lazyViews(service: AppService, table: Record<string, Handler>, over: number): void {
  const view = table["session:view"] as (request: unknown) => unknown;
  const thread = table["chat:thread"] as (request: unknown) => unknown;
  table["session:view"] = (async (request: unknown) => service.lazy.session((await view(request)) as SessionView, over)) as Handler;
  table["chat:thread"] = (async (request: unknown) => service.lazy.thread((await thread(request)) as ChatThreadView | null, over)) as Handler;
}

function localHandlers(service: AppService): Record<ServiceChannel, Handler> {
  return {
    "project:open": ((request: { dir: string; remember?: boolean }) =>
      service.open(resolve(request.dir), request.remember === false ? { remember: false } : {})) as Handler,
    "project:init": ((request: { dir: string }) => service.init(resolve(request.dir))) as Handler,
    "project:join": ((request: { dir: string; identity: string; how: "git" | "plain" }) =>
      service.joinProject({ dir: request.dir, identity: request.identity, how: request.how === "git" ? "git" : "plain" })) as Handler,
    "project:choose": ((request: { mode?: "open" | "init" } | undefined) =>
      service.chooseProject(request?.mode ?? "open")) as Handler,
    "project:inspect": ((request: { dir: string }) => service.inspect(request.dir)) as Handler,
    "project:current": (() => service.current()) as Handler,
    "project:close": ((request: { project: string }) => service.closeProject(request.project)) as Handler,
    "project:view": (() => service.projectView()) as Handler,
    "project:hide": ((request: { key: string; hidden: boolean }) => service.hideInView(request.key, request.hidden)) as Handler,
    "project:filter": ((request: { onlyWithFile: boolean }) => service.filterView(request.onlyWithFile)) as Handler,
    "task:list": ((request: { project?: string } | undefined) => service.listTasks(request?.project)) as Handler,
    "task:detail": ((request: { taskId: string; project?: string }) => service.taskDetail(request.taskId, request.project)) as Handler,
    "task:create": ((request: Parameters<typeof service.createTask>[0]) => service.createTask(request)) as Handler,
    "task:start": ((request: Parameters<typeof service.startTask>[0]) => service.startTask(request)) as Handler,
    "task:cancel": ((request: { taskId: string; project?: string }) =>
      service.cancelTask(request.taskId, request.project)) as Handler,
    "task:rerun": ((request: Parameters<typeof service.rerunTask>[0]) => service.rerunTask(request)) as Handler,
    "task:resume": ((request: Parameters<typeof service.resumeTask>[0]) => service.resumeTask(request)) as Handler,
    "task:resumable": ((request: { taskId: string; project?: string }) =>
      service.resumable(request.taskId, request.project)) as Handler,
    "task:rewind": ((request: Parameters<typeof service.rewindTask>[0]) => service.rewindTask(request)) as Handler,
    "task:fork": ((request: Parameters<typeof service.forkTask>[0]) => service.forkTask(request)) as Handler,
    "task:archive": ((request: { taskIds: string[]; project?: string }) => service.archiveTasks(request)) as Handler,
    "task:unarchive": ((request: { taskIds: string[]; project?: string }) => service.archiveTasks({ ...request, undo: true })) as Handler,
    "task:delete": ((request: { taskId: string; project?: string }) =>
      service.deleteTask(request.taskId, request.project)) as Handler,
    "task:rename": ((request: Parameters<typeof service.renameTask>[0]) => service.renameTask(request)) as Handler,
    "board:view": ((request: { level?: string; project?: string } | undefined) => service.board(request ?? {})) as Handler,
    "board:roots": ((request: { project?: string } | undefined) => service.boardRoots(request ?? {})) as Handler,
    "files:tree": ((request: { project?: string } | undefined) => service.filesTree(request)) as Handler,
    "files:list": ((request: { project?: string; path: string }) => service.filesList(request)) as Handler,
    "files:hiddenReport": ((request: Parameters<typeof service.hiddenReport>[0]) => service.hiddenReport(request)) as Handler,
    "files:whyHidden": ((request: Parameters<typeof service.whyHidden>[0]) => service.whyHidden(request)) as Handler,
    "state:view": ((request: { stateId: string; project?: string }) =>
      service.stateView(request.stateId, request.project)) as Handler,
    "state:slots": ((request: { stateIds: string[]; project?: string }) =>
      service.stateSlots(request.stateIds, request.project)) as Handler,
    "state:effective": ((request: Parameters<typeof service.effectiveState>[0]) =>
      service.effectiveState(request)) as Handler,
    "task:conversation": ((request: { taskId: string; project?: string }) => service.conversation(request.taskId, request.project)) as Handler,
    "task:system": (() => service.listSystemTasks()) as Handler,
    "project:list": (() => service.listProjects()) as Handler,
    "project:icon": ((request: { project: string }) => service.projectIcon(request.project)) as Handler,
    "task:all": ((request: { workflows?: string[] } | undefined) => service.listAllTasks(request ?? {})) as Handler,
    "sync:since": ((request: { since: number }) => service.syncSince(request.since)) as Handler,
    "lazy:value": ((request: { hash: string }) => service.lazy.value(request.hash)) as Handler,
    "draft:list": (() => service.draftedChats()) as Handler,
    "draft:get": ((request: { key: string }) => service.draftGet(request.key)) as Handler,
    "window:keep": ((request: { device: string; window: string; state: unknown }) => service.windowKeep(request.device, request.window, request.state)) as Handler,
    "window:last": ((request: { device: string }) => service.windowLast(request.device)) as Handler,
    "layout:get": ((request: { device: string }) => service.layoutGet(request.device)) as Handler,
    "layout:keep": ((request: { device: string; ui: unknown }) => service.layoutKeep(request.device, request.ui)) as Handler,
    "draft:put": ((request: { key: string; taskId?: string; text: string }) => service.draftPut(request.key, request.taskId ?? null, request.text)) as Handler,
    "session:history": ((request: Parameters<typeof service.sessionHistory>[0]) => service.sessionHistory(request)) as Handler,
    "task:events": ((request: Parameters<typeof service.runEvents>[0]) => service.runEvents(request)) as Handler,
    "run:records": ((request: Parameters<typeof service.runRecords>[0]) => service.runRecords(request)) as Handler,
    "session:view": ((request: Parameters<typeof service.sessionView>[0]) => service.sessionView(request)) as Handler,
    "session:live": ((request: Parameters<typeof service.sessionLive>[0]) => service.sessionLive(request)) as Handler,
    "chat:plan": ((request: Parameters<typeof service.chatPlan>[0]) => service.chatPlan(request)) as Handler,
    "chat:startPlan": ((request: Parameters<typeof service.chatStartPlan>[0]) => service.chatStartPlan(request)) as Handler,
    "chat:names": ((request: Parameters<typeof service.chatNames>[0]) => service.chatNames(request)) as Handler,
    "picture:keep": ((request: Parameters<typeof service.keepPicture>[0]) => service.keepPicture(request)) as Handler,
    "picture:read": ((request: Parameters<typeof service.readPicture>[0]) => service.readPicture(request)) as Handler,
    "chat:asked": ((request: Parameters<typeof service.chatAsked>[0]) => service.chatAsked(request)) as Handler,
    "chat:send": ((request: Parameters<typeof service.sendChatMessage>[0]) => service.sendChatMessage(request)) as Handler,
    "chat:cancel": ((request: Parameters<typeof service.cancelChatTurn>[0]) => service.cancelChatTurn(request)) as Handler,
    "chat:queue": ((request: Parameters<typeof service.listQueued>[0]) => service.listQueued(request)) as Handler,
    "task:interrupt": ((request: Parameters<typeof service.interruptCall>[0]) => service.interruptCall(request)) as Handler,
    "chat:queueAct": ((request: Parameters<typeof service.actOnQueued>[0]) => service.actOnQueued(request)) as Handler,
    "chat:continueWith": ((request: Parameters<typeof service.continueWith>[0]) => service.continueWith(request)) as Handler,
    "chat:end": ((request: Parameters<typeof service.endConversation>[0]) => service.endConversation(request)) as Handler,
    "phone:list": (() => service.phones.list()) as Handler,
    "phone:act": ((request: Parameters<typeof service.phones.act>[0]) => service.phones.act(request)) as Handler,
    "phone:watch": ((request: Parameters<typeof service.phones.watch>[0]) => service.phones.watch(request)) as Handler,
    "terminal:list": ((request: Parameters<typeof service.terminalList>[0]) => service.terminalList(request)) as Handler,
    "terminal:read": ((request: Parameters<typeof service.terminalRead>[0]) => service.terminalRead(request)) as Handler,
    "terminal:input": ((request: Parameters<typeof service.terminalInput>[0]) => service.terminalInput(request)) as Handler,
    "terminal:signal": ((request: Parameters<typeof service.terminalSignal>[0]) => service.terminalSignal(request)) as Handler,
    "terminal:run": ((request: Parameters<typeof service.terminalRun>[0]) => service.terminalRun(request)) as Handler,
    "process:list": ((request: Parameters<typeof service.processList>[0]) => service.processList(request)) as Handler,
    "process:tree": ((request: Parameters<typeof service.processTree>[0]) => service.processTree(request)) as Handler,
    "process:get": ((request: Parameters<typeof service.processGet>[0]) => service.processGet(request)) as Handler,
    "process:read": ((request: Parameters<typeof service.processRead>[0]) => service.processRead(request)) as Handler,
    "process:stop": ((request: Parameters<typeof service.processStop>[0]) => service.processStop(request)) as Handler,
    "process:watch": ((request: Parameters<typeof service.processWatch>[0]) => service.processWatch(request)) as Handler,
    "process:unwatch": ((request: Parameters<typeof service.processUnwatch>[0]) => service.processUnwatch(request)) as Handler,
    "process:tellWhen": ((request: Parameters<typeof service.processTellWhen>[0]) => service.processTellWhen(request)) as Handler,
    "process:tellCancel": ((request: Parameters<typeof service.processTellCancel>[0]) => service.processTellCancel(request)) as Handler,
    "process:sampling": ((request: Parameters<typeof service.processSampling>[0]) => service.processSampling(request)) as Handler,
    "chat:settings": ((request: Parameters<typeof service.changeChatSettings>[0]) => service.changeChatSettings(request)) as Handler,
    "chat:thread": ((request: Parameters<typeof service.chatThread>[0]) => service.chatThread(request)) as Handler,
    "log:list": ((request: Parameters<typeof service.readLogs>[0]) => service.readLogs(request)) as Handler,
    "job:list": ((request: Parameters<typeof service.listJobs>[0]) => service.listJobs(request)) as Handler,
    "job:output": ((request: Parameters<typeof service.jobOutput>[0]) => service.jobOutput(request)) as Handler,
    "interaction:pending": (() => service.pendingInteractions()) as Handler,
    "interaction:submit": ((request: { requestId: string; value: never }) =>
      service.submitInteraction(request.requestId, request.value)) as Handler,
    "ui:functions": ((request: Parameters<typeof service.uiFunctions>[0]) => service.uiFunctions(request)) as Handler,
    "ui:module": ((request: Parameters<typeof service.uiModule>[0]) => service.uiModule(request)) as Handler,
    "approval:pending": (() => service.pendingApprovals()) as Handler,
    "approval:submit": ((request: SubmitApprovalRequest) =>
      service.submitApproval(request.requestId, request.decision, request.scope, request.remember, request.addTo, request.place, request.layer, request.answers)) as Handler,
    "userEvent:pending": (() => service.pendingUserEvents()) as Handler,
    "userEvent:deliver": ((request: { requestId: string }) => service.deliverUserEvent(request.requestId)) as Handler,
    "task:move": ((request: TaskMoveRequest) => service.moveTask(request)) as Handler,
    "task:fastForward": ((request: Parameters<typeof service.fastForwardTask>[0]) => service.fastForwardTask(request)) as Handler,
    "task:skip": ((request: Parameters<typeof service.skipFastForward>[0]) => service.skipFastForward(request)) as Handler,
    "task:answerYourself": ((request: Parameters<typeof service.answerYourself>[0]) => service.answerYourself(request)) as Handler,
    "task:adopt": ((request: TaskAdoptRequest) => service.adoptTask(request)) as Handler,
    "task:connect": ((request: TaskConnectRequest) => service.connectTask(request)) as Handler,
    "task:connectUndo": ((request: TaskConnectUndoRequest) => service.undoConnect(request)) as Handler,
    "task:inputSources": ((request: InputSourcesRequest) => service.inputSources(request)) as Handler,
    "remote:status": ((request: { taskId: string; project?: string }) => service.remoteStatus(request.taskId, request.project)) as Handler,
    "remote:check": ((request: { taskId: string; project?: string }) => service.checkRemotes(request.taskId, request.project)) as Handler,
    "remote:reply": ((request: { taskId: string; key: string; thread: string; body: string; resolve?: boolean; project?: string }) => service.replyRemote(request)) as Handler,
    "question:pending": (() => service.pendingQuestions()) as Handler,
    "question:submit": ((request: { requestId: string; answers?: Record<string, string | string[]> }) =>
      service.submitQuestion(request.requestId, request.answers)) as Handler,
    "workflow:browse": ((request: { project?: string } | undefined) => service.browseWorkflows(request?.project)) as Handler,
    "functions:pending": ((request: { taskId: string; project?: string }) => service.functionsPending(request)) as Handler,
    "functions:approve": ((request: { files: string[]; project?: string }) => service.functionsApprove(request)) as Handler,
    "workflow:read": ((request: Parameters<typeof service.readWorkflow>[0]) => service.readWorkflow(request)) as Handler,
    "workflow:write": ((request: Parameters<typeof service.writeWorkflow>[0]) => service.writeWorkflow(request)) as Handler,
    "workflow:setDisabled": ((request: Parameters<typeof service.setWorkflowDisabled>[0]) => service.setWorkflowDisabled(request)) as Handler,
    "workflow:move": ((request: Parameters<typeof service.moveWorkflow>[0]) => service.moveWorkflow(request)) as Handler,
    "workflow:syncStatus": ((request: Parameters<typeof service.syncStatus>[0]) => service.syncStatus(request)) as Handler,
    "workflow:sync": ((request: Parameters<typeof service.runSync>[0]) => service.runSync(request)) as Handler,
    "workflow:syncCancel": (() => service.cancelSync()) as Handler,
    "workflow:delete": ((request: Parameters<typeof service.deleteWorkflow>[0]) =>
      service.deleteWorkflow(request)) as Handler,
    "schema:validate": ((request: Parameters<typeof service.validateSchema>[0]) =>
      service.validateSchema(request)) as Handler,
    "schema:check": ((request: Parameters<typeof service.checkValues>[0]) => service.checkValues(request)) as Handler,
    "schema:detect": ((request: DetectSchemaRequest) => service.detectSchema(request.text, request.path, request.format)) as Handler,
    "file:read": ((request: Parameters<typeof service.readFile>[0]) => service.readFile(request)) as Handler,
    "file:readLinked": ((request: Parameters<typeof service.readLinkedFile>[0]) => service.readLinkedFile(request)) as Handler,
    "file:check": ((request: Parameters<typeof service.checkFile>[0]) => service.checkFile(request)) as Handler,
    "file:definition": ((request: Parameters<typeof service.defineFile>[0]) => service.defineFile(request)) as Handler,
    "file:references": ((request: Parameters<typeof service.referencesInFile>[0]) =>
      service.referencesInFile(request)) as Handler,
    "file:hover": ((request: Parameters<typeof service.hoverInFile>[0]) => service.hoverInFile(request)) as Handler,
    "file:source": ((request: Parameters<typeof service.sourceOfFile>[0]) =>
      service.sourceOfFile(request)) as Handler,
    "file:release": ((request: Parameters<typeof service.releaseFile>[0]) => service.releaseFile(request)) as Handler,
    "uri:read": ((request: Parameters<typeof service.readUri>[0]) => service.readUri(request)) as Handler,
    "artifact:serve": ((request: Parameters<typeof service.serveArtifact>[0]) => service.serveArtifact(request)) as Handler,
    "artifact:published": ((request: Parameters<typeof service.publishedArtifacts>[0]) => service.publishedArtifacts(request)) as Handler,
    "artifact:versions": ((request: Parameters<typeof service.artifactVersions>[0]) => service.artifactVersions(request)) as Handler,
    "artifact:files": ((request: Parameters<typeof service.artifactFiles>[0]) => service.artifactFiles(request)) as Handler,
    "artifact:save": ((request: Parameters<typeof service.saveArtifact>[0]) => service.saveArtifact(request)) as Handler,
    "artifact:comments": ((request: Parameters<typeof service.artifactComments>[0]) => service.artifactComments(request)) as Handler,
    "artifact:comment": ((request: Parameters<typeof service.commentOnArtifact>[0]) => service.commentOnArtifact(request)) as Handler,
    "artifact:settleComment": ((request: Parameters<typeof service.settleComment>[0]) => service.settleComment(request)) as Handler,
    "artifact:list": ((request: Parameters<typeof service.listArtifacts>[0]) => service.listArtifacts(request)) as Handler,
    "git:identity": ((request: Parameters<typeof service.gitIdentity>[0]) => service.gitIdentity(request)) as Handler,
    "file:find": ((request: Parameters<typeof service.findFiles>[0]) => service.findFiles(request)) as Handler,
    "changeset:review": ((request: Parameters<typeof service.reviewChanges>[0]) => service.reviewChanges(request)) as Handler,
    "task:changes": ((request: Parameters<typeof service.taskChanges>[0]) => service.taskChanges(request)) as Handler,
    "changeset:reviewSync": ((request: Parameters<typeof service.reviewSyncChangeset>[0]) =>
      service.reviewSyncChangeset(request)) as Handler,
    "file:write": ((request: Parameters<typeof service.writeFile>[0]) => service.writeFile(request)) as Handler,
    "permissionSet:save": ((request: Parameters<typeof service.savePermissionSet>[0]) => service.savePermissionSet(request)) as Handler,
    "permissionSets:read": ((request: Parameters<typeof service.readPermissionSetSettings>[0]) => service.readPermissionSetSettings(request)) as Handler,
    "permissionSets:judgeReadOnly": ((request: Parameters<typeof service.judgeReadOnly>[0]) => service.judgeReadOnly(request)) as Handler,
    "permissionSets:write": ((request: Parameters<typeof service.writePermissionSetSettings>[0]) => service.writePermissionSetSettings(request)) as Handler,
    "permissionSets:reset": ((request: Parameters<typeof service.resetPermissionSetSettings>[0]) => service.resetPermissionSetSettings(request)) as Handler,
    "permissionSets:tree": ((request: Parameters<typeof service.permissionSetTree>[0]) => service.permissionSetTree(request)) as Handler,
    "permissionSets:own": ((request: Parameters<typeof service.ownPermissionSet>[0]) => service.ownPermissionSet(request)) as Handler,
    "permissionSets:stack": ((request: Parameters<typeof service.permissionStack>[0]) => service.permissionStack(request)) as Handler,
    "permissionSets:saveStack": ((request: Parameters<typeof service.savePermissionStack>[0]) => service.savePermissionStack(request)) as Handler,
    "permissionSets:forgetRuntime": ((request: Parameters<typeof service.forgetRuntimeAnswers>[0]) => service.forgetRuntimeAnswers(request)) as Handler,
    "events:status": ((request: Parameters<typeof service.readEventStatus>[0]) => service.readEventStatus(request)) as Handler,
    "events:webhook": ((request: Parameters<typeof service.webhookAddress>[0]) => service.webhookAddress(request)) as Handler,
    "notices:list": (() => service.notices()) as Handler,
    "desktop:driving": (() => service.driving()) as Handler,
    "desktop:stop": (() => service.stopDriving()) as Handler,
    "file:create": ((request: Parameters<typeof service.createFile>[0]) => service.createFile(request)) as Handler,
    "file:rename": ((request: Parameters<typeof service.renameFile>[0]) => service.renameFile(request)) as Handler,
    "file:delete": ((request: Parameters<typeof service.deleteFile>[0]) => service.deleteFile(request)) as Handler,
    "shell:reveal": ((request: { file: string }) => service.revealFile(request)) as Handler,
    "history:size": ((request: { project?: string } | undefined) => service.historySize(request?.project)) as Handler,
    "history:prune": ((request: Parameters<typeof service.pruneHistory>[0]) =>
      service.pruneHistory(request)) as Handler,
    "learning:measures": ((request: { project?: string } | undefined) => service.learningMeasures(request ?? {})) as Handler,
    "settings:read": (() => service.readSettings()) as Handler,
    "settings:write": ((request: Parameters<typeof service.writeSettings>[0]) => service.writeSettings(request)) as Handler,
    "config:read": ((request: { project?: string } | undefined) => service.readConfig(request?.project)) as Handler,
    "config:write": ((request: Parameters<typeof service.writeConfig>[0]) => service.writeConfig(request)) as Handler,
    "executor:list": (() => service.listExecutors()) as Handler,
    "executor:probe": ((request: { name?: string } | undefined) => service.probeExecutors(request?.name)) as Handler,
    "model:probe": (() => service.probeModelRoutes()) as Handler,
    "model:probeLocal": ((request: { baseURL?: string } | undefined) => service.probeLocalServers(request ?? {})) as Handler,
    "mcp:detect": (() => service.detectMcpServers()) as Handler,
    "mcp:tools": ((request: { recheck?: boolean } | undefined) => service.mcpTools(request ?? {})) as Handler,
    "model:checkWeights": ((request: { weights?: Record<string, { modelPath: string }> } | undefined) => service.checkWeights(request ?? {})) as Handler,
    "availability:read": (() => service.readAvailability()) as Handler,
    "executor:signIn": ((request: { name: string }) => service.signInExecutor(request.name)) as Handler,
    "executor:cancelSignIn": ((request: { name: string }) => service.cancelSignIn(request.name)) as Handler,
    "executor:signOut": ((request: { name: string }) => service.signOutExecutor(request.name)) as Handler,
    "executor:setUpToken": ((request: { name: string }) => service.setUpAgentToken(request.name)) as Handler,
    "executor:saveToken": ((request: { name: string; token: string }) => service.saveAgentToken(request.name, request.token)) as Handler,
    "executor:install": ((request: { name: string } & AgentInstallRequest) => service.installExecutor(request.name, installRequestOf(request))) as Handler,
    "executor:cancelInstall": ((request: { name: string }) => service.cancelInstall(request.name)) as Handler,
    "gitCli:install": ((request: { name: GitCliName } & AgentInstallRequest) => service.installGitCli(request.name, installRequestOf(request))) as Handler,
    "gitCli:cancelInstall": ((request: { name: GitCliName }) => service.cancelGitCliInstall(request.name)) as Handler,
    "localEngines:look": ((request: { refresh?: boolean } | undefined) => service.probeEngines(request ?? {})) as Handler,
    "localEngines:install": ((request: { build: string }) => service.installEngine(request.build)) as Handler,
    "localEngines:cancelInstall": ((request: { build: string }) => service.cancelEngineInstall(request.build)) as Handler,
    "localEngines:use": ((request: Parameters<typeof service.useEngine>[0]) => service.useEngine(request)) as Handler,
    "localEngines:remove": ((request: { engine: string }) => service.removeEngine(request.engine)) as Handler,
    "localEngines:serve": ((request: Parameters<typeof service.serveEngine>[0]) => service.serveEngine(request)) as Handler,
    "localEngines:options": ((request: Parameters<typeof service.setEngineOptions>[0]) => service.setEngineOptions(request)) as Handler,
    "localEngines:hub": ((request: Parameters<typeof service.askHub>[0]) => service.askHub(request)) as Handler,
    "localEngines:download": ((request: Parameters<typeof service.downloadHubModel>[0]) => service.downloadHubModel(request)) as Handler,
    "localEngines:cancelDownload": ((request: { subject: string }) => service.cancelModelDownload(request.subject)) as Handler,
    "localEngines:removeModel": ((request: Parameters<typeof service.removeEngineModel>[0]) => service.removeEngineModel(request)) as Handler,
    "speech:look": ((request: { refresh?: boolean; project?: string } | undefined) => service.probeSpeech(request ?? {})) as Handler,
    "speech:install": ((request: { build: string }) => service.installSpeech(request.build)) as Handler,
    "speech:cancelInstall": ((request: { kind: Parameters<typeof service.cancelSpeechInstall>[0] }) => service.cancelSpeechInstall(request.kind)) as Handler,
    "speech:useEngine": ((request: Parameters<typeof service.useSpeechEngine>[0]) => service.useSpeechEngine(request)) as Handler,
    "speech:removeEngine": ((request: Parameters<typeof service.removeSpeechEngine>[0]) => service.removeSpeechEngine(request)) as Handler,
    "speech:download": ((request: Parameters<typeof service.downloadSpeech>[0]) => service.downloadSpeech(request)) as Handler,
    "speech:cancelDownload": ((request: { entry: string }) => service.cancelSpeechDownload(request.entry)) as Handler,
    "speech:removeModel": ((request: Parameters<typeof service.removeSpeechModel>[0]) => service.removeSpeechModel(request)) as Handler,
    "speech:use": ((request: Parameters<typeof service.useSpeech>[0]) => service.useSpeech(request)) as Handler,
    "speech:transcribe": ((request: Parameters<typeof service.transcribe>[0]) => service.transcribe(request)) as Handler,
    "speech:offer": ((request: { project?: string } | undefined) => service.speechOffer(request ?? {})) as Handler,
    "speech:speak": ((request: Parameters<typeof service.speak>[0]) => service.speak(request)) as Handler,
    "forge:signIn": ((request: { connection: string }) => service.signInForge(request.connection)) as Handler,
    "forge:cancelSignIn": ((request: { connection: string }) => service.cancelForgeSignIn(request.connection)) as Handler,
    "forge:installApp": ((request: { connection: string; url?: string }) => service.installGithubApp(request.connection, request.url)) as Handler,
    "forge:signIns": (() => service.pendingForgeSignIns()) as Handler,
    "forge:signOut": ((request: { connection: string }) => service.signOutForge(request.connection)) as Handler,
    "availability:refresh": ((request: { recheck?: boolean } | undefined) => service.refreshAvailability(request ?? {})) as Handler,
    "names:resolve": ((request: Parameters<typeof service.tryNames>[0]) => service.tryNames(request)) as Handler,
    "model:parameters": ((request: Parameters<typeof service.modelParameters>[0]) => service.modelParameters(request)) as Handler,
    "catalog:status": (() => service.catalogStatus()) as Handler,
    "catalog:refresh": (() => service.refreshCatalogNow()) as Handler,
    "limits:read": (() => service.readLimits()) as Handler,
    "limits:refresh": ((request: { account: string }) => service.refreshLimits(request.account)) as Handler,
    "limits:watch": ((request: { watching: boolean }) => service.watchLimits(request.watching)) as Handler,
    "waiting:list": ((request: { project?: string; taskId?: string } | undefined) => service.listWaiting(request ?? {})) as Handler,
    "waiting:act": ((request: Parameters<typeof service.actOnWaiting>[0]) => service.actOnWaiting(request)) as Handler,
    "secret:capabilities": (() => service.secretCapabilities()) as Handler,
    "secret:set": ((request: Parameters<typeof service.setSecret>[0]) => service.setSecret(request)) as Handler,
    "update:busy": (() => service.activeWork()) as Handler,
    "health:list": (() => service.health.list()) as Handler,
    "health:dismiss": ((request: { id: string }) => {
      service.health.dismiss(request.id);
      return service.health.list();
    }) as Handler,
    "machines:view": (() => service.fleet.view()) as Handler,
    "machines:rename": ((request: { label: string }) => service.fleet.rename(request.label)) as Handler,
    "machines:tags": ((request: { tags: string[] }) => service.fleet.setTags(request.tags)) as Handler,
    "machines:signIn": (() => service.fleet.signIn()) as Handler,
    "machines:signOut": (() => service.fleet.signOut()) as Handler,
    "machines:remove": (() => service.fleet.remove()) as Handler,
    "machines:removeCancel": (() => service.fleet.removeCancel()) as Handler,
    "machines:refresh": (() => service.fleet.refresh()) as Handler,
    "machines:copy": ((request: CopyChoice) => {
      const view = service.fleet.setCopy(request);
      // Applied now rather than at the next minute: what is newly wanted is copied, what is no longer
      // wanted leaves the copies.
      void service.replicator.apply();
      return view;
    }) as Handler,
    "machines:copies": (() => service.replicator.onDisk()) as Handler,
    "machines:syncSettings": ((request: { on: boolean }) => service.setSyncSettings(request?.on !== false)) as Handler,
    "machines:pairAsk": ((request: { device: string }) => service.fleet.pairAsk(String(request.device))) as Handler,
    "machines:pair": ((request: { device: string; code: string }) => service.fleet.pair(String(request.device), String(request.code))) as Handler,
    "machines:pairCancel": (() => service.fleet.pairCancel()) as Handler,
    "machines:autoPair": ((request: { on: boolean }) => service.fleet.setAutoPair(request?.on === true)) as Handler,
    "machines:pairCode": (() => service.fleet.pairingCode()) as Handler,
    "machines:pairCodeCancel": (() => service.fleet.cancelPairing()) as Handler,
    "machines:refuse": (() => service.fleet.refuse()) as Handler,
    "machines:forget": ((request: { id: string }) => service.fleet.forget(request.id)) as Handler,
    "placement:view": ((request: { project: string }) => service.placementView(request.project)) as Handler,
    "placement:setRules": ((request: { project: string; order: string[]; caps: Record<string, number> }) =>
      service.setPlacementRules(request.project, request.order, request.caps)) as Handler,
    "placement:queue": (() => service.queuedPlacements()) as Handler,
    "placement:machineOrder": (() => service.machineOrderView()) as Handler,
    "placement:setMachineOrder": ((request: { order?: unknown }) => service.setMachineOrder(Array.isArray(request?.order) ? request.order.filter((id): id is string => typeof id === "string") : [])) as Handler,
    "files:browse": ((request: { dir?: string } | undefined) => service.browseDirectory(request?.dir)) as Handler,
    "forge:repositories": ((request: { search?: string } | undefined) => service.workspaces.repositories(request ?? {})) as Handler,
    "permissions:describeCommand": ((request: DescribeCommandRequest) => service.describeCommand(request)) as Handler,
    "permissions:protectedBranches": ((request: { project?: string } | undefined) => service.protectedBranchesView(request ?? {})) as Handler,
    "sandbox:status": (() => service.sandboxStatus()) as Handler,
    "forge:branches": ((request: { host: string; project: string }) => service.workspaces.branches(request)) as Handler,
    "workspace:inspect": ((request: { dir: string }) => service.workspaces.inspect(request)) as Handler,
    "task:relocate": ((request: Parameters<typeof service.relocateConversation>[0]) => service.relocateConversation(request)) as Handler,
    "task:moveOut": ((request: { taskId: string; project: string }) => service.moveConversationOut(request)) as Handler,
    "task:moveIn": ((request: Parameters<typeof service.moveConversationIn>[0]) => service.moveConversationIn(request)) as Handler,
    "task:moveDone": ((request: { taskId: string; project: string }) => service.moveConversationDone(request)) as Handler,
    "task:moveBack": ((request: { taskId: string; project: string }) => service.moveConversationBack(request)) as Handler,
    "workspace:branches": ((request: { project: string; asking?: string }) => service.workspaceBranches(request.project, request.asking)) as Handler,
    "workspace:switchBranch": ((request: Parameters<typeof service.switchWorkspaceBranch>[0]) => service.switchWorkspaceBranch(request)) as Handler,
    "workspace:sync": ((request: { project: string; fetch?: boolean }) => service.workspaceSync(request.project, request.fetch === true)) as Handler,
    "workspace:syncRun": ((request: { project: string; action: Parameters<typeof service.workspaceSyncRun>[1] }) => service.workspaceSyncRun(request.project, request.action)) as Handler,
    "workspace:changes": ((request: { project: string }) => service.workspaceChanges(request.project)) as Handler,
    "workspace:commit": ((request: { project: string; message: string }) => service.commitWorkspace(request.project, request.message)) as Handler,
    "workspace:stash": ((request: { project: string }) => service.stashWorkspace(request.project)) as Handler,
    "workspace:plan": ((request: Parameters<typeof service.workspaces.plan>[0]) => service.workspaces.plan(request)) as Handler,
    "workspace:create": ((request: Parameters<typeof service.workspaces.create>[0]) => service.workspaces.create(request)) as Handler,
    "workspace:cancel": ((request: { jobId: string }) => service.workspaces.cancel(request)) as Handler,
    "machines:outbox": (() => service.federation.outboxView()) as Handler,
    "machines:withdraw": ((request: { id: string }) => {
      service.federation.withdraw(request.id);
      return service.federation.outboxView();
    }) as Handler,
    "placement:runOn": ((request: { taskId: string; project: string; target: string }) => service.runQueuedOn(request.taskId, request.project, request.target)) as Handler,
    "placement:change": ((request: Parameters<typeof service.changeQueued>[0]) => service.changeQueued(request)) as Handler,
    "environment:view": ((request: { workspace: string }) => service.environmentView(request.workspace)) as Handler,
    "machines:form": ((request: { form: MachineForm }) => service.fleet.setForm(request.form)) as Handler,
    "machines:projectsFolder": ((request: { folder?: string } | undefined) => service.fleet.setProjectsFolder(typeof request?.folder === "string" ? request.folder : undefined)) as Handler,
    "health:dismissAll": (() => {
      service.health.dismissAll();
      return service.health.list();
    }) as Handler,
  };
}

/**
 * What one engine host's PEERS ask of it over the pipe (decision 0012 §3): the desktop's main process
 * when another process hosts the engine, and `jaira server status|stop`. Never the renderer's — these
 * are not IPC channels, and a client admitted with another protocol may still ask them (`limited`).
 *
 * The desktop's main process uses the engine for more than the window's requests: it logs its own
 * launch and crashes, keeps the updater's and plugins' items on the health board, asks what a quit
 * would cut, and serves artifacts to its frames. In-process those are method calls; as a client they
 * are these.
 */
export interface EngineControl {
  /** This host and who is connected to it. */
  info(): { host: EngineHostInfo; clients: EngineClientInfo[] };
  /** Stop hosting: a server drains and exits; a desktop or a CLI command refuses. */
  stop(): Promise<{ stopping: true }>;
}

/** An error as the pipe carries it, back into one whose stack the log keeps. */
function errorOf(raw: { message: string; name?: string; stack?: string }): Error {
  const error = new Error(raw.message);
  if (raw.name !== undefined) error.name = raw.name;
  if (raw.stack !== undefined) error.stack = raw.stack;
  return error;
}

export function enginePeerHandlers(service: AppService, control: EngineControl): Record<string, Handler> {
  return {
    "engine:info": (() => control.info()) as Handler,
    "engine:stop": (() => control.stop()) as Handler,
    "engine:recordApp": ((request: { level: LogLevel; message: string; detail?: JsonValue; raised?: string }) =>
      service.recordApp(request.level, request.message, request.detail, request.raised)) as Handler,
    "engine:recordChromium": ((request: { level: LogLevel; message: string; detail?: JsonValue }) =>
      service.recordChromium(request.level, request.message, request.detail)) as Handler,
    "engine:recordCrash": ((request: { kind: CrashKind; error: { message: string; name?: string; stack?: string } }) =>
      service.recordCrash(request.kind, errorOf(request.error))) as Handler,
    "engine:recordWarning": ((request: { error: { message: string; name?: string; stack?: string } }) => service.recordWarning(errorOf(request.error))) as Handler,
    "engine:recordIpcFailure": ((request: { channel: string; error: { message: string; name?: string; stack?: string } }) =>
      service.recordIpcFailure(request.channel, errorOf(request.error))) as Handler,
    "engine:healthSet": ((request: Omit<HealthItem, "since">) => service.health.set(request)) as Handler,
    "engine:healthClear": ((request: { id: string }) => service.health.clear(request.id)) as Handler,
    "engine:activeWork": (() => service.activeWork()) as Handler,
    "engine:runningWork": (() => service.runningWork()) as Handler,
    "engine:suspendForUpdate": (() => service.suspendForUpdate()) as Handler,
    "engine:probeExecutors": (() => service.probeExecutors()) as Handler,
    "engine:kickRemotes": (() => service.kickRemotes()) as Handler,
    "engine:kickRepoWatch": (() => service.kickRepoWatch()) as Handler,
    "engine:servedArtifact": ((request: { token: string; path?: string }) => {
      const served = service.servedArtifact(request.token, request.path);
      if (served === undefined) return null;
      // A binary body (a canvas's image or font) crosses the pipe as base64.
      return typeof served.body === "string" ? served : { ...served, body: served.body.toString("base64"), base64: true };
    }) as Handler,
    "engine:restore": (() => service.restore()) as Handler,
  };
}

/** What an install request names — a way, or a path of menu keys — and nothing else it carries. */
function installRequestOf(request: AgentInstallRequest): AgentInstallRequest {
  return {
    ...(request.method !== undefined ? { method: request.method } : {}),
    ...(Array.isArray(request.choice) ? { choice: request.choice.filter((key): key is string => typeof key === "string").slice(0, 8) } : {}),
  };
}
