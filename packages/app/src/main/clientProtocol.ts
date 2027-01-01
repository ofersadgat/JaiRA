import { clientScheme, serveClient } from "@mist-weaver-framework/desktop/scheme";
import { clientPolicy } from "@jaira/service";
import type { UiModuleCode } from "@jaira/shared";

/**
 * The One client, served to the window from `app://jaira/` (decision 0015, S1).
 *
 * Not `loadFile`: One has no hash history, so under `file://` its router would read the file's path
 * as the route. A standard, secure scheme gives the page an ordinary origin, absolute `/assets/…`
 * URLs resolve against it, and a path that is not a file falls back to `index.html` the way a static
 * host serves an SPA.
 *
 * The scheme and which file a path means are the framework's (`@mist-weaver-framework/desktop`, as
 * topodiff's window); the content policy a page goes out with is `@jaira/service`'s (`clientFiles.ts`):
 * the engine's listener serves the same client to a browser by the same rules.
 */
export const CLIENT_SCHEME = "app";
export const CLIENT_URL = `${CLIENT_SCHEME}://jaira/`;

/** For `protocol.registerSchemesAsPrivileged`, which Electron accepts once, before `ready`. */
export const CLIENT_SCHEME_PRIVILEGES = clientScheme(CLIENT_SCHEME);

/** Where a task's UI function is served (decision 0035): `/ui-module/<taskId>/<name>.js?project=…&h=<hash>`. */
export const UI_MODULE_PATH = /^\/ui-module\/([^/]+)\/([^/]+)\.js$/;

/**
 * A UI function's frozen CommonJS code, as an ES module the window can `import()` under its own
 * `script-src 'self'` — no eval, no blob. Its `require` is the window's (`__jairaUiRequire`, set by
 * the loader before it imports), which hands out the three modules a UI function may import.
 */
export function uiModuleSource(code: string): string {
  return [
    "const require = globalThis.__jairaUiRequire;",
    "const module = { exports: {} };",
    "const exports = module.exports;",
    code,
    "export default module.exports;",
    "",
  ].join("\n");
}

/**
 * Serve `root` (One's `dist/client`) on the client scheme. Call once, after `app` is ready.
 *
 * `uiModule` reads a task's UI function from the engine (`ui:module`): the code its snapshot froze,
 * never the file on disk.
 */
export function registerClientProtocol(root: string, uiModule?: (request: { taskId: string; name: string; project?: string }) => Promise<UiModuleCode | null>): void {
  const route = async (_request: Request, url: URL): Promise<Response | undefined> => {
    const ui = UI_MODULE_PATH.exec(url.pathname);
    if (ui !== null && uiModule !== undefined) {
      const project = url.searchParams.get("project") ?? undefined;
      const text = (status: number, reason: string) => new Response(reason, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      try {
        const found = await uiModule({ taskId: decodeURIComponent(ui[1]!), name: decodeURIComponent(ui[2]!), ...(project !== undefined ? { project } : {}) });
        if (found === null) return text(404, "no such UI function in this task's snapshot");
        return new Response(uiModuleSource(found.code), { headers: { "Content-Type": "text/javascript; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
      } catch (e) {
        return text(502, (e as Error).message);
      }
    }
    return undefined;
  };
  serveClient({ scheme: CLIENT_SCHEME, root, route, policy: (html) => clientPolicy(html, { loopback: true }), notBuilt: "the One client is not built (npm --workspace @jaira/app run build:client)" });
}
