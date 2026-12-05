/**
 * One project, however many clones (decision 0013 §4): workspaces grouped by the repository they are
 * clones of, this machine's first; a chip only where there is a question of where; the folder only
 * where one machine has two; and the boards merged by column, every card knowing its own workspace.
 */
import { describe, expect, it } from "vitest";
import { remoteProjectKey, type BoardCard, type BoardView, type ProjectSummary } from "@jaira/shared";
import { chipFor, groupProjects, groupOf, mergeBoards, movedProjectOrder, orderedGroups, projectOrderKeyOf } from "../src/renderer/workspaceGroups";
import { parseUiState } from "@jaira/shared";

const ID = "github.com/ofersadgat/jaira";
const self = { id: "m-desk", label: "desk", state: "online" as const, self: true as const };
const mac = { id: "m-mac", label: "mac-mini", state: "online" as const };
const box = { id: "m-box", label: "build-box", state: "offline" as const };

/** `identity: null` for a project without a remote — `undefined` would take the default. */
function summary(project: string, machine: ProjectSummary["machine"], identity: string | null = ID): ProjectSummary {
  return { project, label: project.split(/[\\/]/).pop()!, kind: "user", tasks: 0, running: 0, statuses: {}, waiting: 0, ended: [], ...(identity !== null ? { identity } : {}), ...(machine !== undefined ? { machine } : {}) };
}

const desk1 = summary("C:\\src\\jaira", self);
const desk2 = summary("C:\\src\\jaira-2", self);
const onMac = summary(remoteProjectKey("m-mac", "/Users/ofer/src/jaira"), mac);
const onBox = summary(remoteProjectKey("m-box", "/home/ofer/jaira"), box);
const dotfiles = summary("C:\\src\\dotfiles", self, null);
const shared = { ...summary("C:\\Users\\ofer\\.jaira", self, null), kind: "shared" as const, label: "~/.jaira" };

describe("grouping workspaces", () => {
  it("puts one repository's clones in one group, this machine's first, named for the repository", () => {
    const groups = groupProjects([onMac, desk2, dotfiles, desk1, onBox, shared], true);
    expect(groups.map((g) => [g.label, g.where, g.members.length])).toEqual([
      ["jaira", "3 machines · 4 workspaces", 4],
      ["dotfiles", undefined, 1],
      ["~/.jaira", undefined, 1],
    ]);
    expect(groups[0]!.key).toBe(desk2.project);
    expect(groupOf(groups, onBox.project)?.key).toBe(desk2.project);
  });

  it("lists every workspace on its own when grouping is off, a remote one with its machine", () => {
    const groups = groupProjects([desk1, onMac, onBox], false);
    expect(groups.map((g) => [g.label, g.where])).toEqual([
      ["jaira", undefined],
      ["jaira", "mac-mini"],
      ["jaira", "build-box · offline"],
    ]);
  });
});

describe("the chip", () => {
  const [group] = groupProjects([desk1, desk2, onMac, onBox], true);
  it("names the machine, and the folder where that machine has two", () => {
    expect(chipFor(onMac, group!)).toMatchObject({ label: "mac-mini", state: "on" });
    expect(chipFor(desk2, group!)).toMatchObject({ label: "desk / jaira-2", state: "on" });
    expect(chipFor(onBox, group!)).toMatchObject({ label: "build-box", state: "off", title: expect.stringContaining("offline") });
  });

  it("is not drawn for a project of one workspace", () => {
    const [alone] = groupProjects([desk1], true);
    expect(chipFor(desk1, alone!)).toBeUndefined();
  });
});

describe("the merged board", () => {
  const card = (taskId: string, updatedAt: number): BoardCard => ({ taskId, title: taskId, status: "running", workflow: "feature/plan", activePath: [], hasSubBoard: false, updatedAt });
  const board = (cards: Record<string, BoardCard[]>, finished: BoardCard[] = []): BoardView => ({
    level: "feature/plan",
    breadcrumb: [{ stateId: "feature/plan" }] as never,
    columns: Object.entries(cards).map(([key, list]) => ({ key, stateId: `feature/plan/${key}`, cards: list })),
    atLevel: [],
    finished,
  });

  it("merges columns by key, newest first, and stamps each card with its workspace and chip", () => {
    const [group] = groupProjects([desk1, onMac], true);
    const merged = mergeBoards(group!, {
      [desk1.project]: board({ goals: [card("t-desk", 5)] }, [card("t-done", 3)]),
      [onMac.project]: board({ goals: [card("t-mac", 9)], critique: [card("t-mac-2", 1)] }),
    })!;
    expect(merged.columns.map((c) => [c.key, c.cards.map((x) => x.taskId)])).toEqual([
      ["goals", ["t-mac", "t-desk"]],
      ["critique", ["t-mac-2"]],
    ]);
    expect(merged.columns[0]!.cards[0]).toMatchObject({ project: onMac.project, where: { label: "mac-mini" } });
    expect(merged.finished[0]).toMatchObject({ taskId: "t-done", project: desk1.project, where: { label: "desk" } });
  });

  it("is the workspace's own board, untouched, for a project of one", () => {
    const [group] = groupProjects([desk1], true);
    const own = board({ goals: [card("t-desk", 5)] });
    expect(mergeBoards(group!, { [desk1.project]: own })).toBe(own);
  });
});

describe("the sidebar's project order", () => {
  const a = summary("C:\src\a", self, null);
  const b = summary("C:\src\b", self, null);
  const c = summary("C:\src\c", self, null);
  const keys = (groups: ReturnType<typeof groupProjects>, grouped = true): string[] => groups.map((g) => projectOrderKeyOf(g, grouped));

  it("names a grouped repository by its identity, and a workspace on its own by its key", () => {
    const [jaira] = groupProjects([desk1, onMac], true);
    expect(projectOrderKeyOf(jaira!, true)).toBe(`id:${ID}`);
    expect(projectOrderKeyOf(groupProjects([desk1], false)[0]!, false)).toBe(desk1.project);
  });

  it("draws the projects the order names first, in its order, and the rest as the engine lists them", () => {
    const groups = groupProjects([a, b, c, dotfiles], true);
    expect(orderedGroups(groups, undefined, true)).toEqual(groups);
    expect(keys(orderedGroups(groups, [c.project, "gone", a.project], true))).toEqual([c.project, a.project, b.project, dotfiles.project]);
  });

  it("moves a dropped project into the place of the one it was dropped on, either way", () => {
    const shown = [a.project, b.project, c.project];
    expect(movedProjectOrder(undefined, shown, 0, 2)).toEqual([b.project, c.project, a.project]);
    expect(movedProjectOrder(undefined, shown, 2, 0)).toEqual([c.project, a.project, b.project]);
    expect(movedProjectOrder(undefined, shown, 1, 1)).toBeUndefined();
  });

  it("keeps the places of projects not shown now, so one comes back where it was", () => {
    // "away" sits between a and b, on a machine that is offline.
    const stored = [a.project, "away", b.project, c.project];
    const next = movedProjectOrder(stored, [a.project, b.project, c.project], 2, 0)!;
    expect(next).toEqual([c.project, a.project, "away", b.project]);
    const back = summary("away", self, null);
    expect(keys(orderedGroups(groupProjects([a, b, c, back], true), next, true))).toEqual([c.project, a.project, "away", b.project]);
  });

  it("is kept in the layout, de-duplicated, only strings", () => {
    expect(parseUiState({ projectOrder: ["x", "x", 3, "", "y"] }).projectOrder).toEqual(["x", "y"]);
    expect(parseUiState({ projectOrder: "x" }).projectOrder).toBeUndefined();
  });
});
