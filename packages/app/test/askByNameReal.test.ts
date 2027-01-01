/**
 * A chat message that starts with @s, all the way to a model: nothing scripted, a small server on this
 * machine standing for the `local` route. What it is sent is what the names promise (decision 0041 §6).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { initProject } from "@jaira/persistence";
import { eventually, shippedLayer, testHome } from "@jaira/testing";
import { AppService } from "@jaira/service";
import { CHAT_SESSION } from "../src/renderer/chatWorkflow";

interface Asked {
  model: string;
  temperature?: number;
  messages: Array<{ role: string; content: unknown }>;
}

let dir: string;
let service: AppService;
let server: Server;
let asked: Asked[];

beforeEach(async () => {
  asked = [];
  server = createServer((from, to) => {
    let body = "";
    from.on("data", (part) => (body += String(part)));
    from.on("end", () => {
      if (!from.url!.endsWith("/chat/completions")) return void to.setHeader("content-type", "application/json").end(JSON.stringify({ object: "list", data: [{ id: "small" }, { id: "big" }] }));
      const call = JSON.parse(body) as Asked & { stream?: boolean };
      asked.push(call);
      const says = `answer ${asked.length} from ${call.model}`;
      const head = { id: "c", created: 1, model: call.model };
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      if (call.stream !== true) return void to.setHeader("content-type", "application/json").end(JSON.stringify({ ...head, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: says }, finish_reason: "stop" }], usage }));
      to.setHeader("content-type", "text/event-stream");
      for (const choice of [{ index: 0, delta: { role: "assistant", content: says } }, { index: 0, delta: {}, finish_reason: "stop" }]) to.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", choices: [choice] })}\n\n`);
      to.end(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", choices: [], usage })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  shippedLayer();
  dir = mkdtempSync(join(tmpdir(), "jaira-named-real-"));
  initProject(dir, testHome());
  service = new AppService({ baseDir: testHome(), publish: () => undefined });
  await service.open(dir);
  service.writeConfig({
    layer: "project",
    config: {
      models: {
        routes: { local: { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` } },
        aliases: {
          small: { from: "local/small" },
          big: { from: "local/big", set: { temperature: 0.25 } },
          checker: { from: { type: "text" }, set: { system: "You check claims.", prompt: "Check this first: {{text}}" } },
        },
      },
    },
  } as never);
});
afterEach(async () => {
  await service.close();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

const parked = (taskId: string): boolean =>
  (service as unknown as { session(): { hub: { list(): Array<{ component: string; taskId?: string }> } } }).session().hub.list().some((r) => r.component === "input" && r.taskId === taskId);
const settled = (taskId: string, count: number): Promise<void> => eventually(() => (service.chatThread({ taskId })?.session.turns ?? []).length >= count && parked(taskId), `${count} turns`, 30_000);
const words = (content: unknown): string => (typeof content === "string" ? content : (content as Array<{ text?: string }>).map((part) => part.text ?? "").join(""));
const said = (call: Asked, role: string): string[] => call.messages.filter((message) => message.role === role).map((message) => words(message.content));

it("asks the model its names come to, with their settings, and its message without the @", { timeout: 90_000 }, async () => {
  const { taskId } = service.createTask({ title: "A chat", workflow: CHAT_SESSION, inputs: { message: "hello", improve: false }, conversation: true });
  await service.placeAndStart({ taskId, project: dir, overrides: { model: "small" } });
  await settled(taskId, 2);
  expect(asked[0]).toMatchObject({ model: "small" });

  await service.sendChatMessage({ taskId, instanceId: "", message: "@big/checker is it so?" });
  await settled(taskId, 4);
  const named = asked.at(-1)!;
  expect(named).toMatchObject({ model: "big", temperature: 0.25 });
  expect(said(named, "user").at(-1)).toContain("Check this first: is it so?");
  expect(said(named, "user").join("\n")).not.toContain("@big");
  expect(said(named, "system").join("\n")).toContain("You check claims.");
  // What was said before it stays as it was said.
  expect(said(named, "user")[0]).toContain("hello");
  expect(said(named, "user")[0]).not.toContain("Check this first");

  // Said once, it stays said: the next message is asked the same way, in its own words alone.
  await service.sendChatMessage({ taskId, instanceId: "", message: "and this?" });
  await settled(taskId, 6);
  const next = asked.at(-1)!;
  expect(next).toMatchObject({ model: "big", temperature: 0.25 });
  expect(said(next, "user").at(-1)).toContain("and this?");
});
