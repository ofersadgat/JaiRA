import type { JSX } from "react";
import { toolDisplayOf } from "@jaira/shared/browser";
import type { ApprovalAnswerExtras, ApprovalSurfaceProps } from "@jaira/ui/approvalSurfaceTypes";
import {
  JAIRA_APPROVAL_WORDS,
  answerMenu,
  answerWordsOf,
  approvalAnswerOf,
  bottomOf,
  choiceOfAnswer,
  continueAnswerOf,
  continueMenu,
  lineSegments,
  menuInWords,
  panelInWords,
  partRows,
  reasonLines,
  reasonOf,
  rowAnswerOf,
  rowPanel,
  type Reach,
  type RowAnswer,
  type RowReach,
} from "@jaira/ui/approvalModel";
import { ApprovalSurface as Surface, type RowAnswering } from "@mist-weaver-framework/ui";

export { FunctionBy } from "@mist-weaver-framework/ui";

/**
 * A command awaiting approval, as the requests its line is made of — the framework's surface
 * (`@mist-weaver-framework/ui`, `approval/ApprovalSurface.tsx`: the line in its parts' colours, a row
 * per part, why it asks, and one Allow and one Deny, each a split button whose caret asks what the
 * answer covers and how far it reaches), handed what `approvalModel.ts` works out of the pending
 * request, in JaiRA's words: its session is the run.
 */
export function ApprovalSurface({ pending, error, onDecide, initialMenu, initialRow, heading = true, reasons: saysWhy = true }: ApprovalSurfaceProps & {
  /** Its heading; not under a work summary's row, which says it already. */
  heading?: boolean;
  /** Its reasons; not under a check's row that said why already ("Auto is unsure · …", option B). */
  reasons?: boolean;
}): JSX.Element {
  const approval = pending.parts;
  const drawn = approval !== undefined && approval.parts.length > 0 && pending.command !== undefined;
  // A function's question is answered for this call alone: no reach to choose, no row answered on its own.
  const byCall = pending.asker !== undefined;
  const byRow: RowAnswering<RowAnswer, Reach, RowReach> | undefined = byCall
    ? undefined
    : {
        panel: (index, choice) => panelInWords(rowPanel(pending, index, choice)),
        answer: (index, choice, decision) => rowAnswerOf(pending, index, choice, decision),
        choiceOf: (answer) => choiceOfAnswer(pending, answer),
        wordsOf: (index, answer) => answerWordsOf(pending, index, answer),
        decisionOf: (answer) => answer.decision,
        bottom: (answers) => bottomOf(pending, answers),
        continueMenu: (answers, chosen) => {
          const menu = continueMenu(pending, answers, chosen);
          return menu !== undefined ? menuInWords(menu) : undefined;
        },
        // Continue: every row as answered by hand, the rest at this reach.
        onContinue: (answers, reach, chosen) => {
          const { decision, scope, answers: sent } = continueAnswerOf(pending, answers, reach, chosen);
          onDecide(decision, scope, { answers: sent });
        },
        // Cancel: refuse the call, and keep nothing anybody chose.
        onCancel: () => onDecide("deny", "once"),
      };
  return (
    <Surface<Reach, RowAnswer, RowReach>
      words={JAIRA_APPROVAL_WORDS}
      heading={heading}
      title={toolDisplayOf(pending.tool).title}
      titleTip={pending.tool}
      {...(pending.asker !== undefined ? { asker: pending.asker } : {})}
      {...(drawn ? { segments: lineSegments(approval.line, approval.parts, approval.variables), rows: partRows(approval) } : { body: pending.command ?? JSON.stringify(pending.input, null, 2) })}
      reasons={saysWhy ? reasonLines(pending).map(reasonOf) : []}
      menu={(decision, chosen) => menuInWords(answerMenu(pending, decision, chosen))}
      caret={!byCall}
      onAnswer={(decision, reach, chosen) => {
        const { scope, remember, addTo } = approvalAnswerOf(pending, reach, chosen);
        const extras: ApprovalAnswerExtras | undefined =
          remember !== undefined || addTo !== undefined ? { ...(remember !== undefined ? { remember } : {}), ...(addTo !== undefined ? { addTo } : {}) } : undefined;
        onDecide(decision, scope, extras);
      }}
      {...(byRow !== undefined ? { byRow } : {})}
      {...(error !== undefined ? { error } : {})}
      {...(initialMenu !== undefined ? { initialMenu } : {})}
      {...(initialRow !== undefined ? { initialRow } : {})}
    />
  );
}
