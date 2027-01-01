/** A chat in either window, driven the same way: what `chat-names.mts` and `run-names.mts` share. */
import type { App } from "./driver.mjs";
import type { NativeApp } from "./nativeDriver.mjs";
import { says, settle } from "./parityWorld.mjs";

/** The chat a script opens, by its title, told to be there by its first answer; `look` names the pictures. */
export interface Chat {
  title: string;
  answer: string;
  look: string;
}

/** One window, as this drives it. */
export interface Pane {
  name: string;
  open(): Promise<void>;
  type(text: string): Promise<void>;
  clear(): Promise<void>;
  enter(): Promise<void>;
  press(text: string): Promise<void>;
  /** The first place that reads so: a card on the board, above the strip that names it again. */
  pressFirst(text: string): Promise<void>;
  /** Something with no words of its own, by its label. */
  pressLabel(label: string): Promise<void>;
  shows(text: string): Promise<boolean>;
  /** Whether it is there one time and no more. */
  once(text: string): Promise<boolean>;
  /** Something named by its label, really there. */
  labelled(label: string): Promise<boolean>;
  until(text: string): Promise<void>;
  shot(name: string): Promise<void>;
}

export const electronPane = (app: App, chat: Chat): Pane => {
  const until = (text: string): Promise<void> => app.until(says(text), `"${text}"`, 120);
  return {
    name: "electron",
    open: async () => {
      await app.clickText("Chat");
      await until(chat.title);
      await app.clickText(chat.title);
      await until(chat.answer);
    },
    type: async (text) => {
      await app.evaluate(`document.querySelector("textarea").focus()`);
      await app.type(text);
      await settle(700);
    },
    clear: async () => {
      await app.evaluate(`(() => { const box = document.querySelector("textarea"); box.focus(); box.select(); })()`);
      await app.press("Backspace", 8);
      await settle(400);
    },
    enter: async () => {
      await app.press("Enter", 13);
      await settle(300);
    },
    press: async (text) => {
      await app.clickText(text);
      await settle(500);
    },
    pressFirst: async (text) => {
      const hit = await app.evaluate<boolean>(`(() => {
        const has = (e) => e.textContent.includes(${JSON.stringify(text)});
        const first = [...document.body.querySelectorAll("*")].find((e) => has(e) && ![...e.children].some(has) && e.getBoundingClientRect().width > 0);
        first?.click();
        return first !== undefined;
      })()`);
      if (!hit) throw new Error(`nothing to click reading "${text}"`);
      await settle(500);
    },
    pressLabel: async (label) => {
      const hit = await app.evaluate<boolean>(`(() => { const e = [...document.querySelectorAll('[aria-label="${label}"], [title="${label}"]')].find((one) => one.getBoundingClientRect().width > 0); e?.click(); return e !== undefined; })()`);
      if (!hit) throw new Error(`nothing labelled "${label}"`);
      await settle(500);
    },
    shows: (text) => app.evaluate<boolean>(says(text)),
    once: async (text) => (await app.evaluate<number>(`document.body.innerText.split(${JSON.stringify(text)}).length`)) === 2,
    labelled: (label) => app.evaluate<boolean>(`[...document.querySelectorAll('[aria-label="${label}"]')].some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && e.closest('[aria-hidden="true"]') === null; })`),
    until,
    shot: (name) => app.shot(`${name}-${chat.look}-electron`, undefined, false),
  };
};

export const nativePane = (n: NativeApp, chat: Chat): Pane => ({
  name: "native",
  open: async () => {
    await n.says("Chat", 90);
    await n.press({ text: "Chat" });
    await n.press({ text: chat.title });
    await n.says(chat.answer, 40);
  },
  type: async (text) => {
    await n.typeInto("Reply", text);
    await settle(700);
  },
  clear: async () => {
    for (let i = 0; i < 90; i++) await (n as unknown as { ask(line: string): Promise<string> }).ask("key 8");
    await settle(500);
  },
  enter: () => n.key(13),
  press: async (text) => {
    await n.press({ text });
    await settle(500);
  },
  pressFirst: async (text) => {
    await n.press({ text, nth: 0 });
    await settle(500);
  },
  pressLabel: async (label) => {
    await n.press({ label });
    await settle(500);
  },
  shows: (text) => n.shows(text),
  once: async (text) => (await n.find({ text, starts: true })).length === 1,
  labelled: async (label) => (await n.find({ label })).length > 0,
  until: (text) => n.says(text, 40),
  shot: (name) => n.shot(`${name}-${chat.look}-native`),
});
