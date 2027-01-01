/**
 * @jaira/runtime — the engine harness: project config → a capability registry
 * and a prompt executor, plus one workflow execution through
 * `@declarative-ai/hw`.
 *
 * Shared by the headless CLI and the Electron main process, so both drive runs
 * exactly the same way and neither owns the wiring.
 */
export * from "./wiring";
// Who answers a prompt state, from config: provider routes with credentials resolved, the agent
// executors a model prefix can name, and the default id chosen when nothing names one.
export * from "./modelRoutes";
export * from "./localServers";
export * from "./mcpServers";
export * from "./fakeExecutor";
export * from "./scriptedFunctions";
export * from "./interaction";
export * from "./followUp";
export * from "./conversationTitle";
export * from "./autopilot";
export * from "./demoWorkflow";
export * from "./componentsWorkflow";
export * from "./conformanceWorkflow";
export * from "./syncWorkflow";
export * from "./paths";
export * from "./exec";
export * from "./git";
export * from "./gitRemotes";
export * from "./policy";
export * from "./machineFacts";
export * from "./resourceJudges";
export * from "./packageScripts";
// A run's policy, one recipe for the app and the CLI alike.
export * from "./runPolicy";
export * from "./approval";
export * from "./protectedBranches";
export * from "./rejudge";
export * from "./refusals";
export * from "./permissionFunctions";
export * from "./questions";
export * from "./agents";
export * from "./agentTools";
// What each part of a shell line is a request for — the Changes tab sorts a line's parts by it.
export { classifyRequest, type ClassifiedPart, type DescribedCommands } from "./commandParts";
// What a claude or codex agent is handed under one effective environment, MEASURED through the real
// chain — how a permission set's effect on an agent is tested (decision 0007).
export * from "./agentHanded";
export * from "./tools";
export * from "./toolProcesses";
export * from "./shellSessions";
export * from "./sessionProcesses";
export * from "./leftRunning";
export * from "./nativeBackground";
export { outputSourceFor, procOwner, ProcessOutputs, type OutputSource, type OutputRead } from "./processOutput";
export * from "./containment";
export * from "./agentHold";
export * from "./sandboxPolicy";
export * from "./sandboxProxy";
export * from "./sandboxTools";
export * from "./mxc";
export * from "./sandbox";
export * from "./liveShell";
export * from "./shellMarks";
export * from "./processTree";
export * from "./processSample";
export * from "./linePlaces";
export * from "./sessionServices";
// The agent's own on-disk session file, captured into the record at operation close — the lines
// (attachments, toolUseResult, threading) that never ride the stream and outlive nothing.
export * from "./nativeCapture";
export * from "./hostCalls";
export * from "./continuation";
export * from "./genericAgent";
export * from "./artifactPath";
export * from "./artifacts";
export * from "./fileTools";
export * from "./showArtifact";
export * from "./artifactCommands";
export * from "./searchTools";
export * from "./webTools";
export * from "./workflowTools";
export * from "./gitTools";
export * from "./ciTools";
export * from "./systemTools";
export * from "./machineTools";
export { AndroidPhones, NO_SDK, scrcpyServer, type AndroidPhone, type AndroidPhonesOptions } from "./phone/phones";
export { SCRCPY_FILE, type PhoneFrame, type PhoneSession } from "./phone/scrcpy";
export * from "./ciArtifacts";
export * from "./keptPictures";
export * from "./ciLog";
export * from "./artifactSink";
export * from "./secrets";
export * from "./secretStore";
// Connections to forges, and the providers behind them (decision 0004 §1).
export * from "./forge";
export * from "./remote";
export * from "./remoteWatch";
export * from "./remoteReview";
export * from "./remoteEvents";
export * from "./eventHub";
export * from "./sleepHub";
export * from "./eventsTask";
export * from "./improveFunctions";
export * from "./skills";
export * from "./definitionOverlay";
export * from "./repoWatch";
export * from "./executors";
// Installing tools — agents, git programs, and what a project's setup asks for — the way the machine
// already installs them; `agentInstall` is the agents' part of it.
export * from "./install";
// The package's `CommandRunner` is structurally JaiRA's own; the name is containment's here.
export type { CommandRunner } from "./containment";
export * from "./agentInstall";
export * from "./workspaceMake";
export * from "./sshAccess";
export * from "./setupRun";
// A workspace's container (decision 0027): made, kept up, and where its commands go.
export * from "./container";

export * from "./agentOutcome";
export * from "./executorStack";
export * from "./executorTree";
export * from "./callNames";
export * from "./chatNames";
export * from "./chatOperation";
export * from "./chatTurn";
export * from "./liveHandles";
export * from "./changesets";
export * from "./changesetGate";
export * from "./userEvents";
// A workflow's own TypeScript functions, as ordinary registry entries (SPEC §7.5).
export * from "./userFunctions";
// Refreshing an account's allowance without spending a turn (usage readings).
export * from "./limitsRefresh";
export * from "./sdkCredential";
// The model catalog kept current by this machine (decision 0009).
export * from "./modelCatalog";
export * from "./modelLevels";
// Downloadable plugins: the store, the loaders, and which variant suits this machine (decision 0011 §6).
export * from "./plugins";
