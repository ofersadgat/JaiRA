/**
 * What an approval surface is handed, and what its answer may carry beside the yes or the no — the props
 * `ApprovalSurface` and the approval dialogs take (`packages/universal/src/components/floats/`).
 * Types only, so a module that passes them along imports no component.
 */
import type { ApprovalScope, PartAnswer, PendingApproval } from "@jaira/shared/browser";

/** What rides beside the scope: each asking row's own answer (decision 0023 ruling 7) — its permission, place and length. */
export interface ApprovalAnswerExtras {
  answers?: PartAnswer[];
}

export interface ApprovalSurfaceProps {
  pending: PendingApproval;
  error?: string | null;
  onDecide: (decision: "allow" | "deny" | "continue", scope: ApprovalScope, extras?: ApprovalAnswerExtras) => void;
  /** Draw with this menu open — a button's length, or a row's (its part's index) — for a still picture of it. */
  initialMenu?: "allow" | "deny" | number;
}
