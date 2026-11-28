/**
 * What a phone's Settings → Machines says of Tailscale (decision 0015, amended 2026-10-04): the phone's
 * own Tailscale under its own heading, and — while none of its machines answers — where the machine's
 * settings (its Tailscale sign-in, the tailnet's machines, auto pair) went, rather than nothing.
 */
import { describe, expect, it } from "vitest";
import { tailnetWords } from "../../client/bridges/tailnetJoin";
import { phoneTailnetWords, unreachedWords } from "../../universal/src/screens/connectWords";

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
