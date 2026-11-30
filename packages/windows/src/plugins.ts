import { DeviceEventEmitter } from "react-native";
import type { PluginId, PluginStatus, PushMessage } from "@jaira/shared/browser";
import { host, log } from "./host";
import { baseDir, findOwnCommand, jairaCommand } from "./localEngine";

/**
 * The downloadable plugins (decision 0011 §6) for JaiRA for Windows: the store every JaiRA on this
 * machine shares under the base root, worked through the installed `jaira` command
 * (`jaira plugin list | install | remove`, `packages/cli/src/cli.ts`) — the same store and the same
 * downloads as the desktop's Connections page, which drives it in its own process (`desktop.ts`,
 * `installPlugin`). A download's progress is the command's stderr ("fetching <package> (n/total)"),
 * and its failure is kept on the plugin's row, as the desktop keeps it.
 */
const progress = new Map<PluginId, { done: number; total: number }>();
const errors = new Map<PluginId, string>();
let last: PluginStatus[] = [];
let nextRun = 0;

type Push = (message: PushMessage) => void;

async function run(args: string, onErr?: (text: string) => void): Promise<string> {
  const id = ++nextRun;
  const sub = onErr === undefined ? undefined : DeviceEventEmitter.addListener("jairaCommandOutput", (e: { id: number; text: string }) => e.id === id && onErr(e.text));
  try {
    await findOwnCommand();
    const result = await host.runCommand(id, jairaCommand(args), await baseDir());
    if (result.exitCode !== 0) {
      const said = result.stderr.trim().split(/\r?\n/).filter((l) => l !== "").at(-1) ?? `exit code ${result.exitCode}`;
      throw new Error(said.replace(/^error:\s*/i, ""));
    }
    return result.stdout;
  } finally {
    sub?.remove();
  }
}

function withLive(statuses: PluginStatus[]): PluginStatus[] {
  return statuses.map((status) => {
    const p = progress.get(status.id);
    const e = errors.get(status.id);
    return { ...status, ...(p !== undefined ? { progress: p } : {}), ...(e !== undefined ? { error: e } : {}) };
  });
}

export async function pluginList(): Promise<PluginStatus[]> {
  last = JSON.parse(await run("plugin list")) as PluginStatus[];
  return withLive(last);
}

export async function pluginInstall(id: PluginId, push: Push): Promise<PluginStatus[]> {
  if (progress.has(id)) return withLive(last);
  errors.delete(id);
  progress.set(id, { done: 0, total: 0 });
  const publish = (): void => push({ type: "plugin:changed", plugins: withLive(last) } as PushMessage);
  publish();
  try {
    await run(`plugin install ${id}`, (text) => {
      for (const line of text.split(/\r?\n/)) {
        const m = /\((\d+)\/(\d+)\)\s*$/.exec(line);
        if (m === null) continue;
        progress.set(id, { done: Number(m[1]) - 1, total: Number(m[2]) });
        publish();
      }
    });
    log(`plugins: installed ${id}`);
  } catch (e) {
    errors.set(id, (e as Error).message);
    log(`plugins: ${id} did not install`, e);
  } finally {
    progress.delete(id);
  }
  const statuses = await pluginList().catch(() => withLive(last));
  push({ type: "plugin:changed", plugins: statuses } as PushMessage);
  return statuses;
}

export async function pluginRemove(id: PluginId, push: Push): Promise<PluginStatus[]> {
  await run(`plugin remove ${id}`);
  errors.delete(id);
  const statuses = await pluginList();
  push({ type: "plugin:changed", plugins: statuses } as PushMessage);
  return statuses;
}
