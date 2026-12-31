/**
 * `on_event('git.pushed', { branch: 'main' })` as text: read back into the event and its filter. One
 * reader for everything that looks at a guard without running it — the Automations editor, the lint, the
 * events task's supervisor. It reads literals only; a guard that computes its filter is not read.
 */

export type EventFilterText = Record<string, string | string[]>;

export interface OnEventCall {
  event: string;
  filter: EventFilterText;
}

/** A tiny reader for quoted strings, keys and punctuation. */
export class GuardReader {
  constructor(
    private readonly text: string,
    private at = 0,
  ) {}
  private space(): void {
    while (this.at < this.text.length && /\s/.test(this.text[this.at]!)) this.at++;
  }
  eat(token: string): boolean {
    this.space();
    if (this.text.startsWith(token, this.at)) {
      this.at += token.length;
      return true;
    }
    return false;
  }
  peek(token: string): boolean {
    this.space();
    return this.text.startsWith(token, this.at);
  }
  string(): string | undefined {
    this.space();
    const open = this.text[this.at];
    if (open !== "'" && open !== '"') return undefined;
    let out = "";
    for (let i = this.at + 1; i < this.text.length; i++) {
      const c = this.text[i]!;
      if (c === "\\") {
        out += this.text[i + 1] ?? "";
        i++;
      } else if (c === open) {
        this.at = i + 1;
        return out;
      } else out += c;
    }
    return undefined;
  }
  key(): string | undefined {
    const quoted = this.string();
    if (quoted !== undefined) return quoted;
    const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.at));
    if (match === null) return undefined;
    this.at += match[0].length;
    return match[0];
  }
  done(): boolean {
    this.space();
    return this.at === this.text.length;
  }
}

/** One `on_event(…)` call where the reader stands, or `undefined` when it is not all literals. */
function readCall(r: GuardReader): OnEventCall | undefined {
  if (!r.eat("on_event") || !r.eat("(")) return undefined;
  const event = r.string();
  if (event === undefined) return undefined;
  const filter: EventFilterText = {};
  if (r.eat(",")) {
    if (!r.eat("{")) return undefined;
    while (!r.eat("}")) {
      const key = r.key();
      if (key === undefined || !r.eat(":")) return undefined;
      if (r.eat("[")) {
        const list: string[] = [];
        while (!r.eat("]")) {
          const item = r.string();
          if (item === undefined) return undefined;
          list.push(item);
          if (!r.peek("]") && !r.eat(",")) return undefined;
        }
        filter[key] = list;
      } else {
        const value = r.string();
        if (value === undefined) return undefined;
        filter[key] = value;
      }
      if (!r.peek("}") && !r.eat(",")) return undefined;
    }
  }
  return r.eat(")") ? { event, filter } : undefined;
}

/** A guard that is exactly one `on_event` call with a literal filter; else `undefined`. */
export function parseWhen(when: unknown): OnEventCall | undefined {
  if (typeof when !== "string") return undefined;
  const r = new GuardReader(when);
  const call = readCall(r);
  return call !== undefined && r.done() ? call : undefined;
}

/** Every literal `on_event` call in a guard, wherever it stands in the expression. */
export function onEventCallsOf(when: unknown): OnEventCall[] {
  if (typeof when !== "string") return [];
  return [...when.matchAll(/\bon_event\s*\(/g)].flatMap((match) => readCall(new GuardReader(when, match.index)) ?? []);
}
