/**
 * Standard globals Hermes does not have, installed before any of the app's modules load (`index.js`), so
 * the app's code is the same here as in Electron's page.
 *
 * `structuredClone`: the app copies documents with it (a form's defaults, `gateForms.ts`; the settings'
 * layers, `store.ts`, `configLayers.ts`; an executor's and a model's configuration), and Hermes has none:
 * a form asked of the person ended the window's drawing with "Property 'structuredClone' doesn't
 * exist". Copied as the standard copies data: primitives, arrays, plain objects, dates, regular
 * expressions, maps, sets, errors, buffers and the views of them — one copy of each object however
 * often it is reached, so what shares an object or holds itself still does. A function or a symbol is
 * refused, as the standard refuses one.
 */
export function installStandardGlobals(): void {
  const globals = globalThis as { structuredClone?: <T>(value: T) => T };
  if (typeof globals.structuredClone === "function") return;
  globals.structuredClone = <T>(value: T): T => clone(value, new Map()) as T;
}

function clone(value: unknown, seen: Map<object, unknown>): unknown {
  if (typeof value === "function" || typeof value === "symbol") throw new TypeError(`structuredClone: a ${typeof value} cannot be cloned`);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  const keep = <C>(copy: C): C => {
    seen.set(value, copy);
    return copy;
  };
  if (value instanceof Date) return keep(new Date(value.getTime()));
  if (value instanceof RegExp) return keep(new RegExp(value.source, value.flags));
  if (value instanceof ArrayBuffer) return keep(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    const buffer = clone(value.buffer, seen) as ArrayBuffer;
    if (value instanceof DataView) return keep(new DataView(buffer, value.byteOffset, value.byteLength));
    const view = value as unknown as { length: number; constructor: new (buffer: ArrayBuffer, offset: number, length: number) => unknown };
    return keep(new view.constructor(buffer, value.byteOffset, view.length));
  }
  if (value instanceof Map) {
    const copy = keep(new Map<unknown, unknown>());
    for (const [key, item] of value) copy.set(clone(key, seen), clone(item, seen));
    return copy;
  }
  if (value instanceof Set) {
    const copy = keep(new Set<unknown>());
    for (const item of value) copy.add(clone(item, seen));
    return copy;
  }
  if (value instanceof Error) {
    const copy = keep(new Error(value.message));
    copy.name = value.name;
    if (value.stack !== undefined) copy.stack = value.stack;
    return copy;
  }
  if (Array.isArray(value)) {
    const copy = keep(new Array<unknown>(value.length));
    // A hole stays a hole.
    for (let at = 0; at < value.length; at++) if (at in value) copy[at] = clone(value[at], seen);
    return copy;
  }
  const copy = keep({} as Record<string, unknown>);
  for (const key of Object.keys(value)) copy[key] = clone((value as Record<string, unknown>)[key], seen);
  return copy;
}
