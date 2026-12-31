import { describe, expect, it } from "vitest";
import { withPaths, type ConfigView } from "@jaira/shared/browser";
import { resetSandboxWrite, sandboxLimitWrite, sandboxPageOf, sandboxProviderWrite } from "../src/renderer/sandboxModel";

const view = (layers: object): ConfigView => ({ effective: {}, ...layers }) as unknown as ConfigView;
const yes = { providers: [{ id: "mxc" as const, available: true }] };
const no = { providers: [{ id: "mxc" as const, available: false, why: "Too old." }] };

describe("Settings → Tools → Sandbox", () => {
  it("is off, and says why MXC cannot be chosen where it cannot", () => {
    expect(sandboxPageOf(view({}), "base", yes)).toMatchObject({ provider: "off", stated: false, notes: [], choices: [["Off", "off"], ["Microsoft MXC", "mxc"]] });
    const old = sandboxPageOf(view({}), "base", no);
    expect(old.choices[1]).toEqual(["Microsoft MXC", "mxc", { note: "Too old." }]);
    expect(old.says).toContain("Too old.");
    expect(old.problem).toBeUndefined();
  });

  it("says that commands are refused where the sandbox chosen cannot be used", () => {
    expect(sandboxPageOf(view({ base: { sandbox: { provider: "mxc" } } }), "base", no).problem).toMatch(/not being run.*Too old/);
  });

  it("switches one limit on its own layer, over what the one under it says", () => {
    const shared = withPaths(null, [sandboxProviderWrite("mxc"), sandboxLimitWrite("sites", false)]);
    expect(shared).toEqual({ sandbox: { provider: "mxc", limits: { sites: false } } });
    const project = withPaths(null, [sandboxLimitWrite("reading", false)]);
    const page = sandboxPageOf(view({ base: shared, project }), "project", yes);
    expect(page.limits.filter((each) => !each.on).map((each) => each.key)).toEqual(["reading", "sites"]);
    expect(page).toMatchObject({ provider: "mxc", stated: true });
    expect(sandboxPageOf(view({ base: shared, project }), "base", yes).limits.find((each) => each.key === "reading")?.on).toBe(true);
    expect(withPaths(project, [resetSandboxWrite()])).not.toHaveProperty("sandbox");
  });
});
