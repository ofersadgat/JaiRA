import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { boundaryOffences } from "@mist-weaver-framework/repo-tools/boundaries";
import { describe, expect, it } from "vitest";

/**
 * Dependencies point down (mist-weaver-framework DESIGN §2, §5 rule 1): JaiRA uses the framework and
 * declarative-ai through their packages, never another app, and never a sibling's sources by a
 * relative path around its package.
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const manifests = ["package.json", ...readdirSync(new URL("../packages", import.meta.url)).map((name) => `packages/${name}/package.json`)].filter((path) => existsSync(new URL(`../${path}`, import.meta.url)));

describe("dependencies point down", () => {
  it("no package imports another app or reaches outside the repository", () => {
    expect(boundaryOffences({ root, layer: "app", scope: "@jaira/", directories: ["packages", "scripts", "test"], manifests })).toEqual([]);
  });
});
