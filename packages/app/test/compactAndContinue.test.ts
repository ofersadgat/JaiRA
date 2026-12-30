/** "Compact and continue": when the second half is sent, and when it goes with the first. */
import { describe, expect, it } from "vitest";
import { afterCompacting } from "../src/renderer/chatThreadModel";

const asked = { taskId: "t", from: 2, unsent: 0, began: false };
const now = { taskId: "t", busy: false, end: 2, lastRole: "assistant", unsent: 0, failed: false, waiting: false };

describe("after a compaction somebody asked to continue from", () => {
  it("waits until its turn is over, seen going or not", () => {
    expect(afterCompacting(asked, now)).toBe("wait");
    expect(afterCompacting(asked, { ...now, busy: true })).toBe("wait");
    expect(afterCompacting(asked, { ...now, end: 3, lastRole: "user" })).toBe("wait");
    expect(afterCompacting({ ...asked, began: true }, { ...now, busy: true, end: 4 })).toBe("wait");
  });

  it("continues once it is", () => {
    expect(afterCompacting({ ...asked, began: true }, { ...now, end: 3, lastRole: "user" })).toBe("continue");
    expect(afterCompacting(asked, { ...now, end: 4 })).toBe("continue");
  });

  it("sends nothing after one that failed, waits for the allowance, or was left for another conversation", () => {
    const over = { ...now, end: 4 };
    for (const change of [{ failed: true }, { waiting: true }, { unsent: 1 }, { taskId: "u" }]) expect(afterCompacting({ ...asked, began: true }, { ...over, ...change })).toBe("drop");
  });
});
