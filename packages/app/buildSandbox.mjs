/**
 * Put what holds an agent's commands on Windows (decision 0036) in `dist/sandbox/`: Microsoft MXC's
 * launcher, `wxc-exec.exe`, and its licence, out of the `@microsoft/mxc-sdk` package as installed. The
 * installer ships it as `resources/sandbox`, JaiRA for Windows as `engine\\sandbox`, where `mxcLauncher`
 * (`packages/runtime/src/mxc.ts`) looks. It runs by itself: nothing else of the package is shipped, its
 * Linux and WSL parts included, and nothing of it is loaded into JaiRA.
 *
 * Windows only: elsewhere there is nothing to put, and the settings say the sandbox is not to be had.
 *
 *   node packages/app/buildSandbox.mjs
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, "..", "..", "node_modules", "@microsoft", "mxc-sdk");
export const SANDBOX_OUT = join(here, "dist", "sandbox");

/** Copy it into `out`; whether there is one there now. */
export function buildSandbox(out = SANDBOX_OUT, arch = process.arch) {
  if (process.platform !== "win32") return false;
  const launcher = join(source, "bin", arch, "wxc-exec.exe");
  if (!existsSync(launcher)) throw new Error(`buildSandbox: ${launcher} is not there: run npm install`);
  mkdirSync(out, { recursive: true });
  for (const [from, to] of [
    [launcher, join(out, "wxc-exec.exe")],
    [join(source, "LICENSE.md"), join(out, "LICENSE.md")],
  ]) {
    // A command held by it now keeps it open, and the same file needs no copying.
    if (existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
    copyFileSync(from, to);
  }
  return true;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildSandbox();
