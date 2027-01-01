/** What goes with a message as a picture, and what is said under one (decision 0041 §9). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("../src/renderer/store", () => ({ invoke: (...given: unknown[]) => invoke(...given) }));
const { isPictureFile, madeWords, PICTURE_MOST, receivedFiles } = await import("../src/renderer/keptPictures");
const { pictureMenuOf } = await import("../src/renderer/chatNames");

beforeEach(() => void invoke.mockReset());

describe("files picked or dropped", () => {
  it("a picture is on its way, then kept; words go as they did", async () => {
    invoke.mockResolvedValue({ name: "fox.png", path: "/kept/fox.png" });
    const { now, later } = receivedFiles([{ name: "fox.png", size: 9, type: "image/png", data: "AAAA" }, { name: "a.txt", size: 2, type: "text/plain", text: "hi" }], "/p");
    expect(now).toMatchObject([{ name: "fox.png", coming: expect.any(Number) }, { name: "a.txt", text: "hi" }]);
    expect(await Promise.all(later)).toEqual([{ coming: now[0]!.coming, file: { name: "fox.png", picture: "/kept/fox.png" } }]);
    expect(invoke).toHaveBeenCalledWith("picture:keep", { name: "fox.png", data: "AAAA", project: "/p" });
  });
  it("one that can't be kept says why, and is no picture", async () => {
    invoke.mockImplementation(() => Promise.reject(new Error("fox.png is not a picture")));
    const { later } = receivedFiles([{ name: "fox.png", size: 9, type: "", data: "AAAA" }], undefined);
    expect((await later[0]!).file).toEqual({ name: "fox.png", note: "fox.png is not a picture" });
    expect(receivedFiles([{ name: "big.png", size: PICTURE_MOST + 1, type: "image/png" }], undefined).now).toEqual([{ name: "big.png", note: "30 MB — too large to include" }]);
  });
  it("is known by its type, or by its name where the window says none; an SVG is words", () => {
    const of = (name: string, type = ""): boolean => isPictureFile({ name, type });
    expect([of("a.JPG"), of("a", "image/webp"), of("a.svg"), of("a.svg", "image/svg+xml"), of("a.txt")]).toEqual([true, true, false, false, false]);
  });
});

it("says what made a picture and what it cost, and never that an unknown cost is nothing", () => {
  expect(madeWords({ model: "openrouter/google/gemini-3-pro-image", costUsd: 0.039 })).toBe("google/gemini-3-pro-image · $0.04");
  expect(madeWords({ model: "openai/gpt-image-2", costUsd: 0.004 })).toBe("gpt-image-2 · under $0.01");
  expect(madeWords({})).toBe("cost unknown");
});

it("lists the chat's pictures newest first, one for a name", () => {
  const said = [{ name: "fox.png", path: "/1" }, { name: "owl.png", path: "/2" }, { name: "fox.png", path: "/3" }];
  expect(pictureMenuOf(said, "")[0]!.rows.map((row) => row.name)).toEqual(["fox.png", "owl.png"]);
  expect(pictureMenuOf(said, "hen")).toEqual([]);
});
