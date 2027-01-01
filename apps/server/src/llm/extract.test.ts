import { describe, expect, it } from "vitest";
import { extractClaim, normalizeBanglaDigits, parseDeterministicSignals, rulesOnlyExtract } from "./extract.js";
import type { LlmProvider } from "./provider.js";

describe("extraction & Bangla digit parser", () => {
  it("normalizes Bangla digits and parses accounts, transactions, and amounts", () => {
    const msg = "আমার BC-10045 থেকে DW-99881 এ ৮৫,০০০ টাকা TX-44210 দিয়ে চলে গেছে";
    expect(normalizeBanglaDigits("৮৫,০০০")).toBe("85,000");

    const parsed = parseDeterministicSignals(msg);
    expect(parsed.languageHint).toBe("bn");
    expect(parsed.accountIds).toEqual(["BC-10045", "DW-99881"]);
    expect(parsed.transactionIds).toEqual(["TX-44210"]);
    expect(parsed.amounts).toEqual([85000]);
  });

  it("retries once on malformed LLM output and falls back safely to rules-only extraction", async () => {
    let calls = 0;
    const brokenProvider: LlmProvider = {
      fastModel: "fast",
      strongModel: "strong",
      async refreshPricing() {},
      async complete() {
        calls += 1;
        return {
          text: "not valid json",
          model: "fast",
          promptTokens: 10,
          completionTokens: 5,
          totalTokens: 15,
          costUsd: 0.0001,
          latencyMs: 12,
        };
      },
    };

    const res = await extractClaim(
      "Bhai amar 50000 taka churi hoye gese TX-7788 NB-3311",
      brokenProvider
    );
    expect(calls).toBe(2);
    expect(res.usedFallback).toBe(true);
    expect(res.claim.intent).toBe("theft_report");
    expect(res.claim.transaction_ids).toContain("TX-7788");
    expect(res.claim.account_ids).toContain("NB-3311");
    expect(res.claim.amount).toBe(50000);
  });

  it("marks goods/delivery disputes as commercial_goods_dispute in fallback mode", () => {
    const claim = rulesOnlyExtract("Seller has late delivery for my damaged parcel order, refund 3000 tk");
    expect(claim.dispute_type).toBe("commercial_goods_dispute");
  });

  it("strips hallucinated small multiplier counts (e.g. duibar -> 2) from monetary amount", async () => {
    const countHallucinatingProvider: LlmProvider = {
      fastModel: "fast",
      strongModel: "strong",
      async refreshPricing() {},
      async complete() {
        return {
          text: JSON.stringify({
            language: "banglish",
            intent: "theft_report",
            transaction_ids: ["TX-5674282"],
            account_ids: [],
            amount: 2,
            time_description: null,
            how_it_happened: "Installed an app and money was deducted twice",
            claimed_role: "victim",
            dispute_type: "unauthorized_theft",
            missing_fields: [],
            confidence: 0.8,
            summary: "Two unauthorized deductions",
          }),
          model: "fast",
          promptTokens: 10,
          completionTokens: 20,
          totalTokens: 30,
          costUsd: 0.0001,
          latencyMs: 10,
        };
      },
    };

    const res = await extractClaim(
      "bhai duibar taka kata gese! ami kisu kori nai.",
      countHallucinatingProvider
    );
    expect(res.claim.amount).toBeNull();
  });
});
