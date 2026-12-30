/**
 * Which picture stands for each workspace (the person, 2026-12-19): the choosing is the package's
 * (`@mist-weaver-framework/projects`, `iconRefsOf`); what a project's menu offers of it is JaiRA's.
 */
import type { ProjectSummary } from "@jaira/shared/browser";

export { iconRefsFor, iconRefsOf, iconSettingOf, withIconSetting, type ProjectIconRef } from "@mist-weaver-framework/projects";

/**
 * What a project's menu offers of its icon, for the workspace the menu acts on: to draw its letters
 * where it draws an icon (`hide`), to draw its icon again where its settings say none (`show`), and
 * nothing where it has no icon to speak of.
 */
export function iconChoiceOf(workspace: ProjectSummary | undefined): "hide" | "show" | undefined {
  if (workspace === undefined || workspace.kind !== "user") return undefined;
  return workspace.icon === false ? "show" : typeof workspace.icon === "string" ? "hide" : undefined;
}
