import { describe, expect, it } from "vitest";
import {
  addressForPeople,
  answerPlacesOf,
  machineOfCall,
  parsePermissionSet,
  pathOfRest,
  placesMostSpecificFirst,
  placesOn,
  placeWidthsOf,
  readAddress,
  remoteProjectKey,
  resolvePlace,
  resolveResource,
  TOOL_SPEC_BY_NAME,
  type AddressedMachine,
  type MachineDirectory,
  type PermissionSetMode,
  type PlaceOptions,
} from "@jaira/shared";

const desk: AddressedMachine = { id: "id-desk", name: "desk", here: true, os: "windows", folders: { "~": "C:/Users/me", $PROJECT: "C:/work" } };
const mac: AddressedMachine = { id: "id-mac", name: "Mac", os: "macos", folders: { "~": "/Users/me", $PROJECT: "/Users/me/work" } };
const pc: AddressedMachine = { id: "id-pc", name: "ofers.pc", os: "windows", folders: { "~": "D:/me" } };
const machines: MachineDirectory = { self: desk, all: () => [desk, mac, pc] };
const HERE: PlaceOptions = { root: "C:/work", named: { $PROJECT: "C:/work", "~": "C:/Users/me" }, machines };
const M = "jaira-machine://";

const path = (map: Record<string, PermissionSetMode>, call: string): string => {
  const match = resolvePlace(map, "path", call, HERE);
  return match === undefined ? "nothing" : `${String(match.decision)} by ${match.place}`;
};

describe("reading an address", () => {
  it("tells a path, a share, a site and a machine apart by shape", () => {
    for (const text of ["C:\\work\\x", "C:/work/x", "C://work/x", "\\\\nas\\share\\x", "//nas/share/x", "/home/me", "src/x.ts", "~/x"]) expect(readAddress(text).kind, text).toBe("plain");
    expect(readAddress("https://github.com/a").kind).toBe("site");
    expect(readAddress("file:///C:/x").kind).toBe("refused");
    expect(readAddress(`${M}/x`).kind).toBe("refused");
    expect(readAddress(`JAIRA-MACHINE://Mac/Users/a b#1?%.txt`)).toEqual({ kind: "machine", host: "mac", rest: "/Users/a b#1?%.txt" });
  });

  it("reads a workspace's key as the folder it is", () => {
    for (const [dir, want] of [["C:\\work\\my app", "C:/work/my app"], ["/Users/me/100%/x", "/Users/me/100%/x"]] as const) {
      const read = readAddress(remoteProjectKey("id-mac", dir));
      expect(read.kind === "machine" && [read.host, pathOfRest(read.rest)]).toEqual(["id-mac", want]);
    }
  });

  it("keeps the slash of a Unix path and drops it before anything else", () => {
    expect(["/Users/me", "/C:/work", "/c:", "/~/x", "/$PROJECT/x", "/**/.env", "/*.pem", "/", "", "/~x"].map(pathOfRest)).toEqual(["/Users/me", "C:/work", "c:", "~/x", "$PROJECT/x", "**/.env", "*.pem", "", "", "/~x"]);
  });

  it("puts an id back to its name for a person", () => {
    expect(addressForPeople(`${M}id-mac/Users`, machines)).toBe(`${M}Mac/Users`);
    expect(addressForPeople("src/x", machines)).toBe("src/x");
  });
});

describe("which machine a call acts on", () => {
  const of = (tool: string, input: Record<string, unknown>, list = machines): string => {
    const at = machineOfCall(TOOL_SPEC_BY_NAME.get(tool), input, list);
    return at === undefined ? "here" : "refused" in at ? `refused: ${at.refused}` : `${at.point.machine.name} ${JSON.stringify(at.input)}`;
  };

  it("reads a path, a cwd and a System tool's machine", () => {
    expect(of("read_file", { path: "src/x" })).toBe("here");
    expect(of("read_file", { path: `${M}mac/Users/me/x` })).toBe('Mac {"path":"/Users/me/x"}');
    expect(of("read_file", { path: `${M}mac/~/x` })).toBe('Mac {"path":"/Users/me/x"}');
    expect(of("read_file", { path: `${M}ofers.pc/D:/x` })).toBe('ofers.pc {"path":"D:/x"}');
    expect(of("shell", { command: "ls", cwd: `${M}mac` })).toBe('Mac {"command":"ls","cwd":"/Users/me"}');
    expect(of("shell", { command: "ls", cwd: `${M}mac/` })).toBe('Mac {"command":"ls","cwd":"/"}');
    expect(of("screenshot", { machine: `${M}mac` })).toBe("Mac {}");
    expect(of("screenshot", { machine: "mac" })).toBe("Mac {}");
    expect(of("read_file", { path: `${M}localhost/C:/x` })).toBe('desk {"path":"C:/x"}');
  });

  it("never reads an address out of a file's text, a command or a web tool", () => {
    expect(of("write_file", { path: "a.md", content: `${M}mac/x` })).toBe("here");
    expect(of("shell", { command: `echo ${M}mac/x` })).toBe("here");
    expect(of("web_fetch", { url: "https://a.b" })).toBe("here");
  });

  it("refuses what no machine could carry out", () => {
    expect(of("read_file", { path: `${M}moon/x` })).toMatch(/no machine called 'moon'.*paired: Mac, ofers\.pc/);
    expect(of("read_file", { path: "file:///etc/passwd" })).toMatch(/'file:\/\/' is no address/);
    expect(of("read_file", { path: `${M}mac` })).toMatch(/names a machine and no path/);
    expect(of("read_file", { path: `${M}iphone.mac/x` })).toMatch(/read_file does not act on a phone, and 'iphone' is one on Mac: what does is screenshot/);
    expect(of("screenshot", { machine: `${M}mac/Users` })).toMatch(/names a machine, and/);
    expect(of("read_file", { path: `${M}mac/x` }, { self: desk, all: () => [desk, { ...mac, away: "Mac is offline" }] })).toBe("refused: Mac is offline");
    expect(of("read_file", { path: `${M}mac/x` }, { self: desk, all: () => [desk, { id: "id-mac", name: "Mac" }] })).toMatch(/has not said where its folders are/);
    expect(of("read_file", { path: `${M}mac/x` }, { self: desk, all: () => [desk, mac, { ...pc, name: "mac" }] })).toMatch(/two paired machines.*id-mac or id-pc/);
  });
});

describe("rules and machines", () => {
  const onMac = `${M}mac/Users/me/x.md`;

  it("a rule naming no machine is everywhere, and a whole path is this machine's", () => {
    expect(path({ "**": "allow" }, onMac)).toBe("allow by **");
    expect(path({ "**/.env": "ask", "**": "allow" }, `${M}mac/Users/me/app/.env`)).toBe("ask by **/.env");
    expect(path({ "/Users/me": "allow" }, onMac)).toBe("nothing");
    expect(path({ "C:/": "allow", "C:/x": "deny" }, `${M}ofers.pc/C:/x`)).toBe("nothing");
  });

  it("~ and the project are that folder on the machine acted on", () => {
    expect(path({ "~/.ssh": "ask", "**": "allow" }, `${M}mac/Users/me/.ssh/id`)).toBe("ask by ~/.ssh");
    expect(path({ "~/.ssh": "ask", "**": "allow" }, `${M}mac/Users/me/a/../.ssh/id`)).toBe("ask by ~/.ssh");
    expect(path({ "$PROJECT/.jaira": "deny", "**": "allow" }, `${M}mac/Users/me/work/.jaira/x`)).toBe("deny by $PROJECT/.jaira");
    expect(path({ src: "allow", "**": "ask" }, `${M}mac/Users/me/work/src/x`)).toBe("allow by src");
    // Nobody knows where the project is there.
    expect(path({ $PROJECT: "allow" }, `${M}ofers.pc/C:/work/x`)).toBe("nothing");
  });

  it("localhost is this machine alone", () => {
    const map = { [`${M}localhost`]: "allow", "**": "deny" } as const;
    expect(path(map, "src/x")).toBe(`allow by ${M}localhost`);
    expect(path(map, onMac)).toBe("deny by **");
  });

  it("the most specific address wins", () => {
    const map = { [`${M}mac`]: "allow", [`${M}Mac/Users/me/private`]: "deny", "**": "ask" } as const;
    expect(path(map, onMac)).toBe(`allow by ${M}mac`);
    expect(path(map, `${M}id-mac/Users/me/private/k`)).toBe(`deny by ${M}Mac/Users/me/private`);
    expect(path(map, `${M}mac/Users/me/x/../private/k`)).toBe(`deny by ${M}Mac/Users/me/private`);
    expect(path(map, `${M}ofers.pc/D:/x`)).toBe("ask by **");
  });

  it("what is said of a machine is not loosened by a rule that names none", () => {
    expect(path({ [`${M}mac`]: "deny", "**/*.md": "allow", "~": "allow" }, onMac)).toBe(`deny by ${M}mac`);
    expect(path({ [`${M}mac`]: "deny", [`${M}mac/Users/me`]: "allow" }, onMac)).toBe(`allow by ${M}mac/Users/me`);
    expect(path({ [`${M}mac`]: "allow", "**/*.md": "ask" }, onMac)).toBe("ask by **/*.md");
    // The same place said of the machine is the more exact of the two.
    expect(path({ [`${M}mac/**/*.md`]: "allow", "**/*.md": "ask" }, onMac)).toBe(`allow by ${M}mac/**/*.md`);
    expect(path({ [`${M}*/**/*.md`]: "allow", "**/*.md": "ask" }, onMac)).toBe("ask by **/*.md");
    // A whole path here names this machine as well as `localhost` does.
    expect(path({ [`${M}localhost`]: "deny", "C:/work/src": "allow" }, "src/x")).toBe("allow by C:/work/src");
  });

  it("a machine nobody knows is matched by ** alone", () => {
    expect(path({ [`${M}moon`]: "allow", "**": "ask" }, `${M}moon/x`)).toBe("ask by **");
  });

  it("leaves a line with no address exactly as it was", () => {
    expect(placesMostSpecificFirst("path", ["**", "src", "**/.env", `${M}mac`, `${M}mac/Users/me/a/b`], HERE)).toEqual(["**/.env", `${M}mac/Users/me/a/b`, "src", `${M}mac`, "**"]);
  });
});

describe("System tools on a machine", () => {
  const spec = TOOL_SPEC_BY_NAME.get("screenshot")!;
  const there = placesOn(HERE, { machine: mac, device: "" });
  const ask = (map: Record<string, PermissionSetMode>, resource: object, options = there): string => {
    const answer = resolveResource(map, spec, resource, options);
    return `${String(answer.decision)}${answer.unmatched ? " +line" : ""}`;
  };
  const safari = { program: ["Safari"], owner: ["user"], machine: ["Mac"] };

  it("reads the rule the person wrote: this machine only", () => {
    const parsed = parsePermissionSet({ screenshot: { [`${M}localhost`]: "allow", "**": "deny" } });
    expect(parsed.issues).toEqual([]);
    const map = { [`${M}localhost`]: "allow" } as const;
    expect(ask(map, safari)).toBe("undefined +line");
    expect(ask(map, { program: ["code"], owner: ["user"], machine: ["desk"] }, HERE)).toBe("allow");
  });

  it("binds the machine and the program together", () => {
    const map = { [`${M}mac`]: "deny", [`${M}mac/Safari`]: "allow" } as const;
    expect(ask(map, safari)).toBe("allow");
    expect(ask(map, { ...safari, program: ["Bank"] })).toBe("deny");
    // The whole screen: a window nothing could read takes the strictest of the rules about that machine.
    expect(ask(map, { ...safari, program: ["(window 4)"] })).toBe("deny");
    expect(ask({ [`${M}mac`]: "allow", "**": "deny" }, { ...safari, program: ["(window 4)"] })).toBe("allow");
    expect(ask({ [`${M}mac`]: "allow", [`${M}mac/Bank`]: "deny" }, { ...safari, program: ["(window 4)"] })).toBe("deny");
    expect(ask({ [`${M}ofers.pc/Bank`]: "deny", Safari: "allow" }, { ...safari, program: ["(window 4)"] })).toBe("allow +line");
  });

  it("answers a call that names nothing on the machine by the rule about all of it", () => {
    expect(resolveResource({ [`${M}mac`]: "deny" }, TOOL_SPEC_BY_NAME.get("write_clipboard"), { machine: ["Mac"] }, there).decision).toBe("deny");
    expect(resolveResource({ [`${M}mac`]: "deny" }, TOOL_SPEC_BY_NAME.get("read_clipboard"), { machine: ["Mac"] }, there).decision).toBe("deny");
    expect(resolveResource({ [`${M}mac`]: "deny" }, TOOL_SPEC_BY_NAME.get("read_clipboard"), { machine: ["desk"] }, HERE).decision).toBeUndefined();
  });
});

describe("what an answer about another machine is kept at", () => {
  const there = placesOn(HERE, { machine: mac, device: "" });

  it("offers the file, its folder, the machine and anywhere, by id and read by name", () => {
    expect(placeWidthsOf("path", "/Users/me/notes/a.md", there)).toEqual([
      { width: "this", place: `${M}id-mac/Users/me/notes/a.md`, label: `${M}Mac/Users/me/notes/a.md` },
      { width: "folder", place: `${M}id-mac/Users/me/notes`, label: `${M}Mac/Users/me/notes` },
      { width: "machine", place: `${M}id-mac`, label: `${M}Mac` },
      { width: "anywhere", place: "**" },
    ]);
    expect(placeWidthsOf("path", "/Users/me/work/src/a.ts", there)[0]!.place).toBe(`${M}id-mac/$PROJECT/src/a.ts`);
  });

  it("every width it offers settles the same call, and no call here", () => {
    const rules = [`${M}mac`, "**/*.md"];
    const call = "/Users/me/notes/a.md";
    for (const width of answerPlacesOf("path", [call], { ...there, rules, asked: "**/*.md" })) {
      const map: Record<string, PermissionSetMode> = { [rules[0]!]: "ask", [rules[1]!]: "ask" };
      for (const place of [width.place, ...(width.also ?? [])]) map[place] = "allow";
      expect(resolvePlace(map, "path", call, there)?.decision, width.width).toBe("allow");
      if (width.width !== "rule" && width.width !== "anywhere") expect(resolvePlace(map, "path", "C:/work/notes/a.md", HERE)?.decision, width.width).toBe("ask");
    }
  });

  it("settles a call here past a rule about this machine without opening the rest of it", () => {
    const rules = [`${M}localhost`];
    const [width] = answerPlacesOf("path", ["src/a.ts"], { ...HERE, rules });
    const map: Record<string, PermissionSetMode> = { [rules[0]!]: "ask" };
    for (const place of [width!.place, ...(width!.also ?? [])]) map[place] = "allow";
    expect(resolvePlace(map, "path", "src/a.ts", HERE)?.decision).toBe("allow");
    expect(resolvePlace(map, "path", "src/b.ts", HERE)?.decision).toBe("ask");
  });
});
