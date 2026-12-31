/**
 * What the taskbar button says, kept as the engine's pushes come (`attention.ts`'s ledger, `taskbarOf`).
 * Shared by both of JaiRA's Windows windows: Electron's (`attentionDesktop.ts`, which adds the toasts and
 * the flash) and the native one (`packages/windows/src/taskbar.ts`) — so nothing here is either's.
 */
import type { PendingApproval, PendingInteraction, PendingQuestion, PushMessage } from "@jaira/shared";
import { AttentionLedger, taskbarOf, type AttentionItem, type TaskbarState } from "./attention";
import { badgeText } from "./badgeIcon";

export interface TaskbarPorts {
  /** What already waits on the person (`question:pending`, `approval:pending`, `interaction:pending`). */
  pending: () => Promise<{ questions: PendingQuestion[]; approvals: PendingApproval[]; gates: PendingInteraction[] }>;
  /** How many sessions are working now — not one parked on a person or an event. */
  working: () => Promise<number>;
  /** Put it on the button: false when there is no window to put it on, and it is said again next time. */
  show: (state: TaskbarState) => boolean;
  warn: (message: string) => void;
}

/** How long after things move the working sessions are counted, rather than on every delta. */
const COUNT_AFTER_MS = 750;

/** The pushes that can move how many sessions work: a turn, a run's end, an ask or its answer. */
function movesWork(type: PushMessage["type"]): boolean {
  return type === "store:invalidate" || type === "run:finished" || type === "session:turn" || type.endsWith(":requested") || type.endsWith(":resolved");
}

export class TaskbarWatch {
  readonly ledger = new AttentionLedger();
  private working = 0;
  private count: ReturnType<typeof setTimeout> | undefined;
  private shown = "";

  constructor(private readonly ports: TaskbarPorts) {}

  /** What is open when the window comes to an engine — the first, or one started again: counted, told of nowhere. */
  async seed(): Promise<void> {
    try {
      const { questions, approvals, gates } = await this.ports.pending();
      this.ledger.asking.clear();
      this.ledger.seed(questions, approvals, gates);
    } catch (e) {
      this.ports.warn(`attention: could not read what is waiting: ${(e as Error).message}`);
    }
    this.recount();
    this.draw();
  }

  /** Take one push; what it adds that the person should be told of, if anything. */
  push(message: PushMessage): AttentionItem | undefined {
    const item = this.ledger.take(message);
    if (movesWork(message.type)) this.recount();
    if (item !== undefined || message.type.endsWith(":resolved") || message.type === "run:finished") this.draw();
    return item;
  }

  /** The window came to the front: what ended has been seen. */
  looked(): void {
    this.ledger.looked();
    this.draw();
  }

  private recount(): void {
    if (this.count !== undefined) return;
    this.count = setTimeout(() => {
      this.count = undefined;
      void this.ports.working().then(
        (working) => {
          this.working = working;
          this.draw();
        },
        () => undefined,
      );
    }, COUNT_AFTER_MS);
  }

  private draw(): void {
    const state = taskbarOf(this.ledger, this.working);
    const key = `${state.badge === undefined ? "" : `${state.badge.kind}:${badgeText(state.badge)}`}|${state.progress}|${state.description}`;
    if (key !== this.shown && this.ports.show(state)) this.shown = key;
  }
}

/** The sessions working, of what the engine says runs (`engine:runningWork`): one parked is not. */
export function workingCount(work: ReadonlyArray<{ taskId: string; waiting?: unknown }>): number {
  return new Set(work.filter((w) => w.waiting === undefined).map((w) => w.taskId)).size;
}
