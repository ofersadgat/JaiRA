import { useEffect, useState, type JSX } from "react";
import { DeviceEventEmitter, ScrollView, Text } from "react-native";
import { artifactPolicy } from "@jaira/shared/browser";
import { host, log } from "./host";

/**
 * A development check of what the window answers itself, with no clicking (`%TEMP%\jaira-windows-screen.txt`
 * saying `selftest`): a granted artifact's page served to a web view (a page of its own, answered before
 * the engine's "no such grant"), drawn unseen and taken as a PNG and a PDF (`shell:exportArtboard`'s path);
 * the engine's artifact channel; the Licenses page's manifest; the command's status; the plugins.
 * Each line goes to the window and to the log; the PNG's bytes to the log as `[selftest] png <base64>`.
 */
const TOKEN = "7e57";
const PAGE = `<!doctype html><html><body style="margin:0;font:20px sans-serif;background:#fff">
<div style="margin:20px;padding:20px;background:#3b5bdb;color:#fff;border-radius:12px">JaiRA artifact self-test</div>
<script>document.body.insertAdjacentHTML("beforeend", "<p style='margin:20px'>script ran</p>")</script></body></html>`;

export function SelfTest(): JSX.Element {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const say = (line: string): void => {
      log(`[selftest] ${line}`);
      setLines((was) => [...was, line]);
    };
    const sub = DeviceEventEmitter.addListener("jairaArtifactRequest", (r: { id: number; token: string; path: string }) => {
      if (r.token !== TOKEN) return;
      say(`web view asked ${r.token} ${r.path}`);
      host.answerArtifact(r.id, 200, "text/html; charset=utf-8", artifactPolicy("page"), PAGE, false);
    });
    const bridge = (globalThis as unknown as { window: { jaira: { invoke: (c: string, r?: unknown) => Promise<unknown> } } }).window.jaira;
    void (async () => {
      const step = async (name: string, run: () => Promise<string>): Promise<void> => {
        try {
          say(`${name}: ${await run()}`);
        } catch (e) {
          say(`${name}: FAILED ${(e as Error).message}`);
        }
      };
      await step("engine:servedArtifact (unknown grant)", async () => JSON.stringify(await bridge.invoke("engine:servedArtifact", { token: "00", path: "/" })));
      await step("export png", async () => {
        const png = await host.exportPage(`https://${TOKEN}.artifact.jaira/index.html`, 360, 200, "png");
        log(`[selftest] png ${png}`);
        return `${png.length} base64 chars, starts ${png.slice(0, 8)}`;
      });
      await step("export pdf", async () => {
        const pdf = await host.exportPage(`https://${TOKEN}.artifact.jaira/index.html`, 360, 200, "pdf");
        return `${pdf.length} base64 chars, starts ${pdf.slice(0, 8)}`;
      });
      await step("licenses:read", async () => `${((await bridge.invoke("licenses:read")) as { entries: unknown[] }).entries.length} entries`);
      await step("cli:status", async () => JSON.stringify(await bridge.invoke("cli:status")));
      await step("plugin:list", async () => ((await bridge.invoke("plugin:list")) as Array<{ id: string; installed?: string }>).map((p) => `${p.id}${p.installed !== undefined ? `@${p.installed}` : ""}`).join(", "));
      await step("quit:state", async () => JSON.stringify(await bridge.invoke("quit:state")));
      say("done");
    })();
    return () => sub.remove();
  }, []);
  return (
    <ScrollView style={{ flex: 1, padding: 16 }}>
      {lines.map((line, i) => (
        <Text key={i} style={{ fontSize: 13, marginBottom: 6 }}>
          {line}
        </Text>
      ))}
    </ScrollView>
  );
}
