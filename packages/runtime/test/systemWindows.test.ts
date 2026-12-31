/**
 * The System tools on Windows itself (decision 0019 §2): what only reads — so it runs on any Windows,
 * a CI runner's included, and changes nothing. What changes the machine (power, a service, the
 * clipboard, the mouse) is covered over a fake machine in `systemTools.test.ts`.
 */
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { runPowerShell } from "../src/system/powershell";
import { registryPath } from "../src/system/windows";
import { createSystemTools } from "../src/systemTools";

describe("registryPath — a key as the provider reads it", () => {
  it("takes the hive's short and long names, a drive's colon, and either slash", () => {
    expect(registryPath("HKCU\\Software\\X")).toBe("Registry::HKEY_CURRENT_USER\\Software\\X");
    expect(registryPath("HKEY_LOCAL_MACHINE\\SOFTWARE")).toBe("Registry::HKEY_LOCAL_MACHINE\\SOFTWARE");
    expect(registryPath("HKLM:\\SOFTWARE\\Microsoft\\")).toBe("Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft");
    expect(registryPath("hkcu/Software/X")).toBe("Registry::HKEY_CURRENT_USER\\Software\\X");
    expect(registryPath("HKCR")).toBe("Registry::HKEY_CLASSES_ROOT");
  });

  it("refuses what names no hive", () => {
    expect(() => registryPath("Software\\X")).toThrow(/start it with a hive/);
    expect(() => registryPath("C:\\Windows")).toThrow(/start it with a hive/);
  });
});

describe.skipIf(process.platform !== "win32")("on this Windows", () => {
  const tools = createSystemTools();
  const run = async (name: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> => (await tools[name]!.run(input as never, undefined as never)) as Record<string, unknown>;

  it("carries a call's arguments into PowerShell as data, never as code", async () => {
    const text = `$(Remove-Item x) '; exit; "\` héllo ✓`;
    expect(await runPowerShell(`Out-Result @{ echo = [string]$A.text; list = @($A.list) }`, { text, list: ["one"] })).toEqual({ echo: text, list: ["one"] });
    await expect(runPowerShell(`throw "boom"`, null)).rejects.toThrow("boom");
  });

  it("tells a window's words and where to click them, and never what a password box holds", async () => {
    // A window of this test's own, which takes no focus.
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms -TypeDefinition 'using System.Windows.Forms; public class Quiet : Form { protected override bool ShowWithoutActivation { get { return true; } } }'
$f = New-Object Quiet; $f.Text = 'JaiRA text check'; $f.Width = 320; $f.Height = 200; $f.StartPosition = 'Manual'; $f.Left = 40; $f.Top = 40
$b = New-Object Windows.Forms.Button; $b.Text = 'Save report'; $b.Top = 20; $b.Width = 120
$t = New-Object Windows.Forms.TextBox; $t.Text = 'typed words'; $t.Top = 60; $t.Width = 200
$p = New-Object Windows.Forms.TextBox; $p.UseSystemPasswordChar = $true; $p.Text = 'open-sesame'; $p.Top = 100; $p.Width = 200
$f.Controls.AddRange(@($b, $t, $p)); $c = New-Object Windows.Forms.Timer; $c.Interval = 60000; $c.add_Tick({ $f.Close() }); $c.Start()
$f.add_Shown({ [Console]::Out.WriteLine('window ' + [long]$f.Handle); [Console]::Out.Flush() })
[Windows.Forms.Application]::Run($f)`;
    const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      let out = "";
      const id = await new Promise<number>((resolve) => child.stdout.on("data", (chunk) => ((out += String(chunk)), /window (\d+)/.test(out) && resolve(Number(/window (\d+)/.exec(out)![1])))));
      const read = await run("screenshot", { window_id: id, text: true });
      const elements = read["elements"] as Array<{ kind: string; text: string; x: number; y: number }>;
      const save = elements.find((each) => each.text === "Save report")!;
      expect(save.kind).toBe("button");
      expect(save.x).toBeGreaterThan(0);
      expect(save.y).toBeLessThan(read["height"] as number);
      expect(elements.some((each) => each.kind === "edit" && each.text.includes("typed words"))).toBe(true);
      expect(elements.some((each) => each.text === "(hidden)")).toBe(true);
      expect(JSON.stringify(read)).not.toContain("open-sesame");
      expect(JSON.stringify(read)).not.toContain("$images");
    } finally {
      child.kill();
    }
  });

  it("reads what the machine is", async () => {
    const summary = await run("read_system");
    expect(summary["os"]).toMatchObject({ name: expect.stringMatching(/^Windows/) });
    expect(summary["processors"]).toBeGreaterThan(0);
    expect(Array.isArray(await run("read_system", { about: "disks" }))).toBe(true);
  });

  it("lists the processes, this one among them and marked as JaiRA's", async () => {
    const listed = await run("list_processes", { scope: "all", sort: "pid", limit: 500, name: String(process.title).includes("node") ? "node" : "" });
    const rows = listed["processes"] as Array<{ pid: number; protected?: string }>;
    expect(rows.find((row) => row.pid === process.pid)?.protected).toMatch(/engine/);
    expect((await run("stop_process", { pid: process.pid, scope: "all" }))["error"]).toMatch(/refused/);
  });

  it("lists the services", async () => {
    const listed = await run("list_services", { limit: 3 });
    expect(listed["count"]).toBeGreaterThan(0);
  });

  it("reads the time and a registry key every Windows has", async () => {
    expect(await run("read_settings", { area: "time" })).toMatchObject({ time_zone: expect.any(String) });
    const key = await run("read_settings", { area: "registry", key: "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", name: "CurrentBuild" });
    expect(key["values"]).toEqual([{ name: "CurrentBuild", type: "string", value: expect.stringMatching(/^\d+$/) }]);
    expect((await run("read_settings", { area: "registry", key: "HKCU\\Software\\JaiRA-no-such-key" }))["error"]).toMatch(/no registry key/);
  });
});
