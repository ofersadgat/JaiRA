/**
 * Settings → Permission sets, as data: what every layer holds, and what one layer's pane says about it
 * (decision 0007 §6). The framework's (`@mist-weaver-framework/permissions`, `settings.ts`, moved
 * 2026-12-14), bound to JaiRA's vocabulary; the records are read by `@jaira/persistence`
 * `readPermissionSetLayers`.
 */
import type { PermissionSetsView as FrameworkPermissionSetsView } from "@mist-weaver-framework/permissions";
import type { ToolChoice } from "./operationVocabulary";
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";

export { copiedFrom, isProjectSetLayer, layerSees, PERMISSION_SET_LAYER_ORDER, permissionSetChoicesAt, permissionSetsAt, permissionSetStanding, usedByLine } from "@mist-weaver-framework/permissions";
export type { PermissionSetAt, PermissionSetDifference, PermissionSetDrafts, PermissionSetLayerFile, PermissionSetRecord, PermissionSetWriteKind } from "@mist-weaver-framework/permissions";

/** What `permissionSets:read` answers: the records, who names each, and what a line can be written for. */
export type PermissionSetsView = FrameworkPermissionSetsView<ToolChoice>;

/** A layer's root as a person reads it, the start of a set's file label. */
export const PERMISSION_SET_ROOT_LABELS = JAIRA_PERMISSIONS.permissionSetRootLabels();

/** The file a layer holds `id` in, or would once written. */
export const permissionSetFileLabel = JAIRA_PERMISSIONS.permissionSetFileLabel;
/** The rail: every bucket a layer sees, parents before children. */
export const permissionSetRailOf = JAIRA_PERMISSIONS.permissionSetRailOf;
/** How many lines of a copy say something other than what it was copied from. */
export const copyDifferences = JAIRA_PERMISSIONS.copyDifferences;
/** The same change, made to another map. */
export const rebasePermissionSetChange = JAIRA_PERMISSIONS.rebasePermissionSetChange;
/** The permission set a pane opens a record's source as. */
export const permissionSetOfAt = JAIRA_PERMISSIONS.permissionSetOfAt;
/** Has this permission set been edited and not saved? */
export const isPermissionSetDirty = JAIRA_PERMISSIONS.isPermissionSetDirty;
/** The line under a permission set's name in the rail. */
export const permissionSetRailSummary = JAIRA_PERMISSIONS.permissionSetRailSummary;
/** The permission set that is actually open, given the one that was asked for. */
export const resolvePermissionSetChoice = JAIRA_PERMISSIONS.resolvePermissionSetChoice;
/** Every line on which two maps differ. */
export const comparePermissionSets = JAIRA_PERMISSIONS.comparePermissionSets;
