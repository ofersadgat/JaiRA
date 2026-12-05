/**
 * What the Connect screen says (`Connect.tsx`), kept apart from it so a test with no React Native reads
 * it: the types of a search nearby, and the words for its state, its steps and how long it has looked.
 */

/** A machine showing a pairing code on this device's network. */
export interface NearbyChoice {
  key: string;
  label: string;
  /** `windows`, `mac`, `linux`: the mark on its icon. */
  os: string;
  /** Where it said it can be reached, the likeliest first. */
  addresses?: string[];
  port?: number;
}

/** Where pairing with a machine found nearby stands. */
export type NearbyStep = "reaching" | "proving" | "joining" | "approve";

/** Looking for machines nearby, as the phone's browse says it. */
export interface NearbySearch {
  machines: NearbyChoice[];
  /** `starting`, `browsing`, `waiting` (the system cannot look now), `retrying` (failed; starts again), `denied`. */
  state: "starting" | "browsing" | "waiting" | "retrying" | "denied";
  /** Why it is not looking, in the system's words. */
  problem?: string;
  /** When this search began, for how long it has looked. */
  since: number;
  /** This phone's addresses on its networks. */
  phone: string[];
}

/** One address being tried while reaching a machine. */
export interface NearbyAttempt {
  address: string;
  state: "trying" | "answered" | "failed";
  reason?: string;
}

export const sentence = (text: string): string => {
  const t = text.trim();
  const c = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
};

/**
 * What the phone's own Tailscale is doing, under its own heading in Settings → Machines ("Tailscale on
 * this phone"): `tailnetWords` without its "Tailscale on this phone:", a sentence — one still going on
 * ("starting…") keeps its ellipsis.
 */
export function phoneTailnetWords(detail: string): string {
  const rest = detail.replace(/^Tailscale on this phone:?\s*/i, "").trim();
  const c = rest.charAt(0).toUpperCase() + rest.slice(1);
  return /[.!?…]$/.test(c) ? c : `${c}.`;
}

/**
 * On a phone, Settings → Machines while none of its machines answers (`MachinesPage`): the rest of the
 * page — this machine, its Tailscale sign-in, the machines on its tailnet, auto pair, pairing a phone —
 * is a machine's, read through it, so it says where that went rather than nothing.
 */
export function unreachedWords(labels: readonly string[]): string {
  const what = "Tailscale sign-in, the machines on the tailnet, auto pair, and pairing a phone";
  if (labels.length === 0) return `Pair this phone with a machine above, and that machine's settings show here: ${what}.`;
  if (labels.length === 1) return `${labels[0]} is not answering yet. Its settings show here once it does: ${what}.`;
  return `None of this phone's machines is answering yet. Their settings show here once one does: ${what}.`;
}

/** What a step of pairing nearby says. */
export function nearbyStepWords(label: string, step: NearbyStep): string {
  switch (step) {
    case "reaching":
      return `Reaching ${label}…`;
    case "proving":
      return "Checking the code…";
    case "joining":
      return `Joining ${label}'s tailnet…`;
    case "approve":
      return `A Tailscale page opened on ${label}: approve this phone there.`;
  }
}

/** `0:42`, `3:05`. */
export function elapsedWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * What the search says: whether it is looking (it moves while it is), and the line under it. A search
 * that has looked a while with nothing found says what to check.
 */
export function nearbySearchWords(search: NearbySearch, now: number): { looking: boolean; headline: string; hint: string | undefined; trouble: boolean } {
  const found = search.machines.length;
  const elapsed = now - search.since;
  if (search.state === "denied") {
    return { looking: false, headline: "JaiRA may not look at this network", hint: "Allow Local Network for JaiRA in Settings → Privacy & Security, then search again.", trouble: true };
  }
  if (search.state === "waiting" || search.state === "retrying") {
    return { looking: search.state === "retrying", headline: sentence(search.problem ?? "Looking stopped"), hint: undefined, trouble: true };
  }
  const headline = `${search.state === "starting" ? "Starting to look" : "Looking"} on this Wi-Fi · ${elapsedWords(elapsed)}`;
  if (found > 0) return { looking: true, headline, hint: undefined, trouble: false };
  return {
    looking: true,
    headline,
    hint:
      elapsed < 15_000
        ? "On the machine: Settings → Machines → turn on Reachable, then Show a code. It shows up here while its code does."
        : "Nothing yet. Is the machine showing a code, and on this Wi-Fi? Some networks (guest Wi-Fi) keep devices from seeing each other: then type the local address the machine shows under its code.",
    trouble: false,
  };
}


/** A JaiRA machine on the phone's tailnet (decision 0022 §6), as its Connect screen lists it. */
export interface TailnetChoice {
  /** Its tailnet device. */
  key: string;
  label: string;
  /** `windows`, `mac`, `linux`: the mark on its icon. */
  os?: string;
  /** `desktop`, `laptop`, `server`: its icon's shape. */
  form?: string;
  dnsName: string;
  /** This phone is paired with it already. */
  paired: boolean;
  /** Pair pairs with no code: it allows auto pair and is signed in to Tailscale as this phone's account. */
  noCode: boolean;
  /** It allows auto pair, but is another account's. */
  otherAccount?: boolean;
  /** Pairing with it now. */
  pairing?: boolean;
  /** It shows a code for this phone, until then: the person types it here. */
  askedUntil?: number;
  /** Why the last try did not pair, or why it asked for a code instead. */
  reason?: string;
}

/** The phone's tailnet, while Settings → Machines shows the phone's machines. */
export interface TailnetSearch {
  /**
   * `starting` (the phone's Tailscale is coming up), `sign-in` (it waits for its sign-in), `looking` (asking
   * the devices), `looked` (asked), `failed` (Tailscale on this phone failed), `old` (this build cannot list).
   */
  state: "starting" | "sign-in" | "looking" | "looked" | "failed" | "old";
  /** This phone's name on the tailnet. */
  name?: string;
  problem?: string;
  machines: TailnetChoice[];
  /** Online devices where no JaiRA machine answered. */
  without: number;
  /** When it last looked. */
  at?: number;
}

/** The headline over the tailnet's machines. */
export function tailnetSearchWords(search: TailnetSearch): { headline: string; hint: string | undefined; trouble: boolean; looking: boolean } {
  switch (search.state) {
    case "starting":
      return { headline: "Tailscale on this phone is starting…", hint: undefined, trouble: false, looking: true };
    case "sign-in":
      return {
        headline: "Sign in to Tailscale on this phone to find your machines on your tailnet",
        hint: "Sign in with the account your machines use: JaiRA on each of them is then listed here, with Pair.",
        trouble: false,
        looking: false,
      };
    case "failed":
      return { headline: sentence(`Tailscale on this phone failed: ${search.problem ?? "no reason given"}`), hint: undefined, trouble: true, looking: false };
    case "old":
      return { headline: sentence(search.problem ?? "This build of JaiRA cannot list your tailnet's machines: update it"), hint: undefined, trouble: true, looking: false };
    case "looking":
      return { headline: `Looking on your tailnet${search.name !== undefined ? ` as ${search.name}` : ""}…`, hint: undefined, trouble: false, looking: true };
    case "looked": {
      const n = search.machines.length;
      const others = search.without > 0 ? ` ${search.without === 1 ? "One other device is" : `${search.without} other devices are`} online without JaiRA running.` : "";
      return {
        headline: n === 0 ? "No JaiRA machine on your tailnet is online." : `${n === 1 ? "One JaiRA machine" : `${n} JaiRA machines`} on your tailnet:`,
        hint: n === 0 ? `Start JaiRA on a machine signed in to Tailscale with the same account, then look again.${others}` : others === "" ? undefined : others.trim(),
        trouble: false,
        looking: false,
      };
    }
  }
}

/** A tailnet machine's line under its name. */
export function tailnetChoiceWords(choice: TailnetChoice): { text: string; tone: "dim" | "ok" | "bad" } {
  if (choice.paired) return { text: "Paired with this phone", tone: "ok" };
  if (choice.pairing === true) return { text: choice.noCode ? "Pairing…" : "Asking it to show a code…", tone: "dim" };
  if (choice.askedUntil !== undefined) return { text: `${choice.label} shows a code now: type it here.${choice.reason !== undefined ? ` (${sentence(choice.reason)})` : ""}`, tone: "dim" };
  if (choice.reason !== undefined) return { text: sentence(choice.reason), tone: "bad" };
  if (choice.noCode) return { text: "Allows auto pair: Pair pairs it with no code", tone: "dim" };
  if (choice.otherAccount === true) return { text: "Another Tailscale account's: Pair asks it to show a code", tone: "dim" };
  return { text: "Pair asks it to show a code", tone: "dim" };
}

/** A paired machine that is not on the phone's tailnet at all any more. */
export const GONE_FROM_TAILNET = "Not on your tailnet any more — JaiRA there may have a new name now. Forget it, and pair with it again from the list below";
