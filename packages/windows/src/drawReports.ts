import { DeviceEventEmitter } from "react-native";
import { log } from "./host";

/**
 * Texts React Native for Windows could not draw, in the engine's log (Settings → Logs, source `app`).
 *
 * The person, 2026-12-04, after labels and list rows went blank in the window after a resize: "whatever
 * the cause, its non deterministic". A text's draw that did not begin was swallowed and the text left
 * blank; this package's patch to React Native for Windows now tries it again shortly and says so
 * (`ParagraphComponentView::DrawText`), through the window's module (`JairaHost.h`, `jairaDrawReport`).
 * A failed draw comes with the code Direct2D/DirectComposition gave, which says why. A resize can fail
 * every text on the screen at once, so what is heard in two seconds goes in as one entry.
 */

type Report = { hr: number; scale: number; tries: number; outcome: 0 | 1 | 2 };
type SurfaceReport = { bytes: number; surfaces: number; taken: number; budget: number };
export type RecordApp = (level: "info" | "warn" | "error", message: string, detail: Record<string, unknown>) => Promise<unknown>;

/** The codes a draw is known to fail with, by name. */
const CODES: Record<number, string> = {
  0x887a0005: "DXGI_ERROR_DEVICE_REMOVED",
  0x887a0006: "DXGI_ERROR_DEVICE_HUNG",
  0x887a0007: "DXGI_ERROR_DEVICE_RESET",
  0x887a0020: "DXGI_ERROR_DRIVER_INTERNAL_ERROR",
  0x8899000c: "D2DERR_RECREATE_TARGET",
  0x88980801: "DCOMPOSITION_ERROR_SURFACE_BEING_RENDERED",
  0x88980802: "DCOMPOSITION_ERROR_SURFACE_NOT_BEING_RENDERED",
  0x80070057: "E_INVALIDARG",
  0x8007000e: "E_OUTOFMEMORY",
  0x80004003: "E_POINTER (began, but with nothing to draw on)",
  0x80004005: "E_FAIL",
};

function codeOf(hr: number): string {
  const hex = `0x${(hr >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
  const name = CODES[hr >>> 0];
  return name === undefined ? hex : `${name} ${hex}`;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function installDrawReports(record: RecordApp): void {
  let batch: { failed: number; drawnAgain: number; gaveUp: number; mostTries: number; codes: Record<string, number>; scale: number } | undefined;

  const flush = (): void => {
    const b = batch;
    batch = undefined;
    if (b === undefined) return;
    const codes = Object.entries(b.codes)
      .map(([code, n]) => `${code}${n > 1 ? ` ×${n}` : ""}`)
      .join(", ");
    const parts: string[] = [];
    if (b.failed > 0) parts.push(`a text's draw did not begin ${plural(b.failed, "time")} (${codes})`);
    if (b.drawnAgain > 0) parts.push(`${plural(b.drawnAgain, "text")} drawn on a later try (at most ${plural(b.mostTries, "try", "tries")})`);
    if (b.gaveUp > 0) parts.push(`${plural(b.gaveUp, "text")} still blank after a minute of tries, left until it next changes`);
    const message = `Windows window: ${parts.join("; ")}`;
    const level = b.gaveUp > 0 ? "error" : b.failed > 0 ? "warn" : "info";
    const detail = { failed: b.failed, drawnAgain: b.drawnAgain, gaveUp: b.gaveUp, mostTries: b.mostTries, codes: b.codes, scale: b.scale };
    log(`draw: ${message}`);
    record(level, message, detail).catch((e: unknown) => log("draw: could not put it in the engine's log", e));
  };

  // The store of text surfaces grown past its budget (`JairaSurfaceReport`): Windows never gives a text
  // surface's memory back, so the patch keeps every one it made, and only texts near what shows make it
  // grow past this. Heard at most once per 64 MB.
  DeviceEventEmitter.addListener("jairaSurfaceReport", (r: SurfaceReport) => {
    const mb = (bytes: number): number => Math.round(bytes / 2 ** 20);
    const message = `Windows window: text surfaces at ${mb(r.bytes)} MB, past their ${mb(r.budget)} MB budget (${plural(r.surfaces, "surface")}, ${plural(r.taken, "time")} one was taken from a text away from what shows)`;
    log(`draw: ${message}`);
    record("info", message, { bytes: r.bytes, surfaces: r.surfaces, taken: r.taken, budget: r.budget }).catch((e: unknown) =>
      log("draw: could not put it in the engine's log", e),
    );
  });

  DeviceEventEmitter.addListener("jairaDrawReport", (r: Report) => {
    if (batch === undefined) {
      batch = { failed: 0, drawnAgain: 0, gaveUp: 0, mostTries: 0, codes: {}, scale: r.scale };
      setTimeout(flush, 2000);
    }
    batch.scale = r.scale;
    if (r.outcome === 1) {
      batch.drawnAgain += 1;
      batch.mostTries = Math.max(batch.mostTries, r.tries);
      return;
    }
    if (r.outcome === 2) batch.gaveUp += 1;
    batch.failed += 1;
    const code = codeOf(r.hr);
    batch.codes[code] = (batch.codes[code] ?? 0) + 1;
  });
}
