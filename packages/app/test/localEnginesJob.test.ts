/**
 * A build's install as the shared Local engines part shows it (`engineJobFor`): the store's install log
 * of target `{ kind: "engine", name: build }`, read as settings-ui's job — running, done, cancelled or
 * failed with why — under the build's name as the last look offered it.
 */
import { describe, expect, it, vi } from "vitest";
import type { EnginesView } from "@mist-weaver-framework/connections/engines";

vi.mock("../src/renderer/store", () => ({ invoke: vi.fn(() => Promise.resolve()), subscribe: vi.fn(() => () => undefined), syncCache: vi.fn() }));

const { engineJobFor } = await import("../src/renderer/connectionsModel");
const { appendInstallLog, startedInstallLog } = await import("../src/renderer/installLog");

const BUILD = "ggml-org:b13526:windows-x64-cuda-13.5";
const view = { install: [{ build: BUILD, label: "llama.cpp b13526 · CUDA 13.5" }] } as unknown as EnginesView;
const started = { ...startedInstallLog(undefined), update: false };

describe("an engine's install, as a job", () => {
  it("is the log under the build's subject, its output as it came", () => {
    const log = appendInstallLog(appendInstallLog(started, "Downloading a.zip: 0 B of 240 MB\n"), "Downloading a.zip: 24 MB of 240 MB\n");
    const jobFor = engineJobFor({ [`engine:${BUILD}`]: log }, view);
    expect(jobFor(`engine:${BUILD}`)).toEqual({
      id: BUILD,
      subject: `engine:${BUILD}`,
      title: "Installing llama.cpp b13526 · CUDA 13.5",
      output: "Downloading a.zip: 0 B of 240 MB\nDownloading a.zip: 24 MB of 240 MB\n",
      state: "running",
      startedAt: "",
    });
    // Another subject, or a build with no log, has no job.
    expect(jobFor("claude-cli")).toBeUndefined();
    expect(jobFor("engine:ggml-org:b1:linux-x64-cpu")).toBeUndefined();
  });

  it("ends done, cancelled, or failed with why", () => {
    const ended = (outcome: { ok: true } | { ok: false; reason: string }) => engineJobFor({ [`engine:${BUILD}`]: { ...started, running: false, outcome } }, undefined)(`engine:${BUILD}`);
    expect(ended({ ok: true })).toMatchObject({ state: "done", title: `Installing ${BUILD}` });
    expect(ended({ ok: false, reason: "the install was cancelled" })).toMatchObject({ state: "cancelled" });
    expect(ended({ ok: false, reason: "sha256 does not match" })).toMatchObject({ state: "failed", error: "sha256 does not match" });
  });
});

describe("a model's download, as a job", () => {
  const SUBJECT = "model:unsloth/Qwen3-0.6B-GGUF:UD-IQ1_S";

  it("is the log of kind model under its subject, which is its id, and is told from a build's install", async () => {
    const { isModelDownloadJob } = await import("../src/renderer/connectionsModel");
    const logs = { [`model:${SUBJECT}`]: appendInstallLog(started, "Downloading Qwen3-0.6B-UD-IQ1_S.gguf: 0 B of 215 MB\n"), [`engine:${BUILD}`]: started };
    expect(engineJobFor(logs, view)(SUBJECT)).toEqual({
      id: SUBJECT,
      subject: SUBJECT,
      title: "Downloading unsloth/Qwen3-0.6B-GGUF UD-IQ1_S",
      output: "Downloading Qwen3-0.6B-UD-IQ1_S.gguf: 0 B of 215 MB\n",
      state: "running",
      startedAt: "",
    });
    expect(isModelDownloadJob(logs, SUBJECT)).toBe(true);
    expect(isModelDownloadJob(logs, BUILD)).toBe(false);
    const ended = engineJobFor({ [`model:${SUBJECT}`]: { ...started, running: false, outcome: { ok: false, reason: "the download was cancelled" } } }, undefined)(SUBJECT);
    expect(ended).toMatchObject({ state: "cancelled" });
  });
});
