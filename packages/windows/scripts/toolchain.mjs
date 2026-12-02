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
 * The environment a build runs in, with the .NET SDK's folder first on PATH: react-native-windows,
 * built from source, has projects MSBuild resolves through the .NET SDK, and a shell started before
 * .NET was installed (or one that never had it on PATH) has no `dotnet` ("No .NET SDKs were found",
 * 2026-12-01, `npm run app:native` from a terminal where `dotnet.exe` was not recognized).
 */
export function buildEnv(env = process.env) {
  const dotnet = join(env.ProgramFiles ?? "C:\\Program Files", "dotnet");
  // Windows spells it `Path`; a copy holds one key of whatever case it had, and a second would be ambiguous.
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  return { ...env, [key]: `${dotnet};${env[key] ?? ""}` };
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
