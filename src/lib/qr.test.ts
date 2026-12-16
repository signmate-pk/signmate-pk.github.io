import { describe, expect, it } from "vitest";
import { encodeQr, formatBits, reedSolomonRemainder, type QrMatrix } from "./qr";

const SITE = "https://signmate-pk.github.io/";

/**
 * An independent reader for the tests: it marks the function patterns from the standard's region
 * sizes (not from the encoder's drawing code), reads the format from the second copy, then walks the
 * zigzag with an explicit up/down toggle. Versions 1–6 only.
 */
function decode(modules: QrMatrix): { text: string; mask: number; dataModules: number; ok: boolean } {
  const size = modules.length;
  const version = (size - 17) / 4;
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserve = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) reserved[y][x] = true;
  };
  reserve(0, 0, 8, 8); // top-left finder, separator and format
  reserve(size - 8, 0, size - 1, 8); // top-right finder, separator and format
  reserve(0, size - 8, 8, size - 1); // bottom-left finder, separator, format and dark module
  reserve(6, 0, 6, size - 1); // timing
  reserve(0, 6, size - 1, 6);
  if (version >= 2) {
    const c = size - 7;
    reserve(c - 2, c - 2, c + 2, c + 2); // versions 2–6 have one alignment pattern
  }

  // Format bits, second copy: bits 0–7 along row 8 from the right edge, bits 8–14 down column 8.
  let bits = 0;
  for (let i = 0; i < 8; i++) if (modules[8][size - 1 - i]) bits |= 1 << i;
  for (let i = 8; i < 15; i++) if (modules[size - 15 + i][8]) bits |= 1 << i;
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((m) => formatBits(m) === bits) ?? -1;
  const masked = (x: number, y: number): boolean => {
    const rules = [
      (x + y) % 2 === 0,
      y % 2 === 0,
      x % 3 === 0,
      (x + y) % 3 === 0,
      (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      ((x * y) % 2) + ((x * y) % 3) === 0,
      (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    return rules[mask];
  };

  const stream: number[] = [];
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [col, col - 1]) {
        if (!reserved[y][x]) stream.push(modules[y][x] !== masked(x, y) ? 1 : 0);
      }
    }
    upward = !upward;
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= stream.length; i += 8) codewords.push(parseInt(stream.slice(i, i + 8).join(""), 2));

  // Level M, one block (versions 1–3).
  const eccLength = [0, 10, 16, 26][version];
  const data = codewords.slice(0, codewords.length - eccLength);
  const ecc = codewords.slice(codewords.length - eccLength);
  const ok = JSON.stringify(reedSolomonRemainder(data, eccLength)) === JSON.stringify(ecc);

  const dataBits = data.flatMap((byte) => Array.from({ length: 8 }, (_, i) => (byte >>> (7 - i)) & 1));
  const read = (at: number, length: number) => parseInt(dataBits.slice(at, at + length).join(""), 2);
  const mode = read(0, 4);
  const count = read(4, 8);
  const bytes = Array.from({ length: count }, (_, i) => read(12 + i * 8, 8));
  const text = mode === 0b0100 ? new TextDecoder().decode(new Uint8Array(bytes)) : "";
  return { text, mask, dataModules: stream.length, ok };
}

describe("QR encoder", () => {
  it("computes Reed–Solomon codewords like the standard's worked example (HELLO WORLD, 1-M)", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomonRemainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("writes the standard format bits for level M", () => {
    expect(formatBits(0)).toBe(0b101010000010010);
    expect(formatBits(7)).toBe(0b100101010100000);
  });

  it("encodes the website address in version 3 (29 × 29) and reads back the same address", () => {
    const modules = encodeQr(SITE);
    expect(modules.length).toBe(29);
    const result = decode(modules);
    expect(result.mask).toBeGreaterThanOrEqual(0);
    expect(result.dataModules).toBe(70 * 8 + 7); // 70 codewords + 7 remainder bits
    expect(result.ok).toBe(true);
    expect(result.text).toBe(SITE);
  });

  it("draws the three finder patterns and the timing lines", () => {
    const modules = encodeQr(SITE);
    const size = modules.length;
    for (const [x, y] of [
      [0, 0],
      [size - 7, 0],
      [0, size - 7],
    ]) {
      expect(modules[y][x]).toBe(true); // outer ring
      expect(modules[y + 1][x + 1]).toBe(false); // light ring
      expect(modules[y + 3][x + 3]).toBe(true); // centre
    }
    for (let i = 8; i < size - 8; i++) {
      expect(modules[6][i]).toBe(i % 2 === 0);
      expect(modules[i][6]).toBe(i % 2 === 0);
    }
  });

  it("reads back a short and a longer text (versions 1 and 3)", () => {
    for (const text of ["SignMate", "https://example.org/a-longer-path"]) {
      expect(decode(encodeQr(text)).text).toBe(text);
    }
  });
});
