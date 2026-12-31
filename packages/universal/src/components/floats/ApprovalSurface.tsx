import { useMemo, useState, type JSX } from "react";
import type { PlaceKind } from "@jaira/shared/browser";
import type { ApprovalSurfaceProps } from "@jaira/ui/approvalSurfaceTypes";
import { approvalAnswerOf, approvalCard, freshChoices, setRow, type CardChoices, type Keep } from "@jaira/ui/approvalModel";
import { PermissionCard } from "@mist-weaver-framework/ui";
import { Icon, type IconName } from "../panel/Icon";
import { DescribeCommand } from "./DescribeCommand";

export { FunctionBy } from "@mist-weaver-framework/ui";

/**
 * A call awaiting approval, as the permissions it needs and where (decision 0007 §4, 2026-12-30) — the
 * framework's card (`@mist-weaver-framework/ui`, `approval/PermissionCard.tsx`) handed what
 * `approvalModel.ts` works out of the pending request and of what was chosen on it so far, which is all
 * this keeps. Nothing is sent until a button at the foot is pressed.
 */
export function ApprovalSurface(props: SurfaceProps): JSX.Element {
  // A call judged again while it waits — its command described, another call's answer covering part of it
  // — is asked about in other rows: what was chosen on the old ones is not about these.
  const asked = useMemo(() => JSON.stringify(props.pending.parts ?? null), [props.pending.parts]);
  return <Surface key={asked} {...props} />;
}

type SurfaceProps = ApprovalSurfaceProps & {
  /** Its heading; not under a work summary's row, which says it already. */
  heading?: boolean;
  /** Its reasons; not under a check's row that said why already ("Auto is unsure · …", option B). */
  reasons?: boolean;
};

function Surface({ pending, error, onDecide, initialMenu, heading = true, reasons = true }: SurfaceProps): JSX.Element {
  const [describing, setDescribing] = useState<number | null>(null);
  const uses = describing !== null ? pending.parts?.parts[describing]?.uses : undefined;
  const [choices, setChoices] = useState<CardChoices>(() => freshChoices(pending));
  const card = approvalCard(pending, choices);
  return (
    <>
    <PermissionCard
      card={card}
      heading={heading}
      titleTip={pending.tool}
      reasons={reasons}
      renderIcon={(name, size, color) => <Icon name={name as IconName} size={size} color={color} />}
      onChoose={(part, slot, key) => setChoices(setRow(choices, part, slot === "what" ? { permission: key } : { places: { ...choices.rows[part]?.places, [slot as PlaceKind]: key } }))}
      onMode={(part, key) => setChoices(setRow(choices, part, { mode: choices.rows[part]?.mode === key ? undefined : key }))}
      onKeep={(part, key) => setChoices(setRow(choices, part, { keep: key === "" ? undefined : (key as Keep) }))}
      onLength={(which, key) => setChoices({ ...choices, [which === "main" ? "allow" : "deny"]: key as Keep })}
      onPress={(which) => {
        const { decision, scope, extras } = approvalAnswerOf(pending, choices, which === "main" ? "allow" : card.other.tone === "plain" ? "cancel" : "deny");
        onDecide(decision, scope, extras);
      }}
      onAbout={setDescribing}
      {...(error !== undefined ? { error } : {})}
      {...(initialMenu !== undefined ? { initialMenu: initialMenu === "allow" ? "main" : initialMenu === "deny" ? "other" : initialMenu } : {})}
    />
    {uses !== undefined ? <DescribeCommand pending={pending} uses={uses} onClose={() => setDescribing(null)} /> : null}
    </>
  );
}
