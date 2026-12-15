import type { ComponentType, JSX } from "react";
import { DEFAULT_PERMISSION_LOOK, PermissionLookContext, type PermissionLook, type PermissionTextBoxProps } from "@mist-weaver-framework/settings-ui";
import { PATHS } from "@jaira/ui/iconPaths";
import { FUNCTION_ICON, MODE_META, UNAVAILABLE_META, addPlaceLabel, placeGlyphOf, placeWordsOf, setIconGlyph } from "@jaira/ui/permissionSetWords";
import type { PlaceKind } from "@jaira/shared/browser";
import type { Schema } from "@jaira/ui/schemaForm/types";
import { Icon, type IconName } from "../../panel/Icon";
import { SchemaForm } from "../../form/SchemaForm";

/**
 * JaiRA's look for the framework's permission rows (`@mist-weaver-framework/settings-ui`'s
 * `PermissionLook`): its icon set, its modes' words (`permissionSetWords.ts`), its schema form as the
 * text box, and its places' glyphs and words. Every row `rows.tsx` re-exports is wrapped in it
 * ({@link withJairaLook}), so a row draws JaiRA's wherever it is used.
 */

/** One string asked through the schema form, as the rows' typed lines and function names were. */
function SchemaTextBox({ label, hint, value, onChange }: PermissionTextBoxProps): JSX.Element {
  const schema: Schema = { type: "object", properties: { text: { type: "string", title: label, minLength: 1, ...(hint !== undefined ? { description: hint } : {}) } }, required: ["text"] };
  return <SchemaForm schema={schema} value={{ text: value }} onChange={(next) => onChange(String((next as { text?: unknown } | undefined)?.text ?? ""))} ctx={{ path: "", hidePaths: true }} />;
}

export const JAIRA_PERMISSION_LOOK: PermissionLook = {
  ...DEFAULT_PERMISSION_LOOK,
  // A set's icon (`ask`, `smart`, a path name) reads through `setIconGlyph`; a name the icon set has, as itself.
  glyph: (name, size, color) => <Icon name={Object.hasOwn(PATHS, name) ? (name as IconName) : setIconGlyph(name)} size={size} color={color} box={{ flexShrink: 0 }} />,
  modes: {
    ask: { glyph: MODE_META.ask.icon, label: MODE_META.ask.label, hint: MODE_META.ask.hint },
    allow: { glyph: MODE_META.allow.icon, label: MODE_META.allow.label, hint: MODE_META.allow.hint },
    deny: { glyph: MODE_META.deny.icon, label: MODE_META.deny.label, hint: MODE_META.deny.hint },
  },
  unavailable: { glyph: UNAVAILABLE_META.icon, label: UNAVAILABLE_META.label, hint: UNAVAILABLE_META.hint },
  functionGlyph: FUNCTION_ICON,
  functionFormNote: "It is handed the call and answers allow or deny; to ask you, it calls approve_tool_call.",
  TextBox: (props) => <SchemaTextBox {...props} />,
  placeGlyph: (kind, place) => placeGlyphOf(kind as PlaceKind, place),
  placeWords: (kind, place) => placeWordsOf(kind as PlaceKind, place),
  addPlaceLabel: (kind) => addPlaceLabel(kind as PlaceKind),
  appImplementation: { label: "JaiRA", hint: "our implementation, through the artifact map" },
};

/** A framework row, drawn in JaiRA's look wherever it is used. */
export function withJairaLook<P extends object>(Row: ComponentType<P>): (props: P) => JSX.Element {
  return function JairaRow(props: P): JSX.Element {
    return (
      <PermissionLookContext.Provider value={JAIRA_PERMISSION_LOOK}>
        <Row {...props} />
      </PermissionLookContext.Provider>
    );
  };
}
