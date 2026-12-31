/**
 * Showing phones (decision 0039): what a page watches one through, and the phones paired machines hold.
 *
 * A page asks to watch a phone and is given a grant: a path on the engine's own listener
 * (`/phone/<32 hex>/stream`), which nobody can guess and which stops working a minute after nobody uses
 * it. The picture goes out there and the person's touches come in, when the grant is one to control with.
 *
 * A phone on a paired machine is granted there, by that machine, and relayed here: a page speaks to its
 * own engine alone, and the machines to each other over the link they have (decision 0013).
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { AndroidPhones, PhoneSession } from "@jaira/runtime";
import { phoneInputOf, PHONE_FRAME_HEAD, type MachinePhones, type PhoneButton, type PhoneNotice, type PhoneStream, type PhoneView } from "@jaira/shared";
import type { EngineClient } from "./engineClient";
import { acceptWebSocket, type WsConnection } from "./wsServer";

export interface PhoneHubOptions {
  phones: AndroidPhones;
  self: () => { id: string; label: string };
  peers: () => Array<{ id: string; label: string; state: string }>;
  client: (machineId: string) => EngineClient | undefined;
  /** A path on another machine's listener, as this process can reach it. */
  addressOn: (machineId: string, path: string) => Promise<string>;
  /** The port this engine listens on; undefined where it does not. */
  port: () => number | undefined;
  /** How long an unused grant lasts. */
  grantMs?: number;
}

interface Grant {
  phone: string;
  control: boolean;
  /** Where another machine shows it, for a phone it holds. */
  far?: { machine: string; path: string };
  watching: number;
  timer?: ReturnType<typeof setTimeout>;
}

export type PhoneAct = PhoneButton | "start" | "stop";
const BUTTONS: readonly PhoneAct[] = ["back", "home", "recents", "power"];

const GRANT_MS = 60_000;
/** Past this much waiting to be sent, a viewer has fallen behind: pictures are left out until one that stands on its own. */
const BEHIND_BYTES = 1_500_000;
const ASK_MS = 6_000;
/** What a machine holds is asked again when it was heard longer ago than this. */
const HEARD_MS = 10_000;

const STREAM = /^\/phone\/([0-9a-f]{32})\/stream$/;

export class PhoneHub {
  private readonly grants = new Map<string, Grant>();
  private readonly connections = new Set<WsConnection>();
  /** What each paired machine last said it holds. */
  private readonly heard = new Map<string, { at: number; phones: PhoneView[] }>();

  constructor(private readonly options: PhoneHubOptions) {}

  // --- what there is ---------------------------------------------------------------------------------

  /** This machine's phones, and every paired one's. A machine that does not answer says why, and holds up nobody. */
  async list(): Promise<MachinePhones[]> {
    const here = this.own().then((own): MachinePhones => ({ label: this.options.self().label, ...own }));
    const there = this.options.peers().map(async (peer): Promise<MachinePhones> => {
      const at = { machine: peer.id, label: peer.label };
      const client = this.options.client(peer.id);
      if (client === undefined) return { ...at, phones: [], why: "it is offline" };
      try {
        const own = (await inTime(client.invoke("fleet:phones"))) as Pick<MachinePhones, "phones" | "why">;
        this.heard.set(peer.id, { at: Date.now(), phones: own.phones });
        return { ...at, ...own };
      } catch (error) {
        return { ...at, phones: [], why: older(error) };
      }
    });
    return Promise.all([here, ...there]);
  }

  /** `start: false` asks only an `adb` already running: a conversation that merely wants to know starts nothing, here or there. */
  private async own(start = true): Promise<Pick<MachinePhones, "phones" | "why">> {
    const why = this.options.phones.missing();
    if (why !== undefined) return { phones: [], why };
    try {
      return { phones: (await this.options.phones.list(start)).map(viewOf) };
    } catch (error) {
      return { phones: [], why: (error as Error).message };
    }
  }

  /** The phones a machine was last heard to hold, for a reader that cannot wait. This one's when none is named. */
  known(machine?: string): Array<{ name: string; title: string }> {
    const said = (phones: readonly PhoneView[]): Array<{ name: string; title: string }> => phones.filter((each) => each.state !== "off").map(({ name, title }) => ({ name, title }));
    if (machine === undefined) return said(this.options.phones.known());
    const held = this.heard.get(machine);
    if (Date.now() - (held?.at ?? 0) > HEARD_MS) {
      const at = Date.now();
      this.heard.set(machine, { at, phones: held?.phones ?? [] });
      void this.options.client(machine)?.invoke("fleet:phones", { start: false }).then(
        (own) => void this.heard.set(machine, { at: Date.now(), phones: (own as Pick<MachinePhones, "phones">).phones }),
        () => undefined,
      );
    }
    return said(held?.phones ?? []);
  }

  // --- what is done to one ----------------------------------------------------------------------------

  async act({ machine, phone, act }: { machine?: string; phone: string; act: PhoneAct }): Promise<null> {
    if (machine !== undefined) {
      await this.there(machine).invoke("fleet:phoneAct", { phone, act });
      return null;
    }
    const { phones } = this.options;
    if (act === "start") await phones.start(phone);
    else if (act === "stop") await phones.stop(phone);
    else if (BUTTONS.includes(act)) {
      const { session, release } = await phones.hold(phone);
      session.send({ type: "key", keys: act });
      release();
    } else throw new Error(`'${String(act)}' is nothing done to a phone`);
    return null;
  }

  /** A grant to watch a phone, and to control it unless only looking. */
  async watch({ machine, phone, look }: { machine?: string; phone: string; look?: boolean }): Promise<PhoneStream> {
    const port = this.options.port();
    if (port === undefined) throw new Error("this engine does not listen on this machine's network port, which a phone is shown through");
    const control = look !== true;
    if (machine !== undefined) {
      const { path } = (await this.there(machine).invoke("fleet:phoneWatch", { phone, look: !control })) as PhoneStream;
      if (!STREAM.test(path)) throw new Error("the other machine gave no way to watch it");
      return { path: this.grant({ phone, control, far: { machine, path }, watching: 0 }), port };
    }
    // Said now, in words, rather than by a page that stays black.
    await this.options.phones.find(phone);
    return { path: this.grant({ phone, control, watching: 0 }), port };
  }

  private there(machine: string): EngineClient {
    const client = this.options.client(machine);
    if (client === undefined) throw new Error(`${this.options.peers().find((each) => each.id === machine)?.label ?? "that machine"} is offline`);
    return client;
  }

  private grant(grant: Grant): string {
    const token = randomBytes(16).toString("hex");
    this.grants.set(token, grant);
    this.expire(token, grant);
    return `/phone/${token}/stream`;
  }

  private expire(token: string, grant: Grant): void {
    clearTimeout(grant.timer);
    grant.timer = setTimeout(() => void this.grants.delete(token), this.options.grantMs ?? GRANT_MS);
    grant.timer.unref?.();
  }

  // --- the stream -------------------------------------------------------------------------------------

  /** Answer an upgrade for a grant; false for any other address, or a grant there is not. */
  accept(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const token = STREAM.exec(request.url ?? "")?.[1];
    const grant = token === undefined ? undefined : this.grants.get(token);
    if (token === undefined || grant === undefined) return false;
    const page = acceptWebSocket(request, socket, head, { maxMessageBytes: 64 * 1024 });
    if (page === undefined) return true;
    grant.watching += 1;
    clearTimeout(grant.timer);
    this.connections.add(page);
    page.onClose(() => {
      this.connections.delete(page);
      grant.watching -= 1;
      if (grant.watching === 0) this.expire(token, grant);
    });
    void (grant.far !== undefined ? this.relay(page, grant.far) : this.show(page, grant)).catch((error: unknown) => end(page, (error as Error).message));
    return true;
  }

  private async show(page: WsConnection, grant: Grant): Promise<void> {
    const { session, release } = await this.options.phones.hold(grant.phone);
    if (page.closed) return release();
    const off = follow(session, page);
    page.onClose(() => {
      off();
      release();
    });
    session.onEnd((why) => end(page, why));
    page.onMessage((text) => {
      if (!grant.control) return;
      const input = phoneInputOf(parsed(text));
      if (input !== undefined) session.send(input);
    });
  }

  /** The other machine's stream, passed on as it comes. It holds the grant, and so says what may be done. */
  private async relay(page: WsConnection, far: NonNullable<Grant["far"]>): Promise<void> {
    const url = await this.options.addressOn(far.machine, far.path);
    if (page.closed) return;
    const link = new WebSocket(url);
    link.binaryType = "arraybuffer";
    let said = false;
    let whole = true;
    link.addEventListener("message", ({ data }) => {
      if (typeof data === "string") {
        said ||= data.includes('"ended"');
        page.send(data);
        return;
      }
      // As `follow`: a page that falls behind is sent nothing more until a picture that stands on its own.
      const bytes = Buffer.from(data as ArrayBuffer);
      if (page.buffered > BEHIND_BYTES) whole = false;
      else if (bytes[0] === 1) whole = true;
      if (whole) page.sendBytes(bytes);
    });
    link.addEventListener("close", () => (said ? page.close() : end(page, "the other machine stopped sending it")));
    link.addEventListener("error", () => undefined);
    page.onMessage((text) => link.readyState === WebSocket.OPEN && link.send(text));
    page.onClose(() => link.close());
  }

  // --- for the other machines -------------------------------------------------------------------------

  handlersFor(): Record<string, (request: never) => unknown> {
    return {
      "fleet:phones": ((request?: { start?: boolean }) => this.own(request?.start !== false)) as (request: never) => unknown,
      "fleet:phoneAct": ((request: { phone: string; act: PhoneAct }) => this.act({ phone: String(request.phone), act: request.act })) as (request: never) => unknown,
      "fleet:phoneWatch": ((request: { phone: string; look?: boolean }) => this.watch({ phone: String(request.phone), look: request.look === true })) as (request: never) => unknown,
    };
  }

  close(): void {
    for (const page of [...this.connections]) page.destroy();
    for (const grant of this.grants.values()) clearTimeout(grant.timer);
    this.grants.clear();
    this.options.phones.close();
  }
}

/** A session's pictures to one page: from the next that stands on its own, and again from one after falling behind. */
export function follow(session: PhoneSession, page: Pick<WsConnection, "send" | "sendBytes" | "buffered">): () => void {
  let whole = false;
  let asked = 0;
  const refresh = (): void => {
    if (Date.now() - asked < 1_000) return;
    asked = Date.now();
    session.refresh();
  };
  const size = ({ width, height }: { width: number; height: number }): void => page.send(JSON.stringify({ type: "size", width, height } satisfies PhoneNotice));
  size(session.size());
  const off = session.listen((event) => {
    if (event.type === "size") return size(event);
    const { frame } = event;
    if (page.buffered > BEHIND_BYTES) whole = false;
    else if (frame.key) whole = true;
    if (!whole) return refresh();
    const head = Buffer.alloc(PHONE_FRAME_HEAD);
    head[0] = frame.key ? 1 : 0;
    head.writeDoubleBE(frame.at, 1);
    page.sendBytes(head, frame.data);
  });
  refresh();
  return off;
}

function end(page: WsConnection, why: string): void {
  page.send(JSON.stringify({ type: "ended", why } satisfies PhoneNotice));
  page.close();
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const viewOf = ({ name, title, kind, state, android, why }: PhoneView): PhoneView => ({ name, title, kind, state, ...(android !== undefined ? { android } : {}), ...(why !== undefined ? { why } : {}) });

const older = (error: unknown): string => (/does not answer|unknown channel|no handler|not offered/i.test((error as Error).message) ? "it runs an older JaiRA that cannot show phones: update it there" : (error as Error).message);

function inTime<T>(answer: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error("it did not answer")), ASK_MS);
    answer.then(resolve, reject).finally(() => clearTimeout(late));
  });
}
