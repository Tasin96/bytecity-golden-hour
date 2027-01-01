import { describe, expect, it } from "vitest";
import type { AccountSignals } from "@golden-hour/shared";
import { evaluateAccountVerdict, filterSimilarCorrections } from "./verdict.js";

const BASE_SIGNALS: AccountSignals = {
  fastForwardMinutes: null,
  forwardRatio: null,
  distinctVictimSenders: 1,
  isNewOrDormant: false,
  cashOutDetected: false,
  longNormalHistory: false,
  similarPastPayments: false,
  merchantPattern: false,
  plausibleTrade: false,
  storyMatchesRecords: true,
  commercialDispute: false,
};

describe("verdict scoring engine", () => {
  it("classifies rapid mule forwarding + cash-out as Strong", () => {
    const verdict = evaluateAccountVerdict({
      ...BASE_SIGNALS,
      fastForwardMinutes: 3,
      forwardRatio: 0.9,
      isNewOrDormant: true,
      cashOutDetected: true,
    });
    expect(verdict.tier).toBe("Strong");
    expect(verdict.score).toBeGreaterThanOrEqual(55);
  });

  it("classifies commercial goods disputes and contradicted stories as Contradicted", () => {
    const goods = evaluateAccountVerdict({ ...BASE_SIGNALS, commercialDispute: true });
    expect(goods.tier).toBe("Contradicted");

    const liar = evaluateAccountVerdict({ ...BASE_SIGNALS, storyMatchesRecords: false });
    expect(liar.tier).toBe("Contradicted");
  });

  it("adjusts score and records applied correction IDs from officer feedback", () => {
    const v = evaluateAccountVerdict(
      { ...BASE_SIGNALS, fastForwardMinutes: 10, forwardRatio: 0.6 },
      ["missing_police_report"],
      [
        {
          correctionId: "CORR-1",
          verdictWasWrong: true,
          reason: "Known wholesale distributor",
          suggestedAdjustment: "down",
        },
      ]
    );
    expect(v.appliedCorrectionIds).toEqual(["CORR-1"]);
    expect(v.reasons.some((r) => r.code === "OFFICER_CORRECTION_CORR-1")).toBe(true);
  });

  it("matches officer corrections only to later similar cases or same account, ignoring unrelated scams", () => {
    const merchantSignals: AccountSignals = {
      ...BASE_SIGNALS,
      merchantPattern: true,
      longNormalHistory: true,
      plausibleTrade: true,
      fastForwardMinutes: 20,
    };
    const muleSignals: AccountSignals = {
      ...BASE_SIGNALS,
      fastForwardMinutes: 3,
      forwardRatio: 0.95,
      isNewOrDormant: true,
      cashOutDetected: true,
    };

    const stored = [
      {
        correctionId: "CORR-MERCH",
        verdictWasWrong: true,
        reason: "Established retail distributor settled supplier payout",
        suggestedAdjustment: "down" as const,
        accountId: "BC-3001",
        signalSignature: {
          accountId: "BC-3001",
          tier: "Uncertain",
          reasonCodes: ["MERCHANT_PATTERN", "LONG_NORMAL_HISTORY", "FAST_FORWARD_30M"],
        },
      },
      {
        correctionId: "CORR-LEGACY-EMPTY",
        verdictWasWrong: true,
        reason: "Old unkeyed correction",
        suggestedAdjustment: "down" as const,
        accountId: "BC-9999",
        signalSignature: {},
      },
    ];

    // Later similar merchant account matches CORR-MERCH
    const similarMatch = filterSimilarCorrections(stored, {
      accountId: "BC-8888",
      signals: merchantSignals,
    });
    expect(similarMatch.map((c) => c.correctionId)).toEqual(["CORR-MERCH"]);

    // Blatant dormant cash-out mule does NOT get wrongly penalized by merchant correction or empty legacy row
    const unrelatedMatch = filterSimilarCorrections(stored, {
      accountId: "BC-7777",
      signals: muleSignals,
    });
    expect(unrelatedMatch).toEqual([]);

    // Same account always matches cleanly
    const sameAccMatch = filterSimilarCorrections(stored, {
      accountId: "BC-9999",
      signals: muleSignals,
    });
    expect(sameAccMatch.map((c) => c.correctionId)).toEqual(["CORR-LEGACY-EMPTY"]);
  });
});
