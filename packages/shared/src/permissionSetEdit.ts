/**
 * Writing a line into a permission set FILE — "add to the permission set" (decision 0007 §4), and the
 * whole map (§6) — as text in, text out. The framework's (`@mist-weaver-framework/permissions`,
 * `edit.ts`, moved 2026-12-14), bound to JaiRA's vocabulary. The caller reads and writes the file
 * (`@jaira/persistence` `addToPermissionSet`).
 */
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";

export { addedValueOf, addToPermissionSetText, describeAddition, overridePermissionSetText, permissionSetTextFollows } from "@mist-weaver-framework/permissions";
export type { AdditionDecision, PermissionSetAddition } from "@mist-weaver-framework/permissions";

/** Do two entries say the same thing? */
export const samePermissionSetEntry = JAIRA_PERMISSIONS.samePermissionSetEntry;
/** What a map says OVER the one it starts from — the sibling keys of an override. */
export const overridesOf = JAIRA_PERMISSIONS.overridesOf;
/** A NEW permission set file: the map, one line per subject, `$ref` first when it starts from another. */
export const newPermissionSetText = JAIRA_PERMISSIONS.newPermissionSetText;
/** `text` saying exactly `next` — and, when `follows` is given, starting from that reference. */
export const setPermissionSetText = JAIRA_PERMISSIONS.setPermissionSetText;
