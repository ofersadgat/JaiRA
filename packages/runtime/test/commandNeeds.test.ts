/**
 * One command, several permissions (decision 0007 §4, amended 2026-12-30): what a command does to each
 * place is a part of its own — `sed -i` writes and reads, `cp` reads one place and writes another,
 * `python gen.py` runs code and reads the file — so what asks is the permission that is missing.
 */
import { describe, expect, it } from "vitest";
import { parsePermissionSet, type CommandDialect } from "@jaira/shared";
import { shellPermissionSetOf } from "../src/commandParts";
import { decideCommand } from "../src/policy";

const setOf = (decl: Record<string, unknown>) => shellPermissionSetOf(parsePermissionSet(decl).permissionSet)!;
const ASKS = { shell: "ask", read_file: "ask", write_file: "ask", script: "ask", web_fetch: "ask", other: "ask" };
const needs = (line: string, dialect: CommandDialect = "posix", decl: Record<string, unknown> = ASKS): string[] =>
  decideCommand({}, line, dialect, { permissionSet: setOf(decl) }).parts.parts.map((part) => `${part.subject}${part.url !== undefined ? ` ${part.url}` : ""}${part.paths !== undefined ? ` ${part.paths.join(" ")}` : ""}${part.needOf !== undefined ? ` <${part.needOf}` : ""}`);

describe("what a command needs", () => {
  it.each<[string, string[]]>([
    ["sed -i s/a/b/ src/x.ts", ["write_file src/x.ts", "read_file src/x.ts <0"]],
    ["sed s/a/b/ src/x.ts", ["read_file src/x.ts"]],
    ["cp a b out", ["write_file out", "read_file a b <0"]],
    ["cp -t out a b", ["write_file out", "read_file a b <0"]],
    ["cp --target-directory=out a", ["write_file out", "read_file a <0"]],
    ["mv a b", ["write_file a b", "read_file a <0"]],
    ["rm a", ["write_file a"]],
    ["sort --output=out.txt in.txt", ["read_file in.txt", "write_file out.txt <0"]],
    ["python gen.py", ["script gen.py", "read_file gen.py <0"]],
    ["python -c 'print(1)'", ["script"]],
    ["./x.sh > out.log", ["script ./x.sh", "read_file ./x.sh <0", "write_file out.log"]],
    ["curl https://a.dev/x", ["web_fetch https://a.dev/x"]],
    ["curl -sSLo out.zip https://a.dev/x", ["web_fetch https://a.dev/x", "write_file out.zip <0"]],
    ["curl -o /dev/null https://a.dev/x", ["web_fetch https://a.dev/x"]],
    ["curl -fsSLO https://a.dev/x", ["web_fetch https://a.dev/x", "write_file . <0"]],
    ["curl -d @body.json https://a.dev/x", ["web_fetch https://a.dev/x", "read_file body.json <0"]],
    ["curl -F file=@a.png https://a.dev/x", ["web_fetch https://a.dev/x", "read_file a.png <0"]],
    ["wget https://a.dev/x", ["web_fetch https://a.dev/x", "write_file . <0"]],
    ["wget -O - https://a.dev/x", ["web_fetch https://a.dev/x"]],
    ["wget -P dl https://a.dev/x", ["web_fetch https://a.dev/x", "write_file dl <0"]],
  ])("%s", (line, wanted) => {
    expect(needs(line)).toEqual(wanted);
  });

  it.each<[string, string[]]>([
    ["Copy-Item a.txt out", ["write_file out", "read_file a.txt <0"]],
    ["Copy-Item -Path a.txt -Destination out", ["write_file out", "read_file a.txt <0"]],
    ["Copy-Item a.txt", ["write_file .", "read_file a.txt <0"]],
    ["Move-Item a.txt b.txt", ["write_file a.txt b.txt", "read_file a.txt <0"]],
    ["Compress-Archive -Path src -DestinationPath out.zip", ["write_file out.zip", "read_file src <0"]],
    ["Invoke-WebRequest https://a.dev/x -OutFile x.zip", ["web_fetch https://a.dev/x", "write_file x.zip <0"]],
  ])("PowerShell: %s", (line, wanted) => {
    expect(needs(line, "powershell")).toEqual(wanted);
  });

  it("asks for the permission that is missing, and says the other is held", () => {
    const parts = decideCommand({}, "sed -i s/a/b/ src/x.ts", "posix", { permissionSet: setOf({ ...ASKS, read_file: "allow" }) }).parts.parts;
    expect(parts.map((part) => `${part.subject} ${part.verdict}`)).toEqual(["write_file asks", "read_file allowed"]);
    // Refused at the file, the script is not run: running it is reading it.
    expect(decideCommand({}, "python keys/gen.py", "posix", { root: "/work", permissionSet: setOf({ ...ASKS, script: "allow", read_file: { "**": "allow", keys: "deny" } }) }).action).toBe("deny");
  });

  it("lets a line naming the program answer for all of it", () => {
    expect(decideCommand({}, "sed -i s/a/b/ x", "posix", { permissionSet: setOf({ ...ASKS, sed: "allow" }) }).action).toBe("allow");
    expect(decideCommand({}, "python gen.py", "posix", { permissionSet: setOf({ ...ASKS, python: "allow" }) }).action).toBe("allow");
  });

  it("answers a permission the set says nothing of by the command's own line", () => {
    expect(decideCommand({}, "node server.js", "posix", { permissionSet: setOf({ shell: "allow" }) }).action).toBe("allow");
    expect(decideCommand({}, "cp a b", "posix", { permissionSet: setOf({ shell: "ask", write_file: "allow" }) }).action).toBe("allow");
    // `other` speaks for every tool the set does not name.
    expect(decideCommand({}, "cp a b", "posix", { permissionSet: setOf({ shell: "ask", write_file: "allow", other: "deny" }) }).action).toBe("deny");
  });
});
