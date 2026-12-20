import { host } from "../src/host";

/**
 * `expo-file-system` on the Mac: the slice the phone uses.
 *
 * - `bridges/mirrorStore.native.ts` keeps the sync mirror in a folder of files (`Directory`, `File`).
 *   Here, as in JaiRA for Windows, the folder is in memory and lasts until the window closes: a
 *   desktop window reaches its engine on this machine, and mirrors nothing.
 * - `islands/Island.native.tsx` reads `Paths.bundle.uri` to find the islands' pages, which the app
 *   carries in its bundle's resources (`island/<component>/index.html`), as an iPhone's does.
 */
const files = new Map<string, { text: string; at: number }>();

class Place {
  constructor(public readonly uri: string) {}
}

export const Paths = {
  document: new Place("memory://document/"),
  cache: new Place("memory://cache/"),
  bundle: new Place(`file://${encodeURI(host.appDir())}/`),
};

function join(parent: Place | string, name: string): string {
  const base = typeof parent === "string" ? parent : parent.uri;
  return `${base.replace(/\/?$/, "/")}${name}`;
}

export class File {
  readonly uri: string;
  readonly name: string;
  constructor(parent: Place | string, name: string) {
    this.uri = join(parent, name);
    this.name = name;
  }
  get exists(): boolean {
    return files.has(this.uri);
  }
  get size(): number {
    return files.get(this.uri)?.text.length ?? 0;
  }
  get modificationTime(): number {
    return files.get(this.uri)?.at ?? 0;
  }
  create(): void {
    if (!files.has(this.uri)) files.set(this.uri, { text: "", at: Date.now() });
  }
  write(text: string): void {
    files.set(this.uri, { text, at: Date.now() });
  }
  async text(): Promise<string> {
    return files.get(this.uri)?.text ?? "";
  }
  delete(): void {
    files.delete(this.uri);
  }
}

export class Directory extends Place {
  constructor(parent: Place | string, name: string) {
    super(join(parent, name).replace(/\/?$/, "/"));
  }
  get exists(): boolean {
    return true;
  }
  create(_options?: { intermediates?: boolean }): void {}
  list(): File[] {
    const out: File[] = [];
    for (const uri of files.keys()) {
      if (uri.startsWith(this.uri) && !uri.slice(this.uri.length).includes("/")) out.push(new File(this.uri, uri.slice(this.uri.length)));
    }
    return out;
  }
}
