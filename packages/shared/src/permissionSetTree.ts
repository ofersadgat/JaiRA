/**
 * Permission sets as FILES, for the set browser and the composer's stack (decision 0023 §4.1, rulings
 * 8–11; §7.4) — the framework's (`@mist-weaver-framework/permissions`, `tree.ts`, moved 2026-12-14),
 * bound to JaiRA's vocabulary. The filesystem half is `@jaira/persistence`'s.
 */
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";

export { ownLineCount, ownLinesOf, SCOPE_OF_LAYER } from "@mist-weaver-framework/permissions";
export type {
  OwnPermissionSet,
  PermissionSetScope,
  PermissionSetTree,
  PermissionSetTreeBucket,
  PermissionSetTreeScope,
  PermissionSetTreeSet,
  PermissionStackLine,
  PermissionStackView,
  PermissionStackViewLayer,
} from "@mist-weaver-framework/permissions";

/** A stack composed into the rows "Everything" draws (§7.4). */
export const permissionStackViewOf = JAIRA_PERMISSIONS.permissionStackViewOf;
