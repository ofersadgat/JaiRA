export { config } from "@mist-weaver-framework/ui";
export { Replayed, TokenRoot, TokenScope, useLook, useTokens, type Look, type Tokens } from "@mist-weaver-framework/ui";
export { Island, type IslandProps } from "./islands";
export { Connect, type PairedMachine, type KeptOnDevice, KEPT_LIMITS, sizeWords, elapsedWords, nearbySearchWords, nearbyStepWords, type ConnectProps, type NearbyAttempt, type NearbyChoice, type NearbySearch, type NearbyStep, type TailnetChoice, type TailnetSearch, type TailnetPanel, GONE_FROM_TAILNET } from "./screens/Connect";
export { Markdown, registerFenceRenderer } from "./components/Markdown";
export { DataView } from "./components/files/DataView";
// The value view, for its specimens (`valueSpecimens.tsx`).
export { ValueView } from "./components/panel/ValueView";
// …and a value owning the panel's column, for its specimens (`artifactSpecimens.tsx`).
export { PreviewCard } from "./components/panel/PreviewCard";
// The workflow editor's graph tab, on the framework's board, for its specimen (`graphSpecimens.tsx`).
export { StateGraphView } from "./components/workflow/StateGraph";
// The framework's canvas board, a canvas and its run on the same board, for its specimen (`graphSpecimens.tsx`).
export { CanvasBoard } from "@mist-weaver-framework/canvas/native";
export { FileInspector } from "./components/files/FileAddressBar";
export { UniversalApp } from "./app/UniversalApp";
export { useShell } from "./app/shell";
export { PhoneContext } from "./app/phone";
export { PhoneConnectContext, phoneMachines, remoteStatus, type PhoneConnect, type PhoneMachines, type RemoteStatus } from "./app/remoteStatus";
export { SchemaForm, registerWidget } from "./components/form/SchemaForm";
export { Field, FieldGrid, FormRowsContext, Level } from "./components/form/Field";
export { SettingsGroup } from "@mist-weaver-framework/settings-ui";
// The two selects (a settings field's and the plain one), for the select specimen.
export { SelectInput } from "./components/settings/fields";
export { Select } from "./components/logs/Select";
// The shell's floats and dialogs, and the Components room's stage, for the specimens.
export { Stage as GalleryStage } from "./components/gallery/GalleryPane";
export { ApprovalDialog, ModuleApprovalDialog } from "./components/floats/Dialogs";
export { FolderBrowser } from "./components/floats/FolderBrowser";
export { AddWorkspacePop } from "./components/floats/AddWorkspace";
export { OpenProject } from "./components/floats/OpenProject";
export { UpdateRow } from "./components/floats/UpdateRow";
// The transcript, for its specimens (`transcriptSpecimens.tsx`).
export { Transcript } from "./components/panel/SessionTranscript";
export { LiveStatusPill } from "./components/chat/Paper";
export { SessionBands } from "./components/panel/SessionBands";
export { RailedRows } from "./components/panel/Rail";
// What the hosts hand the shell: the connection going away and coming back, and a phone's net for what
// escapes everything.
export { connectionLost, connectionRestored, useConnectionLost } from "./app/connection";
export { installNativeErrorReporting } from "./components/floats/CrashScreen";
// What a phone's test holds still so it can read the screen (`&still=1` on the deep link).
export { isStill, setStill } from "@mist-weaver-framework/ui";
// The window's own reports, a settled gate and a conversation's foot, for their specimens (`shellSpecimens.tsx`).
export { CrashScreen, LooseErrorBanner } from "./components/floats/CrashScreen";
export { DisconnectedLine } from "./components/floats/Disconnected";
export { Toast } from "@mist-weaver-framework/ui";
export { GateSurface } from "./components/panel/Gate";
export { OfflineBanner } from "./components/panel/OfflineBanner";
export { ActivityStrip } from "./components/ActivityStrip";
export { ChangesPanel } from "./components/panel/ChangesPanel";
export { NoteList } from "./components/artifact/ReviewNotes";
export { ImageDiff, type ImageLayout } from "./components/artifact/ImageDiff";
export { Range } from "@mist-weaver-framework/ui";
// A task card, the Debug room's journal and three of the Files room's surfaces, for their specimens (`roomSpecimens.tsx`).
export { TaskCard } from "./components/TaskCard";
export { Conversation } from "./components/debug/Conversation";
export { JsonFormView, PatchSideBySide, RenderedFileView } from "./components/files/surfaces";
export { UpdateSplit as AboutUpdateSplit } from "./components/settings/AboutPage";
// The boards, for the specimens that hold a drag part-way (`dragSpecimens.tsx`).
export { Board } from "./components/Board";
export { RunBoard } from "./components/run/RunBoard";
// A box with a `<datalist>` and its type-ahead, and the Debug room's session panel, for their specimens (`formsFilesSpecimens.tsx`).
export { FormInput } from "./components/form/inputs";
export { SessionPanel } from "./components/debug/SessionPanel";
export { DelimitedView, PatchFileSurface, SyncSurface as WorkflowSyncSurface } from "./components/files/surfaces";
// Where a conversation runs: the machine's icon, the bar under the composer and its list, how it was placed and the message that waits (`environmentSpecimens.tsx`).
export { MachineIcon, WorkRing } from "./components/MachineIcon";
export { Composer } from "./components/chat/Composer";
export { EnvironmentBar, EnvironmentRows } from "./components/chat/EnvironmentBar";
export { PlacementSummary } from "./components/chat/PlacementSummary";
export { QueuedMessage } from "./components/chat/QueuedMessage";
// Settings → Models' aliases, the framework's Models pane fed from a configuration, for their specimen (`modelsSpecimens.tsx`).
export { NamesSections } from "./components/settings/ModelsPage";

// What an overlay (the framework's `Overlay`, drawn away from where it is declared, on Windows) carries
// across besides the token cascade: the shell's hub, whether it is a phone's, and where an agent can be
// opened (without it the rail's buttons on a lane were two of five there, 2026-12-09). Registered as the
// universal tree loads, before anything is drawn.
import { carryAcrossOverlays } from "@mist-weaver-framework/ui";
import { AppContext } from "./app/shell";
import { PhoneContext as PhoneLayout } from "./app/phone";
import { AgentHostContext } from "./components/panel/AgentRail";
carryAcrossOverlays(AppContext, PhoneLayout, AgentHostContext);
