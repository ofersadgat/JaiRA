/** What the engine says a name comes to (`names:resolve`), and what answers when nothing is named. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { AppService } from "@jaira/service";
import { testHome } from "@jaira/testing";

describe("trying a name", () => {
  let dir: string;
  let service: AppService;
  const models = {
    aliases: { deep: { from: "claude-opus-5-6", set: { reasoning: { effort: "high" } } }, brief: { from: { type: "text" }, set: { prompt: "Briefly: {{text}}", reasoning: { effort: "low" } } } },
    families: { text: { type: "text", lines: [{ when: { canAnswer: "gpt-6-luna" }, then: "gpt-6-luna" }, { then: "deep" }] } },
  };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "jaira-names-service-"));
    const base = testHome();
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, "settings.json"), JSON.stringify({ agents: { cli: { enabled: true }, codex: { enabled: false } }, models }));
    initProject(dir, base);
    service = new AppService({ baseDir: base, publish: () => undefined });
    await service.open(dir);
  });
  afterEach(async () => {
    await service.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("says what a message would be sent as, and which name set each part", () => {
    expect(service.tryNames({ message: "@deep/brief, look at this" })).toMatchObject({
      asked: "deep/brief",
      model: "claude-opus-5-6",
      through: "Claude (cli)",
      set: { reasoning: { effort: "low" }, prompt: "Briefly: {{text}}" },
      from: { model: "deep", reasoning: "brief", prompt: "brief" },
      picks: [],
      text: "look at this",
    });
  });

  it("says why each line before the one that answered did not hold, for a message that names nothing", () => {
    const said = service.tryNames({ message: "hello" });
    expect(said).toMatchObject({ asked: "text", model: "claude-opus-5-6", text: "hello", picks: [{ family: "text", line: [2], then: "deep" }] });
    expect(said.picks[0]!.passed[0]!.why).toMatch(/gpt-6-luna can't answer here/);
  });

  it("refuses a name there is none of, and one nothing can answer", () => {
    expect(service.tryNames({ message: "@deeep hello" })).toMatchObject({ refused: "nothing here is called 'deeep'; did you mean 'deep'?", text: "@deeep hello" });
    expect(service.tryNames({ message: "@gpt-6-luna hello" }).refused).toMatch(/gpt-6-luna can't answer here: nothing here serves openai models/);
  });
});
