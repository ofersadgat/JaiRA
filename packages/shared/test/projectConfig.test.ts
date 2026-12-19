/**
 * `project` — what a project says of itself. `icon`: the picture that stands for it, a file in it or
 * `false` for none; absent, the engine looks for one.
 */
import { describe, expect, it } from "vitest";
import { mergeConfigDocuments, parseConfig } from "../src/index";

describe("project", () => {
  it("says nothing by default", () => {
    expect(parseConfig({}).project).toBeUndefined();
    expect(parseConfig({ project: {} }).project).toEqual({});
  });

  it("names its icon, or says it has none", () => {
    expect(parseConfig({ project: { icon: " assets/logo.svg " } }).project).toEqual({ icon: "assets/logo.svg" });
    expect(parseConfig({ project: { icon: false } }).project).toEqual({ icon: false });
  });

  it("layers: a person's own answer for the project over the project's", () => {
    const merged = mergeConfigDocuments({ project: { icon: "assets/logo.svg" } }, { project: { icon: false } });
    expect(parseConfig(merged).project).toEqual({ icon: false });
  });

  it("refuses what it cannot act on", () => {
    expect(() => parseConfig({ project: { icon: true } })).toThrow("config.project.icon must be a picture's path from the project's root, or false for none");
    expect(() => parseConfig({ project: { icon: "" } })).toThrow("config.project.icon must be a picture's path from the project's root, or false for none");
    expect(() => parseConfig({ project: { logo: "x.svg" } })).toThrow("config.project.logo is not a setting — it takes icon");
    expect(() => parseConfig({ project: [] })).toThrow("config.project must be an object");
  });
});
