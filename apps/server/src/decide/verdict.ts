import type { AccountSignals, VerdictTier } from "@golden-hour/shared";
import { VERDICT_THRESHOLDS } from "./thresholds.js";

export interface DecisionReason {
  code: string;
  weight: number;
  explanation: string;
}

export interface OfficerCorrectionHint {
  correctionId: string;
  verdictWasWrong: boolean;
  reason: string;
  suggestedAdjustment: "up" | "down";
}

export interface AccountVerdict {
  tier: VerdictTier;
  score: number;
  reasons: DecisionReason[];
  unknowns: string[];
  appliedCorrectionIds: string[];
}

export function evaluateAccountVerdict(
  signals: AccountSignals,
  unknowns: string[] = [],
  corrections: OfficerCorrectionHint[] = []
): AccountVerdict {
  const reasons: DecisionReason[] = [];
  let score = 0;
  const w = VERDICT_THRESHOLDS.weights;

  const add = (code: string, weight: number, explanation: string) => {
    score += weight;
    reasons.push({ code, weight, explanation });
  };

  if (signals.commercialDispute) {
    add(
      "COMMERCIAL_DISPUTE",
      w.commercialDisputeNotTheft,
      "Claim describes a commercial goods/delivery dispute rather than theft."
    );
  }

  if (signals.storyMatchesRecords === true) {
    add("STORY_MATCHES", w.storyMatchesRecords, "Claimed amount/time/parties match bank records.");
  } else if (signals.storyMatchesRecords === false) {
    add(
      "STORY_CONTRADICTS",
      w.storyContradictsRecords,
      "Caller story contradicts transfer records."
    );
  }

  if (signals.fastForwardMinutes !== null) {
    if (signals.fastForwardMinutes <= 5) {
      add(
        "FAST_FORWARD_5M",
        w.fastForwardWithin5Min,
        `Forwarded funds within ${signals.fastForwardMinutes} min of receipt.`
      );
    } else if (signals.fastForwardMinutes <= 15) {
      add(
        "FAST_FORWARD_15M",
        w.fastForwardWithin15Min,
        `Forwarded funds within ${signals.fastForwardMinutes} min of receipt.`
      );
    } else if (signals.fastForwardMinutes <= 30) {
      add(
        "FAST_FORWARD_30M",
        w.fastForwardWithin30Min,
        `Forwarded funds within ${signals.fastForwardMinutes} min of receipt.`
      );
    }
  }

  if (signals.forwardRatio !== null) {
    if (signals.forwardRatio >= 0.8) {
      add(
        "HIGH_FORWARD_RATIO",
        w.highForwardRatio80Pct,
        `Forwarded ${Math.round(signals.forwardRatio * 100)}% of incoming stolen funds.`
      );
    } else if (signals.forwardRatio >= 0.5) {
      add(
        "MODERATE_FORWARD_RATIO",
        w.highForwardRatio50Pct,
        `Forwarded ${Math.round(signals.forwardRatio * 100)}% of incoming stolen funds.`
      );
    }
  }

  if (signals.distinctVictimSenders > 1) {
    const extra = signals.distinctVictimSenders - 1;
    add(
      "MULTIPLE_VICTIMS",
      extra * w.multipleVictimsBonusPerVictim,
      `Received funds linked to ${signals.distinctVictimSenders} distinct victims.`
    );
  }

  if (signals.isNewOrDormant) {
    add("NEW_OR_DORMANT", w.newOrDormantAccount, "Account is newly opened or previously dormant.");
  }

  if (signals.cashOutDetected) {
    add("CASH_OUT_BEHAVIOUR", w.cashOutBehaviour, "Cash-out / ATM / agent withdrawal behaviour observed.");
  }

  if (signals.longNormalHistory) {
    add("LONG_NORMAL_HISTORY", w.longNormalHistory, "Account has a long normal transaction history.");
  }
  if (signals.similarPastPayments) {
    add(
      "SIMILAR_PAST_PAYMENTS",
      w.similarPastPayments,
      "Similar recurring payment history between parties."
    );
  }
  if (signals.merchantPattern) {
    add("MERCHANT_PATTERN", w.merchantPattern, "Consistent inbound merchant settlement pattern.");
  }
  if (signals.plausibleTrade) {
    add("PLAUSIBLE_TRADE", w.plausibleTrade, "Transfer matches plausible commercial trade activity.");
  }

  // Optional Task #4: apply bounded weight adjustments from prior officer corrections
  const appliedCorrectionIds: string[] = [];
  for (const corr of corrections) {
    appliedCorrectionIds.push(corr.correctionId);
    if (corr.suggestedAdjustment === "down") {
      add(
        `OFFICER_CORRECTION_${corr.correctionId}`,
        w.officerPriorWrongFreezePenalty,
        `Adjusted down from prior officer correction: ${corr.reason}`
      );
    } else {
      add(
        `OFFICER_CORRECTION_${corr.correctionId}`,
        w.officerPriorFraudPenalty,
        `Adjusted up from prior officer correction: ${corr.reason}`
      );
    }
  }

  const clampedScore = Math.max(-100, Math.min(100, score));

  let tier: VerdictTier;
  if (signals.commercialDispute || clampedScore <= VERDICT_THRESHOLDS.contradictedMaxScore) {
    tier = "Contradicted";
  } else if (clampedScore >= VERDICT_THRESHOLDS.strongMinScore) {
    tier = "Strong";
  } else if (clampedScore >= VERDICT_THRESHOLDS.uncertainMinScore) {
    tier = "Uncertain";
  } else {
    tier = "Weak";
  }

  return {
    tier,
    score: clampedScore,
    reasons,
    unknowns,
    appliedCorrectionIds,
  };
}
