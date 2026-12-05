import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { AppState, Linking, Platform } from "react-native";
import { engineUrlOf, hostOfUrl, typedLanMachine, type LanAnnouncement } from "@jaira/shared/browser";
import { Connect, GONE_FROM_TAILNET, PhoneConnectContext, connectionLost, connectionRestored, phoneMachines, remoteStatus, type ConnectProps, type NearbyAttempt, type NearbyStep, type TailnetPanel } from "@jaira/universal";
import { setBridge } from "@jaira/ui/store";
import { deviceIdFrom } from "@jaira/ui/windowAddress";
import { CLIENT_VERSION } from "../bridges/clientVersion";
import { DEVICE_KIND, deviceLabel } from "../bridges/deviceInfo";
import { engineBridge, pairDevice, type EngineBridge } from "../bridges/engineBridge";
import { pairNearby } from "../bridges/lanPair";
import { NEARBY_SUPPORTED, browseNearby, localAddresses, randomBytes, tailnet, type NearbyState, type TailnetState } from "../bridges/nearby";
import { addPairing, deviceId, forgetPairing, loadPairing, savePairing, type SavedPairing } from "../bridges/savedPairing";
import { phoneMirror, useFleetLinks } from "./fleetLinks";
import { tailnetEngineUrl, tailnetHostname, tailnetJoin, tailnetWords } from "../bridges/tailnetJoin";
import { cancelAsk, goneFromTailnet, lookAtTailnet, pairByCode, pairPressed, phoneWellKnown, type PhoneSide, type TailnetLook } from "../bridges/tailnetMachines";

/** How often the phone asks its tailnet's devices again while Settings → Machines shows its machines. */
const TAILNET_LOOK_MS = 30_000;

/** This phone's system, as a machine's list names it. */
const PHONE_OS: "ios" | "android" | undefined = Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : undefined;

/**
 * A window that is not Electron's — a phone, a browser tab — standing on a machine's engine (decisions
 * 0015, and 0013 as amended 2026-09-30). It pairs once, by the one-time code the machine shows; keeps
 * the token the machine issued (the phone's keystore, a browser's `localStorage`); and from then on
 * connects by itself at every launch, and again whenever the connection drops. Until it is connected
 * it draws the universal `Connect` screen; connected, its children — with the bridge installed in the
 * store, so nothing below knows what carries a request.
 *
 * In Electron none of this happens: the window has its preload's bridge, and the children draw at once.
 *
 * A machine that refuses the token (the device was forgotten there) forgets the token here too and
 * brings the form back, saying so. One that speaks another protocol keeps the pairing and says which
 * side to update.
 *
 * A phone also lists the machines on its Wi-Fi that are showing a code, and pairs with one by its code
 * alone (amended 2026-10-04, `bridges/lanPair.ts`); it then joins that machine's tailnet with Tailscale
 * built into the app, and from then on connects through it (`bridges/tailnetJoin.ts`) wherever it is.
 * On its tailnet it also finds JaiRA machines by itself, and pairs with one from the list, and it answers
 * there as a JaiRA phone so the machines list it (decision 0022, amended 2026-12-04;
 * `bridges/tailnetMachines.ts`).
 *
 * `shell` (the phone app, decision 0015 amended 2026-10-04): the shell is NOT held back until a machine
 * answers, and the phone keeps every machine it pairs with. The shell is drawn at once on the fleet
 * bridge (`fleetLinks.ts`, `fleetBridge.ts`), whose requests wait until a machine answers, so it stands
 * empty — no projects — while the line under its title bar says why (`remoteStatus`). Its projects are
 * those of every machine it reaches. The phone's machines, and the way to pair another, are a section of
 * Settings → Machines (`PhoneConnectContext`, the `Connect` panel drawn in the page), which the line and
 * the drawer's row (`phoneMachines`) open.
 */

/** An address and a one-time code that came with the page's URL or the app's link — what a QR code carries. */
export interface PairLink {
  address: string;
  code: string;
}

/** `?address=…&code=…` (either alone fills its field). Parsed by hand: React Native's URLSearchParams implements little of the standard. */
export function linkOf(url: string | null | undefined): Partial<PairLink> & { query: Record<string, string> } {
  const query: Record<string, string> = {};
  for (const pair of ((url ?? "").split("#")[0]!.split("?")[1] ?? "").split("&")) {
    if (pair === "") continue;
    const at = pair.indexOf("=");
    try {
      query[decodeURIComponent(at < 0 ? pair : pair.slice(0, at))] = at < 0 ? "" : decodeURIComponent(pair.slice(at + 1).replace(/\+/g, " "));
    } catch {
      // A pair that does not decode is not one of ours.
    }
  }
  return { ...(query["address"] !== undefined ? { address: query["address"] } : {}), ...(query["code"] !== undefined ? { code: query["code"] } : {}), query };
}

/** The link a browser's page was opened with. */
export function pageLink(): Partial<PairLink> {
  if (typeof location === "undefined" || typeof location.search !== "string" || location.search === "") return {};
  const { query: _query, ...link } = linkOf(location.href);
  return link;
}

/**
 * Take a spent code OUT of a browser's address bar: it works once, and a reload, a bookmark or a
 * shared link must not carry it. Done once the pairing is made, not as the page loads — One's router
 * is still settling the URL then, and puts back what it read.
 */
function dropPageCode(): void {
  if (typeof location === "undefined" || typeof location.search !== "string" || typeof history === "undefined") return;
  const { query } = linkOf(location.href);
  if (query["code"] === undefined) return;
  try {
    const rest = Object.entries(query).filter(([key]) => key !== "code" && key !== "address");
    const search = rest.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
    history.replaceState(history.state, "", `${location.pathname}${search === "" ? "" : `?${search}`}${location.hash}`);
  } catch {
    // No history to rewrite (a preview without one): the code stays, and a reload falls back to the saved pairing.
  }
}

/** In a browser served by a machine's engine, the machine is the page's own origin. */
function pageAddress(): string | undefined {
  if (typeof location === "undefined" || typeof location.protocol !== "string") return undefined;
  return location.protocol === "http:" || location.protocol === "https:" ? location.origin : undefined;
}

type Phase = "loading" | "ask" | "connecting" | "connected";

export function Remote({ link, frame, shell = false, children }: { link?: Partial<PairLink>; frame?: (screen: JSX.Element) => JSX.Element; shell?: boolean; children: ReactNode }): JSX.Element | null {
  const electron = typeof window !== "undefined" && window.jaira !== undefined;
  const ungated = shell && !electron;
  // Every machine the phone is paired with (`shell`), and the one bridge over them — installed before the
  // shell first draws.
  const fleet = useFleetLinks(ungated);
  useState(() => {
    // This device is the one it pairs as — kept in the keystore on a phone, which has no localStorage —
    // for what the window keeps of its own (where it stood, its layout).
    // A desktop window is its machine (`device:self`): every JaiRA on it, one device.
    if (!electron) deviceIdFrom(deviceId());
    else deviceIdFrom(window.jaira!.invoke("device:self", undefined) as Promise<string>);
    if (ungated) setBridge(fleet.bridge, { sources: fleet.sources, ...(phoneMirror !== undefined ? { mirror: phoneMirror } : {}) });
    return true;
  });
  /** What the phone keeps of its machines, as its Connect screen says it. */
  const [kept, setKept] = useState(() => phoneMirror?.usage());
  useEffect(() => {
    if (!ungated || phoneMirror === undefined) return undefined;
    const mirror = phoneMirror;
    setKept(mirror.usage());
    return mirror.onChange(() => setKept(mirror.usage()));
  }, [ungated]);
  /** The link (address and code) a pairing was already started for (`shell`). */
  const linkPaired = useRef<string | null>(null);
  /** How many of Settings → Machines' This phone sections are on screen (`shell`): it looks for machines only then. */
  const [shownCount, setShownCount] = useState(0);
  const shown = useCallback((on: boolean): void => setShownCount((n) => Math.max(0, n + (on ? 1 : -1))), []);
  const [phase, setPhase] = useState<Phase>(electron ? "connected" : "loading");
  const [saved, setSaved] = useState<SavedPairing | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bridge = useRef<EngineBridge | undefined>(undefined);
  /** Which attempt is the current one: a slower, older one must not overwrite it. */
  const turn = useRef(0);
  /** Which connection is the current one, while its URL is worked out (the tailnet's proxy). */
  const connecting = useRef(0);
  const [nearby, setNearby] = useState<NearbyState & { since: number; phone: string[] }>(() => ({ machines: [], state: "starting", since: Date.now(), phone: [] }));
  /** Bumped to look again from scratch: Search again, or the app back in front. */
  const [search, setSearch] = useState(0);
  const [nearbyPairing, setNearbyPairing] = useState<{ label: string; step: NearbyStep; attempts: NearbyAttempt[] } | undefined>(undefined);
  /** The phone's Tailscale asks to be signed in again (its key expired, or it was signed out). */
  const [signInUrl, setSignInUrl] = useState<string | undefined>(undefined);
  /** What the phone's Tailscale is doing, said on the screen while it matters. */
  const [tailnetLine, setTailnetLine] = useState<string | undefined>(undefined);
  /** The phone's Tailscale is on the tailnet: it can be signed out. */
  const [tailnetRunning, setTailnetRunning] = useState(false);
  /** The phone's own Tailscale, heard while the app can look at its tailnet (decision 0022 §6). */
  const [node, setNode] = useState<TailnetState | undefined>(undefined);
  /** The last look at the tailnet's devices, and why the one after it failed. */
  const [look, setLook] = useState<TailnetLook | undefined>(undefined);
  const [lookProblem, setLookProblem] = useState<string | undefined>(undefined);
  const [looking, setLooking] = useState(false);
  /** Bumped to look again now: Look again, or a pairing made. */
  const [lookAgain, setLookAgain] = useState(0);
  /** Pairing with a machine on the tailnet, by its device: under way, its code shown until, or why not. */
  const [tailnetPairs, setTailnetPairs] = useState<Record<string, { pairing?: boolean; askedUntil?: number; reason?: string }>>({});

  /** Connect the bridge to a pairing's engine at `url`: its own, or the tailnet proxy's to it. */
  const open = useCallback((pairing: SavedPairing, url: string): void => {
    const mine = engineBridge({ url, token: pairing.token, client: deviceLabel(), version: CLIENT_VERSION, ...(url !== pairing.url ? { where: hostOfUrl(pairing.url) } : {}) });
    bridge.current = mine;
    let installed = false;
    mine.onState((state) => {
      if (bridge.current !== mine) return;
      switch (state.state) {
        case "connected":
          if (!installed) setBridge(mine);
          installed = true;
          connectionRestored();
          setProblem(null);
          setPhase("connected");
          return;
        case "waiting":
          // Connected before: the shell says so across its top and stays up. Never yet: this screen does.
          if (installed) connectionLost(state.reason);
          else setProblem(state.reason);
          return;
        case "refused":
          // The token is dead: the machine forgot this device. Kept, it would be refused at every launch.
          void forgetPairing();
          bridge.current = undefined;
          connectionRestored();
          setSaved(undefined);
          setProblem(`${pairing.machine.label} no longer knows this device — it was forgotten there. Pair again with a new code`);
          setPhase("ask");
          return;
        case "mismatch":
          bridge.current = undefined;
          connectionRestored();
          setProblem(state.reason);
          setPhase("connecting");
          return;
        default:
          return;
      }
    });
  }, []);

  const connect = useCallback(
    (pairing: SavedPairing): void => {
      bridge.current?.close();
      bridge.current = undefined;
      const attempt = ++connecting.current;
      setSaved(pairing);
      setPhase("connecting");
      if (pairing.tailnet !== true) return open(pairing, pairing.url);
      // Through Tailscale built into the app: its loopback proxy to the engine.
      if (tailnet === undefined) {
        setProblem("this build of JaiRA has no Tailscale built in, which this pairing needs: forget this machine and pair by address");
        return;
      }
      tailnetEngineUrl(tailnet, tailnetHostname(deviceLabel()), pairing.address).then(
        (url) => {
          if (connecting.current === attempt) open(pairing, url);
        },
        (e: Error) => {
          if (connecting.current === attempt) setProblem(`Tailscale on this phone did not start: ${e.message}`);
        },
      );
    },
    [open],
  );

  /** A pairing made: connected to — alone, or (`shell`) among the phone's other machines. */
  const adopt = (pairing: SavedPairing): void => {
    if (!ungated) return connect(pairing);
    fleet.add(pairing);
  };

  /**
   * Pair with a machine on this Wi-Fi — one found in the list, or a local address typed — by the code it
   * shows, then join its tailnet. Says each step and each address it tries.
   */
  const pairLocally = useCallback(
    async (machine: LanAnnouncement, code: string): Promise<void> => {
      const mine = ++turn.current;
      setProblem(null);
      setBusy(true);
      let attempts: NearbyAttempt[] = [];
      let step: NearbyStep = "reaching";
      const show = (): void => {
        if (turn.current === mine) setNearbyPairing({ label: machine.label, step, attempts });
      };
      show();
      let kept: SavedPairing | undefined;
      try {
        await pairNearby({
          machine,
          code,
          device: { id: await deviceId(), label: deviceLabel(), kind: "phone" },
          random: randomBytes,
          ...(tailnet !== undefined ? { tailnet: tailnetJoin(tailnet, tailnetHostname(deviceLabel())) } : {}),
          // Kept as soon as it is issued: joining the tailnet can take minutes, and the token stands either way.
          onPaired: async (paired) => {
            kept = { address: paired.address, url: engineUrlOf(paired.address), token: paired.token, machine: { id: paired.machine.id, label: paired.machine.label }, ...(tailnet !== undefined ? { tailnet: true as const } : {}) };
            await (ungated ? addPairing(kept) : savePairing(kept));
          },
          onStep: (next) => {
            step = next;
            show();
          },
          onAttempt: (attempt) => {
            attempts = [...attempts.filter((a) => a.address !== attempt.address), attempt];
            show();
          },
        });
        if (turn.current !== mine) return;
        setNearbyPairing(undefined);
        adopt(kept!);
      } catch (e) {
        if (turn.current !== mine) return;
        // The attempts stay on screen beside the reason, to read what was tried.
        setNearbyPairing(undefined);
        // Paired, but not onto the tailnet: connecting carries on, offering the sign-in on the phone.
        if (kept !== undefined) adopt(kept);
        setProblem((e as Error).message + (attempts.length > 0 && kept === undefined ? ` (tried ${attempts.map((a) => `${a.address}: ${a.state === "failed" ? (a.reason ?? "no answer") : a.state}`).join("; ")})` : ""));
      } finally {
        if (turn.current === mine) setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connect, ungated, fleet.add],
  );

  const pairWithNearby = useCallback(
    (key: string, code: string): void => {
      const machine = nearby.machines.find((m) => m.key === key);
      if (machine === undefined) setProblem("that machine is no longer showing its code: show a new one there, then search again");
      else void pairLocally(machine, code);
    },
    [nearby, pairLocally],
  );

  const pair = useCallback(
    async (address: string, code: string, fallback?: SavedPairing): Promise<void> => {
      // A machine's local address, typed where the list cannot see it: paired over the local network.
      const local = NEARBY_SUPPORTED ? typedLanMachine(address) : undefined;
      if (local !== undefined) return pairLocally(local, code);
      const mine = ++turn.current;
      setBusy(true);
      setProblem(null);
      try {
        const paired = await pairDevice(address, code, { id: await deviceId(), label: deviceLabel(), kind: DEVICE_KIND });
        if (turn.current !== mine) return;
        const pairing: SavedPairing = { ...paired, address };
        if (!ungated) await savePairing(pairing);
        dropPageCode();
        adopt(pairing);
      } catch (e) {
        if (turn.current !== mine) return;
        // A link opened twice carries a spent code: the pairing it made the first time still stands.
        if (fallback !== undefined) adopt(fallback);
        else {
          setProblem((e as Error).message);
          setPhase((was) => (was === "connected" ? was : "ask"));
        }
      } finally {
        if (turn.current === mine) setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connect, pairLocally, ungated, fleet.add],
  );

  // At launch, and whenever a link arrives: a link with a code pairs (it is a person's deliberate act);
  // otherwise the machine remembered from last time is connected to; otherwise the form.
  // A code alone, on a page a machine's engine served, is a code for that machine.
  const code = link?.code;
  const address = link?.address ?? (code !== undefined ? pageAddress() : undefined);
  useEffect(() => {
    if (electron) return;
    // The phone's machines are `fleetLinks.ts`'s to reach; a link with a code pairs another — once: a
    // second try spends nothing but the code, and would set aside the first one's pairing as stale (a
    // development build runs every effect twice).
    if (ungated) {
      setPhase("ask");
      const key = `${address ?? ""}|${code ?? ""}`;
      if (address !== undefined && code !== undefined && code !== "" && linkPaired.current !== key) {
        linkPaired.current = key;
        void pair(address, code);
      }
      return;
    }
    let live = true;
    void loadPairing().then((kept) => {
      if (!live) return;
      if (address !== undefined && code !== undefined && code !== "") {
        let same = false;
        try {
          same = kept !== undefined && kept.url === engineUrlOf(address);
        } catch {
          // Not an address: pairing says so.
        }
        // The form, filled and saying "Pairing…", rather than nothing while the machine answers.
        setPhase((was) => (was === "loading" ? "ask" : was));
        void pair(address, code, same ? kept : undefined);
      } else if (kept !== undefined) {
        if (bridge.current === undefined) connect(kept);
      } else setPhase((was) => (was === "loading" ? "ask" : was));
    });
    return () => {
      live = false;
    };
  }, [electron, ungated, address, code, pair, connect]);

  // Back in front, or back on a network: no reason to sit out the rest of a wait.
  useEffect(() => {
    if (electron) return;
    const again = (): void => bridge.current?.retryNow();
    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") again();
    });
    const web = typeof window !== "undefined" && typeof window.addEventListener === "function";
    if (web) window.addEventListener("online", again);
    return () => {
      state.remove();
      if (web) window.removeEventListener("online", again);
    };
  }, [electron]);

  // The machines on this Wi-Fi showing a code, while the form is up — on a phone, while Settings →
  // Machines shows its machines.
  const formUp = !ungated || shownCount > 0;
  useEffect(() => {
    if (electron || !NEARBY_SUPPORTED || phase !== "ask" || !formUp) return;
    const since = Date.now();
    setNearby({ machines: [], state: "starting", since, phone: localAddresses() });
    return browseNearby((state) => setNearby({ ...state, since, phone: localAddresses() }));
  }, [electron, phase, search, formUp]);

  // Back in front: the system may have dropped the browse while the app was away, so it starts afresh.
  useEffect(() => {
    if (electron || !NEARBY_SUPPORTED) return;
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") setSearch((n) => n + 1);
    });
    return () => listener.remove();
  }, [electron]);

  // A pairing through the tailnet: the phone's Tailscale may ask to be signed in again. On a phone
  // (`shell`), any of its machines reached through the tailnet — Settings → Machines says what the
  // phone's Tailscale is doing, and offers its sign-in, whether or not a machine answers.
  const viaTailnet =
    saved?.tailnet === true || nearbyPairing?.step === "joining" || nearbyPairing?.step === "approve" || (ungated && fleet.links.some((l) => l.pairing.tailnet === true));
  useEffect(() => {
    if (!viaTailnet || tailnet === undefined) return;
    const hear = (state: TailnetState): void => {
      setSignInUrl(state.state === "needs-login" ? state.url : undefined);
      setTailnetLine(tailnetWords(state));
      setTailnetRunning(state.state === "running");
    };
    hear(tailnet.state());
    const off = tailnet.onState(hear);
    return () => {
      off();
      // No longer carried through the tailnet (its machines forgotten): nothing stale is said of it.
      setSignInUrl(undefined);
      setTailnetLine(undefined);
      setTailnetRunning(false);
    };
  }, [viaTailnet]);

  // The phone on its tailnet (decision 0022 §6): its Tailscale heard whenever the app has one, and said to
  // the machines as a JaiRA phone once it runs, so they list it as one.
  const phoneOnTailnet = ungated && tailnet !== undefined;
  useEffect(() => {
    if (!phoneOnTailnet || tailnet === undefined) return undefined;
    const node = tailnet;
    let announcedAt: string | undefined;
    const hear = (state: TailnetState): void => {
      setNode(state);
      if (state.state !== "running") {
        announcedAt = undefined;
        return;
      }
      if (announcedAt === state.dnsName) return;
      announcedAt = state.dnsName;
      void deviceId()
        .then((id) => node.announce(phoneWellKnown({ id, label: deviceLabel(), kind: "phone" }, CLIENT_VERSION, PHONE_OS)))
        .catch(() => undefined);
    };
    hear(node.state());
    return node.onState(hear);
  }, [phoneOnTailnet]);
  // While Settings → Machines shows the phone's machines: its Tailscale started (a phone never signed in
  // is offered the sign-in), and the tailnet's devices asked whether JaiRA runs there, now and every half minute.
  useEffect(() => {
    if (!phoneOnTailnet || !formUp || tailnet === undefined) return;
    tailnet.start(tailnetHostname(deviceLabel())).catch((e: Error) => setNode({ state: "error", message: e.message }));
  }, [phoneOnTailnet, formUp]);
  const nodeRunning = node?.state === "running";
  useEffect(() => {
    if (!phoneOnTailnet || !formUp || !nodeRunning || tailnet === undefined) return undefined;
    const node = tailnet;
    let live = true;
    const once = (): void => {
      setLooking(true);
      lookAtTailnet(node).then(
        (found) => {
          if (!live) return;
          setLook(found);
          setLookProblem(undefined);
          setLooking(false);
        },
        (e: Error) => {
          if (!live) return;
          setLookProblem(e.message);
          setLooking(false);
        },
      );
    };
    once();
    const timer = setInterval(once, TAILNET_LOOK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [phoneOnTailnet, formUp, nodeRunning, lookAgain]);

  /** What a pairing over the tailnet needs of this phone. */
  const phoneSide = async (): Promise<PhoneSide> => ({ tailnet: tailnet!, device: { id: await deviceId(), label: deviceLabel(), kind: "phone" }, ...(PHONE_OS !== undefined ? { os: PHONE_OS } : {}), random: randomBytes });
  const pairState = (key: string, next: { pairing?: boolean; askedUntil?: number; reason?: string } | undefined): void =>
    setTailnetPairs((was) => {
      const { [key]: _gone, ...rest } = was;
      return next === undefined ? rest : { ...rest, [key]: next };
    });
  const pairedOverTailnet = (key: string, pairing: SavedPairing): void => {
    pairState(key, undefined);
    fleet.add(pairing);
    setLookAgain((n) => n + 1);
  };
  const tailnetPanel = ((): TailnetPanel | undefined => {
    if (!phoneOnTailnet || tailnet === undefined) return undefined;
    const machineOf = (key: string) => look?.machines.find((m) => m.deviceId === key);
    const actions = {
      onLook: () => setLookAgain((n) => n + 1),
      onPair: (key: string) => {
        const machine = machineOf(key);
        if (machine === undefined || look === undefined) return;
        pairState(key, { pairing: true });
        void phoneSide()
          .then((phone) => pairPressed(phone, machine, look.self))
          .then(
            (done) => ("paired" in done ? pairedOverTailnet(key, done.paired) : pairState(key, { askedUntil: done.asked, ...(done.why !== undefined ? { reason: `no code needed, but ${done.why}` } : {}) })),
            (e: Error) => pairState(key, { reason: e.message }),
          );
      },
      onCode: (key: string, code: string) => {
        const machine = machineOf(key);
        if (machine === undefined) return;
        const was = tailnetPairs[key];
        pairState(key, { ...was, pairing: true });
        void phoneSide()
          .then((phone) => pairByCode(phone, machine, code))
          .then(
            (pairing) => pairedOverTailnet(key, pairing),
            (e: Error) => pairState(key, { ...(was?.askedUntil !== undefined ? { askedUntil: was.askedUntil } : {}), reason: e.message }),
          );
      },
      onCancel: (key: string) => {
        const machine = machineOf(key);
        pairState(key, undefined);
        if (machine !== undefined) void phoneSide().then((phone) => cancelAsk(phone, machine));
      },
    };
    const name = node?.state === "running" ? node.dnsName?.split(".")[0] : undefined;
    const state: TailnetPanel["state"] =
      node === undefined || node.state === "stopped" || node.state === "starting"
        ? "starting"
        : node.state === "needs-login"
          ? "sign-in"
          : node.state === "error" || node.state === "unavailable"
            ? "failed"
            : lookProblem !== undefined && /update it/.test(lookProblem)
              ? "old"
              : lookProblem !== undefined && look === undefined
                ? "failed"
                : look === undefined || (looking && look.machines.length === 0)
                  ? "looking"
                  : "looked";
    const now = Date.now();
    return {
      state,
      ...(name !== undefined ? { name } : {}),
      ...(node?.state === "error" ? { problem: node.message ?? "no reason given" } : lookProblem !== undefined ? { problem: lookProblem } : {}),
      // The machines section offers the sign-in too while a pairing waits on it: one button is enough.
      ...(node?.state === "needs-login" && node.url !== undefined && !viaTailnet ? { signIn: () => void Linking.openURL(node.url!) } : {}),
      machines: (look?.machines ?? []).map((m) => {
        const pair = tailnetPairs[m.deviceId];
        const asked = pair?.askedUntil !== undefined && pair.askedUntil > now ? pair.askedUntil : undefined;
        return {
          key: m.deviceId,
          label: m.label,
          ...(m.os !== undefined ? { os: m.os } : {}),
          form: m.form,
          dnsName: m.dnsName,
          paired: fleet.links.some((l) => l.pairing.machine.id === m.id),
          noCode: m.autoPair && m.sameAccount,
          ...(m.autoPair && !m.sameAccount ? { otherAccount: true } : {}),
          ...(pair?.pairing === true ? { pairing: true } : {}),
          ...(asked !== undefined ? { askedUntil: asked } : {}),
          ...(pair?.reason !== undefined ? { reason: pair.reason } : {}),
        };
      }),
      without: look?.without ?? 0,
      ...(look !== undefined ? { at: look.at } : {}),
      ...actions,
    };
  })();

  useEffect(() => () => bridge.current?.close(), []);

  // The shell's line (`shell`): why it has no projects yet — and the drawer's row of the phone's machines.
  // Both open Settings → Machines, where they are listed and another is paired.
  const links = fleet.links;
  useEffect(() => {
    if (!ungated) return undefined;
    phoneMachines.set({ labels: links.map((l) => l.pairing.machine.label), connected: links.filter((l) => l.state === "connected").length });
    const why = fleet.notice ?? problem ?? links.find((l) => l.reason !== undefined)?.reason;
    if (!fleet.loaded || links.some((l) => l.state === "connected")) remoteStatus.set(null);
    else if (links.length === 0) remoteStatus.set({ state: "none", ...(why !== undefined && why !== null ? { detail: why } : {}) });
    else
      remoteStatus.set({
        state: links.some((l) => l.reason !== undefined) ? "problem" : "connecting",
        label: links.length === 1 ? links[0]!.pairing.machine.label : `${links.length} machines`,
        ...(why !== undefined && why !== null ? { detail: why } : {}),
      });
    return undefined;
  }, [ungated, links, fleet.loaded, fleet.notice, problem]);
  useEffect(
    () => () => {
      remoteStatus.set(null);
      phoneMachines.set(null);
    },
    [],
  );


  // The way to pair: the form a browser shows before its machine answers, and what a phone's Settings →
  // Machines shows of the phone's own machines.
  const formProps: ConnectProps = {
    initial: { address: address ?? pageAddress() ?? "", code: code ?? "" },
    problem: ungated ? (fleet.notice ?? problem) : problem,
    busy,
    onPair: (a, c) => void pair(a, c),
    ...(ungated
      ? {
          paired: links.map((l) => ({
            key: l.pairing.machine.id,
            label: l.pairing.machine.label,
            address: l.pairing.address,
            state: l.state,
            // Its machine is gone from the tailnet (its JaiRA has another identity now, say): forget it.
            ...(l.state !== "connected" && goneFromTailnet(l.pairing, look) ? { reason: GONE_FROM_TAILNET } : l.reason !== undefined ? { reason: l.reason } : {}),
            onForget: () => fleet.forget(l.pairing.machine.id),
          })),
          ...(tailnetPanel !== undefined ? { tailnet: tailnetPanel } : {}),
          ...(phoneMirror !== undefined && kept !== undefined
            ? { kept: { ...kept, onLimit: (limit: number | null) => void phoneMirror?.setLimit(limit), onClear: () => void phoneMirror?.clearViews() } }
            : {}),
          // The phone's own Tailscale, while any of its machines is reached through it.
          ...(viaTailnet && tailnet !== undefined
            ? {
                phoneTailnet: {
                  ...(tailnetLine !== undefined ? { detail: tailnetLine } : {}),
                  ...(signInUrl !== undefined ? { signIn: () => void Linking.openURL(signInUrl) } : {}),
                  // Signed out, the node asks for its sign-in again, which the section then offers.
                  ...(tailnetRunning
                    ? {
                        signOut: () => {
                          setProblem(null);
                          tailnet?.logout().catch((e: Error) => setProblem(`Tailscale on this phone did not sign out: ${e.message}`));
                        },
                      }
                    : {}),
                },
              }
            : {}),
        }
      : {}),
    ...(NEARBY_SUPPORTED
      ? {
          nearby: {
            machines: nearby.machines.map((m) => ({ key: m.key, label: m.label, os: m.os, addresses: m.addresses, port: m.port })),
            state: nearby.state,
            since: nearby.since,
            phone: nearby.phone,
            ...(nearby.problem !== undefined ? { problem: nearby.problem } : {}),
          },
          onSearchAgain: () => {
            setProblem(null);
            setSearch((n) => n + 1);
          },
          onPairNearby: (key: string, c: string) => pairWithNearby(key, c),
          ...(nearbyPairing !== undefined ? { pairing: { ...nearbyPairing, ...(tailnetLine !== undefined && (nearbyPairing.step === "joining" || nearbyPairing.step === "approve") ? { detail: tailnetLine } : {}) } } : {}),
        }
      : {}),
  };
  // A phone's shell is drawn at once; its machines are a section of Settings → Machines.
  if (ungated) return <PhoneConnectContext.Provider value={{ props: formProps, shown }}>{children}</PhoneConnectContext.Provider>;
  if (phase === "connected") return <>{children}</>;
  if (phase === "loading") return null;
  const forget = (): void => {
    turn.current += 1;
    bridge.current?.close();
    bridge.current = undefined;
    void forgetPairing();
    connectionRestored();
    setSaved(undefined);
    setProblem(null);
    setPhase("ask");
  };
  const screen =
    phase === "connecting" && saved !== undefined ? (
      <Connect
        saved={{ label: saved.machine.label, address: saved.address, ...(saved.tailnet === true && tailnetLine !== undefined ? { detail: tailnetLine } : {}) }}
        problem={signInUrl !== undefined ? "Tailscale on this phone needs its sign-in approved before it can reach the machine: open it here, or pair again with a code to open it on the machine" : problem}
        onPair={() => undefined}
        onRetry={() => (bridge.current !== undefined ? bridge.current.retryNow() : connect(saved))}
        onForget={forget}
        {...(signInUrl !== undefined ? { signIn: () => void Linking.openURL(signInUrl) } : {})}
      />
    ) : (
      // A link that arrives later fills the fields it carries.
      <Connect key={`${address ?? ""}|${code ?? ""}`} {...formProps} />
    );
  return frame !== undefined ? frame(screen) : screen;
}
