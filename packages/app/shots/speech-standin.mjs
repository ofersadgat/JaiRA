/**
 * An `audiocpp_server` stood in for (`speech-names.mts`): it answers as one does and keeps what it was asked
 * beside its config, and makes no speech. `node speech-standin.mjs --config <file>`.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

const file = process.argv[process.argv.indexOf("--config") + 1];
const config = JSON.parse(readFileSync(file, "utf8"));
const note = (what) => appendFileSync(process.env.SPEECH_STANDIN_LOG, `${JSON.stringify({ pid: process.pid, model: config.models[0].name, ...what })}\n`);

/** A short tone, so something is heard. */
function tone(seconds = 0.4, rate = 16000) {
  const samples = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(1500 * Math.sin((i * 2 * Math.PI * 440) / rate)), 44 + i * 2);
  return wav;
}

createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const json = (body) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (request.url === "/health") return json({ status: "ok" });
    if (request.url === "/v1/models") return json({ data: [{ id: config.models[0].id }] });
    if (request.url === "/v1/audio/speech") {
      const { input, voice, speed } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      note({ input, voice, speed });
      return response.writeHead(200, { "content-type": "audio/wav" }).end(tone());
    }
    note({ heard: Buffer.concat(chunks).length });
    return json({ text: "hello from the stand-in" });
  });
}).listen(config.port, config.host);
