import type { JSX, ReactNode } from "react";
import type { LeadPart } from "@jaira/ui/settingsSections";
import { SettingsLayerRulesContext, SettingsPage as SharedSettingsPage, SettingsPartsContext, type SettingsParts } from "@mist-weaver-framework/settings-ui";
import { usePhone } from "../../app/phone";
import { JAIRA_LAYER_RULES } from "./layers";
import { dropPart, partsMoved, placePart } from "./parts";

/**
 * The shape every Settings page is built from is the framework's (`settings-ui`'s `SettingsPage`,
 * `SettingsSection`, `SettingsGroup`, `SettingsRow`): what is here is JaiRA's page around it — a phone's
 * head, the sidebar's accordion (`parts.ts`) and JaiRA's reading of its layers (`settingsRows.ts`).
 * Its other names are the framework's, for the pages that still import them from here.
 */
export { InfoIcon, InheritButton, ResetButton, SettingsGroup, SettingsRow, SettingsSection, chOf, useDrawnRow } from "@mist-weaver-framework/settings-ui";

/** The sidebar's accordion, as the framework's sections tell it what is on the page. */
const PARTS: SettingsParts = { place: placePart, drop: dropPart, moved: partsMoved };

/** A Settings page: its title, whose settings these are, and its sections. */
export function SettingsPage(props: { title: string; lead?: readonly LeadPart[] | undefined; under?: ReactNode; aside?: ReactNode; onlyStated?: boolean; children: ReactNode }): JSX.Element {
  // A phone's page is too narrow for the head's aside beside the title: it goes under it, and may wrap.
  const phone = usePhone();
  return (
    <SettingsPartsContext.Provider value={PARTS}>
      <SettingsLayerRulesContext.Provider value={JAIRA_LAYER_RULES}>
        <SharedSettingsPage {...props} phone={phone} />
      </SettingsLayerRulesContext.Provider>
    </SettingsPartsContext.Provider>
  );
}
