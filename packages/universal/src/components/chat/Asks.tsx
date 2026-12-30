import type { JSX } from "react";
import type { ChatSurface } from "@jaira/ui/chatSurface";
import type { PendingInteraction } from "@jaira/shared/browser";
import { GateSurface } from "../panel/Gate";
import { ApprovalSurface } from "../floats/ApprovalSurface";
import { QuestionSurface } from "../floats/QuestionSurface";
import { InlineHost } from "../panel/RunTranscript";
import { AskSpot } from "./askSpot";

/**
 * What an agent is blocked on, drawn where its reply is arriving, under what it said before asking: a
 * gate, the command it waits to run, the question it asked. Each keyed on its request. The thread's own
 * (`ChatThread`), and each model's in its column where several are asked (`Answers`).
 */
export function Asks({
  surface,
  gate,
  approval,
  question,
}: {
  surface: Pick<ChatSurface, "onGate" | "onApproval" | "onQuestion">;
  gate: PendingInteraction | undefined;
  approval: ChatSurface["approval"];
  question: ChatSurface["question"];
}): JSX.Element | null {
  const { onGate, onApproval, onQuestion } = surface;
  if ((gate === undefined || onGate === undefined) && (approval === undefined || onApproval === undefined) && (question === undefined || onQuestion === undefined)) return null;
  return (
    <>
      {gate !== undefined && onGate !== undefined ? (
        <InlineHost>
          <AskSpot key={gate.requestId} id={gate.requestId}>
            <GateSurface pending={gate} onSubmit={(value) => onGate(gate.requestId, value)} plain />
          </AskSpot>
        </InlineHost>
      ) : null}
      {approval !== undefined && onApproval !== undefined ? (
        <InlineHost>
          <AskSpot key={approval.requestId} id={approval.requestId}>
            <ApprovalSurface pending={approval} onDecide={(decision, scope, extras) => onApproval(approval.requestId, decision, scope, extras)} />
          </AskSpot>
        </InlineHost>
      ) : null}
      {question !== undefined && onQuestion !== undefined ? (
        <InlineHost>
          <AskSpot key={question.requestId} id={question.requestId}>
            <QuestionSurface pending={question} onSubmit={(answers) => onQuestion(question.requestId, answers)} />
          </AskSpot>
        </InlineHost>
      ) : null}
    </>
  );
}
