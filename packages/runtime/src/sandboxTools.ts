/**
 * How a script in the sandbox asks for what the sandbox never lets it do itself (decision 0036): ending
 * another program, a service, the registry, a file or site its permission set asks about. It runs
 * `jaira-tool <tool> <name>=<value> …`, and JaiRA runs that tool, outside, as if the agent had called it:
 * the same permission set, the same questions to the person, the same tool.
 *
 * The two talk through a folder made for this one command: the script writes a request in `ask`, and reads
 * the answer in `answer`, which it cannot write — so nothing it does there can lead JaiRA's own writing
 * somewhere else. A folder, and not a connection, since that needs none of the command's limits opened. It is
 * in JaiRA's own system folder, which no other script can read.
 *
 * A request is one tool's name, then `name=value` a line — or JSON, `{"tool", "input"}` — so a program can
 * write one without the command: to a file of another name first, then renamed to `<id>.ask`.
 */
import { randomBytes } from "node:crypto";
import { constants, mkdirSync, promises as fs, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "@declarative-ai/log";
import { normalizePath, TOOL_SPEC_BY_NAME } from "@jaira/shared";

const log = createLogger("jaira.runtime.sandbox");

/** The command's name, on the script's PATH. */
export const TOOL_COMMAND = "jaira-tool";
/** The variable that says where the folder is. */
export const TOOL_FOLDER = "JAIRA_TOOLS";

/** How often the folder is looked in: Windows does not promise to tell of every file made. */
const LOOK_MS = 60;
/** The largest request read. */
const REQUEST_LIMIT = 4_000_000;
/** How many requests are run at once, for a script that writes them in a loop. */
const AT_ONCE = 4;

/** Not a script's to ask for: a shell inside the shell, whose own line was already judged. */
const NOT_ASKED = new Set(["shell"]);

export interface ToolDoor {
  /** The folder, which the script may read. */
  folder: string;
  /** The folder in it the script writes its requests to. */
  asks: string;
  /** What its environment gains. */
  env(env: Readonly<Record<string, string>>): Record<string, string>;
  close(): void;
}

export interface ToolDoorOptions {
  /** A folder no script can read. */
  privateDir: string;
  /** Run one tool as the agent would have, gate and all. What it throws is said to the script. */
  call(tool: string, input: Record<string, unknown>): Promise<unknown>;
}

/** Whether a script may ask for a tool of this name at all; whether it gets it, the permission set says. */
export const mayBeAsked = (tool: string): boolean => TOOL_SPEC_BY_NAME.has(tool) && !NOT_ASKED.has(tool);

/** A request as a script wrote it. */
export function requestOf(text: string): { tool: string; input: Record<string, unknown> } {
  const said = text.replace(/^\uFEFF/, "");
  if (said.trimStart().startsWith("{")) {
    const { tool, input = {} } = JSON.parse(said) as { tool?: unknown; input?: unknown };
    if (typeof tool !== "string" || input === null || typeof input !== "object" || Array.isArray(input)) throw new Error('a request in JSON is {"tool": "<name>", "input": {…}}');
    return { tool, input: input as Record<string, unknown> };
  }
  const [tool = "", ...lines] = said.split(/\r?\n/).filter((line) => line !== "");
  const input: Record<string, unknown> = {};
  for (const line of lines) {
    const at = line.indexOf("=");
    if (at < 1) throw new Error(`'${line}' is not <name>=<value>`);
    input[line.slice(0, at)] = valueOf(line.slice(at + 1));
  }
  return { tool: tool.trim(), input };
}

/** A number, a truth value, a list or an object as JSON writes it; anything else is text. */
function valueOf(text: string): unknown {
  if (!/^(-?\d+(\.\d+)?|true|false|null|[[{][^]*)$/.test(text)) return text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** The command, in the languages Windows always has. It waits for as long as a person takes to answer. */
const CLIENT = `$ErrorActionPreference = 'Stop'
$d = $env:${TOOL_FOLDER}; $id = [guid]::NewGuid().ToString('N')
if ($args.Count -eq 0) { [Console]::Error.WriteLine('usage: ${TOOL_COMMAND} <tool> [<name>=<value> ...], or ${TOOL_COMMAND} <tool> json with the input as JSON on stdin'); exit 2 }
if ($args.Count -eq 2 -and $args[1] -eq 'json') { $said = '{"tool":"' + $args[0] + '","input":' + [Console]::In.ReadToEnd() + '}' } else { $said = $args -join "\`n" }
[IO.File]::WriteAllText("$d\\ask\\$id.tmp", $said); [IO.File]::Move("$d\\ask\\$id.tmp", "$d\\ask\\$id.ask")
$yes = "$d\\answer\\$id.yes"; $no = "$d\\answer\\$id.no"
while ($true) {
  if ([IO.File]::Exists($yes)) { $o = [Console]::OpenStandardOutput(); $b = [IO.File]::ReadAllBytes($yes); $o.Write($b, 0, $b.Length); $o.Flush(); [Console]::WriteLine(); exit 0 }
  if ([IO.File]::Exists($no)) { [Console]::Error.WriteLine([IO.File]::ReadAllText($no)); exit 1 }
  Start-Sleep -Milliseconds 50
}
`;
const STARTER = `@powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0client.ps1" %*\r\n`;

/** Open the door for one command. */
export function openToolDoor({ privateDir, call }: ToolDoorOptions): ToolDoor {
  const folder = normalizePath(join(privateDir, `tools-${randomBytes(8).toString("hex")}`));
  const asks = `${folder}/ask`;
  const answers = `${folder}/answer`;
  mkdirSync(asks, { recursive: true });
  mkdirSync(answers);
  writeFileSync(`${folder}/client.ps1`, CLIENT);
  writeFileSync(`${folder}/${TOOL_COMMAND}.cmd`, STARTER);

  let closed = false;
  let running = 0;
  const taken = new Set<string>();
  const answer = async (id: string, ok: boolean, text: string): Promise<void> => {
    if (closed) return;
    // Whole when it appears.
    await fs.writeFile(`${answers}/${id}.tmp`, text);
    await fs.rename(`${answers}/${id}.tmp`, `${answers}/${id}.${ok ? "yes" : "no"}`);
  };
  const take = async (id: string): Promise<void> => {
    running += 1;
    try {
      const { tool, input } = requestOf(await requestText(`${asks}/${id}.ask`));
      if (!mayBeAsked(tool)) throw new Error(`JaiRA has no tool '${tool}' a script can ask for`);
      const said = await call(tool, input);
      const failed = said !== null && typeof said === "object" && typeof (said as { error?: unknown }).error === "string" ? (said as { error: string }).error : undefined;
      await answer(id, failed === undefined, failed ?? JSON.stringify(said ?? null));
    } catch (error) {
      await answer(id, false, error instanceof Error ? error.message : String(error)).catch((e: unknown) => {
        if (!closed) log.warn("a script's request could not be answered", { error: e instanceof Error ? e.message : String(e) });
      });
    } finally {
      running -= 1;
    }
  };
  const look = async (): Promise<void> => {
    for (const name of await fs.readdir(asks).catch(() => [] as string[])) {
      const id = /^([A-Za-z0-9_-]{1,64})\.ask$/.exec(name)?.[1];
      if (id === undefined || taken.has(id) || running >= AT_ONCE) continue;
      taken.add(id);
      void take(id);
    }
    if (!closed) timer = setTimeout(() => void look(), LOOK_MS).unref();
  };
  let timer = setTimeout(() => void look(), LOOK_MS).unref();

  return {
    folder,
    asks,
    env: (env) => {
      // Windows takes the name in any case, and a program is given both where two are said.
      const path = Object.keys(env).find((name) => name.toLowerCase() === "path") ?? "PATH";
      return { [path]: `${env[path] ?? ""};${folder.replace(/\//g, "\\")}`, [TOOL_FOLDER]: folder.replace(/\//g, "\\") };
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch {
        // Something the command left still has it open. It holds nothing, and no script can read it.
      }
    },
  };
}

/** One request's text: a plain file of the script's own, never one a link in its place leads to. */
async function requestText(path: string): Promise<string> {
  const stat = await fs.lstat(path);
  if (!stat.isFile() || stat.nlink > 1 || stat.size > REQUEST_LIMIT) throw new Error("the request is not a plain file, or too large");
  const file = await fs.open(path, constants.O_RDONLY);
  try {
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}
