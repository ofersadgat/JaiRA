import { useEffect, useMemo, useState, type JSX } from "react";
import { View } from "@tamagui/core";
import { groupProjects, viewRowsOf, type AppView } from "@mist-weaver-framework/projects";
import { SettingsRow, SettingsSection } from "@mist-weaver-framework/settings-ui";
import { Switch, Txt } from "@mist-weaver-framework/ui";
import { dirOf } from "@jaira/ui/workspaceGroups";
import { useShell } from "../../app/shell";

/**
 * Settings → Projects: which of the open projects and workspaces JaiRA shows (the person, 2026-12-29:
 * "every app should show every project/workspace unless its hidden. We can optionally have a setting to
 * also filter projects/workspaces which dont have the appropriate file"). Every app over the framework
 * shares the list of open folders; JaiRA hides what it is told to here or from a tile's menu, and a
 * hidden one stays open, its work going on, and topodiff and Inklings still show it. Every project is
 * listed, hidden ones too, so this is the way back.
 */
export function ProjectsPage(): JSX.Element {
  const { state, actions } = useShell();
  const [view, setView] = useState<AppView>();
  useEffect(() => {
    let live = true;
    void actions.readProjectView().then((next) => {
      if (live) setView(next);
    });
    return () => {
      live = false;
    };
    // Read again whenever the list is: a hide from a tile's menu changes it.
  }, [actions, state.projects]);
  const users = useMemo(() => state.projects.filter((p) => p.kind === "user"), [state.projects]);
  const rows = useMemo(
    () => (view === undefined ? [] : viewRowsOf(groupProjects(users, state.settings.ui.groupWorkspaces !== false), view, dirOf, (dir) => users.find((p) => dirOf(p.project) === dir)?.laidOut !== false)),
    [users, view, state.settings.ui.groupWorkspaces],
  );
  return (
    <View gap={22}>
      <SettingsSection id="filter" title="Which folders">
        <SettingsRow
          name="Only folders with .jaira/"
          description="Leave out a workspace that holds no .jaira/, as if it were hidden here. JaiRA makes .jaira/ the first time it keeps something in a folder."
          control={<Switch on={view?.onlyWithFile === true} label="Only folders with .jaira/" disabled={view === undefined} onChange={(on) => void actions.setProjectFilter(on)} />}
        />
      </SettingsSection>
      <SettingsSection id="projects" title="Open projects">
        {rows.length === 0 ? <SettingsRow name="Nothing open" description="Open a folder here, in topodiff or in Inklings, and it is listed." /> : null}
        {rows.map((row) => (
          <SettingsRow
            key={row.key}
            name={row.name}
            description={`${row.identity ?? row.workspaces[0]?.dir ?? ""}${view?.onlyWithFile === true && row.workspaces.length === 1 && row.workspaces[0]?.lacksFile === true ? " · no .jaira/: left out by the filter" : ""}`}
            control={<Switch on={!row.hidden} label={`Show ${row.name}`} onChange={(on) => void actions.hideProject(row.key, !on)} />}
          >
            {row.workspaces.length > 1 ? (
              <View gap={8} paddingTop={10} paddingLeft={14}>
                {row.workspaces.map((space) => (
                  <View key={space.key} flexDirection="row" alignItems="center" gap={10}>
                    <Switch on={!space.hidden} label={`Show ${space.dir}`} disabled={row.hidden} onChange={(on) => void actions.hideProject(space.key, !on)} />
                    <Txt spec={{ voice: "data", scale: 0.84, color: space.hidden || row.hidden ? "dim" : "text" }}>{space.dir}</Txt>
                    {view?.onlyWithFile === true && space.lacksFile ? <Txt spec={{ voice: "app", scale: 0.84, color: "dim" }}>no .jaira/</Txt> : null}
                  </View>
                ))}
              </View>
            ) : null}
          </SettingsRow>
        ))}
      </SettingsSection>
    </View>
  );
}
