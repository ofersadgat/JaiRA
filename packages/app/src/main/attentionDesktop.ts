/**
 * `attention.ts` on the desktop: Windows toasts with the ask's own answers as buttons, the taskbar
 * button's overlay badge, its progress bar, and a flash when something new asks while the window is
 * not the one in front. Fed every push the window hears (`pushToWindow`); asks the engine through the
 * window's own link, so an answer from a toast is the same request as one from the app.
 */
import { BrowserWindow, Notification, nativeImage } from "electron";
import type { PushMessage, TaskSummary } from "@jaira/shared";
import { toastOf, type AttentionItem, type TaskbarState, type ToastAnswer } from "./attention";
import { BADGE_SIZE, badgeBitmap } from "./badgeIcon";
import { TaskbarWatch } from "./taskbarWatch";

export interface AttentionPorts {
  window: () => BrowserWindow | undefined;
  invoke: (channel: string, request: unknown) => Promise<unknown>;
  /** How many sessions are working (not parked on a person or an event). */
  working: () => Promise<number>;
  /** Bring the window forward on a task. */
  open: (taskId: string, project: string | undefined) => void;
  warn: (message: string) => void;
}

export class DesktopAttention {
  private readonly taskbar: TaskbarWatch;
  /** Shown toasts, by their tag — held so their events fire, and closed when what they ask is answered. */
  private readonly toasts = new Map<string, Notification>();
  private readonly titles = new Map<string, { at: number; rows: TaskSummary[] }>();

  constructor(private readonly ports: AttentionPorts) {
    this.taskbar = new TaskbarWatch({
      pending: async () => {
        const [questions, approvals, gates] = await Promise.all([ports.invoke("question:pending", undefined), ports.invoke("approval:pending", undefined), ports.invoke("interaction:pending", undefined)]);
        return { questions, approvals, gates } as never;
      },
      working: ports.working,
      show: (state) => this.show(state),
      warn: ports.warn,
    });
  }

  /** The asks already open when the window came to its engine: counted, not toasted. */
  seed(): Promise<void> {
    return this.taskbar.seed();
  }

  push(message: PushMessage): void {
    const item = this.taskbar.push(message);
    if (message.type === "question:resolved" || message.type === "approval:resolved" || message.type === "interaction:resolved") this.closeToast(message.requestId);
    if (item !== undefined && !this.inFront()) {
      void this.toast(item);
      if (item.kind === "asking") this.ports.window()?.flashFrame(true);
    }
  }

  /** The window came to the front: what ended is seen, and the button stops flashing. */
  focused(): void {
    this.ports.window()?.flashFrame(false);
    for (const [id, toast] of this.toasts) {
      if (id.startsWith("failed:") || id.startsWith("done:")) {
        toast.close();
        this.toasts.delete(id);
      }
    }
    this.taskbar.looked();
  }

  private inFront(): boolean {
    const window = this.ports.window();
    return window !== undefined && !window.isDestroyed() && window.isFocused() && window.isVisible() && !window.isMinimized();
  }

  private show(state: TaskbarState): boolean {
    const window = this.ports.window();
    if (window === undefined || window.isDestroyed()) return false;
    if (process.platform === "win32") {
      const icon = state.badge === undefined ? null : nativeImage.createFromBitmap(Buffer.from(badgeBitmap(state.badge)), { width: BADGE_SIZE, height: BADGE_SIZE });
      window.setOverlayIcon(icon, state.description);
    }
    window.setProgressBar(state.progress === "none" ? -1 : state.progress === "indeterminate" ? 2 : 1, { mode: state.progress });
    return true;
  }

  private async toast(item: AttentionItem): Promise<void> {
    if (!Notification.isSupported()) return;
    const spec = toastOf(item, await this.titleOf(item.taskId, item.project));
    this.closeToast(spec.id);
    const toast = new Notification({
      id: spec.id,
      title: spec.title,
      body: spec.body,
      actions: spec.buttons.map((b) => ({ type: "button" as const, text: b.text })),
      ...(spec.reply !== undefined ? { hasReply: true, replyPlaceholder: "Reply…" } : {}),
    });
    const project = item.project;
    toast.on("click", () => this.ports.open(item.taskId ?? "", project));
    toast.on("action", (details, index) => {
      const button = spec.buttons[details?.actionIndex ?? index];
      if (button !== undefined) void this.answer(button.answer, item);
    });
    toast.on("reply", (details, text) => {
      const message = ((details as { reply?: string } | undefined)?.reply ?? text ?? "").trim();
      if (spec.reply !== undefined && message !== "") {
        void this.ports.invoke("chat:send", { taskId: spec.reply.taskId, instanceId: "", message, project: spec.reply.project }).catch((e: Error) => this.ports.warn(`attention: the reply did not send: ${e.message}`));
      }
    });
    toast.on("close", () => {
      if (this.toasts.get(spec.id) === toast) this.toasts.delete(spec.id);
    });
    this.toasts.set(spec.id, toast);
    toast.show();
  }

  private async answer(answer: ToastAnswer, item: AttentionItem): Promise<void> {
    if ("open" in answer) {
      this.ports.open(item.taskId ?? "", item.project);
      return;
    }
    try {
      await this.ports.invoke(answer.channel, answer.request);
    } catch (e) {
      this.ports.warn(`attention: the answer did not go: ${(e as Error).message}`);
      this.ports.open(item.taskId ?? "", item.project);
    }
  }

  private closeToast(id: string): void {
    const toast = this.toasts.get(id);
    if (toast === undefined) return;
    this.toasts.delete(id);
    toast.close();
  }

  /** A task's name, from its project's list (read at most every few seconds). */
  private async titleOf(taskId: string | undefined, project: string | undefined): Promise<string | undefined> {
    if (taskId === undefined || taskId === "") return undefined;
    const key = project ?? "";
    let cached = this.titles.get(key);
    if (cached === undefined || Date.now() - cached.at > 5_000 || !cached.rows.some((r) => r.taskId === taskId)) {
      try {
        const rows = (await this.ports.invoke("task:list", project !== undefined ? { project } : undefined)) as TaskSummary[];
        cached = { at: Date.now(), rows };
        this.titles.set(key, cached);
      } catch {
        return undefined;
      }
    }
    return cached.rows.find((r) => r.taskId === taskId)?.title;
  }
}
