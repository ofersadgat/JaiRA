/**
 * A STACK of permission sets, composed into the one set a conversation or a state is judged under
 * (decision 0023 §2), and who said each line — the framework's (`@mist-weaver-framework/permissions`,
 * `layers.ts`, moved 2026-12-14), bound to JaiRA's vocabulary. See there for the rules.
 */
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";

export {
  bucketOfSetId,
  chatStackSettingsOf,
  isPermissionSetId,
  layerIdOf,
  permissionSetIdOf,
  permissionStackOf,
  RESERVED_LAYER_IDS,
  RUNTIME_LAYER,
  stackDeclOf,
  stackIdsNewestFirst,
  standingKeyOf,
  TOOLS_LAYER,
} from "@mist-weaver-framework/permissions";
export type { ChatPermissionStack, ComposedPermissionSet, LayerIssue, PermissionStackLayer, PermissionStackOptions, PermissionStackRole, ResolvedPermissionStack } from "@mist-weaver-framework/permissions";

/** Compose a stack of layers, OLDEST FIRST, into the one set it comes to. */
export const composePermissionSetLayers = JAIRA_PERMISSIONS.composePermissionSetLayers;
/** Which layer decided a line — at one of its places, or everywhere. */
export const decidedBy = JAIRA_PERMISSIONS.decidedBy;
/** A node's stack, merged line by line. */
export const resolvePermissionStack = JAIRA_PERMISSIONS.resolvePermissionStack;
/** Which layer of a stack set a line, as a part's or a call's row names it. */
export const layerOfLine = JAIRA_PERMISSIONS.layerOfLine;
/** A conversation's `ChatSettings.permissionSet` read through its stack. */
export const resolveChatPermissionStack = JAIRA_PERMISSIONS.resolveChatPermissionStack;
/** The TOOLS layer that makes `below` come to `wanted`. */
export const toolsLayerOf = JAIRA_PERMISSIONS.toolsLayerOf;
