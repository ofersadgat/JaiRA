/**
 * What a phone's Settings → Machines says of Tailscale (decision 0015, amended 2026-10-04): the phone's
 * own Tailscale under its own heading, and — while none of its machines answers — where the machine's
 * settings (its Tailscale sign-in, the tailnet's machines, auto pair) went, rather than nothing.
 */
import { describe, expect, it } from "vitest";
import { tailnetWords } from "../../client/bridges/tailnetJoin";
import { devicesOf } from "../../client/bridges/tailnetMachines";
import { phoneTailnetWords, tailnetChoiceWords, tailnetSearchWords, unreachedWords, type TailnetChoice, type TailnetSearch } from "../../universal/src/screens/connectWords";

describe("the phone's own Tailscale", () => {
  it("says what it is doing without repeating its heading", () => {
    expect(phoneTailnetWords(tailnetWords({ state: "running", dnsName: "pixel.tail4c2e.ts.net" }))).toBe("On the tailnet as pixel.tail4c2e.ts.net.");
    expect(phoneTailnetWords(tailnetWords({ state: "needs-login", url: "https://login.tailscale.com/a/x" }))).toBe("Waiting for its sign-in to be approved.");
    expect(phoneTailnetWords(tailnetWords({ state: "stopped" }))).toBe("Not started.");
  });

  it("keeps the ellipsis of something still going on", () => {
    expect(phoneTailnetWords(tailnetWords({ state: "starting" }))).toBe("Starting…");
  });

  it("says a failure under the heading, and keeps other words as they are", () => {
    expect(phoneTailnetWords(tailnetWords({ state: "error", message: "no route" }))).toBe("Failed: no route.");
    expect(phoneTailnetWords(tailnetWords({ state: "unavailable" }))).toBe("This build has no Tailscale built in.");
  });
});

describe("a phone that reaches none of its machines", () => {
  it("says the machine's settings show once one answers", () => {
    expect(unreachedWords([])).toMatch(/^Pair this phone with a machine above, and that machine's settings show here: Tailscale sign-in/);
    expect(unreachedWords(["desk"])).toBe("desk is not answering yet. Its settings show here once it does: Tailscale sign-in, the machines on the tailnet, auto pair, and pairing a phone.");
    expect(unreachedWords(["desk", "laptop"])).toMatch(/^None of this phone's machines is answering yet\. Their settings show here once one does: /);
  });
});

describe("the machines on the phone's tailnet (decision 0022 §6)", () => {
  const search = (over: Partial<TailnetSearch>): TailnetSearch => ({ state: "looked", machines: [], without: 0, ...over });
  const choice = (over: Partial<TailnetChoice>): TailnetChoice => ({ key: "n1", label: "desktop-jlotc3r", dnsName: "jaira-desktop-jlotc3r.tail0b4faa.ts.net", paired: false, noCode: false, ...over });

  it("says where the phone's Tailscale is before it looks", () => {
    expect(tailnetSearchWords(search({ state: "starting" }))).toMatchObject({ headline: "Tailscale on this phone is starting…", looking: true });
    expect(tailnetSearchWords(search({ state: "sign-in" })).headline).toMatch(/^Sign in to Tailscale on this phone/);
    expect(tailnetSearchWords(search({ state: "failed", problem: "no route" }))).toMatchObject({ headline: "Tailscale on this phone failed: no route.", trouble: true });
    expect(tailnetSearchWords(search({ state: "looking", name: "jaira-an-iphone" })).headline).toBe("Looking on your tailnet as jaira-an-iphone…");
  });

  it("counts what it found, and the devices with no JaiRA", () => {
    expect(tailnetSearchWords(search({ machines: [choice({})] }))).toMatchObject({ headline: "One JaiRA machine on your tailnet:", hint: undefined });
    expect(tailnetSearchWords(search({ machines: [choice({}), choice({ key: "n2" })], without: 2 }))).toMatchObject({ headline: "2 JaiRA machines on your tailnet:", hint: "2 other devices are online without JaiRA running." });
    const none = tailnetSearchWords(search({ without: 1 }));
    expect(none.headline).toBe("No JaiRA machine on your tailnet is online.");
    expect(none.hint).toMatch(/Start JaiRA on a machine .* One other device is online without JaiRA running.$/);
  });

  it("says what Pair will do for each machine, and how it went", () => {
    expect(tailnetChoiceWords(choice({ noCode: true }))).toEqual({ text: "Allows auto pair: Pair pairs it with no code", tone: "dim" });
    expect(tailnetChoiceWords(choice({ otherAccount: true })).text).toBe("Another Tailscale account's: Pair asks it to show a code");
    expect(tailnetChoiceWords(choice({})).text).toBe("Pair asks it to show a code");
    expect(tailnetChoiceWords(choice({ pairing: true, noCode: true })).text).toBe("Pairing…");
    expect(tailnetChoiceWords(choice({ askedUntil: 1, reason: "no code needed, but it was unpaired" })).text).toBe("desktop-jlotc3r shows a code now: type it here. (No code needed, but it was unpaired.)");
    expect(tailnetChoiceWords(choice({ reason: "nothing answered" }))).toEqual({ text: "Nothing answered.", tone: "bad" });
    expect(tailnetChoiceWords(choice({ paired: true }))).toEqual({ text: "Paired with this phone", tone: "ok" });
  });

  it("reads the node's devices, leaving out what it does not say plainly", () => {
    const read = devicesOf(
      JSON.stringify({
        self: { dnsName: "jaira-an-iphone.tail0b4faa.ts.net", user: "you@example.com" },
        devices: [
          { id: "n1", name: "jaira-desktop-jlotc3r", dnsName: "jaira-desktop-jlotc3r.tail0b4faa.ts.net", os: "windows", online: true, ips: ["100.88.141.80"], user: "you@example.com", lastSeen: 5 },
          { id: "n2", dnsName: "", online: true },
          { name: "no id" },
        ],
      }),
    );
    expect(read).toEqual({
      self: { dnsName: "jaira-an-iphone.tail0b4faa.ts.net", user: "you@example.com" },
      devices: [{ id: "n1", name: "jaira-desktop-jlotc3r", dnsName: "jaira-desktop-jlotc3r.tail0b4faa.ts.net", os: "windows", online: true, ips: ["100.88.141.80"], user: "you@example.com", lastSeen: 5 }],
    });
  });
});
