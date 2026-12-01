/**
 * The Visual Studio and Windows SDK pieces a build of JaiRA for Windows needs, found on this machine:
 * shared by the release build (`dist.mjs`) and the development run (`dev.mjs`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** MSBuild, and the platform toolset of the Visual Studio it comes with (`JAIRA_PLATFORM_TOOLSET` to choose one). */
export function msbuildPath() {
  const vswhere = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const found = execFileSync(vswhere, ["-latest", "-prerelease", "-products", "*", "-requires", "Microsoft.Component.MSBuild", "-find", "MSBuild\\**\\Bin\\MSBuild.exe"], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
  if (!found) throw new Error("no MSBuild: install Visual Studio with the C++ desktop and UWP workloads");
  const major = Number(execFileSync(vswhere, ["-latest", "-prerelease", "-products", "*", "-property", "installationVersion"], { encoding: "utf8" }).split(".")[0]);
  return { msbuild: found, toolset: process.env.JAIRA_PLATFORM_TOOLSET ?? (major >= 18 ? "v145" : "v143") };
}

/**
 * The Windows SDK to build against: `JAIRA_WINDOWS_SDK`, else the newest installed with its headers and
 * this architecture's libraries. Not a fixed one: GitHub's Windows machines (Visual Studio 2026) have
 * 10.0.26100.0 and not the 10.0.22621.0 this was first built with (2026-11-30, MSB8036).
 */
export function windowsSdkFor(arch) {
  if (process.env.JAIRA_WINDOWS_SDK) return process.env.JAIRA_WINDOWS_SDK;
  const kits = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10");
  const found = readdirSync(join(kits, "Include"))
    .filter((v) => /^10\.0\.\d+\.\d+$/.test(v) && existsSync(join(kits, "Include", v, "um", "windows.h")) && existsSync(join(kits, "Lib", v, "um", arch)))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (found === undefined) throw new Error("no Windows 10/11 SDK with headers and libraries: install one with Visual Studio");
  return found;
}
