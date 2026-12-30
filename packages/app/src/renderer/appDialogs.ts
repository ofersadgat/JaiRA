/**
 * The dialogs the shell raises on its own (`ShellFloats.tsx`): what they say and when.
 */
import type { PendingApproval } from "@jaira/shared/browser";

/** The approval that names no task: no conversation can host it, so it is the one still modal. */
export function orphanApprovalOf(approvals: readonly PendingApproval[]): PendingApproval | null {
  return approvals.find((a) => a.taskId === undefined) ?? null;
}

