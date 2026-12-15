/**
 * Buckets of permission sets, and the one question the composer asks of them: WHICH permission set is
 * this map? (decision 0007 §2 and §5.) A label is a match, never a memory. The framework's
 * (`@mist-weaver-framework/permissions`, `buckets.ts`, moved 2026-12-14), bound to JaiRA's vocabulary —
 * whose `shipped` words are the names and hints of the sets JaiRA ships (`permissionVocabulary.ts`).
 */
import { JAIRA_PERMISSIONS } from "./permissionVocabulary";

export {
  bucketNameOf,
  DEFAULT_PERMISSION_SET_BUCKET,
  GENERIC_PERMISSION_SET_ICON,
  PERMISSION_SET_LAYER_LABELS,
  permissionSetBucketProblem,
  permissionSetIdAt,
  permissionSetNameProblem,
  permissionSetPlaceProblem,
  permissionSetSummary,
  TOP_LEVEL_BUCKET_NAME,
} from "@mist-weaver-framework/permissions";
export type { PermissionSetBucket, PermissionSetChoice } from "@mist-weaver-framework/permissions";

/** A permission set reduced to what it SAYS, in one order. */
export const permissionSetSignature = JAIRA_PERMISSIONS.permissionSetSignature;
/** Do two permission sets say exactly the same thing? */
export const samePermissionSet = JAIRA_PERMISSIONS.samePermissionSet;
/** Which permission set of `bucket` this map IS, or `undefined` — `custom`. */
export const matchPermissionSet = JAIRA_PERMISSIONS.matchPermissionSet;
/** The bucket a conversation opens on: the bucket of the permission set its state names. */
export const bucketOf = JAIRA_PERMISSIONS.bucketOf;
/** The permission sets of one bucket, in the order its rows are drawn. */
export const permissionSetsOfBucket = JAIRA_PERMISSIONS.permissionSetsOfBucket;
/** The MODE whose glyph stands beside a permission set's name. */
export const permissionSetGlyph = JAIRA_PERMISSIONS.permissionSetGlyph;
/** The icon a set FILE wears in the set browser. */
export const permissionSetIconOf = JAIRA_PERMISSIONS.permissionSetIconOf;
/** What a set FILE says it is for, in one line. */
export const permissionSetDescriptionOf = JAIRA_PERMISSIONS.permissionSetDescriptionOf;
/** Where a set's NAME sits among the sets of its bucket. */
export const permissionSetRank = JAIRA_PERMISSIONS.permissionSetRank;
/** What a permission set is called on a row and on the chip. */
export const permissionSetLabel = JAIRA_PERMISSIONS.permissionSetLabel;
/** The sentence under a permission set's name. */
export const permissionSetHint = JAIRA_PERMISSIONS.permissionSetHint;
/** The bucket hierarchy, parents before children, siblings by name. */
export const permissionSetBuckets = JAIRA_PERMISSIONS.permissionSetBuckets;
