/**
 * The provenance lowering writes so an approval can name the permission set that asked. The text half of
 * "add to the permission set" moved with the model to `@mist-weaver-framework/permissions` (2026-12-14).
 */
import { describe, expect, it } from "vitest";
import {
  INLINE_PERMISSION_SET,
  chosenWidths,
  lowerStatePermissionSets,
  type CommandApproval,
  type CommandPart,
  type PermissionSetReader,
} from "../src";

describe("where a lowered block's subjects came from", () => {
  const read: PermissionSetReader = (reference) => ({ value: { shell: "ask", "git commit": "ask", read_file: "allow" }, key: reference, from: reference });
  const sourceOf = (tools: unknown): unknown => {
    const lowered = lowerStatePermissionSets("plan", { environment: { tools } }, read).def as { environment: { permissions?: { source?: string } } };
    return lowered.environment.permissions?.source;
  };

  it("is the reference for a permission set named by one, and `inline` for a map — or a `$ref` that says more — on the state", () => {
    expect(sourceOf("$/permission-sets/ask-first")).toBe("$/permission-sets/ask-first");
    expect(sourceOf({ shell: "ask" })).toBe(INLINE_PERMISSION_SET);
    expect(sourceOf({ $ref: "$/permission-sets/ask-first", "git commit": "allow" })).toBe(INLINE_PERMISSION_SET);
  });

  it("is written only beside `subjects`, so a block that judges no shell line is exactly what it was", () => {
    expect(sourceOf({ read_file: "allow", other: "deny" })).toBeUndefined();
    expect(sourceOf(["shell"])).toBeUndefined();
  });
});

describe("the widths an answer remembers", () => {
  const part = (verdict: CommandPart["verdict"], widths: string[]): CommandPart => ({
    span: { start: 0, end: 0 },
    matched: [],
    text: "",
    kind: "command",
    subject: widths[0] ?? "shell",
    verdict,
    decidedBy: { source: "permissionSet", reason: "" },
    widths,
  });
  const approval: CommandApproval = {
    line: "",
    dialect: "posix",
    verdict: "asks",
    parts: [part("asks", ["git commit", "git"]), part("allowed", ["rm"]), part("asks", ["script"]), part("asks", []), part("asks", ["git commit", "git"])],
  };

  it("takes one per asking part — the chosen one where it is the part's own, else the narrowest — and never an allowed part's", () => {
    expect(chosenWidths(approval)).toEqual(["git commit", "script"]);
    expect(chosenWidths(approval, ["git"])).toEqual(["git", "script"]);
    expect(chosenWidths(approval, ["rm", "npm"])).toEqual(["git commit", "script"]);
  });
});
