import zlib from "node:zlib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { LlmCallResult, LlmProvider } from "../llm/provider.js";
import { logger } from "../records/logger.js";

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, crcInput, crc]);
}

/**
 * Encodes raw pixel bytes (1=grayscale, 3=RGB, 4=RGBA) into a valid PNG buffer
 * using Node's built-in zlib, downsampling large images cleanly for fast vision OCR.
 */
export function encodePixelsToPng(params: {
  width: number;
  height: number;
  channels: 1 | 3 | 4;
  data: Uint8Array;
  maxWidth?: number;
}): Buffer {
  const { width, height, channels, data } = params;
  const maxWidth = params.maxWidth ?? 1100;
  const step = width > maxWidth ? Math.ceil(width / maxWidth) : 1;
  const outW = Math.max(1, Math.floor(width / step));
  const outH = Math.max(1, Math.floor(height / step));

  // Output PNG as RGB (colorType 2) so all pdfjs ImageKind modes encode uniformly.
  const stride = 1 + outW * 3;
  const rawScanlines = Buffer.alloc(outH * stride);

  for (let y = 0; y < outH; y += 1) {
    const srcY = Math.min(height - 1, y * step);
    const rowOffset = y * stride;
    rawScanlines[rowOffset] = 0; // PNG filter type 0 (None)

    for (let x = 0; x < outW; x += 1) {
      const srcX = Math.min(width - 1, x * step);
      const srcIdx = (srcY * width + srcX) * channels;
      const dstIdx = rowOffset + 1 + x * 3;

      if (channels === 1) {
        const v = data[srcIdx] ?? 255;
        rawScanlines[dstIdx] = v;
        rawScanlines[dstIdx + 1] = v;
        rawScanlines[dstIdx + 2] = v;
      } else {
        rawScanlines[dstIdx] = data[srcIdx] ?? 255;
        rawScanlines[dstIdx + 1] = data[srcIdx + 1] ?? 255;
        rawScanlines[dstIdx + 2] = data[srcIdx + 2] ?? 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(rawScanlines, { level: 6 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pdfImageObjToPng(obj: {
  width?: number;
  height?: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
}): Buffer | null {
  if (!obj.width || !obj.height || !obj.data) return null;
  const expectedPixels = obj.width * obj.height;
  let channels: 1 | 3 | 4 = 3;
  if (obj.kind === 1 || obj.data.length === expectedPixels) {
    channels = 1;
  } else if (obj.kind === 3 || obj.data.length === expectedPixels * 4) {
    channels = 4;
  } else if (obj.kind === 2 || obj.data.length === expectedPixels * 3) {
    channels = 3;
  } else {
    return null;
  }
  return encodePixelsToPng({
    width: obj.width,
    height: obj.height,
    channels,
    data: new Uint8Array(obj.data.buffer, obj.data.byteOffset, obj.data.byteLength),
  });
}

/**
 * Extracts up to `maxPages` embedded raster images from a scanned PDF as base64 PNG data URIs.
 */
export async function extractScannedPdfPageImages(
  pdfBytes: Uint8Array,
  maxPages: number = 4
): Promise<string[]> {
  const doc = await pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    verbosity: 0,
  }).promise;

  const images: string[] = [];
  const limit = Math.min(doc.numPages, maxPages);

  for (let p = 1; p <= limit; p += 1) {
    const page = await doc.getPage(p);
    const ops = await page.getOperatorList();
    for (let i = 0; i < ops.fnArray.length; i += 1) {
      const fn = ops.fnArray[i];
      if (fn === pdfjsLib.OPS.paintImageXObject) {
        const imgName = ops.argsArray[i]?.[0];
        if (typeof imgName === "string") {
          const obj = await new Promise<Record<string, unknown>>((resolve) =>
            page.objs.get(imgName, (val: unknown) =>
              resolve((val ?? {}) as Record<string, unknown>)
            )
          );
          const png = pdfImageObjToPng(obj as {
            width?: number;
            height?: number;
            kind?: number;
            data?: Uint8Array | Uint8ClampedArray;
          });
          if (png) {
            images.push(`data:image/png;base64,${png.toString("base64")}`);
            break;
          }
        }
      } else if (fn === pdfjsLib.OPS.paintInlineImageXObject) {
        const inlineObj = ops.argsArray[i]?.[0] as
          | { width?: number; height?: number; kind?: number; data?: Uint8Array }
          | undefined;
        if (inlineObj) {
          const png = pdfImageObjToPng(inlineObj);
          if (png) {
            images.push(`data:image/png;base64,${png.toString("base64")}`);
            break;
          }
        }
      }
    }
  }

  return images;
}

const OCR_SYSTEM_PROMPT = `You are a high-accuracy banking & legal document OCR transcriber supporting Bangla and English.
Transcribe ALL visible text, headers, dates, circular numbers, amounts, bullet rules, and tables verbatim.
Keep numbers, account IDs, transaction IDs, document IDs, phone numbers, and Bangla script exact.
Return ONLY the plain text transcription without extra commentary.`;

/**
 * Transcribes a scanned PDF via Token Harbor vision LLM.
 */
export async function transcribeScannedPdfWithVision(
  pdfBytes: Uint8Array,
  provider: LlmProvider,
  label: string
): Promise<{ text: string; llmCall: LlmCallResult | null }> {
  const imageUris = await extractScannedPdfPageImages(pdfBytes, 4);
  if (imageUris.length === 0) {
    logger.warn("ocr", "No raster page images found inside scanned PDF", { label });
    return { text: "", llmCall: null };
  }

  const content: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } }
  > = [
    {
      type: "text",
      text: `Transcribe every word, number, and table from these scanned PDF pages (${label}):`,
    },
    ...imageUris.map((url) => ({
      type: "image_url" as const,
      image_url: { url },
    })),
  ];

  const llmCall = await provider.complete(
    [
      { role: "system", content: OCR_SYSTEM_PROMPT },
      { role: "user", content },
    ],
    {
      model: provider.fastModel,
      purpose: `ocr_${label}`,
      maxTokens: 2000,
    }
  );

  return { text: llmCall.text.trim(), llmCall };
}
