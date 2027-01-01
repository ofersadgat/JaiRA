/**
 * Which models a conversation's messages were asked of, as its record says it (`TaskMeta.asked`, decision
 * 0040) — the bookkeeping `AppService` does as a message is sent and as one answer is chosen, with nothing
 * running in it.
 */
import type { AskedModel, TaskMeta } from "@jaira/shared";

/** `asked`, with the copies `tasks` asked no message from `at` on. One never asked anything is left out. */
export function askedUntil(asked: readonly AskedModel[], tasks: readonly string[], at: number): AskedModel[] {
  return asked.flatMap((one) => {
    if (one.until !== undefined || !tasks.includes(one.task)) return [one];
    return one.from >= at ? [] : [{ ...one, until: at }];
  });
}

/**
 * What the CHOSEN copy's record says once it is the conversation: the models that answered beside it,
 * among them the conversation it was a copy of.
 *
 * The chosen copy begins where it was added (`from`), sharing everything before that with the
 * conversation, so what was asked of others up to there is as true of it. The conversation itself answered
 * beside it from there to now.
 */
export function askedOfChosen(lead: Pick<TaskMeta, "id" | "asked" | "chatSettings">, chosen: string, at: number): AskedModel[] {
  const asked = lead.asked ?? [];
  const own = asked.find((one) => one.task === chosen);
  if (own === undefined) return [];
  const { model, reasoning } = lead.chatSettings ?? {};
  const former: AskedModel = { id: "own", task: lead.id, from: own.from, until: at, ...(model !== undefined ? { model } : {}), ...(reasoning !== undefined ? { reasoning } : {}) };
  const others = askedUntil(asked, asked.map((one) => one.task), at).filter((one) => one.task !== chosen);
  // Earliest first, and the conversation's own answers ahead of those that joined with them.
  return [...others.filter((one) => one.from < own.from), former, ...others.filter((one) => one.from >= own.from)];
}
