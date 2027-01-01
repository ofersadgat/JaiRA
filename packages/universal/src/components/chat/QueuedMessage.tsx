import type { JSX } from "react";
import { View } from "@tamagui/core";
import type { MachineFace } from "@jaira/ui/environmentModel";
import type { StartNow as StartNowOffer } from "@jaira/ui/placementSummary";
import { secondsOf } from "@jaira/ui/workSummary";
import { useNow } from "@jaira/ui/workSummaryContext";
import { tip } from "@mist-weaver-framework/ui";
import { Press, Txt, lengthToken } from "@mist-weaver-framework/ui";
import { useTokens } from "@mist-weaver-framework/ui";
import { Icon } from "../panel/Icon";
import { RailRoom } from "../panel/MessageRail";
import { RAIL_AIR, RAIL_HEIGHT } from "../panel/noteContext";
import { StartNow } from "./StartNow";

/**
 * The message that opens a conversation, while it has not been sent: the conversation is being placed,
 * or waits for a workspace with room (decision 0013 §5, ruled 2026-10-02). Drawn as the bubble it will
 * be, under the summary of what is being done to place it (`PlacementSummary.tsx`). How it looks:
 *
 *   the message        at the end, at most 78%, 2 above and below; its room for a rail (`RailRoom`) while none is drawn
 *   being placed       its bubble at .7, its edge dashed (--accent 24% into --line), as a message
 *                      waiting for the allowance is
 *   waiting            the bubble --warn 8% into --panel, 1px dashed --warn 50% into --line
 *   the pill           under it, at the end, 6 above: row, gap 4, padding 1 8, round, --warn 13% into
 *                      --panel; a clock 11 and "waiting for workspaces · 2 min 14 s" app 11/12.5 --warn,
 *                      tabular ("queued · …" for a reply); then, where it could be started in anyway, its
 *                      "Start in …" (`StartNow`, as the summary's phase draws it — 2026-12-03), padding
 *                      right 0
 *   the rail           2 above, at least 22 tall, at the end: "Edit" and "Delete", padding 4, app
 *                      11/12.5 on 1, --dim (hovered --text on --fill-ghost-hover); "Send now" before them
 *                      where the reply being written can take the message; "Sending…" (--faint, not
 *                      pressable) while it is on its way, and in its place, when the reply could not
 *                      take it after all, "the reply ended first — this goes next" (--dim); then
 *                      "Interrupt" on the message that goes next, while anything it waits for runs
 *
 * The same bubble is a message QUEUED for a program's next `input()` (decision 0033 §9, `about: "reply"`):
 * sent while a reply was being written, waiting for it to end — or, with "Send now", joined to it.
 *
 * And a message the conversation DID NOT TAKE (`about: "unsent"`, `ChatThreadView.unsent`): its call
 * failed with nothing said back, whatever the failure was. The same bubble in --bad where a waiting one
 * is --warn; the pill an alert 11 and "not sent" (its title the failure, which the line over the box
 * says in full); the rail "Send again" (`onSendNow`), "Edit" and "Delete" (2026-12-18, the person: "if
 * a message wasnt sent (for whatever reason) it should essentially share the queued ui which allows me
 * to resend the message manually").
 */
export function QueuedMessage({ message, since, waiting, onEdit, onDelete, onSendNow, onInterrupt, sendingNow, about = "opening", why, at, startNow }: { message: string; /** When placing began. */ since: number; /** Nothing had room: it waits. Otherwise it is being placed now. */ waiting: boolean; onEdit?: (() => void) | undefined; onDelete?: (() => void) | undefined; /** Join the reply being written — offered only where it can take the message. */ onSendNow?: (() => void) | undefined; /** Stop what is running, so this goes now — offered on the message that goes next. */ onInterrupt?: (() => void) | undefined; /** A Send now on its way, or one the reply could not take. */ sendingNow?: "sending" | "waits" | undefined; /** What it waits for: the conversation to start, or the reply being written to end — or, `unsent`, nothing: it was not taken, and is sent again by hand. */ about?: "opening" | "reply" | "unsent"; /** Why it was not taken, for `unsent`. */ why?: string | undefined; /** The moment it is drawn as of, for a still picture; absent, now. */ at?: number; /** While it waits for workspaces: start it now anyway (`startNowOf`). */ startNow?: { offer: StartNowOffer; onStart: (project: string) => void; faces?: Readonly<Record<string, MachineFace>> | undefined } | undefined }): JSX.Element {
  const t = useTokens();
  const unsent = about === "unsent";
  const ticking = useNow(waiting && !unsent && at === undefined);
  const now = at ?? ticking;
  /** The ink of what holds it: a failure for one not taken, a wait otherwise. */
  const tone = unsent ? "bad" : "warn";
  const act = (label: string, title: string, onPress: () => void): JSX.Element => (
    <Press onPress={onPress} title={title} padding={4} borderRadius={lengthToken(t, "control-radius-sm", 6)} box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}>
      {({ hovered }) => (
        <Txt spec={{ voice: "app", scale: 11 / 12.5, color: hovered ? "text" : "dim", lineHeight: 1 }} numberOfLines={1}>
          {label}
        </Txt>
      )}
    </Press>
  );
  return (
    <View testID={unsent ? "unsent-message" : "queued-message"} alignSelf="flex-end" alignItems="flex-end" maxWidth="78%" minWidth={0} marginTop={RAIL_AIR} marginBottom={RAIL_AIR}>
      <View
        paddingVertical={8}
        paddingHorizontal={13}
        borderTopLeftRadius={16}
        borderTopRightRadius={16}
        borderBottomLeftRadius={16}
        borderBottomRightRadius={5}
        borderWidth={1}
        borderStyle="dashed"
        borderColor={(waiting ? t.mix(t.v(tone), 50, t.v("line")) : t.mix(t.v("accent"), 24, t.v("line"))) as never}
        backgroundColor={(waiting ? t.mix(t.v(tone), 8, t.v("panel")) : t.mix(t.v("accent"), 13, t.v("panel"))) as never}
        {...(waiting ? {} : { opacity: 0.7 })}
      >
        <Txt spec={{ voice: "app", scale: 13 / 12.5, lineHeight: 1.6, color: "text" }} whiteSpace="pre-wrap">
          {message}
        </Txt>
      </View>
      {waiting ? (
        <>
          <View flexDirection="row" alignItems="center" gap={4} marginTop={6} paddingVertical={startNow !== undefined ? 0 : 1} paddingLeft={8} paddingRight={startNow !== undefined ? 0 : 8} borderRadius={999} overflow="hidden" backgroundColor={t.mix(t.v(tone), 13, t.v("panel")) as never} {...(tip(unsent && why !== undefined ? why : undefined) as object)}>
            <Icon name={unsent ? "alert" : "clock"} size={11} color={String(t.v(tone))} />
            <Txt spec={{ voice: "app", scale: 11 / 12.5, color: tone, tabular: true }} numberOfLines={1}>
              {unsent ? "not sent" : `${about === "opening" ? "waiting for workspaces" : "queued"} · ${secondsOf(Math.max(0, now - since))}`}
            </Txt>
            {startNow !== undefined ? <StartNow variant="pill" offer={startNow.offer} onStart={startNow.onStart} faces={startNow.faces} /> : null}
          </View>
          {onEdit !== undefined || onDelete !== undefined || onSendNow !== undefined || onInterrupt !== undefined || sendingNow !== undefined ? (
            <View flexDirection="row" alignItems="center" gap={2} marginTop={RAIL_AIR} minHeight={RAIL_HEIGHT} paddingHorizontal={1}>
              {sendingNow === "sending" ? (
                <View padding={4}>
                  <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "faint", lineHeight: 1 }} numberOfLines={1}>
                    Sending…
                  </Txt>
                </View>
              ) : sendingNow === "waits" && onSendNow === undefined ? (
                <View padding={4} {...(tip("The reply ended before it could take this message, so it is sent as the next message instead") as object)}>
                  <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim", lineHeight: 1 }} numberOfLines={1}>
                    the reply ended first — this goes next
                  </Txt>
                </View>
              ) : onSendNow !== undefined ? (
                unsent ? act("Send again", "Send this message again, as it is", onSendNow) : act("Send now", "Send this into the reply being written now, rather than after it", onSendNow)
              ) : null}
              {onInterrupt !== undefined && sendingNow !== "sending" ? act("Interrupt", "Stop what is running now, and send this", onInterrupt) : null}
              {onEdit !== undefined ? act("Edit", unsent ? "Put this message in the box to change it, and send it from there" : about === "reply" ? "Take this message back to change it — it has not been sent" : "Take this message back to change it — the conversation has not started", onEdit) : null}
              {onDelete !== undefined ? act("Delete", unsent ? "Delete this message from the conversation — it was not answered" : about === "reply" ? "Delete this message — it will not be sent" : "Delete this message — the conversation has not started, and will not", onDelete) : null}
            </View>
          ) : null}
        </>
      ) : (
        <RailRoom />
      )}
    </View>
  );
}
