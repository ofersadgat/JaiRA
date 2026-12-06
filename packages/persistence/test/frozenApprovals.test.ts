/**
 * `withFrozenApprovals`: a run's snapshot froze the modules it was agreed to run, so a resumed run may
 * import them though the resuming process's own gate would not say yes — as long as each is unchanged.
 *
 * 2026-12-04: a "Review a conversation" waiting on "Apply this change?" was resumed by another build's
 * engine, whose built-in layer is another folder; its `./author` import, from the first build's folder,
 * was refused as "not approved to run" and the review failed.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freezeModules, moduleHash } from "@declarative-ai/hw";
import { canonicalModulePath, withFrozenApprovals } from "../src/userModules";
import { nodeVfs } from "../src/vfs";

let dir: string;
let helper: string;
let other: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jaira-frozen-approvals-"));
  helper = canonicalModulePath(join(dir, "author.ts"));
  other = canonicalModulePath(join(dir, "notes.ts"));
  writeFileSync(helper, "export const brief = (lesson: string): string => `## The lesson\\n\\n${lesson}`;\n");
  writeFileSync(other, "export const note = 1;\n");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** What a run's snapshot holds: the emit of the modules it reached, frozen while they were approved. */
async function frozenOf(file: string): Promise<Map<string, string>> {
  const frozen = await freezeModules([file], { vfs: nodeVfs(), requirePath: [], approvals: { approved: (f: string) => (f === file ? moduleHash(readFileSync(f, "utf8")) : undefined) } });
  return new Map(frozen.emitted);
}

describe("withFrozenApprovals", () => {
  it("approves a frozen module the resuming gate refuses, while it is unchanged — and nothing else", async () => {
    const refusing = { vfs: nodeVfs(), requirePath: [], approved: () => false };
    const scripts = await withFrozenApprovals(refusing, await frozenOf(helper));
    expect(scripts?.approved?.(helper)).toBe(true);
    // Spelled as the loader resolves it, or as Windows does. Elsewhere a backslash is a filename's own
    // character, not a separator, so that spelling names another file.
    if (process.platform === "win32") expect(scripts?.approved?.(helper.replace(/\//g, "\\"))).toBe(true);
    // Not frozen by this run: the gate's answer stands.
    expect(scripts?.approved?.(other)).toBe(false);
  });

  it("leaves a module edited since the freeze to the gate", async () => {
    const frozen = await frozenOf(helper);
    writeFileSync(helper, "export const brief = (): string => 'changed';\n");
    const scripts = await withFrozenApprovals({ vfs: nodeVfs(), requirePath: [], approved: () => false }, frozen);
    expect(scripts?.approved?.(helper)).toBe(false);
  });

  it("leaves a module gone since the freeze to the gate", async () => {
    const frozen = await frozenOf(helper);
    rmSync(helper);
    const scripts = await withFrozenApprovals({ vfs: nodeVfs(), requirePath: [], approved: () => false }, frozen);
    expect(scripts?.approved?.(helper)).toBe(false);
  });
});
