/** What the @s a chat message starts with make of the conversation's settings (decision 0041 §6). */
import { describe, expect, it } from "vitest";
import { parseNames, type Names } from "@declarative-ai/llm/names";
import type { ChatSettings } from "@jaira/shared";
import { askedByNames, withPermissionSet } from "../src/chatNames";

const names: Names = {
  ...parseNames({
    aliases: {
      everyday: { from: "claude-sonnet-5-6" },
      opus_deep: { from: "claude-opus-5-6", set: { reasoning: { effort: "high" } } },
      local_coder: { from: "local/qwen3-coder-30b" },
      checker: { from: { type: "text" }, set: { system: "You check.", prompt: "Check: {{text}}" } },
      careful: { from: { type: "text" }, set: { permissions: "read-only" } },
    },
    families: { text: { type: "text", lines: [{ then: "everyday" }] } },
  }),
  permissionSets: ["read-only", "ask-first", "full"],
  routes: ["local", "claude-cli"],
  models: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-cli/opus"],
};
const asked = (message: string, settings: ChatSettings = {}, declared?: string) => askedByNames(message, settings, { names, ...(declared !== undefined ? { declared } : {}) });
const set = (id: string) => `$/permission-sets/${id}`;

describe("one @", () => {
  it("is laid over what the conversation asks", () => {
    expect(asked("@opus_deep hi", { model: "everyday" })).toMatchObject({ settings: { model: "opus_deep" } });
    expect(asked("@checker hi", { model: "opus_deep" })).toMatchObject({ settings: { model: "opus_deep/checker" }, asks: [{ written: "checker", says: ["system", "prompt"] }] });
    expect(asked("@checker hi", {}, "everyday")).toMatchObject({ settings: { model: "everyday/checker" } });
    expect(asked("@local_coder hi", { model: "opus_deep/checker" })).toMatchObject({ settings: { model: expect.stringContaining("local_coder") } });
  });
  it("leaves the box's choices alone but for the fields it names", () => {
    const box: ChatSettings = { model: "everyday", reasoning: { effort: "low" }, tools: ["read_file"] };
    expect(asked("@checker hi", box)).toMatchObject({ settings: { reasoning: { effort: "low" }, tools: ["read_file"] } });
    const said = asked("@opus_deep hi", box);
    expect(said).toMatchObject({ settings: { tools: ["read_file"] } });
    expect(said).not.toHaveProperty("settings.reasoning");
  });
  it("puts its permission set at the bottom of the stack", () => {
    const stack = { layers: [set("ask-first"), set("web")], shell: "deny" } as ChatSettings["permissionSet"];
    expect(asked("@full hi", { model: "everyday", permissionSet: stack })).toMatchObject({ settings: { model: "everyday", permissionSet: { layers: [set("full"), set("web")], shell: "deny" } } });
    expect(asked("@careful hi", { model: "everyday" })).toMatchObject({ settings: { permissionSet: { layers: [set("read-only")] } }, asks: [{ permissions: { set: "read-only", from: "careful" } }] });
  });
  it("is nothing where it is no name here, or not at the start", () => {
    expect(asked("@src/a.ts hi")).toBeUndefined();
    expect(asked("ask @opus_deep")).toBeUndefined();
  });
  it("counts anywhere where the names say so, but never in a file that goes with the message", () => {
    const anywhere = (message: string) => askedByNames(message, {}, { names: { ...names, counts: "anywhere" } });
    expect(anywhere("ask @opus_deep")).toMatchObject({ settings: { model: "opus_deep" } });
    expect(anywhere("look\n\nAttached: notes.txt\n\nask @full here")).toBeUndefined();
  });
});

describe("several @s", () => {
  it("ask several, each over what the conversation asked", () => {
    const out = asked("@opus_deep/checker, @local_coder/full is it?", { model: "everyday" });
    expect(out).toMatchObject({ settings: { model: "opus_deep/checker", also: [{ model: "local_coder", permissionSet: { layers: [set("full")] } }] } });
    expect(out).not.toHaveProperty("settings.permissionSet");
  });
  it("keep the first one's permissions to itself", () => {
    expect(asked("@opus_deep/full @local_coder hi")).toMatchObject({ settings: { permissionSet: { layers: [set("full")] }, also: [{ model: "local_coder", permissionSet: null }] } });
  });
  it("keep one that is asked already, under its own id", () => {
    expect(asked("@opus_deep @local_coder hi", { model: "everyday", also: [{ id: "m1", model: "local_coder" }] })).toMatchObject({ settings: { also: [{ id: "m1", model: "local_coder" }] } });
  });
  it("go on with the one that is named alone", () => {
    const two: ChatSettings = { model: "opus_deep/checker", also: [{ id: "m1", model: "local_coder/checker" }] };
    expect(asked("@local_coder hi", two)).toMatchObject({ goesOn: "m1" });
    expect(asked("@opus_deep hi", two)).toMatchObject({ goesOn: "own" });
    // Both hold it: neither is chosen, and the conversation moves as it would with one.
    expect(asked("@checker hi", two)).toMatchObject({ settings: { model: expect.stringContaining("opus_deep") } });
  });
  it("are no more than can be asked at once", () => {
    expect(asked("@opus_deep @local_coder @everyday @claude-cli/opus @checker hi")).toMatchObject({ refused: expect.stringContaining("4 can be asked") });
  });
});

it("a map that is no stack gives way whole", () => {
  expect(withPermissionSet({ permissionSet: { shell: "allow" } }, "read-only")).toEqual({ layers: [set("read-only")] });
});
