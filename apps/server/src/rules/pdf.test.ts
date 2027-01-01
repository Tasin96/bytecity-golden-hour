import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractPdfText } from "./pdf.js";

describe("pdf text extraction", () => {
  it("reads the hackathon rulebook PDF cleanly", { timeout: 25000 }, async () => {
    const pdfPath = path.resolve(process.cwd(), "../../docs/rulebook.pdf");
    const buf = fs.readFileSync(pdfPath);
    const res = await extractPdfText(buf);

    expect(res.pageCount).toBe(10);
    expect(res.text.length).toBeGreaterThan(500);
    expect(res.isScannedLikely).toBe(false);
  });
});
