/**
 * `@jaira/shared/browser` — the browser-safe half of the shared surface.
 *
 * The renderer imports from here, never from the package root: the root barrel
 * also exports Node-only helpers (`readJsonFile`, the `.jaira/` path layout), and
 * pulling those into the renderer's graph breaks the bundle — a `node:fs` import
 * has no meaning in Chromium. Splitting the entry makes that a build-time
 * impossibility instead of a warning nobody reads.
 *
 * Everything here is types plus pure functions: task/view/IPC shapes, the UI
 * component contracts, and BOM-tolerant JSON parsing.
 */
export * from "./task";
export * from "./mime";
export * from "./operationVocabulary";
export * from "./schemas";
export * from "./view";
export * from "./operationRecords";
export * from "./threadTail";
export * from "./ipc";
export * from "./components";
export * from "./reviewNotes";
export * from "./componentGallery";
export * from "./json";
export * from "./settings";
export * from "./appearanceConfig";
export * from "./configLayers";
export * from "./executors";
export * from "./executorStack";
export * from "./executorTree";
export * from "./modelAvailability";
export * from "./usage";
export * from "./updates";
export * from "./machines";
export * from "./settingsSync";
export * from "./engineFrames";
export * from "./lanPairing";
export * from "./plugins";
export * from "./health";
export * from "./configSchema";
export * from "./forge";
export * from "./remoteSettlement";
export * from "./slotTypes";
export * from "./references";
export * from "./changeset";
export * from "./diffStrategies";
export * from "./typeNames";
export * from "./valueViews";
export * from "./structured";
export * from "./unifiedDiff";
export * from "./grammars";
export * from "./userEvents";
export * from "./events";
export * from "./eventGuards";
export * from "./schedules";
export * from "./automations";
export * from "./repoWatch";
export * from "./adopt";
export * from "./connect";
export * from "./move";
export * from "./workflowTools";
export * from "./fastForward";
export * from "./hostRows";
export * from "./toolVocabulary";
export * from "./resourceVocabulary";
export * from "./placeSets";
export * from "./toolFlags";
export * from "./toolDisplay";
export * from "./agentTools";
export * from "./permissionSets";
export * from "./securityProfiles";
export * from "./permissionLayers";
export * from "./permissionSetTree";
export * from "./machineAddress";
export * from "./phones";
export * from "./places";
export * from "./commandRunners";
export * from "./mcp";
export * from "./permissionSetBuckets";
export * from "./commandParts";
export * from "./permissionAnswers";
export * from "./commandUses";
export * from "./shellCommand";
export * from "./shellVariables";
export * from "./terminals";
export * from "./namedRuns";
export * from "./attachedFiles";
export * from "./processes";
export * from "./sandbox";
export * from "./shellTables";
export * from "./systemCommands";
export * from "./changeLog";
export * from "./permissionFunctions";
export * from "./permissionSetEdit";
export * from "./permissionSetSettings";
export * from "./scopes";
export * from "./hiddenPaths";
export * from "./refusal";
// The prompt the shipped `smart` judge is told when no layer writes its own — Settings → Tools shows it.
export { DEFAULT_SMART_PROMPT } from "./config";
// Which events are on — what Settings → Tools → Events and Automations read of the merged document.
export { isEventEnabled, enabledEvents, type JairaEventsConfig, type JairaEventSetting, type EnabledEvent } from "./config";
export type { JairaEngineConfig } from "./config";
// Which branches a project protects — Settings → Tools → Protected branches.
export { mergeConfigLayers, protectedBranchProblem, protectedBranchesOf, type ProtectedBranchesConfig, type ProtectedBranchesView } from "./config";
// Which workflow a conversation runs (decision 0021) — the Chat room and Settings → Runs read it.
export { DEFAULT_CONVERSATIONS, conversationWorkflowOf, type JairaConversationsConfig } from "./config";
// An agent's shell setting, checked where it is chosen as where it is read (decision 0030).
export { AGENT_SHELLS, agentShellProblem } from "./config";
// Which states are switched off, and the text edits that switch them (decision 0021).
export * from "./disabled";
// What the Licenses page reads: the build's manifest of third-party notices, its decoder and search.
export * from "./thirdPartyLicenses";
export * from "./sync";
export * from "./lazy";
export * from "./artifactPolicy";
// The setup file (decision 0027): its format, the CI files and Dev Containers it reads, a first one
// inferred from a checkout — @declarative-ai/workspace-setup's, every name of it.
export * from "@declarative-ai/workspace-setup";
export * from "./workspaces";
