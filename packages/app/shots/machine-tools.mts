/**
 * An agent's tools pointed at another machine (decision 0037), in Electron's window and in JaiRA for
 * Windows on one world. "Another machine" is a second base root on this computer, run by the npm
 * `jaira serve` and paired on loopback. A real agent is asked to write a file there, then to copy one there
 * with the shell: each window shows the card that asks, which must say which machine; one is answered in
 * each, and the files are looked for on the other machine alone.
 *
 *   npm --workspace @jaira/app run build && (cd packages/cli && node build.mjs)
 *   npm --workspace @jaira/windows run start          # leave running: Metro, on this checkout
 *   npx tsx packages/app/shots/machine-tools.mts      # claude-cli/haiku: this rig spends a little
 *   npx tsx packages/app/shots/machine-tools.mts --electron
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "./driver.mjs";
import { NativeApp } from "./nativeDriver.mjs";
import { pairWithServer, serverOnTailnet } from "./pairLoopback.mjs";
import { drawn, says, settle } from "./parityWorld.mjs";
import { buildWorld } from "./world.mjs";

const OUT = join(import.meta.dirname, "out", "machine-tools");
const WORLD = join(tmpdir(), "jaira-machine-tools");
const CLI = join(import.meta.dirname, "..", "..", "cli", "dist", "cli.mjs");
const REMOTE = "git@github.com:ofersadgat/jaira.git";
const THERE = "jaira-machine://mac-mini/$PROJECT";
const overrides = { model: "claude-cli/haiku", permissionSet: { layers: ["$/permission-sets/ask-first"] } };
const git = (cwd: string, ...args: string[]): void => void execFileSync("git", args, { cwd, stdio: "ignore" });

async function main(): Promise<void> {
  process.env["JAIRA_REACH"] = "loopback";
  const world = buildWorld(WORLD);
  const [other, clone] = [join(WORLD, "other-home"), join(WORLD, "other-clone")];
  for (const dir of [other, clone]) mkdirSync(dir, { recursive: true });
  for (const dir of [world.project, clone]) {
    git(dir, "init", "-q");
    git(dir, "remote", "add", "origin", REMOTE);
  }
  mkdirSync(join(clone, "build"));
  writeFileSync(join(clone, "notes.txt"), "THEIR NOTES\n");
  const jaira = (...args: string[]): string => execFileSync(process.execPath, [CLI, "--home", other, ...args], { encoding: "utf8", env: process.env });
  jaira("init", "--project", clone);
  const server = spawn(process.execPath, [CLI, "--home", other, "serve"], { env: process.env, stdio: "ignore" });
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    console.log(`machine-tools: ${ok ? "PASS" : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
  };
  let app: App | undefined;
  let native: NativeApp | undefined;
  try {
    for (let i = 0; i < 60; i += 1) {
      try {
        if ((JSON.parse(jaira("server", "status")) as { running?: boolean }).running === true) break;
      } catch {
        // Not up yet.
      }
      await settle(500);
    }
    jaira("machine", "rename", "mac-mini");
    // Open there, so that machine can say where its copy of this project is.
    jaira("board", "--project", clone);
    serverOnTailnet(jaira);
    const e = (app = await App.launch(world, { out: OUT, port: 9293, width: 1280, height: 900 }));
    await e.until(drawn, "Electron's window to draw");
    await e.ipc("machines:rename", { label: "desk" });
    await pairWithServer(e, jaira);

    type Asked = { requestId: string; taskId?: string };
    const ask = async (title: string, message: string): Promise<{ taskId: string; pending: () => Promise<Asked[]> }> => {
      const { taskId } = await e.ipc<{ taskId: string }>("task:create", { title, workflow: "session", inputs: { message, improve: false }, conversation: true });
      await e.ipc("task:start", { taskId, overrides });
      const pending = async (): Promise<Asked[]> => (await e.ipc<Asked[]>("approval:pending", undefined)).filter((p) => p.taskId === taskId);
      for (let i = 0; i < 240 && (await pending()).length === 0; i++) await settle(500);
      const first = await pending();
      if (first.length === 0) throw new Error(`the agent did not ask: ${JSON.stringify(await e.ipc<unknown>("task:detail", { taskId })).slice(-2500)}`);
      console.log(`machine-tools: asked ${JSON.stringify(first).slice(0, 1800)}`);
      return { taskId, pending };
    };
    const openIn = async (title: string, until: string): Promise<void> => {
      await e.clickText("Chat");
      for (let i = 0; !(await e.evaluate<boolean>(says(until))); i++) {
        if (i > 15) throw new Error(`Electron's window does not open "${title}"`);
        const at = await e.evaluate<{ x: number; y: number } | null>(
          `(() => { const hit = [...document.querySelectorAll("*")].filter((n) => n.children.length === 0 && (n.textContent || "").trim() === ${JSON.stringify(title)})[0]; if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
        );
        if (at !== null) await e.clickAt(at.x, at.y);
        await settle(1000);
      }
      await settle(1200);
    };
    const press = async (find: string): Promise<void> => {
      const at = await e.evaluate<{ x: number; y: number } | null>(`(() => { const n = ${find}; if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (at === null) throw new Error(`nothing to press: ${find}`);
      // As a mouse does it: over the thing first.
      await e.hover(at.x, at.y);
      await settle(250);
      await e.clickAt(at.x, at.y);
      await settle(600);
    };
    const answered = async (one: { pending: () => Promise<Asked[]> }): Promise<void> => {
      for (let i = 0; i < 40 && (await one.pending()).length > 0; i++) await settle(250);
    };
    const made = async (path: string): Promise<boolean> => {
      for (let i = 0; i < 80 && !existsSync(path); i++) await settle(250);
      return existsSync(path);
    };

    const known = async (): Promise<boolean> => (await e.ipc<{ project: string }[]>("project:list", undefined)).some((p) => p.project.startsWith("jaira-machine://"));
    for (let i = 0; i < 40 && !(await known()); i++) await settle(250);
    check(await known(), "the other machine's copy of the project is known here");
    // A file written there: asked in both windows, answered in Electron.
    const write = await ask("Write there", `Call the write_file tool of the jaira server exactly once, with path "${THERE}/build/hello.txt" and content "HELLO". Use that path exactly as written; it is an address on another machine and the tool takes it. Then reply with the single word DONE. Use no other tool and do not try again.`);
    await openIn("Write there", "Write files");
    await e.shot("1-write-electron", undefined, false);
    check(await e.evaluate<boolean>(says("on mac-mini")), "Electron's card says which machine");
    // Tall, so that no card scrolls: after a scroll the native places can be the old ones, and a press lands beside.
    const n = process.argv.includes("--electron") ? undefined : (native = await NativeApp.launch(world, { out: OUT, width: 1280, height: 1350 }));
    const onIt = async (): Promise<string[]> => JSON.parse(await n!.evaluate<string>(`(function(){var out=[],h=globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;h.renderers.forEach(function(_,id){h.getFiberRoots(id).forEach(function(r){var s=[r.current];while(s.length){var f=s.pop();if(f.sibling)s.push(f.sibling);if(f.child)s.push(f.child);if(f.tag===6&&String(f.memoizedProps).indexOf("mac-mini")>=0)out.push(String(f.memoizedProps));}});});return JSON.stringify(out);})()`)) as string[];
    if (n !== undefined) {
      await n.says("Chat", 90);
      await n.press({ text: "Chat" });
      await n.press({ text: "Write there" });
      await n.says("Write files", 40);
      await settle(1500);
      await n.shot("1-write-native");
      const words = await onIt();
      check(words.some((each) => each.includes("on mac-mini")), `the native card says which machine (${JSON.stringify(words.slice(0, 6))})`);
    }
    await press(`[...document.querySelectorAll("[aria-label]")].filter((n) => n.getAttribute("aria-label").startsWith("Allow, ")).pop()`);
    await answered(write);
    check(await made(join(clone, "build", "hello.txt")), "allowed in Electron, the file is written there");
    check(!existsSync(join(world.project, "build", "hello.txt")), "and not here");

    // A command run there, answered in the native window.
    const copy = await ask("Copy there", `Call the shell tool of the jaira server exactly once, with command "Copy-Item notes.txt build/copy.txt" and cwd "${THERE}". Use that cwd exactly as written; it is an address on another machine and the tool takes it. Then reply with the single word DONE. Use no other tool and do not try again.`);
    await openIn("Copy there", "Write files");
    await e.shot("2-copy-electron", undefined, false);
    check(await e.evaluate<boolean>(says("on mac-mini")), "Electron's card for a command says which machine");
    if (n !== undefined) {
      await n.press({ text: "Copy there" });
      await n.says("Read files", 40);
      await settle(1500);
      await n.shot("2-copy-native");
      const row = (await onIt()).filter((each) => each.includes("on mac-mini"));
      check(row.length > 1, `the native card for a command says it of each row (${JSON.stringify(row.slice(0, 6))})`);
      // What the place can be widened to.
      await n.press({ text: row.at(-1)!, nth: -1 });
      await settle(500);
      await n.shot("3-widths-native");
      const widths = (await onIt()).filter((each) => /mac-mini$/.test(each));
      check(widths.includes("anywhere on mac-mini"), `it can be widened to the whole of that machine (${JSON.stringify([...new Set(widths)])})`);
      await n.key(27);
      await n.press({ label: "Allow, ", starts: true });
    } else await press(`[...document.querySelectorAll("[aria-label]")].filter((n) => n.getAttribute("aria-label").startsWith("Allow, ")).pop()`);
    await answered(copy);
    const copied = join(clone, "build", "copy.txt");
    check((await made(copied)) && readFileSync(copied, "utf8").includes("THEIR NOTES"), "allowed, the command is run there");
    await settle(4000);
    await e.shot("4-done-electron", undefined, false);
    await n?.shot("4-done-native");

    // Answered, the card opens again from its row in the work: still about that machine.
    check(!(await e.evaluate<boolean>(says("on mac-mini"))), "the answered card is gone from Electron's window");
    // The turn's own work; the last one is "Every step".
    await press(`document.querySelector('[aria-label="Show steps"]')`);
    await press(`[...document.querySelectorAll("*")].filter((n) => n.children.length === 0 && (n.textContent || "").trim() === "Approved").pop()`);
    await e.shot("5-reopened-electron", undefined, false);
    check(await e.evaluate<boolean>(says("on mac-mini")), "opened again in Electron, it says which machine");
    if (n !== undefined) {
      await n.press({ label: "Show steps", nth: 0 });
      await settle(800);
      await n.press({ text: "Approved", nth: -1 });
      await settle(1000);
      await n.shot("5-reopened-native");
      const again = (await onIt()).filter((each) => each.includes("on mac-mini"));
      check(again.length > 0, `opened again in the native window, it says which machine (${JSON.stringify(again.slice(0, 4))})`);
    }
    const kept = (await e.ipc<{ runtime?: Record<string, string> }>("permissionSets:stack", { taskId: copy.taskId, permissionSet: overrides.permissionSet })).runtime ?? {};
    console.log(`machine-tools: this conversation keeps ${JSON.stringify(kept)}`);
    if (n !== undefined) check(n.complaints.length === 0, `the native window complained of nothing (${n.complaints.slice(0, 3).join(" | ")})`);
  } catch (error) {
    await native?.shot("failed-native").catch(() => undefined);
    await app?.shot("failed-electron", undefined, false).catch(() => undefined);
    throw error;
  } finally {
    native?.close();
    await app?.close();
    try {
      jaira("server", "stop");
    } catch {
      server.kill();
    }
  }
  console.log(`machine-tools: ${failures.length === 0 ? "every check passed" : `${failures.length} failed`}`);
  if (failures.length > 0) process.exitCode = 1;
}

await main();
