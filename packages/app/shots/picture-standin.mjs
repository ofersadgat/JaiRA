/**
 * OpenRouter stood in for (`pictures.mts`, `pictureByName.test.ts`): it answers a chat in words and a picture
 * ask with a picture of its own drawing, says what each cost, and keeps what it was asked. Nothing leaves
 * this computer. `node picture-standin.mjs <port> <log file>`.
 */
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";

/** A PNG: a sky going from one colour to another, a hill and a sun. `night` swaps the colours. */
export function drawn(width = 480, height = 320, { night = false, shade = 0 } = {}) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const [top, low, hill, sun] = night ? [[12, 18, 46], [44, 52, 96], [16, 30, 34], [240, 240, 220]] : [[96, 168, 226], [226, 236, 240], [88, 142, 78], [250, 206, 90]];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const inSun = (x - width * 0.74) ** 2 + (y - height * 0.28) ** 2 < (height * 0.11) ** 2;
      const onHill = y > height * (0.72 - 0.16 * Math.sin((x / width) * Math.PI * 1.4 + 0.4));
      const pick = inSun ? sun : onHill ? hill : top.map((v, i) => v + ((low[i] - v) * y) / height);
      for (let i = 0; i < 3; i++) raw[at + i] = Math.max(0, Math.min(255, Math.round(pick[i] + (onHill && !inSun ? shade : 0))));
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** `asked`: told of each request. Resolves with its address and a way to end it. */
export function standIn({ port = 0, asked = () => undefined, slow = 0 } = {}) {
  let made = 0;
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const body = chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString("utf8"));
      asked({ path: request.url, body });
      const json = (value, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      // OpenRouter's address, and OpenAI's, which says no cost.
      const openai = /\/images\/(generations|edits)$/.test(request.url);
      if (request.url.endsWith("/images") || openai) {
        if (slow > 0) await new Promise((done) => setTimeout(done, slow));
        if (/forbidden/.test(body.prompt)) return json({ error: { code: 400, message: "This request was refused by the provider's safety system." } }, 400);
        made += 1;
        return json({ created: 1, data: [{ b64_json: drawn(480, 320, { night: /night/i.test(body.prompt), shade: made * 6 }).toString("base64"), media_type: "image/png" }], usage: openai ? { input_tokens: 12, output_tokens: 272, total_tokens: 284 } : { prompt_tokens: 12, completion_tokens: 1290, total_tokens: 1302, cost: 0.039 } });
      }
      if (request.url.endsWith("/chat/completions")) {
        const last = body.messages.at(-1);
        const pictures = Array.isArray(last?.content) ? last.content.filter((part) => part.type === "image_url").length : 0;
        const text = pictures > 0 ? `I can see ${pictures === 1 ? "the picture" : `${pictures} pictures`}: a hill under the sky.` : "That is done.";
        const usage = { prompt_tokens: 20, completion_tokens: 9, total_tokens: 29, cost: 0.0002 };
        const base = { id: "gen-1", object: "chat.completion", created: 1, model: body.model, provider: "stand-in" };
        if (body.stream !== true) return json({ ...base, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }], usage });
        response.writeHead(200, { "content-type": "text/event-stream" });
        const say = (value) => response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...value })}\n\n`);
        say({ choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] });
        say({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage });
        return response.end("data: [DONE]\n\n");
      }
      return json({ data: [] });
    });
  });
  return new Promise((ready) => server.listen(port, "127.0.0.1", () => ready({ url: `http://127.0.0.1:${server.address().port}/api/v1`, close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))) })));
}

if (process.argv[1]?.endsWith("picture-standin.mjs")) {
  const [, , port, log] = process.argv;
  const { url } = await standIn({ port: Number(port ?? 0), slow: 400, asked: (what) => log !== undefined && appendFileSync(log, `${JSON.stringify(what)}\n`) });
  process.stdout.write(`${url}\n`);
}
