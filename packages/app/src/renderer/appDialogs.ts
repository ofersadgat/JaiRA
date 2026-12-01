/**
 * The dialogs the shell raises on its own (`ShellFloats.tsx`): what they say and when.
 */
import type { HeldByChanges, PendingApproval } from "@jaira/shared/browser";
import type { AskSpec } from "./menuTypes";
import { projectName } from "./projects";

/** The approval that names no task: no conversation can host it, so it is the one still modal. */
export function orphanApprovalOf(approvals: readonly PendingApproval[]): PendingApproval | null {
  return approvals.find((a) => a.taskId === undefined) ?? null;
}

/**
 * A start that waits only for the uncommitted changes of the one workspace it may run in (decision
 * 0013, amended 2026-11-30). Starting it there anyway is the confirm; waiting is the other answer, and
 * what dismissing it does too, since it already waits. Not `danger`: nothing is taken away, though the
 * session will work beside changes it did not make.
 */
export function heldByChangesSpec(held: HeldByChanges, onConfirm: () => void): AskSpec {
  return {
    title: "This workspace has uncommitted changes.",
    note: `Do you want to start a session here or wait for another session to finish? (${projectName(held.dir)} on ${held.label})`,
    confirmLabel: "Start here",
    cancelLabel: "Wait",
    onConfirm,
  };
}

/**
 * A folder that is not a project YET. The same dialog every other "are you sure" uses, and
 * deliberately not `danger`: this creates a directory beside the person's work rather than
 * taking anything away, and it is the one gesture that turns a checkout into somewhere JaiRA
 * can run. Dismissing leaves the folder exactly as it was found.
 */
export function initPromptSpec(dir: string, onConfirm: () => void): AskSpec {
  return {
    title: `Set up JaiRA in ${projectName(dir)}?`,
    note: `${dir} is not a JaiRA project yet. Setting it up creates a .jaira/ folder there for its workflows, settings and run history. Nothing else in the folder is touched.`,
    confirmLabel: "Set up project",
    onConfirm,
  };
}
