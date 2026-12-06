/**
 * The screen's layout is a project's (the person, 2026-12-06: "switching projects should switch to the
 * layout that that project had before"), and what awaits the person opens where it belongs — a
 * conversation in Chat, a task in Tasks ("if there is no good way to differentiate, just assume chat").
 */
import { afterEach, describe, expect, it } from "vitest";
import { arrivedAt, leaveFor, registerLayoutPart, resetLayouts, restoreLayoutOf, type StoreLayout } from "../src/renderer/projectLayout";
import { attentionRoomOf } from "../src/renderer/inboxModel";
import type { ChatState } from "../src/renderer/store";

const chat: ChatState = { taskId: "t-a", project: "/a", busy: false, opening: null, error: null, walkedInto: "i-1" };
const standing = { at: "/a", view: "chat" as const, chat, selected: "t-a", selectedProject: "/a" };

afterEach(() => resetLayouts());

describe("a project's layout", () => {
  it("is kept as the window leaves it and handed back as it arrives again", () => {
    expect(leaveFor(standing, "/b")).toBeUndefined();
    const back = leaveFor({ at: "/b", view: "tasks", chat: { ...chat, taskId: null, project: null }, selected: "t-b", selectedProject: "/b" }, "/a");
    expect(back).toEqual({ view: "chat", chat: { taskId: "t-a", project: "/a", walkedInto: "i-1" }, selected: "t-a", selectedProject: "/a" });
  });

  it("puts each part of the shell back as it stood there, and a project never left at its start", () => {
    let split = "one pane";
    registerLayoutPart("split", { save: () => split, restore: (saved) => (split = (saved as string | undefined) ?? "one pane") });
    split = "two panes";
    leaveFor(standing, "/b");
    restoreLayoutOf("/b");
    expect(split).toBe("one pane");
    leaveFor({ ...standing, at: "/b" }, "/a");
    restoreLayoutOf("/a");
    expect(split).toBe("two panes");
  });

  it("keeps a part that was not drawn as the project was left as it was before", () => {
    let panel = "the task";
    const unregister = registerLayoutPart("panel", { save: () => panel, restore: (saved) => (panel = (saved as string | undefined) ?? "empty") });
    leaveFor(standing, "/b");
    unregister();
    leaveFor({ ...standing, at: "/b" }, "/a");
    leaveFor(standing, "/b");
    registerLayoutPart("panel", { save: () => panel, restore: (saved) => (panel = (saved as string | undefined) ?? "empty") });
    panel = "something else";
    restoreLayoutOf("/a");
    expect(panel).toBe("the task");
  });
});

describe("the store arriving at a project", () => {
  const back: StoreLayout = { view: "chat", chat: { taskId: "t-a", project: "/a", walkedInto: "i-1" }, selected: "t-x", selectedProject: "/a" };

  it("goes back to its room and its conversation, held unseen, the walk into it kept", () => {
    const arrived = arrivedAt({ view: "tasks", chat: { ...chat, taskId: "t-b", project: "/b", walkedInto: undefined as never } }, back, undefined);
    expect(arrived.view).toBe("chat");
    expect(arrived.chat).toMatchObject({ taskId: "t-a", project: "/a", walkedInto: "i-1", unseenHold: "t-a" });
    expect(arrived.select).toEqual({ taskId: "t-a", project: "/a" });
  });

  it("selects what Tasks had selected there when it was left in Tasks", () => {
    const arrived = arrivedAt({ view: "chat", chat }, { ...back, view: "tasks" }, undefined);
    expect(arrived.view).toBe("tasks");
    expect(arrived.chat.unseenHold).toBeUndefined();
    expect(arrived.select).toEqual({ taskId: "t-x", project: "/a" });
  });

  it("stays in a room without panes (Settings)", () => {
    expect(arrivedAt({ view: "settings", chat }, back, undefined).view).toBe("settings");
  });

  it("never left: the room stays, the Chat room's pick opens, else a new conversation", () => {
    expect(arrivedAt({ view: "chat", chat }, undefined, { taskId: "t-new", project: "/b" })).toMatchObject({ view: "chat", chat: { taskId: "t-new", unseenHold: "t-new" }, select: { taskId: "t-new", project: "/b" } });
    const fresh = arrivedAt({ view: "tasks", chat }, undefined, undefined);
    expect(fresh.chat.taskId).toBeNull();
    expect(fresh.select).toBeUndefined();
  });
});

describe("what awaits the person opens", () => {
  const lists = { allTasks: [{ taskId: "t-task" }, { taskId: "t-convo" }], allConversations: [{ taskId: "t-convo" }] };

  it("a conversation's in Chat, a task's in Tasks", () => {
    expect(attentionRoomOf(lists, "t-convo")).toBe("chat");
    expect(attentionRoomOf(lists, "t-task")).toBe("tasks");
  });

  it("one no list knows in Chat, as the person asked", () => {
    expect(attentionRoomOf(lists, "t-unknown")).toBe("chat");
  });
});
