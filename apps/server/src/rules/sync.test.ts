import { describe, expect, it } from "vitest";
import { searchDocsForQuestion, type StoredDocumentRow } from "./sync.js";

describe("document & notice question retrieval", () => {
  const DOCS: StoredDocumentRow[] = [
    {
      docId: "CN-07",
      issuer: "CITY",
      isAuthorizedIssuer: true,
      title: "City Notice 7: Accounts of a customer who has died",
      issuedDate: "2026-12-01",
      effectiveDate: "2026-12-01",
      replacesDocId: null,
      format: "TEXT",
      extractedText:
        "Death certificate and nominee NID or succession certificate required. No charge for paying a nominee.",
    },
    {
      docId: "BC-M02",
      issuer: "BCB",
      isAuthorizedIssuer: true,
      title: "Schedule of Charges 2023",
      issuedDate: "2023-07-01",
      effectiveDate: "2023-07-01",
      replacesDocId: null,
      format: "PDF",
      extractedText: "ATM withdrawal fee 15 Taka.",
    },
  ];

  it("ranks matching city notices and portal notices above unrelated documents", () => {
    const hits = searchDocsForQuestion({
      docs: DOCS,
      notices: [
        {
          noticeId: "N-1",
          bankId: "BCB",
          title: "Nominee verification update",
          body: "Bring death certificate and nominee NID to any BCB branch.",
        },
      ],
      query: "nominee death certificate account died",
      issuerHint: "BCB",
      limit: 3,
    });

    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.map((h) => h.id)).toContain("CN-07");
    expect(hits[0]?.id).toBe("N-1");
  });

  it("matches Banglish branch-hour questions like Robibar khola to Sunday branch notices", () => {
    const hits = searchDocsForQuestion({
      docs: [
        ...DOCS,
        {
          docId: "BC-N21",
          issuer: "BCB",
          isAuthorizedIssuer: true,
          title: "Branch hours for the New Year / নববর্ষের সময়সূচি",
          issuedDate: "2026-12-28",
          effectiveDate: "2026-12-28",
          replacesDocId: null,
          format: "TEXT",
          extractedText: "Sunday 3 January: open from 10:00 AM to 4:00 PM as usual.",
        },
      ],
      query: "Robibar bank khola thakbe? koyta theke?",
      issuerHint: "BCB",
      limit: 3,
    });

    expect(hits[0]?.id).toBe("BC-N21");
  });
});
