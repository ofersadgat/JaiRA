import { useEffect, useState, type JSX, type ReactNode } from "react";
import { Pressable, TextInput } from "react-native";
import { Text, View, isWeb } from "@tamagui/core";
import { Pulse } from "@mist-weaver-framework/ui";
import { MachineIcon } from "../components/MachineIcon";
import { faceOf, useTokens } from "@mist-weaver-framework/ui";
import { nearbySearchWords, nearbyStepWords, phoneTailnetWords, sentence, tailnetChoiceWords, tailnetSearchWords, type NearbyAttempt, type NearbyChoice, type NearbySearch, type NearbyStep, type TailnetSearch } from "./connectWords";

export { GONE_FROM_TAILNET, elapsedWords, nearbySearchWords, nearbyStepWords, phoneTailnetWords, tailnetChoiceWords, tailnetSearchWords, unreachedWords, type NearbyAttempt, type NearbyChoice, type NearbySearch, type NearbyStep, type TailnetChoice, type TailnetSearch } from "./connectWords";

/** The phone's tailnet and its JaiRA machines (decision 0022 §6), with what can be done there. */
export interface TailnetPanel extends TailnetSearch {
  /** Open the phone's Tailscale sign-in page. */
  signIn?: () => void;
  /** Ask the tailnet's devices again. */
  onLook: () => void;
  /** Pair with a machine: with no code when it allows auto pair, else it is asked to show one. */
  onPair: (key: string) => void;
  /** The code the machine shows. */
  onCode: (key: string, code: string) => void;
  /** Stop: the machine stops showing its code. */
  onCancel: (key: string) => void;
}

/**
 * Where a phone or a browser says which machine it is a window onto (decisions 0015, and 0013 as
 * amended 2026-09-30 and 2026-10-04). Pairing happens once; after it the device keeps the machine's
 * token and this screen is only passed through — "Connecting to desk" — unless the machine cannot be
 * reached, where it says why and offers to forget it.
 *
 * A phone lists the machines on its Wi-Fi that are showing a pairing code (Settings → Machines → Pair a
 * machine): the person picks one and types its code, which pairs the phone and lets it onto the
 * machine's tailnet — a Tailscale page opens on the machine to approve it. While it looks, it says so
 * and moves, says for how long, what this phone's address is and what it has found, and can be told to
 * look again in any state. Pairing with one says each address it tries and what came of it. The address
 * and code form stays one tap away — a tailnet address, or the local address the machine shows when
 * the network hides it from the list — and is all a browser has (a page cannot look at the network).
 *
 * A phone with Tailscale built in also lists the JaiRA machines on its tailnet, above the Wi-Fi search
 * (decision 0022, amended 2026-12-04): each with Pair — with no code where the machine allows auto pair
 * and is the phone's Tailscale account, else by the code it then shows, typed in its row.
 *
 * The same screen on both: it draws and asks, and its host (`packages/client/src/Remote.tsx`) looks,
 * pairs, keeps and connects.
 */

export interface ConnectProps {
  /** The machine this device is already paired with, while it is being connected to. */
  saved?: { label: string; address: string; /** What else is going on: the phone's Tailscale, when it carries the connection. */ detail?: string };
  /** What the fields start with: the page's own origin in a browser, a link's address and code. */
  initial?: { address?: string; code?: string };
  /** Why pairing or connecting has not worked, in the machine's or the bridge's words. */
  problem?: string | null;
  /** Pairing now. */
  busy?: boolean;
  onPair: (address: string, code: string) => void;
  /** Stop waiting and try the saved machine now. */
  onRetry?: () => void;
  /** Forget the saved machine: its token goes, and the form comes back. */
  onForget?: () => void;
  /** The machines nearby, on a device that can look (a phone). */
  nearby?: NearbySearch;
  /** Look again, from scratch, whatever state the search is in. */
  onSearchAgain?: () => void;
  /** Pair with a machine found nearby, by the code it shows. */
  onPairNearby?: (key: string, code: string) => void;
  /** Pairing with a machine nearby, while it happens: the step, and each address tried. */
  pairing?: { label: string; step: NearbyStep; attempts?: NearbyAttempt[]; /** The phone's Tailscale, while it joins. */ detail?: string };
  /** The phone's Tailscale wants signing in again (its key expired): the page, opened here. */
  signIn?: () => void;
  /**
   * The machines this phone is already paired with (decision 0015, amended 2026-10-04: a phone reaches
   * every one), each with what it is doing and a way to forget it — over the way to pair another.
   */
  paired?: readonly PairedMachine[] | undefined;
  /**
   * What this phone keeps of its machines (decision 0018 §7): its mirror's size, against a limit the
   * person sets — or none, a permanent store — and a way to drop the conversations it holds.
   */
  kept?: KeptOnDevice | undefined;
  /** Drawn in a page (Settings → Machines' This phone), not as a screen of its own. */
  embedded?: boolean | undefined;
  /**
   * The phone's own Tailscale, while any of its machines is reached through it: what it is doing
   * (`tailnetWords`), its sign-in when it asks for one again (its key expired, or it was signed out), and
   * its sign-out while it is on the tailnet — asked first: the machines reached through it stop answering.
   */
  phoneTailnet?: { detail?: string; signIn?: () => void; signOut?: () => void } | undefined;
  /** The JaiRA machines on the phone's tailnet, each with Pair (decision 0022 §6). */
  tailnet?: TailnetPanel | undefined;
}

/** A phone's mirror, as its Connect screen says it. */
export interface KeptOnDevice {
  bytes: number;
  limit: number | null;
  onLimit: (limit: number | null) => void;
  onClear: () => void;
}

/** The limits offered for a phone's mirror; `null` is none. */
export const KEPT_LIMITS: readonly (number | null)[] = [50 * 2 ** 20, 200 * 2 ** 20, 2 ** 30, null];

/** A size in words: "12.3 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 2 ** 20) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 2 ** 30) return `${(bytes / 2 ** 20).toFixed(bytes < 10 * 2 ** 20 ? 1 : 0)} MB`;
  const gb = bytes / 2 ** 30;
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
}

/** One machine a phone is paired with, as its Connect screen lists it. */
export interface PairedMachine {
  key: string;
  label: string;
  address: string;
  state: "connected" | "connecting" | "waiting" | "mismatch";
  reason?: string | undefined;
  onForget: () => void;
}

/**
 * At most `n` lines, the last cut with an ellipsis. Natively React Native's `numberOfLines`; on web the
 * CSS for it, since Tamagui 3's own `Text` takes `numberOfLines` there and draws every line (3.3.3).
 */
const linesOf = (n: number): Record<string, unknown> =>
  !isWeb
    ? { numberOfLines: n }
    : n === 1
      ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      : { overflow: "hidden", display: "-webkit-box", WebkitLineClamp: n, WebkitBoxOrient: "vertical" };

const markOf = (os: string): "windows" | "mac" | "linux" | undefined => (os === "windows" || os === "mac" || os === "linux" ? os : undefined);

/** The time, once a second, while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

export function Connect({ saved, initial, problem, busy, onPair, onRetry, onForget, nearby, onSearchAgain, onPairNearby, pairing, signIn, paired, kept, embedded, phoneTailnet, tailnet }: ConnectProps): JSX.Element {
  const t = useTokens();
  const [address, setAddress] = useState(initial?.address ?? "");
  const [code, setCode] = useState(initial?.code ?? "");
  // A phone starts at the machines nearby; a link with an address, or a browser, at the form.
  const [byAddress, setByAddress] = useState(nearby === undefined || (initial?.address ?? "") !== "");
  const [picked, setPicked] = useState<NearbyChoice | undefined>(undefined);
  /** What is typed for each tailnet machine showing a code. */
  const [tailnetCodes, setTailnetCodes] = useState<Record<string, string>>({});
  /** Sign out of the phone's Tailscale pressed once: asked before it is done. */
  const [signingOut, setSigningOut] = useState(false);
  const canSignOut = phoneTailnet?.signOut !== undefined;
  useEffect(() => {
    if (!canSignOut) setSigningOut(false);
  }, [canSignOut]);
  const now = useNow(nearby !== undefined && !byAddress && picked === undefined);
  // After the size and the weight beside it: a face cut for native says its own weight.
  const app = (size: number, weight = 400): object => ({ ...faceOf(t, "app", weight, size), color: t.v("text") });
  const field = {
    ...faceOf(t, "data", 400, 13),
    fontSize: 13,
    color: t.v("text") as string,
    borderWidth: 1,
    borderColor: t.v("line") as string,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: t.v("panel") as string,
  };
  const ready = address.trim() !== "" && code.trim() !== "" && busy !== true;
  /* Pressable, not Tamagui's onPress, which did not fire from a tap on Android. */
  const button = (label: string, onPress: () => void, kind: "primary" | "quiet", dim = false): JSX.Element => (
    <Pressable role="button" accessibilityLabel={label} onPress={onPress}>
      <View
        {...((isWeb ? { cursor: "pointer" } : {}) as object)}
        backgroundColor={(kind === "primary" ? t.v("fill-accent") : "transparent") as never}
        borderWidth={1}
        borderColor={(kind === "primary" ? t.v("fill-accent") : t.v("line")) as never}
        borderRadius={7}
        paddingVertical={7}
        alignItems="center"
        opacity={dim ? 0.6 : 1}
      >
        <Text fontSize={13} fontWeight="600" {...app(13, 600)} color={(kind === "primary" ? t.v("on-accent") : t.v("text")) as never}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
  const words = (text: string, color: "text" | "dim" | "bad" = "dim"): JSX.Element => (
    <Text fontSize={13} {...app(13)} color={t.v(color) as never}>
      {text}
    </Text>
  );
  const data = (text: string, color: "text" | "dim" | "bad" = "dim"): JSX.Element => (
    <Text {...(faceOf(t, "data", 400, 12) as object)} fontSize={12} color={t.v(color) as never}>
      {text}
    </Text>
  );
  const trouble = problem ? words(sentence(problem), "bad") : null;
  const heading = (text: string): JSX.Element => (
    <Text fontSize={15} fontWeight="600" {...app(15, 600)}>
      {text}
    </Text>
  );
  // The phone's own machines, each with what it is doing: over the way to pair another.
  const others = paired !== undefined && paired.length > 0;
  const mine = others ? (
    <View gap={6} marginBottom={10}>
      {/* In Settings → Machines, its section's title says it. */}
      {embedded === true ? null : heading("This phone's machines")}
      {paired.map((m) => (
        <View key={m.key} flexDirection="row" alignItems="center" gap={10} borderWidth={1} borderColor={t.v("line") as never} borderRadius={7} paddingHorizontal={10} paddingVertical={8} backgroundColor={t.v("panel") as never}>
          <View width={8} height={8} borderRadius={4} backgroundColor={t.v(m.state === "connected" ? "ok" : m.state === "connecting" ? "accent" : "warn") as never} />
          <View flex={1} gap={2} minWidth={0}>
            <Text fontSize={14} fontWeight="600" {...app(14, 600)} {...(linesOf(1) as object)}>
              {m.label}
            </Text>
            <Text {...(faceOf(t, "data", 400, 11) as object)} fontSize={11} color={t.v("dim") as never} {...(linesOf(1) as object)}>
              {m.address}
            </Text>
            <Text fontSize={12} {...app(12)} color={t.v(m.state === "connected" ? "dim" : m.state === "connecting" ? "dim" : "bad") as never} {...(linesOf(2) as object)}>
              {m.state === "connected" ? "Connected" : m.state === "connecting" ? "Connecting…" : sentence(m.reason ?? "not answering")}
            </Text>
          </View>
          <Pressable role="button" accessibilityLabel={`Forget ${m.label}`} onPress={m.onForget}>
            <Text fontSize={13} {...app(13)} color={t.v("dim") as never} paddingHorizontal={6} paddingVertical={6}>
              Forget
            </Text>
          </Pressable>
        </View>
      ))}
      {phoneTailnet !== undefined ? (
        <View gap={6} marginTop={6}>
          {heading("Tailscale on this phone")}
          {phoneTailnet.detail !== undefined ? words(phoneTailnetWords(phoneTailnet.detail), /failed/i.test(phoneTailnet.detail) ? "bad" : "dim") : null}
          {phoneTailnet.signIn !== undefined ? (
            <>
              {words("Its sign-in has to be approved again before this phone reaches its machines through the tailnet.", "bad")}
              {button("Sign in to Tailscale", phoneTailnet.signIn, "primary")}
            </>
          ) : null}
          {phoneTailnet.signOut !== undefined ? (
            signingOut ? (
              <>
                {words("Sign out of Tailscale on this phone? The machines it reaches through the tailnet stop answering until it signs in again — here, or by pairing again with a code.", "text")}
                {button(
                  "Sign out",
                  () => {
                    setSigningOut(false);
                    phoneTailnet.signOut?.();
                  },
                  "primary",
                )}
                {button("Cancel", () => setSigningOut(false), "quiet")}
              </>
            ) : (
              button("Sign out of Tailscale", () => setSigningOut(true), "quiet")
            )
          ) : null}
        </View>
      ) : null}
      {kept !== undefined ? (
        <View gap={6} marginTop={6}>
          {heading("Kept on this phone")}
          {words(
            kept.limit === null
              ? `${sizeWords(kept.bytes)} of what its machines showed, read here when none answers — with no limit, nothing is dropped.`
              : `${sizeWords(kept.bytes)} of ${sizeWords(kept.limit)}: what its machines showed, read here when none answers. Past the limit, what was read longest ago goes.`,
          )}
          <View flexDirection="row" flexWrap="wrap" gap={6}>
            {KEPT_LIMITS.map((limit) => {
              const on = limit === kept.limit;
              const label = limit === null ? "No limit" : sizeWords(limit);
              return (
                <Pressable key={label} role="button" accessibilityLabel={`Keep ${limit === null ? "with no limit" : `up to ${label}`}`} accessibilityState={{ selected: on }} onPress={() => kept.onLimit(limit)}>
                  <View borderWidth={1} borderColor={(on ? t.v("fill-accent") : t.v("line")) as never} backgroundColor={(on ? t.v("fill-accent") : "transparent") as never} borderRadius={14} paddingHorizontal={10} paddingVertical={5}>
                    <Text fontSize={12} fontWeight="600" {...app(12, 600)} color={(on ? t.v("on-accent") : t.v("text")) as never}>
                      {label}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          {button("Clear what is kept", kept.onClear, "quiet")}
        </View>
      ) : null}
    </View>
  ) : null;
  // The JaiRA machines on the phone's tailnet, each with Pair — and the code, typed here, for one that shows it.
  const onTailnet =
    tailnet !== undefined ? (
      <View gap={6} marginBottom={6}>
        {heading("On your tailnet")}
        {(() => {
          const said = tailnetSearchWords(tailnet);
          return (
            <>
              <View flexDirection="row" alignItems="center" gap={8}>
                {said.looking ? <Pulse /> : null}
                <View flex={1}>{words(said.headline, said.trouble ? "bad" : tailnet.machines.length > 0 ? "text" : "dim")}</View>
              </View>
              {tailnet.machines.map((m) => {
                const line = tailnetChoiceWords(m);
                const typed = tailnetCodes[m.key] ?? "";
                return (
                  <View key={m.key} gap={6} borderWidth={1} borderColor={t.v("line") as never} borderRadius={7} paddingHorizontal={10} paddingVertical={8} backgroundColor={t.v("panel") as never}>
                    <View flexDirection="row" alignItems="center" gap={10}>
                      <MachineIcon face={{ shape: m.form === "laptop" || m.form === "server" ? m.form : "desktop", ...(m.os !== undefined && markOf(m.os) !== undefined ? { mark: markOf(m.os)! } : {}), dot: "on" }} size={20} />
                      <View flex={1} gap={2} minWidth={0}>
                        <Text fontSize={14} fontWeight="600" {...app(14, 600)} {...(linesOf(1) as object)}>
                          {m.label}
                        </Text>
                        <Text {...(faceOf(t, "data", 400, 11) as object)} fontSize={11} color={t.v("dim") as never} {...(linesOf(1) as object)}>
                          {m.dnsName}
                        </Text>
                        <Text fontSize={12} {...app(12)} color={t.v(line.tone === "ok" ? "ok" : line.tone === "bad" ? "bad" : "dim") as never} {...(linesOf(3) as object)}>
                          {line.text}
                        </Text>
                      </View>
                      {!m.paired && m.askedUntil === undefined ? (
                        <Pressable role="button" accessibilityLabel={`Pair with ${m.label}`} onPress={() => (m.pairing === true ? undefined : tailnet.onPair(m.key))}>
                          <View
                            {...((isWeb ? { cursor: "pointer" } : {}) as object)}
                            backgroundColor={t.v("fill-accent") as never}
                            borderRadius={7}
                            paddingHorizontal={12}
                            paddingVertical={6}
                            opacity={m.pairing === true ? 0.6 : 1}
                          >
                            <Text fontSize={13} fontWeight="600" {...app(13, 600)} color={t.v("on-accent") as never}>
                              {m.pairing === true ? "Pairing…" : "Pair"}
                            </Text>
                          </View>
                        </Pressable>
                      ) : null}
                    </View>
                    {m.askedUntil !== undefined ? (
                      <>
                        <TextInput
                          value={typed}
                          onChangeText={(text) => setTailnetCodes((was) => ({ ...was, [m.key]: text }))}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          autoFocus
                          accessibilityLabel={`Code ${m.label} shows`}
                          placeholder="AMBER · RIVER · 7K2P"
                          style={field}
                          editable={m.pairing !== true}
                        />
                        {button(m.pairing === true ? "Pairing…" : "Pair", () => (typed.trim() !== "" && m.pairing !== true ? tailnet.onCode(m.key, typed.trim()) : undefined), "primary", typed.trim() === "" || m.pairing === true)}
                        {m.pairing === true ? null : button("Cancel", () => tailnet.onCancel(m.key), "quiet")}
                      </>
                    ) : null}
                  </View>
                );
              })}
              {said.hint !== undefined ? words(said.hint) : null}
              {tailnet.signIn !== undefined ? button("Sign in to Tailscale", tailnet.signIn, "primary") : null}
              {tailnet.state === "looked" || tailnet.state === "failed" || tailnet.state === "old" ? button("Look again", tailnet.onLook, "quiet") : null}
            </>
          );
        })()}
      </View>
    ) : null;
  const where = (machine: NearbyChoice): string | undefined =>
    machine.addresses !== undefined && machine.addresses.length > 0 ? `${machine.addresses.join(" · ")}${machine.port !== undefined ? ` · port ${machine.port}` : ""}` : undefined;

  if (saved !== undefined) {
    return (
      <Frame t={t} embedded={embedded === true}>
        {heading(`Connecting to ${saved.label}`)}
        <Text {...(faceOf(t, "data", 400, 13) as object)} fontSize={13} color={t.v("dim") as never}>
          {saved.address}
        </Text>
        {saved.detail !== undefined ? words(saved.detail, /failed/.test(saved.detail) ? "bad" : "dim") : null}
        {trouble}
        {signIn !== undefined ? button("Sign in to Tailscale", signIn, "primary") : null}
        {onRetry !== undefined ? button("Try again", onRetry, signIn !== undefined ? "quiet" : "primary") : null}
        {onForget !== undefined ? button("Forget this machine", onForget, "quiet") : null}
      </Frame>
    );
  }

  if (!byAddress && nearby !== undefined) {
    // A machine picked: its code, and while pairing, each step and address tried.
    if (picked !== undefined) {
      const pairingThis = pairing !== undefined && pairing.label === picked.label;
      const canPair = code.trim() !== "" && !pairingThis;
      const place = where(picked);
      return (
        <Frame t={t} embedded={embedded === true}>
          <View flexDirection="row" alignItems="center" gap={8}>
            <MachineIcon face={{ shape: "desktop", ...(markOf(picked.os) !== undefined ? { mark: markOf(picked.os)! } : {}) }} size={20} ground="bg" />
            {heading(picked.label)}
          </View>
          {place !== undefined ? data(place) : null}
          {words(`Type the code ${picked.label} shows under Pair a machine.`)}
          <TextInput value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoFocus accessibilityLabel="Code" placeholder="AMBER · RIVER · 7K2P" style={field} editable={!pairingThis} />
          {button(pairingThis ? "Pairing…" : "Pair", () => (canPair ? onPairNearby?.(picked.key, code.trim()) : undefined), "primary", !canPair)}
          {pairingThis ? (
            <View gap={4}>
              <View flexDirection="row" alignItems="center" gap={8}>
                {pairing.step !== "approve" ? <Pulse /> : null}
                {words(nearbyStepWords(picked.label, pairing.step), pairing.step === "approve" ? "text" : "dim")}
              </View>
              {(pairing.attempts ?? []).map((a) => (
                <View key={a.address}>{data(`${a.address}  ${a.state === "trying" ? "reaching…" : a.state === "answered" ? "answered" : `no: ${a.reason ?? "no answer"}`}`, a.state === "failed" ? "bad" : "dim")}</View>
              ))}
              {pairing.detail !== undefined ? data(pairing.detail, /failed/.test(pairing.detail) ? "bad" : "dim") : null}
            </View>
          ) : null}
          {trouble}
          {pairingThis ? null : button("Another machine", () => setPicked(undefined), "quiet")}
        </Frame>
      );
    }
    const search = nearbySearchWords(nearby, now);
    return (
      <Frame t={t} embedded={embedded === true}>
        {mine}
        {onTailnet}
        {heading(tailnet !== undefined ? "On this Wi-Fi" : others ? "Pair another machine" : "Connect to a JaiRA machine")}
        <View flexDirection="row" alignItems="center" gap={8}>
          {search.looking ? <Pulse /> : null}
          <View flex={1}>{words(search.headline, search.trouble ? "bad" : "dim")}</View>
        </View>
        {nearby.phone.length > 0 ? data(`This phone: ${nearby.phone.join(" · ")}`) : null}
        {nearby.machines.length > 0 ? words(`Found ${nearby.machines.length === 1 ? "one machine" : `${nearby.machines.length} machines`} showing a code:`, "text") : null}
        {nearby.machines.map((machine) => {
          const place = where(machine);
          return (
            <Pressable key={machine.key} role="button" accessibilityLabel={`Pair with ${machine.label}`} onPress={() => setPicked(machine)}>
              <View
                {...((isWeb ? { cursor: "pointer" } : {}) as object)}
                flexDirection="row"
                alignItems="center"
                gap={10}
                borderWidth={1}
                borderColor={t.v("line") as never}
                borderRadius={7}
                paddingHorizontal={10}
                paddingVertical={9}
                backgroundColor={t.v("panel") as never}
              >
                <MachineIcon face={{ shape: "desktop", ...(markOf(machine.os) !== undefined ? { mark: markOf(machine.os)! } : {}) }} size={20} />
                <View flex={1} gap={2}>
                  <Text fontSize={14} fontWeight="600" {...app(14, 600)} {...(linesOf(1) as object)}>
                    {machine.label}
                  </Text>
                  {place !== undefined ? (
                    <Text {...(faceOf(t, "data", 400, 11) as object)} fontSize={11} color={t.v("dim") as never} {...(linesOf(1) as object)}>
                      {place}
                    </Text>
                  ) : null}
                </View>
                <Text fontSize={15} {...app(15)} color={t.v("dim") as never}>
                  ›
                </Text>
              </View>
            </Pressable>
          );
        })}
        {search.hint !== undefined ? words(search.hint) : null}
        {trouble}
        {onSearchAgain !== undefined ? button("Search again", onSearchAgain, "quiet") : null}
        {button("Enter an address instead", () => setByAddress(true), "quiet")}
      </Frame>
    );
  }

  return (
    <Frame t={t} embedded={embedded === true}>
      {mine}
      {heading(others ? "Pair another machine" : "Connect to a JaiRA machine")}
      {words(
        nearby !== undefined
          ? "On that machine, Settings → Machines → Pair a machine shows a code that works once, its tailnet address, and the local address to type when this phone cannot list it."
          : "On that machine, Settings → Machines → Pair a machine shows its address and a code that works once.",
      )}
      <TextInput value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Address" placeholder={nearby !== undefined ? "192.168.1.32 or desk.tail4c2e.ts.net" : "desk.tail4c2e.ts.net"} style={field} />
      <TextInput value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} accessibilityLabel="Code" placeholder="AMBER · RIVER · 7K2P" style={field} />
      {button(busy === true ? "Pairing…" : "Pair", () => (ready ? onPair(address.trim(), code.trim()) : undefined), "primary", !ready)}
      {busy === true && pairing !== undefined ? (
        <View gap={4}>
          <View flexDirection="row" alignItems="center" gap={8}>
            {pairing.step !== "approve" ? <Pulse /> : null}
            {words(nearbyStepWords(pairing.label, pairing.step), pairing.step === "approve" ? "text" : "dim")}
          </View>
          {(pairing.attempts ?? []).map((a) => (
            <View key={a.address}>{data(`${a.address}  ${a.state === "trying" ? "reaching…" : a.state === "answered" ? "answered" : `no: ${a.reason ?? "no answer"}`}`, a.state === "failed" ? "bad" : "dim")}</View>
          ))}
        </View>
      ) : null}
      {trouble}
      {nearby !== undefined ? button("Machines on this Wi-Fi", () => setByAddress(false), "quiet") : null}
    </Frame>
  );
}

function Frame({ t, embedded, children }: { t: ReturnType<typeof useTokens>; embedded: boolean; children: ReactNode }): JSX.Element {
  // In a page (Settings → Machines on a phone): the page's column, not a screen of its own.
  if (embedded) return <View gap={10} maxWidth={420}>{children}</View>;
  return (
    <View flex={1} backgroundColor={t.v("bg") as never} alignItems="center" justifyContent="center" padding={16}>
      <View width="100%" maxWidth={420} gap={10}>
        {children}
      </View>
    </View>
  );
}
