import { describe, expect, it } from "vitest";
import { encodePixelsToPng } from "./ocr.js";

describe("PNG encoder for scanned PDF vision OCR", () => {
  it("encodes RGB pixels into a valid PNG buffer with signature and IEND chunk", () => {
    const width = 4;
    const height = 4;
    const data = new Uint8Array(width * height * 3).fill(180);
    const png = encodePixelsToPng({ width, height, channels: 3, data });

    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(png.subarray(png.length - 8, png.length - 4).toString("ascii")).toBe("IEND");
  });

  it("downsamples wide scanned pages when width exceeds maxWidth", () => {
    const width = 2000;
    const height = 1000;
    const data = new Uint8Array(width * height).fill(240);
    const png = encodePixelsToPng({ width, height, channels: 1, data, maxWidth: 1000 });

    const encodedWidth = png.readUInt32BE(16);
    const encodedHeight = png.readUInt32BE(20);
    expect(encodedWidth).toBe(1000);
    expect(encodedHeight).toBe(500);
  });
});
