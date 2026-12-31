/** A phone's raw screen (`screencap`) as a PNG no longer than a model reads. */
import { crc32, deflateSync } from "node:zlib";

export interface RawPicture {
  width: number;
  height: number;
  /** Four bytes a pixel, red first. */
  rgba: Buffer;
}

/** `screencap`'s answer: width, height and format, then (since Android 9) the colour space, then the pixels. */
export function readScreencap(bytes: Buffer): RawPicture {
  const width = bytes.length >= 12 ? bytes.readUInt32LE(0) : 0;
  const height = bytes.length >= 12 ? bytes.readUInt32LE(4) : 0;
  const pixels = width * height * 4;
  const format = bytes.length >= 12 ? bytes.readUInt32LE(8) : 0;
  const head = bytes.length - pixels;
  if (pixels === 0 || (head !== 12 && head !== 16)) throw new Error("the phone gave no picture of its screen");
  // 1 is RGBA, 2 the same with nothing in the fourth byte.
  if (format !== 1 && format !== 2) throw new Error(`the phone's screen is in a format JaiRA does not read (${format})`);
  return { width, height, rgba: bytes.subarray(head) };
}

/** Smaller, each pixel the mean of those it covers, so that small text stays readable. */
export function scaled(picture: RawPicture, maxSide: number): RawPicture {
  const ratio = maxSide / Math.max(picture.width, picture.height);
  if (ratio >= 1) return picture;
  const width = Math.max(1, Math.round(picture.width * ratio));
  const height = Math.max(1, Math.round(picture.height * ratio));
  const { rgba, width: from } = picture;
  const out = Buffer.alloc(width * height * 4);
  const edges = (n: number, whole: number): number[] => Array.from({ length: n + 1 }, (_unused, i) => Math.floor((i * whole) / n));
  const xs = edges(width, picture.width);
  const ys = edges(height, picture.height);
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = ys[y]!; sy < ys[y + 1]!; sy += 1) {
        for (let sx = xs[x]!, p = (sy * from + sx) * 4; sx < xs[x + 1]!; sx += 1, p += 4) {
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
        }
      }
      const n = (ys[y + 1]! - ys[y]!) * (xs[x + 1]! - xs[x]!);
      out[at] = Math.round(r / n);
      out[at + 1] = Math.round(g / n);
      out[at + 2] = Math.round(b / n);
      out[at + 3] = 255;
    }
  }
  return { width, height, rgba: out };
}

export function encodePng({ width, height, rgba }: RawPicture): Buffer {
  // Each row says how it is written: 1, as the difference from the pixel to its left, which screens pack well with.
  const row = width * 3 + 1;
  const rows = Buffer.alloc(row * height);
  for (let y = 0; y < height; y += 1) {
    let to = y * row;
    rows[to++] = 1;
    for (let x = 0, p = y * width * 4; x < width; x += 1, p += 4) {
      for (let c = 0; c < 3; c += 1) rows[to++] = rgba[p + c]! - (x === 0 ? 0 : rgba[p + c - 4]!);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bits a channel
  head[9] = 2; // red, green, blue
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part("IHDR", head), part("IDAT", deflateSync(rows, { level: 6 })), part("IEND", Buffer.alloc(0))]);
}

function part(kind: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
