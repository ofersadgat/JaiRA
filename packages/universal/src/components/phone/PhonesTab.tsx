import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { ScrollView } from "react-native";
import { View } from "@tamagui/core";
import type { MachinePhones, PhoneButton, PhoneView } from "@jaira/shared/browser";
import { actOnPhone, listPhones, phoneAddress, phoneError, phoneSub, showIn, shownIn, streamUrl, watchPhone, type ShownPhone } from "@jaira/ui/phoneStore";
import { Press, Txt, edge, useTokens } from "@mist-weaver-framework/ui";
import { Island } from "../../islands/Island";
import { Icon, type IconName } from "../panel/Icon";

/**
 * The side panel's Phones tab (decision 0039): the phones and emulators this machine and the paired ones
 * hold, and one of them shown and controlled in place. How it looks:
 *
 *   the list         a caption per machine (data 10.5/12, uppercase, --dim) once there are two; a row per
 *                    phone, 44 tall, radius 8, padding 0 10: the phone, its name (app 13 600) over what it
 *                    is (app 11.5 --dim), and Start for an emulator that is not running
 *   shown            the head: back, the name, Look only, Stop (an emulator); the screen, as tall as the
 *                    panel leaves it; the phone's own buttons under it; its address, for an agent
 */
const EVERY_MS = 3_000;

export function PhonesTab({ taskId }: { taskId: string }): JSX.Element {
  const [at, setAt] = useState<ShownPhone | undefined>(() => shownIn(taskId));
  const [machines, setMachines] = useState<MachinePhones[] | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const read = useCallback(() => {
    void listPhones().then(
      (list) => {
        setMachines(list);
        setSaid(undefined);
      },
      (error: unknown) => setSaid(phoneError(error)),
    );
  }, []);
  useEffect(() => {
    read();
    const timer = setInterval(read, EVERY_MS);
    return () => clearInterval(timer);
  }, [read]);
  const show = (next: ShownPhone | undefined): void => {
    showIn(taskId, next);
    setAt(next);
  };
  const machine = machines?.find((each) => each.machine === at?.machine);
  if (at !== undefined) return <ShownPhoneView key={`${at.machine ?? ""}/${at.phone}`} at={at} machine={machine} phone={machine?.phones.find((each) => each.name === at.phone)} onBack={() => show(undefined)} />;
  const act = (phone: ShownPhone): void => void actOnPhone(phone, "start").then(read, (error: unknown) => setSaid(phoneError(error)));
  return (
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ flexDirection: "column", gap: 10, padding: 12 }}>
      {said !== undefined ? <Note words={said} warn /> : null}
      {machines === undefined ? (said === undefined ? <Note words="Looking for phones…" /> : null) : machines.map((each) => <MachineRows key={each.machine ?? ""} machine={each} named={machines.length > 1} onShow={show} onStart={act} />)}
      <Txt spec={{ voice: "app", scale: 11 / 12.5, color: "dim" }} marginTop={4}>
        Press a phone to see it here and use it. To list one, connect it by USB with USB debugging on, or make an emulator in Android Studio. An agent can use it too, where its permissions let it.
      </Txt>
    </ScrollView>
  );
}

function Note({ words, warn = false }: { words: string; warn?: boolean }): JSX.Element {
  return (
    <Txt spec={{ voice: "app", scale: 12 / 12.5, color: warn ? "warn" : "dim" }} {...(warn ? ({ role: "alert" } as object) : {})}>
      {words}
    </Txt>
  );
}

function MachineRows({ machine, named, onShow, onStart }: { machine: MachinePhones; named: boolean; onShow: (at: ShownPhone) => void; onStart: (at: ShownPhone) => void }): JSX.Element {
  const t = useTokens();
  const on = (phone: PhoneView): ShownPhone => ({ ...(machine.machine !== undefined ? { machine: machine.machine } : {}), phone: phone.name });
  return (
    <View flexDirection="column" gap={4} minWidth={0}>
      {named ? (
        <Txt spec={{ voice: "data", scale: 10.5 / 12, ls: 0.06, upper: true, color: "dim" }}>{machine.machine === undefined ? `${machine.label} · this machine` : machine.label}</Txt>
      ) : null}
      {machine.phones.length === 0 ? <Note words={machine.why ?? "No phone is connected, and no emulator has been made."} /> : null}
      {machine.phones.map((phone) => {
        const ready = phone.state === "ready";
        const words = (
          <>
            <Icon name="phone" size={18} color={t.v(ready ? "text" : "dim") as string} />
            <View flexDirection="column" flex={1} minWidth={0}>
              <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600, color: ready ? "text" : "dim" }} numberOfLines={1}>
                {phone.title}
              </Txt>
              <Txt spec={{ voice: "app", scale: 11.5 / 12.5, color: "dim" }} numberOfLines={2}>
                {phoneSub(phone)}
              </Txt>
            </View>
          </>
        );
        return (
          <View key={phone.name} flexDirection="row" alignItems="center" gap={8} minWidth={0}>
            {ready ? (
              <Press onPress={() => onShow(on(phone))} label={`Show ${phone.title}`} flex={1} minWidth={0} minHeight={44} flexDirection="row" alignItems="center" gap={10} paddingHorizontal={10} borderRadius={8} box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : t.v("panel-2") })}>
                {words}
              </Press>
            ) : (
              <View flex={1} minWidth={0} minHeight={44} flexDirection="row" alignItems="center" gap={10} paddingHorizontal={10} borderRadius={8} {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }) as object)}>
                {words}
              </View>
            )}
            {phone.kind === "emulator" && phone.state === "off" ? <Words label={`Start ${phone.title}`} words="Start" onPress={() => onStart(on(phone))} /> : null}
          </View>
        );
      })}
    </View>
  );
}

/** A small button of words. */
function Words({ words, label, onPress, on = false }: { words: string; label: string; onPress: () => void; on?: boolean }): JSX.Element {
  const t = useTokens();
  return (
    <Press onPress={onPress} label={label} height={26} paddingHorizontal={9} borderRadius={7} justifyContent="center" flexShrink={0} {...({ "aria-pressed": on } as object)} {...(edge(t, { top: 1, right: 1, bottom: 1, left: 1 }, on ? "accent" : undefined) as object)} box={({ hovered }) => ({ backgroundColor: on ? t.v("panel-2") : hovered ? t.v("fill-ghost-hover") : t.v("panel") })}>
      <Txt spec={{ voice: "app", scale: 12 / 12.5, weight: on ? 600 : 400, color: on ? "accent" : "text" }}>{words}</Txt>
    </Press>
  );
}

const BUTTONS: ReadonlyArray<{ act: PhoneButton; icon: IconName; label: string }> = [
  { act: "back", icon: "back", label: "Back" },
  { act: "home", icon: "home", label: "Home" },
  { act: "recents", icon: "recents", label: "Recent apps" },
  { act: "power", icon: "power", label: "Power: the screen on or off" },
];

function ShownPhoneView({ at, machine, phone, onBack }: { at: ShownPhone; machine: MachinePhones | undefined; phone: PhoneView | undefined; onBack: () => void }): JSX.Element {
  const t = useTokens();
  const [look, setLook] = useState(false);
  const [stream, setStream] = useState<{ url: string; look: boolean } | undefined>(undefined);
  const [state, setState] = useState<{ live: boolean; why?: string }>({ live: false });
  const [height, setHeight] = useState(0);
  const asked = useRef(0);
  const title = phone?.title ?? at.phone;
  const open = useCallback(
    (only: boolean): void => {
      const mine = ++asked.current;
      setStream(undefined);
      setState({ live: false });
      watchPhone(at, only).then(
        (got) => mine === asked.current && setStream({ url: streamUrl(got), look: only }),
        (error: unknown) => mine === asked.current && setState({ live: false, why: phoneError(error) }),
      );
    },
    [at],
  );
  useEffect(() => {
    open(look);
    return () => void (asked.current += 1);
  }, [open, look]);
  const act = (what: PhoneButton | "stop"): void => void actOnPhone(at, what).catch((error: unknown) => setState((was) => ({ ...was, why: phoneError(error) })));
  const stopped = stream !== undefined && !state.live && state.why !== undefined;
  return (
    <View flexDirection="column" flex={1} minHeight={0} minWidth={0} gap={8} padding={12}>
      <View flexDirection="row" alignItems="center" gap={8} minWidth={0}>
        <Press onPress={onBack} label="Back to the phones" width={26} height={26} borderRadius={7} alignItems="center" justifyContent="center" box={({ hovered }) => ({ backgroundColor: hovered ? t.v("fill-ghost-hover") : "transparent" })}>
          <Icon name="back" size={15} color={t.v("dim") as string} />
        </Press>
        <Txt spec={{ voice: "app", scale: 13 / 12.5, weight: 600, color: "text" }} flex={1} minWidth={0} numberOfLines={1}>
          {title}
        </Txt>
        <Words words="Look only" label="Look only: nothing pressed here reaches the phone" on={look} onPress={() => setLook(!look)} />
        {phone?.kind === "emulator" ? (
          <Words
            words="Stop"
            label={`Stop ${title}`}
            onPress={() => {
              act("stop");
              onBack();
            }}
          />
        ) : null}
      </View>
      {state.why !== undefined ? (
        <View flexDirection="row" alignItems="center" gap={8}>
          <View flex={1} minWidth={0}>
            <Note words={state.why} warn />
          </View>
          {stopped || stream === undefined ? <Words words="Try again" label="Show the phone again" onPress={() => open(look)} /> : null}
        </View>
      ) : !state.live ? (
        <Note words={`Connecting to ${title}…`} />
      ) : null}
      <View flex={1} minHeight={0} minWidth={0} onLayout={(e) => setHeight(Math.floor(e.nativeEvent.layout.height))}>
        {stream !== undefined && !stopped && height > 0 ? <Island key={stream.url} component="phone" height={height} props={{ url: stream.url, title, height, look: stream.look }} onEvent={(name, value) => name === "state" && setState(value as { live: boolean; why?: string })} /> : null}
      </View>
      <View flexDirection="row" alignItems="center" justifyContent="center" gap={18}>
        {BUTTONS.map(({ act: what, icon, label }) => (
          <Press key={what} onPress={() => act(what)} label={label} disabled={look} width={40} height={32} borderRadius={8} alignItems="center" justifyContent="center" box={({ hovered }) => ({ backgroundColor: hovered && !look ? t.v("fill-ghost-hover") : "transparent", opacity: look ? 0.4 : 1 })}>
            <Icon name={icon} size={17} color={t.v("text") as string} />
          </Press>
        ))}
      </View>
      <Txt spec={{ voice: "data", scale: 11 / 12, color: "dim" }} textAlign="center" selectable numberOfLines={1}>
        {phoneAddress(machine, at.phone)}
      </Txt>
    </View>
  );
}
