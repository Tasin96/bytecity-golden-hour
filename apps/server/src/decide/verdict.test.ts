import { describe, expect, it } from "vitest";
import type { AccountSignals } from "@golden-hour/shared";
import { evaluateAccountVerdict } from "./verdict.js";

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
});
