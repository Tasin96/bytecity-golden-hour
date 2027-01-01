import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

export interface PdfExtractionResult {
  pageCount: number;
  text: string;
  isScannedLikely: boolean;
}

/**
 * Extracts embedded text from a PDF buffer using pure-JS pdfjs-dist.
 * Marks PDFs with sparse extracted text (< 25 non-whitespace chars per page) as likely scanned
 * so callers can escalate to multimodal vision/document LLM parsing.
 */
export async function extractPdfText(buffer: Uint8Array): Promise<PdfExtractionResult> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
  });
  const doc = await loadingTask.promise;

  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .filter((s) => s.length > 0);
    pages.push(strings.join(" ").trim());
  }

  const text = pages.join("\n\n").trim();
  const nonWsChars = text.replace(/\s+/g, "").length;
  const isScannedLikely = doc.numPages > 0 && nonWsChars < doc.numPages * 25;

  return {
    pageCount: doc.numPages,
    text,
    isScannedLikely,
  };
}
