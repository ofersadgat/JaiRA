/**
 * ADDRESSES: a place on another machine, written where a path is written (decision 0037).
 *
 *     jaira-machine://mac/Users/me/app          a folder on the machine called `mac`
 *     jaira-machine://desk2/C:/work/app         one on a Windows machine
 *     jaira-machine://mac/~/notes               under the person's home there
 *     jaira-machine://localhost                 this machine, all of it
 *     jaira-machine://iphone-16.mac/com.x.shop  an app on a phone the machine `mac` holds
 *     jaira-machine://*.mac                     every device on that machine (a rule's)
 *
 * The scheme is the one a workspace on another machine is keyed by (`remoteProjectKey`), and that form —
 * the machine's id, then the whole directory percent-encoded — reads as an address too.
 *
 * What a text is, is told from its shape alone ({@link readAddress}): a scheme is two letters or more, so
 * `C:/work` and `C://work` are a drive; `\\nas\share` and `//nas/share` stay network shares. A scheme
 * nobody here knows is REFUSED rather than read as a path, since `file:///etc/passwd` joined to the
 * project's folder is a different file from the one that was asked for.
 *
 * Read by hand and never through `URL`: a path may hold `#`, `?`, `%` and spaces, and is taken as written.
 *
 * Pure. Which machines there are is handed in ({@link MachineDirectory}).
 */
import { PHONE_TOOLS } from "./phones";
import { isAbsolutePath } from "./scopes";

export const MACHINE_SCHEME = "jaira-machine";
const PREFIX = `${MACHINE_SCHEME}://`;
/** The host that is this machine, whichever machine reads it. */
export const THIS_MACHINE = "localhost";

/** What a text names, told from its shape. `rest` is what follows the host, its leading slash kept. */
export type AddressText =
  | { kind: "plain"; text: string }
  | { kind: "site"; text: string }
  | { kind: "machine"; host: string; rest: string }
  | { kind: "refused"; reason: string };

/** Two letters or more: one letter and a colon is a drive. */
const SCHEME = /^([a-z][a-z0-9+.-]+):\/\/([^/\\]*)([/\\][\s\S]*)?$/i;

export function readAddress(text: string): AddressText {
  const written = text.trim();
  const parts = SCHEME.exec(written);
  if (parts === null) return { kind: "plain", text: written };
  const scheme = parts[1]!.toLowerCase();
  if (scheme === "http" || scheme === "https") return { kind: "site", text: written };
  if (scheme !== MACHINE_SCHEME) return { kind: "refused", reason: `'${scheme}://' is no address JaiRA reads: write a path, or ${PREFIX}<machine>/<path> for one on another machine` };
  const host = decoded(parts[2]!).trim().toLowerCase();
  if (host === "") return { kind: "refused", reason: `'${written}' names no machine: write ${PREFIX}<machine>/<path>` };
  const rest = parts[3] ?? "";
  // A workspace's key holds its whole directory as ONE encoded segment (`remoteProjectKey`).
  const one = rest.slice(1);
  if (/%(2f|3a|5c)/i.test(one) && !/[/\\]/.test(one)) {
    const dir = decoded(one);
    if (isAbsolutePath(dir)) return { kind: "machine", host, rest: dir.startsWith("/") ? dir : `/${dir}` };
  }
  return { kind: "machine", host, rest };
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Whether a text is an address of a machine, by its scheme. */
export const isMachineAddress = (text: string): boolean => text.trim().slice(0, PREFIX.length).toLowerCase() === PREFIX;

/**
 * The PATH an address names on its machine: `/Users/me`, `C:/work`, `~/notes`, `$PROJECT/src`. The slash
 * that ends the host is part of a Unix path and of nothing else. Empty for the machine itself.
 */
export function pathOfRest(rest: string): string {
  const path = rest.replace(/\\/g, "/");
  if (path === "/" || path === "") return "";
  const inner = path.slice(1);
  // A drive, a named place, or a pattern that is of no one folder (`**/.env`, `*.pem`).
  if (/^([a-z]:(\/|$)|~(\/|$)|\$[A-Z_]+(\/|$)|\*\*(\/|$))/.test(inner) || /^[A-Z]:(\/|$)/.test(inner) || (/[*?{]/.test(inner) && !inner.includes("/"))) return inner;
  return path;
}

/** What an address names when it is no path: an app, a service. */
export const nameOfRest = (rest: string): string => rest.replace(/^[/\\]+/, "").replace(/[/\\]+$/, "");

/** An address: the machine's host, and a path or a name on it. */
export function machineAddress(host: string, inner?: string): string {
  const at = `${PREFIX}${host}`;
  return inner === undefined || inner === "" ? at : `${at}${inner.startsWith("/") ? "" : "/"}${inner}`;
}

// --- which machines there are ----------------------------------------------------------------------

/** Where the named places a rule may start from (`~`, `$PROJECT`) are on one machine. */
export type MachineFolders = Partial<Record<"$PROJECT" | "$WORKTREE" | "$AGENT_WORKSPACE" | "$TEMP" | "~", string>>;

/** One machine an address can name. */
export interface AddressedMachine {
  id: string;
  /** What the person calls it, in Settings → Machines. */
  name: string;
  /** This machine. */
  here?: true;
  /** `windows`, `macos` or `linux`: the language a command line is read in there. */
  os?: string;
  /** Why nothing can run there now ("mac is offline"). */
  away?: string;
  /** Where `~` and the project are there. Without a home nothing is judged there: rules about `~` would say nothing. */
  folders?: MachineFolders;
  /** The phones it holds (decision 0039), as last heard: what an agent is told it can name. Never why a call is refused. */
  phones?: readonly { name: string; title: string }[];
}

/** The machines this engine knows. */
export interface MachineDirectory {
  self: AddressedMachine;
  /** This machine's own, and every paired one. */
  all(): readonly AddressedMachine[];
}

/** Machines called `host`, by id or by name: two when two share a name. */
export function machinesCalled(host: string, machines: MachineDirectory | undefined): AddressedMachine[] {
  const want = host.toLowerCase();
  if (want === THIS_MACHINE) return [machines?.self ?? { id: THIS_MACHINE, name: THIS_MACHINE, here: true }];
  const all = machines === undefined ? [] : [machines.self, ...machines.all().filter((each) => each.id !== machines.self.id)];
  const byId = all.filter((each) => each.id.toLowerCase() === want);
  return byId.length > 0 ? byId : all.filter((each) => each.name.trim().toLowerCase() === want);
}

/** A point calls and rules compare at: a machine, or a device on one. */
export interface MachinePoint {
  machine: AddressedMachine;
  /** The device's name; empty for the machine itself. */
  device: string;
}

/**
 * The machines a host names: `mac`, or `iphone-16.mac` for a device on it. A name may hold dots itself
 * (`ofers-mac.local`), so the whole host is tried first, then each shorter end of it.
 */
export function pointsOf(host: string, machines: MachineDirectory | undefined): MachinePoint[] {
  const whole = machinesCalled(host, machines);
  if (whole.length > 0) return whole.map((machine) => ({ machine, device: "" }));
  for (let at = host.indexOf("."); at > 0; at = host.indexOf(".", at + 1)) {
    const found = machinesCalled(host.slice(at + 1), machines);
    if (found.length > 0) return found.map((machine) => ({ machine, device: host.slice(0, at).toLowerCase() }));
  }
  return [];
}

/** The host an address to a point is written with: the id, which a rename does not change. */
export const hostOfPoint = ({ machine, device }: MachinePoint): string => `${device === "" ? "" : `${device}.`}${machine.here === true ? THIS_MACHINE : machine.id}`;

/** A point as a person reads it. */
export const namePoint = ({ machine, device }: MachinePoint): string => (device === "" ? machine.name : `${device} on ${machine.name}`);

/** An address with its machine's id put back to its name, for a person to read; any other text as it is. */
export function addressForPeople(text: string, machines: MachineDirectory | undefined): string {
  const read = readAddress(text);
  if (read.kind !== "machine") return text;
  const point = pointsOf(read.host, machines)[0];
  return point === undefined ? text : machineAddress(`${point.device === "" ? "" : `${point.device}.`}${point.machine.here === true ? THIS_MACHINE : point.machine.name}`, read.rest);
}

// --- which machine a call is on ----------------------------------------------------------------------

/** What says where a call acts: its path arguments, a command's `cwd`, a System tool's `machine`. */
export interface AddressedTool {
  name: string;
  category?: string;
  pathArgs?: readonly string[];
}

/** Whether a point is this machine itself: neither another one, nor a phone it holds. */
export const isHere = ({ machine, device }: MachinePoint): boolean => machine.here === true && device === "";

/** The tools that act on a machine, and so on another one. The rest act on a site, a forge or a task. */
export const actsOnMachine = (tool: AddressedTool | undefined): boolean => tool !== undefined && (tool.category === "system" || ["read_file", "write_file", "edit", "glob", "grep", "shell"].includes(tool.name));

export type CallMachine =
  /** `input` is the call with every address put to the path it is on that machine. */
  { point: MachinePoint; input: unknown } | { refused: string };

/**
 * The machine a call acts on. Undefined when it names none, which is this one. Refused, in words the
 * agent can act on: a scheme nobody reads, a machine that is not paired, one name two machines have, and
 * a call that names places on two machines, which no one machine could carry out.
 */
export function machineOfCall(tool: AddressedTool | undefined, input: unknown, machines: MachineDirectory | undefined): CallMachine | undefined {
  if (!actsOnMachine(tool) || input === null || typeof input !== "object" || Array.isArray(input)) return undefined;
  const args = input as Record<string, unknown>;
  const out: Record<string, unknown> = { ...args };
  let point: MachinePoint | undefined;
  let bare: string | undefined;
  let refused: string | undefined;
  const take = (text: string, whole = ""): string => {
    const read = readAddress(text);
    if (read.kind === "refused") refused ??= read.reason;
    if (read.kind === "site") refused ??= `'${read.text}' is a web address, and ${tool!.name} acts on files and machines`;
    if (read.kind === "plain") bare ??= text;
    if (read.kind !== "machine") return text;
    const found = pointsOf(read.host, machines);
    if (found.length === 0) refused ??= `no machine called '${read.host}' is paired with this one${known(machines)}`;
    else if (found.length > 1) refused ??= `two paired machines are called '${read.host}': name one by its id, ${found.map((each) => each.machine.id).join(" or ")}`;
    else if (point !== undefined && hostOfPoint(point) !== hostOfPoint(found[0]!)) refused ??= `one call acts on one machine, and this names ${namePoint(point)} and ${namePoint(found[0]!)}`;
    else point = found[0]!;
    const inner = pathOfRest(read.rest);
    // `mac/` is the top of its disk, and `mac` alone the machine: its home, for a command to start in.
    const path = inner !== "" ? inner : read.rest !== "" ? "/" : whole;
    const machine = found[0]?.machine;
    const out = expandFolder(path, machine?.folders);
    // A named start nobody can say the place of is no path there: sent as it is, it would be some folder of that name.
    const start = NAMED_START.exec(out)?.[1];
    if (start !== undefined && machine?.away === undefined && machine?.folders?.["~"] !== undefined)
      refused ??= start === "$PROJECT" ? `${machine.name} has no one folder of this project open: open it there, or write the folder itself, as ${machineAddress(machine.name, "~/<path>")}` : `${start} is no folder JaiRA knows on ${machine.name}: write the folder itself`;
    return out;
  };
  if (tool!.category === "system" && typeof args["machine"] === "string" && args["machine"].trim() !== "") {
    const said = args["machine"].trim();
    // Its name alone says as much as its address.
    const at = readAddress(said).kind === "plain" ? machineAddress(said) : said;
    const read = readAddress(at);
    take(at);
    if (read.kind === "machine" && nameOfRest(read.rest) !== "") refused ??= `'machine' names a machine, and '${said}' a place on one`;
    delete out["machine"];
  }
  for (const name of tool!.name === "shell" ? ["cwd"] : (tool!.pathArgs ?? [])) {
    const value = args[name];
    // Only a path argument is read: a file's TEXT may hold an address and is not one.
    if (typeof value === "string") {
      out[name] = take(value, tool!.name === "shell" ? "~" : "");
      if (out[name] === "" && isMachineAddress(value)) refused ??= `'${value.trim()}' names a machine and no path on it`;
    }
    else if (Array.isArray(value)) out[name] = value.map((each) => (typeof each === "string" ? take(each) : each));
  }
  if (refused !== undefined) return { refused };
  if (point === undefined) return undefined;
  // A System tool's paths are on the machine it names; a file tool's bare path is here, whatever is beside it.
  if (bare !== undefined && !isHere(point) && tool!.category !== "system") return { refused: `one call acts on one machine, and this names ${namePoint(point)} and '${bare}' here` };
  if (point.machine.here !== true && point.machine.away !== undefined) return { refused: point.machine.away };
  if (point.device !== "") {
    if (!PHONE_TOOLS.includes(tool!.name)) return { refused: `${tool!.name} does not act on a phone, and '${point.device}' is one on ${point.machine.here === true ? "this machine" : point.machine.name}: what does is ${PHONE_TOOLS.join(", ")}` };
  } else if (point.machine.here !== true && point.machine.folders?.["~"] === undefined) return { refused: `${point.machine.name} has not said where its folders are: try again in a moment` };
  return { point, input: out };
}

const NAMED_START = /^(~|\$[A-Z_]+)(?=\/|$)/;

/** A path's named start (`~`, `$PROJECT`) replaced by where that is, when it is known. */
function expandFolder(path: string, folders: MachineFolders | undefined): string {
  const start = NAMED_START.exec(path)?.[1];
  const at = start === undefined ? undefined : folders?.[start as keyof MachineFolders];
  return at === undefined ? path : `${at}${path.slice(start!.length)}`;
}

function known(machines: MachineDirectory | undefined): string {
  const names = (machines?.all() ?? []).filter((each) => each.id !== machines!.self.id).map((each) => each.name);
  return names.length === 0 ? "; none is" : `; paired: ${names.join(", ")}`;
}
