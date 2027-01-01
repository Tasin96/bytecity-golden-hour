import { describe, expect, it } from "vitest";
import { ExtractedClaimSchema, inferBankFromAccountId } from "./domain.js";

describe("@golden-hour/shared domain contracts", () => {
  it("maps account ID prefixes cleanly across all 5 Byte City banks", () => {
    expect(inferBankFromAccountId("BC-1029")).toBe("BCB");
    expect(inferBankFromAccountId("dw-0090")).toBe("DOEL");
    expect(inferBankFromAccountId("NB-4471")).toBe("NEON");
    expect(inferBankFromAccountId("OH-8056")).toBe("OHB");
    expect(inferBankFromAccountId("SK-5127")).toBe("SKY");
    expect(inferBankFromAccountId("CASH")).toBeNull();
  });

  it("parses ExtractedClaim defaults cleanly and rejects negative amounts", () => {
    const ok = ExtractedClaimSchema.parse({
      language: "banglish",
      intent: "theft_report",
      amount: 50000,
    });
    expect(ok.transaction_ids).toEqual([]);
    expect(ok.dispute_type).toBe("unknown");
    expect(() =>
      ExtractedClaimSchema.parse({
        language: "en",
        intent: "theft_report",
        amount: -10,
      })
    ).toThrow();
  });
});
