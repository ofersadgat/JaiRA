import { connectEngine } from "../src/engineClient";
import { sidechainEntriesOf, blocksOf } from "../../app/src/renderer/transcript";
import * as os from "node:os";
import * as path from "node:path";
const project = ["c:", "ubuntucode", "alitheia"].join(String.fromCharCode(92));
const call = "toolu_0196VkwCbdkoRSwnyYjfAD56";
(async () => {
  const c = await connectEngine({ baseDir: path.join(os.homedir(), ".jaira"), client: "scratch", version: "0.0.0", timeoutMs: 20000 });
  const v: any = await c.invoke("chat:thread", { taskId: "t-dgkd0octeu", project, last: 150 });
  c.close();
  const chains = v.session.sidechains ?? {};
  for (const [k, turns] of Object.entries<any>(chains)) console.log(k, (turns as any[]).length, "turns");
  const turns: any[] = chains[call] ?? [];
  console.log("--- held for", call, turns.length);
  turns.slice(0, 6).forEach((t, i) => console.log(i, t.role, t.at ? new Date(t.at).toISOString() : "-", JSON.stringify(t.text ?? t.parts ?? "").slice(0, 140)));
  try { const e = (sidechainEntriesOf as any)(v.session, call); console.log("entries", e.length, "blocks", blocksOf(e).length); } catch (err) { console.log("sidechainEntriesOf", String(err)); }
})().catch((e) => { console.error(e); process.exit(1); });
