import type { JSX } from "react";
import { useMachines } from "@jaira/ui/machinesModel";
import { addOptionsOf, crumbsOf, trimmedTo, withoutPart, withPart, type SettingsPart, type SettingsPathContext } from "@jaira/ui/settingsScope";
import type { MenuItem } from "@jaira/ui/menuTypes";
import { SettingsCrumb as SharedCrumb, type CrumbOption, type CrumbPart } from "@mist-weaver-framework/settings-ui";
import { useShell } from "../../app/shell";
import { ContextMenu } from "../Menu";

/**
 * Settings' path, beside its name in the settings sheet's head (the person's design, 2026-11-17):
 *
 *   Settings › atlas › build-01 › Just you › +
 *
 * The framework's crumb (`settings-ui`'s `SettingsCrumb`), given JaiRA's parts: a project, a machine,
 * Just you, each left out meaning "all", always in that order (`settingsScope.ts`). "Settings" goes back
 * to Shared; `+` opens JaiRA's own menu of what can be added next.
 */
export function SettingsCrumb({ label }: { label: string }): JSX.Element {
  const { state, actions } = useShell();
  const [machines] = useMachines();
  const path = state.settingsPath;
  const ctx: SettingsPathContext = {
    projects: state.projects,
    grouped: state.settings.ui.groupWorkspaces !== false,
    self: machines !== undefined ? { id: machines.self.id, label: machines.self.label } : undefined,
    machines: (machines?.machines ?? []).map((m) => ({ id: m.id, label: m.label, state: m.state })),
  };
  const go = actions.setSettingsPath;
  const crumbs: CrumbPart<SettingsPart["kind"]>[] = crumbsOf(path, ctx).map((crumb) => ({
    key: crumb.kind,
    label: crumb.label,
    title:
      crumb.kind === "project"
        ? `${crumb.label}: its own settings`
        : crumb.kind === "machine"
          ? `${crumb.label}${crumb.self ? " (this machine)" : crumb.state !== undefined && crumb.state !== "online" ? ` · ${crumb.state}` : ""}: its own settings, kept on it`
          : "Just you: your own settings, on every machine of yours",
    ...(crumb.kind === "machine" && !crumb.self ? { dot: crumb.state === undefined || crumb.state === "online" ? ("ok" as const) : ("warn" as const) } : {}),
    removeTitle: `take ${crumb.label} out: all ${crumb.kind === "project" ? "projects" : crumb.kind === "machine" ? "machines" : "people"}`,
  }));
  let kind: SettingsPart["kind"] | undefined;
  const options: CrumbOption[] = addOptionsOf(path, ctx).map((option) => {
    const separator = kind !== undefined && kind !== option.kind;
    kind = option.kind;
    return {
      label: option.label,
      ...(separator ? { separator: true } : {}),
      ...(option.kind === "project" && option.where !== undefined ? { note: option.where } : {}),
      ...(option.kind === "machine" ? { note: option.self ? "this machine" : option.state === undefined || option.state === "online" ? "paired" : `paired · ${option.state}` } : {}),
      ...(option.kind === "you" ? { note: "your own settings, on every machine of yours" } : {}),
      onSelect: () => go(withPart(path, option)),
    };
  });
  return (
    <SharedCrumb
      label={label}
      rootTitle="Shared: every project, every machine, everyone"
      rootLabel={`${label}: Shared, every project and machine`}
      crumbs={crumbs}
      onRoot={() => go(trimmedTo(path, null))}
      onCrumb={(key) => go(trimmedTo(path, key))}
      onRemove={(key) => go(withoutPart(path, key))}
      options={options}
      addLabel="Narrow these settings"
      addTitle="Add a project, a machine or Just you"
      menuTitle="Narrow to"
      menu={(at, title, items, close) => <ContextMenu anchor={{ ...at, title, items: items.map((item): MenuItem => ({ label: item.label, onSelect: item.onSelect, ...(item.separator === true ? { separator: true } : {}), ...(item.note !== undefined ? { note: item.note } : {}) })) }} onClose={close} />}
    />
  );
}
