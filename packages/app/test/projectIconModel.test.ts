/**
 * Which picture stands for each workspace (`projectIconModel.ts`): its own icon, else another clone's
 * of the same repository; none where its settings say none; and what its menu offers of it.
 */
import { describe, expect, it } from "vitest";
import { remoteProjectKey, type ProjectSummary } from "@jaira/shared";
import { groupProjects } from "../src/renderer/workspaceGroups";
import { iconChoiceOf, iconRefsFor, iconRefsOf, iconSettingOf, withIconSetting } from "../src/renderer/projectIconModel";
import { projectMenuItems } from "../src/renderer/projectMenuModel";

const ID = "github.com/ofersadgat/jaira";
const self = { id: "m-desk", label: "ofer-desk", state: "online" as const, self: true as const };
const box = { id: "m-box", label: "build-box", state: "online" as const };
const away = { id: "m-lap", label: "laptop", state: "offline" as const };

function summary(project: string, machine: ProjectSummary["machine"], more: Partial<ProjectSummary> = {}): ProjectSummary {
  return { project, label: project.split(/[\\/]/).pop()!, kind: "user", tasks: 0, running: 0, statuses: {}, waiting: 0, ended: [], ...(machine !== undefined ? { machine } : {}), ...more };
}

describe("a workspace's icon", () => {
  it("is its own, by the version its summary carries", () => {
    const desk = summary("/src/JaiRA", self, { icon: "v1" });
    const plain = summary("/src/notes", self);
    expect(iconRefsOf([desk, plain])).toEqual({ "/src/JaiRA": { project: "/src/JaiRA", version: "v1" } });
  });

  it("is another clone's of its repository where it has none, this machine's first", () => {
    const onBox = summary(remoteProjectKey("m-box", "/home/ofer/JaiRA"), box, { identity: ID, icon: "box" });
    const desk = summary("/src/JaiRA", self, { identity: ID, icon: "desk" });
    const bare = summary("/src/JaiRA-2", self, { identity: ID });
    const refs = iconRefsOf([onBox, desk, bare]);
    expect(refs[bare.project]).toEqual({ project: desk.project, version: "desk" });
    expect(refs[onBox.project]).toEqual({ project: onBox.project, version: "box" });
  });

  it("is not asked of a machine that is offline: a clone that answers stands in, else its letters", () => {
    const lap = summary(remoteProjectKey("m-lap", "/home/ofer/JaiRA"), away, { identity: ID, icon: "lap" });
    expect(iconRefsOf([lap])).toEqual({});
    const desk = summary("/src/JaiRA", self, { identity: ID, icon: "desk" });
    expect(iconRefsOf([lap, desk])[lap.project]).toEqual({ project: desk.project, version: "desk" });
  });

  it("is none where its settings say none, whatever its other clones have", () => {
    const desk = summary("/src/JaiRA", self, { identity: ID, icon: "desk" });
    const off = summary("/src/JaiRA-2", self, { identity: ID, icon: false });
    expect(Object.keys(iconRefsOf([desk, off]))).toEqual([desk.project]);
  });

  it("is worked out once per list", () => {
    const list = [summary("/src/JaiRA", self, { icon: "v1" })];
    expect(iconRefsFor(list)).toBe(iconRefsFor(list));
    expect(iconRefsFor(undefined)).toEqual({});
  });
});

describe("a project's menu and its icon", () => {
  const verbs = (done: string[]) => ({
    newChat: () => undefined,
    settings: () => undefined,
    copy: () => undefined,
    setIcon: (workspace: string, shown: boolean) => done.push(`${workspace} ${shown ? "icon" : "letters"}`),
  });

  it("offers letters for a project drawn as its icon, and the icon back where its settings hid it", () => {
    expect(iconChoiceOf(summary("/src/a", self, { icon: "v1" }))).toBe("hide");
    expect(iconChoiceOf(summary("/src/a", self, { icon: false }))).toBe("show");
    expect(iconChoiceOf(summary("/src/a", self))).toBeUndefined();
    expect(iconChoiceOf(summary("~/.jaira", self, { kind: "shared", icon: "v1" }))).toBeUndefined();

    const done: string[] = [];
    const shown = groupProjects([summary("/src/a", self, { icon: "v1" })], true)[0]!;
    projectMenuItems(shown, null, verbs(done)).find((i) => i.label === "Show letters, not its icon")!.onSelect();
    const hidden = groupProjects([summary("/src/b", self, { icon: false })], true)[0]!;
    projectMenuItems(hidden, null, verbs(done)).find((i) => i.label === "Show its icon")!.onSelect();
    expect(done).toEqual(["/src/a letters", "/src/b icon"]);
  });

  it("says nothing of an icon for a project that has none", () => {
    const none = groupProjects([summary("/src/c", self)], true)[0]!;
    expect(projectMenuItems(none, null, verbs([])).some((i) => /icon/i.test(i.label))).toBe(false);
  });
});

describe("the icon in a layer's settings", () => {
  it("is set, changed and taken back without touching the rest", () => {
    const doc = { files: { hidden: ["dist"] }, project: { icon: "assets/logo.svg" } };
    expect(withIconSetting(doc, false)).toEqual({ files: { hidden: ["dist"] }, project: { icon: false } });
    expect(withIconSetting(doc, undefined)).toEqual({ files: { hidden: ["dist"] } });
    expect(withIconSetting(null, false)).toEqual({ project: { icon: false } });
    expect(withIconSetting(null, undefined)).toEqual({});
    expect(iconSettingOf(doc)).toBe("assets/logo.svg");
    expect(iconSettingOf({ project: { icon: false } })).toBe(false);
    expect(iconSettingOf({})).toBeUndefined();
    expect(iconSettingOf(null)).toBeUndefined();
  });
});
