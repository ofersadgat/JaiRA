/**
 * `file:readLinked`: a file a link in a conversation names, read in the project's folder (a task's
 * worktree when it has one). The refusals are what matter: a link must not read the machine.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";

let dir: string;
let outside: string;
let service: AppService;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "jaira-linked-"));
  outside = mkdtempSync(join(tmpdir(), "jaira-linked-outside-"));
  initProject(dir, testHome());
  service = new AppService({ baseDir: testHome(), watchWorkflows: false });
  await service.open(dir);
});

afterEach(async () => {
  await service.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe("file:readLinked", () => {
  it("reads a relative path in the project, and an absolute one inside it", () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
    const read = service.readLinkedFile({ path: "src/a.ts" });
    expect(read).toMatchObject({ exists: true, text: "export const a = 1;\n", mime: "text/x-typescript" });
    expect(service.readLinkedFile({ path: join(dir, "src", "a.ts").replace(/\\/g, "/") }).text).toBe("export const a = 1;\n");
  });

  it("says a missing file is missing rather than throwing", () => {
    expect(service.readLinkedFile({ path: "nope.md" })).toMatchObject({ exists: false, text: null });
  });

  it("shows text of a type it does not know, and not a binary one", () => {
    writeFileSync(join(dir, "Makefile"), "all:\n\techo hi\n");
    writeFileSync(join(dir, "blob.bin"), Buffer.from([1, 2, 0, 3]));
    expect(service.readLinkedFile({ path: "Makefile" }).text).toBe("all:\n\techo hi\n");
    expect(service.readLinkedFile({ path: "blob.bin" })).toMatchObject({ exists: true, text: null });
  });

  it("refuses a path that leaves the project, relative or absolute", () => {
    writeFileSync(join(outside, "secret.txt"), "no");
    expect(() => service.readLinkedFile({ path: "../secret.txt" })).toThrow(/not inside/);
    expect(() => service.readLinkedFile({ path: join(outside, "secret.txt") })).toThrow(/not inside/);
  });
});
